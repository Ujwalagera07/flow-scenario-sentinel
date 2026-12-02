import { describe, expect, it } from "vitest";
import {
  summarizeAlerts,
  transitionAlertStatus,
  type DrainAlert,
} from "@/features/monitoring/engine";

function makeAlert(id: string, status: DrainAlert["status"] = "Active"): DrainAlert {
  return {
    id,
    drainId: "DR-002",
    location: "Riverside Junction",
    condition: "FLOOD WARNING",
    reason: "Water level 82.0 cm meets the demo danger threshold of 75 cm.",
    timestamp: 1700000000000,
    status,
  };
}

describe("Alert Center lifecycle and summary counters", () => {
  it("updates counters accurately when a test alert is created, acknowledged, and resolved", () => {
    const initial: DrainAlert[] = [makeAlert("AL-1"), makeAlert("AL-2")];
    expect(summarizeAlerts(initial)).toEqual({
      active: 2,
      acknowledged: 0,
      resolved: 0,
      total: 2,
    });

    const withNewAlert: DrainAlert[] = [makeAlert("AL-3"), ...initial];
    expect(summarizeAlerts(withNewAlert)).toEqual({
      active: 3,
      acknowledged: 0,
      resolved: 0,
      total: 3,
    });

    const acked = transitionAlertStatus(withNewAlert, "AL-3", "Acknowledged");
    expect(acked.changed).toBe(true);
    expect(summarizeAlerts(acked.alerts)).toEqual({
      active: 2,
      acknowledged: 1,
      resolved: 0,
      total: 3,
    });

    const resolved = transitionAlertStatus(acked.alerts, "AL-3", "Resolved");
    expect(resolved.changed).toBe(true);
    expect(summarizeAlerts(resolved.alerts)).toEqual({
      active: 2,
      acknowledged: 0,
      resolved: 1,
      total: 3,
    });
  });

  it("decreases Active Alerts and increases Resolved Alerts when resolving an active alert directly", () => {
    const alerts: DrainAlert[] = [makeAlert("AL-1"), makeAlert("AL-2")];
    const resolved = transitionAlertStatus(alerts, "AL-1", "Resolved");
    expect(resolved.changed).toBe(true);
    expect(summarizeAlerts(resolved.alerts)).toEqual({
      active: 1,
      acknowledged: 0,
      resolved: 1,
      total: 2,
    });
  });

  it("prevents resolving the same alert multiple times or downgrading a resolved alert", () => {
    const alerts: DrainAlert[] = [makeAlert("AL-1", "Acknowledged")];
    const firstResolve = transitionAlertStatus(alerts, "AL-1", "Resolved");
    expect(firstResolve.changed).toBe(true);

    const secondResolve = transitionAlertStatus(firstResolve.alerts, "AL-1", "Resolved");
    expect(secondResolve.changed).toBe(false);
    expect(summarizeAlerts(secondResolve.alerts)).toEqual({
      active: 0,
      acknowledged: 0,
      resolved: 1,
      total: 1,
    });

    const reAck = transitionAlertStatus(firstResolve.alerts, "AL-1", "Acknowledged");
    expect(reAck.changed).toBe(false);
    expect(reAck.alerts[0]?.status).toBe("Resolved");
  });
});