import { loadChatContacts, createOrGetSession, addChatContact } from "./chat-storage";
import { loadCharacters } from "./character-storage";
import { clearRequestsForCharacter, dispatchFriendRequestUpdated } from "./friend-request-storage";
import { isAbortError, throwIfAborted } from "./abort-utils";

// ── Types ──

export type ActionTag = {
    type: string;      // "朋友圈" | "评论" | "回复" | "消息" | "私信" | "群消息"
    actor?: string;    // character name performing the action (group chat multi-role)
    target?: string;   // quoted keyword (for content matching / group name)
    content: string;   // action body
    rawText?: string;  // original matched action block from the model output
};

export type ActionContext = {
    characterId: string;
    sessionId?: string;
    sourceEngine: "chat" | "moments" | "group_chat" | "followup";
    signal?: AbortSignal;
};

// ── Parser ──

const ACTION_TAGS = ["朋友圈", "群消息", "评论", "回复", "消息", "私信"] as const;

function normalizeActionQuotes(text: string): string {
    return text.replace(/[\u201C\u201D\u2018\u2019\u300C\u300D]/g, "\"");
}

function unwrapActionTarget(text: string): string {
    const trimmed = text.trim();
    if (trimmed.length >= 2 && trimmed.startsWith("\"") && trimmed.endsWith("\"")) {
        return trimmed.slice(1, -1).trim();
    }
    return trimmed;
}

function parseActionHeader(header: string): { actor?: string; type: string; target?: string } | null {
    let rest = normalizeActionQuotes(header).trim();
    let actor: string | undefined;

    const actorMatch = /^"([^"]+)"\s*([\s\S]*)$/.exec(rest);
    if (actorMatch) {
        const actorRest = actorMatch[2].trim();
        if (ACTION_TAGS.some(tag => actorRest.startsWith(tag))) {
            actor = actorMatch[1].trim();
            rest = actorRest;
        }
    }

    const type = ACTION_TAGS.find(tag => rest.startsWith(tag));
    if (!type) return null;

    const targetText = rest.slice(type.length).trim();
    const target = targetText ? unwrapActionTarget(targetText) : undefined;
    return { actor: actor || undefined, type, target };
}

function removeActionRanges(text: string, ranges: Array<{ start: number; end: number }>): string {
    if (ranges.length === 0) return text;

    let result = "";
    let cursor = 0;
    for (const range of ranges.sort((a, b) => a.start - b.start)) {
        result += text.slice(cursor, range.start);
        cursor = range.end;
    }
    result += text.slice(cursor);
    return result;
}

function collectActionBlocks(text: string, requireClosingTag: boolean): {
    actions: ActionTag[];
    ranges: Array<{ start: number; end: number }>;
} {
    const actions: ActionTag[] = [];
    const ranges: Array<{ start: number; end: number }> = [];
    const openTagPattern = /\[([^\]\n]+)\]/g;

    let match: RegExpExecArray | null;
    while ((match = openTagPattern.exec(text)) !== null) {
        const parsed = parseActionHeader(match[1]);
        if (!parsed) continue;

        const contentStart = openTagPattern.lastIndex;
        const closingTag = `[/${parsed.type}]`;
        const closingStart = text.indexOf(closingTag, contentStart);

        if (closingStart < 0) {
            if (requireClosingTag) continue;

            const content = text.slice(contentStart).trim();
            if (!content) continue;

            actions.push({ ...parsed, content, rawText: text.slice(match.index) });
            ranges.push({ start: match.index, end: text.length });
            break;
        }

        const end = closingStart + closingTag.length;
        const content = text.slice(contentStart, closingStart).trim();
        actions.push({ ...parsed, content, rawText: text.slice(match.index, end) });
        ranges.push({ start: match.index, end });
        openTagPattern.lastIndex = end;
    }

    return { actions, ranges };
}

/**
 * Extract action tags from LLM output text.
 * Returns the clean text (with all action tags stripped) and an array of parsed actions.
 *
 * Supported formats:
 *   [朋友圈]内容[/朋友圈]                     — single-person
 *   ["角色名"朋友圈]内容[/朋友圈]              — group (actor)
 *   [评论 "关键词"]内容[/评论]                  — single-person
 *   ["角色名"评论 "关键词"]内容[/评论]          — group (actor + target)
 *   [回复 "关键词"]内容[/回复]                  — single-person
 *   ["角色名"回复 "关键词"]内容[/回复]          — group (actor + target)
 *   [消息]内容[/消息]                          — single-person
 *   ["角色名"私信]内容[/私信]                  — group (actor)
 *   [群消息 "群名"]内容[/群消息]                — cross-context
 */
