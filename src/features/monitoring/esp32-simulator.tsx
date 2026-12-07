import { Link } from "@tanstack/react-router";
import {
  Activity,
  CheckCircle2,
  CloudRain,
  Cpu,
  Droplets,
  Lightbulb,
  MessageSquareText,
  Radio,
  Send,
  Terminal,
  Volume2,
  Waves,
} from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import {
  esp32InoPresets,
  evaluateEsp32Ino,
  INO_CONSTANTS,
  isValidPhoneNumber,
  type Esp32InoInput,
} from "./engine";
import { useMonitoring } from "./monitoring-context";
import { PageHeading } from "./overview";
import { SectionTitle, StatusBadge } from "./ui";

const initialInoInput: Esp32InoInput = {
  location: "Location 2",
  sensorHeightCm: INO_CONSTANTS.SENSOR_HEIGHT_CM,
  distCm: 8.8,
  rateCmMin: 0,
  rainPct: 0,
  floatWet: false,
  highSeconds: 0,
  frozenSeconds: 0,
  badReadings: 0,
  prevFloodLatched: false,
};

export function Esp32SimulatorPage() {
  const { pushEsp32Payload, smsSettings, smsBackendStatus, smsLogs } = useMonitoring();

  const [input, setInput] = useState<Esp32InoInput>(initialInoInput);
  const [selectedPreset, setSelectedPreset] = useState<string>("ino-normal");
  const [autoPush, setAutoPush] = useState<boolean>(true);
  const [serialLog, setSerialLog] = useState<string[]>([
    "dist=8.8 depth=1.2 R=0.00 rain=0% float=0 -> NORMAL",
  ]);

  const evalResult = evaluateEsp32Ino(input);
  const hasRecipient =
    isValidPhoneNumber(smsSettings.mobileNumber) || Boolean(smsBackendStatus?.hasFixedNumber);

  function updateInput(nextPartial: Partial<Esp32InoInput>, presetId = "") {
    setSelectedPreset(presetId);
    const nextInput: Esp32InoInput = {
      ...input,
      ...nextPartial,
      prevFloodLatched: evalResult.floodLatched,
    };
    const nextEval = evaluateEsp32Ino(nextInput);
    nextInput.prevFloodLatched = nextEval.floodLatched;
    setInput(nextInput);
    setSerialLog((prev) => [nextEval.serialLine, ...prev].slice(0, 10));

    if (autoPush) {
      void pushEsp32Payload(nextEval.apiPayload);
    }
  }

  function applyPreset(presetId: string) {
    const preset = esp32InoPresets.find((p) => p.id === presetId);
    if (!preset) return;
    updateInput(
      {
        ...preset.input,
        prevFloodLatched: false,
      },
      preset.id,
    );
  }

  const pipeFillPct = Math.max(
    0,
    Math.min(100, (evalResult.depthCm / Math.max(1, input.sensorHeightCm)) * 100),
  );
  const alertLinePct = Math.min(
    100,
    (INO_CONSTANTS.ALERT_CM / Math.max(1, input.sensorHeightCm)) * 100,
  );
  const floodLinePct = Math.min(
    100,
    (evalResult.floodLevelCm / Math.max(1, input.sensorHeightCm)) * 100,
  );

  const webBannerColor =
    evalResult.state === "NORMAL"
      ? "#2e7d32"
      : evalResult.state === "FLOOD WARNING"
        ? "#c62828"
        : "#ef6c00";

  const gpioRows = [
    {
      pin: `GPIO ${INO_CONSTANTS.PINS.LED_G}`,
      name: "Green LED (PIN_LED_G)",
      rule: "state == NORMAL",
      status: evalResult.pins.ledGreenOn ? "ON" : "OFF",
      active: evalResult.pins.ledGreenOn,
    },
    {
      pin: `GPIO ${INO_CONSTANTS.PINS.LED_Y}`,
      name: "Yellow LED (PIN_LED_Y)",
      rule: "RAIN ACTIVE || POSSIBLE BLOCKAGE",
      status: evalResult.pins.ledYellowMode === "BLINK_500MS" ? "BLINK (500 ms)" : "OFF",
      active: evalResult.pins.ledYellowMode !== "OFF",
    },
    {
      pin: `GPIO ${INO_CONSTANTS.PINS.LED_R}`,
      name: "Red LED (PIN_LED_R)",
      rule: "FLOOD (fast) || SENSOR FAULT (blink)",
      status:
        evalResult.pins.ledRedMode === "FAST_BLINK_150MS"
          ? "FAST BLINK (150 ms)"
          : evalResult.pins.ledRedMode === "BLINK_500MS"
            ? "BLINK (500 ms)"
            : "OFF",
      active: evalResult.pins.ledRedMode !== "OFF",
    },
    {
      pin: `GPIO ${INO_CONSTANTS.PINS.BUZZER}`,
      name: "Piezo Buzzer (PIN_BUZZER)",
      rule: "BLOCKAGE (1s) || FLOOD (150ms)",
      status:
        evalResult.pins.buzzerMode === "FAST_BEEP_150MS"
          ? "FAST BEEP (150 ms)"
          : evalResult.pins.buzzerMode === "SLOW_BEEP_1000MS"
            ? "SLOW BEEP (1 s)"
            : "OFF",
      active: evalResult.pins.buzzerMode !== "OFF",
    },
    {
      pin: `GPIO ${INO_CONSTANTS.PINS.FLOAT}`,
      name: "Float Switch (PIN_FLOAT)",
      rule: "INPUT_PULLUP (LOW = WET)",
      status: input.floatWet ? "WET (LOW)" : "dry (HIGH)",
      active: input.floatWet,
    },
    {
      pin: `GPIO ${INO_CONSTANTS.PINS.RAIN}`,
      name: "Rain Module (PIN_RAIN)",
      rule: "Light >= 10% · Heavy >= 40%",
      status: `${input.rainPct}% (${evalResult.heavyRain ? "HEAVY" : evalResult.raining ? "RAIN" : "DRY"})`,
      active: evalResult.raining,
    },
    {
      pin: `GPIO ${INO_CONSTANTS.PINS.TRIG} / ${INO_CONSTANTS.PINS.ECHO}`,
      name: "HC-SR04 Ultrasonic",
      rule: "dist > 2.0 && < 400.0 cm",
      status: `${input.distCm.toFixed(1)} cm -> depth ${evalResult.depthCm.toFixed(1)} cm`,
      active: evalResult.sensorOk,
    },
  ];

  return (
    <>
      <PageHeading
        title="ESP32 .ino Simulation &amp; Observer"
        description="Simulate your 30-pin ESP32 DevKit sketch, observe exactly which LEDs and buzzer are ON or OFF, and trigger backend SMS alerts."
      >
        <Button asChild variant="outline" size="sm">
          <Link to="/sms-alerts">
            <MessageSquareText size={15} />
            SMS Alerts ({smsLogs.length})
          </Link>
        </Button>
        <Button size="sm" onClick={() => void pushEsp32Payload(evalResult.apiPayload)}>
          <Send size={15} />
          Push to /api/hardware
        </Button>
      </PageHeading>

      <div className="operational-banner">
        <Cpu />
        <div>
          <strong>
            ESP32 Sketch State: {evalResult.state} · {input.location}
          </strong>
          <p>
            {evalResult.message} ·{" "}
            {hasRecipient
              ? `SMS target ready (${smsSettings.mobileNumber || smsBackendStatus?.fixedNumberMasked})`
              : "Add a mobile number in SMS Alerts to receive automated messages"}
          </p>
        </div>
        <div className="banner-right">
          <span>Auto-sync SMS &amp; Backend</span>
          <Switch
            aria-label="Auto sync ESP32 simulation to backend and SMS"
            checked={autoPush}
            onCheckedChange={setAutoPush}
          />
        </div>
      </div>

      {/* Live ESP32 Light & Buzzer Board + 10cm Pipe Visualization */}
      <div className="esp32-board-grid">
        <section className="panel">
          <SectionTitle
            title="Live ESP32 Hardware Lights &amp; Buzzer"
            subtitle="Mirrors updateOutputs() from your .ino sketch (GPIO 26, 33, 32, 25)"
            action={<StatusBadge condition={evalResult.state} />}
          />
          <div className="content-pad">
            <div className="esp32-led-rack">
              <div className={`esp32-led-card ${evalResult.pins.ledGreenOn ? "led-green-on" : ""}`}>
                <span className="esp32-led-bulb green" />
                <div>
                  <strong>Green LED</strong>
                  <small>PIN_LED_G · GPIO 26</small>
                </div>
                <span className="esp32-pin-state">{evalResult.pins.ledGreenOn ? "ON" : "OFF"}</span>
              </div>

              <div
                className={`esp32-led-card ${evalResult.pins.ledYellowMode === "BLINK_500MS" ? "led-yellow-blink" : ""}`}
              >
                <span className="esp32-led-bulb yellow" />
                <div>
                  <strong>Yellow LED</strong>
                  <small>PIN_LED_Y · GPIO 33</small>
                </div>
                <span className="esp32-pin-state">
                  {evalResult.pins.ledYellowMode === "BLINK_500MS" ? "BLINK 500ms" : "OFF"}
                </span>
              </div>

              <div
                className={`esp32-led-card ${
                  evalResult.pins.ledRedMode === "FAST_BLINK_150MS"
                    ? "led-red-fast"
                    : evalResult.pins.ledRedMode === "BLINK_500MS"
                      ? "led-red-blink"
                      : ""
                }`}
              >
                <span className="esp32-led-bulb red" />
                <div>
                  <strong>Red LED</strong>
                  <small>PIN_LED_R · GPIO 32</small>
                </div>
                <span className="esp32-pin-state">
                  {evalResult.pins.ledRedMode === "FAST_BLINK_150MS"
                    ? "FAST 150ms"
                    : evalResult.pins.ledRedMode === "BLINK_500MS"
                      ? "BLINK 500ms"
                      : "OFF"}
                </span>
              </div>

              <div
                className={`esp32-led-card ${
                  evalResult.pins.buzzerMode === "FAST_BEEP_150MS"
                    ? "buzzer-fast"
                    : evalResult.pins.buzzerMode === "SLOW_BEEP_1000MS"
                      ? "buzzer-slow"
                      : ""
                }`}
              >
                <span className="esp32-buzzer-icon">
                  <Volume2 size={18} />
                </span>
                <div>
                  <strong>Buzzer</strong>
                  <small>PIN_BUZZER · GPIO 25</small>
                </div>
                <span className="esp32-pin-state">
                  {evalResult.pins.buzzerMode === "FAST_BEEP_150MS"
                    ? "FAST BEEP"
                    : evalResult.pins.buzzerMode === "SLOW_BEEP_1000MS"
                      ? "SLOW BEEP"
                      : "OFF"}
                </span>
              </div>
            </div>

            {/* 10cm PVC Pipe Cross-section */}
            <div className="esp32-pipe-wrap">
              <div className="esp32-pipe">
                <div className="esp32-sensor-cap">
                  <Radio size={13} />
                  HC-SR04 ({input.sensorHeightCm.toFixed(1)} cm pipe)
                </div>
                <div className="esp32-threshold flood" style={{ bottom: `${floodLinePct}%` }}>
                  <span>FLOOD {evalResult.floodLevelCm.toFixed(1)} cm</span>
                </div>
                <div className="esp32-threshold alert" style={{ bottom: `${alertLinePct}%` }}>
                  <span>ALERT {INO_CONSTANTS.ALERT_CM.toFixed(1)} cm</span>
                </div>
                <div className="esp32-water-fill" style={{ height: `${pipeFillPct}%` }} />
                <div className={`esp32-float-badge ${input.floatWet ? "is-wet" : ""}`}>
                  <Droplets size={12} />
                  Float: {input.floatWet ? "WET" : "dry"}
                </div>
              </div>
              <div className="esp32-pipe-metrics">
                <div className="info-row">
                  <span>Ultrasonic distance (dist)</span>
                  <strong>{input.distCm.toFixed(1)} cm</strong>
                </div>
                <div className="info-row">
                  <span>Calculated water depth</span>
                  <strong>{evalResult.depthCm.toFixed(1)} cm</strong>
                </div>
                <div className="info-row">
                  <span>Rate of rise (R)</span>
                  <strong>
                    {input.rateCmMin > 0 ? "+" : ""}
                    {input.rateCmMin.toFixed(2)} cm/min
                  </strong>
                </div>
                <div className="info-row">
                  <span>Rain sensor (PIN 34)</span>
                  <strong>
                    {input.rainPct}%{" "}
                    {evalResult.heavyRain
                      ? "(Heavy >= 40%)"
                      : evalResult.raining
                        ? "(Light >= 10%)"
                        : "(Dry)"}
                  </strong>
                </div>
                <div className="info-row">
                  <span>Flood latch (hysteresis)</span>
                  <strong>{evalResult.floodLatched ? "LATCHED" : "Clear"}</strong>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Controls & Scenarios */}
        <section className="panel">
          <SectionTitle
            title="Test .ino Scenarios &amp; Sensor Inputs"
            subtitle="Click a scenario or adjust sliders to test the exact Arduino firmware logic"
          />
          <div className="content-pad">
            <div className="scenario-grid mb-5">
              {esp32InoPresets.map((p) => (
                <Button
                  key={p.id}
                  variant="outline"
                  className={`scenario-button ${selectedPreset === p.id ? "selected" : ""}`}
                  onClick={() => applyPreset(p.id)}
                >
                  <span className="scenario-icon">
                    <Lightbulb size={16} />
                  </span>
                  <span>
                    <strong>{p.name}</strong>
                    <small>{p.description}</small>
                  </span>
                  {selectedPreset === p.id && (
                    <CheckCircle2 size={14} className="ml-auto text-primary" />
                  )}
                </Button>
              ))}
            </div>

            <div className="manual-control">
              <label>
                Ultrasonic distance (dist_cm)
                <strong>
                  {input.distCm.toFixed(1)} cm → depth {evalResult.depthCm.toFixed(1)} cm
                </strong>
              </label>
              <Slider
                aria-label="Ultrasonic distance cm"
                min={0}
                max={Math.max(12, input.sensorHeightCm)}
                step={0.1}
                value={[input.distCm]}
                onValueChange={(v) => updateInput({ distCm: v[0] ?? 8.8 })}
              />
            </div>

            <div className="manual-control">
              <label>
                Rate of rise (R = (L2 - L1) / (t2 - t1))
                <strong>{input.rateCmMin.toFixed(2)} cm/min</strong>
              </label>
              <Slider
                aria-label="Rate of rise cm per min"
                min={-1.5}
                max={3.5}
                step={0.05}
                value={[input.rateCmMin]}
                onValueChange={(v) => updateInput({ rateCmMin: v[0] ?? 0 })}
              />
            </div>

            <div className="manual-control">
              <label>
                Rain sensor percentage (PIN_RAIN 34)
                <strong>{input.rainPct}%</strong>
              </label>
              <Slider
                aria-label="Rain sensor percent"
                min={0}
                max={100}
                step={1}
                value={[input.rainPct]}
                onValueChange={(v) => updateInput({ rainPct: v[0] ?? 0 })}
              />
              <div className="range-labels">
                <span>0% Dry</span>
                <span>10% Light</span>
                <span>40% Heavy</span>
                <span>100%</span>
              </div>
            </div>

            <div className="manual-control">
              <label>
                High level persistence (PERSIST_MS = 60s)
                <strong>{input.highSeconds} s</strong>
              </label>
              <Slider
                aria-label="High level persistence seconds"
                min={0}
                max={120}
                step={5}
                value={[input.highSeconds]}
                onValueChange={(v) => updateInput({ highSeconds: v[0] ?? 0 })}
              />
            </div>

            <div className="sms-rule-list mt-4">
              <div className="sms-rule-item">
                <div>
                  <strong>Float switch WET (PIN_FLOAT = 27)</strong>
                  <p>Latches FLOOD WARNING when float switch closes to GND.</p>
                </div>
                <Switch
                  aria-label="Float switch wet"
                  checked={input.floatWet}
                  onCheckedChange={(checked) => updateInput({ floatWet: checked })}
                />
              </div>
              <div className="sms-rule-item">
                <div>
                  <strong>Frozen reading fault (&gt; 300 s)</strong>
                  <p>Triggers SENSOR FAULT when ultrasonic distance never changes.</p>
                </div>
                <Switch
                  aria-label="Frozen sensor fault"
                  checked={input.frozenSeconds > 300}
                  onCheckedChange={(checked) => updateInput({ frozenSeconds: checked ? 320 : 0 })}
                />
              </div>
              <div className="sms-rule-item">
                <div>
                  <strong>Bad ultrasonic readings (&gt;= 5)</strong>
                  <p>Triggers SENSOR FAULT when pulseIn returns invalid distance.</p>
                </div>
                <Switch
                  aria-label="Bad ultrasonic readings"
                  checked={input.badReadings >= 5}
                  onCheckedChange={(checked) => updateInput({ badReadings: checked ? 5 : 0 })}
                />
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Live Analysis: Rules + Pin Table + Serial + ESP32 Web Preview */}
      <div className="two-col mt-section">
        <section className="panel">
          <SectionTitle
            title="Live .ino classify() Analysis"
            subtitle="Step-by-step evaluation order inside your ESP32 firmware"
          />
          {evalResult.rules.map((rule) => (
            <div className="rule-row" key={rule.label}>
              <span className={`status-badge ${rule.matched ? "flood" : "normal"}`}>
                <span />
                {rule.matched ? "TRUE" : "FALSE"}
              </span>
              <div>
                <strong className="text-xs block mb-1">{rule.label}</strong>
                <p>{rule.expression}</p>
              </div>
            </div>
          ))}
        </section>

        <section className="panel">
          <SectionTitle
            title="ESP32 GPIO Pin Output Table"
            subtitle="Exact hardware pin states for the current simulation"
          />
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Pin</th>
                  <th>Component</th>
                  <th>Condition</th>
                  <th>Output</th>
                </tr>
              </thead>
              <tbody>
                {gpioRows.map((row) => (
                  <tr key={row.pin}>
                    <td>
                      <strong>{row.pin}</strong>
                    </td>
                    <td>{row.name}</td>
                    <td className="text-muted-foreground">{row.rule}</td>
                    <td>
                      <span className={`status-badge ${row.active ? "blockage" : "normal"}`}>
                        <span />
                        {row.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <div className="two-col mt-section">
        <section className="panel">
          <SectionTitle
            title="ESP32 Serial Monitor &amp; /api JSON"
            subtitle="Exact Serial.printf output and /api HTTP response"
          />
          <div className="content-pad">
            <div className="sms-preview-box mb-4">
              <div className="sms-preview-header">
                <span>
                  <Terminal size={13} />
                  Serial Monitor (115200 baud)
                </span>
                <span>SAMPLE_MS = 2000</span>
              </div>
              <pre>{serialLog.join("\n")}</pre>
            </div>
            <div className="sms-preview-box">
              <div className="sms-preview-header">
                <span>
                  <Activity size={13} />
                  GET /api JSON Output
                </span>
                <span>ESP32 WebServer(80)</span>
              </div>
              <pre>{JSON.stringify(evalResult.apiPayload, null, 2)}</pre>
            </div>
          </div>
        </section>

        <section className="panel">
          <SectionTitle
            title="ESP32 Local Web Page Preview (handleRoot)"
            subtitle="Exact HTML view served by the ESP32 on Wi-Fi or FlowDefender AP"
          />
          <div className="content-pad">
            <div className="esp32-web-preview">
              <h3>Flow Defender</h3>
              <p className="text-xs text-muted-foreground mb-3">{input.location}</p>
              <div className="esp32-web-banner" style={{ background: webBannerColor }}>
                {evalResult.state}
              </div>
              <div className="esp32-web-stats">
                <p>
                  Water depth: <strong>{evalResult.depthCm.toFixed(1)} cm</strong>
                </p>
                <p>
                  Rate of rise: <strong>{input.rateCmMin.toFixed(2)} cm/min</strong>
                </p>
                <p>
                  Rain: <strong>{input.rainPct} %</strong>
                </p>
                <p>
                  Float switch: <strong>{input.floatWet ? "WET" : "dry"}</strong>
                </p>
              </div>
              <p className="text-xs mt-3">{evalResult.message}</p>
              <div className="flex gap-2 mt-4">
                <span className="demo-pill">
                  <Waves size={11} />
                  10 cm pipe
                </span>
                <span className="demo-pill">
                  <CloudRain size={11} />
                  RAIN_HEAVY = 40%
                </span>
              </div>
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
