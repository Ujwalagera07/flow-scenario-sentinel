export type Condition =
  "NORMAL" | "RAIN ACTIVE" | "POSSIBLE BLOCKAGE" | "FLOOD WARNING" | "SENSOR FAULT";
export interface SensorReading {
  level: number;
  previousLevel: number;
  timestamp: number;
  previousTimestamp: number;
  rainfall: number;
  online: boolean;
  ultrasonicValid: boolean;
  unchangedMinutes: number;
  rainPct?: number;
  floatWet?: boolean;
  hardwareState?: Condition;
  hardwareMessage?: string;
  sensorHeightCm?: number;
}
export interface DetectionSettings {
  dangerLevel: number;
  rapidRise: number;
  littleRain: number;
  staleMinutes: number;
}
export const demoSettings: DetectionSettings = {
  dangerLevel: 75,
  rapidRise: 3,
  littleRain: 2,
  staleMinutes: 5,
};
export function rateOfRise(reading: SensorReading): number {
  if (
    !Number.isFinite(reading.timestamp) ||
    !Number.isFinite(reading.previousTimestamp) ||
    !Number.isFinite(reading.level) ||
    !Number.isFinite(reading.previousLevel)
  ) {
    return 0;
  }

  const minutes = (reading.timestamp - reading.previousTimestamp) / 60000;

  if (minutes <= 0) return 0;

  const rate = (reading.level - reading.previousLevel) / minutes;

  return Number.isFinite(rate) ? rate : 0;
}
export function classify(
  reading: SensorReading,
  settings: DetectionSettings,
): { condition: Condition; reason: string; rate: number } {
  const rate = rateOfRise(reading);

  // Use physical ESP32 hardware classification when reading originates from ESP32 node
  if (reading.hardwareState) {
    return {
      condition: reading.hardwareState,
      reason:
        reading.hardwareMessage ||
        `ESP32 hardware reported ${reading.hardwareState} at ${reading.level.toFixed(1)} cm depth.`,
      rate,
    };
  }

  // 1. Validate sensor readings
  const invalidReading =
    !Number.isFinite(reading.level) ||
    !Number.isFinite(reading.previousLevel) ||
    !Number.isFinite(reading.rainfall) ||
    !Number.isFinite(reading.timestamp) ||
    !Number.isFinite(reading.previousTimestamp) ||
    !Number.isFinite(reading.unchangedMinutes) ||
    reading.level < 0 ||
    reading.level > 150 ||
    reading.previousLevel < 0 ||
    reading.previousLevel > 150 ||
    reading.rainfall < 0 ||
    reading.unchangedMinutes < 0;

  if (
    !reading.online ||
    !reading.ultrasonicValid ||
    invalidReading ||
    reading.unchangedMinutes >= settings.staleMinutes ||
    reading.timestamp <= reading.previousTimestamp
  ) {
    return {
      condition: "SENSOR FAULT",
      reason: !reading.online
        ? "ESP32 is disconnected; no reliable readings are available."
        : reading.unchangedMinutes >= settings.staleMinutes
          ? `Reading unchanged for ${reading.unchangedMinutes} minutes; inspect the sensor.`
          : "Invalid sensor reading or timestamp; inspect the sensor.",
      rate,
    };
  }

  // 2. Flood warning
  if (reading.level >= settings.dangerLevel) {
    return {
      condition: "FLOOD WARNING",
      reason: `Water level ${reading.level.toFixed(1)} cm meets the danger threshold of ${settings.dangerLevel} cm.`,
      rate,
    };
  }

  // 3. Possible drain blockage
  if (rate >= settings.rapidRise && reading.rainfall <= settings.littleRain) {
    return {
      condition: "POSSIBLE BLOCKAGE",
      reason: `Water rising at ${rate.toFixed(1)} cm/min with only ${reading.rainfall} mm/h rainfall. Inspect the drain inlet.`,
      rate,
    };
  }

  // 4. Rain detection
  if (reading.rainfall > 0 && rate > 0) {
    return {
      condition: "RAIN ACTIVE",
      reason: `Rainfall detected at ${reading.rainfall} mm/h; water is rising at ${rate.toFixed(1)} cm/min.`,
      rate,
    };
  }

  // 5. Normal condition
  return {
    condition: "NORMAL",
    reason:
      rate < 0
        ? "Water is receding and remains below the danger threshold."
        : "Water level is below the danger threshold with no abnormal rise.",
    rate,
  };
}
export const scenarios = [
  {
    id: "normal",
    name: "Normal drain",
    description: "Stable water, clear drainage",
    level: 22,
    previous: 21.8,
    rain: 0,
    online: true,
    valid: true,
  },
  {
    id: "rain",
    name: "Heavy rainfall",
    description: "Rising water during a downpour",
    level: 48,
    previous: 46,
    rain: 24,
    online: true,
    valid: true,
  },
  {
    id: "blocked",
    name: "Blocked drain",
    description: "Rapid rise with light rainfall",
    level: 58,
    previous: 51,
    rain: 1.5,
    online: true,
    valid: true,
  },
  {
    id: "rapid",
    name: "Rapid water rise",
    description: "Abnormal increase without rain",
    level: 64,
    previous: 54,
    rain: 0,
    online: true,
    valid: true,
  },
  {
    id: "falling",
    name: "Water receding",
    description: "Drain recovering after rainfall",
    level: 31,
    previous: 36,
    rain: 0,
    online: true,
    valid: true,
  },
  {
    id: "danger",
    name: "High water level",
    description: "Water exceeds the danger level",
    level: 86,
    previous: 80,
    rain: 18,
    online: true,
    valid: true,
  },
  {
    id: "sensor",
    name: "Ultrasonic failure",
    description: "Invalid distance measurement",
    level: 0,
    previous: 22,
    rain: 0,
    online: true,
    valid: false,
  },
  {
    id: "offline",
    name: "ESP32 disconnected",
    description: "Controller stops transmitting",
    level: 25,
    previous: 25,
    rain: 0,
    online: false,
    valid: true,
  },
] as const;
export interface TrendPoint {
  time: string;
  level: number;
  rain: number;
  rate: number;
}
export interface Drain {
  id: string;
  name: string;
  area: string;
  reading: SensorReading;
  history: TrendPoint[];
  x: number;
  y: number;
}
export interface DrainAlert {
  id: string;
  drainId: string;
  location: string;
  condition: Condition;
  reason: string;
  timestamp: number;
  status: "Active" | "Acknowledged" | "Resolved";
}
export const seedTime = Date.UTC(2026, 11, 1, 15, 47);
export function makeHistory(level: number, rain: number): TrendPoint[] {
  const points = Array.from({ length: 13 }, (_, i) => ({
    time: `${String(9 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`,
    level: Math.max(5, +(level * (0.62 + i * 0.03) + Math.sin(i * 1.2) * 4).toFixed(1)),
    rain: Math.max(0, +(rain * (0.6 + Math.sin(i * 0.6) * 0.4)).toFixed(1)),
    rate: 0,
  }));
  return points.map((point, i) => ({
    ...point,
    rate: i === 0 ? 0 : +((point.level - (points[i - 1]?.level ?? point.level)) / 30).toFixed(3),
  }));
}
export function createDrains(): Drain[] {
  const names = [
    "Central Avenue",
    "Riverside Junction",
    "Market Street",
    "Park Lane",
    "East Bridge",
    "Station Road",
    "Lakeview Drive",
    "North Square",
    "Campus Road",
    "West End",
    "Garden Street",
    "South Avenue",
  ];
  return names.map((name, i) => {
    const level = i === 1 ? 58 : i === 4 ? 82 : i === 8 ? 52 : 16 + i * 2.4;
    const previous = i === 1 || i === 8 ? level - 7 : level - 0.2;
    const rain = i === 4 ? 18 : 0;
    return {
      id: `DR-${String(i + 1).padStart(3, "0")}`,
      name,
      area:
        ["Central district", "Riverside district", "North district"][i % 3] ?? "Central district",
      reading: {
        level,
        previousLevel: previous,
        timestamp: seedTime,
        previousTimestamp: seedTime - 60000,
        rainfall: rain,
        online: i !== 10,
        ultrasonicValid: true,
        unchangedMinutes: 0,
      },
      history: makeHistory(level, rain),
      x: [20, 47, 72, 32, 83, 61, 15, 52, 76, 36, 90, 60][i] ?? 50,
      y: [23, 34, 21, 57, 42, 60, 72, 80, 75, 37, 65, 15][i] ?? 50,
    };
  });
}

