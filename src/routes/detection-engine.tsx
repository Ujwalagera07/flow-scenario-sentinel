import { createFileRoute } from "@tanstack/react-router";
import { DetectionEngine, pageHead } from "@/features/monitoring/pages";
export const Route = createFileRoute("/detection-engine")({
  head: () =>
    pageHead(
      "Detection Engine",
      "Understand the rate-of-rise formula and configurable prototype classification rules.",
    ),
  component: DetectionEngine,
});
