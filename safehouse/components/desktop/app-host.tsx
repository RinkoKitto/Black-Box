"use client";

import { useCallWindowOpen } from "@/features/phone-call/call-window";
import {
  Component,
  lazy,
  Suspense,
  type ComponentProps,
  type CSSProperties,
  type ErrorInfo,
  type ReactNode,
} from "react";
import { PhonePlaceholderApp } from "@/components/phone-placeholder-app";
import type { ResourceSubPage } from "@/components/phone-resources-app";
import type { ChatSession } from "@/lib/chat-storage";
import { getRegisteredApp, type AppNavigationParams } from "@/lib/core";
import { ICONS, type DesktopIconId, type IconId } from "@/lib/desktop-config";
import type { DesktopIconLayout } from "@/lib/desktop-layout-storage";
import type { ThemeProfile } from "@/lib/theme-types";
import type { WidgetInstance } from "@/lib/widget-types";

const PhoneThemeApp = lazy(() =>
  import("@/components/phone-theme-app").then((m) => ({ default: m.PhoneThemeApp })),
);
const PhoneSettingsApp = lazy(() =>
  import("@/components/phone-settings-app").then((m) => ({ default: m.PhoneSettingsApp })),
);
export const PhoneChatApp = lazy(() =>
  import("@/components/chat/phone-chat-app").then((m) => ({ default: m.PhoneChatApp })),
);
const PhoneResourcesApp = lazy(() =>
  import("@/components/phone-resources-app").then((m) => ({ default: m.PhoneResourcesApp })),
);
const PhoneRulesApp = lazy(() =>
  import("@/components/phone-rules-app").then((m) => ({ default: m.PhoneRulesApp })),
);

// ── App 页加载兜底 ──
// App 组件全部走 React.lazy 分包；chunk 加载失败或渲染期崩溃若没有边界会整树白屏，
// 用户只能重启。这里收口为可重试/可退出的错误卡片。
export class AppChunkBoundary extends Component<
  { onClose?: () => void; children: ReactNode },
  { error: string }
> {
  state = { error: "" };

  static getDerivedStateFromError(error: unknown): { error: string } {
    return { error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.warn("[Desktop] app render failed:", error, info.componentStack);
  }

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div
        style={{
          padding: 24,
          display: "flex",
          flexDirection: "column",
          gap: 12,
          alignItems: "center",
          justifyContent: "center",
          minHeight: "50%",
        }}
      >
        <span className="menu-label" style={{ fontWeight: 600 }}>
          页面加载失败
        </span>
        <span
          className="menu-desc"
          style={{ wordBreak: "break-all", opacity: 0.7, textAlign: "center" }}
        >
          {this.state.error}
        </span>
        <button className="ui-btn ui-btn-primary" onClick={() => this.setState({ error: "" })}>
          重试
        </button>
        {this.props.onClose && (
          <button className="ui-btn ui-btn-ghost" onClick={this.props.onClose}>
            返回桌面
          </button>
        )}
      </div>
    );
  }
}

export interface DesktopAppHostProps {
  activeApp: DesktopIconId | null;
  hasActiveIcon: boolean;
  activeAppParams?: AppNavigationParams;
  onCloseApp: () => void;
  onNotice: (msg: string | null) => void;
  // Chat props
  chatInitSessionId: string | null;
  onActiveChatSessionChange: (session: ChatSession | null) => void;
  // Theme props
  draftTheme: ThemeProfile;
  onDraftThemeChange: (profile: ThemeProfile) => void;
  onApplyTheme: ComponentProps<typeof PhoneThemeApp>["onApply"];
  widgets: WidgetInstance[];
  onDesktopThemeChange: ComponentProps<typeof PhoneThemeApp>["onDesktopThemeChange"];
  layout: DesktopIconLayout;
  wallpaperStyle: CSSProperties;
  // Resources props
  resourcesInitialPage: ResourceSubPage;
}

export function DesktopAppHost({
  activeApp,
  hasActiveIcon,
  activeAppParams,
  onCloseApp,
  onNotice,
  chatInitSessionId,
  onActiveChatSessionChange,
  draftTheme,
  onDraftThemeChange,
  onApplyTheme,
  widgets,
  onDesktopThemeChange,
  layout,
  wallpaperStyle,
  resourcesInitialPage,
}: DesktopAppHostProps) {
  const inCall = useCallWindowOpen();
  const renderBody = (): ReactNode => {
    if (!activeApp || !hasActiveIcon) return null;
    if (activeApp === "theme") {
      return (
        <PhoneThemeApp
          draft={draftTheme}
          onDraftChange={onDraftThemeChange}
          onApply={onApplyTheme}
          onClose={onCloseApp}
          onNotice={onNotice}
          widgets={widgets}
          onDesktopThemeChange={onDesktopThemeChange}
          pageIcons={layout}
          wallpaperStyle={wallpaperStyle}
        />
      );
    }

    if (activeApp === "settings") {
      return <PhoneSettingsApp onClose={onCloseApp} onNotice={onNotice} />;
    }

    if (activeApp === "resources") {
      return (
        <PhoneResourcesApp
          onClose={onCloseApp}
          onNotice={onNotice}
          initialPage={resourcesInitialPage}
        />
      );
    }

    if (activeApp === "worldbook_app") {
      return <PhoneRulesApp fixedTab="worldbook" onClose={onCloseApp} />;
    }

    if (activeApp === "presets_app") {
      return <PhoneRulesApp fixedTab="presets" onClose={onCloseApp} />;
    }

    if (activeApp === "regex_app") {
      return <PhoneRulesApp fixedTab="regex" onClose={onCloseApp} />;
    }

    const registeredApp = getRegisteredApp(activeApp);
    if (registeredApp) {
      const AppComponent = registeredApp.Component;
      return (
        <AppComponent
          onClose={onCloseApp}
          onNotice={onNotice}
          navigationParams={activeAppParams}
        />
      );
    }

    return activeApp in ICONS ? (
      <PhonePlaceholderApp icon={ICONS[activeApp as IconId]} onClose={onCloseApp} />
    ) : null;
  };

  return (
    <>
      {(activeApp === "chat" || inCall) && (
        <section className="phone-app-pane" style={activeApp === "chat" ? undefined : { display: "none" }}>
          <AppChunkBoundary onClose={onCloseApp}>
            <Suspense fallback={null}>
              <PhoneChatApp onClose={onCloseApp} initialSessionId={chatInitSessionId}
                onSessionChange={onActiveChatSessionChange} />
            </Suspense>
          </AppChunkBoundary>
        </section>
      )}
      {activeApp && activeApp !== "chat" && hasActiveIcon && (
        <section className="phone-app-pane">
          <AppChunkBoundary onClose={onCloseApp}>
            <Suspense fallback={null}>{renderBody()}</Suspense>
          </AppChunkBoundary>
        </section>
      )}
    </>
  );
}
