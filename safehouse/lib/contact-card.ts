// lib/contact-card.ts
// 「推荐联系人」名片的解析辅助：名字 → 推荐人同世界角色的实时解析、
// 好友状态、生成档案所需的聊天语境摘录。
// 名片消息只存名字（contactCardName），渲染时实时解析——这样未建档的
// 名片在用户现场生成档案后，所有同名旧名片自动变为可添加状态。

import { loadCharacters, saveCharacters } from "./character-storage";
import { addChatContact, loadChatContacts } from "./chat-storage";
import { loadCharacterWorldGroups, saveCharacterWorldGroups } from "./character-world-storage";
import type { Character } from "./character-types";

export function normalizeContactName(name: string): string {
    return name.normalize("NFKC").replace(/\s+/g, "").toLowerCase();
}

export type ResolvedContactCard = {
    /** 同世界按名匹配到的角色；null = 未建档 */
    character: Character | null;
    /** 已是用户好友（在联系人列表里） */
    isContact: boolean;
};

/** 按推荐人所在世界解析名片名字（别的世界允许同名，不跨界匹配）。 */
export function resolveContactCard(recommenderCharacterId: string, contactName: string): ResolvedContactCard {
    const normalized = normalizeContactName(contactName);
    if (!normalized) return { character: null, isContact: false };

    const characters = loadCharacters();
    const group = loadCharacterWorldGroups().find(g => g.memberIds.includes(recommenderCharacterId));
    const memberIds = new Set(group?.memberIds ?? []);
    const character = characters.find(c =>
        (memberIds.size === 0 || memberIds.has(c.id) || c.boundCharacterId === recommenderCharacterId)
        && normalizeContactName(c.name || "") === normalized
    ) ?? null;

    if (!character) return { character: null, isContact: false };
    const isContact = loadChatContacts().some(contact => contact.characterId === character.id);
    return { character, isContact };
}

