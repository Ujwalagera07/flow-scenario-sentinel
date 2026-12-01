import { createFileRoute } from "@tanstack/react-router";
import { Alerts, pageHead } from "@/features/monitoring/pages";
export const Route = createFileRoute("/alerts")({
  head: () =>
    pageHead(
      "Alert Center",
      "Manage simulated flood warnings, drain blockage alerts and sensor faults.",
    ),
  component: Alerts,
});