export type SmsTriggerType =
  | "HEAVY_RAIN"
  | "BLOCKAGE"
  | "PERIODIC_4H"
  | "FLOOD_WARNING"
  | "DEVICE_ONLINE"
  | "DEVICE_OFFLINE"
  | "MANUAL_TEST";

export interface SmsSettings {
  mobileNumber: string;
  ntfyTopic: string;
  telegramBotToken: string;
  telegramChatId: string;
  browserNotify: boolean;
  enabled: boolean;
  notifyAfterHeavyRain: boolean;
  heavyRainThreshold: number;
  notifyOnBlockage: boolean;
  notifyOnFloodWarning: boolean;
  periodicIntervalHours: number;
  webhookUrl: string;
}

export const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;

const envDefaultMobile =
  typeof import.meta !== "undefined" &&
  typeof import.meta.env !== "undefined" &&
  typeof import.meta.env["VITE_DEFAULT_SMS_NUMBER"] === "string"
    ? import.meta.env["VITE_DEFAULT_SMS_NUMBER"].trim()
    : "";

export const defaultSmsSettings: SmsSettings = {
  mobileNumber: envDefaultMobile,
  ntfyTopic: "",
  telegramBotToken: "",
  telegramChatId: "",
  browserNotify: true,
  enabled: true,
  notifyAfterHeavyRain: true,
  heavyRainThreshold: 20,
  notifyOnBlockage: true,
  notifyOnFloodWarning: true,
  periodicIntervalHours: 4,
  webhookUrl: "",
};

