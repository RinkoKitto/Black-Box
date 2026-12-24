"use client";

import { useEffect, useState } from "react";

const BOOT_SPLASH_STYLE_KEY = "safehouse_boot_splash_style_v1";
export const BOOT_SPLASH_PREVIEW_EVENT = "safehouse-preview-boot-splash";

export type BootSplashStyle = "tactical" | "classic" | "off";

export function getBootSplashStyle(): BootSplashStyle {
  if (typeof window === "undefined") return "tactical";
  const raw = window.localStorage.getItem(BOOT_SPLASH_STYLE_KEY);
  if (raw === "classic" || raw === "off" || raw === "tactical") return raw;
  return "tactical";
}

export function setBootSplashStyle(style: BootSplashStyle): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(BOOT_SPLASH_STYLE_KEY, style);
}

export function isBootSplashEnabled(): boolean {
  return getBootSplashStyle() !== "off";
}

export function triggerBootSplashPreview(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(BOOT_SPLASH_PREVIEW_EVENT));
}

const TARGET_TITLE = "SAFEHOUSE";
const CIPHER_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/#*";

const BOOT_STEPS = [
  { at: 260, label: "ENCRYPTED LINK ESTABLISHED" },
  { at: 780, label: "BLACK BOX MEMORY ONLINE" },
  { at: 1320, label: "WELCOME BACK, OPERATOR" },
];

