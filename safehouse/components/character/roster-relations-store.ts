// components/character/roster-relations-store.ts — 双向角色关系网（基于 lib/core/kv-store + prompt-pipeline 低优先级只读注入）

import { createKvStore } from "@/lib/core/kv-store";
import { registerPromptContributor } from "@/lib/core/prompt-pipeline";
import { loadCharacters } from "@/lib/character-storage";
import { loadUserIdentities, resolveUserIdentity } from "@/lib/settings-storage";

export const ROSTER_USER_NODE_ID = "__user__";

/** 根据面具 ID 返回档案墙用户节点 ID（主面具沿用 __user__ 兼容旧数据，其余面具独立为 mask:<id>） */
export function resolveRosterUserNodeId(maskId?: string): string {
    if (!maskId) return ROSTER_USER_NODE_ID;
    const list = loadUserIdentities();
    if (list.length === 0 || list[0]?.id === maskId) return ROSTER_USER_NODE_ID;
    return `mask:${maskId}`;
}

export function isRosterUserNodeId(id: string): boolean {
    return id === ROSTER_USER_NODE_ID || id.startsWith("mask:");
}

export type RosterRelationEdge = {
    id: string;
    /** 发起方 ID（"__user__" / "mask:<id>" 或 character.id） */
    fromId: string;
    /** 指向方 ID（"__user__" / "mask:<id>" 或 character.id） */
    toId: string;
    /** 发起方对指向方的关系标签，如「朋友」「兄弟」「前辈」 */
    label: string;
    updatedAt: string;
};

const relationsStore = createKvStore<RosterRelationEdge[]>("safehouse-roster-relations-v1", []);

let bridgeRegistered = false;

export function loadRosterRelations(): RosterRelationEdge[] {
    const raw = relationsStore.load();
    return Array.isArray(raw) ? raw : [];
}

export function saveRosterRelations(edges: RosterRelationEdge[]): void {
    relationsStore.save(edges);
}

export function upsertRosterRelation(fromId: string, toId: string, label: string): RosterRelationEdge[] {
    const cleanLabel = label.trim();
    if (!fromId || !toId || fromId === toId || !cleanLabel) return loadRosterRelations();
    const now = new Date().toISOString();
    return relationsStore.update((list) => {
        const idx = list.findIndex((e) => e.fromId === fromId && e.toId === toId);
        if (idx >= 0) {
            const next = [...list];
            next[idx] = { ...next[idx], label: cleanLabel, updatedAt: now };
            return next;
        }
        return [
            ...list,
            {
                id: `rel_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
                fromId,
                toId,
                label: cleanLabel,
                updatedAt: now,
            },
        ];
    });
}

export function deleteRosterRelation(id: string): RosterRelationEdge[] {
    return relationsStore.update((list) => list.filter((e) => e.id !== id));
}

/** 供聊天设置双向同步：有值则写入/更新，清空则删除该方向关系边 */
export function setRosterRelationOrClear(fromId: string, toId: string, label: string): RosterRelationEdge[] {
    const clean = label.trim();
    if (!fromId || !toId || fromId === toId) return loadRosterRelations();
    if (!clean) {
        return relationsStore.update((list) => list.filter((e) => !(e.fromId === fromId && e.toId === toId)));
    }
    return upsertRosterRelation(fromId, toId, clean);
}

/** 读取当前面具与指定角色的双向关系（若次面具未单独设，则回退默认用户节点） */
export function getUserCharRelationPair(characterId: string, maskId?: string): {
    userNodeId: string;
    userToChar: string;
    charToUser: string;
} {
    const userNodeId = resolveRosterUserNodeId(maskId);
    const edges = loadRosterRelations();
    const findEdge = (from: string, to: string) =>
        edges.find((e) => e.fromId === from && e.toId === to)?.label || "";

    const userToChar =
        findEdge(userNodeId, characterId) ||
        (userNodeId !== ROSTER_USER_NODE_ID ? findEdge(ROSTER_USER_NODE_ID, characterId) : "");
    const charToUser =
        findEdge(characterId, userNodeId) ||
        (userNodeId !== ROSTER_USER_NODE_ID ? findEdge(characterId, ROSTER_USER_NODE_ID) : "");

    return { userNodeId, userToChar, charToUser };
}

export function ensureRosterRelationsBridgeRegistered(): void {
    if (bridgeRegistered) return;
    bridgeRegistered = true;

    registerPromptContributor({
        id: "roster-relations-readonly",
        ownerFeature: "roster",
        priority: 80, // 低优先级，背景参考不喧宾夺主
        build: (ctx) => {
            if (!ctx.characterId) return null;
            const activeIdentity = resolveUserIdentity(ctx.characterId);
            const activeUserNode = resolveRosterUserNodeId(activeIdentity?.id);
            const userLabel = activeIdentity?.name ? `用户(${activeIdentity.name})` : "用户";

            const all = loadRosterRelations();
            const isMatchingUserNode = (id: string) =>
                id === activeUserNode || (activeUserNode !== ROSTER_USER_NODE_ID && id === ROSTER_USER_NODE_ID);

            const edges = all.filter((e) => {
                if (e.fromId !== ctx.characterId && e.toId !== ctx.characterId) return false;
                const other = e.fromId === ctx.characterId ? e.toId : e.fromId;
                // 过滤掉其他面具的私有关系，只保留当前面具 + 其他角色关系
                if (isRosterUserNodeId(other)) return isMatchingUserNode(other);
                return true;
            });
            if (edges.length === 0) return null;

            const chars = loadCharacters();
            const nameOf = (id: string) => {
                if (isRosterUserNodeId(id)) return userLabel;
                return chars.find((c) => c.id === id)?.name || id;
            };

            // 若当前面具和默认节点同时存在同向边，优先当前面具
            const dedup = new Map<string, RosterRelationEdge>();
            for (const e of edges) {
                const key = `${isRosterUserNodeId(e.fromId) ? "U" : e.fromId}->${isRosterUserNodeId(e.toId) ? "U" : e.toId}`;
                const prev = dedup.get(key);
                if (!prev || e.fromId === activeUserNode || e.toId === activeUserNode) {
                    dedup.set(key, e);
                }
            }

            const lines = Array.from(dedup.values()).slice(0, 20).map((e) => {
                if (e.fromId === ctx.characterId) {
                    return `- 你 → ${e.label} → ${nameOf(e.toId)}`;
                }
                return `- ${nameOf(e.fromId)} → ${e.label} → 你`;
            });

            return {
                id: "roster-relations-readonly",
                position: "system_tail",
                content: `[档案墙关系网（背景参考）]\n${lines.join("\n")}`,
            };
        },
    });
}