/** 根据聊天名片自动在推荐人名下建档一个 NPC 角色卡并加为好友（已存在则直接复用） */
export function createNpcFromContactCard(params: {
    recommenderCharacterId: string;
    contactName: string;
    intro?: string;
}): Character | null {
    const cleanName = params.contactName.trim().slice(0, 40);
    if (!params.recommenderCharacterId || !cleanName) return null;

    const resolved = resolveContactCard(params.recommenderCharacterId, cleanName);
    if (resolved.character) {
        if (!resolved.isContact) addChatContact(resolved.character.id);
        return resolved.character;
    }

    const chars = loadCharacters();
    const recommender = chars.find(c => c.id === params.recommenderCharacterId);
    const now = new Date().toISOString();
    const cleanIntro = (params.intro || "").trim();
    const npc: Character = {
        id: `npc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        name: cleanName,
        avatar: null,
        tags: ["配角"],
        tier: "npc",
        tierPinned: true,
        boundCharacterId: params.recommenderCharacterId,
        persona: cleanIntro
            || (recommender ? `${cleanName} 是 ${recommender.name} 介绍给用户的熟人。` : `${cleanName} 是通过名片认识的新联系人。`),
        briefPersona: cleanIntro
            ? cleanIntro.slice(0, 80)
            : (recommender ? `由 ${recommender.name} 介绍认识的配角` : "名片添加的配角"),
        defaultLanguage: recommender?.defaultLanguage,
        worldBookIds: recommender?.worldBookIds ? [...recommender.worldBookIds] : undefined,
        createdAt: now,
        updatedAt: now,
    };

    saveCharacters([...chars, npc]);

    // 如果推荐人在某个世界组里，顺带把新 NPC 归入同一世界组
    const groups = loadCharacterWorldGroups();
    const gIdx = groups.findIndex(g => g.memberIds.includes(params.recommenderCharacterId));
    if (gIdx >= 0 && !groups[gIdx].memberIds.includes(npc.id)) {
        const nextGroups = groups.map((g, i) =>
            i === gIdx ? { ...g, memberIds: [...g.memberIds, npc.id] } : g
        );
        saveCharacterWorldGroups(nextGroups);
    }

    addChatContact(npc.id);
    return npc;
}

const pendingNpcGen = new Map<string, Promise<Character | null>>();

/** 收到未建档名片时，后台自动按设定调用 AI 生成完整 NPC 角色卡（挂在推荐人名下，待用户点击添加为好友） */
export function ensureRichNpcFromContactCard(params: {
    recommenderCharacterId: string;
    contactName: string;
    intro?: string;
}): Promise<Character | null> {
    const cleanName = params.contactName.trim().slice(0, 40);
    if (!params.recommenderCharacterId || !cleanName) return Promise.resolve(null);

    const existing = resolveContactCard(params.recommenderCharacterId, cleanName);
    if (existing.character) return Promise.resolve(existing.character);

    const key = `${params.recommenderCharacterId}:${normalizeContactName(cleanName)}`;
    const inflight = pendingNpcGen.get(key);
    if (inflight) return inflight;

    const job = (async (): Promise<Character | null> => {
        try {
            const chars = loadCharacters();
            const recommender = chars.find(c => c.id === params.recommenderCharacterId);
            const cleanIntro = (params.intro || "").trim();
            const hintParts = [
                `角色姓名必须是「${cleanName}」`,
                cleanIntro ? `核心设定：${cleanIntro}` : "",
                recommender ? `关系背景：由「${recommender.name}」介绍给用户的熟人/配角` : "",
            ].filter(Boolean);

            let gen: { name?: string; role?: string; persona?: string; firstMessage?: string } | null = null;
            try {
                const { generateRandomCharacterDraft } = await import("@/components/character/random-char-gen");
                gen = await generateRandomCharacterDraft(hintParts.join("；"));
            } catch {
                gen = null;
            }

            // 再次检查是否已在生成期间建档
            const recheck = resolveContactCard(params.recommenderCharacterId, cleanName);
            if (recheck.character) return recheck.character;

            const latestChars = loadCharacters();
            const now = new Date().toISOString();
            const personaText = (gen?.persona || "").trim()
                || cleanIntro
                || (recommender ? `${cleanName} 是 ${recommender.name} 介绍给用户的熟人。` : `${cleanName} 是通过名片认识的新联系人。`);

            const npc: Character = {
                id: `npc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
                name: cleanName,
                avatar: null,
                roleTitle: gen?.role?.trim() || undefined,
                tags: gen?.role?.trim() ? ["配角", gen.role.trim()] : ["配角"],
                tier: "npc",
                tierPinned: true,
                boundCharacterId: params.recommenderCharacterId,
                persona: personaText,
                briefPersona: (cleanIntro || gen?.role || personaText).slice(0, 80),
                onlineOpenings: gen?.firstMessage?.trim() ? [gen.firstMessage.trim()] : undefined,
                defaultLanguage: recommender?.defaultLanguage,
                worldBookIds: recommender?.worldBookIds ? [...recommender.worldBookIds] : undefined,
                createdAt: now,
                updatedAt: now,
            };

            saveCharacters([...latestChars, npc]);

            const groups = loadCharacterWorldGroups();
            const gIdx = groups.findIndex(g => g.memberIds.includes(params.recommenderCharacterId));
            if (gIdx >= 0 && !groups[gIdx].memberIds.includes(npc.id)) {
                const nextGroups = groups.map((g, i) =>
                    i === gIdx ? { ...g, memberIds: [...g.memberIds, npc.id] } : g
                );
                saveCharacterWorldGroups(nextGroups);
            }

            if (typeof window !== "undefined") {
                window.dispatchEvent(new CustomEvent("contact-card-npc-ready", { detail: { name: cleanName, id: npc.id } }));
            }
            return npc;
        } finally {
            pendingNpcGen.delete(key);
        }
    })();

    pendingNpcGen.set(key, job);
    return job;
}
