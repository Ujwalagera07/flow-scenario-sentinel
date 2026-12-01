import { describe, expect, it } from "vitest";
import {
  classify,
  demoSettings,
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
