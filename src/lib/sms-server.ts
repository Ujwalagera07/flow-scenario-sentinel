import {
  isValidPhoneNumber,
  normalizePhoneNumber,
  type HardwareOutputSnapshot,
  type SmsTriggerType,
} from "@/features/monitoring/engine";

export interface SendSmsRequestBody {
  saveConfigOnly?: boolean | undefined;
  to?: string | undefined;
  ntfyTopic?: string | undefined;
  telegramBotToken?: string | undefined;
  telegramChatId?: string | undefined;
  message?: string | undefined;
  trigger?: SmsTriggerType | string | undefined;
  deviceId?: string | undefined;
  drainId?: string | undefined;
  drainName?: string | undefined;
  webhookUrl?: string | undefined;
  hardwareOutput?: Partial<HardwareOutputSnapshot> | undefined;
}

export interface SavedAlertTarget {
  to?: string | undefined;
  ntfyTopic?: string | undefined;
  telegramBotToken?: string | undefined;
  telegramChatId?: string | undefined;
  webhookUrl?: string | undefined;
}

const ALERT_TARGET_KEY = "__flowDefenderAlertTarget_v1";

export function saveAlertTarget(target: SavedAlertTarget): SavedAlertTarget {
  const g = globalThis as Record<string, unknown>;
  const cleaned: SavedAlertTarget = {
    to: target.to && isValidPhoneNumber(target.to) ? normalizePhoneNumber(target.to) : undefined,
    ntfyTopic: target.ntfyTopic ? sanitizeNtfyTopic(target.ntfyTopic) || undefined : undefined,
    telegramBotToken: target.telegramBotToken?.trim() || undefined,
    telegramChatId: target.telegramChatId?.trim() || undefined,
    webhookUrl: target.webhookUrl?.trim() || undefined,
  };
  g[ALERT_TARGET_KEY] = cleaned;
  return cleaned;
}

export function getSavedAlertTarget(): SavedAlertTarget {
  const g = globalThis as Record<string, unknown>;
  return (g[ALERT_TARGET_KEY] as SavedAlertTarget | undefined) ?? {};
}

export type SmsBackendProvider =
  "twilio" | "fast2sms" | "ntfy" | "telegram" | "webhook" | "sim800l-gateway";

export interface SmsBackendStatus {
  ok: true;
  provider: SmsBackendProvider;
  providerLabel: string;
  hasFixedNumber: boolean;
  fixedNumberMasked: string | null;
  hasNtfyTopic: boolean;
  hasTelegram: boolean;
}

