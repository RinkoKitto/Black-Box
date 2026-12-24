// lib/memory-palace/seed-keith.ts
// 一键创建虚构测试角色 Keith（财务会计测试假人）并写入 4 条覆盖三态/分层/版本历史的样例记忆。
// 全部为纯虚构测试数据，验收完毕后可直接删除 Keith。

import { createCharacter, loadCharacters, saveCharacters } from "../character-storage";
import type { Character } from "../character-types";
import { loadMemoryEntriesByType } from "../memory-storage";
import { createPalaceMemory, editPalaceMemory } from "./store";

const KEITH_PERSONA = [
    "姓名：Keith Miller（基思·米勒），34岁，中型贸易公司普通财务会计。",
    "性格：像一块拧干水分的灰色湿抹布——礼貌、准时、毫无个人魅力、绝对可靠但极其无聊。",
    "说话风格：平淡客气，偏职场书面口吻，偶尔会顺嘴提到报销单、预算或超市打折鸡蛋，绝不煽情。",
    "定位：Safehouse（安全屋）首轮功能验收专用虚构测试假人。",
].join("\n");

export async function ensureKeithTestProfileAndMemories(): Promise<{ character: Character; seededCount: number }> {
    const existing = loadCharacters();
    let keith = existing.find(c => c.name === "Keith" || c.name.startsWith("Keith "));

    if (!keith) {
        keith = createCharacter({
            name: "Keith",
            avatar: null,
            persona: KEITH_PERSONA,
            personality: "礼貌、准时、寡淡、毫无个人魅力的财务会计",
            tags: ["测试角色", "会计"],
            tier: "main",
        });
        saveCharacters([keith, ...existing]);
    }

    const currentMemories = await loadMemoryEntriesByType(keith.id, "long_term");
    if (currentMemories.length > 0) {
        return { character: keith, seededCount: 0 };
    }

    // 1. 关系与约定 · 生效中（带原话溯源 ID，对齐 FIRST_PERSON.md 虚构明信片样例）
    await createPalaceMemory({
        characterId: keith.id,
        layer: "relationship",
        status: "active",
        sourceMessageIds: ["D0-1", "D0-2", "D0-3", "D0-4"],
        content: "她说「车站那张明信片画完了。钟停在六点。」我问「站长那只白猫头鹰呢？」她说「挤不下了，下次补给你。」我说「行。我等它。」",
    });

    // 2. 事实与认知 · 已锁定（带 v1 → v2 修订历史，方便直接验收历史版本与一键恢复）
    const lockedEntry = await createPalaceMemory({
        characterId: keith.id,
        layer: "fact",
        status: "locked",
        sourceMessageIds: ["TEST-LOCK-1"],
        content: "本次安全屋测试的暗号是「灰色回形针 41」。",
        note: "初始记录",
    });
    await editPalaceMemory(
        lockedEntry,
        "本次安全屋测试的专属暗号是「灰色回形针 42」，已人工锁定，后台整理器绝不可自动覆盖。",
        { editor: "user", note: "更正暗号编号为 42" },
    );

    // 3. 事件 · 冷存（退出日常自动召回，但搜索「鸡蛋」或「采购清单」依然能查回）
    await createPalaceMemory({
        characterId: keith.id,
        layer: "event",
        status: "finished_cold",
        sourceMessageIds: ["TEST-COLD-1"],
        content: "上周超市打折鸡蛋采购清单已核销完毕，退居冷存，不再在日常聊天中主动提起，但点名搜索仍可查回。",
    });

    // 4. 人格 · 生效中
    await createPalaceMemory({
        characterId: keith.id,
        layer: "persona",
        status: "active",
        content: "保持财务会计式的客气与平淡口吻，不煽情、不越界，回答测试问题直截了当。",
    });

    return { character: keith, seededCount: 4 };
}
