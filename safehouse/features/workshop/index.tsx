import Dexie, { type Table } from "dexie";
import { useState, useEffect } from "react";
import { mdiWidgetsOutline, mdiApplicationBracketsOutline } from "@mdi/js";
import {
  defineApp,
  registerApp,
  unregisterApp,
  getRegisteredApp,
  type SafehouseAppHostProps,
} from "@/lib/core/app-registry";
import { openApp } from "@/lib/core/app-navigation";
type LocalApp = { id: string; name: string; html: string; pin: boolean; script: boolean };
class Catalog extends Dexie {
  apps!: Table<LocalApp, string>;
  constructor() {
    super("SafehouseWorkshop");
    this.version(1).stores({ apps: "id" });
  }
}
const db = new Catalog();
const appId = (id: string) => `feature:html-${id}` as const;
const pinned = new Set<string>();
function sync(item: LocalApp) {
  if (!getRegisteredApp("feature:workshop")) return;
  const id = appId(item.id);
  if (item.pin) {
    pinned.add(id);
    registerApp({
      id,
      label: item.name,
      iconPath: mdiApplicationBracketsOutline,
      tone: "#397c84",
      Component: ({ onClose }) => <Frame item={item} close={onClose} />,
    });
  } else {
    pinned.delete(id);
    unregisterApp(id);
  }
}
function Frame({ item, close }: { item: LocalApp; close: () => void }) {
  const policy = `default-src 'none'; base-uri 'none'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; form-action 'none'; frame-src 'none'; script-src ${item.script ? "'unsafe-inline'" : "'none'"}`;
  return (
    <main className="h-full flex flex-col bg-white text-slate-800 pt-[env(safe-area-inset-top)]">
      <header className="flex justify-between px-4 py-3">
        <strong>{item.name}</strong>
        <button onClick={close}>关闭</button>
      </header>
      <iframe
        title={item.name}
        key={item.id}
        className="w-full flex-1 border-0"
        data-local-app=""
        referrerPolicy="no-referrer"
        sandbox={item.script ? "allow-scripts" : ""}
        srcDoc={`<!doctype html><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="viewport" content="width=device-width,initial-scale=1">${item.html}`}
      />
    </main>
  );
}
function Workshop({ onClose }: SafehouseAppHostProps) {
  const [items, set] = useState<LocalApp[]>([]),
    [draft, edit] = useState<LocalApp>(),
    [active, show] = useState<LocalApp>(),
    [error, fail] = useState("");
  const refresh = async () => set(await db.apps.toArray());
  useEffect(() => {
    void refresh().catch((e) => fail(String(e)));
  }, []);
  const blank = () => ({
    id: Array.from(crypto.getRandomValues(new Uint32Array(3))).join("-"),
    name: "我的应用",
    html: "<h1>你好</h1><p>在这里写下你的 HTML。</p>",
    pin: true,
    script: false,
  });
  async function save(item: LocalApp, remove = false) {
    try {
      if (!remove && (!item.name.trim() || !item.html.trim() || new Blob([item.html]).size > 2000000))
        throw Error("请填写名称与 HTML，单文件不超过 2 MB");
      if (remove) {
        if (!confirm("删除这个本地应用和桌面入口？")) return;
        await db.apps.delete(item.id);
      } else await db.apps.put(item);
      sync(remove ? { ...item, pin: false } : item);
      window.dispatchEvent(new Event("safehouse-apps-changed"));
      await refresh();
      edit(undefined);
      fail("");
    } catch (e) {
      fail(String(e));
    }
  }
  async function read(file?: File) {
    if (!file) return;
    try {
      if (file.size > 2000000) throw Error("单文件不超过 2 MB");
      edit({
        ...(draft || blank()),
        name: draft?.name || file.name.replace(/\.html?$/i, ""),
        html: await file.text(),
        script: false,
      });
      fail("");
    } catch (e) {
      fail(String(e));
    }
  }
  if (active) return <Frame item={active} close={() => show(undefined)} />;
  return (
    <main className="h-full bg-[#f3f5fa] text-slate-800 overflow-y-auto pt-[env(safe-area-inset-top)]">
      <div className="p-5 flex flex-col gap-4">
        <div className="flex justify-between">
          <button onClick={() => (draft ? edit(undefined) : onClose())}>〈 返回</button>
          <b>{draft ? "编辑应用" : "应用工坊"}</b>
          <button onClick={onClose}>关闭</button>
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="flex gap-3">
          <label className="rounded-full bg-white px-4 py-2">
            {draft ? "导入更新" : "导入 HTML"}
            <input
              type="file"
              className="hidden"
              accept=".html,.htm"
              onChange={(e) => {
                void read(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </label>
          {!draft && (
            <button className="rounded-full bg-white px-4 py-2" onClick={() => edit(blank())}>
              ＋ 新建
            </button>
          )}
        </div>
        {draft ? (
          <>
            <input
              className="p-3 bg-white rounded-xl"
              aria-label="应用名称"
              maxLength={36}
              value={draft.name}
              onChange={(e) => edit({ ...draft, name: e.target.value })}
            />
            <textarea
              aria-label="HTML 源码"
              spellCheck={false}
              className="font-mono bg-white rounded-xl p-3 text-sm h-[38vh]"
              value={draft.html}
              onChange={(e) => edit({ ...draft, html: e.target.value })}
            />
            <label>
              <input
                type="checkbox"
                checked={draft.pin}
                onChange={(e) => edit({ ...draft, pin: e.target.checked })}
              />{" "}
              添加到桌面
            </label>
            <label>
              <input
                type="checkbox"
                checked={draft.script}
                onChange={(e) => edit({ ...draft, script: e.target.checked })}
              />{" "}
              允许运行内联脚本（仅限自己审核过的代码）
            </label>
            <button className="rounded-full bg-blue-600 text-white py-3" onClick={() => void save(draft)}>
              保存应用
            </button>
          </>
        ) : (
          items.map((item) => (
            <article className="rounded-3xl bg-white p-4" key={item.id}>
              <div className="flex justify-between mb-3">
                <b>{item.name}</b>
                <button className="text-blue-600" onClick={() => show(item)}>
                  打开
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2 text-sm text-blue-700">
                <button onClick={() => edit(item)}>编辑</button>
                <button onClick={() => void save({ ...item, pin: !item.pin })}>
                  {item.pin ? "从桌面移除" : "添加到桌面"}
                </button>
                <button
                  onClick={() => {
                    const a = document.createElement("a");
                    a.href = URL.createObjectURL(new Blob([item.html], { type: "text/html" }));
                    a.download = item.name + ".html";
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
                  }}
                >
                  导出
                </button>
                <button className="text-red-500" onClick={() => void save(item, true)}>
                  删除
                </button>
              </div>
            </article>
          ))
        )}
        <p className="text-xs text-slate-500 leading-5">
          单文件
          HTML，样式和图片请内嵌。默认关闭脚本，不提供聊天、模型或宿主存储接口。仅导入可信文件，勿在应用内输入密钥和隐私资料。
        </p>
      </div>
    </main>
  );
}
export const workshop = defineApp({
  id: "feature:workshop",
  label: "应用工坊",
  iconPath: mdiWidgetsOutline,
  tone: "#327e83",
  Component: Workshop,
  dispose: () => {
    for (const id of pinned) unregisterApp(id);
    pinned.clear();
    window.dispatchEvent(new Event("safehouse-apps-changed"));
  },
  hydrate: async () => {
    for (const app of await db.apps.toArray()) if (app.pin) sync(app);
    window.dispatchEvent(new Event("safehouse-apps-changed"));
  },
});
