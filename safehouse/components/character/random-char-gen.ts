// components/character/random-char-gen.ts — 调用当前主 API 随机生成新角色草稿

import { loadApiConfigs, loadBindingConfig, resolveBinding } from "@/lib/settings-storage";
import { sendLLMRequest } from "@/lib/chat-engine";

export type GeneratedCharacterDraft = {
    name: string;
    role: string;
    persona: string;
    firstMessage: string;
};

export async function generateRandomCharacterDraft(userHint: string): Promise<GeneratedCharacterDraft> {
    const bindings = loadBindingConfig();
    const slot = resolveBinding(bindings, undefined, "chat");
    const configs = loadApiConfigs();
    const config = configs.find((c) => c.id === slot.apiConfigId) || configs[0];
    if (!config) {
        throw new Error("请先在设置里配置一个可用的主 API");
    }

    const hintText = userHint.trim()
        ? `用户希望的角色方向：${userHint.trim()}`
        : "用户未指定方向，请你自由发挥，创造一个鲜活、有记忆点、接地气的原创虚构角色。";

    const raw = await sendLLMRequest(
        config,
        null,
        [
            {
                role: "system",
                content:
                    "你是一个擅长创造鲜活虚构角色的设定师。请严格输出纯 JSON 对象（不要用 Markdown 代码块，不要附加任何解释文字），字段必须包含：name（中文或外文姓名）、role（简短职业或身份，6字以内）、persona（200~350字人物性格、口癖、背景与生活习惯）、firstMessage（一句自然接地气的初次聊天开场白）。",
            },
            {
                role: "user",
                content: hintText,
            },
        ],
        [],
        { characterName: "RoleGen", userName: "User" },
        { skipOutputRegex: true, appId: "roster_gen" },
    );

    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
        throw new Error("模型返回格式不是有效 JSON，请重试");
    }
    const parsed = JSON.parse(jsonMatch[0]) as Partial<GeneratedCharacterDraft>;
    const name = String(parsed.name || "").trim();
    if (!name) throw new Error("生成的角色缺少姓名，请重试");

    return {
        name,
        role: String(parsed.role || "原创角色").trim().slice(0, 20),
        persona: String(parsed.persona || "").trim(),
        firstMessage: String(parsed.firstMessage || "嗨，很高兴认识你。").trim(),
    };
}
