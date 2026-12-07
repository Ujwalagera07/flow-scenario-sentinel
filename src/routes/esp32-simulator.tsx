import { createFileRoute } from "@tanstack/react-router";
import { Esp32SimulatorPage } from "@/features/monitoring/esp32-simulator";
import { pageHead } from "@/features/monitoring/pages";

export const Route = createFileRoute("/esp32-simulator")({
  head: () =>
    pageHead(
      "ESP32 Simulation",
      "Simulate the 30-pin ESP32 .ino sketch, observe Green/Yellow/Red LEDs, buzzer patterns, 10 cm pipe depth, and trigger SMS alerts.",
    ),
  component: Esp32SimulatorPage,
});
