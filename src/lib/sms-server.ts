import {
  isValidPhoneNumber,
  normalizePhoneNumber,
  type HardwareOutputSnapshot,
  type SmsTriggerType,
} from "@/features/monitoring/engine";

export interface SendSmsRequestBody {
  to?: string | undefined;
  message?: string | undefined;
  trigger?: SmsTriggerType | string | undefined;
  deviceId?: string | undefined;
  drainId?: string | undefined;
  drainName?: string | undefined;
  webhookUrl?: string | undefined;
  hardwareOutput?: Partial<HardwareOutputSnapshot> | undefined;
}

export type SmsBackendProvider = "twilio" | "fast2sms" | "webhook" | "sim800l-gateway";

export interface SmsBackendStatus {
  ok: true;
  provider: SmsBackendProvider;
  providerLabel: string;
  hasFixedNumber: boolean;
  fixedNumberMasked: string | null;
}

export interface SendSmsResponseBody {
  ok: boolean;
  mode: "live" | "webhook" | "simulated" | "error";
  provider: SmsBackendProvider;
  status: string;
  to?: string;
  messageId?: string;
  deliveredAt?: string;
  error?: string;
  note?: string;
}

function getEnv(name: string): string {
  if (typeof process === "undefined" || !process.env) return "";
  return (process.env[name] ?? "").trim();
}