export const ESP32_STATES: readonly Condition[] = [
  "NORMAL",
  "RAIN ACTIVE",
  "POSSIBLE BLOCKAGE",
  "FLOOD WARNING",
  "SENSOR FAULT",
] as const;

export interface Esp32HardwarePayload {
  deviceId: string;
  location: string;
  state: Condition;
  depth_cm: number;
  rate_cm_min: number;
  rain_pct: number;
  float: boolean;
  message: string;
  timestamp: number;
  sensor_height_cm: number;
}

/** Validates and normalizes JSON output emitted by the ESP32 /api endpoint. */
export function normalizeEsp32Payload(raw: unknown): Esp32HardwarePayload | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;

  const depth = Number(obj["depth_cm"]);
  const rate = Number(obj["rate_cm_min"] ?? 0);
  const rainPct = Number(obj["rain_pct"] ?? 0);
  if (!Number.isFinite(depth) || !Number.isFinite(rate) || !Number.isFinite(rainPct)) {
    return null;
  }

  let parsedState: Condition = "NORMAL";
  if (typeof obj["state"] === "string") {
    const upper = obj["state"].trim().toUpperCase();
    if (ESP32_STATES.includes(upper as Condition)) {
      parsedState = upper as Condition;
    }
  } else if (typeof obj["state"] === "number" && ESP32_STATES[obj["state"]]) {
    parsedState = ESP32_STATES[obj["state"]] ?? "NORMAL";
  }

  const sensorHeight = Number(obj["sensor_height_cm"] ?? 10);
  const rawTs = Number(obj["timestamp"]);
  const normalizedTs = Number.isFinite(rawTs) && rawTs >= 1_000_000_000_000 ? rawTs : Date.now();
  return {
    deviceId:
      typeof obj["deviceId"] === "string" && obj["deviceId"].trim()
        ? obj["deviceId"].trim()
        : "FLOW-ESP32-01",
    location:
      typeof obj["location"] === "string" && obj["location"].trim()
        ? obj["location"].trim()
        : "Location 2",
    state: parsedState,
    depth_cm: +Math.max(-1, depth).toFixed(1),
    rate_cm_min: +rate.toFixed(2),
    rain_pct: Math.max(0, Math.min(100, Math.round(rainPct))),
    float: Boolean(obj["float"]),
    message: typeof obj["message"] === "string" ? obj["message"] : "ESP32 telemetry received.",
    timestamp: normalizedTs,
    sensor_height_cm: Number.isFinite(sensorHeight) && sensorHeight > 0 ? sensorHeight : 10,
  };
}

