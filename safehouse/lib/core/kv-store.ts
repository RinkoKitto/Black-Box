// lib/core/kv-store.ts
// Generic typed key-value store helper to eliminate repetitive *-storage.ts boilerplate.

import { kvGet, kvSet, registerKvMigration } from "@/lib/kv-db";

export interface TypedKvStore<T> {
  readonly key: string;
  load: () => T;
  save: (value: T) => void;
  update: (updater: (current: T) => T) => T;
  reset: () => void;
}

export function createKvStore<T>(key: string, defaultValue: T): TypedKvStore<T> {
  registerKvMigration(key);

  const cloneDefault = (): T =>
    typeof defaultValue === "object" && defaultValue !== null
      ? (JSON.parse(JSON.stringify(defaultValue)) as T)
      : defaultValue;

  const load = (): T => {
    try {
      const raw = kvGet(key);
      if (!raw) return cloneDefault();
      return JSON.parse(raw) as T;
    } catch {
      return cloneDefault();
    }
  };

  const save = (value: T): void => {
    try {
      kvSet(key, JSON.stringify(value));
    } catch (err) {
      console.warn(`[KvStore] save failed for "${key}":`, err);
    }
  };

  const update = (updater: (current: T) => T): T => {
    const next = updater(load());
    save(next);
    return next;
  };

  const reset = (): void => {
    save(cloneDefault());
  };

  return { key, load, save, update, reset };
}
