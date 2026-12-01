import { createFileRoute } from "@tanstack/react-router";
import { Overview } from "@/features/monitoring/overview";
import { pageHead } from "@/features/monitoring/pages";
export const Route = createFileRoute("/")({
  head: () =>
    pageHead(
      "Overview",
      "Flow Defender municipal drainage monitoring prototype. Track simulated water levels, drain blockages, rainfall, and early flood warnings.",
    ),
  component: Overview,
});
