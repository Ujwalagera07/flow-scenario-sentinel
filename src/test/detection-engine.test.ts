import { describe, expect, it } from "vitest";
import {
  buildHardwareOutputSnapshot,
  classify,
  createDrains,
  demoSettings,
  esp32ToSensorReading,
  evaluateEsp32Ino,
  formatHardwareSmsBody,
  isValidPhoneNumber,
  normalizeEsp32Payload,
  normalizePhoneNumber,
  rateOfRise,
  scenarios,
  type SensorReading,
} from "@/features/monitoring/engine";
const reading: SensorReading = {
  level: 30,
  previousLevel: 20,
  timestamp: 120000,
  previousTimestamp: 0,
  rainfall: 0,
  online: true,
  ultrasonicValid: true,
  unchangedMinutes: 0,
};
describe("Detection engine", () => {
  it("computes (L2-L1)/(t2-t1) in cm per minute", () => expect(rateOfRise(reading)).toBe(5));
  it("classifies low water without abnormal rise as normal", () =>
    expect(classify({ ...reading, previousLevel: 29.8 }, demoSettings).condition).toBe("NORMAL"));
  it("classifies rising water with detected rainfall as rain active", () =>
    expect(classify({ ...reading, rainfall: 24 }, demoSettings).condition).toBe("RAIN ACTIVE"));
  it("classifies rapid rise with little or no rainfall as possible blockage", () =>
    expect(classify(reading, demoSettings).condition).toBe("POSSIBLE BLOCKAGE"));
  it("classifies water crossing configurable danger threshold as flood warning", () =>
    expect(
      classify({ ...reading, level: 60 }, { ...demoSettings, dangerLevel: 60 }).condition,
    ).toBe("FLOOD WARNING"));
  it("classifies impossible readings as sensor fault", () =>
    expect(classify({ ...reading, level: -1 }, demoSettings).condition).toBe("SENSOR FAULT"));
  it("classifies invalid sensor readings as sensor fault", () =>
    expect(classify({ ...reading, ultrasonicValid: false }, demoSettings).condition).toBe(
      "SENSOR FAULT",
    ));
  it("classifies persistently unchanged readings as sensor fault", () =>
    expect(classify({ ...reading, unchangedMinutes: 5 }, demoSettings).condition).toBe(
      "SENSOR FAULT",
    ));
  it("classifies disconnected ESP32 as sensor fault", () =>
    expect(classify({ ...reading, online: false }, demoSettings).condition).toBe("SENSOR FAULT"));
  it("classifies falling water below danger as normal", () =>
    expect(classify({ ...reading, level: 10 }, demoSettings).condition).toBe("NORMAL"));
  it.each([
    ["normal", "NORMAL"],
    ["rain", "RAIN ACTIVE"],
    ["blocked", "POSSIBLE BLOCKAGE"],
    ["rapid", "POSSIBLE BLOCKAGE"],
    ["falling", "NORMAL"],
    ["danger", "FLOOD WARNING"],
    ["sensor", "SENSOR FAULT"],
    ["offline", "SENSOR FAULT"],
  ])("runs %s scenario as %s", (id, expected) => {
    const scenario = scenarios.find((s) => s.id === id);
    if (!scenario) throw new Error("Missing scenario");
    expect(
      classify(
        {
          ...reading,
          level: scenario.level,
          previousLevel: scenario.previous,
          timestamp: 60000,
          previousTimestamp: 0,
          rainfall: scenario.rain,
          online: scenario.online,
          ultrasonicValid: scenario.valid,
        },
        demoSettings,
      ).condition,
    ).toBe(expected);
  });
});

