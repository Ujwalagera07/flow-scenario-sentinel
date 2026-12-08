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
import { getSavedAlertTarget, processSmsDispatch, type SendSmsResponseBody } from "./sms-server";

export const DEVICE_OFFLINE_MS = 15000;
const MAX_STORED_READINGS = 200;

export interface StoredDeviceRecord {
  deviceId: string;
  location: string;
  lastSeen: number;
  lastState: Condition;
  totalReadings: number;
}

export interface StoredEsp32Reading extends Esp32HardwarePayload {
  receivedAt: number;
}

interface StoredHardwareState {
  hydrated: boolean;
  latest: StoredEsp32Reading | null;
  history: StoredEsp32Reading[];
  devices: Record<string, StoredDeviceRecord>;
  lastConditionByDevice: Record<string, Condition>;
  heavyRainActiveByDevice: Record<
    string,
    { active: boolean; peakRainPct: number; peakDepthCm: number }
  >;
  lastPeriodicSmsAt: number;
}

const STORE_KEY = "__flowDefenderHardwareStore_v2";

function getStore(): StoredHardwareState {
  const g = globalThis as Record<string, unknown>;
  if (!g[STORE_KEY]) {
    g[STORE_KEY] = {
      hydrated: false,
      latest: null,
      history: [],
      devices: {},
      lastConditionByDevice: {},
      heavyRainActiveByDevice: {},
      lastPeriodicSmsAt: 0,
    } satisfies StoredHardwareState;
  }
  return g[STORE_KEY] as StoredHardwareState;
}

async function getFsModule() {
  if (typeof process === "undefined" || !process.versions?.node) return null;
  try {
    return await import("node:fs/promises");
  } catch {
    return null;
  }
}

function getStorageFilePath(): string {
  const cwd =
    typeof process !== "undefined" && typeof process.cwd === "function" ? process.cwd() : "";
  return cwd ? `${cwd}/data/esp32-readings.json` : "/tmp/esp32-readings.json";
}

async function ensureHydrated(store: StoredHardwareState): Promise<void> {
  if (store.hydrated) return;
  store.hydrated = true;

  const fs = await getFsModule();
  if (!fs) return;

  try {
    const raw = await fs.readFile(getStorageFilePath(), "utf8");
    const parsed = JSON.parse(raw) as {
      history?: StoredEsp32Reading[];
      devices?: Record<string, StoredDeviceRecord>;
    };
    if (Array.isArray(parsed.history) && parsed.history.length > 0 && store.history.length === 0) {
      store.history = parsed.history.slice(0, MAX_STORED_READINGS);
      store.latest = store.history[0] ?? null;
    }
    if (parsed.devices && Object.keys(store.devices).length === 0) {
      store.devices = parsed.devices;
    }
  } catch {
    // Ignore when no persistence file exists yet or filesystem is read-only
  }
}

async function persistStore(store: StoredHardwareState): Promise<void> {
  const fs = await getFsModule();
  if (!fs) return;

  const filePath = getStorageFilePath();
  const dir = filePath.slice(0, filePath.lastIndexOf("/"));
  try {
    if (dir) {
      await fs.mkdir(dir, { recursive: true });
    }
    await fs.writeFile(
      filePath,
      JSON.stringify({
        latest: store.latest,
        devices: store.devices,
        history: store.history.slice(0, MAX_STORED_READINGS),
      }),
      "utf8",
    );
  } catch {
    // Serverless environments with read-only root fall back gracefully to in-memory storage
  }
}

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

