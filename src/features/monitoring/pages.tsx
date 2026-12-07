import { Link } from "@tanstack/react-router";
import {
  Activity,
  ArrowRight,
  Bell,
  CheckCircle2,
  CloudRain,
  Cpu,
  Download,
  Droplets,
  FlaskConical,
  Lightbulb,
  MapPin,
  MessageSquareText,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  TriangleAlert,
  Volume2,
  Waves,
  Wifi,
  WifiOff,
} from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import {
  classify,
  demoSettings,
  isValidPhoneNumber,
  makeHistory,
  scenarios,
  type DetectionSettings,
} from "./engine";
import { useMonitoring } from "./monitoring-context";
import { AlertItem, downloadCsv, PageHeading } from "./overview";
import {
  CityMap,
  conditionClass,
  DrainSelect,
  SectionTitle,
  StatusBadge,
  timeLabel,
  WaterChart,
} from "./ui";
function SelectedCondition() {
  const { drains, selectedId, settings, alerts, smsSettings, smsBackendStatus } = useMonitoring();
  const d = drains.find((d) => d.id === selectedId);
  if (!d) return null;
  const r = classify(d.reading, settings);
  const warning = r.condition === "POSSIBLE BLOCKAGE" || r.condition === "FLOOD WARNING";
  const matching = alerts.filter(
    (a) => a.drainId === d.id && a.condition === r.condition && a.status !== "Resolved",
  );
  const active = matching.some((a) => a.status === "Active");
  const acknowledged = matching.length > 0 && !active;
  const hasSmsNumber = isValidPhoneNumber(smsSettings.mobileNumber);
  const hasRecipient = hasSmsNumber || Boolean(smsBackendStatus?.hasFixedNumber);
  const smsLabel = hasSmsNumber
    ? smsSettings.mobileNumber
    : smsBackendStatus?.hasFixedNumber
      ? `Fixed (${smsBackendStatus.fixedNumberMasked})`
      : "Add number";
  return (
    <div className="condition-panel">
      <h3>Detection result</h3>
      <StatusBadge condition={r.condition} />
      <p>{r.reason}</p>
      <div className="hardware-indicators">
        <div className={warning && active ? "is-active" : acknowledged ? "is-acknowledged" : ""}>
          <Volume2 size={14} />
          Buzzer: {warning && active ? "Active" : "Off"}
        </div>
        <div className={warning ? "is-active" : ""}>
          <Lightbulb size={14} />
          Warning LED: {warning ? "On" : "Off"}
        </div>
        <Link
          to="/sms-alerts"
          className={hasRecipient && smsSettings.enabled && warning ? "is-active" : ""}
        >
          <MessageSquareText size={14} />
          SMS: {hasRecipient ? (smsSettings.enabled ? smsLabel : "Paused") : "Add number"}
        </Link>
      </div>
      <p className="mt-3 text-xs">
        Simulated outputs ·{" "}
        {acknowledged ? "Warning acknowledged; buzzer muted" : "No physical hardware connected"}
      </p>
    </div>
  );
}
export function LiveMonitoring() {
  const { drains, selectedId, settings, playing, setPlaying } = useMonitoring();
  const d = drains.find((d) => d.id === selectedId);
  if (!d) return <div className="empty-state">Select a drain location.</div>;
  const r = classify(d.reading, settings);
  const valid = d.reading.online && d.reading.ultrasonicValid;
  const metrics = [
    {
      label: "Current water level",
      value: valid ? d.reading.level.toFixed(1) : "—",
      unit: "cm",
      icon: Droplets,
    },
    {
      label: "Rate of rise",
      value: valid ? r.rate.toFixed(1) : "—",
      unit: "cm/min",
      icon: Activity,
    },
    {
      label: "Rainfall intensity",
      value: d.reading.rainfall.toFixed(1),
      unit: "mm/h",
      icon: CloudRain,
    },
    {
      label: "Controller connection",
      value: d.reading.online ? "Online" : "Offline",
      unit: "ESP32 · simulated",
      icon: Wifi,
    },
  ];
  return (
    <>
      <PageHeading
        title="Live Monitoring"
        description="Real-time water levels, rainfall, and intelligent drain condition detection."
      >
        <DrainSelect />
        <Button variant="outline" size="sm" onClick={() => setPlaying(!playing)}>
          {playing ? <Pause /> : <Play />}
          {playing ? "Pause" : "Resume"}
        </Button>
      </PageHeading>
      <div className="operational-banner">
        <Radio />
        <div>
          <strong>
            {d.name} <span className="text-muted-foreground">· {d.id}</span>
          </strong>
          <p>
            {d.area} · Sample location · Last updated {timeLabel(d.reading.timestamp)}
          </p>
        </div>
        <span className="banner-right">
          <span className="live-dot" />
          Simulated readings
        </span>
      </div>
      <div className="detail-metrics">
        {metrics.map((m) => (
          <div className="metric-card" key={m.label}>
            <div className="metric-top">
              <span>{m.label}</span>
              <span className="metric-icon">
                <m.icon size={15} />
              </span>
            </div>
            <div className="metric-value">
              {m.value}
              <small>{m.unit}</small>
            </div>
          </div>
        ))}
      </div>
      <div className="dashboard-grid">
        <section className="panel">
          <SectionTitle
            title="Water-level history"
            subtitle="Last 6 hours · Simulated sensor readings"
            action={<StatusBadge condition={r.condition} />}
          />
          <WaterChart data={d.history} danger={settings.dangerLevel} />
          <div className="chart-legend">
            <span>
              <i className="legend-line" />
              Water level (cm)
            </span>
          </div>
        </section>
        <section className="panel">
          <SectionTitle title="Sensor readings" subtitle="Sample device telemetry" />
          <div className="content-pad">
            <div className="info-row">
              <span>Ultrasonic distance</span>
              <strong>{valid ? `${(150 - d.reading.level).toFixed(1)} cm` : "Unavailable"}</strong>
            </div>
            <div className="info-row">
              <span>Water-contact sensor</span>
              <strong>
                {valid ? (d.reading.level >= 50 ? "Water detected" : "Dry") : "Unknown"}
              </strong>
            </div>
            <div className="info-row">
              <span>Rainfall status</span>
              <strong>{d.reading.rainfall > 0 ? "Rain detected" : "No rainfall"}</strong>
            </div>
            <div className="info-row">
              <span>ESP32 connection</span>
              <strong>{d.reading.online ? "Online (simulated)" : "Disconnected"}</strong>
            </div>
            <div className="info-row">
              <span>Ultrasonic health</span>
              <strong>{d.reading.ultrasonicValid ? "Healthy" : "Sensor fault"}</strong>
            </div>
          </div>
        </section>
      </div>
      <SelectedCondition />
      <div className="two-col">
        <section className="panel">
          <SectionTitle title="Rainfall vs. water level" subtitle="Drainage response to rainfall" />
          <WaterChart data={d.history} comparison />
          <div className="chart-legend">
            <span>
              <i className="legend-line" />
              Water level
            </span>
            <span>
              <i className="legend-line rain" />
              Rainfall
            </span>
          </div>
        </section>
        <section className="panel">
          <SectionTitle
            title="Rate-of-rise analysis"
            subtitle="R = (L2 − L1) / (t2 − t1) · cm/min"
          />
          <WaterChart data={d.history} rate />
          <div className="chart-legend">
            <span>
              <i className="legend-line warning" />
              Rate of rise
            </span>
          </div>
        </section>
      </div>
    </>
  );
}
export function Locations() {
  const { drains, settings, setSelectedId } = useMonitoring();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const filtered = drains.filter(
    (d) =>
      (d.name + " " + d.id + " " + d.area).toLowerCase().includes(query.toLowerCase()) &&
      (filter === "all" || classify(d.reading, settings).condition === filter),
  );
  return (
    <>
      <PageHeading
        title="Drain Locations"
        description="Explore monitored drains across three illustrative city districts."
      >
        <span className="demo-pill">
          <MapPin size={12} />
          12 sample locations
        </span>
      </PageHeading>
      <section className="panel mb-6">
        <SectionTitle
          title="Sample drainage network"
          subtitle="Illustrative district map · Select a marker to inspect a drain"
          action={
            <Button asChild variant="outline" size="sm">
              <Link to="/live-monitoring">
                Open selected drain
                <ArrowRight />
              </Link>
            </Button>
          }
        />
        <CityMap />
        <div className="map-legend">
          {[
            ["Normal", "normal"],
            ["Possible blockage", "blockage"],
            ["Flood warning", "flood"],
            ["Sensor fault", "fault"],
          ].map(([n, c]) => (
            <span key={n}>
              <span className={`status-dot ${c}`} />
              {n}
            </span>
          ))}
        </div>
      </section>
      <div className="controls-row">
        <div className="filter-search">
          <Search size={15} />
          <input
            aria-label="Filter drain locations"
            placeholder="Search name, district or ID..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <select
          className="filter-select"
          aria-label="Location condition filter"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="all">All conditions</option>
          {["NORMAL", "RAIN ACTIVE", "POSSIBLE BLOCKAGE", "FLOOD WARNING", "SENSOR FAULT"].map(
            (c) => (
              <option key={c}>{c}</option>
            ),
          )}
        </select>
        <span className="text-muted-foreground text-xs">{filtered.length} locations</span>
      </div>
      <div className="three-col">
        {filtered.map((d) => (
          <article className="location-card" key={d.id}>
            <div className="location-card-top">
              <span className="demo-pill">{d.id}</span>
              <StatusBadge condition={classify(d.reading, settings).condition} />
            </div>
            <h3>{d.name}</h3>
            <p>{d.area} · Sample location</p>
            <div className="level">
              {d.reading.online && d.reading.ultrasonicValid ? d.reading.level.toFixed(1) : "—"}{" "}
              <small>cm water level</small>
            </div>
            <div className="location-bottom">
              <span>{timeLabel(d.reading.timestamp)}</span>
              <Button asChild variant="ghost" size="sm">
                <Link to="/live-monitoring" onClick={() => setSelectedId(d.id)}>
                  View details
                  <ArrowRight size={13} />
                </Link>
              </Button>
            </div>
          </article>
        ))}
      </div>
      {!filtered.length && (
        <div className="empty-state">
          <MapPin />
          <h3>No matching locations</h3>
          <p>Try a different name or condition.</p>
          <Button
            className="mt-4"
            variant="outline"
            onClick={() => {
              setFilter("all");
              setQuery("");
            }}
          >
            Clear filters
          </Button>
        </div>
      )}
    </>
  );
}
export function Alerts() {
  const { alerts, drains } = useMonitoring();
  const [status, setStatus] = useState("all");
  const [type, setType] = useState("all");
  const [location, setLocation] = useState("all");
  const filtered = alerts.filter(
    (a) =>
      (status === "all" || a.status === status) &&
      (type === "all" || a.condition === type) &&
      (location === "all" || a.drainId === location),
  );
  return (
    <>
      <PageHeading
        title="Alert Center"
        description="Prioritize warnings, acknowledge events, and track resolution."
      >
        <span className="demo-pill">
          <Bell size={12} />
          {alerts.filter((a) => a.status === "Active").length} active alerts
        </span>
      </PageHeading>
      <div className="detail-metrics">
        {["Active", "Acknowledged", "Resolved"].map((s) => (
          <div className="metric-card" key={s}>
            <div className="metric-top">
              <span>{s} alerts</span>
              <span className={`metric-icon ${s === "Active" ? "blockage" : "normal"}`}>
                <Bell size={15} />
              </span>
            </div>
            <div className="metric-value">
              {alerts
                .filter((a) => a.status === s)
                .length.toString()
                .padStart(2, "0")}
            </div>
          </div>
        ))}
        <div className="metric-card">
          <div className="metric-top">
            <span>Total warnings generated</span>
            <span className="metric-icon">
              <Activity size={15} />
            </span>
          </div>
          <div className="metric-value">{alerts.length}</div>
        </div>
      </div>
      <div className="controls-row">
        <SlidersHorizontal size={15} />
        <select
          aria-label="Filter alert status"
          className="filter-select"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="all">All statuses</option>
          {["Active", "Acknowledged", "Resolved"].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <select
          aria-label="Filter alert type"
          className="filter-select"
          value={type}
          onChange={(e) => setType(e.target.value)}
        >
          <option value="all">All alert types</option>
          {["POSSIBLE BLOCKAGE", "FLOOD WARNING", "RAIN ACTIVE", "SENSOR FAULT"].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <select
          aria-label="Filter alert location"
          className="filter-select"
          value={location}
          onChange={(e) => setLocation(e.target.value)}
        >
          <option value="all">All locations</option>
          {drains.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </div>
      <section className="panel">
        <SectionTitle
          title="Alert history"
          subtitle={`${filtered.length} events · Simulated network`}
        />
        {filtered.map((a) => (
          <AlertItem alert={a} actions key={a.id} />
        ))}
        {!filtered.length && (
          <div className="empty-state">
            <ShieldCheck />
            <h3>No alerts found</h3>
            <p>There are no events matching these filters.</p>
            <Button
              variant="outline"
              className="mt-4"
              onClick={() => {
                setStatus("all");
                setType("all");
                setLocation("all");
              }}
            >
              Clear filters
            </Button>
          </div>
        )}
      </section>
    </>
  );
}
export function Simulator() {
  const {
    drains,
    selectedId,
    scenario,
    simulate,
    manual,
    settings,
    playing,
    setPlaying,
    alerts,
    updateAlert,
  } = useMonitoring();
  const [level, setLevel] = useState(45);
  const [rain, setRain] = useState(0);
  const [previous, setPrevious] = useState(40);
  const d = drains.find((d) => d.id === selectedId);
  if (!d) return null;
  const r = classify(d.reading, settings);
  const icons = [ShieldCheck, CloudRain, TriangleAlert, Activity, Waves, Droplets, WifiOff, Cpu];
  const active = alerts.find(
    (a) => a.drainId === selectedId && a.condition === r.condition && a.status === "Active",
  );
  return (
    <>
      <PageHeading
        title="Prototype Simulator"
        description="Put the detection engine to the test. Every scenario updates your entire monitoring network."
      >
        <DrainSelect />
        <span className="demo-pill">
          <FlaskConical size={12} />
          Simulation mode
        </span>
      </PageHeading>
      <div className="operational-banner">
        <FlaskConical />
        <div>
          <strong>Your virtual test bench</strong>
          <p>
            Demo settings only. All sensor readings, buzzer signals, and warning LEDs are simulated.
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="banner-right"
          onClick={() => setPlaying(!playing)}
        >
          {playing ? <Pause /> : <Play />}
          {playing ? "Pause live feed" : "Resume live feed"}
        </Button>
      </div>
      <div className="simulator-grid">
        <div>
          <section className="panel">
            <SectionTitle
              title="Choose a scenario"
              subtitle={`Apply a simulated event to ${d.name}`}
            />
            <div className="content-pad scenario-grid">
              {scenarios.map((s, i) => {
                const Icon = icons[i] ?? Activity;
                return (
                  <Button
                    key={s.id}
                    variant="outline"
                    className={`scenario-button ${scenario === s.id ? "selected" : ""}`}
                    onClick={() => simulate(s.id)}
                  >
                    <span className="scenario-icon">
                      <Icon size={18} />
                    </span>
                    <span>
                      <strong>{s.name}</strong>
                      <small>{s.description}</small>
                    </span>
                    {scenario === s.id && (
                      <CheckCircle2 size={14} className="ml-auto text-primary" />
                    )}
                  </Button>
                );
              })}
            </div>
          </section>
          <section className="panel mt-section">
            <SectionTitle
              title="Manual simulation"
              subtitle="Adjust inputs to test your own drainage conditions"
            />
            <div className="content-pad">
              <div className="manual-control">
                <label>
                  Current water level<strong>{level} cm</strong>
                </label>
                <Slider
                  aria-label="Current water level"
                  min={0}
                  max={120}
                  step={1}
                  value={[level]}
                  onValueChange={(v) => setLevel(v[0] ?? 0)}
                />
                <div className="range-labels">
                  <span>0 cm</span>
                  <span>120 cm</span>
                </div>
              </div>
              <div className="manual-control">
                <label>
                  Previous water level · 1 minute ago<strong>{previous} cm</strong>
                </label>
                <Slider
                  aria-label="Previous water level"
                  min={0}
                  max={120}
                  step={1}
                  value={[previous]}
                  onValueChange={(v) => setPrevious(v[0] ?? 0)}
                />
              </div>
              <div className="manual-control">
                <label>
                  Rainfall intensity<strong>{rain} mm/h</strong>
                </label>
                <Slider
                  aria-label="Rainfall intensity"
                  min={0}
                  max={50}
                  step={0.5}
                  value={[rain]}
                  onValueChange={(v) => setRain(v[0] ?? 0)}
                />
                <div className="range-labels">
                  <span>No rain</span>
                  <span>Heavy rain · 50 mm/h</span>
                </div>
              </div>
              <Button onClick={() => manual(level, rain, previous)}>
                <Play size={15} />
                Apply manual simulation
              </Button>
            </div>
          </section>
        </div>
        <div>
          <section className="panel sim-output">
            <SectionTitle title="Live simulation output" subtitle={`${d.id} · ${d.name}`} />
            <div className="content-pad">
              <p className="output-heading">CURRENT WATER LEVEL</p>
              <div className="output-level">
                {d.reading.online && d.reading.ultrasonicValid ? d.reading.level.toFixed(1) : "—"}
                <small> cm</small>
              </div>
              <div className="info-row">
                <span>Rainfall intensity</span>
                <strong>{d.reading.rainfall} mm/h</strong>
              </div>
              <div className="info-row">
                <span>Rate of rise</span>
                <strong>{r.rate.toFixed(1)} cm/min</strong>
              </div>
              <div className="info-row">
                <span>ESP32</span>
                <strong>{d.reading.online ? "Online" : "Disconnected"}</strong>
              </div>
              <div className="info-row">
                <span>Ultrasonic sensor</span>
                <strong>{d.reading.ultrasonicValid ? "Healthy" : "Fault"}</strong>
              </div>
              <div className="info-row">
                <span>Last update</span>
                <strong>{timeLabel(d.reading.timestamp)}</strong>
              </div>
            </div>
          </section>
          <div className="mt-section">
            <SelectedCondition />
          </div>
          {active && (
            <Button
              className="w-full mb-5"
              variant="outline"
              onClick={() => updateAlert(active.id, "Acknowledged")}
            >
              <CheckCircle2 />
              Acknowledge current warning
            </Button>
          )}
          <section className="panel">
            <SectionTitle
              title="Water-level response"
              subtitle="Chart updates with each scenario"
            />
            <WaterChart data={d.history} />
          </section>
          <Button asChild className="mt-4 w-full" variant="ghost">
            <Link to="/live-monitoring">
              Open live monitoring
              <ArrowRight />
            </Link>
          </Button>
        </div>
      </div>
    </>
  );
}
export function Analytics() {
  const { drains, selectedId, settings, alerts } = useMonitoring();
  const [period, setPeriod] = useState("Hourly");
  const d = drains.find((d) => d.id === selectedId);
  if (!d) return null;
  const data =
    period === "Hourly"
      ? d.history
      : makeHistory(d.reading.level, d.reading.rainfall)
          .slice(0, 7)
          .map((p, i) => ({
            ...p,
            time: period === "Daily" ? `${String(i + 1).padStart(2, "0")} Dec` : `Week ${i + 1}`,
          }));
  const mean = data.reduce((sum, p) => sum + p.level, 0) / data.length;
  const rainMean = data.reduce((sum, p) => sum + p.rain, 0) / data.length;
  const covariance = data.reduce((sum, p) => sum + (p.level - mean) * (p.rain - rainMean), 0);
  const variance = Math.sqrt(
    data.reduce((sum, p) => sum + (p.level - mean) ** 2, 0) *
      data.reduce((sum, p) => sum + (p.rain - rainMean) ** 2, 0),
  );
  const correlation = variance > 0 ? (covariance / variance).toFixed(2) : "N/A";
  return (
    <>
      <PageHeading
        title="Analytics & Reports"
        description="Understand drainage trends, rainfall response, and warning events."
      >
        <DrainSelect />
        <Button variant="outline" size="sm" onClick={() => downloadCsv(drains, settings)}>
          <Download />
          Download CSV
        </Button>
      </PageHeading>
      <div className="controls-row">
        <div className="small-tabs">
          {["Hourly", "Daily", "Weekly"].map((p) => (
            <Button
              key={p}
              variant={period === p ? "default" : "outline"}
              onClick={() => setPeriod(p)}
            >
              {p}
            </Button>
          ))}
        </div>
        <span className="demo-pill">Illustrative {period.toLowerCase()} report</span>
      </div>
      <div className="detail-metrics">
        {[
          { label: "Average water level", value: `${mean.toFixed(1)} cm` },
          {
            label: "Peak water level",
            value: `${Math.max(...data.map((p) => p.level)).toFixed(1)} cm`,
          },
          { label: "Warnings generated", value: alerts.length },
          { label: "Rainfall correlation (r)", value: correlation },
        ].map((m) => (
          <div className="metric-card" key={m.label}>
            <div className="metric-top">
              <span>{m.label}</span>
            </div>
            <div className="metric-value">{m.value}</div>
          </div>
        ))}
      </div>
      <div className="two-col">
        <section className="panel">
          <SectionTitle
            title={`${period} water-level trend`}
            subtitle={`${d.name} · Simulated ${period.toLowerCase()} report`}
          />
          <WaterChart data={data} />
          <div className="chart-legend">
            <span>
              <i className="legend-line" />
              Water level (cm)
            </span>
          </div>
        </section>
        <section className="panel">
          <SectionTitle
            title="Rainfall correlation"
            subtitle="Rainfall intensity vs. water-level response"
          />
          <WaterChart data={data} comparison />
          <div className="chart-legend">
            <span>
              <i className="legend-line" />
              Water level
            </span>
            <span>
              <i className="legend-line rain" />
              Rainfall
            </span>
          </div>
        </section>
      </div>
      <div className="two-col">
        <section className="panel">
          <SectionTitle title="Rate of rise" subtitle="Changes in water level · cm/min" />
          <WaterChart data={data} rate />
        </section>
        <section className="panel">
          <SectionTitle
            title="Blockage & flood event history"
            subtitle="Session warnings across the sample drainage network"
          />
          {alerts
            .filter((a) => a.condition === "POSSIBLE BLOCKAGE" || a.condition === "FLOOD WARNING")
            .slice(0, 4)
            .map((a) => (
              <AlertItem alert={a} key={a.id} />
            ))}
          {!alerts.some(
            (a) => a.condition === "POSSIBLE BLOCKAGE" || a.condition === "FLOOD WARNING",
          ) && <div className="empty-state">No blockage or flood events.</div>}
        </section>
      </div>
    </>
  );
}
export function DeviceHealth() {
  const { drains, selectedId, settings, alerts, smsSettings, smsBackendStatus } = useMonitoring();
  const d = drains.find((d) => d.id === selectedId);
  if (!d) return null;
  const r = classify(d.reading, settings);
  const warning = ["POSSIBLE BLOCKAGE", "FLOOD WARNING"].includes(r.condition);
  const active = alerts.some(
    (a) => a.drainId === d.id && a.condition === r.condition && a.status === "Active",
  );
  const hasSmsNumber = isValidPhoneNumber(smsSettings.mobileNumber);
  const hasRecipient = hasSmsNumber || Boolean(smsBackendStatus?.hasFixedNumber);
  const devices = [
    {
      name: "ESP32 Wi-Fi controller",
      model: "Wireless telemetry controller",
      icon: Cpu,
      healthy: d.reading.online,
      reading: d.reading.online ? "Connected" : "Disconnected",
    },
    {
      name: "HC-SR04 ultrasonic sensor",
      model: "Non-contact water-level sensor",
      icon: Radio,
      healthy: d.reading.online && d.reading.ultrasonicValid,
      reading:
        d.reading.online && d.reading.ultrasonicValid
          ? `${(150 - d.reading.level).toFixed(1)} cm distance`
          : "Reading unavailable",
    },
    {
      name: "Rain sensor module",
      model: "Rainfall detection and intensity",
      icon: CloudRain,
      healthy: d.reading.online,
      reading: d.reading.online ? `${d.reading.rainfall} mm/h` : "Reading unavailable",
    },
    {
      name: "Water-contact sensor",
      model: "High-water contact / float sensor",
      icon: Droplets,
      healthy: d.reading.online,
      reading: d.reading.online
        ? d.reading.level >= 50
          ? "Water detected"
          : "Dry contact"
        : "Reading unavailable",
    },
    {
      name: "Warning buzzer",
      model: "Simulated audible warning output",
      icon: Volume2,
      healthy: d.reading.online,
      reading: d.reading.online ? (warning && active ? "Buzzer active" : "Standby") : "Offline",
    },
    {
      name: "Warning LEDs",
      model: "Simulated visual warning output",
      icon: Lightbulb,
      healthy: d.reading.online,
      reading: d.reading.online ? (warning ? "Warning LED on" : "Normal LED on") : "Offline",
    },
    {
      name: "SIM800L GSM / SMS module",
      model: "Heavy rain, blockage & 4-hour SMS gateway",
      icon: MessageSquareText,
      healthy: d.reading.online && hasRecipient && smsSettings.enabled,
      reading: !d.reading.online
        ? "Offline"
        : hasSmsNumber
          ? smsSettings.mobileNumber
          : smsBackendStatus?.hasFixedNumber
            ? `Fixed (${smsBackendStatus.fixedNumberMasked})`
            : "Add mobile number",
    },
  ];
  return (
    <>
      <PageHeading
        title="Device Health"
        description="Inspect controller connectivity and the condition of every sensor."
      >
        <DrainSelect />
        <Button asChild variant="outline" size="sm">
          <Link to="/sms-alerts">
            <MessageSquareText size={15} />
            Configure SMS alerts
          </Link>
        </Button>
      </PageHeading>
      <div className="operational-banner">
        <Cpu />
        <div>
          <strong>Virtual devices only</strong>
          <p>
            These indicators represent simulated ESP32 hardware. No physical devices are connected.
          </p>
        </div>
        <span className="banner-right">
          {devices.filter((d) => d.healthy).length} / {devices.length} healthy
        </span>
      </div>
      <div className="three-col">
        {devices.map((device) => (
          <article className="device-card" key={device.name}>
            <div className="device-top">
              <span className="device-icon">
                <device.icon size={21} />
              </span>
              <span className={`status-badge ${device.healthy ? "normal" : "fault"}`}>
                <span />
                {device.healthy ? "Healthy" : "Offline / Fault"}
              </span>
            </div>
            <h3>{device.name}</h3>
            <p>{device.model}</p>
            <div className="device-reading">{device.reading}</div>
            <p>
              {d.name} · {d.id}
            </p>
            <div className="device-footer">
              <span>Simulated device</span>
              <span>{timeLabel(d.reading.timestamp)}</span>
            </div>
          </article>
        ))}
      </div>
      {r.condition === "SENSOR FAULT" && (
        <div className="mt-section condition-panel">
          <h3 className="flex gap-2 items-center">
            <TriangleAlert size={16} />
            Sensor fault detected
          </h3>
          <p>{r.reason}</p>
          <Button asChild variant="outline" size="sm" className="mt-3">
            <Link to="/simulator">
              Test a recovery scenario
              <ArrowRight />
            </Link>
          </Button>
        </div>
      )}
    </>
  );
}
export function DetectionEngine() {
  const { settings } = useMonitoring();
  return (
    <>
      <PageHeading
        title="Detection Engine"
        description="Transparent, configurable rules behind every drain classification."
      >
        <Button asChild variant="outline" size="sm">
          <Link to="/settings">
            <SlidersHorizontal />
            Configure demo rules
          </Link>
        </Button>
      </PageHeading>
      <div className="two-col">
        <section>
          <div className="formula">
            <strong>R = (L₂ − L₁) / (t₂ − t₁)</strong>
            <p>
              Water-level rate of rise, measured in cm per minute.
              <br />
              L₁ and L₂ are consecutive water levels; t₁ and t₂ are measurement times.
            </p>
          </div>
          <section className="panel">
            <SectionTitle
              title="Classification rules"
              subtitle="Evaluated in priority order: fault → flood → blockage → rain → normal"
            />
            {[
              {
                c: "SENSOR FAULT" as const,
                text: `Disconnected controller, invalid or impossible reading, non-increasing timestamps, or a reading unchanged for ${settings.staleMinutes} minutes.`,
              },
              {
                c: "FLOOD WARNING" as const,
                text: `Water level meets or exceeds the demo danger threshold of ${settings.dangerLevel} cm.`,
              },
              {
                c: "POSSIBLE BLOCKAGE" as const,
                text: `Rate of rise is at least ${settings.rapidRise} cm/min with rainfall at or below ${settings.littleRain} mm/h. Inspect the inlet.`,
              },
              {
                c: "RAIN ACTIVE" as const,
                text: "Rainfall is detected and the water level is rising, without a higher-priority condition.",
              },
              {
                c: "NORMAL" as const,
                text: "Water level is below the danger threshold without abnormal rise, or the water is receding.",
              },
            ].map((rule) => (
              <div className="rule-row" key={rule.c}>
                <StatusBadge condition={rule.c} />
                <p>{rule.text}</p>
              </div>
            ))}
          </section>
        </section>
        <div>
          <DrainSelect />
          <div className="mt-section">
            <SelectedCondition />
          </div>
          <div className="condition-panel">
            <h3>Demo thresholds, not validated safety limits</h3>
            <p>
              These settings illustrate the detection logic for a college project. Field deployment
              requires calibration, site-specific drainage data, sensor validation, and appropriate
              municipal safety review.
            </p>
            <Button asChild variant="outline" size="sm" className="mt-4">
              <Link to="/simulator">
                <FlaskConical />
                Test the detection engine
              </Link>
            </Button>
          </div>
        </div>
      </div>
    </>
  );
}
export function SettingsPage() {
  const { settings, updateSettings, reset, playing, setPlaying, smsSettings, updateSmsSettings } =
    useMonitoring();
  const [draft, setDraft] = useState<DetectionSettings>(settings);
  const [error, setError] = useState("");
  const [phoneInput, setPhoneInput] = useState(smsSettings.mobileNumber);
  const [phoneError, setPhoneError] = useState("");
  const fields = [
    {
      key: "dangerLevel" as const,
      label: "Dangerous water level (cm)",
      min: 1,
      max: 150,
      help: "Flood warning is generated at or above this water level.",
    },
    {
      key: "rapidRise" as const,
      label: "Rapid rate of rise (cm/min)",
      min: 0.1,
      max: 50,
      help: "Minimum rise rate for possible blockage detection.",
    },
    {
      key: "littleRain" as const,
      label: "Little rainfall threshold (mm/h)",
      min: 0,
      max: 50,
      help: "Rainfall at or below this value supports a blockage classification.",
    },
    {
      key: "staleMinutes" as const,
      label: "Unchanged reading window (minutes)",
      min: 1,
      max: 60,
      help: "Persistent identical readings indicate a possible sensor fault.",
    },
  ];
  function save(e: React.FormEvent) {
    e.preventDefault();
    if (
      fields.some(
        (f) => !Number.isFinite(draft[f.key]) || draft[f.key] < f.min || draft[f.key] > f.max,
      )
    ) {
      setError("Please enter valid values within the shown demo ranges.");
      return;
    }
    setError("");
    updateSettings(draft);
  }
  return (
    <>
      <PageHeading
        title="Settings"
        description="Configure your simulation environment and intelligent detection rules."
      >
        <span className="demo-pill">Demo settings</span>
      </PageHeading>
      <div className="two-col">
        <section className="panel">
          <SectionTitle
            title="Detection thresholds"
            subtitle="Simulation settings only · Not scientifically validated"
          />
          <form className="content-pad" onSubmit={save} noValidate>
            <div className="settings-form">
              {fields.map((f) => (
                <div className="setting-field" key={f.key}>
                  <label htmlFor={f.key}>{f.label}</label>
                  <input
                    id={f.key}
                    type="number"
                    step="0.1"
                    min={f.min}
                    max={f.max}
                    value={Number.isNaN(draft[f.key]) ? "" : draft[f.key]}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        [f.key]: e.target.value === "" ? NaN : Number(e.target.value),
                      })
                    }
                  />
                  <small>
                    {f.help} Demo range: {f.min}–{f.max}.
                  </small>
                </div>
              ))}
            </div>
            {error && (
              <p role="alert" className="form-message">
                {error}
              </p>
            )}
            <div className="flex gap-3">
              <Button type="submit">
                <CheckCircle2 />
                Save settings
              </Button>
              <Button
                variant="outline"
                type="button"
                onClick={() => {
                  setDraft(demoSettings);
                  setError("");
                }}
              >
                <RefreshCw />
                Restore demo values
              </Button>
            </div>
          </form>
        </section>
        <div>
          <section className="panel">
            <SectionTitle title="Simulation environment" subtitle="Current session settings" />
            <div className="content-pad">
              <div className="info-row">
                <span>Data source</span>
                <strong>Simulated sensor adapter</strong>
              </div>
              <div className="info-row">
                <span>Refresh interval</span>
                <strong>5 seconds</strong>
              </div>
              <div className="info-row">
                <span>Physical hardware</span>
                <strong>Not connected</strong>
              </div>
              <div className="info-row">
                <span>Live simulation</span>
                <Button variant="outline" size="sm" onClick={() => setPlaying(!playing)}>
                  {playing ? <Pause /> : <Play />}
                  {playing ? "Pause" : "Resume"}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground leading-6 mt-4">
                Settings and alerts stay in this demonstration session. Reloading starts a fresh
                prototype session.
              </p>
            </div>
          </section>
          <section className="panel mt-section">
            <SectionTitle
              title="Hardware SMS notifications"
              subtitle="Mobile number for heavy rain, blockage & 4-hour SMS updates"
            />
            <div className="content-pad">
              <div className="setting-field">
                <label htmlFor="settings-sms-phone">Recipient mobile number</label>
                <div className="sms-phone-row">
                  <input
                    id="settings-sms-phone"
                    type="tel"
                    inputMode="tel"
                    placeholder="e.g. +91 98765 43210"
                    value={phoneInput}
                    onChange={(e) => {
                      setPhoneInput(e.target.value);
                      if (phoneError) setPhoneError("");
                    }}
                  />
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      if (phoneInput.trim() && !isValidPhoneNumber(phoneInput)) {
                        setPhoneError("Enter a valid 10 to 15 digit mobile number.");
                        return;
                      }
                      setPhoneError("");
                      updateSmsSettings({ ...smsSettings, mobileNumber: phoneInput });
                    }}
                  >
                    Save
                  </Button>
                </div>
                {phoneError && (
                  <p role="alert" className="form-message mt-2">
                    {phoneError}
                  </p>
                )}
                <small>
                  Schedule: Every {smsSettings.periodicIntervalHours} hours · Heavy rain (
                  {smsSettings.heavyRainThreshold}+ mm/h) · Blockage alerts.
                </small>
              </div>
              <Button asChild variant="outline" size="sm">
                <Link to="/sms-alerts">
                  <MessageSquareText size={14} />
                  Open Hardware SMS Alerts
                  <ArrowRight size={13} />
                </Link>
              </Button>
            </div>
          </section>
          <section className="panel mt-section">
            <SectionTitle
              title="Reset prototype"
              subtitle="Return to the original sample network"
            />
            <div className="content-pad">
              <p className="text-xs text-muted-foreground leading-6 mb-4">
                Reset all 12 sample locations, alert history, and detection thresholds. This clears
                changes made during this demo.
              </p>
              <Button
                variant="outline"
                onClick={() => {
                  if (window.confirm("Reset sample readings, alerts, and demo settings?")) {
                    reset();
                    setDraft(demoSettings);
                    setError("");
                    setPhoneInput("");
                    setPhoneError("");
                  }
                }}
              >
                <RefreshCw />
                Reset demo session
              </Button>
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
export function pageHead(title: string, description: string) {
  return {
    meta: [
      { title: `${title} | FLOW DEFENDER` },
      { name: "description", content: description },
      { property: "og:title", content: `${title} | FLOW DEFENDER` },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  };
}
