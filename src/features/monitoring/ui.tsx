import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  Bar,
  ComposedChart,
  Line,
  ReferenceLine,
} from "recharts";
import { ArrowUpRight, ChevronDown, Droplets, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Link } from "@tanstack/react-router";
import { classify, type Condition, type Drain, type TrendPoint } from "./engine";
import { useMonitoring } from "./monitoring-context";
export const conditionClass = (condition: Condition) =>
  condition === "NORMAL"
    ? "normal"
    : condition === "RAIN ACTIVE"
      ? "rain"
      : condition === "POSSIBLE BLOCKAGE"
        ? "blockage"
        : condition === "FLOOD WARNING"
          ? "flood"
          : "fault";
export function StatusBadge({ condition }: { condition: Condition }) {
  return (
    <span className={`status-badge ${conditionClass(condition)}`}>
      <span />
      {condition === "POSSIBLE BLOCKAGE"
        ? "Possible blockage"
        : condition === "FLOOD WARNING"
          ? "Flood warning"
          : condition === "SENSOR FAULT"
            ? "Sensor fault"
            : condition === "RAIN ACTIVE"
              ? "Rain active"
              : "Normal"}
    </span>
  );
}
export function DrainSelect() {
  const { drains, selectedId, setSelectedId } = useMonitoring();
  return (
    <div className="select-wrap">
      <MapPin size={15} />
      <select
        aria-label="Select drain location"
        value={selectedId}
        onChange={(e) => setSelectedId(e.target.value)}
      >
        {drains.map((d) => (
          <option key={d.id} value={d.id}>
            {d.name} · {d.id}
          </option>
        ))}
      </select>
      <ChevronDown size={14} />
    </div>
  );
}
export function SectionTitle({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="section-title">
      <div>
        <h2>{title}</h2>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}
export function WaterChart({
  data,
  comparison = false,
  rate = false,
  danger,
}: {
  data: TrendPoint[];
  comparison?: boolean;
  rate?: boolean;
  danger?: number;
}) {
  return (
    <div className="chart-container">
      <ResponsiveContainer width="100%" height="100%">
        {comparison ? (
          <ComposedChart data={data} margin={{ top: 15, right: 8, bottom: 0, left: -22 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" />
            <XAxis
              dataKey="time"
              axisLine={false}
              tickLine={false}
              minTickGap={30}
              tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
            />
            <YAxis
              axisLine={false}
              tickLine={false}
              tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
            />
            <Tooltip
              contentStyle={{
                background: "var(--card)",
                border: "1px solid var(--border)",
                borderRadius: 6,
              }}
            />
            <Bar
              isAnimationActive={false}
              dataKey="rain"
              name="Rainfall (mm/h)"
              fill="var(--chart-rain)"
              radius={[3, 3, 0, 0]}
              barSize={15}
            />
            <Line
              isAnimationActive={false}
              dataKey="level"
              name="Water level (cm)"
              stroke="var(--primary)"
              strokeWidth={2.5}
              dot={false}
            />
          </ComposedChart>
        ) : (
          <AreaChart data={data} margin={{ top: 15, right: 8, bottom: 0, left: -22 }}>
            <defs>
              <linearGradient id={rate ? "rate-fill" : "water-fill"} x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="0%"
                  stopColor={rate ? "var(--warning)" : "var(--primary)"}
                  stopOpacity={0.2}
                />
                <stop offset="100%" stopColor="var(--primary)" stopOpacity={0.01} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" />
            <XAxis
              dataKey="time"
              axisLine={false}
              tickLine={false}
              minTickGap={30}
              tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
            />
            <YAxis
              domain={danger ? [0, Math.max(danger + 10, 100)] : ["auto", "auto"]}
              axisLine={false}
              tickLine={false}
              tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
            />
            <Tooltip
              contentStyle={{
                background: "var(--card)",
                border: "1px solid var(--border)",
                borderRadius: 6,
              }}
            />
            <Area
              isAnimationActive={false}
              type="monotone"
              dataKey={rate ? "rate" : "level"}
              name={rate ? "Rate (cm/min)" : "Water level (cm)"}
              stroke={rate ? "var(--warning)" : "var(--primary)"}
              strokeWidth={2.5}
              fill={`url(#${rate ? "rate-fill" : "water-fill"})`}
            />
            {danger && (
              <ReferenceLine
                y={danger}
                stroke="var(--danger)"
                strokeDasharray="5 4"
                label={{
                  value: "Demo danger level",
                  fill: "var(--danger)",
                  fontSize: 10,
                  position: "insideTopRight",
                }}
              />
            )}
          </AreaChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}
export function CityMap({ compact = false }: { compact?: boolean }) {
  const { drains, settings, setSelectedId, selectedId } = useMonitoring();
  return (
    <div className={`city-map ${compact ? "compact" : ""}`}>
      <svg
        viewBox="0 0 800 340"
        preserveAspectRatio="none"
        role="img"
        aria-label="Illustrative sample drainage district map"
      >
        <defs>
          <pattern id="city-blocks" width="93" height="66" patternUnits="userSpaceOnUse">
            <rect x="9" y="8" width="74" height="49" rx="3" fill="var(--map-block)" />
            <path d="M27 8v49M9 29h74M57 8v49" stroke="var(--map-detail)" strokeWidth="2" />
          </pattern>
        </defs>
        <rect width="800" height="340" fill="var(--map-ground)" />
        <rect width="800" height="340" fill="url(#city-blocks)" />
        <path
          d="M620 -30 Q550 95 642 170 T610 390"
          fill="none"
          stroke="var(--map-water)"
          strokeWidth="58"
        />
        <path
          d="M-10 255 L820 72M230 -10L350 360M-10 60L820 230"
          fill="none"
          stroke="var(--map-street-edge)"
          strokeWidth="18"
        />
        <path
          d="M-10 255 L820 72M230 -10L350 360M-10 60L820 230"
          fill="none"
          stroke="var(--card)"
          strokeWidth="12"
        />
        <path d="M55 125h110v65H55zM450 224h65v67h-65zM717 242h66v74h-66z" fill="var(--map-park)" />
        <text x="97" y="111" className="map-label">
          CENTRAL DISTRICT
        </text>
        <text x="445" y="310" className="map-label">
          NORTH DISTRICT
        </text>
        <text x="670" y="141" className="map-label">
          RIVERSIDE
        </text>
      </svg>
      {drains.map((d) => (
        <Button
          key={d.id}
          size="icon"
          variant="ghost"
          title={`${d.id} · ${d.name}`}
          aria-label={`Select ${d.name}`}
          className={`map-pin ${conditionClass(classify(d.reading, settings).condition)} ${selectedId === d.id ? "selected" : ""} pin-x-${d.x} pin-y-${d.y}`}
          onClick={() => setSelectedId(d.id)}
        >
          <Droplets size={13} />
        </Button>
      ))}
      <span className="map-sample">Illustrative map · Sample locations</span>
      <div className="map-selected">
        <MapPin size={15} />
        {drains.find((d) => d.id === selectedId)?.name}
        <ArrowUpRight size={14} />
      </div>
    </div>
  );
}
export function timeLabel(timestamp: number) {
  return (
    new Date(timestamp).toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "UTC",
    }) + " UTC"
  );
}
export function DrainTable({ drains }: { drains: Drain[] }) {
  const { settings, setSelectedId } = useMonitoring();
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Drain location</th>
            <th>Status</th>
            <th>Water level</th>
            <th>Rate of rise</th>
            <th>Last update</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {drains.map((d) => {
            const result = classify(d.reading, settings);
            return (
              <tr key={d.id}>
                <td>
                  <strong>{d.name}</strong>
                  <span className="table-sub">
                    {d.id} · {d.area}
                  </span>
                </td>
                <td>
                  <StatusBadge condition={result.condition} />
                </td>
                <td>
                  {d.reading.online && d.reading.ultrasonicValid ? d.reading.level.toFixed(1) : "—"}{" "}
                  <span className="unit">cm</span>
                </td>
                <td className={result.rate >= settings.rapidRise ? "text-warning" : ""}>
                  {result.rate > 0 ? "+" : ""}
                  {result.rate.toFixed(1)} <span className="unit">cm/min</span>
                </td>
                <td className="text-muted-foreground">{timeLabel(d.reading.timestamp)}</td>
                <td>
                  <Button asChild size="icon" variant="ghost" title="Open drain details">
                    <Link to="/live-monitoring" onClick={() => setSelectedId(d.id)}>
                      <ArrowUpRight size={16} />
                    </Link>
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
