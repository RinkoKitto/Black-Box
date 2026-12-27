# Prompt 审计清单 · 2026-12-27

基线 816759e，含第二批功能 feecf87。以下定位相对 safehouse/，另标 ../ 的为独立服务。状态指静态路径和原厂开关，不读取设备数据。实际会话以绑定、权限、标签、触发条件及请求快照为准。未找到入口不等于证明永远不可达。

## 原厂条目

lib/builtin-preset.ts → createBuiltinPreset → loadPresets → buildProcessingOrder。表中行号指本次版本。私聊入口是 assemblePromptPayload，群聊入口是 assembleGroupPromptPayload。标签为 AND，空标签 marker 还需有内容。自建、导入和绑定副本在预设管理中查看，不将私人文本导出到此表。

|行|ID 与用途|role|标签|原厂 / 路径|
|---:|---|---|---|---|
|143|chat_immersion_instruction · ▸ 微信体沉浸指令|system|chat + text|开 / 私聊|
|385|chat_output_format · ▸ 聊天输出格式与富媒体|system|chat + text|开 / 私聊|
|918|chat_optional_actions · ▸ 聊天可选动作|system|chat + text|开 / 私聊|
|1234|group_chat_optional_actions · ▸ 群聊可选动作|system|group_chat + text|开 / 群聊|
|1256|group_spectator_context · ▸ 围观群语境|system|group_chat + spectator|开 / 群聊|
|487|chat_blacklist · ▸ 拉黑状态规则|system|chat + text + blocked|开 / 私聊|
|982|group_chat_format · ▸ 群聊输出格式与富媒体|system|group_chat + text|开 / 群聊|
|159|personaDescription · ◇ 用户人设|system|上下文|开 / 动态槽位|
|179|charDescription · ◇ 角色描述|system|上下文|开 / 动态槽位|
|189|charPersonality · ◇ 角色性格|system|上下文|开 / 动态槽位|
|199|characterRelations · ◇ 角色关系|system|上下文|开 / 动态槽位|
|229|calendarSchedule · ◇ 日程|system|上下文|开 / 动态槽位|
|239|memoryCore · ◇ 核心记忆|system|上下文|开 / 动态槽位|
|249|memoryLongTerm · ◇ 长期记忆|system|上下文|开 / 动态槽位|
|169|worldInfoBefore · ◇ 世界书（角色前）|system|上下文|开 / 动态槽位|
|209|worldInfoAfter · ◇ 世界书（角色后）|system|上下文|开 / 动态槽位|
|219|characterSkills · ◇ 角色技能模块|system|上下文|开 / 动态槽位|
|259|shortTermMemory · ◇ [短期记忆]|system|上下文|开 / 动态槽位|
|270|story_output_format · ▸ 剧情模式输出格式|system|story|开 / 保留模板，未找到对应标签的现行入口|
|317|vn_output_format · ▸ 漫卷模式输出格式|system|vn|开 / 保留模板，未找到对应标签的现行入口|
|365|vn_story_beats · ▸ 漫卷剧情节拍|system|vn|开 / 保留模板，未找到对应标签的现行入口|
|599|chat_offline_format · ▸ 聊天线下模式|system|chat + offline|开 / 线下预览可达，常规入口未确认|
|511|chat_followup · ▸ 追发提示|user|chat + followup|开 / 后台条件触发|
|528|chat_timed_wake · ▸ 稍后主动联系|user|chat + timed_wake|开 / 后台条件触发|
|545|chat_user_timed_wake · ▸ 固定时间主动消息|user|chat + user_timed_wake|开 / 后台条件触发|
|563|chat_idle_reconnect · ▸ 冷场重连|user|chat + idle_wake|开 / 后台条件触发|
|581|chat_period_care · ▸ 经期关心|user|chat + period_care|开 / 后台条件触发|
|632|chat_voice_format · ▸ 语音通话输出格式|system|chat + voice|开 / 保留模板，未找到对应标签的现行入口|
|660|chat_video_format · ▸ 视频通话输出格式|system|chat + video|开 / 保留模板，未找到对应标签的现行入口|
|688|moments_post · ▸ 朋友圈发帖|system|moments + post|开 / 保留模板，未找到对应标签的现行入口|
|737|moments_comment · ▸ 朋友圈评论|system|moments + comment|开 / 保留模板，未找到对应标签的现行入口|
|775|moments_npc_reaction · ▸ 朋友圈NPC互动|system|moments + npc|开 / 保留模板，未找到对应标签的现行入口|
|890|moments_npc_reply · ▸ 朋友圈NPC回复|system|moments + npc_reply|开 / 保留模板，未找到对应标签的现行入口|
|851|moments_reply · ▸ 朋友圈回复|system|moments + reply|开 / 保留模板，未找到对应标签的现行入口|
|940|moments_optional_actions · ▸ 朋友圈可选动作|system|moments|开 / 保留模板，未找到对应标签的现行入口|
|1099|group_voice_call_format · ▸ 群语音通话输出格式|system|group_chat + voice|开 / 保留模板，未找到对应标签的现行入口|
|1141|group_video_call_format · ▸ 群视频通话输出格式|system|group_chat + video|开 / 保留模板，未找到对应标签的现行入口|
|1184|group_chat_offline_format · ▸ 群聊线下模式|system|group_chat + offline|开 / 线下预览可达，常规入口未确认|
|1284|calendar_plan_generation · ▸ 日历周计划生成|system|calendar|开 / 日历生成|
|1318|diary_entry_generation · ▸ 手记 · 日记生成|system|diary + entries|开 / 保留模板，未找到对应标签的现行入口|
|1353|diary_notewall_generation · ▸ 手记 · 便签墙生成|system|diary + notewall|开 / 保留模板，未找到对应标签的现行入口|
|1397|diary_notewall_reply · ▸ 手记 · 便签墙回复|system|diary + notewall_reply|开 / 保留模板，未找到对应标签的现行入口|
|1436|xiaohongshu_bilingual_text · ▸ 小红书 · 双语文本|system|xiaohongshu|开 / 保留模板，未找到对应标签的现行入口|
|1448|xiaohongshu_character_activity · ▸ 小红书 · 角色浏览互动|system|xiaohongshu + activity|开 / 保留模板，未找到对应标签的现行入口|
|1542|xiaohongshu_user_post_reaction · ▸ 小红书 · 用户笔记角色反应|system|xiaohongshu + reaction|开 / 保留模板，未找到对应标签的现行入口|
|1594|xiaohongshu_comment_reply · ▸ 小红书 · 评论回复|system|xiaohongshu + comment|开 / 保留模板，未找到对应标签的现行入口|
|1644|xiaohongshu_mention_reply · ▸ 小红书 · @提及回复|system|xiaohongshu + mention|开 / 保留模板，未找到对应标签的现行入口|
|1691|adventure_react · ▸ 冒险梦境·角色宣言|system|adventure|开 / 保留模板，未找到对应标签的现行入口|
|1739|add_friend_prompt · ▸ 加好友反应|user|add_friend|开 / 好友申请|
|1764|chat_output_reminder · ▸ 输出契约提醒|system|chat + text|开 / 私聊|
|1776|group_chat_reminder · ▸ 群聊输出提醒|system|group_chat + text|开 / 群聊|