function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length <= 4) return "****";
  return `${"*".repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

function resolveFixedNumber(): string {
  const raw = getEnv("DEFAULT_SMS_NUMBER") || getEnv("FIXED_SMS_NUMBER");
  return raw && isValidPhoneNumber(raw) ? normalizePhoneNumber(raw) : "";
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function getSmsBackendStatus(customWebhookUrl = ""): SmsBackendStatus {
  const hasTwilio = Boolean(
    getEnv("TWILIO_ACCOUNT_SID") && getEnv("TWILIO_AUTH_TOKEN") && getEnv("TWILIO_FROM_NUMBER"),
  );
  const hasFast2Sms = Boolean(getEnv("FAST2SMS_API_KEY"));
  const webhook = customWebhookUrl.trim() || getEnv("SMS_WEBHOOK_URL");
  const hasWebhook = Boolean(webhook && isSafeHttpUrl(webhook));
  const fixedNumber = resolveFixedNumber();

  let provider: SmsBackendProvider = "sim800l-gateway";
  let providerLabel = "Built-in GSM Simulator (Ready)";
  if (hasTwilio) {
    provider = "twilio";
    providerLabel = "Twilio SMS API (Live)";
  } else if (hasFast2Sms) {
    provider = "fast2sms";
    providerLabel = "Fast2SMS Gateway (Live)";
  } else if (hasWebhook) {
    provider = "webhook";
    providerLabel = "Custom SMS Webhook";
  }

  return {
    ok: true,
    provider,
    providerLabel,
    hasFixedNumber: Boolean(fixedNumber),
    fixedNumberMasked: fixedNumber ? maskPhone(fixedNumber) : null,
  };
}

function buildFallbackMessage(body: SendSmsRequestBody): string {
  const hw = body.hardwareOutput;
  const device = body.deviceId || hw?.deviceId || "FLOW-ESP32-01";
  const drain = body.drainName || hw?.drainName || "Monitored Drain";
  const drainId = body.drainId || hw?.drainId || "DR-001";
  const level = typeof hw?.waterLevelCm === "number" ? `${hw.waterLevelCm.toFixed(1)} cm` : "N/A";
  const rain = typeof hw?.rainfallMmH === "number" ? `${hw.rainfallMmH.toFixed(1)} mm/h` : "N/A";
  const condition = hw?.condition || "STATUS";
  return `[FLOW DEFENDER | ${device}]\nTrigger: ${body.trigger || "MANUAL_TEST"}\nDrain: ${drain} (${drainId})\nStatus: ${condition}\nWater Level: ${level} | Rain: ${rain}`;
}

async function sendViaTwilio(
  to: string,
  message: string,
): Promise<{ ok: true; messageId: string } | { ok: false; error: string }> {
  const sid = getEnv("TWILIO_ACCOUNT_SID");
  const token = getEnv("TWILIO_AUTH_TOKEN");
  const from = getEnv("TWILIO_FROM_NUMBER");
  const auth = btoa(`${sid}:${token}`);

  const form = new URLSearchParams({
    To: to.startsWith("+") ? to : `+${to}`,
    From: from,
    Body: message,
  });

  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
    signal: AbortSignal.timeout(10000),
  });

  const data = (await res.json().catch(() => ({}))) as { sid?: string; message?: string };
  if (!res.ok) {
    return { ok: false, error: data.message || `Twilio returned HTTP ${res.status}` };
  }
  return { ok: true, messageId: data.sid || `tw-${Date.now()}` };
}

async function sendViaFast2Sms(
  to: string,
  message: string,
): Promise<{ ok: true; messageId: string } | { ok: false; error: string }> {
  const apiKey = getEnv("FAST2SMS_API_KEY");
  const digits = to.replace(/\D/g, "");
  const localTen = digits.length > 10 ? digits.slice(-10) : digits;

  const res = await fetch("https://www.fast2sms.com/dev/bulkV2", {
    method: "POST",
    headers: {
      authorization: apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      route: "q",
      message,
      language: "english",
      flash: 0,
      numbers: localTen,
    }),
    signal: AbortSignal.timeout(10000),
  });

  const data = (await res.json().catch(() => ({}))) as {
    return?: boolean;
    request_id?: string;
    message?: string | string[];
  };
  if (!res.ok || data.return === false) {
    const errMsg = Array.isArray(data.message) ? data.message.join(", ") : data.message;
    return { ok: false, error: errMsg || `Fast2SMS returned HTTP ${res.status}` };
  }
  return { ok: true, messageId: data.request_id || `f2s-${Date.now()}` };
}

async function sendViaWebhook(
  webhookUrl: string,
  payload: Record<string, unknown>,
): Promise<{ ok: true; messageId: string } | { ok: false; error: string }> {
  const res = await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    return { ok: false, error: `Webhook returned HTTP ${res.status}` };
  }
  return { ok: true, messageId: `wh-${Date.now()}` };
}

/** Handles SMS dispatch across Twilio, Fast2SMS, Webhook, or GSM Simulator fallback. */
export async function processSmsDispatch(
  payload: SendSmsRequestBody,
): Promise<{ statusCode: number; body: SendSmsResponseBody }> {
  const rawRecipient = (payload.to ?? "").trim();
  const fixedNumber = resolveFixedNumber();
  const resolvedRecipient = rawRecipient
    ? isValidPhoneNumber(rawRecipient)
      ? normalizePhoneNumber(rawRecipient)
      : ""
    : fixedNumber;

  if (!resolvedRecipient) {
    return {
      statusCode: 400,
      body: {
        ok: false,
        mode: "error",
        provider: "sim800l-gateway",
        status: "Invalid or missing mobile number",
        error: rawRecipient
          ? "Mobile number must be 10 to 15 digits (optional + country code)."
          : "No recipient mobile number provided and no fixed server number configured.",
      },
    };
  }

  const message = (payload.message ?? "").trim() || buildFallbackMessage(payload);
  const deliveredAt = new Date().toISOString();

  // 1. Twilio live SMS
  if (getEnv("TWILIO_ACCOUNT_SID") && getEnv("TWILIO_AUTH_TOKEN") && getEnv("TWILIO_FROM_NUMBER")) {
    try {
      const result = await sendViaTwilio(resolvedRecipient, message);
      if (!result.ok) {
        return {
          statusCode: 502,
          body: {
            ok: false,
            mode: "error",
            provider: "twilio",
            status: "Twilio delivery failed",
            to: resolvedRecipient,
            error: result.error,
          },
        };
      }
      return {
        statusCode: 200,
        body: {
          ok: true,
          mode: "live",
          provider: "twilio",
          status: "Sent via Twilio",
          to: resolvedRecipient,
          messageId: result.messageId,
          deliveredAt,
        },
      };
    } catch (error) {
      return {
        statusCode: 502,
        body: {
          ok: false,
          mode: "error",
          provider: "twilio",
          status: "Twilio request error",
          to: resolvedRecipient,
          error: error instanceof Error ? error.message : "Network error reaching Twilio",
        },
      };
    }
  }

  // 2. Fast2SMS live SMS
  if (getEnv("FAST2SMS_API_KEY")) {
    try {
      const result = await sendViaFast2Sms(resolvedRecipient, message);
      if (!result.ok) {
        return {
          statusCode: 502,
          body: {
            ok: false,
            mode: "error",
            provider: "fast2sms",
            status: "Fast2SMS delivery failed",
            to: resolvedRecipient,
            error: result.error,
          },
        };
      }
      return {
        statusCode: 200,
        body: {
          ok: true,
          mode: "live",
          provider: "fast2sms",
          status: "Sent via Fast2SMS",
          to: resolvedRecipient,
          messageId: result.messageId,
          deliveredAt,
        },
      };
    } catch (error) {
      return {
        statusCode: 502,
        body: {
          ok: false,
          mode: "error",
          provider: "fast2sms",
          status: "Fast2SMS request error",
          to: resolvedRecipient,
          error: error instanceof Error ? error.message : "Network error reaching Fast2SMS",
        },
      };
    }
  }

  // 3. Custom webhook URL (from client configuration or server env)
  const webhookUrl = (payload.webhookUrl ?? "").trim() || getEnv("SMS_WEBHOOK_URL");
  if (webhookUrl) {
    if (!isSafeHttpUrl(webhookUrl)) {
      return {
        statusCode: 400,
        body: {
          ok: false,
          mode: "error",
          provider: "webhook",
          status: "Invalid webhook URL",
          to: resolvedRecipient,
          error: "Webhook URL must start with http:// or https://.",
        },
      };
    }
    try {
      const result = await sendViaWebhook(webhookUrl, {
        to: resolvedRecipient,
        message,
        trigger: payload.trigger ?? "MANUAL_TEST",
        deviceId: payload.deviceId ?? "FLOW-ESP32-01",
        drainId: payload.drainId ?? "DR-001",
        drainName: payload.drainName ?? "Monitored Drain",
        hardwareOutput: payload.hardwareOutput ?? null,
        deliveredAt,
      });
      if (!result.ok) {
        return {
          statusCode: 502,
          body: {
            ok: false,
            mode: "error",
            provider: "webhook",
            status: "Webhook delivery failed",
            to: resolvedRecipient,
            error: result.error,
          },
        };
      }
      return {
        statusCode: 200,
        body: {
          ok: true,
          mode: "webhook",
          provider: "webhook",
          status: "Sent via Webhook",
          to: resolvedRecipient,
          messageId: result.messageId,
          deliveredAt,
        },
      };
    } catch (error) {
      return {
        statusCode: 502,
        body: {
          ok: false,
          mode: "error",
          provider: "webhook",
          status: "Webhook request error",
          to: resolvedRecipient,
          error: error instanceof Error ? error.message : "Network error reaching SMS webhook",
        },
      };
    }
  }

  // 4. Built-in GSM simulator fallback (works with zero external credentials)
  return {
    statusCode: 200,
    body: {
      ok: true,
      mode: "simulated",
      provider: "sim800l-gateway",
      status: "Dispatched (Backend GSM Simulator)",
      to: resolvedRecipient,
      messageId: `gsm-${Date.now()}`,
      deliveredAt,
      note: "Backend verified payload cleanly. Set TWILIO_* or FAST2SMS_API_KEY or SMS_WEBHOOK_URL env vars on Vercel for live carrier SMS.",
    },
  };
}
