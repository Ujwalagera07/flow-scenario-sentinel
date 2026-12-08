import {
  BellRing,
  CheckCircle2,
  Clock,
  CloudRain,
  Cpu,
  MessageSquareText,
  Phone,
  Radio,
  Send,
  ShieldCheck,
  Smartphone,
  Trash2,
  TriangleAlert,
  Volume2,
  Waves,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  buildHardwareOutputSnapshot,
  classify,
  formatHardwareSmsBody,
  isValidPhoneNumber,
  normalizePhoneNumber,
  type SmsSettings,
  type SmsTriggerType,
} from "./engine";
import { HARDWARE_DRAIN_ID, useMonitoring } from "./monitoring-context";
import { PageHeading } from "./overview";
import { DrainSelect, SectionTitle, StatusBadge, timeLabel } from "./ui";

function formatCountdown(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(remainingMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((n) => String(n).padStart(2, "0")).join(":");
}

const triggerMeta: Record<SmsTriggerType, { label: string; badgeClass: string }> = {
  HEAVY_RAIN: { label: "Heavy rain", badgeClass: "rain" },
  BLOCKAGE: { label: "Blockage", badgeClass: "blockage" },
  PERIODIC_4H: { label: "4-hour status", badgeClass: "normal" },
  FLOOD_WARNING: { label: "Flood warning", badgeClass: "flood" },
  DEVICE_ONLINE: { label: "ESP32 online", badgeClass: "normal" },
  DEVICE_OFFLINE: { label: "ESP32 offline", badgeClass: "fault" },
  MANUAL_TEST: { label: "Manual test", badgeClass: "normal" },
};

export function SmsAlertsPage() {
  const {
    drains,
    selectedId,
    settings,
    alerts,
    mode,
    hardwareStatus,
    smsSettings,
    updateSmsSettings,
    smsLogs,
    smsBackendStatus,
    nextPeriodicSmsAt,
    currentTimeMs,
    sendManualSms,
    clearSmsLogs,
  } = useMonitoring();

  const [draft, setDraft] = useState<SmsSettings>(smsSettings);
  const [phoneError, setPhoneError] = useState("");
  const [previewMode, setPreviewMode] = useState<"CURRENT" | "HEAVY_RAIN" | "BLOCKAGE">("CURRENT");
  const [logFilter, setLogFilter] = useState<string>("all");
  const [notifPerm, setNotifPerm] = useState<string>("default");

  useEffect(() => {
    setDraft(smsSettings);
  }, [smsSettings]);

  useEffect(() => {
    if (typeof window !== "undefined" && "Notification" in window) {
      setNotifPerm(window.Notification.permission);
    }
  }, []);

  const activeDrainId = mode === "HARDWARE" ? HARDWARE_DRAIN_ID : selectedId;
  const drain = drains.find((d) => d.id === activeDrainId) ?? drains[0];
  if (!drain) return null;

  const currentResult = classify(drain.reading, settings);
  const matchingAlert = alerts.find(
    (a) =>
      a.drainId === drain.id && a.condition === currentResult.condition && a.status !== "Resolved",
  );
  const isAck = matchingAlert?.status === "Acknowledged";

  const liveSnapshot = buildHardwareOutputSnapshot(drain, settings, hardwareStatus.deviceId, isAck);

  const previewSnapshot =
    previewMode === "HEAVY_RAIN"
      ? buildHardwareOutputSnapshot(
          {
            ...drain,
            reading: {
              ...drain.reading,
              rainfall: Math.max(24, smsSettings.heavyRainThreshold),
              level: 48,
              previousLevel: 46,
              online: true,
              ultrasonicValid: true,
            },
          },
          settings,
          hardwareStatus.deviceId,
          false,
        )
      : previewMode === "BLOCKAGE"
        ? buildHardwareOutputSnapshot(
            {
              ...drain,
              reading: {
                ...drain.reading,
                level: 58,
                previousLevel: 51,
                rainfall: 1.5,
                online: true,
                ultrasonicValid: true,
              },
            },
            settings,
            hardwareStatus.deviceId,
            false,
          )
        : liveSnapshot;

  const previewTrigger: SmsTriggerType =
    previewMode === "HEAVY_RAIN"
      ? "HEAVY_RAIN"
      : previewMode === "BLOCKAGE"
        ? "BLOCKAGE"
        : "PERIODIC_4H";

  const previewBody = formatHardwareSmsBody(
    previewTrigger,
    previewSnapshot,
    previewMode === "HEAVY_RAIN"
      ? "Heavy rainfall event summary from drain sensor."
      : previewMode === "BLOCKAGE"
        ? "Immediate drain inlet inspection advised."
        : `Scheduled ${smsSettings.periodicIntervalHours}-hour hardware status update.`,
  );

  const hasValidSavedNumber = isValidPhoneNumber(smsSettings.mobileNumber);
  const hasFixedServerNumber = Boolean(smsBackendStatus?.hasFixedNumber);
  const hasNtfy = Boolean(smsSettings.ntfyTopic.trim() || smsBackendStatus?.hasNtfyTopic);
  const hasTelegram = Boolean(
    (smsSettings.telegramBotToken.trim() && smsSettings.telegramChatId.trim()) ||
    smsBackendStatus?.hasTelegram,
  );
  const hasAnyRecipient = hasValidSavedNumber || hasFixedServerNumber || hasNtfy || hasTelegram;
  const activeRecipientDisplay = hasValidSavedNumber
    ? smsSettings.ntfyTopic.trim()
      ? `${smsSettings.mobileNumber} + ntfy`
      : smsSettings.mobileNumber
    : smsSettings.ntfyTopic.trim()
      ? `ntfy:${smsSettings.ntfyTopic.trim()}`
      : hasFixedServerNumber
        ? `Fixed (${smsBackendStatus?.fixedNumberMasked ?? "Server default"})`
        : hasTelegram
          ? "Telegram Bot"
          : "Not set";
  const remainingMs = Math.max(0, nextPeriodicSmsAt - currentTimeMs);

  async function enablePhoneNotifications() {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    const perm = await window.Notification.requestPermission();
    setNotifPerm(perm);
  }

  function generateFreeTopic() {
    const suffix = isValidPhoneNumber(draft.mobileNumber)
      ? normalizePhoneNumber(draft.mobileNumber).slice(-6)
      : Math.random().toString(36).slice(2, 8);
    const topic = `flowdefender-${suffix}`;
    const next = { ...draft, ntfyTopic: topic };
    setDraft(next);
    updateSmsSettings(next);
  }

  function saveSmsForm(e: React.FormEvent) {
    e.preventDefault();
    if (draft.mobileNumber.trim() && !isValidPhoneNumber(draft.mobileNumber)) {
      setPhoneError(
        "Enter a valid 10 to 15 digit mobile number (optional + country code, e.g. +919876543210).",
      );
      return;
    }
    if (!Number.isFinite(draft.heavyRainThreshold) || draft.heavyRainThreshold < 5) {
      setPhoneError("Heavy rain threshold must be at least 5 mm/h.");
      return;
    }
    setPhoneError("");
    updateSmsSettings(draft);
  }

  function updateToggle(patch: Partial<SmsSettings>) {
    const next = { ...draft, ...patch };
    setDraft(next);
    if (!next.mobileNumber.trim() || isValidPhoneNumber(next.mobileNumber)) {
      updateSmsSettings(next);
    }
  }

  const filteredLogs = smsLogs.filter((l) => logFilter === "all" || l.trigger === logFilter);
  const smsUri = hasValidSavedNumber
    ? `sms:${normalizePhoneNumber(smsSettings.mobileNumber)}?body=${encodeURIComponent(previewBody)}`
    : undefined;

  return (
    <>
      <PageHeading
        title="Hardware SMS Alerts"
        description="Configure a mobile number to receive live hardware outputs after every heavy rain, on blockage detection, and every 4 hours."
      >
        <DrainSelect />
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            sendManualSms(
              "PERIODIC_4H",
              drain.id,
              `Scheduled ${smsSettings.periodicIntervalHours}-hour hardware status update.`,
            )
          }
        >
          <Clock size={15} />
          Send 4h Status SMS
        </Button>
        <Button size="sm" onClick={() => sendManualSms("MANUAL_TEST", drain.id)}>
          <Send size={15} />
          Send Test SMS
        </Button>
      </PageHeading>

      <div className="operational-banner">
        <Smartphone />
        <div>
          <strong>
            {hasAnyRecipient
              ? `SMS alerts active for ${activeRecipientDisplay}`
              : "Add a recipient mobile number to activate hardware SMS alerts"}
          </strong>
          <p>
            Backend: {smsBackendStatus?.providerLabel ?? "Checking /api/send-sms..."} · Heavy rain (
            {smsSettings.heavyRainThreshold}+ mm/h) · Blockage · Every{" "}
            {smsSettings.periodicIntervalHours} hours · {smsLogs.length} SMS logged
          </p>
        </div>
        <span className="banner-right">
          <Clock size={14} />
          Next 4h SMS: {formatCountdown(remainingMs)}
        </span>
      </div>

      <div className="detail-metrics">
        <div className="metric-card">
          <div className="metric-top">
            <span>Recipient number</span>
            <span className={`metric-icon ${hasAnyRecipient ? "normal" : "blockage"}`}>
              <Phone size={15} />
            </span>
          </div>
          <div className="metric-value text-lg">{activeRecipientDisplay}</div>
        </div>
        <div className="metric-card">
          <div className="metric-top">
            <span>Next 4-hour SMS</span>
            <span className="metric-icon">
              <Clock size={15} />
            </span>
          </div>
          <div className="metric-value">{formatCountdown(remainingMs)}</div>
        </div>
        <div className="metric-card">
          <div className="metric-top">
            <span>Heavy rain &amp; blockage SMS</span>
            <span className="metric-icon normal">
              <CloudRain size={15} />
            </span>
          </div>
          <div className="metric-value">
            {smsLogs.filter((l) => l.trigger === "HEAVY_RAIN" || l.trigger === "BLOCKAGE").length}
            <small>sent</small>
          </div>
        </div>
        <div className="metric-card">
          <div className="metric-top">
            <span>Total SMS dispatched</span>
            <span className="metric-icon">
              <MessageSquareText size={15} />
            </span>
          </div>
          <div className="metric-value">
            {smsLogs.length}
            <small>session</small>
          </div>
        </div>
      </div>

      <div className="two-col">
        <section className="panel">
          <SectionTitle
            title="Mobile number & SMS rules"
            subtitle="Set the user mobile number and automated hardware SMS triggers"
          />
          <form className="content-pad" onSubmit={saveSmsForm} noValidate>
            <div className="setting-field">
              <label htmlFor="sms-mobile-number">User mobile number (for SMS alerts)</label>
              <div className="sms-phone-row">
                <input
                  id="sms-mobile-number"
                  type="tel"
                  inputMode="tel"
                  placeholder="e.g. +91 98765 43210"
                  value={draft.mobileNumber}
                  onChange={(e) => {
                    setDraft({ ...draft, mobileNumber: e.target.value });
                    if (phoneError) setPhoneError("");
                  }}
                />
                <Button type="submit">
                  <CheckCircle2 size={15} />
                  Save number
                </Button>
                {(draft.mobileNumber || smsSettings.mobileNumber) && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      const cleared = { ...draft, mobileNumber: "" };
                      setDraft(cleared);
                      setPhoneError("");
                      updateSmsSettings(cleared);
                    }}
                  >
                    <Trash2 size={15} />
                    Remove
                  </Button>
                )}
              </div>
              <small>
                Include country code (e.g. +91 for India) or 10-digit mobile number. Saved in your
                browser; if left blank, the backend uses a fixed number if{" "}
                <code>DEFAULT_SMS_NUMBER</code> is set on Vercel.
              </small>
            </div>

            {phoneError && (
              <p role="alert" className="form-message">
                {phoneError}
              </p>
            )}

            <div className="setting-field">
              <label htmlFor="sms-ntfy-topic">
                Free mobile app push topic (ntfy app — 0 cost, no Twilio needed)
              </label>
              <div className="sms-phone-row">
                <input
                  id="sms-ntfy-topic"
                  type="text"
                  placeholder="e.g. flowdefender-4733"
                  value={draft.ntfyTopic}
                  onChange={(e) => setDraft({ ...draft, ntfyTopic: e.target.value })}
                />
                <Button type="button" variant="outline" onClick={generateFreeTopic}>
                  Generate topic
                </Button>
                <Button type="submit">Save</Button>
              </div>
              <small>
                1. Install the free <strong>ntfy</strong> app on Android/iPhone (no signup or money
                required). 2. Tap <strong>+</strong> in the app and subscribe to this exact topic
                name. 3. Every heavy rain, blockage, and 4-hour report will alert your phone
                instantly!{" "}
                {draft.ntfyTopic.trim() && (
                  <a
                    href={`https://ntfy.sh/${encodeURIComponent(draft.ntfyTopic.trim())}`}
                    target="_blank"
                    rel="noreferrer"
                    className="underline text-primary"
                  >
                    Open topic in browser
                  </a>
                )}
              </small>
            </div>

            <div className="sms-rule-list mb-4">
              <div className="sms-rule-item">
                <div>
                  <strong>Install as Mobile App (PWA) &amp; Phone Notifications</strong>
                  <p>
                    Open this site in Chrome on Android → tap <strong>⋮ → Install App</strong>.
                    Notification permission: <strong>{notifPerm}</strong>.
                  </p>
                </div>
                {notifPerm !== "granted" ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void enablePhoneNotifications()}
                  >
                    Allow alerts
                  </Button>
                ) : (
                  <span className="demo-pill">Enabled</span>
                )}
              </div>
            </div>

            <div className="sms-rule-list">
              <div className="sms-rule-item">
                <div>
                  <strong>Enable hardware SMS notifications</strong>
                  <p>Master switch for SIM800L / GSM alerts in this monitoring session.</p>
                </div>
                <Switch
                  aria-label="Enable hardware SMS notifications"
                  checked={draft.enabled}
                  onCheckedChange={(checked) => updateToggle({ enabled: checked })}
                />
              </div>

              <div className="sms-rule-item">
                <div>
                  <strong>After every heavy rain</strong>
                  <p>
                    Sends SMS when rainfall hits {draft.heavyRainThreshold} mm/h and sends a
                    post-rain drain recovery summary once rain stops.
                  </p>
                </div>
                <Switch
                  aria-label="Send SMS after every heavy rain"
                  checked={draft.notifyAfterHeavyRain}
                  onCheckedChange={(checked) => updateToggle({ notifyAfterHeavyRain: checked })}
                />
              </div>

              <div className="sms-rule-item">
                <div>
                  <strong>In case of drain blockage</strong>
                  <p>
                    Sends an immediate blockage alert SMS when rapid water rise occurs with low or
                    no rainfall.
                  </p>
                </div>
                <Switch
                  aria-label="Send SMS on blockage"
                  checked={draft.notifyOnBlockage}
                  onCheckedChange={(checked) => updateToggle({ notifyOnBlockage: checked })}
                />
              </div>

              <div className="sms-rule-item">
                <div>
                  <strong>Flood warning alert</strong>
                  <p>Sends an urgent SMS if water reaches the danger threshold.</p>
                </div>
                <Switch
                  aria-label="Send SMS on flood warning"
                  checked={draft.notifyOnFloodWarning}
                  onCheckedChange={(checked) => updateToggle({ notifyOnFloodWarning: checked })}
                />
              </div>

              <div className="sms-rule-item">
                <div>
                  <strong>Periodic 4-hour hardware status SMS</strong>
                  <p>
                    Automatically sends full hardware telemetry every {draft.periodicIntervalHours}{" "}
                    hours. Next scheduled in <strong>{formatCountdown(remainingMs)}</strong>.
                  </p>
                </div>
                <span className="demo-pill">Every 4 hrs</span>
              </div>
            </div>

            <div className="settings-form mt-4">
              <div className="setting-field">
                <label htmlFor="heavy-rain-threshold">Heavy rain trigger (mm/h)</label>
                <input
                  id="heavy-rain-threshold"
                  type="number"
                  min={5}
                  max={100}
                  step={1}
                  value={Number.isNaN(draft.heavyRainThreshold) ? "" : draft.heavyRainThreshold}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      heavyRainThreshold: e.target.value === "" ? 20 : Number(e.target.value),
                    })
                  }
                />
                <small>Default: 20 mm/h (matches Heavy rainfall scenario).</small>
              </div>
              <div className="setting-field">
                <label htmlFor="sms-webhook-url">Optional SMS gateway / webhook URL</label>
                <input
                  id="sms-webhook-url"
                  type="url"
                  placeholder="https://your-sms-gateway.example/send"
                  value={draft.webhookUrl}
                  onChange={(e) => setDraft({ ...draft, webhookUrl: e.target.value })}
                />
                <small>Works with Android SMS Gateway apps or custom endpoints.</small>
              </div>
              <div className="setting-field">
                <label htmlFor="sms-tg-token">Optional Telegram Bot Token (free)</label>
                <input
                  id="sms-tg-token"
                  type="password"
                  placeholder="123456:ABC-DEF..."
                  value={draft.telegramBotToken}
                  onChange={(e) => setDraft({ ...draft, telegramBotToken: e.target.value })}
                />
                <small>Create a free bot with @BotFather on Telegram.</small>
              </div>
              <div className="setting-field">
                <label htmlFor="sms-tg-chat">Optional Telegram Chat ID (free)</label>
                <input
                  id="sms-tg-chat"
                  type="text"
                  placeholder="e.g. 123456789"
                  value={draft.telegramChatId}
                  onChange={(e) => setDraft({ ...draft, telegramChatId: e.target.value })}
                />
                <small>Your numeric Telegram chat ID from @userinfobot.</small>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="outline" size="sm">
                Save SMS configuration
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() =>
                  sendManualSms(
                    "HEAVY_RAIN",
                    drain.id,
                    "Simulated post-heavy-rain hardware report.",
                  )
                }
              >
                <CloudRain size={14} />
                Test heavy rain SMS
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() =>
                  sendManualSms("BLOCKAGE", drain.id, "Immediate drain inlet inspection advised.")
                }
              >
                <TriangleAlert size={14} />
                Test blockage SMS
              </Button>
            </div>
          </form>
        </section>

        <div>
          <section className="panel">
            <SectionTitle
              title="Hardware output included in SMS"
              subtitle={`${liveSnapshot.deviceId} · ${drain.name} (${drain.id})`}
              action={<StatusBadge condition={liveSnapshot.condition} />}
            />
            <div className="content-pad">
              <div className="info-row">
                <span>GSM module</span>
                <strong>{liveSnapshot.gsmStatus}</strong>
              </div>
              <div className="info-row">
                <span>Water level &amp; ultrasonic</span>
                <strong>
                  {liveSnapshot.online && liveSnapshot.ultrasonicValid
                    ? `${liveSnapshot.waterLevelCm.toFixed(1)} cm (${liveSnapshot.ultrasonicDistanceCm.toFixed(1)} cm dist.)`
                    : "Sensor fault"}
                </strong>
              </div>
              <div className="info-row">
                <span>Rate of rise &amp; rain sensor</span>
                <strong>
                  {liveSnapshot.rateCmMin > 0 ? "+" : ""}
                  {liveSnapshot.rateCmMin.toFixed(2)} cm/min · {liveSnapshot.rainPct}% (
                  {liveSnapshot.rainfallMmH.toFixed(1)} mm/h)
                </strong>
              </div>
              <div className="info-row">
                <span>Float / water-contact switch</span>
                <strong>{liveSnapshot.floatWet ? "WET (Water detected)" : "dry"}</strong>
              </div>
              <div className="info-row">
                <span>3-LED &amp; buzzer outputs</span>
                <strong>
                  G:{liveSnapshot.ledGreen} · Y:{liveSnapshot.ledYellow} · R:{liveSnapshot.ledRed} ·
                  Buzzer: {liveSnapshot.buzzerPattern}
                </strong>
              </div>
            </div>
          </section>

          <section className="panel mt-section">
            <SectionTitle
              title="SMS message preview"
              subtitle={`AT+CMGS="${hasAnyRecipient ? activeRecipientDisplay : "ADD_MOBILE_NUMBER"}"`}
              action={
                <div className="small-tabs">
                  {[
                    { id: "CURRENT" as const, label: "4h / Live" },
                    { id: "HEAVY_RAIN" as const, label: "Heavy rain" },
                    { id: "BLOCKAGE" as const, label: "Blockage" },
                  ].map((tab) => (
                    <Button
                      key={tab.id}
                      size="sm"
                      variant={previewMode === tab.id ? "secondary" : "ghost"}
                      onClick={() => setPreviewMode(tab.id)}
                    >
                      {tab.label}
                    </Button>
                  ))}
                </div>
              }
            />
            <div className="content-pad">
              <div className="sms-preview-box" role="region" aria-label="SMS message preview">
                <div className="sms-preview-header">
                  <span>
                    <Radio size={13} />
                    To: {activeRecipientDisplay}
                  </span>
                  <span>
                    {smsBackendStatus?.provider ?? "sim800l-gateway"} ·{" "}
                    {triggerMeta[previewTrigger].label}
                  </span>
                </div>
                <pre>{previewBody}</pre>
              </div>
              <div className="flex flex-wrap gap-2 mt-4">
                <Button size="sm" onClick={() => sendManualSms(previewTrigger, drain.id)}>
                  <Send size={14} />
                  Dispatch {triggerMeta[previewTrigger].label} SMS
                </Button>
                {smsUri && (
                  <Button asChild variant="outline" size="sm">
                    <a href={smsUri}>
                      <Smartphone size={14} />
                      Open in Phone SMS App
                    </a>
                  </Button>
                )}
              </div>
            </div>
          </section>
        </div>
      </div>

      <section className="panel mt-section">
        <SectionTitle
          title="SMS dispatch log"
          subtitle="All hardware messages triggered by heavy rain, blockage, 4-hour schedule, or manual test"
          action={
            <div className="flex items-center gap-2">
              <select
                aria-label="Filter SMS trigger type"
                className="filter-select"
                value={logFilter}
                onChange={(e) => setLogFilter(e.target.value)}
              >
                <option value="all">All triggers</option>
                <option value="HEAVY_RAIN">Heavy rain</option>
                <option value="BLOCKAGE">Blockage</option>
                <option value="PERIODIC_4H">4-hour periodic</option>
                <option value="FLOOD_WARNING">Flood warning</option>
                <option value="MANUAL_TEST">Manual test</option>
              </select>
              {smsLogs.length > 0 && (
                <Button variant="ghost" size="sm" onClick={clearSmsLogs}>
                  <Trash2 size={14} />
                  Clear
                </Button>
              )}
            </div>
          }
        />

        {filteredLogs.map((log) => (
          <div className="sms-log-item" key={log.id}>
            <div className="sms-log-top">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`status-badge ${triggerMeta[log.trigger].badgeClass}`}>
                  <span />
                  {triggerMeta[log.trigger].label}
                </span>
                <strong>
                  {log.drainName} ({log.drainId})
                </strong>
                <span className="demo-pill">
                  <Phone size={11} />
                  {log.recipient}
                </span>
              </div>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span>{log.deliveryStatus}</span>
                <span>·</span>
                <time>{timeLabel(log.timestamp)}</time>
              </div>
            </div>
            <pre className="sms-log-body">{log.body}</pre>
            <div className="sms-log-hw">
              <span>
                <Waves size={12} /> Level: {log.hardwareOutput.waterLevelCm.toFixed(1)} cm
              </span>
              <span>
                <CloudRain size={12} /> Rain: {log.hardwareOutput.rainfallMmH.toFixed(1)} mm/h
              </span>
              <span>
                <Cpu size={12} /> Ultrasonic: {log.hardwareOutput.ultrasonicDistanceCm.toFixed(1)}{" "}
                cm
              </span>
              <span>
                <Volume2 size={12} /> Buzzer: {log.hardwareOutput.buzzerState}
              </span>
              <span>
                <BellRing size={12} /> {log.hardwareOutput.ledState}
              </span>
            </div>
          </div>
        ))}

        {filteredLogs.length === 0 && (
          <div className="empty-state">
            <ShieldCheck />
            <h3>No SMS messages dispatched yet</h3>
            <p>
              Add a mobile number above and trigger a Heavy Rain or Blockage scenario in the
              Simulator, or click &ldquo;Send Test SMS&rdquo; / &ldquo;Send 4h Status SMS&rdquo;.
            </p>
          </div>
        )}
      </section>
    </>
  );
}
