export type ChatContact = {
    id: string; // unique contact id
    characterId: string; // links to global character in character-storage.ts
    nickname?: string;
    addedAt: string; // ISO date
};

export type ChatSession = {
    id: string;
    contactId: string;
    lastMessageId?: string;
    lastMessagePreview?: string;
    unreadCount: number;
    updatedAt: string; // ISO date
    isPinned: boolean;
    backgroundImage?: string; // Add support for custom background
    /** 仅当前私聊里展示的用户头像；不修改用户身份、主页或其他会话 */
    userAvatarOverride?: string;
    /** 用户更换当前会话头像后是否通知角色。未设置时默认开启 */
    notifyCharacterOnUserAvatarChange?: boolean;
    autoReplied?: boolean; // Whether the initial greeting auto-reply has been triggered
    alias?: string;
    videoBackground?: string;
    voiceBackground?: string;
    isBlacklisted?: boolean;
    customCSS?: string;
    isMuted?: boolean;
    bilingualTranslationEnabled?: boolean;
    collapseBilingualTranslation?: boolean;
    /** 丢弃角色输出的无效表情包（名称不在角色表情包与内置表情中时直接滤除该消息） */
    discardInvalidStickers?: boolean;
    bilingualTranslationPrompt?: string;
    offlineBilingualTranslationPrompt?: string;
    nativeExpandedToolSourceIds?: string[];
    visionImagePromptLimit?: number;
    /** false 表示当前私聊明确覆盖全局最近图片数量；旧会话默认跟随已设置的全局值 */
    visionImagePromptLimitUsesGlobal?: boolean;
    /** 流式生成（线上）：开启后该会话的线上 AI 回复边生成边显示（默认关，保持原整段请求行为） */
    streamOnline?: boolean;
    /** 流式生成（线下）：开启后该会话的线下 AI 回复边生成边显示（默认关，保持原整段请求行为） */
    streamOffline?: boolean;
    /**
     * 线下摘要自动补提：模型没写 <summary> 时再发一次小请求让它补。默认开；
     * 关掉就只调一次 API，那一轮没摘要（不进短期记忆的事件流）。按次计费的接口想省一半调用时关它。
     */
    offlineSummaryRetry?: boolean;
    /**
     * 角色专属提示音（私聊聊天信息里设置）。按种类覆盖全局聊天信息里的同名配置：
     * 会话里显式设置的字段优先，其余（音频来源、子开关等）继承全局；群聊暂无设置入口。
     */
    sounds?: ChatSoundsConfig;
    // Group chat fields
    isGroup?: boolean;
    groupName?: string;
    participantIds?: string[]; // characterId array
    groupVideoBackgrounds?: Record<string, string>; // characterId|"self" → image ID
    // Group admin fields ("self" = the user)
    groupOwnerId?: string; // "self" | characterId; legacy groups default to "self", spectator groups to first member
    groupAdminIds?: string[]; // characterId | "self"
    groupMutes?: Record<string, string>; // (characterId | "self") → mute expiry ISO
    allowAdminActionsOnUser?: boolean; // characters may kick/mute the user (default off)
    groupLinks?: { toPrivate?: boolean; toGroup?: boolean; shareMemory?: boolean };
    isSpectator?: boolean; // 围观群：用户不在群内，只能生成/线下
    /** 群成员自动闲聊：开启后按随机间隔让群成员主动发言。nextFireAt 为内部调度戳。 */
    groupAutoChat?: {
        enabled?: boolean;
        minMinutes?: number;
        maxMinutes?: number;
        nextFireAt?: number;
    };
};

export type ChatMessageStatus = "sending" | "sent" | "read" | "failed" | "rejected";
export type ChatMessageRole = "user" | "assistant" | "system" | "tool";

export type StateValue = { name: string; value: number };
export type NativeToolCallRecord = { id: string; name: string; args: Record<string, unknown>; thoughtSignature?: string };
export type NativeToolResultRecord = { toolCallId: string; name: string; content: string };

