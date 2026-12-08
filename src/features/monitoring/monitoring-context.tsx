import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { toast } from "sonner";

import {
  buildHardwareOutputSnapshot,
  classify,
  createDrains,
  defaultSmsSettings,
  demoSettings,
  esp32HistoryToTrendPoints,
  esp32ToSensorReading,
  formatHardwareSmsBody,
  FOUR_HOURS_MS,
  isValidPhoneNumber,
  makeHistory,
  normalizeEsp32Payload,
  normalizePhoneNumber,
  scenarios,
  seedTime,
  type Condition,
  type DetectionSettings,
  type Drain,
  type DrainAlert,
  type Esp32HardwarePayload,
  type SensorReading,
  type SmsMessageLog,
  type SmsSettings,
  type SmsTriggerType,
  type TrendPoint,
} from "./engine";
import type { SendSmsResponseBody, SmsBackendStatus } from "@/lib/sms-server";

const SMS_STORAGE_KEY = "flow_defender_sms_settings";

// ========================================
// CONFIGURATION
// ========================================

export type OperatingMode = "SIMULATION" | "HARDWARE";

export const HARDWARE_DRAIN_ID = "DR-001";

const HARDWARE_TIMEOUT_MS = 15000;

const initialDrains = createDrains().map((d) =>
  d.id === HARDWARE_DRAIN_ID ? { ...d, reading: { ...d.reading, online: false } } : d,
);

// ========================================
// HARDWARE STATUS
// ========================================

export interface HardwareStatus {
  connected: boolean;
  lastSeen: number | null;
  deviceId: string;
  error: string | null;
}

export interface HardwareSourceConfig {
  kind: "backend" | "esp32-ip" | "thingspeak";
  esp32Url: string;
  channelId: string;
  readApiKey: string;
}

const initialHardwareSource: HardwareSourceConfig = {
  kind: "backend",
  esp32Url: "http://192.168.4.1/api",
  channelId: "",
  readApiKey: "",
};

const initialHardwareStatus: HardwareStatus = {
  connected: false,
  lastSeen: null,
  deviceId: "FLOW-ESP32-01",
  error: null,
};

// ========================================
// INITIAL ALERTS & TRACKING
// ========================================

function initialAlerts(): DrainAlert[] {
  return initialDrains
    .filter((d) =>
      ["POSSIBLE BLOCKAGE", "FLOOD WARNING", "SENSOR FAULT"].includes(
        classify(d.reading, demoSettings).condition,
      ),
    )
    .map((d, i) => ({
      id: `AL-${i + 1}`,
      drainId: d.id,
      location: d.name,
      ...classify(d.reading, demoSettings),
      timestamp: seedTime - i * 180000,
      status: "Active" as const,
    }));
}

function buildInitialConditionMap(): Record<string, Condition> {
  const map: Record<string, Condition> = {};
  initialDrains.forEach((d) => {
    map[d.id] = classify(d.reading, demoSettings).condition;
  });
  return map;
}

const triggerToastLabels: Record<SmsTriggerType, string> = {
  HEAVY_RAIN: "Heavy rain",
  BLOCKAGE: "Blockage",
  PERIODIC_4H: "4-hour status",
  FLOOD_WARNING: "Flood warning",
  DEVICE_ONLINE: "ESP32 connected",
  DEVICE_OFFLINE: "ESP32 offline",
  MANUAL_TEST: "Hardware test",
};

// ========================================
// CONTEXT INTERFACE
// ========================================

interface MonitoringState {
  drains: Drain[];
  alerts: DrainAlert[];
  settings: DetectionSettings;

  selectedId: string;
  setSelectedId: (id: string) => void;

  playing: boolean;
  setPlaying: (v: boolean) => void;

  scenario: string;
  simulate: (id: string) => void;
  manual: (level: number, rain: number, previous: number) => void;

  updateSettings: (settings: DetectionSettings) => void;
  updateAlert: (id: string, status: DrainAlert["status"]) => void;
  reset: () => void;

  // Hardware integration
  mode: OperatingMode;
  setMode: (mode: OperatingMode) => void;
  hardwareStatus: HardwareStatus;
  hardwareSource: HardwareSourceConfig;
  setHardwareSource: (next: HardwareSourceConfig) => void;
  receiveHardwareReading: (
    reading: SensorReading,
    locationName?: string,
    realHistory?: TrendPoint[],
    deviceId?: string,
    lastSeen?: number,
    online?: boolean,
  ) => void;
  pushEsp32Payload: (raw: unknown) => Promise<boolean>;
  syncHardwareNow: () => Promise<void>;

