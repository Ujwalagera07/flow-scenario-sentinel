import { createFileRoute } from "@tanstack/react-router";
import { getLatestReading } from "@/lib/hardware-store";

export const Route = createFileRoute("/api/readings/latest")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const deviceId = url.searchParams.get("deviceId") ?? undefined;
        const data = await getLatestReading(deviceId);
        return Response.json(data, { status: 200 });
      },
    },
  },
});
