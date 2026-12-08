import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEVICE_OFFLINE_MS,
  getDeviceStatus,
  getLatestReading,
  getStoredReadings,
  ingestEsp32HardwareReading,
  resetHardwareStoreForTests,
} from "@/lib/hardware-store";
import { getSmsBackendStatus, processSmsDispatch } from "@/lib/sms-server";

const envKeys = [
  "DEFAULT_SMS_NUMBER",
  "FIXED_SMS_NUMBER",
  "TWILIO_ACCOUNT_SID",
  "TWILIO_AUTH_TOKEN",
  "TWILIO_FROM_NUMBER",
  "FAST2SMS_API_KEY",
  "SMS_WEBHOOK_URL",
] as const;

const savedEnv: Record<string, string | undefined> = {};
envKeys.forEach((k) => {
  savedEnv[k] = process.env[k];
});

beforeEach(() => {
  resetHardwareStoreForTests();
  delete (globalThis as Record<string, unknown>)["__flowDefenderAlertTarget_v1"];
});

afterEach(async () => {
  vi.restoreAllMocks();
  delete (globalThis as Record<string, unknown>)["__flowDefenderAlertTarget_v1"];
  try {
    const fs = await import("node:fs/promises");
    await fs.rm(`${process.cwd()}/data/esp32-readings.json`, { force: true });
  } catch {
    // Ignore cleanup errors
  }
  envKeys.forEach((k) => {
    if (savedEnv[k] === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = savedEnv[k];
    }
  });
});

