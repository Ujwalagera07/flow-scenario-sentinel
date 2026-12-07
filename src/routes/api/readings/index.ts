import { createFileRoute } from "@tanstack/react-router";
import { getStoredReadings, ingestEsp32HardwareReading } from "@/lib/hardware-store";

export const Route = createFileRoute("/api/readings/")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const deviceId = url.searchParams.get("deviceId") ?? undefined;
        const rawLimit = Number(url.searchParams.get("limit") ?? 50);
        const limit = Number.isFinite(rawLimit) ? rawLimit : 50;
        const data = await getStoredReadings({ deviceId, limit });
        return Response.json(data, { status: 200 });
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
          ntfyTopic: typeof body["ntfyTopic"] === "string" ? body["ntfyTopic"] : undefined,
          webhookUrl: typeof body["webhookUrl"] === "string" ? body["webhookUrl"] : undefined,
          deviceId: typeof body["deviceId"] === "string" ? body["deviceId"] : undefined,
        });
        return Response.json(result.body, { status: result.statusCode });
      },
    },
  },
});
