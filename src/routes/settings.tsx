import { createFileRoute } from "@tanstack/react-router";
import { SettingsPage, pageHead } from "@/features/monitoring/pages";
export const Route = createFileRoute("/settings")({
  head: () =>
    pageHead(
      "Settings",
      "Configure demonstration drainage detection thresholds and simulation settings.",
    ),
  component: SettingsPage,
});
