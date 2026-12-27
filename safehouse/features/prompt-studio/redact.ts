// Clone before retaining anything. Never pass transport URLs or headers to this function.
const sensitive = /^(?:authorization|proxy-authorization|cookie|set-cookie|(?:x[-_])?(?:goog[-_])?api[-_]?key|(?:access|refresh|id|auth|bearer)?[-_]?token|password|secret|client[-_]?secret|reasoning(?:_content|_details)?|openRouterReasoningDetails|thinking|thought_signature|thoughtSignature|signature)$/i;

export function redact<T>(input: T, key = ""): T {
    const mask = (text: string) => {
        const safe = key ? text.split(key).join("[已隐藏]") : text;
        return safe
            .replace(/(https?:\/\/)[^/\s@]+:[^/\s@]+@/gi, "$1[已隐藏]@")
            .replace(/(?:^|\n)(?:authorization|proxy-authorization|cookie|set-cookie)\s*:[^\n]*/gi, "\n[已隐藏]")
            .replace(/\b(?:Bearer|Basic)\s+[^\s"',}]+/gi, "[已隐藏]")
            .replace(/((?:authorization|(?:x-)?api[_-]?key|(?:access|refresh|auth|id)?[_-]?token|password|secret|[?&]key|signature)["']?\s*[:=]\s*["']?)[^"'\s&,}]+/gi, "$1[已隐藏]")
            .replace(/\b(?:sk-[\w-]{10,}|AIza[\w-]{20,}|eyJ[\w-]+\.[\w-]+\.[\w-]+)/g, "[已隐藏]");
    };
    return JSON.parse(JSON.stringify(input, (name, value) => {
        if (sensitive.test(name)) return "[已隐藏]";
        if (typeof value !== "string") return value;
        if (/^data:[^,]+;base64,/i.test(value) || (name === "data" && value.length > 1024)) return "[媒体已省略]";
        if (/^\s*[{\[]/.test(value) && /token|secret|password|authorization|api[_-]?key|reasoning|signature/i.test(value)) {
            try { return JSON.stringify(redact(JSON.parse(value), key)); }
            catch { /* Free text, including incomplete JSON, still passes through mask. */ }
        }
        return mask(value);
    }));
}
