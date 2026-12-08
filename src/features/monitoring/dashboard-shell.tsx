import { Link, useRouterState } from "@tanstack/react-router";
import {
  Activity,
  Bell,
  ChartNoAxesCombined,
  ChevronDown,
  CircleHelp,
  Cpu,
  FlaskConical,
  Gauge,
  LayoutDashboard,
  MapPin,
  Menu,
  MessageSquareText,
  Radio,
  Search,
  Settings,
  ShieldCheck,
  Waves,
  X,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useMonitoring } from "./monitoring-context";
export const navigation = [
  { to: "/", label: "Overview", icon: LayoutDashboard },
  { to: "/live-monitoring", label: "Live Monitoring", icon: Activity },
  { to: "/drain-locations", label: "Drain Locations", icon: MapPin },
  { to: "/alerts", label: "Alert Center", icon: Bell },
  { to: "/sms-alerts", label: "SMS Alerts", icon: MessageSquareText },
  { to: "/analytics", label: "Analytics & Reports", icon: ChartNoAxesCombined },
  { to: "/device-health", label: "Device Health", icon: Cpu },
  { to: "/esp32-simulator", label: "ESP32 Simulation", icon: Cpu },
  { to: "/simulator", label: "Prototype Simulator", icon: FlaskConical },
  { to: "/detection-engine", label: "Detection Engine", icon: Gauge },
  { to: "/settings", label: "Settings", icon: Settings },
] as const;
export function DashboardShell({ children }: { children: ReactNode }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const { alerts, drains, setSelectedId, playing, hardwareStatus, mode } = useMonitoring();
  const [help, setHelp] = useState(false);
  const count = alerts.filter((a) => a.status === "Active").length;
  return (
    <div className="app-shell">
      {open && <div className="sidebar-backdrop" onClick={() => setOpen(false)} />}
      <aside className={`sidebar ${open ? "is-open" : ""}`}>
        <Link to="/" className="brand">
          <div className="brand-mark">
            <Waves size={24} />
          </div>
          <div>
            FLOW <span>DEFENDER</span>
            <small>SMART DRAINAGE SYSTEM</small>
          </div>
        </Link>
        <div className="workspace">
          <span className="workspace-icon">
            <ShieldCheck size={19} />
          </span>
          <div>
            <strong>City Operations</strong>
            <small>Monitoring workspace</small>
          </div>
          <ChevronDown size={14} />
        </div>
        <p className="nav-label">WORKSPACE</p>
        <nav>
          {navigation.slice(0, 7).map((n) => (
            <Link
              key={n.to}
              to={n.to}
              onClick={() => setOpen(false)}
              className={`nav-link ${pathname === n.to ? "active" : ""}`}
            >
              <n.icon size={18} />
              <span>{n.label}</span>
              {n.to === "/alerts" && count > 0 && <span className="nav-count">{count}</span>}
            </Link>
          ))}
        </nav>
        <p className="nav-label tools-label">SYSTEM</p>
        <nav>
          {navigation.slice(7).map((n) => (
            <Link
              key={n.to}
              to={n.to}
              onClick={() => setOpen(false)}
              className={`nav-link ${pathname === n.to ? "active" : ""}`}
            >
              <n.icon size={18} />
              <span>{n.label}</span>
              {n.to === "/simulator" && <small className="nav-demo">DEMO</small>}
            </Link>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="simulation-note">
            <div>
              <Radio size={16} />
              <strong>
                {hardwareStatus.connected
                  ? "ESP32 Online"
                  : mode === "HARDWARE"
                    ? "ESP32 Offline"
                    : "Simulation environment"}
              </strong>
              <span className={hardwareStatus.connected ? "live-dot" : "paused-dot"} />
            </div>
            <p>
              {hardwareStatus.connected ? (
                <>
                  {hardwareStatus.deviceId} connected
                  <br />
                  Live hardware telemetry
                </>
              ) : (
                <>
                  ESP32 hardware offline
                  <br />
                  {mode === "HARDWARE" ? "Waiting for ESP32 readings" : "Sample sensor data"}
                </>
              )}
            </p>
          </div>
          <Button variant="ghost" className="help-button" onClick={() => setHelp(!help)}>
            <CircleHelp size={17} />
            Project information
          </Button>
          <div className="operator">
            <span className="avatar">CO</span>
            <div>
              <strong>City Operator</strong>
              <small>Demo administrator</small>
            </div>
            <ShieldCheck size={16} />
          </div>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div className="breadcrumb">
            <Button
              size="icon"
              variant="ghost"
              className="mobile-menu"
              aria-label="Open navigation"
              onClick={() => setOpen(!open)}
            >
              <Menu />
            </Button>
            <span>Workspace</span>
            <span className="breadcrumb-slash">/</span>
            <strong>{navigation.find((n) => n.to === pathname)?.label ?? "Overview"}</strong>
          </div>
          <div className="topbar-right">
            <div className="search-control">
              <Search size={15} />
              <input
                placeholder="Search drain locations..."
                aria-label="Search drain locations"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query && (
                <div className="search-results">
                  {drains
                    .filter((d) =>
                      (d.name + " " + d.id).toLowerCase().includes(query.toLowerCase()),
                    )
                    .map((d) => (
                      <Link
                        to="/live-monitoring"
                        key={d.id}
                        onClick={() => {
                          setSelectedId(d.id);
                          setQuery("");
                        }}
                      >
                        <MapPin size={14} />
                        {d.name}
                        <small>{d.id}</small>
                      </Link>
                    ))}
                  {!drains.some((d) =>
                    (d.name + " " + d.id).toLowerCase().includes(query.toLowerCase()),
                  ) && <p>No matching locations</p>}
                </div>
              )}
            </div>
            <span className="system-live">
              <span className={playing ? "live-dot" : "paused-dot"} />
              {playing ? "System live" : "Paused"}
            </span>
            <Button
              asChild
              variant="ghost"
              size="icon"
              title="Alert Center"
              className="notification-button"
            >
              <Link to="/alerts">
                <Bell size={19} />
                {count > 0 && <i />}
              </Link>
            </Button>
            <span className="avatar top-avatar">CO</span>
          </div>
        </header>
        <main className="page-content">{children}</main>
        <footer className="page-footer">
          <span>
            FLOW DEFENDER <span>·</span> Intelligent Drain Monitoring & Early Flood Warning
          </span>
          <span>
            <span className="live-dot" /> Simulated data · College project prototype
          </span>
        </footer>
      </div>
      {help && (
        <div className="modal-backdrop">
          <div className="info-modal">
            <Button
              variant="ghost"
              size="icon"
              className="modal-close"
              aria-label="Close project information"
              onClick={() => setHelp(false)}
            >
              <X />
            </Button>
            <div className="brand-mark">
              <Waves />
            </div>
            <h2>FLOW DEFENDER</h2>
            <p>Intelligent Drain Monitoring & Early Flood Warning.</p>
            <p>
              A college project prototype combining water level, rainfall, and rate-of-rise
              analysis. All locations and devices are illustrative. Demo thresholds are not
              scientifically validated.
            </p>
            <Button asChild>
              <Link to="/simulator" onClick={() => setHelp(false)}>
                <FlaskConical size={16} />
                Open prototype simulator
              </Link>
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
