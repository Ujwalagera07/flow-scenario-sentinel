import { createFileRoute } from "@tanstack/react-router";
import { Locations, pageHead } from "@/features/monitoring/pages";
export const Route = createFileRoute("/drain-locations")({
  head: () =>
    pageHead(
      "Drain Locations",
      "Explore illustrative sample drain locations and their latest sensor status.",
    ),
  component: Locations,
});