export function SafehouseBootSplash({
  ready,
  onDone,
}: {
  ready: boolean;
  onDone: () => void;
}) {
  const [titleText, setTitleText] = useState("#########");
  const [visibleSteps, setVisibleSteps] = useState(0);
  const [progress, setProgress] = useState(8);
  const [exiting, setExiting] = useState(false);

  // Cipher scramble decode into "SAFEHOUSE"
  useEffect(() => {
    let frame = 0;
    const totalFrames = 14;
    const timer = setInterval(() => {
      frame += 1;
      const lockedCount = Math.floor((frame / totalFrames) * TARGET_TITLE.length);
      let next = "";
      for (let i = 0; i < TARGET_TITLE.length; i += 1) {
        if (i < lockedCount) {
          next += TARGET_TITLE[i];
        } else {
          next += CIPHER_CHARS[(frame * 7 + i * 13) % CIPHER_CHARS.length];
        }
      }
      setTitleText(next);
      if (frame >= totalFrames) {
        setTitleText(TARGET_TITLE);
        clearInterval(timer);
      }
    }, 36);
    return () => clearInterval(timer);
  }, []);

  // Sequential tactical boot lines + progress bar
  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    BOOT_STEPS.forEach((step, idx) => {
      timers.push(setTimeout(() => setVisibleSteps(idx + 1), step.at));
    });
    timers.push(setTimeout(() => setProgress(42), 200));
    timers.push(setTimeout(() => setProgress(78), 820));
    timers.push(setTimeout(() => setProgress(100), 1450));
    return () => timers.forEach(clearTimeout);
  }, []);

  // Auto-dismiss cleanly once both animation (~2.0s) and hydration (ready) complete
  useEffect(() => {
    if (!ready) return;
    const fadeTimer = setTimeout(() => setExiting(true), 1950);
    const doneTimer = setTimeout(() => onDone(), 2320);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(doneTimer);
    };
  }, [ready, onDone]);

  const handleSkip = () => {
    if (!ready) return;
    setExiting(true);
    setTimeout(() => onDone(), 220);
  };

  return (
    <div
      onClick={handleSkip}
      role="button"
      tabIndex={0}
      aria-label="Safehouse 开机动画，点击可跳过"
      className="relative w-full h-full overflow-hidden select-none flex flex-col justify-between px-6 py-8 cursor-pointer"
      style={{
        background:
          "radial-gradient(circle at 50% 38%, rgba(30, 48, 42, 0.55) 0%, rgba(12, 16, 20, 0.98) 62%, #080a0d 100%)",
        color: "#e6ece8",
        opacity: exiting ? 0 : 1,
        transform: exiting ? "scale(1.03)" : "scale(1)",
        transition: "opacity 360ms ease, transform 360ms ease",
      }}
    >
      {/* Subtle tactical grid background */}
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.07]"
        style={{
          backgroundImage:
            "linear-gradient(to right, #94c9b2 1px, transparent 1px), linear-gradient(to bottom, #94c9b2 1px, transparent 1px)",
          backgroundSize: "28px 28px",
        }}
      />

      {/* Animated scanline sweep */}
      <div
        className="pointer-events-none absolute left-0 right-0 h-24 opacity-20"
        style={{
          background:
            "linear-gradient(180deg, transparent 0%, rgba(110, 231, 183, 0.35) 50%, transparent 100%)",
          animation: "safehouseScanline 2.2s linear infinite",
        }}
      />

      {/* Top tactical header */}
      <div className="relative z-10 flex items-center justify-between text-[10px] font-mono tracking-[0.18em] text-emerald-200/70">
        <span>SECURE // CH-141</span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
          SIGNAL LOCKED
        </span>
      </div>

      {/* Center Emblem + Title */}
      <div className="relative z-10 flex flex-col items-center text-center my-auto">
        <div className="relative w-24 h-24 flex items-center justify-center mb-6">
          {/* Outer pulse ring */}
          <div
            className="absolute inset-0 rounded-full border border-emerald-400/25"
            style={{ animation: "safehousePulseRing 2s ease-out infinite" }}
          />
          <div className="absolute inset-2 rounded-full border border-emerald-300/20" />
          {/* Safehouse Shield Emblem */}
          <svg
            viewBox="0 0 64 64"
            className="w-12 h-12 text-emerald-300 drop-shadow-[0_0_12px_rgba(110,231,183,0.45)]"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M32 7 L52 15 V31 C52 44.5 43.2 53.5 32 58 C20.8 53.5 12 44.5 12 31 V15 Z" />
            <path d="M23 31 L32 23 L41 31" />
            <path d="M26 30 V41 H38 V30" />
            <circle cx="32" cy="35" r="2" fill="currentColor" stroke="none" />
          </svg>
        </div>

        <div className="font-mono text-[26px] font-bold tracking-[0.28em] text-white drop-shadow-[0_0_16px_rgba(110,231,183,0.22)]">
          {titleText}
        </div>
        <div className="mt-1.5 text-[12px] tracking-[0.55em] text-emerald-200/70 pl-[0.55em]">
          安全屋
        </div>

        {/* Boot sequence readout */}
        <div className="mt-8 w-full max-w-[260px] space-y-1.5 text-left font-mono text-[10.5px]">
          {BOOT_STEPS.map((step, idx) => {
            const shown = idx < visibleSteps;
            return (
              <div
                key={step.label}
                className="flex items-center gap-2 transition-all duration-300"
                style={{
                  opacity: shown ? 1 : 0,
                  transform: shown ? "translateY(0)" : "translateY(4px)",
                }}
              >
                <span className="text-emerald-400 shrink-0">[OK]</span>
                <span className="text-neutral-300/90 tracking-wider truncate">{step.label}</span>
              </div>
            );
          })}
        </div>

        {/* Sleek progress bar */}
        <div className="mt-5 w-full max-w-[260px]">
          <div className="h-[3px] w-full rounded-full bg-white/10 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald-400 via-teal-300 to-emerald-200 transition-all duration-500 ease-out"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      </div>

      {/* Bottom hint */}
      <div className="relative z-10 text-center font-mono text-[10px] tracking-[0.16em] text-neutral-400/75">
        {ready ? "轻触任意处跳过" : "INITIALIZING LOCAL VAULT..."}
      </div>

      <style>{`
        @keyframes safehouseScanline {
          0% { transform: translateY(-100%); }
          100% { transform: translateY(650%); }
        }
        @keyframes safehousePulseRing {
          0% { transform: scale(0.88); opacity: 0.7; }
          100% { transform: scale(1.24); opacity: 0; }
        }
      `}</style>
    </div>
  );
}
