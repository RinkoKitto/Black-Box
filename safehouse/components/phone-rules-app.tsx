"use client";

import { useCallback, useState, type ReactNode } from "react";
import { Globe, Fingerprint, Database } from "lucide-react";
import { PageShell } from "./ui/page-shell";
import { AppStyleInjector } from "./ui/app-style-drawer";
import { SettingsContext } from "./phone-settings-app";
import { WorldBookManager } from "./settings/worldbook-manager";
import { PresetManager } from "./settings/preset-manager";
import { RegexManager } from "./settings/regex-manager";

type RulesTab = "worldbook" | "presets" | "regex";

const TABS: Array<{ key: RulesTab; label: string; icon: typeof Globe }> = [
    { key: "worldbook", label: "世界书", icon: Globe },
    { key: "presets", label: "预设", icon: Fingerprint },
    { key: "regex", label: "正则", icon: Database },
];

export function PhoneRulesApp({ onClose, fixedTab }: { onClose: () => void; fixedTab?: RulesTab }) {
    const [activeTab, setActiveTab] = useState<RulesTab>(fixedTab ?? "worldbook");
    const [subpageTitle, setSubpageTitle] = useState<string | null>(null);
    const [overrideBack, setOverrideBack] = useState<(() => void) | null>(null);
    const [rightActions, setRightActions] = useState<Record<string, ReactNode>>({});

    const setSubpageRightAction = useCallback((page: string, action: ReactNode | null) => {
        setRightActions(prev => {
            if (action === null) {
                const next = { ...prev };
                delete next[page];
                return next;
            }
            return { ...prev, [page]: action };
        });
    }, []);

    const handleBack = () => {
        if (overrideBack) {
            overrideBack();
        } else {
            onClose();
        }
    };

    const currentLabel = TABS.find(t => t.key === activeTab)?.label ?? "设定";

    return (
        <SettingsContext.Provider value={{ setSubpageTitle, setOverrideBack, setSubpageRightAction }}>
            <div data-app-style="worldbook" className="w-full h-full flex flex-col">
            <AppStyleInjector appId="worldbook" />
            <PageShell
                title={subpageTitle || (fixedTab ? currentLabel : `设定 · ${currentLabel}`)}
                onBack={handleBack}
                rightAction={rightActions[activeTab]}
            >
                {/* 顶部三标签切换栏（独立入口模式下隐藏） */}
                {!fixedTab && !overrideBack && (
                    <div
                        style={{
                            display: "flex",
                            gap: 8,
                            padding: "10px 16px 4px",
                            flexShrink: 0,
                        }}
                    >
                        {TABS.map(tab => {
                            const Icon = tab.icon;
                            const active = activeTab === tab.key;
                            return (
                                <button
                                    key={tab.key}
                                    type="button"
                                    onClick={() => {
                                        setActiveTab(tab.key);
                                        setSubpageTitle(null);
                                        setOverrideBack(null);
                                    }}
                                    style={{
                                        flex: 1,
                                        display: "inline-flex",
                                        alignItems: "center",
                                        justifyContent: "center",
                                        gap: 6,
                                        padding: "8px 10px",
                                        borderRadius: 14,
                                        fontSize: 13,
                                        fontWeight: active ? 600 : 500,
                                        border: "1px solid var(--border-subtle, rgba(0,0,0,0.08))",
                                        background: active
                                            ? "var(--text-primary, #111)"
                                            : "var(--surface-glass, rgba(255,255,255,0.68))",
                                        color: active ? "var(--surface-primary, #fff)" : "var(--text-primary)",
                                        cursor: "pointer",
                                    }}
                                >
                                    <Icon size={15} />
                                    <span>{tab.label}</span>
                                </button>
                            );
                        })}
                    </div>
                )}

                <div
                    className="block min-h-full shrink-0 p-4 box-border"
                    style={{ paddingBottom: "calc(32px + env(safe-area-inset-bottom, 0px))" }}
                >
                    {activeTab === "worldbook" && <WorldBookManager isActive />}
                    {activeTab === "presets" && <PresetManager isActive />}
                    {activeTab === "regex" && <RegexManager isActive />}
                </div>
            </PageShell>
            </div>
        </SettingsContext.Provider>
    );
}
