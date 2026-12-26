"use client";

export const CHAT_FALLBACK_AVATAR_SRC = "/images/default-moment-avatar.webp";

function getAvatarInitial(name?: string): string {
    const trimmed = (name || "").trim();
    if (!trimmed) return "?";
    const first = Array.from(trimmed)[0] || "?";
    return /[a-z]/i.test(first) ? first.toUpperCase() : first;
}

export function ChatFallbackAvatar({
    name,
    alt = "",
    className = "",
}: {
    name?: string;
    alt?: string;
    className?: string;
}) {
    const initial = getAvatarInitial(name || alt);
    return (
        <div
            role="img"
            aria-label={alt || name || "默认头像"}
            style={{ containerType: "inline-size" }}
            className={`feed-default-avatar w-full h-full bg-[#d8dce3] text-[#4f5d75] font-medium flex items-center justify-center select-none ${className}`.trim()}
        >
            <span style={{ fontSize: "clamp(9px, 44cqi, 36px)", lineHeight: 1 }}>
                {initial}
            </span>
        </div>
    );
}
