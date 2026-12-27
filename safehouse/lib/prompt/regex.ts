import { matchesActiveTags } from "../content-tag-utils";
import { MacroEngine } from "../macro-engine";
import type { RegexConfig } from "../settings-types";

/** Context passed to the regex engine to control which rules fire. */
export type RegexContext = {
    isMarkdown?: boolean;    // true when rendering for display
    isPrompt?: boolean;      // true when assembling prompt
    isEdit?: boolean;        // true when user is editing a message
    depth?: number;          // message depth (0 = latest)
    activeTags?: string[];   // current app tags used for tag-scoped rule filtering
    history?: boolean;       // true when the block is a chat history message (historyOnly rules only fire here)
    macroEngine?: MacroEngine;  // for {{char}} etc. in findRegex & replaceString
};

/**
 * Parse a regex string like `/pattern/flags` into a RegExp.
 * Returns null if invalid. Does NOT force any flags — uses exactly what the user wrote.
 *
 * Compiled regexes are cached: the same findRegex string is applied to every chat
 * message on every render, and recompiling per call is one of the hottest costs
 * in the app. lastIndex is reset on every cache hit so g/y regexes stay stateless.
 */
const COMPILED_REGEX_CACHE_LIMIT = 512;
const compiledRegexCache = new Map<string, RegExp | null>();

function regexFromString(input: string): RegExp | null {
    const cached = compiledRegexCache.get(input);
    if (cached !== undefined) {
        if (cached) cached.lastIndex = 0;
        return cached;
    }
    let compiled: RegExp | null = null;
    try {
        const m = input.match(/(\/?)(.+)\1([a-z]*)/i);
        if (m) {
            if (m[3] && !/^(?!.*?(.).*?\1)[dgimsuyv]+$/.test(m[3])) {
                compiled = new RegExp(input);
            } else {
                compiled = new RegExp(m[2], m[3]);
            }
        }
    } catch {
        compiled = null;
    }
    if (compiledRegexCache.size >= COMPILED_REGEX_CACHE_LIMIT) compiledRegexCache.clear();
    compiledRegexCache.set(input, compiled);
    return compiled;
}

/** Shared cache for ad-hoc `new RegExp(source, flags)` calls (e.g. world-book keys). */
const ADHOC_REGEX_CACHE_LIMIT = 512;
const adhocRegexCache = new Map<string, RegExp>();

export function cachedRegExp(source: string, flags: string): RegExp | null {
    const key = `${flags}\x1f${source}`;
    const cached = adhocRegexCache.get(key);
    if (cached) {
        cached.lastIndex = 0;
        return cached;
    }
    try {
        const compiled = new RegExp(source, flags);
        if (adhocRegexCache.size >= ADHOC_REGEX_CACHE_LIMIT) adhocRegexCache.clear();
        adhocRegexCache.set(key, compiled);
        return compiled;
    } catch {
        return null;
    }
}

/** Escape special regex chars in a macro value so it can be embedded in a findRegex pattern. */
function sanitizeRegexMacro(x: string): string {
    if (!x || typeof x !== "string") return x;
    return x.replace(/[\n\r\t\v\f\0.^$*+?{}[\]\\/|()]/g, (s) => {
        switch (s) {
            case "\n": return "\\n";
            case "\r": return "\\r";
            case "\t": return "\\t";
            case "\v": return "\\v";
            case "\f": return "\\f";
            case "\0": return "\\0";
            default:   return "\\" + s;
        }
    });
}

/**
 * Remove trimStrings from a string (applied to each capture-group match).
 * macroEngine is used to expand macros inside each trimString before removal.
 */
function filterString(raw: string, trimStrings: string[] | undefined, macroEngine?: MacroEngine): string {
    if (!trimStrings || trimStrings.length === 0) return raw;
    let result = raw;
    for (const ts of trimStrings) {
        const expanded = macroEngine ? macroEngine.expand(ts) : ts;
        result = result.replaceAll(expanded, "");
    }
    return result;
}

/**
 * Run a single regex rule against a string.
 * Supports: {{match}}, $0-$N, $<name>, trimStrings, macro expansion in result.
 */
function runRegexRule(rule: import("../settings-types").RegexRule, text: string, macroEngine?: MacroEngine): string {
    if (!rule.findRegex || !text) return text;

    // --- optionally substitute macros inside the findRegex pattern ---
    let regexString = rule.findRegex;
    if (rule.substituteRegex && macroEngine) {
        if (rule.substituteRegex === 2) {
            // ESCAPED: expand each macro individually, then escape regex-special chars in the resolved value
            regexString = rule.findRegex.replace(/\{\{([^{}]*?)\}\}/gs, (_m, body: string) => {
                const wrapped = `{{${body}}}`;
                const resolved = macroEngine.expand(wrapped);
                if (resolved === wrapped) return resolved; // unresolved macro, leave as-is
                return sanitizeRegexMacro(resolved);
            });
        } else {
            // RAW: just expand macros directly
            regexString = macroEngine.expand(regexString);
        }
    }

    const findRegex = regexFromString(regexString);
    if (!findRegex) return text;

    // Reset lastIndex for global/sticky regexes
    if (findRegex.global || findRegex.sticky) {
        findRegex.lastIndex = 0;
    }

    const newString = text.replace(findRegex, function (...args: unknown[]) {
        // replace() appends offset, source and optional named groups after captures.
        const tail = args[args.length - 1];
        const groups = typeof tail === "object" && tail !== null ? tail as Record<string, string> : undefined;
        const captureEnd = args.length - (groups ? 3 : 2);
        // Bridge {{match}} → $0
        const replaceStr = (rule.replaceString || "").replace(/\{\{match\}\}/gi, "$0");

        // Custom group replacement: handle $0, $1...$N, $<name> with trimStrings
        const replaced = replaceStr.replace(
            /\$(\d+)|\$<([^>]+)>/g,
            (_: string, num?: string, groupName?: string) => {
                let match: string | undefined;
                if (num !== undefined) {
                    const index = Number(num);
                    if (index < captureEnd) match = args[index] as string | undefined;
                } else if (groupName && groups && Object.hasOwn(groups, groupName)) {
                    match = groups[groupName];
                }
                if (!match) return "";
                return filterString(match, rule.trimStrings, macroEngine);
            },
        );

        // Final macro substitution on the whole replacement result
        return macroEngine ? macroEngine.expand(replaced) : replaced;
    });

    return newString;
}