export type ChatMessage = {
    callHistoryId?: string;
    id: string;
    sessionId: string;
    noticeKind?: "favorite" | "thought" | "nickname" | "relation" | "avatar";
    role: ChatMessageRole;
    content: string;
    status: ChatMessageStatus;
    createdAt: string; // ISO date
    order?: number; // Stable per-session display order
    responseBatchId?: string; // Assistant raw-response batch id
    rawResponseText?: string; // Assistant raw response before parsing/splitting
    responseRoundId?: string; // Group-chat whole-round id shared across all bubbles in one assistant turn
    toolExecutionId?: string; // Links visible tool attachments to their persisted tool result
    editableResponseText?: string; // Processed text shown in the reply editor
    isRetracted?: boolean;
    mediaType?: "image" | "audio" | "video"
        | "red_packet" | "transfer" | "location"
        | "poke" | "sticker" | "quote" | "dice"
        | "voice_call" | "video_call"
        | "meeting_invite"
        | "friend_request"
        | "recall"
        | "accept_red_packet" | "decline_red_packet" | "accept_transfer" | "decline_transfer"
        | "payment_request" | "accept_payment_request" | "decline_payment_request"
        | "music" | "music_share" | "music_notify" | "music_not_found"
        | "xiaohongshu_note_share"
        | "gift"
        | "contact_card"
        | "app_card"
        | "tool_notice"
        | "tool_call"
        | "tool_result"
        | "memory_write_request"
        | "reading_discuss"
        | "system_instruction"
        | "group_admin_notice"
        | "media_file"
        | `plugin:${string}`; // 聊天插件自定义消息类型（由注册该 kind 的插件渲染气泡）
    meetingRecord?: string;
    origin?: "chat" | "reading_discuss" | "custom_app" | "custom_app_background" | "story_floating_phone";
    mediaUrl?: string;
    mediaData?: {
        amount?: number;          // 红包/转账金额
        count?: number;           // 红包个数
        label?: string;           // 红包留言/转账备注/照片描述/位置名/表情名
        status?: "pending" | "opened" | "received" | "declined" | "paid" | "canceled";  // 红包/转账/代付状态
        quoteMessageId?: string;  // 引用消息 ID
        quotePreview?: string;    // 引用消息预览文本
        quoteRole?: ChatMessageRole; // 引用消息的 role
        stickerId?: string;
        stickerAssetId?: string;
        stickerSummary?: string; // Prompt-only, never persisted by recognition.
        stickerSource?: "exclusive" | "shared" | "personal" | "borrowed" | "builtin";
        stickerUrl?: string;      // 表情包图片路径
        diceFace?: number;        // 骰子点数（1-6），气泡翻滚后定格并与全屏动效一致
        pokeSender?: string;      // 拍一拍发起人名字
        pokeTarget?: string;      // 拍一拍目标名字
        pokeAction?: string;      // AI 即兴拍一拍动作（如「摸了摸你的头发」）
        contactCardName?: string; // 名片被推荐人名字（渲染时按推荐人同世界实时解析，未建档也可成卡）
        contactCardIntro?: string; // 名片附带简短身份/性格介绍（点击添加为 NPC 时自动写入档案）
        senderName?: string;      // 转账发起人显示名（群聊）
        recipientId?: string;     // 转账收款人角色 ID
        recipientName?: string;   // 转账收款人显示名
        claimedBy?: string[];     // 群红包已领取人名列表
        claimedAmounts?: Record<string, number>; // 拼手气红包：每人领取金额
        walletTransactionId?: string; // 发送红包/转账时扣款流水
        walletRefundTransactionId?: string; // 被拒收/退回时退款流水
        walletDepositTransactionId?: string; // 领取红包/转账时入账流水
        shoppingGiftId?: string; // 购物订单中的可送礼物实例 ID
        giftOrderId?: string;    // 礼物来源订单 ID
        giftItemId?: string;     // 礼物来源商品 ID
        giftName?: string;       // 礼物商品名
        giftMerchantLabel?: string; // 礼物来源商家
        giftPriceLabel?: string; // 礼物商品价格
        giftPreviewIcon?: string;// 礼物展示图标
        giftTone?: "ivory" | "mist" | "blush" | "graphite";
        giftDeliveredAt?: string;// 到货时间
        giftSentAt?: string;     // 送出时间
        paymentRequestId?: string; // 代付请求 ID
        shoppingOrderId?: string;  // 代付关联购物订单 ID
        paymentRequestAmountLabel?: string; // 代付金额展示
        paymentRequestItemsText?: string;   // AI 输出的代付商品文本
        paymentRequestItems?: Array<{
            title: string;
            detail: string;
            priceLabel: string;
            quantityLabel: string;
        }>;
        paymentRequestSummary?: string;
        paymentRequesterId?: string;
        paymentRequesterName?: string;
        paymentPayerId?: string;
        paymentPayerName?: string;
        paymentRequestedAt?: string;
        paymentResolvedAt?: string;
        paymentWalletTransactionId?: string;
        blackMarketTheaterLocalId?: string;
        blackMarketTheaterTemplateId?: string;
        blackMarketTheaterTitle?: string;
        blackMarketTheaterCodeName?: string;
        blackMarketTheaterRarity?: string;
        blackMarketTheaterSynopsis?: string;
        blackMarketTheaterGlyph?: string;
        blackMarketTheaterStartedAt?: string;
        claimer?: string;         // 领取/接受动作的执行人名
        owner?: string;           // 领取/接受动作的目标人名（谁发的红包/转账）
        adminAction?: "transfer_owner" | "set_admin" | "unset_admin" | "kick" | "invite" | "mute" | "unmute"; // 群管理操作类型
        adminActorName?: string;  // 群管理操作执行人显示名
        adminTargetName?: string; // 群管理操作目标显示名
        adminMuteMinutes?: number;// 禁言时长（分钟）
        blacklistEvent?: "block" | "unblock"; // 仿真拉黑系统事件类型（私聊：用户拉黑/解除拉黑角色）
        blacklistCharacterName?: string; // 拉黑事件发生时的角色名（用于事件详情与上下文）
        blacklistUserName?: string;      // 拉黑事件发生时的用户名（用于事件详情与上下文）
        musicTitle?: string;      // 音乐标题
        musicArtist?: string;     // 音乐歌手
        xiaohongshuAuthor?: string;       // 小红书分享作者
        xiaohongshuTitle?: string;        // 小红书分享标题
        xiaohongshuBody?: string;         // 小红书分享正文
        xiaohongshuDescription?: string;  // 小红书分享图片/视频描述
        xiaohongshuNoteType?: "post" | "video";
        xiaohongshuTags?: string[];
        xiaohongshuImageAssetId?: string;
        xiaohongshuCoverIcon?: string;
        xiaohongshuTone?: string;
        callDuration?: string;    // 通话时长（如 05:23）
        voiceDuration?: number;   // 语音条时长（秒）
        synthesizedFromText?: string; // 语音条当前音频对应的合成文本
        memoryContent?: string;   // 记忆写入内容
        memoryReason?: string;    // 记忆写入原因
        memoryImportance?: number;// 记忆写入重要性
        memoryRequestStatus?: "pending" | "approved" | "ignored";
        /** 角色发起的线下见面邀请。 */
        meetingInviteStatus?: "pending" | "accepted" | "declined";
        meetingInviteCharacterId?: string;
        meetingInviteCharacterName?: string;
        meetingInviteResolvedAt?: string;
        meetingInviteStorySessionId?: string;
        /** 被拉黑角色发出的好友申请。接受 = 解除拉黑。 */
        friendRequestStatus?: "pending" | "accepted" | "declined";
        friendRequestResolvedAt?: string;
        fileType?: "audio" | "image" | "video" | "file";
        fileName?: string;
        fileDuration?: number;
        useReferenceImage?: boolean; // AI photo tag: whether to send the character reference image to the generator
        imageGenerationMediaRef?: string;
        imageGenerationPrompt?: string;
        imageGenerationUsedReference?: boolean;
        imageGenerationStatus?: "pending" | "failed" | "generated";
        imageGenerationError?: string;
        mediaCompressedAt?: string;
        mediaCleanedAt?: string;
        readingBookTitle?: string; // 阅读讨论所属书名，用于 prompt 短期记忆边界
        appId?: string;
        appName?: string;
        appCardTitle?: string;
        appCardBody?: string;
        appCardSummary?: string;
        appCardTone?: string;
        appCardLayout?: Record<string, unknown>;
        appDirectiveId?: string;
        appDirectiveLabel?: string;
        appDirectiveArgs?: string[];
        appDirectiveRaw?: string;
        appSceneId?: string;
        appSceneTag?: string;
        appTags?: string[];
        appHistoryText?: string;
        appHistoryRole?: ChatMessageRole;
        avatarRecommendationForCharacterId?: string;
        avatarRecommendationStatus?: "pending" | "accepted" | "declined";
        manualTranslation?: string; // 长按菜单「翻译」生成的手动译文（模型没输出 |双语 时的兜底）
    };
    isTyping?: boolean; // temporary flag for UI rendering
    statusPanel?: string; // AI display-only status content from [状态栏] tags
    statusRegionMode?: "custom"; // 该消息生成时会话处于自定义状态栏模式（缺省=原生渲染）
    innerMonologue?: string; // AI inner monologue content from [内心] tags
    reasoningText?: string; // 模型思维链（reasoning/CoT）内容，挂在回复批次的第一条气泡上
    stateValues?: StateValue[]; // parsed character state values from inner monologue
    // 本轮回复实际输出的状态值（未合并历史）。undefined = 旧数据（渲染时回退到 stateValues）；
    // [] = 本轮明确没输出（内心卡片不显示状态面板）。stateValues 仍存合并快照供状态链读取。
    freshStateValues?: StateValue[];
    followUpIndex?: number; // which follow-up round produced this message (1 = first follow-up)
    nativeToolCalls?: NativeToolCallRecord[]; // assistant native function/tool calls for prompt replay
    nativeToolResult?: NativeToolResultRecord; // tool result paired with an assistant native tool call
    nativeToolReasoning?: string; // provider reasoning content required by some tool APIs
    nativeToolOpenRouterReasoningDetails?: unknown[]; // OpenRouter provider-private reasoning state for tool replay
    cloudSync?: {
        source: "weixin-cloud";
        botId?: string;
        externalId?: string;
        direction?: "inbound" | "outbound" | "local";
        syncedAt?: string;
        /** 云端主动回复对应的本地触发消息，用于跨时钟因果排序。 */
        replyAfterLocalMessageId?: string;
    };
    // Group chat fields
    senderCharacterId?: string; // which character sent this assistant message in a group chat
    senderName?: string; // cached display name to avoid repeated lookups
};

// ── 聊天提示音配置 ────────────────────────────────────────────────

export type ChatSoundKind = "newMessage" | "sendMessage" | "incomingCall" | "outgoingCall" | "hangup";

export type ChatSoundConfig = {
    /** 是否开启该提示音 */
    enabled?: boolean;
    /** 音频来源："file"=用户上传的音频文件（IndexedDB 资产 id）；"url"=音频 URL */
    sourceType?: "file" | "url";
    /** sourceType="file" 时为资产 id；sourceType="url" 时为音频地址 */
    value?: string;
    /** （仅新消息音效）开启后当前正打开该聊天时，角色新消息不播放音效 */
    muteActiveChat?: boolean;
    /** （仅新消息音效）开启后同一角色连续多条消息只播一次音效 */
    notifyOncePerBurst?: boolean;
};

export type ChatSoundsConfig = {
    newMessage?: ChatSoundConfig;
    sendMessage?: ChatSoundConfig;
    incomingCall?: ChatSoundConfig;
    outgoingCall?: ChatSoundConfig;
    hangup?: ChatSoundConfig;
};