/** Converts stored ESP32 backend readings into chronological TrendPoints (no synthetic data). */
export function esp32HistoryToTrendPoints(readings: Esp32HardwarePayload[]): TrendPoint[] {
  return [...readings].reverse().map((r) => ({
    time: new Date(r.timestamp).toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      timeZone: "UTC",
    }),
    level: Math.max(0, r.depth_cm),
    rain: +(r.rain_pct * 0.6).toFixed(1),
    rate: r.rate_cm_min,
  }));
}

/** Converts ESP32 sketch JSON telemetry into the dashboard SensorReading model. */
export function esp32ToSensorReading(
  payload: Esp32HardwarePayload,
  now = payload.timestamp || Date.now(),
): SensorReading {
  const safeDepth = Math.max(0, Math.min(150, payload.depth_cm));
  const previousLevel = Math.max(0, Math.min(150, +(safeDepth - payload.rate_cm_min).toFixed(2)));
  // Map 0-100% analog rain sensor (RAIN_HEAVY = 40%) to mm/h scale (40% -> 24 mm/h)
  const rainfallMmH = +(payload.rain_pct * 0.6).toFixed(1);

  return {
    level: safeDepth,
    previousLevel,
    timestamp: now,
    previousTimestamp: now - 60000,
    rainfall: rainfallMmH,
    online: true,
    ultrasonicValid: payload.state !== "SENSOR FAULT",
    unchangedMinutes: 0,
    rainPct: payload.rain_pct,
    floatWet: payload.float,
    hardwareState: payload.state,
    hardwareMessage: payload.message,
    sensorHeightCm: payload.sensor_height_cm,
  };
}

export interface HardwareOutputSnapshot {
  deviceId: string;
  drainId: string;
  drainName: string;
  condition: Condition;
  online: boolean;
  ultrasonicValid: boolean;
  waterLevelCm: number;
  ultrasonicDistanceCm: number;
  sensorHeightCm: number;
  rainfallMmH: number;
  rainPct: number;
  rateCmMin: number;
  floatWet: boolean;
  waterContact: "Water detected" | "Dry contact" | "Unknown";
  buzzerState: "Active" | "Muted" | "Off";
  buzzerPattern: "Off" | "Slow Beep" | "Fast Beep" | "Muted";
  ledState: "Warning LED On" | "Normal LED On" | "Offline";
  ledGreen: "On" | "Off";
  ledYellow: "Blink" | "Off";
  ledRed: "Fast Blink" | "Blink" | "Off";
  gsmStatus: "SIM800L Ready" | "No GSM Link";
  hardwareMessage?: string | undefined;
  timestamp: number;
}

export interface SmsMessageLog {
  id: string;
  recipient: string;
  trigger: SmsTriggerType;
  drainId: string;
  drainName: string;
  condition: Condition;
  body: string;
  hardwareOutput: HardwareOutputSnapshot;
  timestamp: number;
  deliveryStatus: string;
}

/** Strips formatting characters while preserving an optional leading plus sign. */
export function normalizePhoneNumber(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const hasPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");
  return hasPlus ? `+${digits}` : digits;
}

/** Validates 10 to 15 digit phone numbers with optional country code prefix. */
export function isValidPhoneNumber(raw: string): boolean {
  const normalized = normalizePhoneNumber(raw);
  const digits = normalized.replace(/^\+/, "");
  return /^\d{10,15}$/.test(digits);
}