  // Hardware SMS notifications
  smsSettings: SmsSettings;
  updateSmsSettings: (next: SmsSettings) => void;
  smsLogs: SmsMessageLog[];
  smsBackendStatus: SmsBackendStatus | null;
  lastPeriodicSmsAt: number;
  nextPeriodicSmsAt: number;
  currentTimeMs: number;
  sendManualSms: (trigger?: SmsTriggerType, drainId?: string, extraNote?: string) => void;
  clearSmsLogs: () => void;
}

const MonitoringContext = createContext<MonitoringState | null>(null);

// ========================================
// PROVIDER
// ========================================

export function MonitoringProvider({ children }: { children: ReactNode }) {
  const [drains, setDrains] = useState(initialDrains);
  const [alerts, setAlerts] = useState(initialAlerts);
  const [settings, setSettings] = useState(demoSettings);

  const [selectedId, setSelectedId] = useState(HARDWARE_DRAIN_ID);

  const [playing, setPlaying] = useState(true);

  const [scenario, setScenario] = useState("");

  const [mode, setModeState] = useState<OperatingMode>("SIMULATION");

  const [hardwareStatus, setHardwareStatus] = useState<HardwareStatus>(initialHardwareStatus);
  const [hardwareSource, setHardwareSource] = useState<HardwareSourceConfig>(initialHardwareSource);

  // Hardware SMS state
  const [smsSettings, setSmsSettings] = useState<SmsSettings>(defaultSmsSettings);
  const [smsLogs, setSmsLogs] = useState<SmsMessageLog[]>([]);
  const [smsBackendStatus, setSmsBackendStatus] = useState<SmsBackendStatus | null>(null);
  const [lastPeriodicSmsAt, setLastPeriodicSmsAt] = useState<number>(seedTime);
  const [currentTimeMs, setCurrentTimeMs] = useState<number>(seedTime);

  // Refs to avoid stale closures across timers & hardware callbacks
  const drainsRef = useRef(drains);
  drainsRef.current = drains;

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const alertsRef = useRef(alerts);
  alertsRef.current = alerts;

  const smsSettingsRef = useRef(smsSettings);
  smsSettingsRef.current = smsSettings;

  const smsBackendRef = useRef(smsBackendStatus);
  smsBackendRef.current = smsBackendStatus;

  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;

  const modeRef = useRef(mode);
  modeRef.current = mode;

  const hardwareStatusRef = useRef(hardwareStatus);
  hardwareStatusRef.current = hardwareStatus;

  const hardwareSourceRef = useRef(hardwareSource);
  hardwareSourceRef.current = hardwareSource;

  const lastHardwareTimestampRef = useRef<number>(0);
  const wasHardwareConnectedRef = useRef<boolean>(false);

  const prevConditionRef = useRef<Record<string, Condition>>(buildInitialConditionMap());
  const heavyRainRef = useRef<
    Record<string, { active: boolean; peakRain: number; peakLevel: number }>
  >({});

  // ========================================
  // MODE SWITCHING
  // ========================================

  function setMode(nextMode: OperatingMode) {
    setModeState(nextMode);

    if (nextMode === "HARDWARE") {
      setPlaying(false);
    }
  }

  // ========================================
  // HARDWARE SMS DISPATCH
  // ========================================

  function dispatchSms(
    trigger: SmsTriggerType,
    drain: Drain,
    reading: SensorReading,
    extraNote?: string,
    showToast = true,
  ) {
    const activeSms = smsSettingsRef.current;
    const backend = smsBackendRef.current;
    const currentSettings = settingsRef.current;
    const hwStatus = hardwareStatusRef.current;
    const result = classify(reading, currentSettings);

    const matchingAlert = alertsRef.current.find(
      (a) => a.drainId === drain.id && a.condition === result.condition && a.status !== "Resolved",
    );
    const isAck = matchingAlert?.status === "Acknowledged";

    const snapshot = buildHardwareOutputSnapshot(
      { ...drain, reading },
      currentSettings,
      hwStatus.deviceId,
      isAck,
    );
    const body = formatHardwareSmsBody(trigger, snapshot, extraNote);
    const logId = `SMS-${drain.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const timestamp = Date.now();

    const hasGivenNumber = isValidPhoneNumber(activeSms.mobileNumber);
    const hasFixedNumber = Boolean(backend?.hasFixedNumber);
    const cleanNtfyTopic = activeSms.ntfyTopic.trim().replace(/[^a-zA-Z0-9_-]/g, "");
    const hasTelegram = Boolean(
      activeSms.telegramBotToken.trim() && activeSms.telegramChatId.trim(),
    );
    const hasAnyTarget =
      hasGivenNumber ||
      hasFixedNumber ||
      Boolean(cleanNtfyTopic) ||
      Boolean(backend?.hasNtfyTopic) ||
      hasTelegram ||
      Boolean(backend?.hasTelegram);

    if (!hasAnyTarget) {
      const skippedEntry: SmsMessageLog = {
        id: logId,
        recipient: activeSms.mobileNumber.trim() || "Not configured",
        trigger,
        drainId: drain.id,
        drainName: drain.name,
        condition: result.condition,
        body,
        hardwareOutput: snapshot,
        timestamp,
        deliveryStatus: "Skipped (No mobile number or topic)",
      };
      setSmsLogs((prev) => [skippedEntry, ...prev].slice(0, 100));
      if (showToast) {
        toast.info(`${triggerToastLabels[trigger]} alert ready (add number or free ntfy topic)`, {
          description:
            "Enter a mobile number or a free ntfy Mobile Topic in SMS Alerts to receive alerts.",
        });
      }
      return;
    }

    const recipient = hasGivenNumber
      ? normalizePhoneNumber(activeSms.mobileNumber)
      : cleanNtfyTopic
        ? `ntfy:${cleanNtfyTopic}`
        : hasFixedNumber
          ? `Fixed (${backend?.fixedNumberMasked ?? "Server default"})`
          : hasTelegram
            ? `Telegram (${activeSms.telegramChatId.trim()})`
            : "Mobile Alert";
    const webhookUrl = activeSms.webhookUrl.trim();

    if (
      activeSms.browserNotify &&
      typeof window !== "undefined" &&
      "Notification" in window &&
      window.Notification.permission === "granted"
    ) {
      try {
        new window.Notification(`Flow Defender · ${triggerToastLabels[trigger]}`, {
          body: `${drain.name}: ${snapshot.condition} · ${snapshot.waterLevelCm.toFixed(1)} cm`,
        });
      } catch {
        // Ignore browser notification errors
      }
    }

    const entry: SmsMessageLog = {
      id: logId,
      recipient,
      trigger,
      drainId: drain.id,
      drainName: drain.name,
      condition: result.condition,
      body,
      hardwareOutput: snapshot,
      timestamp,
      deliveryStatus: "Sending via backend...",
    };

    setSmsLogs((prev) => [entry, ...prev].slice(0, 100));

    void fetch("/api/send-sms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        to: hasGivenNumber ? recipient : undefined,
        ntfyTopic: cleanNtfyTopic || undefined,
        telegramBotToken: activeSms.telegramBotToken.trim() || undefined,
        telegramChatId: activeSms.telegramChatId.trim() || undefined,
        message: body,
        trigger,
        deviceId: snapshot.deviceId,
        drainId: drain.id,
        drainName: drain.name,
        webhookUrl: webhookUrl || undefined,
        hardwareOutput: snapshot,
      }),
    })
      .then(async (res) => {
        const data = (await res.json().catch(() => null)) as SendSmsResponseBody | null;
        if (!res.ok || !data?.ok) {
          const reason = data?.error || data?.status || `HTTP ${res.status}`;
          setSmsLogs((prev) =>
            prev.map((item) =>
              item.id === logId ? { ...item, deliveryStatus: `Failed (${reason})` } : item,
            ),
          );
          if (showToast) {
            toast.error(`SMS failed for ${recipient}`, { description: reason });
          }
          return;
        }

        const finalRecipient = hasGivenNumber ? (data.to ?? recipient) : recipient;
        setSmsLogs((prev) =>
          prev.map((item) =>
            item.id === logId
              ? { ...item, recipient: finalRecipient, deliveryStatus: data.status }
              : item,
          ),
        );

        if (showToast) {
          toast.success(`SMS sent (${triggerToastLabels[trigger]}) to ${finalRecipient}`, {
            description: `${data.status} · ${drain.name} (${snapshot.waterLevelCm.toFixed(1)} cm)`,
            duration: 6000,
          });
        }
      })
      .catch((err) => {
        const reason = err instanceof Error ? err.message : "Network error";
        setSmsLogs((prev) =>
          prev.map((item) =>
            item.id === logId ? { ...item, deliveryStatus: `Failed (${reason})` } : item,
          ),
        );
        if (showToast) {
          toast.error(`SMS request failed for ${recipient}`, { description: reason });
        }
      });
  }

  function sendManualSms(
    trigger: SmsTriggerType = "MANUAL_TEST",
    drainId?: string,
    extraNote?: string,
  ) {
    const targetId =
      drainId ?? (modeRef.current === "HARDWARE" ? HARDWARE_DRAIN_ID : selectedIdRef.current);
    const drain = drainsRef.current.find((d) => d.id === targetId) ?? drainsRef.current[0];
    if (!drain) return;

    if (trigger === "PERIODIC_4H") {
      const now = Date.now();
      setLastPeriodicSmsAt(now);
      setCurrentTimeMs(now);
    }

    dispatchSms(trigger, drain, drain.reading, extraNote, true);
  }

  function syncSmsTargetToServer(target: SmsSettings) {
    const cleanNtfy = target.ntfyTopic.trim().replace(/[^a-zA-Z0-9_-]/g, "");
    const cleanTo = isValidPhoneNumber(target.mobileNumber)
      ? normalizePhoneNumber(target.mobileNumber)
      : "";
    const cleanToken = target.telegramBotToken.trim();
    const cleanChatId = target.telegramChatId.trim();
    const cleanWebhook = target.webhookUrl.trim();

    if (!cleanNtfy && !cleanTo && !(cleanToken && cleanChatId) && !cleanWebhook) {
      return;
    }

    void fetch("/api/send-sms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        saveConfigOnly: true,
        to: cleanTo || undefined,
        ntfyTopic: cleanNtfy || undefined,
        telegramBotToken: cleanToken || undefined,
        telegramChatId: cleanChatId || undefined,
        webhookUrl: cleanWebhook || undefined,
      }),
    }).catch(() => {
      // Ignore transient config sync errors
    });
  }

  function updateSmsSettings(next: SmsSettings) {
    const normalized: SmsSettings = {
      ...next,
      mobileNumber: normalizePhoneNumber(next.mobileNumber),
      ntfyTopic: next.ntfyTopic.trim().replace(/[^a-zA-Z0-9_-]/g, ""),
      telegramBotToken: next.telegramBotToken.trim(),
      telegramChatId: next.telegramChatId.trim(),
      webhookUrl: next.webhookUrl.trim(),
    };
    setSmsSettings(normalized);
    smsSettingsRef.current = normalized;
    syncSmsTargetToServer(normalized);
    try {
      window.localStorage.setItem(SMS_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // Ignore storage errors in restricted environments
    }
    toast.success(
      normalized.ntfyTopic
        ? `Mobile alerts active (ntfy:${normalized.ntfyTopic})`
        : normalized.mobileNumber
          ? `SMS alerts updated for ${normalized.mobileNumber}`
          : smsBackendRef.current?.hasFixedNumber
            ? `SMS alerts updated (using fixed number ${smsBackendRef.current.fixedNumberMasked})`
            : "Alert settings updated",
    );
  }

  function clearSmsLogs() {
    setSmsLogs([]);
    toast.success("SMS dispatch log cleared");
  }

  // ========================================
  // SIMULATION TIMER
  // ========================================

  useEffect(() => {
    if (!playing || mode !== "SIMULATION") return;

    const timer = setInterval(() => {
      setDrains((current) =>
        current.map((d) => ({
          ...d,
          reading: {
            ...d.reading,
            timestamp: d.reading.timestamp + 5000,
            previousTimestamp: d.reading.previousTimestamp + 5000,
          },
          history: d.history.map((p, i) =>
            i === d.history.length - 1
              ? {
                  ...p,
                  level: +(d.reading.level + Math.sin(Date.now() / 5000) * 0.2).toFixed(1),
                }
              : p,
          ),
        })),
      );
    }, 5000);

    return () => clearInterval(timer);
  }, [playing, mode]);

  // ========================================
  // 4-HOUR PERIODIC SMS SCHEDULER
  // ========================================

  useEffect(() => {
    const startMs = Date.now();
    setLastPeriodicSmsAt(startMs);
    setCurrentTimeMs(startMs);

    try {
      const saved = window.localStorage.getItem(SMS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<SmsSettings>;
        const merged: SmsSettings = {
          ...defaultSmsSettings,
          ...parsed,
          mobileNumber: normalizePhoneNumber(
            parsed.mobileNumber ?? defaultSmsSettings.mobileNumber,
          ),
          webhookUrl: (parsed.webhookUrl ?? defaultSmsSettings.webhookUrl).trim(),
        };
        setSmsSettings(merged);
        smsSettingsRef.current = merged;
        syncSmsTargetToServer(merged);
      }
    } catch {
      // Ignore storage errors
    }

    void fetch("/api/send-sms")
      .then(async (res) => {
        if (!res.ok) return;
        const status = (await res.json()) as SmsBackendStatus;
        setSmsBackendStatus(status);
        smsBackendRef.current = status;
      })
      .catch(() => {
        // Ignore offline/test fetch errors
      });
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();
      setCurrentTimeMs(now);

      const activeSms = smsSettingsRef.current;
      if (!activeSms.enabled) return;

      const intervalMs = Math.max(1, activeSms.periodicIntervalHours) * 60 * 60 * 1000;
      if (now - lastPeriodicSmsAt >= intervalMs) {
        const targetId = modeRef.current === "HARDWARE" ? HARDWARE_DRAIN_ID : selectedIdRef.current;
        const drain = drainsRef.current.find((d) => d.id === targetId) ?? drainsRef.current[0];
        setLastPeriodicSmsAt(now);
        if (drain) {
          dispatchSms(
            "PERIODIC_4H",
            drain,
            drain.reading,
            `Scheduled ${activeSms.periodicIntervalHours}-hour hardware status update.`,
            true,
          );
        }
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [lastPeriodicSmsAt]);

  // ========================================
  // HARDWARE CONNECTION TIMEOUT
  // ========================================

  function markHardwareOffline(reason: string) {
    setHardwareStatus((current) => {
      if (!current.connected && current.error === reason) return current;
      return {
        ...current,
        connected: false,
        error: reason,
      };
    });

    setDrains((current) =>
      current.map((d) =>
        d.id === HARDWARE_DRAIN_ID && d.reading.online
          ? {
              ...d,
              reading: {
                ...d.reading,
                online: false,
                timestamp: Date.now(),
              },
            }
          : d,
      ),
    );

    if (wasHardwareConnectedRef.current) {
      wasHardwareConnectedRef.current = false;
      const hwDrain = drainsRef.current.find((d) => d.id === HARDWARE_DRAIN_ID);
      if (hwDrain && smsSettingsRef.current.enabled) {
        dispatchSms(
          "DEVICE_OFFLINE",
          hwDrain,
          { ...hwDrain.reading, online: false, timestamp: Date.now() },
          reason,
          true,
        );
      }
    }
  }

  useEffect(() => {
    if (mode !== "HARDWARE") return;

    const timer = setInterval(() => {
      const current = hardwareStatusRef.current;
      if (
        current.lastSeen &&
        current.connected &&
        Date.now() - current.lastSeen > HARDWARE_TIMEOUT_MS
      ) {
        markHardwareOffline("ESP32 stopped sending sensor data.");
      }
    }, 2000);

    return () => clearInterval(timer);
  }, [mode]);

  // ========================================
  // LIVE ESP32 / THINGSPEAK / BACKEND POLLING
  // ========================================

  async function syncHardwareNow() {
    const src = hardwareSourceRef.current;
    try {
      let rawPayload: unknown = null;
      let realHistory: TrendPoint[] | undefined;
      let resolvedDeviceId = "FLOW-ESP32-01";
      let resolvedLastSeen = Date.now();
      let resolvedOnline = true;

      if (src.kind === "esp32-ip") {
        const targetUrl = src.esp32Url.trim();
        if (!targetUrl) return;
        const res = await fetch(targetUrl, { signal: AbortSignal.timeout(4000) });
        if (!res.ok) throw new Error(`ESP32 returned HTTP ${res.status}`);
        rawPayload = await res.json();
      } else if (src.kind === "thingspeak") {
        const ch = src.channelId.trim();
        if (!ch) return;
        const res = await fetch(
          `/api/hardware?channelId=${encodeURIComponent(ch)}&apiKey=${encodeURIComponent(src.readApiKey.trim())}`,
          { signal: AbortSignal.timeout(8000) },
        );
        const data = (await res.json()) as { ok?: boolean; latest?: unknown; error?: string };
        if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
        rawPayload = data.latest;
      } else {
        const [latestRes, listRes] = await Promise.all([
          fetch("/api/readings/latest", { signal: AbortSignal.timeout(4000) }),
          fetch("/api/readings?limit=13", { signal: AbortSignal.timeout(4000) }),
        ]);

        if (!latestRes.ok) throw new Error(`Backend /api/readings/latest HTTP ${latestRes.status}`);
        const latestData = (await latestRes.json()) as {
          ok?: boolean;
          hasData?: boolean;
          reading?: unknown;
          deviceStatus?: {
            deviceId?: string;
            online?: boolean;
            lastSeen?: number | null;
          };
        };

        const devStatus = latestData.deviceStatus;
        resolvedDeviceId = devStatus?.deviceId || "FLOW-ESP32-01";
        resolvedLastSeen = devStatus?.lastSeen ?? Date.now();
        resolvedOnline = Boolean(devStatus?.online);

        if (!latestData.ok || !latestData.hasData || !latestData.reading) {
          markHardwareOffline("Waiting for physical ESP32 readings on POST /api/readings.");
          return;
        }

        rawPayload = latestData.reading;

        if (listRes.ok) {
          const listData = (await listRes.json()) as {
            ok?: boolean;
            readings?: unknown[];
          };
          if (listData.ok && Array.isArray(listData.readings)) {
            const parsedList = listData.readings
              .map((item) => normalizeEsp32Payload(item))
              .filter((item): item is Esp32HardwarePayload => item !== null);
            if (parsedList.length > 0) {
              realHistory = esp32HistoryToTrendPoints(parsedList);
            }
          }
        }
      }

      const normalized = normalizeEsp32Payload(rawPayload);
      if (!normalized) throw new Error("Invalid ESP32 JSON format");

      const reading = esp32ToSensorReading(normalized);
      reading.online = resolvedOnline;

      if (!resolvedOnline) {
        markHardwareOffline("ESP32 stopped sending sensor data.");
        return;
      }

      if (
        normalized.timestamp <= lastHardwareTimestampRef.current &&
        src.kind === "backend" &&
        hardwareStatusRef.current.connected === resolvedOnline
      ) {
        return;
      }
      lastHardwareTimestampRef.current = normalized.timestamp;
      receiveHardwareReading(
        reading,
        normalized.location,
        realHistory,
        normalized.deviceId || resolvedDeviceId,
        resolvedLastSeen,
        resolvedOnline,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to reach ESP32 hardware";
      markHardwareOffline(msg);
    }
  }

  async function pushEsp32Payload(raw: unknown): Promise<boolean> {
    const normalized = normalizeEsp32Payload(raw);
    if (!normalized) {
      toast.error("Invalid ESP32 JSON payload");
      return false;
    }

    const activeSms = smsSettingsRef.current;
    const recipient = isValidPhoneNumber(activeSms.mobileNumber)
      ? normalizePhoneNumber(activeSms.mobileNumber)
      : undefined;

    try {
      await fetch("/api/readings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...normalized,
          to: recipient,
          ntfyTopic: activeSms.ntfyTopic.trim() || undefined,
          webhookUrl: activeSms.webhookUrl.trim() || undefined,
          deviceId: hardwareStatusRef.current.deviceId,
        }),
      });
    } catch {
      // Still apply reading locally even if network call fails
    }

    setMode("HARDWARE");
    setSelectedId(HARDWARE_DRAIN_ID);
    lastHardwareTimestampRef.current = normalized.timestamp;
    receiveHardwareReading(
      esp32ToSensorReading(normalized),
      normalized.location,
      undefined,
      normalized.deviceId,
      Date.now(),
      true,
    );
    return true;
  }

  useEffect(() => {
    if (mode !== "HARDWARE") {
      const probeHardwareStatus = () => {
        if (hardwareSourceRef.current.kind !== "backend") return;
        void fetch("/api/device/status", { signal: AbortSignal.timeout(3000) })
          .then(async (res) => {
            if (!res.ok) return;
            const status = (await res.json()) as {
              online?: boolean;
              lastSeen?: number | null;
            };
            if (
              status.online &&
              (!wasHardwareConnectedRef.current ||
                (status.lastSeen ?? 0) > lastHardwareTimestampRef.current)
            ) {
              setMode("HARDWARE");
              setSelectedId(HARDWARE_DRAIN_ID);
            }
          })
          .catch(() => {
            // Ignore transient polling errors
          });
      };

      // Auto-detect immediately and whenever a physical ESP32/bridge posts to POST /api/readings
      probeHardwareStatus();
      const probe = setInterval(probeHardwareStatus, 2000);
      return () => clearInterval(probe);
    }

    void syncHardwareNow();
    const timer = setInterval(() => {
      void syncHardwareNow();
    }, 2000);

    return () => clearInterval(timer);
  }, [mode, hardwareSource]);

  // ========================================
  // APPLY SENSOR READING
  // ========================================

  function applyReading(
    reading: SensorReading,
    drainId: string,
    notify = true,
    realHistory?: TrendPoint[],
  ) {
    const drain = drainsRef.current.find((d) => d.id === drainId);

    if (!drain) return;

    const currentSettings = settingsRef.current;
    const result = classify(reading, currentSettings);

    const nextHistory: TrendPoint[] =
      realHistory && realHistory.length > 0
        ? realHistory
        : reading.hardwareState
          ? [
              ...drain.history.filter((p) => p.time.includes(":")).slice(-12),
              {
                time: new Date(reading.timestamp).toLocaleTimeString("en-GB", {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                  timeZone: "UTC",
                }),
                level: reading.level,
                rain: reading.rainfall,
                rate: result.rate,
              },
            ].slice(-13)
          : makeHistory(reading.level, reading.rainfall).map((p, i) =>
              i === 12
                ? {
                    ...p,
                    level: reading.level,
                    rain: reading.rainfall,
                    rate: result.rate,
                  }
                : p,
            );

    setDrains((current) =>
      current.map((d) =>
        d.id === drainId
          ? {
              ...d,
              reading,
              history: nextHistory,
            }
          : d,
      ),
    );

    if (result.condition !== "NORMAL") {
      const alert: DrainAlert = {
        id: `AL-${drainId}-${Date.now()}`,
        drainId,
        location: drain.name,
        condition: result.condition,
        reason: result.reason,
        timestamp: reading.timestamp,
        status: "Active",
      };

      // Prevent repeated alerts for the same ongoing condition.
      setAlerts((current) => {
        const existing = current.find(
          (a) =>
            a.drainId === drainId && a.condition === result.condition && a.status !== "Resolved",
        );

        if (existing) {
          return current.map((a) =>
            a.id === existing.id
              ? {
                  ...a,
                  reason: result.reason,
                  timestamp: reading.timestamp,
                }
              : a,
          );
        }

        return [alert, ...current];
      });

      if (notify) {
        if (result.condition === "FLOOD WARNING" || result.condition === "POSSIBLE BLOCKAGE") {
          toast.warning(`${result.condition}: ${drain.name}`, {
            description: result.reason,
            duration: 7000,
          });
        } else {
          toast.info(`${drain.name}: ${result.condition}`);
        }
      }
    } else if (notify) {
      toast.success(`${drain.name}: normal drainage`);
    }

    // Evaluate automated SMS rules (blockage, flood warning, after heavy rain)
    const activeSms = smsSettingsRef.current;
    const prevCondition = prevConditionRef.current[drainId];
    const rainState = heavyRainRef.current[drainId] ?? {
      active: false,
      peakRain: 0,
      peakLevel: 0,
    };

    if (activeSms.enabled) {
      if (
        result.condition === "POSSIBLE BLOCKAGE" &&
        prevCondition !== "POSSIBLE BLOCKAGE" &&
        activeSms.notifyOnBlockage
      ) {
        dispatchSms("BLOCKAGE", drain, reading, "Immediate drain inlet inspection advised.", true);
      } else if (
        result.condition === "FLOOD WARNING" &&
        prevCondition !== "FLOOD WARNING" &&
        activeSms.notifyOnFloodWarning
      ) {
        dispatchSms("FLOOD_WARNING", drain, reading, "Danger water level reached.", true);
      }

      const isHeavyRain =
        typeof reading.rainPct === "number"
          ? reading.rainPct >= 40
          : reading.rainfall >= activeSms.heavyRainThreshold;
      const isRainStopped =
        typeof reading.rainPct === "number"
          ? reading.rainPct < 10
          : reading.rainfall <= currentSettings.littleRain;

      if (isHeavyRain) {
        if (!rainState.active) {
          heavyRainRef.current[drainId] = {
            active: true,
            peakRain: reading.rainfall,
            peakLevel: reading.level,
          };
          if (activeSms.notifyAfterHeavyRain) {
            dispatchSms(
              "HEAVY_RAIN",
              drain,
              reading,
              `Heavy rainfall (${typeof reading.rainPct === "number" ? `${reading.rainPct}% / ` : ""}${reading.rainfall.toFixed(1)} mm/h) detected; post-rain report will send once rain subsides.`,
              true,
            );
          }
        } else {
          heavyRainRef.current[drainId] = {
            active: true,
            peakRain: Math.max(rainState.peakRain, reading.rainfall),
            peakLevel: Math.max(rainState.peakLevel, reading.level),
          };
        }
      } else if (rainState.active && isRainStopped) {
        heavyRainRef.current[drainId] = { active: false, peakRain: 0, peakLevel: 0 };
        if (activeSms.notifyAfterHeavyRain) {
          dispatchSms(
            "HEAVY_RAIN",
            drain,
            reading,
            `After heavy rain summary: peak rainfall ${rainState.peakRain.toFixed(1)} mm/h, peak level ${rainState.peakLevel.toFixed(1)} cm.`,
            true,
          );
        }
      }
    }

    prevConditionRef.current[drainId] = result.condition;
  }

  // ========================================
  // SIMULATION
  // ========================================

  function simulate(id: string) {
    const s = scenarios.find((s) => s.id === id);

    if (!s) return;

    setScenario(id);

    const timestamp = Date.now();

    applyReading(
      {
        level: s.level,
        previousLevel: s.previous,
        timestamp,
        previousTimestamp: timestamp - 60000,
        rainfall: s.rain,
        online: s.online,
        ultrasonicValid: s.valid,
        unchangedMinutes: 0,
      },
      selectedId,
    );
  }

  // ========================================
  // MANUAL SIMULATION
  // ========================================

  function manual(level: number, rain: number, previous: number) {
    setScenario("manual");

    const timestamp = Date.now();

    applyReading(
      {
        level,
        previousLevel: previous,
        timestamp,
        previousTimestamp: timestamp - 60000,
        rainfall: rain,
        online: true,
        ultrasonicValid: true,
        unchangedMinutes: 0,
      },
      selectedId,
    );
  }

  // ========================================
  // RECEIVE REAL HARDWARE DATA
  // ========================================

  function receiveHardwareReading(
    reading: SensorReading,
    locationName?: string,
    realHistory?: TrendPoint[],
    deviceId = "FLOW-ESP32-01",
    lastSeen = Date.now(),
    online = reading.online,
  ) {
    const justConnected = online && !wasHardwareConnectedRef.current;
    const justDisconnected = !online && wasHardwareConnectedRef.current;
    wasHardwareConnectedRef.current = online;

    setHardwareStatus({
      connected: online,
      lastSeen,
      deviceId,
      error: online ? null : "ESP32 is offline.",
    });

    if (locationName) {
      setDrains((current) =>
        current.map((d) =>
          d.id === HARDWARE_DRAIN_ID
            ? { ...d, name: locationName, area: "ESP32 Hardware Node" }
            : d,
        ),
      );
    }

    setScenario("hardware");

    applyReading({ ...reading, online }, HARDWARE_DRAIN_ID, false, realHistory);

    const hwDrain = drainsRef.current.find((d) => d.id === HARDWARE_DRAIN_ID);
    if (hwDrain && smsSettingsRef.current.enabled) {
      const targetDrain = locationName ? { ...hwDrain, name: locationName } : hwDrain;
      if (justConnected) {
        dispatchSms(
          "DEVICE_ONLINE",
          targetDrain,
          { ...reading, online: true },
          `ESP32 (${deviceId}) connected and streaming live readings.`,
          true,
        );
      } else if (justDisconnected) {
        dispatchSms(
          "DEVICE_OFFLINE",
          targetDrain,
          { ...reading, online: false },
          `ESP32 (${deviceId}) went offline.`,
          true,
        );
      }
    }
  }

  // ========================================
  // UPDATE DETECTION SETTINGS
  // ========================================

  function updateSettings(next: DetectionSettings) {
    setSettings(next);

    drains.forEach((d) => {
      const before = classify(d.reading, settings).condition;
      const result = classify(d.reading, next);

      if (result.condition !== before && result.condition !== "NORMAL") {
        setAlerts((current) => [
          {
            id: `AL-${d.id}-${Date.now()}`,
            drainId: d.id,
            location: d.name,
            condition: result.condition,
            reason: result.reason,
            timestamp: Date.now(),
            status: "Active",
          },
          ...current,
        ]);
      }
    });

    toast.success("Detection settings saved");
  }

  // ========================================
  // UPDATE ALERT
  // ========================================

  function updateAlert(id: string, status: DrainAlert["status"]) {
    setAlerts((current) => current.map((a) => (a.id === id ? { ...a, status } : a)));

    toast.success(`Alert ${status.toLowerCase()}`);
  }

  // ========================================
  // RESET
  // ========================================

  function reset() {
    setDrains(initialDrains);
    setAlerts(initialAlerts());
    setSettings(demoSettings);
    setScenario("");
    setPlaying(true);

    setModeState("SIMULATION");
    setHardwareStatus(initialHardwareStatus);
    wasHardwareConnectedRef.current = false;
    lastHardwareTimestampRef.current = 0;

    setSmsSettings(defaultSmsSettings);
    smsSettingsRef.current = defaultSmsSettings;
    setSmsLogs([]);
    try {
      window.localStorage.removeItem(SMS_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    const now = Date.now();
    setLastPeriodicSmsAt(now);
    setCurrentTimeMs(now);
    prevConditionRef.current = buildInitialConditionMap();
    heavyRainRef.current = {};

    toast.success("Demo reset to sample readings");
  }

  const nextPeriodicSmsAt =
    lastPeriodicSmsAt + Math.max(1, smsSettings.periodicIntervalHours) * (FOUR_HOURS_MS / 4);

  // ========================================
  // PROVIDER VALUE
  // ========================================

  return (
    <MonitoringContext.Provider
      value={{
        drains,
        alerts,
        settings,

        selectedId,
        setSelectedId,

        playing,
        setPlaying,

        scenario,
        simulate,
        manual,

        updateSettings,
        updateAlert,
        reset,

        mode,
        setMode,
        hardwareStatus,
        hardwareSource,
        setHardwareSource,
        receiveHardwareReading,
        pushEsp32Payload,
        syncHardwareNow,

        smsSettings,
        updateSmsSettings,
        smsLogs,
        smsBackendStatus,
        lastPeriodicSmsAt,
        nextPeriodicSmsAt,
        currentTimeMs,
        sendManualSms,
        clearSmsLogs,
      }}
    >
      {children}
    </MonitoringContext.Provider>
  );
}

// ========================================
// CUSTOM HOOK
// ========================================

export function useMonitoring() {
  const context = useContext(MonitoringContext);

  if (!context) {
    throw new Error("MonitoringProvider is required");
  }

  return context;
}
