export type CharacterPastEvent = {
  id: string;
  title: string;
  content: string;
  createdAt: string;
};

export type Character = {
  id: string;
  name: string;
  avatar: string | null; // data URL 或外部 URL
  /** 头像缩放与偏移（用于圆形/圆角头像微调） */
  avatarScale?: number;
  avatarOffsetX?: number;
  avatarOffsetY?: number;
  /** 身份 / 职位（如 TF 141 Lieutenant，显示在档案列表与详情卡） */
  roleTitle?: string;
  /** 别名 / 替称（逗号分隔） */
  aliases?: string;
  /** 网名（公开场合显示；聊天与记忆认本名） */
  nickname?: string;
  gender?: string;
  birthday?: string;
  birthdayCalendar?: "solar" | "lunar";
  region?: string;
  defaultLanguage?: string;
  secondaryLanguage?: string;
  /** 朋友圈发文几率 0-100 */
  momentsChance?: number;
  /** 朋友圈专属写法 */
  momentsStyle?: string;
  /** 仅自己可见的备注小抄（AI 永远不会读到） */
  privateNote?: string;
  /** 线上开场白（多套，每套内每行一条消息） */
  onlineOpenings?: string[];
  /** 线下开场白（多套） */
  offlineOpenings?: string[];
  /** 过往经历（时间线目录，聊到相关话题才展开全文） */
  pastEvents?: CharacterPastEvent[];
  persona: string;       // 人设
  briefPersona?: string; // 简量版人设：注入到同世界有关系角色的「角色关系」marker，供对方了解 TA（防 OOC）
  briefPersonaUpdatedAt?: string; // 简介生成时间；早于 updatedAt 时编辑器提示「设定已更新，建议重新生成」
  wechatID?: string;     // 手机号格式的微信号
  personality?: string;    // 角色性格
  skills?: CharacterSkill[];    // 技能模块：索引常驻、正文按触发词激活（人格版世界书）
  automations?: CharacterAutomation[]; // 自动化规则：当条件满足时注入一句提示词（用户级 hooks）
  timeZone?: string;       // IANA 时区，例如 America/New_York；空值表示跟随系统时间
  currency?: string;       // ISO 4217 货币代码，例如 JPY；空值 = 按时区自动推导，推导不出按人民币处理
  /** 语音供应商（ElevenLabs / MiniMax / Fish Audio / OpenAI TTS / SoVITS） */
  voiceProvider?: string;
  /** 角色专属语音音色 ID（如 ElevenLabs Voice ID / Minimax voice_id）；留空时回退到语音 API 默认音色 */
  voiceId?: string;
  /** 角色绑定的世界书 ID 列表 */
  worldBookIds?: string[];
  tags?: string[];
  /** 戏份层级：main=主角（全量生成日程/日记/互动）；npc=配角（仅在绑定主角故事中出现）。 */
  tier?: "main" | "npc";
  /** NPC / 配角绑定的主角 ID（仅在该主角的故事与聊天中出现） */
  boundCharacterId?: string;
  /** 用户在角色卡里手动钉住层级；true 时戏份评估不再自动升降 */
  tierPinned?: boolean;
  createdAt: string;
  updatedAt: string;

  // 画布坐标与渲染属性
  canvasX?: number;
  canvasY?: number;
  canvasRot?: number;
  canvasZIndex?: number;
  polaroidStyle?: number; // 用户选择的拍立得样式索引
};

/** 角色技能模块：Skill 式渐进披露——索引行常驻，正文命中触发词才注入 */
export type CharacterSkill = {
  id: string;
  name: string;            // 索引名，如「吉他曲库」
  description?: string;    // 一句话索引描述（随索引行常驻）
  trigger?: string;        // 逗号分隔触发词；命中最近聊天上下文时注入 content。留空 = 仅索引
  content: string;         // 技能正文（按需注入的细节）
  enabled?: boolean;       // 缺省 true
};

/** 自动化规则（用户级 hooks）：条件命中 → 注入提示词文本 */
export type CharacterAutomation = {
  id: string;
  name?: string;             // 规则备注名
  enabled?: boolean;         // 缺省 true
  trigger: "always" | "keyword" | "turns" | "state";
  keywords?: string;         // trigger=keyword：逗号分隔触发词
  everyTurns?: number;       // trigger=turns：每 N 条历史消息注入一次
  states?: string;           // trigger=state：逗号分隔会话状态 tag（blocked/offline/voice/video/followup 等）
  text: string;              // 条件命中时注入的提示词
};

export type CanvasBgItem = {
  id: string;
  type: 'a4' | 'yellow-note' | 'blue-note' | 'torn' | 'grid' | 'scrap';
  x: number;
  y: number;
  rot: number;
  zIndex: number;
  worldId?: string; // 所属世界画布；缺省 = 默认世界（存量数据零迁移）
};