/** Validates and stores an ESP32 JSON reading, updates device last-seen, and evaluates alerts. */
export async function ingestEsp32HardwareReading(
  rawBody: unknown,
  options?: {
    to?: string | undefined;
    webhookUrl?: string | undefined;
    deviceId?: string | undefined;
    ntfyTopic?: string | undefined;
  },
): Promise<{
  statusCode: number;
  body: {
    ok: boolean;
    error?: string;
    reading?: StoredEsp32Reading;
    payload?: StoredEsp32Reading;
    deviceStatus?: ReturnType<typeof buildDeviceStatusSnapshot>;
    offline?: boolean;
    smsTriggered?: SmsTriggerType | null;
    smsResult?: SendSmsResponseBody | null;
  };
}> {
  const store = getStore();
  await ensureHydrated(store);

  if (
    rawBody &&
    typeof rawBody === "object" &&
    (rawBody as Record<string, unknown>)["online"] === false
  ) {
    const obj = rawBody as Record<string, unknown>;
    const rawDeviceId = obj["deviceId"];
    const deviceId =
      typeof rawDeviceId === "string" && rawDeviceId.trim()
        ? rawDeviceId.trim()
        : options?.deviceId?.trim() || "FLOW-ESP32-01";
    const now = Date.now();
    const prevDevice = store.devices[deviceId];
    const wasOnline = Boolean(prevDevice && now - prevDevice.lastSeen <= DEVICE_OFFLINE_MS);

    store.devices[deviceId] = {
      deviceId,
      location: prevDevice?.location ?? store.latest?.location ?? "Location 2",
      lastSeen: 0,
      lastState: prevDevice?.lastState ?? store.latest?.state ?? "NORMAL",
      totalReadings: prevDevice?.totalReadings ?? 0,
    };

    if (store.latest && store.latest.deviceId === deviceId) {
      store.latest = {
        ...store.latest,
        receivedAt: 0,
      };
    }

    await persistStore(store);

    const savedTarget = getSavedAlertTarget();
    const resolvedTo = options?.to ?? savedTarget.to;
    const resolvedNtfy = options?.ntfyTopic ?? savedTarget.ntfyTopic;
    const resolvedTelegramToken = savedTarget.telegramBotToken;
    const resolvedTelegramChatId = savedTarget.telegramChatId;
    const resolvedWebhook = options?.webhookUrl ?? savedTarget.webhookUrl;

    const hasServerTarget = Boolean(
      resolvedTo ||
      resolvedNtfy ||
      resolvedWebhook ||
      (resolvedTelegramToken && resolvedTelegramChatId) ||
      process.env["DEFAULT_SMS_NUMBER"] ||
      process.env["FIXED_SMS_NUMBER"] ||
      process.env["NTFY_TOPIC"] ||
      (process.env["TELEGRAM_BOT_TOKEN"] && process.env["TELEGRAM_CHAT_ID"]),
    );

    let smsResult: SendSmsResponseBody | null = null;
    let smsTriggered: SmsTriggerType | null = null;

    if (wasOnline && hasServerTarget) {
      const basePayload: Esp32HardwarePayload =
        store.latest && store.latest.deviceId === deviceId
          ? { ...store.latest, timestamp: now }
          : {
              deviceId,
              location: prevDevice?.location ?? "Location 2",
              state: prevDevice?.lastState ?? "NORMAL",
              depth_cm: 0,
              rate_cm_min: 0,
              rain_pct: 0,
              float: false,
              message: "ESP32 connection stopped.",
              timestamp: now,
              sensor_height_cm: 10,
            };
      const baseDrain = makeHardwareDrain(basePayload);
      const offlineDrain: Drain = {
        ...baseDrain,
        reading: {
          ...baseDrain.reading,
          online: false,
          timestamp: now,
        },
      };
      const offlineSnapshot = buildHardwareOutputSnapshot(
        offlineDrain,
        demoSettings,
        deviceId,
        false,
      );
      const smsText = formatHardwareSmsBody(
        "DEVICE_OFFLINE",
        offlineSnapshot,
        "ESP32 connection stopped.",
      );
      const dispatched = await processSmsDispatch({
        to: resolvedTo,
        ntfyTopic: resolvedNtfy,
        telegramBotToken: resolvedTelegramToken,
        telegramChatId: resolvedTelegramChatId,
        message: smsText,
        trigger: "DEVICE_OFFLINE",
        deviceId,
        drainId: offlineDrain.id,
        drainName: offlineDrain.name,
        webhookUrl: resolvedWebhook,
        hardwareOutput: offlineSnapshot,
      });
      smsTriggered = "DEVICE_OFFLINE";
      smsResult = dispatched.body;
    }

    return {
      statusCode: 200,
      body: {
        ok: true,
        offline: true,
        deviceStatus: buildDeviceStatusSnapshot(store, deviceId),
        smsTriggered,
        smsResult,
      },
    };
  }

  const normalized = normalizeEsp32Payload(rawBody);
  if (!normalized) {
    return {
      statusCode: 400,
      body: {
        ok: false,
        error:
          "Invalid ESP32 JSON payload. Expected { deviceId, location, state, depth_cm, rate_cm_min, rain_pct, float, message, timestamp }.",
      },
    };
  }

  const deviceId = options?.deviceId?.trim() || normalized.deviceId || "FLOW-ESP32-01";
  const receivedAt = Date.now();
  const stored: StoredEsp32Reading = {
    ...normalized,
    deviceId,
    timestamp: normalized.timestamp || receivedAt,
    receivedAt,
  };

  store.latest = stored;
  store.history = [stored, ...store.history].slice(0, MAX_STORED_READINGS);

  const prevDevice = store.devices[deviceId];
  const wasOnline = Boolean(prevDevice && receivedAt - prevDevice.lastSeen <= DEVICE_OFFLINE_MS);
  store.devices[deviceId] = {
    deviceId,
    location: stored.location,
    lastSeen: receivedAt,
    lastState: stored.state,
    totalReadings: (prevDevice?.totalReadings ?? 0) + 1,
  };

  await persistStore(store);

  const drain = makeHardwareDrain(stored);
  const snapshot = buildHardwareOutputSnapshot(drain, demoSettings, deviceId, false);

  const prevCondition = store.lastConditionByDevice[deviceId] ?? null;
  const rainState = store.heavyRainActiveByDevice[deviceId] ?? {
    active: false,
    peakRainPct: 0,
    peakDepthCm: 0,
  };

  let triggerToSend: SmsTriggerType | null = null;
  let extraNote: string | undefined;

  if (stored.state === "POSSIBLE BLOCKAGE" && prevCondition !== "POSSIBLE BLOCKAGE") {
    triggerToSend = "BLOCKAGE";
    extraNote = "ESP32 detected rapid rise or persistent high level.";
  } else if (stored.state === "FLOOD WARNING" && prevCondition !== "FLOOD WARNING") {
    triggerToSend = "FLOOD_WARNING";
    extraNote = "ESP32 flood warning latched (depth >= flood threshold or float wet).";
  } else if (stored.rain_pct >= 40) {
    if (!rainState.active) {
      store.heavyRainActiveByDevice[deviceId] = {
        active: true,
        peakRainPct: stored.rain_pct,
        peakDepthCm: stored.depth_cm,
      };
      triggerToSend = "HEAVY_RAIN";
      extraNote = `Heavy rain detected (${stored.rain_pct}%). Post-rain summary will follow when rain stops.`;
    } else {
      store.heavyRainActiveByDevice[deviceId] = {
        active: true,
        peakRainPct: Math.max(rainState.peakRainPct, stored.rain_pct),
        peakDepthCm: Math.max(rainState.peakDepthCm, stored.depth_cm),
      };
    }
  } else if (rainState.active && stored.rain_pct < 10) {
    triggerToSend = "HEAVY_RAIN";
    extraNote = `After heavy rain summary: peak rain ${rainState.peakRainPct}%, peak depth ${rainState.peakDepthCm.toFixed(1)} cm.`;
    store.heavyRainActiveByDevice[deviceId] = {
      active: false,
      peakRainPct: 0,
      peakDepthCm: 0,
    };
  } else if (!wasOnline) {
    triggerToSend = "DEVICE_ONLINE";
    extraNote = "ESP32 hardware connected and started sending live readings.";
  }

  const fourHoursMs = 4 * 60 * 60 * 1000;
  if (
    !triggerToSend &&
    (store.lastPeriodicSmsAt === 0 || receivedAt - store.lastPeriodicSmsAt >= fourHoursMs)
  ) {
    if (store.lastPeriodicSmsAt === 0) {
      store.lastPeriodicSmsAt = receivedAt;
    } else {
      triggerToSend = "PERIODIC_4H";
      extraNote = "Scheduled 4-hour ESP32 hardware status report.";
      store.lastPeriodicSmsAt = receivedAt;
    }
  }

  store.lastConditionByDevice[deviceId] = stored.state;

  const savedTarget = getSavedAlertTarget();
  const resolvedTo = options?.to ?? savedTarget.to;
  const resolvedNtfy = options?.ntfyTopic ?? savedTarget.ntfyTopic;
  const resolvedTelegramToken = savedTarget.telegramBotToken;
  const resolvedTelegramChatId = savedTarget.telegramChatId;
  const resolvedWebhook = options?.webhookUrl ?? savedTarget.webhookUrl;

  let smsResult: SendSmsResponseBody | null = null;
  const hasServerTarget = Boolean(
    resolvedTo ||
    resolvedNtfy ||
    resolvedWebhook ||
    (resolvedTelegramToken && resolvedTelegramChatId) ||
    process.env["DEFAULT_SMS_NUMBER"] ||
    process.env["FIXED_SMS_NUMBER"] ||
    process.env["NTFY_TOPIC"] ||
    (process.env["TELEGRAM_BOT_TOKEN"] && process.env["TELEGRAM_CHAT_ID"]),
  );

  if (triggerToSend && hasServerTarget) {
    const smsText = formatHardwareSmsBody(triggerToSend, snapshot, extraNote);
    const dispatched = await processSmsDispatch({
      to: resolvedTo,
      ntfyTopic: resolvedNtfy,
      telegramBotToken: resolvedTelegramToken,
      telegramChatId: resolvedTelegramChatId,
      message: smsText,
      trigger: triggerToSend,
      deviceId,
      drainId: drain.id,
      drainName: stored.location,
      webhookUrl: resolvedWebhook,
      hardwareOutput: snapshot,
    });
    smsResult = dispatched.body;
  }

  return {
    statusCode: 201,
    body: {
      ok: true,
      reading: stored,
      payload: stored,
      deviceStatus: buildDeviceStatusSnapshot(store, deviceId),
      smsTriggered: triggerToSend,
      smsResult,
    },
  };
}

