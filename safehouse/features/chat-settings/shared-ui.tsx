"use client";

// features/chat-settings/shared-ui.tsx — 聊天设定通用卡片与控件

import type { ReactNode } from "react";
import { ChevronRight, GripVertical, Minus, Plus } from "lucide-react";

export function SettingCard({
    title,
    subtitle,
    collapsed,
    onToggleCollapse,
    children,
}: {
    title?: string;
    subtitle?: string;
    collapsed?: boolean;
    onToggleCollapse?: () => void;
    children: ReactNode;
}) {
    return (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-[0_1px_4px_rgba(15,23,42,0.03)] overflow-hidden">
            {title && (
                <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
                    <div className="min-w-0">
                        <div className="text-[14px] font-semibold text-slate-800">{title}</div>
                        {subtitle && <div className="text-[11px] text-slate-400 mt-0.5">{subtitle}</div>}
                    </div>
                    {onToggleCollapse && (
                        <button
                            type="button"
                            onClick={onToggleCollapse}
                            className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-slate-500 flex items-center justify-center transition-colors"
                            title={collapsed ? "展开" : "折叠"}
                        >
                            {collapsed ? <Plus className="w-3.5 h-3.5" /> : <Minus className="w-3.5 h-3.5" />}
                        </button>
                    )}
                </div>
            )}
            {!collapsed && <div className="divide-y divide-slate-100">{children}</div>}
        </div>
    );
}

export function SwitchPill({
    checked,
    onChange,
    disabled,
}: {
    checked: boolean;
    onChange: (next: boolean) => void;
    disabled?: boolean;
}) {
    return (
        <button
            type="button"
            role="switch"
            aria-checked={checked}
            disabled={disabled}
            onClick={(e) => {
                e.stopPropagation();
                if (!disabled) onChange(!checked);
            }}
            className={`relative inline-flex h-[26px] w-[46px] shrink-0 items-center rounded-full transition-colors ${
                checked ? "bg-slate-900" : "bg-slate-200"
            } ${disabled ? "opacity-45 cursor-not-allowed" : "cursor-pointer"}`}
        >
            <span
                className={`inline-block h-[22px] w-[22px] transform rounded-full bg-white shadow transition-transform ${
                    checked ? "translate-x-[22px]" : "translate-x-[2px]"
                }`}
            />
        </button>
    );
}

export function SettingSwitchRow({
    label,
    desc,
    checked,
    onChange,
    badge,
}: {
    label: string;
    desc?: string;
    checked: boolean;
    onChange: (next: boolean) => void;
    badge?: string;
}) {
    return (
        <div className="flex items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                    <span className="text-[13.5px] font-medium text-slate-800">{label}</span>
                    {badge && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-500 font-medium">
                            {badge}
                        </span>
                    )}
                </div>
                {desc && <p className="text-[11.5px] text-slate-400 leading-relaxed mt-0.5">{desc}</p>}
            </div>
            <SwitchPill checked={checked} onChange={onChange} />
        </div>
    );
}

export function SettingNavRow({
    label,
    desc,
    value,
    onClick,
    badge,
}: {
    label: string;
    desc?: string;
    value?: string;
    onClick: () => void;
    badge?: string;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left hover:bg-slate-50/80 active:bg-slate-100/70 transition-colors"
        >
            <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                    <span className="text-[13.5px] font-medium text-slate-800">{label}</span>
                    {badge && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-blue-50 text-[#576b95] font-medium">
                            {badge}
                        </span>
                    )}
                </div>
                {desc && <p className="text-[11.5px] text-slate-400 leading-relaxed mt-0.5">{desc}</p>}
            </div>
            <div className="flex items-center gap-1 shrink-0">
                {value && <span className="text-[12.5px] text-slate-400 max-w-[130px] truncate">{value}</span>}
                <ChevronRight className="w-4 h-4 text-slate-300" />
            </div>
        </button>
    );
}

export function SettingSliderRow({
    label,
    desc,
    value,
    min,
    max,
    step,
    displayValue,
    onChange,
    onReset,
}: {
    label: string;
    desc?: string;
    value: number;
    min: number;
    max: number;
    step: number;
    displayValue: string;
    onChange: (next: number) => void;
    onReset?: () => void;
}) {
    return (
        <div className="px-4 py-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-slate-700">{label}</span>
                <div className="flex items-center gap-2">
                    <span className="text-[12.5px] font-mono text-slate-600">{displayValue}</span>
                    {onReset && (
                        <button type="button" onClick={onReset} className="text-[11px] text-[#576b95] hover:underline">
                            重置
                        </button>
                    )}
                </div>
            </div>
            <input
                type="range"
                min={min}
                max={max}
                step={step}
                value={value}
                onChange={(e) => onChange(Number(e.target.value))}
                className="w-full accent-[#576b95] h-1.5 bg-slate-200 rounded-lg cursor-pointer"
            />
            {desc && <p className="text-[11px] text-slate-400 leading-relaxed">{desc}</p>}
        </div>
    );
}

export function CategoryListRow({
    title,
    subtitle,
    quickToggle,
    onQuickToggle,
    onOpen,
    onMoveUp,
    onMoveDown,
    canMoveUp,
    canMoveDown,
    badge,
}: {
    title: string;
    subtitle?: string;
    quickToggle?: boolean;
    onQuickToggle?: (next: boolean) => void;
    onOpen: () => void;
    onMoveUp?: () => void;
    onMoveDown?: () => void;
    canMoveUp?: boolean;
    canMoveDown?: boolean;
    badge?: string;
}) {
    return (
        <div
            onClick={onOpen}
            className="flex items-center justify-between gap-2 px-4 py-3.5 bg-white hover:bg-slate-50/90 active:bg-slate-100/80 cursor-pointer transition-colors"
        >
            <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                    <span className="text-[14px] font-medium text-slate-800 truncate">{title}</span>
                    {badge && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 shrink-0">
                            {badge}
                        </span>
                    )}
                </div>
                {subtitle && <div className="text-[11.5px] text-slate-400 truncate mt-0.5">{subtitle}</div>}
            </div>
            <div className="flex items-center gap-2 shrink-0">
                {typeof quickToggle === "boolean" && onQuickToggle && (
                    <SwitchPill checked={quickToggle} onChange={onQuickToggle} />
                )}
                {(onMoveUp || onMoveDown) && (
                    <div
                        className="flex items-center gap-0.5 text-slate-300"
                        onClick={(e) => e.stopPropagation()}
                        title="调整分组顺序"
                    >
                        <button
                            type="button"
                            disabled={!canMoveUp}
                            onClick={onMoveUp}
                            className="px-1 py-0.5 text-[11px] rounded hover:bg-slate-100 hover:text-slate-600 disabled:opacity-25"
                            aria-label="上移"
                        >
                            ↑
                        </button>
                        <GripVertical className="w-3.5 h-3.5 text-slate-300" />
                        <button
                            type="button"
                            disabled={!canMoveDown}
                            onClick={onMoveDown}
                            className="px-1 py-0.5 text-[11px] rounded hover:bg-slate-100 hover:text-slate-600 disabled:opacity-25"
                            aria-label="下移"
                        >
                            ↓
                        </button>
                    </div>
                )}
                <ChevronRight className="w-4 h-4 text-slate-300" />
            </div>
        </div>
    );
}