export interface SendSmsResponseBody {
  ok: boolean;
  mode: "live" | "mobile-push" | "webhook" | "simulated" | "error";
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

function sanitizeNtfyTopic(raw: string): string {
  return raw.trim().replace(/[^a-zA-Z0-9_-]/g, "");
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
  const hasNtfyTopic = Boolean(sanitizeNtfyTopic(getEnv("NTFY_TOPIC")));
  const hasTelegram = Boolean(getEnv("TELEGRAM_BOT_TOKEN") && getEnv("TELEGRAM_CHAT_ID"));
  const webhook = customWebhookUrl.trim() || getEnv("SMS_WEBHOOK_URL");
  const hasWebhook = Boolean(webhook && isSafeHttpUrl(webhook));
  const fixedNumber = resolveFixedNumber();

  let provider: SmsBackendProvider = "sim800l-gateway";
  let providerLabel = "Built-in GSM Simulator + Free Mobile Push Ready";
  if (hasTwilio) {
    provider = "twilio";
    providerLabel = "Twilio SMS API (Live)";
  } else if (hasFast2Sms) {
    provider = "fast2sms";
    providerLabel = "Fast2SMS Gateway (Live)";
  } else if (hasNtfyTopic) {
    provider = "ntfy";
    providerLabel = "Free Mobile Push (ntfy App)";
  } else if (hasTelegram) {
    provider = "telegram";
    providerLabel = "Free Telegram Bot Alerts";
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
    hasNtfyTopic,
    hasTelegram,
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

async function sendViaNtfy(
  topic: string,
  title: string,
  message: string,
  trigger: string,
): Promise<{ ok: true; messageId: string } | { ok: false; error: string }> {
  const priority =
    trigger === "FLOOD_WARNING" ? "urgent" : trigger === "BLOCKAGE" ? "high" : "default";
  const tags =
    trigger === "FLOOD_WARNING" || trigger === "BLOCKAGE" ? "rotating_light,droplet" : "droplet";

  const res = await fetch(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
    method: "POST",
    headers: {
      Title: title,
      Priority: priority,
      Tags: tags,
    },
    body: message,
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) {
    return { ok: false, error: `ntfy returned HTTP ${res.status}` };
  }
  const data = (await res.json().catch(() => ({}))) as { id?: string };
  return { ok: true, messageId: data.id || `ntfy-${Date.now()}` };
}

async function sendViaTelegram(
  botToken: string,
  chatId: string,
  message: string,
): Promise<{ ok: true; messageId: string } | { ok: false; error: string }> {
  const res = await fetch(
    `https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: message,
      }),
      signal: AbortSignal.timeout(8000),
    },
  );
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    description?: string;
    result?: { message_id?: number };
  };
  if (!res.ok || data.ok === false) {
    return { ok: false, error: data.description || `Telegram returned HTTP ${res.status}` };
  }
  return { ok: true, messageId: String(data.result?.message_id ?? `tg-${Date.now()}`) };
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

/** Handles dispatch across Twilio, Fast2SMS, free ntfy mobile push, Telegram, Webhook, or GSM simulator. */
export async function processSmsDispatch(
  payload: SendSmsRequestBody,
): Promise<{ statusCode: number; body: SendSmsResponseBody }> {
  const savedTarget = getSavedAlertTarget();
  const rawRecipient = (payload.to ?? savedTarget.to ?? "").trim();
  const fixedNumber = resolveFixedNumber();
  const resolvedRecipient = rawRecipient
    ? isValidPhoneNumber(rawRecipient)
      ? normalizePhoneNumber(rawRecipient)
      : ""
    : fixedNumber;

  const ntfyTopic = sanitizeNtfyTopic(
    payload.ntfyTopic ?? savedTarget.ntfyTopic ?? getEnv("NTFY_TOPIC"),
  );
  const tgToken =
    (payload.telegramBotToken ?? savedTarget.telegramBotToken ?? "").trim() ||
    getEnv("TELEGRAM_BOT_TOKEN");
  const tgChat =
    (payload.telegramChatId ?? savedTarget.telegramChatId ?? "").trim() ||
    getEnv("TELEGRAM_CHAT_ID");
  const hasTelegram = Boolean(tgToken && tgChat);

  if (payload.saveConfigOnly) {
    saveAlertTarget({
      to: resolvedRecipient || undefined,
      ntfyTopic: ntfyTopic || undefined,
      telegramBotToken: tgToken || undefined,
      telegramChatId: tgChat || undefined,
      webhookUrl: payload.webhookUrl ?? savedTarget.webhookUrl,
    });
    const savedLabel = resolvedRecipient || (ntfyTopic ? `ntfy:${ntfyTopic}` : "");
    return {
      statusCode: 200,
      body: {
        ok: true,
        mode: ntfyTopic || hasTelegram ? "mobile-push" : "simulated",
        provider: ntfyTopic ? "ntfy" : hasTelegram ? "telegram" : "sim800l-gateway",
        status: "Alert target saved on backend",
        ...(savedLabel ? { to: savedLabel } : {}),
      },
    };
  }

  if (rawRecipient && !resolvedRecipient && !ntfyTopic && !hasTelegram) {
    return {
      statusCode: 400,
      body: {
        ok: false,
        mode: "error",
        provider: "sim800l-gateway",
        status: "Invalid mobile number",
        error: "Mobile number must be 10 to 15 digits (optional + country code).",
      },
    };
  }

  if (!resolvedRecipient && !ntfyTopic && !hasTelegram) {
    return {
      statusCode: 400,
      body: {
        ok: false,
        mode: "error",
        provider: "sim800l-gateway",
        status: "Missing recipient",
        error:
          "Enter a mobile number, free ntfy mobile topic, or Telegram chat ID to dispatch alerts.",
      },
    };
  }

  const message = (payload.message ?? "").trim() || buildFallbackMessage(payload);
  const deliveredAt = new Date().toISOString();
  const trigger = String(payload.trigger ?? "MANUAL_TEST");
  const targetLabel = resolvedRecipient || (ntfyTopic ? `ntfy:${ntfyTopic}` : `tg:${tgChat}`);

  // 1. Free ntfy Mobile App Push (zero cost, works on Android & iOS)
  const freeDeliveries: string[] = [];
  let lastMessageId = "";

  if (ntfyTopic) {
    try {
      const title = `Flow Defender: ${payload.drainName || payload.drainId || "Drain"} (${trigger})`;
      const ntfyRes = await sendViaNtfy(ntfyTopic, title, message, trigger);
      if (ntfyRes.ok) {
        freeDeliveries.push(`Sent to Mobile App (ntfy:${ntfyTopic})`);
        lastMessageId = ntfyRes.messageId;
      } else if (!resolvedRecipient && !hasTelegram) {
        return {
          statusCode: 502,
          body: {
            ok: false,
            mode: "error",
            provider: "ntfy",
            status: "Mobile push failed",
            to: targetLabel,
            error: ntfyRes.error,
          },
        };
      }
    } catch (err) {
      if (!resolvedRecipient && !hasTelegram) {
        return {
          statusCode: 502,
          body: {
            ok: false,
            mode: "error",
            provider: "ntfy",
            status: "Mobile push network error",
            to: targetLabel,
            error: err instanceof Error ? err.message : "Network error reaching ntfy.sh",
          },
        };
      }
    }
  }

  // 2. Free Telegram Bot Push
  if (hasTelegram) {
    try {
      const tgRes = await sendViaTelegram(tgToken, tgChat, message);
      if (tgRes.ok) {
        freeDeliveries.push("Sent to Telegram");
        lastMessageId = tgRes.messageId;
      } else if (!resolvedRecipient && freeDeliveries.length === 0) {
        return {
          statusCode: 502,
          body: {
            ok: false,
            mode: "error",
            provider: "telegram",
            status: "Telegram failed",
            to: targetLabel,
            error: tgRes.error,
          },
        };
      }
    } catch (err) {
      if (!resolvedRecipient && freeDeliveries.length === 0) {
        return {
          statusCode: 502,
          body: {
            ok: false,
            mode: "error",
            provider: "telegram",
            status: "Telegram network error",
            to: targetLabel,
            error: err instanceof Error ? err.message : "Network error reaching Telegram API",
          },
        };
      }
    }
  }

  // 3. Twilio live carrier SMS (if configured)
  if (
    resolvedRecipient &&
    getEnv("TWILIO_ACCOUNT_SID") &&
    getEnv("TWILIO_AUTH_TOKEN") &&
    getEnv("TWILIO_FROM_NUMBER")
  ) {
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
          status: freeDeliveries.length
            ? `Sent via Twilio + ${freeDeliveries.join(" & ")}`
            : "Sent via Twilio",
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

  // 4. Fast2SMS live carrier SMS (if configured)
  if (resolvedRecipient && getEnv("FAST2SMS_API_KEY")) {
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
          status: freeDeliveries.length
            ? `Sent via Fast2SMS + ${freeDeliveries.join(" & ")}`
            : "Sent via Fast2SMS",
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

  // 5. Custom webhook URL (e.g. Android SMS Gateway app or custom server)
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
          to: targetLabel,
          error: "Webhook URL must start with http:// or https://.",
        },
      };
    }
    try {
      const result = await sendViaWebhook(webhookUrl, {
        to: resolvedRecipient || targetLabel,
        message,
        trigger,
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
            to: targetLabel,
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
          status: freeDeliveries.length
            ? `Sent via Webhook + ${freeDeliveries.join(" & ")}`
            : "Sent via Webhook",
          to: targetLabel,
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
          to: targetLabel,
          error: error instanceof Error ? error.message : "Network error reaching SMS webhook",
        },
      };
    }
  }

  // 6. If free mobile push (ntfy / Telegram) succeeded
  if (freeDeliveries.length > 0) {
    return {
      statusCode: 200,
      body: {
        ok: true,
        mode: "mobile-push",
        provider: ntfyTopic ? "ntfy" : "telegram",
        status: freeDeliveries.join(" + "),
        to: targetLabel,
        messageId: lastMessageId,
        deliveredAt,
      },
    };
  }

  // 7. Built-in GSM simulator fallback (works with zero external credentials)
  return {
    statusCode: 200,
    body: {
      ok: true,
      mode: "simulated",
      provider: "sim800l-gateway",
      status: "Dispatched (Backend GSM Simulator)",
      to: targetLabel,
      messageId: `gsm-${Date.now()}`,
      deliveredAt,
      note: "Add a free ntfy Mobile Topic or Telegram chat in SMS Alerts to get real alerts on your phone with zero cost.",
    },
  };
}