/**
 * Determine whether a rule should fire given the current context.
 * Applies rule filtering for display, prompt, edit, depth, and tag contexts.
 */
function shouldRunRule(
    rule: import("../settings-types").RegexRule,
    placement: number,
    ctx: RegexContext,
): boolean {
    if (rule.disabled) return false;
    if (!rule.placement?.includes(placement)) return false;
    if (!matchesActiveTags(rule.tags, ctx.activeTags ?? [])) return false;
    // historyOnly gate: only fire on chat history message blocks
    if (rule.historyOnly === true && ctx.history !== true) return false;

    // markdownOnly / promptOnly / default filtering
    const { isMarkdown = false, isPrompt = false, isEdit = false, depth } = ctx;
    const md = rule.markdownOnly === true;
    const po = rule.promptOnly === true;
    const fires =
        (md && isMarkdown) ||
        (po && isPrompt) ||
        (!md && !po && !isMarkdown && !isPrompt);
    if (!fires) return false;

    // runOnEdit gate
    if (isEdit && !rule.runOnEdit) return false;

    // depth filtering
    if (typeof depth === "number") {
        if (rule.minDepth != null && rule.minDepth >= -1 && depth < rule.minDepth) return false;
        if (rule.maxDepth != null && rule.maxDepth >= 0 && depth > rule.maxDepth) return false;
    }

    return true;
}

/** Apply regex rules that match a given placement + context. */
export function applyRegex(text: string, regexGroups: RegexConfig[], placement: number, ctx: RegexContext = {}): string {
    let result = text;
    for (const group of regexGroups) {
        for (const rule of group.rules) {
            if (!shouldRunRule(rule, placement, ctx)) continue;
            try {
                result = runRegexRule(rule, result, ctx.macroEngine);
            } catch {
                // Ignore bad regex rules safely
            }
        }
    }
    return result;
}

export function applyInputRegex(text: string, regexGroups: RegexConfig[], ctx?: RegexContext): string {
    return applyRegex(text, regexGroups, 1, { isPrompt: true, ...ctx });
}

/**
 * Test a single regex rule against input text (for the UI test panel).
 * Uses the same production engine so behaviour matches exactly.
 * Creates a dummy MacroEngine with placeholder names to test macro expansion.
 */
export function testRegexRule(
    rule: import("../settings-types").RegexRule,
    input: string,
): { output: string; matchCount: number; error?: string } {
    if (!rule.findRegex?.trim() || !input) return { output: input, matchCount: 0 };
    try {
        // Create a test MacroEngine so substituteRegex and macro replacement work in preview
        const testMacro = new MacroEngine("角色名", "用户名");

        // Resolve findRegex with macro substitution if enabled
        let resolvedFindRegex = rule.findRegex;
        if (rule.substituteRegex && rule.substituteRegex > 0) {
            if (rule.substituteRegex === 2) {
                resolvedFindRegex = rule.findRegex.replace(/\{\{([^{}]*?)\}\}/gs, (_m, body: string) => {
                    const wrapped = `{{${body}}}`;
                    const resolved = testMacro.expand(wrapped);
                    if (resolved === wrapped) return resolved;
                    return sanitizeRegexMacro(resolved);
                });
            } else {
                resolvedFindRegex = testMacro.expand(rule.findRegex);
            }
        }

        const findRegex = regexFromString(resolvedFindRegex);
        if (!findRegex) {
            return { output: input, matchCount: 0, error: "无法解析正则表达式" };
        }
        // Count matches first (need a global copy for matchAll)
        const globalCopy = new RegExp(findRegex.source, findRegex.flags.includes("g") ? findRegex.flags : findRegex.flags + "g");
        const matchCount = [...input.matchAll(globalCopy)].length;
        // Run the actual replacement through the production engine with macro support
        const output = runRegexRule(rule, input, testMacro);
        return { output, matchCount };
    } catch (e) {
        return { output: input, matchCount: 0, error: `正则语法错误：${(e as Error).message}` };
    }
}

export function applyOutputRegex(text: string, regexGroups: RegexConfig[], ctx?: RegexContext): string {
    return applyRegex(text, regexGroups, 2, ctx);
}

export function applyDisplayRegex(text: string, regexGroups: RegexConfig[], placement: 1 | 2 | 5 | 6 = 2, ctx?: RegexContext): string {
    return applyRegex(text, regexGroups, placement, { ...ctx, isMarkdown: true });
}

export function applyEditRegex(text: string, regexGroups: RegexConfig[], placement: 1 | 2 | 5 | 6 = 2, ctx?: RegexContext): string {
    return applyRegex(text, regexGroups, placement, { ...ctx, isEdit: true });
}
