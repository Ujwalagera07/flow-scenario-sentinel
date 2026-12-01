import { createFileRoute } from "@tanstack/react-router";
import { Simulator, pageHead } from "@/features/monitoring/pages";
export const Route = createFileRoute("/simulator")({
  head: () =>
    pageHead(
      "Prototype Simulator",
      "Test Flow Defender with eight interactive drainage scenarios and manual sensor inputs.",
    ),
  component: Simulator,
});
