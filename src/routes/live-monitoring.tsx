import { createFileRoute } from "@tanstack/react-router";
import { LiveMonitoring, pageHead } from "@/features/monitoring/pages";
export const Route = createFileRoute("/live-monitoring")({
  head: () =>
    pageHead(
      "Live Monitoring",
      "Live simulated drain telemetry, rainfall and water-level rate-of-rise detection.",
    ),
  component: LiveMonitoring,
});
