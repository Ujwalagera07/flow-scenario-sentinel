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
export function rateOfRise(reading: SensorReading) {
  const minutes = (reading.timestamp - reading.previousTimestamp) / 60000;
  return minutes > 0 ? (reading.level - reading.previousLevel) / minutes : 0;
}
export function classify(
  reading: SensorReading,
  settings: DetectionSettings,
): { condition: Condition; reason: string; rate: number } {
  const rate = rateOfRise(reading);
  if (
    !reading.online ||
    !reading.ultrasonicValid ||
    !Number.isFinite(reading.level) ||
    reading.level < 0 ||
    reading.level > 150 ||
    reading.unchangedMinutes >= settings.staleMinutes ||
    reading.timestamp <= reading.previousTimestamp
  ) {
    return {
      condition: "SENSOR FAULT",
      reason: !reading.online
        ? "ESP32 is disconnected; no reliable readings are available."
        : reading.unchangedMinutes >= settings.staleMinutes
          ? `Reading unchanged for ${reading.unchangedMinutes} minutes; inspect the sensor.`
          : "Invalid ultrasonic reading or measurement timestamp; inspect the sensor.",
      rate,
    };
  }
  if (reading.level >= settings.dangerLevel)
    return {
      condition: "FLOOD WARNING",
      reason: `Water level ${reading.level.toFixed(1)} cm meets the demo danger threshold of ${settings.dangerLevel} cm.`,
      rate,
    };
  if (rate >= settings.rapidRise && reading.rainfall <= settings.littleRain)
    return {
      condition: "POSSIBLE BLOCKAGE",
      reason: `Water rising at ${rate.toFixed(1)} cm/min with only ${reading.rainfall} mm/h rainfall. Inspect the drain inlet.`,
      rate,
    };
  if (reading.rainfall > 0 && rate > 0)
    return {
      condition: "RAIN ACTIVE",
      reason: `Rainfall detected at ${reading.rainfall} mm/h; water is rising at ${rate.toFixed(1)} cm/min.`,
      rate,
    };
  return {
    condition: "NORMAL",
    reason:
      rate < 0
        ? "Water is receding and remains below the demo danger threshold."
        : "Water level is below the demo danger threshold with no abnormal rise.",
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
export interface AlertSummary {
  active: number;
  acknowledged: number;
  resolved: number;
  total: number;
}
export function summarizeAlerts(alerts: readonly DrainAlert[]): AlertSummary {
  let active = 0;
  let acknowledged = 0;
  let resolved = 0;
  for (const alert of alerts) {
    if (alert.status === "Active") active++;
    else if (alert.status === "Acknowledged") acknowledged++;
    else if (alert.status === "Resolved") resolved++;
  }
  return { active, acknowledged, resolved, total: alerts.length };
}
export function transitionAlertStatus(
  alerts: readonly DrainAlert[],
  id: string,
  nextStatus: DrainAlert["status"],
): { alerts: DrainAlert[]; changed: boolean } {
  const target = alerts.find((a) => a.id === id);
  if (
    !target ||
    target.status === "Resolved" ||
    target.status === nextStatus ||
    nextStatus === "Active"
  ) {
    return { alerts: [...alerts], changed: false };
  }
  return {
    alerts: alerts.map((a) => (a.id === id ? { ...a, status: nextStatus } : a)),
    changed: true,
  };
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
