import { createFileRoute } from "@tanstack/react-router";
import { getDeviceStatus } from "@/lib/hardware-store";

export const Route = createFileRoute("/api/device/status")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const deviceId = url.searchParams.get("deviceId") ?? undefined;
        const status = await getDeviceStatus(deviceId);
        return Response.json(status, { status: 200 });
      },
    },
  },
});
