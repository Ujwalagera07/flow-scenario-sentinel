import { afterEach, describe, expect, it } from "vitest";
import { ingestEsp32HardwareReading } from "@/lib/hardware-store";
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

afterEach(() => {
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

    expect(res.statusCode).toBe(200);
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
});
