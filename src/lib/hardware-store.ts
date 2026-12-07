import {
  buildHardwareOutputSnapshot,
  demoSettings,
  ESP32_STATES,
  esp32ToSensorReading,
  formatHardwareSmsBody,
  normalizeEsp32Payload,
  type Condition,
  type Drain,
  type Esp32HardwarePayload,
  type SmsTriggerType,
} from "@/features/monitoring/engine";
import { processSmsDispatch, type SendSmsResponseBody } from "./sms-server";

interface StoredHardwareState {
  latest: Esp32HardwarePayload | null;
  history: Esp32HardwarePayload[];
  lastCondition: Condition | null;
  heavyRainActive: boolean;
  peakRainPct: number;
  peakDepthCm: number;
  lastPeriodicSmsAt: number;
}

const store: StoredHardwareState = {
  latest: null,
  history: [],
  lastCondition: null,
  heavyRainActive: false,
  peakRainPct: 0,
  peakDepthCm: 0,
  lastPeriodicSmsAt: 0,
};

function makeHardwareDrain(payload: Esp32HardwarePayload): Drain {
  const reading = esp32ToSensorReading(payload);
  return {
    id: "DR-001",
    name: payload.location || "Location 2",
    area: "ESP32 Hardware Node",
    reading,
    history: [],
    x: 20,
    y: 23,
  };
}

/** Ingests an ESP32 JSON reading, updates in-memory telemetry, and triggers SMS when rules match. */
export async function ingestEsp32HardwareReading(
  rawBody: unknown,
  options?: {
    to?: string | undefined;
    webhookUrl?: string | undefined;
    deviceId?: string | undefined;
  },
): Promise<{
  statusCode: number;
  body: {
    ok: boolean;
    error?: string;
    payload?: Esp32HardwarePayload;
    smsTriggered?: SmsTriggerType | null;
    smsResult?: SendSmsResponseBody | null;
  };
}> {
  const payload = normalizeEsp32Payload(rawBody);
  if (!payload) {
    return {
      statusCode: 400,
      body: {
        ok: false,
        error:
          "Invalid ESP32 JSON payload. Expected { location, state, depth_cm, rate_cm_min, rain_pct, float, message }.",
      },
    };
  }

  store.latest = payload;
  store.history = [payload, ...store.history].slice(0, 20);

  const drain = makeHardwareDrain(payload);
  const deviceId = options?.deviceId?.trim() || "FLOW-ESP32-01";
  const snapshot = buildHardwareOutputSnapshot(drain, demoSettings, deviceId, false);

  let triggerToSend: SmsTriggerType | null = null;
  let extraNote: string | undefined;

  if (payload.state === "POSSIBLE BLOCKAGE" && store.lastCondition !== "POSSIBLE BLOCKAGE") {
    triggerToSend = "BLOCKAGE";
    extraNote = "ESP32 detected rapid rise or persistent high level.";
  } else if (payload.state === "FLOOD WARNING" && store.lastCondition !== "FLOOD WARNING") {
    triggerToSend = "FLOOD_WARNING";
    extraNote = "ESP32 flood warning latched (depth >= flood threshold or float wet).";
  } else if (payload.rain_pct >= 40) {
    if (!store.heavyRainActive) {
      store.heavyRainActive = true;
      store.peakRainPct = payload.rain_pct;
      store.peakDepthCm = payload.depth_cm;
      triggerToSend = "HEAVY_RAIN";
      extraNote = `Heavy rain detected (${payload.rain_pct}%). Post-rain summary will follow when rain stops.`;
    } else {
      store.peakRainPct = Math.max(store.peakRainPct, payload.rain_pct);
      store.peakDepthCm = Math.max(store.peakDepthCm, payload.depth_cm);
    }
  } else if (store.heavyRainActive && payload.rain_pct < 10) {
    triggerToSend = "HEAVY_RAIN";
    extraNote = `After heavy rain summary: peak rain ${store.peakRainPct}%, peak depth ${store.peakDepthCm.toFixed(1)} cm.`;
    store.heavyRainActive = false;
    store.peakRainPct = 0;
    store.peakDepthCm = 0;
  }

  const now = Date.now();
  const fourHoursMs = 4 * 60 * 60 * 1000;
  if (
    !triggerToSend &&
    (store.lastPeriodicSmsAt === 0 || now - store.lastPeriodicSmsAt >= fourHoursMs)
  ) {
    if (store.lastPeriodicSmsAt === 0) {
      store.lastPeriodicSmsAt = now;
    } else {
      triggerToSend = "PERIODIC_4H";
      extraNote = "Scheduled 4-hour ESP32 hardware status report.";
      store.lastPeriodicSmsAt = now;
    }
  }

  store.lastCondition = payload.state;

  let smsResult: SendSmsResponseBody | null = null;
  if (
    triggerToSend &&
    (options?.to || process.env["DEFAULT_SMS_NUMBER"] || process.env["FIXED_SMS_NUMBER"])
  ) {
    const smsText = formatHardwareSmsBody(triggerToSend, snapshot, extraNote);
    const dispatched = await processSmsDispatch({
      to: options?.to,
      message: smsText,
      trigger: triggerToSend,
      deviceId,
      drainId: drain.id,
      drainName: payload.location,
      webhookUrl: options?.webhookUrl,
      hardwareOutput: snapshot,
    });
    smsResult = dispatched.body;
  }

  return {
    statusCode: 200,
    body: {
      ok: true,
      payload,
      smsTriggered: triggerToSend,
      smsResult,
    },
  };
}

