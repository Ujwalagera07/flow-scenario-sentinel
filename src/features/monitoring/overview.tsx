import { Link } from "@tanstack/react-router";
import {
  Activity,
  ArrowDownRight,
  ArrowRight,
  CalendarDays,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronRight,
  CloudRain,
  Download,
  Droplets,
  FlaskConical,
  MapPin,
  Radio,
  ShieldCheck,
  TriangleAlert,
  Waves,
  WifiOff,
} from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { classify, type DrainAlert } from "./engine";
import { useMonitoring } from "./monitoring-context";
import {
  CityMap,
  conditionClass,
  DrainSelect,
  DrainTable,
  SectionTitle,
  timeLabel,
  WaterChart,
} from "./ui";
export function downloadCsv(
  drains: ReturnType<typeof useMonitoring>["drains"],
  settings: ReturnType<typeof useMonitoring>["settings"],
) {
  const rows = [
    "data_source,drain_id,location,sample_time_utc,water_level_cm,rainfall_mm_h,rate_cm_min,current_condition,current_reason,current_reading_timestamp_utc",
  ];
  const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;
  drains.forEach((d) => {
    const r = classify(d.reading, settings);
    d.history.forEach((p) =>
      rows.push(
        [
          "simulation",
          d.id,
          quote(d.name),
          p.time,
          p.level,
          p.rain,
          p.rate,
          quote(r.condition),
          quote(r.reason),
          new Date(d.reading.timestamp).toISOString(),
        ].join(","),
      ),
    );
  });
  const blob = new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "flow-defender-simulation-report.csv";
  link.click();
  URL.revokeObjectURL(url);
}
export function PageHeading({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      <div className="heading-actions">{children}</div>
    </div>
  );
}
export function AlertItem({ alert, actions = false }: { alert: DrainAlert; actions?: boolean }) {
  const { updateAlert } = useMonitoring();
  const Icon =
    alert.condition === "SENSOR FAULT"
      ? WifiOff
      : alert.condition === "RAIN ACTIVE"
        ? CloudRain
        : TriangleAlert;
  return (
    <div className="alert-item">
      <span className={`alert-icon ${conditionClass(alert.condition)}`}>
        <Icon size={16} />
      </span>
      <div className="alert-item-content">
        <div className="alert-item-top">
          <h3>
            {alert.condition === "POSSIBLE BLOCKAGE"
              ? "Possible drain blockage"
              : alert.condition === "FLOOD WARNING"
                ? "Flood warning detected"
                : alert.condition === "RAIN ACTIVE"
                  ? "Rainfall detected"
                  : "Sensor connection lost"}
          </h3>
          <time>{timeLabel(alert.timestamp)}</time>
        </div>
        <p>{alert.reason}</p>
        <p className="alert-location">
          <MapPin size={11} />
          {alert.location}
          <span>· {alert.drainId}</span>
        </p>
        {actions && (
          <div className="alert-actions">
            {alert.status === "Active" && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => updateAlert(alert.id, "Acknowledged")}
              >
                <Check size={13} />
                Acknowledge
              </Button>
            )}
            {alert.status !== "Resolved" && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => updateAlert(alert.id, "Resolved")}
              >
                <CheckCheck size={13} />
                Resolve
              </Button>
            )}
            <span>{alert.status}</span>
          </div>
        )}
      </div>
    </div>
  );
}
export function Overview() {
  const { drains, alerts, settings, playing, setPlaying } = useMonitoring();
  const [period, setPeriod] = useState("6h");
  const [tableFilter, setTableFilter] = useState("all");
  const counts = { normal: 0, blockage: 0, flood: 0, fault: 0 };
  drains.forEach((d) => {
    const c = classify(d.reading, settings).condition;
    if (c === "NORMAL" || c === "RAIN ACTIVE") counts.normal++;
    else if (c === "POSSIBLE BLOCKAGE") counts.blockage++;
    else if (c === "FLOOD WARNING") counts.flood++;
    else counts.fault++;
  });
  const valid = drains.filter((d) => d.reading.online && d.reading.ultrasonicValid);
  const average = valid.reduce((sum, d) => sum + d.reading.level, 0) / (valid.length || 1);
  const avgHistory = Array.from({ length: 13 }, (_, i) => ({
    time:
      period === "6h"
        ? (drains[0]?.history[i]?.time ?? "")
        : `${String(i * 2).padStart(2, "0")}:00`,
    level: +(
      valid.reduce((sum, d) => sum + (d.history[i]?.level ?? 0), 0) / (valid.length || 1)
    ).toFixed(1),
    rain: +(
      valid.reduce((sum, d) => sum + (d.history[i]?.rain ?? 0), 0) / (valid.length || 1)
    ).toFixed(1),
    rate: 0,
  }));
  const active = alerts.filter((a) => a.status === "Active");
  const critical = active.filter(
    (a) => a.condition === "FLOOD WARNING" || a.condition === "POSSIBLE BLOCKAGE",
  );
  const metrics = [
    {
      label: "Monitored locations",
      value: drains.length,
      foot: "Across 3 sample districts",
      icon: MapPin,
      className: "",
    },
    {
      label: "Normal drains",
      value: counts.normal,
      foot: "Operating as expected",
      icon: ShieldCheck,
      className: "normal",
    },
    {
      label: "Possible blockages",
      value: counts.blockage,
      foot: "Inspection recommended",
      icon: TriangleAlert,
      className: "blockage",
    },
    {
      label: "Flood warnings",
      value: counts.flood,
      foot: "Immediate attention",
      icon: Waves,
      className: "flood",
    },
    {
      label: "Sensor faults",
      value: counts.fault,
      foot: "Device check required",
      icon: WifiOff,
      className: "fault",
    },
  ];
  const summary = [
    { name: "Normal", count: counts.normal, className: "normal" },
    { name: "Possible blockage", count: counts.blockage, className: "blockage" },
    { name: "Flood warning", count: counts.flood, className: "flood" },
    { name: "Sensor fault", count: counts.fault, className: "fault" },
  ];
  let offset = 0;
  const filtered = drains.filter(
    (d) => tableFilter === "all" || classify(d.reading, settings).condition === tableFilter,
  );
  return (
    <>
      <PageHeading
        title="Overview"
        description="A clear view of your drainage network. Stay ahead of the next rise."
      >
        <span className="date-label">
          <CalendarDays size={14} />
          Dec 01, 2026
        </span>
        <Button variant="outline" size="sm" onClick={() => downloadCsv(drains, settings)}>
          <Download />
          Export report
        </Button>
        <Button asChild size="sm">
          <Link to="/simulator">
            <FlaskConical />
            Run simulation
          </Link>
        </Button>
      </PageHeading>
      <div className="operational-banner">
        <ShieldCheck />
        <div>
          <strong>Monitoring active. {critical.length} locations need your attention.</strong>
          <p>All readings are simulated. Your drainage network updates every 5 seconds.</p>
        </div>
        <div className="banner-right">
          <span className="live-dot" />
          {playing ? "Live simulation" : "Simulation paused"}
          <Button
            variant="ghost"
            size="icon"
            title={playing ? "Pause simulation" : "Resume simulation"}
            onClick={() => setPlaying(!playing)}
          >
            <Radio size={14} />
          </Button>
        </div>
      </div>
      <div className="stats-grid">
        {metrics.map((m) => (
          <div className="metric-card" key={m.label}>
            <div className="metric-top">
              <span>{m.label}</span>
              <span className={`metric-icon ${m.className}`}>
                <m.icon size={15} />
              </span>
            </div>
            <div className="metric-value">{m.value.toString().padStart(2, "0")}</div>
            <div className={`metric-foot ${m.className}`}>
              {m.className === "normal" ? (
                <CheckCircle2 size={10} />
              ) : m.className === "blockage" || m.className === "flood" ? (
                <Activity size={10} />
              ) : null}
              {m.foot}
            </div>
          </div>
        ))}
      </div>
      <div className="dashboard-grid">
        <section className="panel">
          <SectionTitle
            title="Water level trends"
            subtitle="Average water level across monitored locations"
            action={
              <div className="small-tabs">
                {["6h", "24h"].map((p) => (
                  <Button
                    key={p}
                    size="sm"
                    variant={p === period ? "secondary" : "ghost"}
                    onClick={() => setPeriod(p)}
                  >
                    {p === "6h" ? "Last 6 hours" : "24 hours"}
                  </Button>
                ))}
              </div>
            }
          />
          <div className="chart-summary">
            <strong>
              {average.toFixed(1)}
              <small>cm</small>
            </strong>
            <span>
              <ArrowDownRight size={13} />
              Network average
            </span>
          </div>
          <WaterChart data={avgHistory} />
          <div className="chart-legend">
            <span>
              <i className="legend-line" />
              Average water level
            </span>
            <span>
              <span className="status-dot blockage" />
              Demo danger threshold: {settings.dangerLevel} cm
            </span>
          </div>
        </section>
        <section className="panel">
          <SectionTitle
            title="Network status"
            subtitle="Current condition of your drainage network"
          />
          <div className="donut-section">
            <svg viewBox="0 0 160 160" className="donut" aria-label="Drain condition distribution">
              <circle cx="80" cy="80" r="62" className="donut-background" />
              {summary.map((s) => {
                const length = (s.count / drains.length) * 389.56;
                const current = offset;
                offset += length;
                return (
                  <circle
                    key={s.name}
                    cx="80"
                    cy="80"
                    r="62"
                    className={`donut-segment ${s.className}`}
                    strokeDasharray={`${Math.max(0, length - 4)} ${389.56 - Math.max(0, length - 4)}`}
                    strokeDashoffset={-current}
                  />
                );
              })}
            </svg>
            <div className="donut-center">
              <strong>{drains.length}</strong>
              <span>Total locations</span>
            </div>
          </div>
          <div className="status-legend">
            {summary.map((s) => (
              <div key={s.name}>
                <span className={`status-dot ${s.className}`} />
                {s.name}
                <strong>{s.count.toString().padStart(2, "0")}</strong>
              </div>
            ))}
          </div>
        </section>
      </div>
      <div className="dashboard-grid">
        <section className="panel">
          <SectionTitle
            title="Drainage network"
            subtitle="Sample locations across the city"
            action={
              <Button asChild variant="ghost" size="sm">
                <Link to="/drain-locations">
                  View locations
                  <ArrowRight size={13} />
                </Link>
              </Button>
            }
          />
          <CityMap compact />
          <div className="map-legend">
            {summary.map((s) => (
              <span key={s.name}>
                <span className={`status-dot ${s.className}`} />
                {s.name}
              </span>
            ))}
          </div>
        </section>
        <section className="panel">
          <SectionTitle
            title="Recent alerts"
            subtitle="Prioritized events requiring attention"
            action={<span className="status-badge flood">{active.length} active</span>}
          />
          {active.slice(0, 3).map((a) => (
            <AlertItem alert={a} key={a.id} />
          ))}
          {active.length === 0 && (
            <div className="empty-state">
              <ShieldCheck />
              <h3>All caught up</h3>
              <p>No active alerts.</p>
            </div>
          )}
          <Link className="panel-bottom-link" to="/alerts">
            Go to Alert Center
            <ChevronRight size={13} />
          </Link>
        </section>
      </div>
      <section className="panel">
        <SectionTitle
          title="Location status"
          subtitle="Latest sensor readings and drain conditions"
          action={
            <select
              className="filter-select"
              aria-label="Filter location status"
              value={tableFilter}
              onChange={(e) => setTableFilter(e.target.value)}
            >
              <option value="all">All statuses</option>
              {["NORMAL", "RAIN ACTIVE", "POSSIBLE BLOCKAGE", "FLOOD WARNING", "SENSOR FAULT"].map(
                (c) => (
                  <option key={c}>{c}</option>
                ),
              )}
            </select>
          }
        />
        <DrainTable drains={filtered.slice(0, 5)} />
        {filtered.length === 0 && <div className="empty-state">No locations with this status.</div>}
        <div className="table-footer">
          <span>
            Showing {Math.min(5, filtered.length)} of {filtered.length} sample locations
          </span>
          <Button asChild variant="ghost" size="sm">
            <Link to="/live-monitoring">
              Live monitoring
              <ArrowRight size={12} />
            </Link>
          </Button>
        </div>
      </section>
      <div className="two-col mt-section">
        <section className="panel">
          <SectionTitle
            title="Rainfall & water level"
            subtitle="Simulated network rainfall and drainage response"
            action={
              <span className="demo-pill">
                <CloudRain size={12} />
                {valid.some((d) => d.reading.rainfall > 0) ? "Rain detected" : "No rain"}
              </span>
            }
          />
          <WaterChart data={avgHistory} comparison />
          <div className="chart-legend">
            <span>
              <i className="legend-line" />
              Water level (cm)
            </span>
            <span>
              <i className="legend-line rain" />
              Rainfall (mm/h)
            </span>
          </div>
        </section>
        <section className="panel">
          <SectionTitle title="Recent activity" subtitle="Updates from your monitoring workspace" />
          <div className="activity-list">
            {alerts.slice(0, 4).map((a) => (
              <div className="activity" key={a.id}>
                <span className={`status-dot ${conditionClass(a.condition)}`} />
                <div>
                  <strong>
                    {a.status === "Resolved"
                      ? "Alert resolved"
                      : a.status === "Acknowledged"
                        ? "Warning acknowledged"
                        : a.condition === "SENSOR FAULT"
                          ? "Device disconnected"
                          : "Warning generated"}
                  </strong>
                  <p>
                    {a.location} · {a.drainId}
                  </p>
                </div>
                <time>{timeLabel(a.timestamp)}</time>
              </div>
            ))}
            <div className="activity">
              <span className="status-dot" />
              <div>
                <strong>Monitoring session started</strong>
                <p>12 sample drain locations loaded</p>
              </div>
              <time>15:30 UTC</time>
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