function buildDeviceStatusSnapshot(store: StoredHardwareState, deviceId?: string) {
  const now = Date.now();
  const targetId = deviceId?.trim() || store.latest?.deviceId || "FLOW-ESP32-01";
  const record = store.devices[targetId] ?? null;
  const lastSeen = record?.lastSeen ?? null;
  const ageMs = lastSeen !== null ? Math.max(0, now - lastSeen) : null;
  const online = Boolean(lastSeen !== null && ageMs !== null && ageMs <= DEVICE_OFFLINE_MS);

  return {
    ok: true as const,
    deviceId: targetId,
    location: record?.location ?? store.latest?.location ?? "Location 2",
    online,
    lastSeen,
    lastState: record?.lastState ?? store.latest?.state ?? null,
    ageMs,
    offlineThresholdMs: DEVICE_OFFLINE_MS,
    totalReadings: record?.totalReadings ?? store.history.length,
    devices: Object.values(store.devices).map((d) => ({
      ...d,
      online: now - d.lastSeen <= DEVICE_OFFLINE_MS,
    })),
  };
}

export async function getLatestReading(deviceId?: string) {
  const store = getStore();
  await ensureHydrated(store);
  const cleanId = deviceId?.trim();
  const reading = cleanId
    ? (store.history.find((r) => r.deviceId === cleanId) ?? null)
    : store.latest;

  return {
    ok: true as const,
    hasData: Boolean(reading),
    reading,
    deviceStatus: buildDeviceStatusSnapshot(store, cleanId),
  };
}