/** Builds a snapshot of all physical hardware sensor readings and actuator outputs. */
export function buildHardwareOutputSnapshot(
  drain: Drain,
  settings: DetectionSettings,
  deviceId: string,
  alertAcknowledged = false,
): HardwareOutputSnapshot {
  const result = classify(drain.reading, settings);
  const valid = drain.reading.online && drain.reading.ultrasonicValid;
  const warning = result.condition === "POSSIBLE BLOCKAGE" || result.condition === "FLOOD WARNING";
  const sensorHeight = drain.reading.sensorHeightCm ?? 150;
  const floatWet =
    typeof drain.reading.floatWet === "boolean"
      ? drain.reading.floatWet
      : drain.reading.level >= 50;
  const rainPct =
    typeof drain.reading.rainPct === "number"
      ? drain.reading.rainPct
      : Math.min(100, Math.round(drain.reading.rainfall / 0.6));

  const ledGreen: HardwareOutputSnapshot["ledGreen"] =
    drain.reading.online && result.condition === "NORMAL" ? "On" : "Off";
  const ledYellow: HardwareOutputSnapshot["ledYellow"] =
    drain.reading.online &&
    (result.condition === "RAIN ACTIVE" || result.condition === "POSSIBLE BLOCKAGE")
      ? "Blink"
      : "Off";
  const ledRed: HardwareOutputSnapshot["ledRed"] = !drain.reading.online
    ? "Blink"
    : result.condition === "FLOOD WARNING"
      ? "Fast Blink"
      : result.condition === "SENSOR FAULT"
        ? "Blink"
        : "Off";

  const buzzerPattern: HardwareOutputSnapshot["buzzerPattern"] =
    !drain.reading.online || !warning
      ? "Off"
      : alertAcknowledged
        ? "Muted"
        : result.condition === "FLOOD WARNING"
          ? "Fast Beep"
          : "Slow Beep";

  return {
    deviceId,
    drainId: drain.id,
    drainName: drain.reading.hardwareState ? drain.name : drain.name,
    condition: result.condition,
    online: drain.reading.online,
    ultrasonicValid: drain.reading.ultrasonicValid,
    waterLevelCm: valid ? +drain.reading.level.toFixed(1) : 0,
    ultrasonicDistanceCm: valid ? +Math.max(0, sensorHeight - drain.reading.level).toFixed(1) : 0,
    sensorHeightCm: sensorHeight,
    rainfallMmH: +drain.reading.rainfall.toFixed(1),
    rainPct,
    rateCmMin: valid ? +result.rate.toFixed(2) : 0,
    floatWet,
    waterContact: !drain.reading.online ? "Unknown" : floatWet ? "Water detected" : "Dry contact",
    buzzerState: !drain.reading.online || !warning ? "Off" : alertAcknowledged ? "Muted" : "Active",
    buzzerPattern,
    ledState: !drain.reading.online ? "Offline" : warning ? "Warning LED On" : "Normal LED On",
    ledGreen,
    ledYellow,
    ledRed,
    gsmStatus: drain.reading.online ? "SIM800L Ready" : "No GSM Link",
    hardwareMessage: drain.reading.hardwareMessage,
    timestamp: drain.reading.timestamp,
  };
}

const triggerLabels: Record<SmsTriggerType, string> = {
  HEAVY_RAIN: "HEAVY RAIN REPORT",
  BLOCKAGE: "BLOCKAGE ALERT",
  PERIODIC_4H: "4-HOUR HARDWARE STATUS",
  FLOOD_WARNING: "FLOOD WARNING ALERT",
  DEVICE_ONLINE: "ESP32 CONNECTED (ONLINE)",
  DEVICE_OFFLINE: "ESP32 DISCONNECTED (OFFLINE)",
  MANUAL_TEST: "HARDWARE OUTPUT TEST",
};

