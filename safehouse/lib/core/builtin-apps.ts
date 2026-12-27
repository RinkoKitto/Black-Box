// lib/core/builtin-apps.ts
// Single registration entry for all built-in Safehouse feature modules and system tools.
// Every App lives under `features/<name>/` and declares its UI, read-only chatContext, and AI tools via `defineApp`.
// To delete any App: delete its folder under `features/` and remove its 1 registration line here.

import { workshop } from "@/features/workshop";
import { meet, worlds } from "@/features/stories";
import { reader } from "@/features/reader";
import { linkTool } from "@/features/group-chat/links";
import { registerToolHandler } from "./tool-registry";
import { musicApp } from "@/features/music";
import { calendarApp } from "@/features/calendar";
import { healthApp } from "@/features/health";
import { cinemaApp } from "@/features/cinema";
import { charactersApp } from "@/features/characters";
import { mcpToolsApp } from "@/features/mcp";
import { botPhone } from "@/features/bot-phone";
import { coupleSpaceApp } from "@/features/couple-space";
import { registerMemoryFeatureTools } from "@/features/memory/tools";
import { registerSystemTools } from "@/lib/tools/system-tools";

let registered = false;

export function ensureBuiltinAppsRegistered(): void {
  if (registered) return;
  registered = true;

  // Pluggable App feature modules (UI + read-only Chat Context + AI Tools)
  musicApp.register();
  calendarApp.register();
  healthApp.register();
  cinemaApp.register();
  reader.register();
  meet.register();
  worlds.register();
  workshop.register();
  charactersApp.register();
  mcpToolsApp.register();
  coupleSpaceApp.register();
  botPhone.register();

  // Pluggable core AI tool modules (Memory + System utilities)
  registerMemoryFeatureTools();
  registerSystemTools();
  registerToolHandler(linkTool);
}
