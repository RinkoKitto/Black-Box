"use client";

import { useCallback, useState, type ReactNode } from "react";
import { PageShell } from "./ui/page-shell";
import { SettingsContext } from "./phone-settings-app";
import { ToolboxSettings } from "./settings/toolbox-settings";

export function PhoneMcpApp({ onClose }: { onClose: () => void }) {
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

    return (
        <SettingsContext.Provider value={{ setSubpageTitle, setOverrideBack, setSubpageRightAction }}>
            <PageShell
                title={subpageTitle || "MCP 工具"}
                onBack={handleBack}
                rightAction={rightActions["toolbox"]}
            >
                <div
                    className="block min-h-full shrink-0 p-4 box-border"
                    style={{ paddingBottom: "calc(32px + env(safe-area-inset-bottom, 0px))" }}
                >
                    <ToolboxSettings />
                </div>
            </PageShell>
        </SettingsContext.Provider>
    );
}
