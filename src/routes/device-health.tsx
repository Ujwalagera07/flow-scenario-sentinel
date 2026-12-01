import { createFileRoute } from "@tanstack/react-router";
import { DeviceHealth, pageHead } from "@/features/monitoring/pages";
export const Route = createFileRoute("/device-health")({
  head: () =>
    pageHead("Device Health", "Inspect simulated ESP32 controllers and drainage sensor health."),
  component: DeviceHealth,
});
