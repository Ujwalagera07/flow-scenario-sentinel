import { createFileRoute } from "@tanstack/react-router";
import { pageHead } from "@/features/monitoring/pages";
import { SmsAlertsPage } from "@/features/monitoring/sms-alerts";

export const Route = createFileRoute("/sms-alerts")({
  head: () =>
    pageHead(
      "SMS Alerts",
      "Configure user mobile number, hardware output SMS previews, heavy rain & blockage triggers, and 4-hour periodic SMS updates.",
    ),
  component: SmsAlertsPage,
});