/** Formats the concise SMS text transmitted by the ESP32 + SIM800L GSM hardware. */
export function formatHardwareSmsBody(
  trigger: SmsTriggerType,
  snapshot: HardwareOutputSnapshot,
  extraNote?: string,
): string {
  const utcTime = `${new Date(snapshot.timestamp).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  })} UTC`;

  const levelLine =
    snapshot.online && snapshot.ultrasonicValid
      ? `${snapshot.waterLevelCm.toFixed(1)} cm (Ultrasonic: ${snapshot.ultrasonicDistanceCm.toFixed(1)} cm)`
      : "Unavailable (Sensor Fault)";

  const ratePrefix = snapshot.rateCmMin > 0 ? "+" : "";
  const lines = [
    `[FLOW DEFENDER | ${snapshot.deviceId}]`,
    `Event: ${triggerLabels[trigger]}`,
    `Drain: ${snapshot.drainName} (${snapshot.drainId})`,
    `Status: ${snapshot.condition}`,
    `Water Level: ${levelLine}`,
    `Rate of Rise: ${ratePrefix}${snapshot.rateCmMin.toFixed(2)} cm/min`,
    `Rain: ${snapshot.rainPct}% (${snapshot.rainfallMmH.toFixed(1)} mm/h) | Float: ${snapshot.floatWet ? "WET" : "dry"}`,
    `HW Output: Buzzer ${snapshot.buzzerState.toUpperCase()} | ${snapshot.ledState}`,
    `LEDs: G=${snapshot.ledGreen.toUpperCase()} Y=${snapshot.ledYellow.toUpperCase()} R=${snapshot.ledRed.toUpperCase()} | Buzzer=${snapshot.buzzerPattern.toUpperCase()}`,
  ];

  if (snapshot.hardwareMessage) {
    lines.push(`ESP32 Msg: ${snapshot.hardwareMessage}`);
  }
  if (extraNote) {
    lines.push(`Note: ${extraNote}`);
  }

  lines.push(`Time: ${utcTime}`);
  return lines.join("\n");
}

export const INO_CONSTANTS = {
  SENSOR_HEIGHT_CM: 10.0,
  MIN_SENSE_CM: 3.5,
  ALERT_CM: 3.0,
  FLOOD_CM: 6.0,
  RATE_RAPID: 1.5,
  RATE_FALLING: -0.3,
  RAIN_LIGHT: 10,
  RAIN_HEAVY: 40,
  PERSIST_SECONDS: 60,
  FROZEN_SECONDS: 300,
  PINS: {
    TRIG: 5,
    ECHO: 18,
    RAIN: 34,
    FLOAT: 27,
    BUZZER: 25,
    LED_G: 26,
    LED_Y: 33,
    LED_R: 32,
  },
} as const;

export interface Esp32InoInput {
  location: string;
  sensorHeightCm: number;
  distCm: number;
  rateCmMin: number;
  rainPct: number;
  floatWet: boolean;
  highSeconds: number;
  frozenSeconds: number;
  badReadings: number;
  prevFloodLatched: boolean;
}

export interface Esp32InoRuleCheck {
  label: string;
  expression: string;
  matched: boolean;
}

export interface Esp32InoEvaluation {
  state: Condition;
  depthCm: number;
  floodLevelCm: number;
  floodLatched: boolean;
  sensorOk: boolean;
  raining: boolean;
  heavyRain: boolean;
  message: string;
  pins: {
    ledGreenOn: boolean;
    ledYellowMode: "OFF" | "BLINK_500MS";
    ledRedMode: "OFF" | "BLINK_500MS" | "FAST_BLINK_150MS";
    buzzerMode: "OFF" | "SLOW_BEEP_1000MS" | "FAST_BEEP_150MS";
  };
  rules: Esp32InoRuleCheck[];
  serialLine: string;
  apiPayload: Esp32HardwarePayload;
}

