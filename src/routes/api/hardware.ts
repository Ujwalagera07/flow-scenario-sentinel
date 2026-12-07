import { createFileRoute } from "@tanstack/react-router";
import {
  fetchThingSpeakReading,
  getLatestHardwareState,
  ingestEsp32HardwareReading,
} from "@/lib/hardware-store";

export const Route = createFileRoute("/api/hardware")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const channelId = url.searchParams.get("channelId") ?? "";
        const apiKey = url.searchParams.get("apiKey") ?? "";

        if (channelId.trim()) {
          const ts = await fetchThingSpeakReading(channelId, apiKey);
          if (!ts.ok) {
            return Response.json({ ok: false, error: ts.error }, { status: 502 });
          }
          return Response.json(
            {
              ok: true,
              connected: true,
              latest: ts.payload,
              source: "thingspeak",
            },
            { status: 200 },
          );
        }

        return Response.json(getLatestHardwareState(), { status: 200 });
      },
      POST: async ({ request }) => {
        let body: Record<string, unknown>;
        try {
          body = (await request.json()) as Record<string, unknown>;
        } catch {
          return Response.json(
            { ok: false, error: "Request body must be valid JSON." },
            { status: 400 },
          );
        }

        const result = await ingestEsp32HardwareReading(body, {
          to: typeof body["to"] === "string" ? body["to"] : undefined,
          webhookUrl: typeof body["webhookUrl"] === "string" ? body["webhookUrl"] : undefined,
          deviceId: typeof body["deviceId"] === "string" ? body["deviceId"] : undefined,
        });
        return Response.json(result.body, { status: result.statusCode });
      },
    },
  },
});
