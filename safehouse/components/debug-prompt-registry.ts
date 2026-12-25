export type ExtraPromptAppId = never;

export type ExtraPromptAppDefinition = {
    id: ExtraPromptAppId;
    label: string;
    emptyText: string;
};

export const EXTRA_PROMPT_APPS: ExtraPromptAppDefinition[] = [];

export const EXTRA_PROMPT_APP_LABELS: Record<string, string> = {};