/** Exact replica of the ESP32 .ino classify(), message(), and updateOutputs() logic. */
export function evaluateEsp32Ino(input: Esp32InoInput): Esp32InoEvaluation {
  const sensorHeight = Number.isFinite(input.sensorHeightCm)
    ? Math.max(6, input.sensorHeightCm)
    : 10;
  const floodLevelCm = +Math.min(
    INO_CONSTANTS.FLOOD_CM,
    sensorHeight - INO_CONSTANTS.MIN_SENSE_CM,
  ).toFixed(2);
  const depthCm = +(sensorHeight - input.distCm).toFixed(1);

  const sensorOk = input.badReadings < 5 && input.distCm > 2.0 && input.distCm < 400.0;
  const frozenFault = input.frozenSeconds > INO_CONSTANTS.FROZEN_SECONDS;
  const boundsFault = depthCm < -1 || depthCm > sensorHeight + 2;

  let floodLatched = input.prevFloodLatched;
  if (depthCm >= floodLevelCm || input.floatWet) {
    floodLatched = true;
  } else if (depthCm < floodLevelCm - 0.7) {
    floodLatched = false;
  }

  const raining = input.rainPct >= INO_CONSTANTS.RAIN_LIGHT;
  const heavyRain = input.rainPct >= INO_CONSTANTS.RAIN_HEAVY;
  const rapidBlockage = input.rateCmMin >= INO_CONSTANTS.RATE_RAPID && !heavyRain;
  const persistentBlockage =
    depthCm >= INO_CONSTANTS.ALERT_CM &&
    input.highSeconds >= INO_CONSTANTS.PERSIST_SECONDS &&
    input.rateCmMin > INO_CONSTANTS.RATE_FALLING &&
    !heavyRain;

  let state: Condition = "NORMAL";
  if (!sensorOk || frozenFault || boundsFault) {
    state = "SENSOR FAULT";
  } else if (floodLatched) {
    state = "FLOOD WARNING";
  } else if (rapidBlockage || persistentBlockage) {
    state = "POSSIBLE BLOCKAGE";
  } else if (raining) {
    state = "RAIN ACTIVE";
  }

  const loc = input.location.trim() || "Location 2";
  const message =
    state === "POSSIBLE BLOCKAGE"
      ? `Possible drain blockage: water level rising rapidly at ${loc}. Inspect the drain inlet.`
      : state === "FLOOD WARNING"
        ? `Flood warning at ${loc}: water level dangerous.`
        : state === "SENSOR FAULT"
          ? `Sensor fault at ${loc}. Check the device.`
          : state === "RAIN ACTIVE"
            ? "Rain detected. Drain level being monitored."
            : "Normal.";

  const ledGreenOn = state === "NORMAL";
  const ledYellowMode =
    state === "RAIN ACTIVE" || state === "POSSIBLE BLOCKAGE" ? "BLINK_500MS" : "OFF";
  const ledRedMode =
    state === "FLOOD WARNING"
      ? "FAST_BLINK_150MS"
      : state === "SENSOR FAULT"
        ? "BLINK_500MS"
        : "OFF";
  const buzzerMode =
    state === "FLOOD WARNING"
      ? "FAST_BEEP_150MS"
      : state === "POSSIBLE BLOCKAGE"
        ? "SLOW_BEEP_1000MS"
        : "OFF";

  const rules: Esp32InoRuleCheck[] = [
    {
      label: "1. Sensor fault check",
      expression: `!sensorOk (${!sensorOk}) || frozen > 300s (${frozenFault}) || out-of-bounds (${boundsFault})`,
      matched: !sensorOk || frozenFault || boundsFault,
    },
    {
      label: "2. Flood warning latch",
      expression: `depth (${depthCm} cm) >= ${floodLevelCm} cm || floatWet (${input.floatWet}) [hysteresis < ${(floodLevelCm - 0.7).toFixed(1)} cm]`,
      matched: !(!sensorOk || frozenFault || boundsFault) && floodLatched,
    },
    {
      label: "3a. Rapid rise blockage",
      expression: `rate (${input.rateCmMin.toFixed(2)}) >= 1.5 cm/min && rain (${input.rainPct}%) < 40%`,
      matched: state === "POSSIBLE BLOCKAGE" && rapidBlockage,
    },
    {
      label: "3b. Persistent high blockage",
      expression: `depth (${depthCm} cm) >= 3.0 && persist (${input.highSeconds}s) >= 60s && rate > -0.3 && !heavy`,
      matched: state === "POSSIBLE BLOCKAGE" && persistentBlockage,
    },
    {
      label: "4. Rain active check",
      expression: `rainPct (${input.rainPct}%) >= RAIN_LIGHT (10%)`,
      matched: state === "RAIN ACTIVE",
    },
  ];

  const serialLine = `dist=${input.distCm.toFixed(1)} depth=${depthCm.toFixed(1)} R=${input.rateCmMin.toFixed(2)} rain=${input.rainPct}% float=${input.floatWet ? 1 : 0} -> ${state}`;

  return {
    state,
    depthCm,
    floodLevelCm,
    floodLatched,
    sensorOk,
    raining,
    heavyRain,
    message,
    pins: {
      ledGreenOn,
      ledYellowMode,
      ledRedMode,
      buzzerMode,
    },
    rules,
    serialLine,
    apiPayload: {
      deviceId: "FLOW-ESP32-01",
      location: loc,
      state,
      depth_cm: depthCm,
      rate_cm_min: +input.rateCmMin.toFixed(2),
      rain_pct: Math.max(0, Math.min(100, Math.round(input.rainPct))),
      float: input.floatWet,
      message,
      timestamp: Date.now(),
      sensor_height_cm: sensorHeight,
    },
  };
}

