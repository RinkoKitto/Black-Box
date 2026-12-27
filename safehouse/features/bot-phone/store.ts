import { kvGet, kvSetAsync } from "@/lib/kv-db";

export const appId = "feature:bot-phone";
export const sections = ["备忘录", "短信", "钱包"] as const;
export type Section = (typeof sections)[number];
export type Entry = { kind: Section; title: string; text: string; cents?: number; at: number };
export type Phone = { pin: string; entries: Entry[] };
const key = (actor: string) => "bot-phone.v1:" + actor;
export const changed = "bot-phone-updated";

export function readPhone(actor: string): Phone | null {
  if (!actor) return null;
  const raw = kvGet(key(actor));
  return raw ? JSON.parse(raw) : null;
}

function pin(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}$/.test(value)) throw Error("请使用四位虚构数字密码");
  return value;
}

export function entry(input: Record<string, unknown>, at = Date.now()): Entry {
  const { kind, title, text, amount } = input;
  if (
    !sections.some((k) => k === kind) ||
    typeof title !== "string" ||
    !title.trim() ||
    typeof text !== "string" ||
    !text.trim() ||
    title.length > 80 ||
    text.length > 1500
  )
    throw Error("请提供有效的分类、标题和内容");
  const item: Entry = { kind: kind as Section, title: title.trim(), text: text.trim(), at };
  if (kind === "钱包") {
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0.01 || amount > 1000000)
      throw Error("购买金额应为正数，单位为元");
    item.cents = Math.round(amount * 100);
  }
  return item;
}

export function parsePhone(content: string): Phone {
  const data = JSON.parse(content.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ""));
  if (!Array.isArray(data?.entries) || data.entries.length > 12) throw Error("手机记录格式错误");
  const now = Date.now();
  const entries: Entry[] = data.entries.map((x: Record<string, unknown>) => entry(x, now));
  if (!sections.every((k) => entries.some((e) => e.kind === k))) throw Error("手机内容不完整，请重试");
  return { pin: pin(data.pin), entries };
}

async function persist(actor: string, phone: Phone) {
  if (!actor) throw Error("没有目标角色");
  await kvSetAsync(key(actor), JSON.stringify(phone));
  window.dispatchEvent(new Event(changed));
}

export async function initialize(actor: string, phone: Phone) {
  if (readPhone(actor)) throw Error("已存在这位角色的手机");
  await persist(actor, phone);
}

export async function updatePhone(actor: string, args: Record<string, unknown>) {
  const phone = readPhone(actor);
  if (!phone) throw Error("请先在查手机里创建角色手机");
  if (args.kind === "修改密码") phone.pin = pin(args.pin);
  else phone.entries.unshift(entry(args));
  await persist(actor, phone);
}
