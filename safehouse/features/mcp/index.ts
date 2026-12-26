// features/mcp/index.ts
// Pluggable entry for the MCP Tools App (`defineApp`).

import { lazy, type ComponentType } from "react";
import { defineApp, type SafehouseAppHostProps } from "@/lib/core/app-registry";

export const mcpToolsApp = defineApp({
  id: "mcp_tools",
  label: "MCP 工具",
  Component: lazy(() =>
    import("@/components/phone-mcp-app").then((m) => ({ default: m.PhoneMcpApp })),
  ) as ComponentType<SafehouseAppHostProps>,
});