export const esp32InoPresets: Array<{
  id: string;
  name: string;
  description: string;
  input: Omit<Esp32InoInput, "location" | "sensorHeightCm" | "prevFloodLatched">;
}> = [
  {
    id: "ino-normal",
    name: "Normal empty pipe",
    description: "dist 8.8 cm -> depth 1.2 cm, Green LED ON",
    input: {
      distCm: 8.8,
      rateCmMin: 0.0,
      rainPct: 0,
      floatWet: false,
      highSeconds: 0,
      frozenSeconds: 0,
      badReadings: 0,
    },
  },
  {
    id: "ino-rain-light",
    name: "Light rainfall (22%)",
    description: "Yellow LED blinks 500ms, Green/Red OFF",
    input: {
      distCm: 7.4,
      rateCmMin: 0.4,
      rainPct: 22,
      floatWet: false,
      highSeconds: 10,
      frozenSeconds: 0,
      badReadings: 0,
    },
  },
  {
    id: "ino-rain-heavy",
    name: "Heavy rainfall (55%)",
    description: "RAIN_HEAVY >= 40%, triggers Heavy Rain SMS",
    input: {
      distCm: 6.4,
      rateCmMin: 0.9,
      rainPct: 55,
      floatWet: false,
      highSeconds: 20,
      frozenSeconds: 0,
      badReadings: 0,
    },
  },
  {
    id: "ino-blockage-rapid",
    name: "Rapid rise blockage",
    description: "R=1.85 cm/min, rain 12% -> Yellow blink + Slow beep + SMS",
    input: {
      distCm: 5.5,
      rateCmMin: 1.85,
      rainPct: 12,
      floatWet: false,
      highSeconds: 15,
      frozenSeconds: 0,
      badReadings: 0,
    },
  },
  {
    id: "ino-blockage-persist",
    name: "Persistent high blockage",
    description: "depth 4.2 cm >= 3.0 cm for 75s without falling",
    input: {
      distCm: 5.8,
      rateCmMin: 0.1,
      rainPct: 0,
      floatWet: false,
      highSeconds: 75,
      frozenSeconds: 0,
      badReadings: 0,
    },
  },
  {
    id: "ino-flood",
    name: "Flood warning (Float WET)",
    description: "depth 6.4 cm >= 6.0 cm -> Red fast blink + Fast beep",
    input: {
      distCm: 3.6,
      rateCmMin: 2.1,
      rainPct: 68,
      floatWet: true,
      highSeconds: 45,
      frozenSeconds: 0,
      badReadings: 0,
    },
  },
  {
    id: "ino-fault-frozen",
    name: "Frozen sensor fault",
    description: "Reading unchanged > 300s -> Red blink 500ms",
    input: {
      distCm: 8.0,
      rateCmMin: 0.0,
      rainPct: 0,
      floatWet: false,
      highSeconds: 0,
      frozenSeconds: 320,
      badReadings: 0,
    },
  },
  {
    id: "ino-fault-ultrasonic",
    name: "Ultrasonic bad readings",
    description: "badReadings >= 5 or dist out of range -> Red blink",
    input: {
      distCm: 0.0,
      rateCmMin: 0.0,
      rainPct: 0,
      floatWet: false,
      highSeconds: 0,
      frozenSeconds: 0,
      badReadings: 5,
    },
  },
];