共 51 条，其中 11 条显式 marker。另有 34 个仅在 prompt_order 出现的 ID。当前组装器会尝试合成 marker，getMarkerContent 无分支时不产生正文，不能据此推断工具或 App 已启用。

chat_tools, group_chat_tools, checkphone_manifest, checkphone_chat, checkphone_phone, checkphone_shopping, checkphone_assets, checkphone_browser, checkphone_photos, checkphone_messages, checkphone_takeout, checkphone_email, checkphone_douyin, checkphone_telegram, checkphone_steam, checkphone_x, checkphone_youtube, checkphone_bilibili, checkphone_instagram, checkphone_douban, checkphone_notes, checkphone_reading, checkphone_music, checkphone_reddit, checkphone_weibo, checkphone_xiaohongshu, reading_annotation, reading_discuss, cocreate_write, cocreate_discuss, cocreate_tools_write, cocreate_tools_read, checkphone_user_fact_guard, checkphone_bilingual_text

## 运行时、专用入口和冲突

|来源|入口与适用条件|实际行为与处理|
|---|---|---|
|lib/settings-storage.ts|loadPresets / resolveBinding|绑定优先，缺失时内置回退。自定义文本、深度、顺序和禁用状态独立保留|
|lib/preset-migrations.ts|applyPresetRepetitionFixes|v1/v2 历史字符串是迁移匹配源，不是独立注入。旧副本仍可能含旧规则，不能全局替换|
|lib/chat-engine.ts|buildChatPromptMessages / applyCustomPromptProfileToPreset|角色、API、预设、世界书、正则与应用白名单。普通 chat+text，剧场仅 chat，不能当作相同请求|
|lib/llm-prompt-assembler.ts|buildUserPersonaText / getMarkerContent|用户资料，角色描述、人格、关系、技能、核心与长期记忆、日程与世界书。有值才注入|
|lib/persona-state.ts|buildPersonaDriftOverlay|已有漂移叠加于角色描述，可能与原始人设不同，未调整其算法|
|lib/character-world-storage.ts|formatCharacterRelationsForPrompt|角色关系与简介，群聊分成员隔离|
|lib/llm-prompt-assembler.ts|isWorldBookEntryActivated / evaluateCharacterAutomations|常驻、关键词、正则、概率与深度插入，角色自动化按条件触发。预览重新抽取可能不同|
|lib/macro-engine.ts|MacroEngine.expand / postProcessTrim|角色、用户、状态、时间、变量、条件、随机、列表、工具和应用宏。按引擎上下文展开|
|lib/prompt/regex.ts|applyInputRegex / applyOutputRegex|用户规则可改写正文。模块记录取输入正则后，显示规则不等于请求|
|lib/chat-status-region.ts|resolveStatusRegionSection / Composition / ExampleLine / FullExample|原生、关闭、自定义。保留解析用角色数值和虚构心声，避免索取推理。自定义契约自行决定正文|
|lib/bilingual-prompt-defaults.ts|resolveBilingualPrompt|私聊、群聊、线下四份模板，中文双语选项及会话覆盖|
|lib/chat-language.ts|getChatLanguagePrompt|主语言与第二语言，可能与双语或人设冲突|
|lib/character-time.ts|buildCharacterTimeContext / buildGroupTimeContext|系统时区、角色时区、群成员、节日及时间差|
|features/chat-settings/world.ts|chatWorld|现实或虚构时钟、地点与时区，禁用时间时不补时钟|
|lib/prompt-time.ts|formatPromptTimestamp / buildTurnGapNote|相邻有效消息间隔至少 30 分钟才提示。已移除计划必然完成的推断|
|lib/calendar-storage.ts|buildCalendarScheduleMarker / getCurrentCalendarScheduleForPrompt|周计划与当前日程可能重复，保留事实，移除话题禁令|
|lib/daily-world-storage.ts|buildDailyWorldMarker|本地现实日程上下文按日期合并，远端世界分支绕过|
|lib/presence-engine.ts|formatPresenceForPrompt|有可用位置且会话允许时追加|
|lib/short-term-assembler.ts|prepareShortTermContext / prepareGroupShortTermContext|过滤隐藏记录、短期事件和历史预算，群成员私聊摘要按成员插入|
|lib/prompt-sanitizer.ts|stripStateAndInnerForPrompt|历史或工具续轮清除内心与状态，不能据此推断存档已删|
|lib/prompt-dedupe.ts|collapseRepeatedAssistantMessages|助手纯文本，最短 8，按发送者精确匹配及 24 条回看近似判定。最近 30 条折叠才提醒。新增独立开关|
|lib/chat-storage.ts|入库复读与撤回守卫|与提示词折叠独立，不随开关变化|
|lib/memory-service.ts|retrieveMemoriesForPrompt / retrieveCoreMemoriesForPrompt|按配置召回和预算过滤。向量检索不是另一条聊天指令|
|lib/memory-injector.ts|formatLongTermMemories / formatCoreMemories|有结果才带头部说明，仍可能限制重述，保留为只读|
|features/memory/local.ts|localPrompt|非线下时读取本地笔记并前置，受原有范围限制|
|lib/memory-types.ts|DEFAULT_SUMMARIZATION_PROMPT、V2、V3、LEGACY、DEFAULT_CORE_MEMORY_PROMPT|保留旧配置和默认值，未查到实际消费 summarizationPrompt 或 coreMemoryPrompt 的请求。勿与第一人称整理混为一谈|
|lib/memory-palace/organizer.ts|proposeFirstPersonOrganize|第一人称、证据、更新与 JSON 草稿，人工整理入口|
|lib/memory-palace/dream.ts|proposeDreamReview|既有记忆宫殿审阅调用，原样保留，无新增 Dream 能力|
|../blackbox/src/blackbox/organizer.py|SYSTEM_PROMPT / complete_json|独立整理器的事实与 JSON 请求，不由前端覆盖|
|lib/core/prompt-pipeline.ts|collectPromptContributionsSync|私聊组装器按已注册优先级附加同步内容，空值跳过，群聊独立路径不自动套用|
|features/chat-settings/chat-settings-bridge.ts|priority 25|身份、备注、昵称、关系、动作、名片、拍一拍。最少与最多句数默认均关闭，显式开启仍尊重|
|features/chat-settings/mood-engine.ts|priority 35|按注册和心情开关注入已有情绪与标签|
|features/music/index.ts|priority 40|一起听状态及音乐宏，受 App 权限控制|
|lib/core/interaction-engine.ts|priority 50|互动摘要，动作事件本身不等于额外提示词|
|features/calendar/chat-context.ts|priority 50|仅 summary，不产生 promptBlock，实际日程由上方 marker 提供|
|features/couple-space/chat-context.ts|priority 55|羁绊空间摘要，取决于权限及空间数据|
|features/message-actions/store.ts|priority 75|反应、收藏等交互协议，受设置限制|
|lib/roster-relations-store.ts|priority 80|角色关系补充，可能与角色 marker 重叠|
|features/reader/index.ts|app-chat-context 默认优先级|已读内容摘要，依赖绑定书籍和权限|
|features/group-chat/links.ts|groupHint / linkTool|跨会话能力及目标提示，受授权与请求意图约束。旧群消息标签不是工具|
|lib/chat-engine.ts|assemblePromptPayload 后的追加段|语言、NPC、过往目录、地点、时间、日程、位置、间隔、拉黑、货币、见面邀请、头像推荐、自定义纯文本或 JSON、重复提醒、云工具续轮、重生成或续聊|
|lib/group-chat-engine.ts|buildGroupChatPromptMessages|成员、共享世界书、群名、旁观、语言、应用格式、币种、时间、日程、间隔、折叠提醒及续聊，区别于私聊|
|features/stickers/policy.ts|stickerPrompt|按角色与会话给出可用表情和示例。群聊名单分人|
|features/stickers/vision.ts|sendLLMRequest|表情识图任务。预览与发送的识别缓存状态可能不同|
|lib/chat/vision-policy.ts|applyVisionImagePromptLimit|视觉窗口限制，实际媒体在适配器还可降级，快照省略二进制|
|lib/rich-message-parser.ts|parseAIResponse|空行气泡、引用、撤回、拍一拍、表情、语音等解析，容错本身不发请求|
|lib/action-parser.ts|parseActionTags / dispatchActions|旧朋友圈、评论、回复、群消息被剥离但没有执行。私信分支只确保联系人和会话。已移除文字聊天中误导性的动作说明|
|lib/tool-storage.ts|getEnabledTools|REST、组合包、MCP 发现、应用与内部能力定义按配置选取|
|lib/internal-capability-storage.ts|usageGuide 与参数 schema|记忆写入、音乐、日历、电脑、文件、本地资料、工具箱、定时唤醒、记忆管理。声明不保证已注册或授权|
|lib/core/builtin-apps.ts|ensureBuiltinAppsRegistered|应用工具、features/memory/tools、lib/tools/system-tools、linkTool 经注册表进入，权限与重放保护不改|
|lib/tool-prompt.ts|formatToolsForPrompt / formatGroupToolsForPrompt / formatToolSchema|文本发现、获取说明、执行格式。群聊需要动作主体，不能与私聊合并|
|lib/tool-executor.ts|formatToolResults|文本结果以 user 插回，原生使用 tool 与调用 ID。执行结果、失败及不续聊标志保留|
|lib/chat-engine.ts|buildNativeChatTools / formatNativeChatToolResult|按协议展开工具包、说明与结果，达到上限可能末轮收束。私聊检查有效 tools 宏或 forceEnableTools，原厂只有排序占位，不自动打开|
|lib/llm-provider-adapter.ts|buildProviderRequest|OpenAI 兼容、Anthropic system 和缓存块、Gemini systemInstruction 与 contents。修正工具相邻关系、孤立结果、无 user、视觉降级，未发现通用格式修复二次提示|
|lib/chat-engine.ts|buildRegenerationHintMessage / appendEmptyGenerateGuardMessage|显式重生成指示优先，空输入续聊按历史判定。重试网络请求与添加指令是两件事|
|lib/follow-up-service.ts|withBackgroundRequest → generateChatCompletion|追发、静默、空闲、定时、经期、云端续轮可强制发现已授权工具，区别于普通私聊|
|lib/settings-storage.ts|DEFAULT_FOLLOW_UP_PROMPT|旧追发配置文本仍可存取，当前服务未发现读取该正文直接发送，实际看预设标签|
|../cloud/safehouse_cloud/engine.py|DECISION_SYSTEM_PROMPT / call_openai_compatible|独立主动判断，JSON send / messages / toolFollowup，仍有 1–3 条限制。角色、人设、偏好、近期互动、语言及 world.py 的 world_prompt 按调度生成，不改 cloud|
|lib/calendar-engine.ts|generateWeeklyCalendarSchedule / generateDayCalendarSchedule|周、日任务和反馈文本经原组装器，用户日程不走此 AI 生成|
|lib/life-hub/calendar-ext.ts|两处 sendLLMRequest|留言反馈、心情日记的 emoji 与长度限制仅限该任务|
|lib/friend-request-engine.ts|generateAndStoreFriendRequest|add_friend 标签和申请历史，最多三轮|
|components/character/random-char-gen.ts|sendLLMRequest|生成角色档案，专用输出约束|
|components/chat/thought-card.tsx|sendLLMRequest|用户主动重生成虚构心声，独立于模型 reasoning|
|features/couple-space/storage.ts|generateCoupleAiText|角色、羁绊与任务拼接，具体模板来自 couple-subpages.tsx 与 storage.ts|
|features/reader/Reader.tsx|simpleLLMCall|角色、已读内容和书评对话|
|features/stories/link.ts|generate|独立故事上下文与输入，不等于旧 story / vn 标签|
|features/phone-call/call-engine.ts|buildCallSystemPrompt / requestCallReply|通话语音与画面，保留 1–3 句专用口语规则。call-tools.ts 供工具说明|
|features/phone-call/phone-call-overlay.tsx|simpleLLMCall|通话内工具结果口语转述|
|features/phone-call/call-summary-service.ts|generateCallSummary|通话结束总结|
|lib/watch-together/engine.ts|generateWatchReply / generateWatchMemoryCard|直接 HTTP，字幕、画面、历史、弹幕、观影卡片，解析回退不等于额外修复请求|
|lib/message-translate.ts|translateChatMessageText|翻译消息的独立请求|
|lib/reasoning-translate.ts|translateReasoningText|已有推理翻译，独立于本次快照|
|components/settings/api-settings.tsx|sendLLMStreamRequest|连接测试用例，无聊天会话 ID|
|lib/image-generation-service.ts|图片生成|用户描述、参考、settings-storage 中的正负模板和附加词，generated-image-retry 重用原流程，不改图片业务|

