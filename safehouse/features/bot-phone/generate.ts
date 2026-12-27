import { simpleLLMCall } from "@/lib/api-helpers";
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "@/lib/settings-storage";
import { instruction } from "@/features/prompt-studio/store";
import { initialize, parsePhone } from "./store";

export async function generatePhone(
  actor: { id: string; name: string; persona?: string; personality?: string },
  signal: AbortSignal,
) {
  const binding = resolveBinding(loadBindingConfig(), actor.id, "chat");
  const configs = loadApiConfigs();
  const config = configs.find((c) => c.id === binding.apiConfigId) ?? configs[0];
  if (!config) throw Error("请先配置聊天 API");
  const prompt = instruction("phone.setup");
  if (!prompt) throw Error("请先在提示词编辑中启用角色手机初始化");
  const result = await simpleLLMCall(
    config,
    [
      {
        role: "system",
        content:
          prompt +
          '\n仅输出 JSON，格式 {"pin":"四位数字","entries":[{"kind":"备忘录或短信或钱包","title":"标题、短信发件人或商家","text":"正文或商品","amount":12.5}]}。三类各 2 条，仅钱包需要正数金额（人民币元）。',
      },
      {
        role: "user",
        content: JSON.stringify({ 角色: actor.name, 人设: actor.persona || actor.personality }),
      },
    ],
    { signal },
  );
  if (signal.aborted) return;
  if (!result.content) throw Error(result.error || "生成失败，请重试");
  await initialize(actor.id, parsePhone(result.content));
}
