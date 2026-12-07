import { QueryClient } from "@tanstack/react-query";
import { createRouter, rootRouteId } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";

import { routeTree } from "@/routeTree.gen";

// Match routes without running loaders or rendering: loaders may need a server or
// network the test run lacks, and jsdom never loads the stylesheets React waits on.
describe("App routing", () => {
  it("matches a page for / instead of falling back to not found", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });

    const matches = router.matchRoutes("/");

    expect(matches.at(-1)?.routeId).not.toBe(rootRouteId);
  });

  it("matches /sms-alerts route", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });

    const matches = router.matchRoutes("/sms-alerts");

    expect(matches.at(-1)?.routeId).toBe("/sms-alerts");
  });

  it("matches /esp32-simulator route", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });

    const matches = router.matchRoutes("/esp32-simulator");

    expect(matches.at(-1)?.routeId).toBe("/esp32-simulator");
  });

  it("matches ESP32 backend API routes", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });

    expect(router.matchRoutes("/api/readings").at(-1)?.routeId).toBe("/api/readings/");
    expect(router.matchRoutes("/api/readings/latest").at(-1)?.routeId).toBe("/api/readings/latest");
    expect(router.matchRoutes("/api/device/status").at(-1)?.routeId).toBe("/api/device/status");
  });
});