## 按调用点复核

以下按模型调用函数、直接请求体、贡献者和工具说明的引用定位，排除声明、注释、测试和普通 UI。无传入会话的辅助调用、simpleLLMCall 与直接 HTTP 不属于聊天查看器。工作坊导入的 HTML、外部 MCP 运行时描述及设备私有配置无法从仓库穷举。原生 Java、Kotlin、Swift 和入口层未检出独立 chat/completions、generateContent 或 system 消息组装。

|位置|调用或说明来源|
|---|---|
|components/character/random-char-gen.ts:26|sendLLMRequest|
|components/chat/chat-generation.ts:234|generateGroupChatCompletion|
|components/chat/chat-generation.ts:251|generateChatCompletion|
|components/chat/chat-generation.ts:303|generateGroupChatCompletion|
|components/chat/chat-generation.ts:452|generateChatCompletion|
|components/chat/thought-card.tsx:34|sendLLMRequest|
|components/settings/api-settings.tsx:212|sendLLMToolStreamRequest|
|components/settings/api-settings.tsx:219|sendLLMStreamRequest|
|features/chat-settings/chat-settings-bridge.ts:49|registerPromptContributor|
|features/chat-settings/mood-engine.ts:26|registerPromptContributor|
|features/couple-space/chat-context.ts:16|promptBlock|
|features/couple-space/couple-subpages.tsx:508|generateCoupleAiText|
|features/couple-space/couple-subpages.tsx:540|generateCoupleAiText|
|features/couple-space/couple-subpages.tsx:557|generateCoupleAiText|
|features/couple-space/couple-subpages.tsx:580|generateCoupleAiText|
|features/couple-space/couple-subpages.tsx:1004|generateCoupleAiText|
|features/couple-space/couple-subpages.tsx:1022|generateCoupleAiText|
|features/couple-space/couple-subpages.tsx:1457|generateCoupleAiText|
|features/couple-space/storage.ts:511|sendLLMRequest|
|features/couple-space/storage.ts:551|generateCoupleAiText|
|features/message-actions/store.ts:181|registerPromptContributor|
|features/phone-call/call-engine.ts:206|simpleLLMCall|
|features/phone-call/call-summary-service.ts:39|simpleLLMCall|
|features/phone-call/phone-call-overlay.tsx:325|simpleLLMCall|
|features/reader/index.ts:16|promptBlock|
|features/reader/Reader.tsx:93|simpleLLMCall|
|features/stickers/vision.ts:85|sendLLMRequest|
|features/stories/link.ts:81|simpleLLMCall|
|lib/calendar-engine.ts:252|assemblePromptPayload|
|lib/calendar-engine.ts:310|sendLLMRequest|
|lib/calendar-engine.ts:365|sendLLMRequest|
|lib/chat-engine.ts:434|buildProviderRequest|
|lib/chat-engine.ts:441|fetchLlmPayload|
|lib/chat-engine.ts:534|buildProviderRequest|
|lib/chat-engine.ts:564|fetchLlmPayload|
|lib/chat-engine.ts:731|buildProviderRequest|
|lib/chat-engine.ts:744|fetchLlmPayload|
|lib/chat-engine.ts:888|buildProviderRequest|
|lib/chat-engine.ts:895|fetchLlmPayload|
|lib/chat-engine.ts:1464|assemblePromptPayload|
|lib/chat-engine.ts:1734|sendLLMToolRequest|
|lib/chat-engine.ts:1978|sendLLMRequest|
|lib/chat-engine.ts:2139|sendLLMRequest|
|lib/chat-engine.ts:2228|buildProviderRequest|
|lib/chat-engine.ts:2245|buildProviderRequest|
|lib/core/app-chat-context.ts:53|registerPromptContributor|
|lib/core/interaction-engine.ts:103|registerPromptContributor|
|lib/follow-up-service.ts:311|generateChatCompletion|
|lib/follow-up-service.ts:765|generateGroupChatCompletion|
|lib/friend-request-engine.ts:127|generateChatCompletion|
|lib/group-chat-engine.ts:480|assembleGroupPromptPayload|
|lib/group-chat-engine.ts:677|sendLLMToolRequest|
|lib/group-chat-engine.ts:889|sendLLMRequest|
|lib/group-chat-engine.ts:1034|sendLLMRequest|
|lib/group-chat-engine.ts:1100|buildProviderRequest|
|lib/group-chat-engine.ts:1117|buildProviderRequest|
|lib/internal-capability-storage.ts:1252|usageGuide|
|lib/internal-capability-storage.ts:1260|usageGuide|
|lib/internal-capability-storage.ts:1268|usageGuide|
|lib/internal-capability-storage.ts:1276|usageGuide|
|lib/internal-capability-storage.ts:1284|usageGuide|
|lib/internal-capability-storage.ts:1292|usageGuide|
|lib/internal-capability-storage.ts:1300|usageGuide|
|lib/internal-capability-storage.ts:1308|usageGuide|
|lib/internal-capability-storage.ts:1316|usageGuide|
|lib/life-hub/calendar-ext.ts:222|sendLLMRequest|
|lib/life-hub/calendar-ext.ts:290|sendLLMRequest|
|lib/llm-provider-adapter.ts:293|buildProviderRequest|
|lib/memory-palace/dream.ts:107|simpleLLMCall|
|lib/memory-palace/organizer.ts:259|simpleLLMCall|
|lib/message-translate.ts:61|simpleLLMCall|
|lib/reasoning-translate.ts:49|simpleLLMCall|
|lib/roster-relations-store.ts:105|registerPromptContributor|
|lib/tool-storage.ts:417|usageGuide|
|lib/tool-storage.ts:471|usageGuide|