export async function getStoredReadings(options?: {
  deviceId?: string | undefined;
  limit?: number | undefined;
}) {
  const store = getStore();
  await ensureHydrated(store);
  const cleanId = options?.deviceId?.trim();
  const limit = Math.max(1, Math.min(MAX_STORED_READINGS, options?.limit ?? 50));
  const filtered = cleanId ? store.history.filter((r) => r.deviceId === cleanId) : store.history;

  return {
    ok: true as const,
    count: Math.min(filtered.length, limit),
    totalStored: filtered.length,
    readings: filtered.slice(0, limit),
    deviceStatus: buildDeviceStatusSnapshot(store, cleanId),
  };
}

export async function getDeviceStatus(deviceId?: string) {
  const store = getStore();
  await ensureHydrated(store);
  return buildDeviceStatusSnapshot(store, deviceId);
}

export function getLatestHardwareState() {
  const store = getStore();
  const latest = store.latest;
  const connected = Boolean(latest && Date.now() - latest.receivedAt <= DEVICE_OFFLINE_MS);
  return {
    ok: true,
    connected,
    latest,
    history: store.history,
  };
}

export function resetHardwareStoreForTests() {
  const g = globalThis as Record<string, unknown>;
  g[STORE_KEY] = {
    hydrated: true,
    latest: null,
    history: [],
    devices: {},
    lastConditionByDevice: {},
    heavyRainActiveByDevice: {},
    lastPeriodicSmsAt: 0,
  } satisfies StoredHardwareState;
}

/** Fetches the latest feed from ThingSpeak (matching field1..field4 in the ESP32 sketch). */
export async function fetchThingSpeakReading(
  channelId: string,
  readApiKey = "",
): Promise<{ ok: true; payload: StoredEsp32Reading } | { ok: false; error: string }> {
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
      deviceId: `THINGSPEAK-${cleanChannel}`,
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
    const store = getStore();
    const stored: StoredEsp32Reading = { ...payload, receivedAt: Date.now() };
    store.latest = stored;
    return { ok: true, payload: stored };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to reach ThingSpeak",
    };
  }
}
