import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";

import { toast } from "sonner";

import {
  classify,
  createDrains,
  demoSettings,
  makeHistory,
  scenarios,
  seedTime,
  type DetectionSettings,
  type Drain,
  type DrainAlert,
  type SensorReading,
} from "./engine";

// ========================================
// CONFIGURATION
// ========================================

export type OperatingMode = "SIMULATION" | "HARDWARE";

export const HARDWARE_DRAIN_ID = "DR-001";

const HARDWARE_TIMEOUT_MS = 15000;

const initialDrains = createDrains();

// ========================================
// HARDWARE STATUS
// ========================================

export interface HardwareStatus {
  connected: boolean;
  lastSeen: number | null;
  deviceId: string;
  error: string | null;
}

const initialHardwareStatus: HardwareStatus = {
  connected: false,
  lastSeen: null,
  deviceId: "FLOW-ESP32-01",
  error: null,
};

// ========================================
// INITIAL ALERTS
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
  receiveHardwareReading: (reading: SensorReading) => void;
}

const MonitoringContext = createContext<MonitoringState | null>(null);

// ========================================
// PROVIDER
// ========================================

export function MonitoringProvider({
  children,
}: {
  children: ReactNode;
}) {

  const [drains, setDrains] = useState(initialDrains);
  const [alerts, setAlerts] = useState(initialAlerts);
  const [settings, setSettings] = useState(demoSettings);

  const [selectedId, setSelectedId] = useState("DR-002");

  const [playing, setPlaying] = useState(true);

  const [scenario, setScenario] = useState("");

  const [mode, setModeState] =
    useState<OperatingMode>("SIMULATION");

  const [hardwareStatus, setHardwareStatus] =
    useState<HardwareStatus>(initialHardwareStatus);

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
                  level: +(
                    d.reading.level +
                    Math.sin(Date.now() / 5000) * 0.2
                  ).toFixed(1),
                }
              : p,
          ),
        })),
      );
    }, 5000);

    return () => clearInterval(timer);
  }, [playing, mode]);

  // ========================================
  // HARDWARE CONNECTION TIMEOUT
  // ========================================

  useEffect(() => {
    if (mode !== "HARDWARE") return;

    const timer = setInterval(() => {
      setHardwareStatus((current) => {
        if (
          !current.lastSeen ||
          !current.connected ||
          Date.now() - current.lastSeen <= HARDWARE_TIMEOUT_MS
        ) {
          return current;
        }

        return {
          ...current,
          connected: false,
          error: "ESP32 stopped sending sensor data.",
        };
      });
    }, 3000);

    return () => clearInterval(timer);
  }, [mode]);

  // ========================================
  // APPLY SENSOR READING
  // ========================================

  function applyReading(
    reading: SensorReading,
    drainId: string,
    notify = true,
  ) {
    const drain = drains.find((d) => d.id === drainId);

    if (!drain) return;

    const result = classify(reading, settings);

    setDrains((current) =>
      current.map((d) =>
        d.id === drainId
          ? {
              ...d,
              reading,
              history: makeHistory(
                reading.level,
                reading.rainfall,
              ).map((p, i) =>
                i === 12
                  ? {
                      ...p,
                      level: reading.level,
                      rain: reading.rainfall,
                      rate: result.rate,
                    }
                  : p,
              ),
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
            a.drainId === drainId &&
            a.condition === result.condition &&
            a.status !== "Resolved",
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
        if (
          result.condition === "FLOOD WARNING" ||
          result.condition === "POSSIBLE BLOCKAGE"
        ) {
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

  function manual(
    level: number,
    rain: number,
    previous: number,
  ) {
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

  function receiveHardwareReading(reading: SensorReading) {

    setHardwareStatus({
      connected: reading.online,
      lastSeen: Date.now(),
      deviceId: "FLOW-ESP32-01",
      error: reading.online ? null : "ESP32 is offline.",
    });

    setScenario("hardware");

    applyReading(
      reading,
      HARDWARE_DRAIN_ID,
      false,
    );
  }

  // ========================================
  // UPDATE DETECTION SETTINGS
  // ========================================

  function updateSettings(next: DetectionSettings) {
    setSettings(next);

    drains.forEach((d) => {
      const before = classify(d.reading, settings).condition;
      const result = classify(d.reading, next);

      if (
        result.condition !== before &&
        result.condition !== "NORMAL"
      ) {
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

  function updateAlert(
    id: string,
    status: DrainAlert["status"],
  ) {
    setAlerts((current) =>
      current.map((a) =>
        a.id === id ? { ...a, status } : a,
      ),
    );

    toast.success(`Alert ${status.toLowerCase()}`);
  }

  // ========================================
  // RESET
  // ========================================

  function reset() {
    setDrains(createDrains());
    setAlerts(initialAlerts());
    setSettings(demoSettings);
    setScenario("");
    setPlaying(true);

    setModeState("SIMULATION");
    setHardwareStatus(initialHardwareStatus);

    toast.success("Demo reset to sample readings");
  }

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
        receiveHardwareReading,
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