export function getLatestHardwareState() {
  const latest = store.latest;
  const connected = Boolean(latest && Date.now() - latest.timestamp <= 30000);
  return {
    ok: true,
    connected,
    latest,
    history: store.history,
  };
}

/** Fetches the latest feed from ThingSpeak (matching field1..field4 in the ESP32 sketch). */
export async function fetchThingSpeakReading(
  channelId: string,
  readApiKey = "",
): Promise<{ ok: true; payload: Esp32HardwarePayload } | { ok: false; error: string }> {
  const cleanChannel = channelId.replace(/\D/g, "");
  if (!cleanChannel) {
    return { ok: false, error: "Invalid ThingSpeak channel ID." };
  }
  const keyParam = readApiKey.trim() ? `?api_key=${encodeURIComponent(readApiKey.trim())}` : "";
  const url = `https://api.thingspeak.com/channels/${cleanChannel}/feeds/last.json${keyParam}`;

  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) {
      return { ok: false, error: `ThingSpeak returned HTTP ${res.status}` };
    }
    const feed = (await res.json()) as Record<string, unknown>;
    const depth = Number(feed["field1"] ?? 0);
    const rate = Number(feed["field2"] ?? 0);
    const rainPct = Number(feed["field3"] ?? 0);
    const stateIndex = Math.round(Number(feed["field4"] ?? 0));
    const state = ESP32_STATES[stateIndex] ?? "NORMAL";

    const payload = normalizeEsp32Payload({
      location: `ThingSpeak #${cleanChannel}`,
      state,
      depth_cm: Number.isFinite(depth) ? depth : 0,
      rate_cm_min: Number.isFinite(rate) ? rate : 0,
      rain_pct: Number.isFinite(rainPct) ? rainPct : 0,
      float: state === "FLOOD WARNING",
      message: `ThingSpeak feed (${state}) at ${typeof feed["created_at"] === "string" ? feed["created_at"] : "latest"}`,
      timestamp:
        typeof feed["created_at"] === "string"
          ? Date.parse(feed["created_at"]) || Date.now()
          : Date.now(),
    });
    if (!payload) {
      return { ok: false, error: "ThingSpeak feed contained invalid sensor values." };
    }
    store.latest = payload;
    return { ok: true, payload };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to reach ThingSpeak",
    };
  }
}