describe("Hardware SMS engine helpers", () => {
  it("normalizes and validates mobile numbers", () => {
    expect(normalizePhoneNumber(" +91 98765-43210 ")).toBe("+919876543210");
    expect(isValidPhoneNumber("+91 98765 43210")).toBe(true);
    expect(isValidPhoneNumber("9876543210")).toBe(true);
    expect(isValidPhoneNumber("12345")).toBe(false);
    expect(isValidPhoneNumber("")).toBe(false);
  });

  it("builds hardware output snapshot and formats blockage SMS", () => {
    const drain = createDrains()[1];
    if (!drain) throw new Error("Missing sample drain");
    const snapshot = buildHardwareOutputSnapshot(drain, demoSettings, "FLOW-ESP32-01");
    expect(snapshot.condition).toBe("POSSIBLE BLOCKAGE");
    expect(snapshot.ultrasonicDistanceCm).toBe(92);
    expect(snapshot.waterContact).toBe("Water detected");
    expect(snapshot.buzzerState).toBe("Active");
    expect(snapshot.ledState).toBe("Warning LED On");

    const sms = formatHardwareSmsBody("BLOCKAGE", snapshot);
    expect(sms).toContain("[FLOW DEFENDER | FLOW-ESP32-01]");
    expect(sms).toContain("Event: BLOCKAGE ALERT");
    expect(sms).toContain("Water Level: 58.0 cm (Ultrasonic: 92.0 cm)");
    expect(sms).toContain("HW Output: Buzzer ACTIVE | Warning LED On");
  });

  it("formats heavy rain and 4-hour periodic SMS messages", () => {
    const drain = createDrains()[0];
    if (!drain) throw new Error("Missing sample drain");
    const rainDrain = {
      ...drain,
      reading: {
        ...drain.reading,
        level: 48,
        previousLevel: 46,
        rainfall: 24,
      },
    };
    const snapshot = buildHardwareOutputSnapshot(rainDrain, demoSettings, "FLOW-ESP32-01");
    const heavyRainSms = formatHardwareSmsBody("HEAVY_RAIN", snapshot, "After heavy rain summary.");
    expect(heavyRainSms).toContain("Event: HEAVY RAIN REPORT");
    expect(heavyRainSms).toContain("Rain: 40% (24.0 mm/h)");
    expect(heavyRainSms).toContain("Note: After heavy rain summary.");

    const periodicSms = formatHardwareSmsBody("PERIODIC_4H", snapshot);
    expect(periodicSms).toContain("Event: 4-HOUR HARDWARE STATUS");
  });

  it("parses ESP32 /api JSON and preserves 3-LED, float, and buzzer outputs", () => {
    const payload = normalizeEsp32Payload({
      location: "Location 2",
      state: "POSSIBLE BLOCKAGE",
      depth_cm: 4.2,
      rate_cm_min: 1.85,
      rain_pct: 12,
      float: false,
      message: "Possible drain blockage: water level rising rapidly at Location 2.",
    });
    expect(payload).not.toBeNull();
    if (!payload) throw new Error("Expected normalized payload");

    const reading = esp32ToSensorReading(payload);
    const classified = classify(reading, demoSettings);
    expect(classified.condition).toBe("POSSIBLE BLOCKAGE");

    const drain = createDrains()[0];
    if (!drain) throw new Error("Missing drain");
    const snap = buildHardwareOutputSnapshot({ ...drain, reading }, demoSettings, "FLOW-ESP32-01");
    expect(snap.ledGreen).toBe("Off");
    expect(snap.ledYellow).toBe("Blink");
    expect(snap.ledRed).toBe("Off");
    expect(snap.buzzerPattern).toBe("Slow Beep");
    expect(snap.rainPct).toBe(12);
    expect(snap.floatWet).toBe(false);
  });

  it("evaluates .ino sketch LEDs, buzzer, hysteresis, and persistence accurately", () => {
    const normal = evaluateEsp32Ino({
      location: "Location 2",
      sensorHeightCm: 10,
      distCm: 8.8,
      rateCmMin: 0,
      rainPct: 0,
      floatWet: false,
      highSeconds: 0,
      frozenSeconds: 0,
      badReadings: 0,
      prevFloodLatched: false,
    });
    expect(normal.state).toBe("NORMAL");
    expect(normal.pins.ledGreenOn).toBe(true);
    expect(normal.pins.ledYellowMode).toBe("OFF");
    expect(normal.pins.ledRedMode).toBe("OFF");
    expect(normal.pins.buzzerMode).toBe("OFF");

    const persistentBlockage = evaluateEsp32Ino({
      location: "Location 2",
      sensorHeightCm: 10,
      distCm: 5.8,
      rateCmMin: 0.1,
      rainPct: 0,
      floatWet: false,
      highSeconds: 70,
      frozenSeconds: 0,
      badReadings: 0,
      prevFloodLatched: false,
    });
    expect(persistentBlockage.state).toBe("POSSIBLE BLOCKAGE");
    expect(persistentBlockage.pins.ledGreenOn).toBe(false);
    expect(persistentBlockage.pins.ledYellowMode).toBe("BLINK_500MS");
    expect(persistentBlockage.pins.buzzerMode).toBe("SLOW_BEEP_1000MS");

    const flood = evaluateEsp32Ino({
      location: "Location 2",
      sensorHeightCm: 10,
      distCm: 3.6,
      rateCmMin: 2.0,
      rainPct: 60,
      floatWet: true,
      highSeconds: 30,
      frozenSeconds: 0,
      badReadings: 0,
      prevFloodLatched: false,
    });
    expect(flood.state).toBe("FLOOD WARNING");
    expect(flood.pins.ledRedMode).toBe("FAST_BLINK_150MS");
    expect(flood.pins.buzzerMode).toBe("FAST_BEEP_150MS");
  });
});
