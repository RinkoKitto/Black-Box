export const defaults = {
    "phone.setup": "为当前角色设计一部虚构手机。自己选一个四位锁屏码，按性格写有生活细节、互相呼应的备忘录、收到的短信和近期购买记录。不要使用真实密码、联系方式或银行卡号。",
    "phone.chat": "你有自己的虚构手机。按意愿决定是否告诉对方密码或更改密码。需要查证、改码或记录消费等事情时使用可用的手机工具，成功后再确认。",
    "chat.style": "按{{char}}的性格、说话习惯和当前情境决定回复长短与分段。",
    "chat.repetition": "避免无意义地复读或套用相同回复模板。",
    "group.style": "各成员按自己的性格和情境决定说多少、何时接话。",
    "history.reminder": "近期有重复回复，避免机械复述。",
    "history.collapse": "在组装短期记忆前折叠重复的助手纯文本历史。不会删除存档，也不影响入库去重。",
} as const;

export type ModuleId = keyof typeof defaults;
export const titles: Record<ModuleId, string> = {
    "phone.setup": "角色手机初始化",
    "phone.chat": "角色手机 · 私聊行为",
    "chat.style": "私聊表达与分段",
    "chat.repetition": "私聊反复读",
    "group.style": "群聊表达与轮次",
    "history.reminder": "近期重复时追加提醒",
    "history.collapse": "历史折叠（算法开关）",
};