export function parseActionTags(text: string): {
    cleanText: string;
    actions: ActionTag[];
} {
    let cleanText = text;

    // Normalize smart/curly quotes to ASCII quotes for reliable matching.
    const normalized = normalizeActionQuotes(text);
    let { actions, ranges } = collectActionBlocks(normalized, true);

    if (actions.length > 0) {
        cleanText = removeActionRanges(normalized, ranges).trim();
    }

    // Fallback: open tag without closing tag (AI omitted [/TAG]) — take content to end of text
    if (actions.length === 0) {
        ({ actions, ranges } = collectActionBlocks(normalized, false));
        if (actions.length > 0) {
            cleanText = removeActionRanges(normalized, ranges).trim();
        }
    }

    // Strip action shells (AI hallucination cleanup)
    cleanText = stripEmptyActionShells(cleanText);

    return { cleanText, actions };
}

// ── Empty shell filter ──

/**
 * Tag names to filter when they appear as empty shells.
 * Add new action tag names here as features are added.
 */
const KNOWN_ACTION_TAGS = [
    // 中文方括号格式
    "朋友圈", "评论", "回复", "消息", "群消息", "私信",
    // XML 格式 (AI 偶尔幻觉输出)
    "action_chat_message", "action_moments_post",
    "action_comment", "action_reply",
    "optional_actions",
    // 群聊 XML 格式幻觉
    "group_chat_context", "group_chat_format",
    "group_chat_rich_actions", "action_group_chat_message",
    // 合并前旧标签名
    "chat_context", "chat_format", "chat_rich_actions", "chat_output_format",
    // 加好友
    "add_friend_prompt", "添加好友",
];

/**
 * Remove action tag shells from text.
 * - Empty bracket shells: [tag][/tag] or ["actor"tag][/tag]
 * - XML shells: <tag>...</tag> — stripped entirely (AI hallucination cleanup)
 */
export { stripEmptyActionShells as stripActionShells };

function stripEmptyActionShells(text: string): string {
    const names = KNOWN_ACTION_TAGS.join("|");
    // [tag][/tag] or ["actor"tag][/tag] — empty bracket shells
    const bracketPattern = new RegExp(`\\[(?:"[^"]*")?(${names})(?:\\s+"[^"]*")?\\]\\s*\\[\\/\\1\\]`, "g");
    // <tag>...</tag> — strip XML shells regardless of content (AI hallucination cleanup)
    const xmlPattern = new RegExp(`<(${names})>[\\s\\S]*?<\\/\\1>`, "g");
    return text
        .replace(bracketPattern, "")
        .replace(xmlPattern, "")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

// ── Dispatcher ──

/**
 * 兼容旧消息与私信标签的联系人、会话准备。已停用的跨应用派发不写入消息。
 * Fire-and-forget — errors are logged but don't propagate.
 */
export async function dispatchActions(
    actions: ActionTag[],
    context: ActionContext,
): Promise<void> {
    for (const action of actions) {
        try {
            throwIfAborted(context.signal);
            if (!action.content || (action.type !== "消息" && action.type !== "私信")) continue;
            const actor = resolveActorContext(action, context);
            if (!actor) continue;
            ensureCharacterChatContact(actor.characterId);
            createOrGetSession(actor.characterId);
        } catch (err) {
            if (isAbortError(err)) return;
            console.warn(`[ActionParser] Failed to dispatch action "${action.type}":`, err);
        }
    }
}

/**
 * If the action has an actor name (group multi-role), resolve the character ID.
 * Returns null to skip the action if actor not found.
 */
function resolveActorContext(action: ActionTag, context: ActionContext): ActionContext | null {
    if (!action.actor) return context;
    const chars = loadCharacters();
    const found = chars.find(c => c.name === action.actor);
    if (!found) {
        console.warn(`[ActionParser] Actor "${action.actor}" not found, skipping action`);
        return null;
    }
    return { ...context, characterId: found.id };
}

// ── Action Handlers ──

function ensureCharacterChatContact(characterId: string): void {
    const exists = loadChatContacts().some(contact => contact.characterId === characterId);
    if (exists) return;
    const characterExists = loadCharacters().some(character => character.id === characterId);
    if (!characterExists) return;
    addChatContact(characterId);
    clearRequestsForCharacter(characterId);
    dispatchFriendRequestUpdated();
}