describe("SMS backend dispatcher", () => {
  it("dispatches cleanly to a given mobile number in GSM simulator mode", async () => {
    delete process.env["DEFAULT_SMS_NUMBER"];
    delete process.env["FIXED_SMS_NUMBER"];

    const result = await processSmsDispatch({
      to: "+91 98765 43210",
      trigger: "BLOCKAGE",
      message: "Blockage detected at Riverside Junction",
      drainId: "DR-002",
    });

    expect(result.statusCode).toBe(200);
    expect(result.body.ok).toBe(true);
    expect(result.body.to).toBe("+919876543210");
    expect(result.body.provider).toBe("sim800l-gateway");
  });

  it("uses fixed server number when no mobile number is provided in request", async () => {
    process.env["DEFAULT_SMS_NUMBER"] = "+919123456789";

    const status = getSmsBackendStatus();
    expect(status.hasFixedNumber).toBe(true);
    expect(status.fixedNumberMasked).toBe("********6789");

    const result = await processSmsDispatch({
      trigger: "PERIODIC_4H",
      message: "4-hour hardware status",
    });

    expect(result.statusCode).toBe(200);
    expect(result.body.ok).toBe(true);
    expect(result.body.to).toBe("+919123456789");
  });

  it("returns 400 when neither given number nor fixed number is present", async () => {
    delete process.env["DEFAULT_SMS_NUMBER"];
    delete process.env["FIXED_SMS_NUMBER"];

    const result = await processSmsDispatch({
      trigger: "MANUAL_TEST",
      message: "Test SMS",
    });

    expect(result.statusCode).toBe(400);
    expect(result.body.ok).toBe(false);
  });

  it("rejects non-HTTP webhook URLs safely", async () => {
    const result = await processSmsDispatch({
      to: "9876543210",
      webhookUrl: "ftp://invalid.example/sms",
    });

    expect(result.statusCode).toBe(400);
    expect(result.body.ok).toBe(false);
  });

  it("ingests ESP32 hardware JSON and triggers blockage SMS to given number", async () => {
    const res = await ingestEsp32HardwareReading(
      {
        location: "Location 2",
        state: "POSSIBLE BLOCKAGE",
        depth_cm: 4.5,
        rate_cm_min: 1.85,
        rain_pct: 12,
        float: false,
        message: "Possible drain blockage at Location 2",
      },
      { to: "+919876543210" },
    );

    expect(res.statusCode).toBe(201);
    expect(res.body.ok).toBe(true);
    expect(res.body.smsTriggered).toBe("BLOCKAGE");
    expect(res.body.smsResult?.ok).toBe(true);
    expect(res.body.smsResult?.to).toBe("+919876543210");
  });

  it("dispatches free mobile push via ntfy topic without needing a paid SMS API", async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ id: "ntfy-test-1" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch;

    try {
      const res = await processSmsDispatch({
        ntfyTopic: "flowdefender-4733",
        trigger: "BLOCKAGE",
        drainName: "Location 2",
        message: "Blockage detected!",
      });
      expect(res.statusCode).toBe(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.mode).toBe("mobile-push");
      expect(res.body.provider).toBe("ntfy");
      expect(res.body.status).toContain("ntfy:flowdefender-4733");
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("stores ESP32 readings, exposes latest/history/device status, and rejects invalid payloads", async () => {
    const bad = await ingestEsp32HardwareReading({ invalid: true });
    expect(bad.statusCode).toBe(400);
    expect(bad.body.ok).toBe(false);

    const emptyLatest = await getLatestReading();
    expect(emptyLatest.hasData).toBe(false);
    expect(emptyLatest.reading).toBeNull();

    const first = await ingestEsp32HardwareReading({
      deviceId: "FLOW-ESP32-01",
      location: "Location 2",
      state: "NORMAL",
      depth_cm: 1.8,
      rate_cm_min: 0.05,
      rain_pct: 5,
      float: false,
      message: "Normal.",
      timestamp: 12000,
    });
    expect(first.statusCode).toBe(201);
    expect(first.body.ok).toBe(true);

    const second = await ingestEsp32HardwareReading({
      deviceId: "FLOW-ESP32-01",
      location: "Location 2",
      state: "FLOOD WARNING",
      depth_cm: 6.5,
      rate_cm_min: 2.1,
      rain_pct: 70,
      float: true,
      message: "Flood warning at Location 2: water level dangerous.",
      timestamp: 14000,
    });
    expect(second.statusCode).toBe(201);

    const latest = await getLatestReading("FLOW-ESP32-01");
    expect(latest.hasData).toBe(true);
    expect(latest.reading?.state).toBe("FLOOD WARNING");
    expect(latest.reading?.depth_cm).toBe(6.5);
    expect(latest.reading?.float).toBe(true);

    const list = await getStoredReadings({ deviceId: "FLOW-ESP32-01", limit: 10 });
    expect(list.count).toBeGreaterThanOrEqual(2);
    expect(list.readings[0]?.state).toBe("FLOOD WARNING");

    const status = await getDeviceStatus("FLOW-ESP32-01");
    expect(status.online).toBe(true);
    expect(status.deviceId).toBe("FLOW-ESP32-01");
    expect(status.offlineThresholdMs).toBe(DEVICE_OFFLINE_MS);
  });

  it("triggers DEVICE_ONLINE alert on initial connection and avoids spamming subsequent normal ticks", async () => {
    const connectRes = await ingestEsp32HardwareReading(
      {
        deviceId: "FLOW-ESP32-02",
        location: "Location 2",
        state: "NORMAL",
        depth_cm: 1.5,
        rate_cm_min: 0.0,
        rain_pct: 0,
        float: false,
        message: "Normal.",
      },
      { to: "+919876543210" },
    );

    expect(connectRes.statusCode).toBe(201);
    expect(connectRes.body.smsTriggered).toBe("DEVICE_ONLINE");
    expect(connectRes.body.smsResult?.ok).toBe(true);
    expect(connectRes.body.smsResult?.to).toBe("+919876543210");

    const secondNormal = await ingestEsp32HardwareReading(
      {
        deviceId: "FLOW-ESP32-02",
        location: "Location 2",
        state: "NORMAL",
        depth_cm: 1.5,
        rate_cm_min: 0.0,
        rain_pct: 0,
        float: false,
        message: "Normal.",
      },
      { to: "+919876543210" },
    );

    expect(secondNormal.statusCode).toBe(201);
    expect(secondNormal.body.smsTriggered).toBeNull();
  });

  it("saves alert targets for bridge-initiated alerts and marks offline immediately on disconnect signal", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ id: "ntfy-test-1" }), { status: 200 }));

    const savedRes = await processSmsDispatch({
      saveConfigOnly: true,
      ntfyTopic: "flowdefender-test-bridge",
      to: "+919876543210",
    });
    expect(savedRes.statusCode).toBe(200);
    expect(savedRes.body.ok).toBe(true);

    const connectRes = await ingestEsp32HardwareReading({
      deviceId: "FLOW-ESP32-03",
      location: "Location 2",
      state: "NORMAL",
      depth_cm: 2.0,
      rate_cm_min: 0.0,
      rain_pct: 0,
      float: false,
      message: "Normal.",
    });

    expect(connectRes.statusCode).toBe(201);
    expect(connectRes.body.deviceStatus?.online).toBe(true);
    expect(connectRes.body.smsTriggered).toBe("DEVICE_ONLINE");
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const disconnectRes = await ingestEsp32HardwareReading({
      deviceId: "FLOW-ESP32-03",
      online: false,
    });

    expect(disconnectRes.statusCode).toBe(200);
    expect(disconnectRes.body.offline).toBe(true);
    expect(disconnectRes.body.deviceStatus?.online).toBe(false);
    expect(disconnectRes.body.smsTriggered).toBe("DEVICE_OFFLINE");
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});
