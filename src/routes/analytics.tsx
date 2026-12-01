import { createFileRoute } from "@tanstack/react-router";
import { Analytics, pageHead } from "@/features/monitoring/pages";
export const Route = createFileRoute("/analytics")({
  head: () =>
    pageHead(
      "Analytics & Reports",
      "Analyze simulated drainage trends, rainfall correlation and download CSV reports.",
    ),
  component: Analytics,
});
