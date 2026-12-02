import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  classify,
  createDrains,
  demoSettings,
  makeHistory,
  scenarios,
  seedTime,
  transitionAlertStatus,
  type DetectionSettings,
  type Drain,
  type DrainAlert,
  type SensorReading,
} from "./engine";
const initialDrains = createDrains();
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
      status: "Active",
    }));
}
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
}
const MonitoringContext = createContext<MonitoringState | null>(null);
export function MonitoringProvider({ children }: { children: ReactNode }) {
  const [drains, setDrains] = useState(initialDrains);
  const [alerts, setAlerts] = useState(initialAlerts);
  const [settings, setSettings] = useState(demoSettings);
  const [selectedId, setSelectedId] = useState("DR-002");
  const [playing, setPlaying] = useState(true);
  const [scenario, setScenario] = useState("");
  const nextAlertSeq = useRef(initialAlerts().length);
  function createAlertId() {
    nextAlertSeq.current += 1;
    return `AL-${nextAlertSeq.current}`;
  }
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(
      () =>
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
                ? { ...p, level: +(d.reading.level + Math.sin(Date.now() / 5000) * 0.2).toFixed(1) }
                : p,
            ),
          })),
        ),
      5000,
    );
    return () => clearInterval(timer);
  }, [playing]);
  function apply(reading: SensorReading) {
    const drain = drains.find((d) => d.id === selectedId);
    if (!drain) return;
    const result = classify(reading, settings);
    setDrains((current) =>
      current.map((d) =>
        d.id === selectedId
          ? {
              ...d,
              reading,
              history: makeHistory(reading.level, reading.rainfall).map((p, i) =>
                i === 12
                  ? { ...p, level: reading.level, rain: reading.rainfall, rate: result.rate }
                  : p,
              ),
            }
          : d,
      ),
    );
    if (result.condition !== "NORMAL") {
      const alert: DrainAlert = {
        id: createAlertId(),
        drainId: selectedId,
        location: drain.name,
        condition: result.condition,
        reason: result.reason,
        timestamp: reading.timestamp,
        status: "Active",
      };
      setAlerts((current) => [alert, ...current]);
      if (result.condition === "FLOOD WARNING" || result.condition === "POSSIBLE BLOCKAGE")
        toast.warning(`${result.condition}: ${drain.name}`, {
          description: result.reason,
          duration: 7000,
        });
      else toast.info(`${drain.name}: ${result.condition}`);
    } else toast.success(`${drain.name}: normal drainage`);
  }
  function simulate(id: string) {
    const s = scenarios.find((s) => s.id === id);
    if (!s) return;
    setScenario(id);
    const timestamp = Date.now();
    apply({
      level: s.level,
      previousLevel: s.previous,
      timestamp,
      previousTimestamp: timestamp - 60000,
      rainfall: s.rain,
      online: s.online,
      ultrasonicValid: s.valid,
      unchangedMinutes: 0,
    });
  }
  function manual(level: number, rain: number, previous: number) {
    setScenario("manual");
    const timestamp = Date.now();
    apply({
      level,
      previousLevel: previous,
      timestamp,
      previousTimestamp: timestamp - 60000,
      rainfall: rain,
      online: true,
      ultrasonicValid: true,
      unchangedMinutes: 0,
    });
  }
  function updateSettings(next: DetectionSettings) {
    setSettings(next);
    drains.forEach((d) => {
      const before = classify(d.reading, settings).condition;
      const result = classify(d.reading, next);
      if (result.condition !== before && result.condition !== "NORMAL") {
        setAlerts((current) => [
          {
            id: createAlertId(),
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
    toast.success("Simulation detection settings saved");
  }
  function updateAlert(id: string, status: DrainAlert["status"]) {
    const target = alerts.find((a) => a.id === id);
    if (!target || target.status === "Resolved" || target.status === status || status === "Active") {
      return;
    }
    setAlerts((current) => {
      const next = transitionAlertStatus(current, id, status);
      return next.changed ? next.alerts : current;
    });
    toast.success(`Alert ${status.toLowerCase()}`);
  }
  function reset() {
    const seeded = initialAlerts();
    nextAlertSeq.current = seeded.length;
    setDrains(createDrains());
    setAlerts(seeded);
    setSettings(demoSettings);
    setScenario("");
    setPlaying(true);
    toast.success("Demo reset to sample readings");
  }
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
      }}
    >
      {children}
    </MonitoringContext.Provider>
  );
}
export function useMonitoring() {
  const context = useContext(MonitoringContext);
  if (!context) throw new Error("MonitoringProvider is required");
  return context;
}
