import { createKvStore } from "./core/kv-store";

// Read-only compatibility for messages excluded before the action was retired.
// Do not rewrite the user's original messages or expose a new toggle.
const previousExclusions = createKvStore<Record<string, true>>("safehouse-msg-hidden-v1", {});

export function forModel<T extends { id: string }>(messages: T[]): T[] {
    const excluded = previousExclusions.load();
    return messages.filter(message => !excluded?.[message.id]);
}
