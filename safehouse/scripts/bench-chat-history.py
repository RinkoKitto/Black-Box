"""Run with Safehouse's Vite server and Python Playwright. Uses an ephemeral browser profile."""
import argparse
import json

from playwright.sync_api import sync_playwright


BENCHMARK = r"""async () => {
    const history = await import("/features/chat-history/index.ts");
    const { chatDb: db, dbPutMessage, dbDeleteMessage, dbDeleteMessagesBySession,
        dbBulkPutMessages, dbPutCloudMessageAtomic } = await import("/lib/chat-db.ts");
    const { flushPendingWrites } = await import("/lib/pending-writes.ts");
    const { interaction } = await import("/features/chat-history/model.ts");
    const sessionId = "synthetic", count = 100000;
    const begin = Date.parse("2023-12-30T00:00:00+08:00");
    function make(i) {
        return {
            id: "f" + String(i).padStart(6, "0"), sessionId,
            role: i % 2 ? "assistant" : "user", status: "sent",
            content: (i % 101 === 0 ? "特例！" : "") + "聊天内容 " + i + " Hello.",
            createdAt: new Date(begin + Math.floor(i / 2) * 120000).toISOString(),
        };
    }
    function check(condition, label) {
        if (!condition) throw Error(label);
    }
    // Dexie v2 对应 IndexedDB 版本号 20。拒绝在已有数据库上运行。
    check(!(await indexedDB.databases()).length, "expected an empty profile");
    const old = await new Promise((resolve, reject) => {
        const req = indexedDB.open("AiPhoneChatDB", 20);
        req.onupgradeneeded = () => {
            const schema = {
                messages: ["sessionId", "createdAt"], sessions: ["contactId"],
                contacts: ["characterId"], cloudDelivered: ["sessionId", "deliveredAt"],
            };
            for (const [name, indexes] of Object.entries(schema)) {
                const table = req.result.createObjectStore(name, { keyPath: "id" });
                for (const index of indexes) table.createIndex(index, index);
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
    for (let end = count; end > 0; end -= 1000) {
        await new Promise((resolve, reject) => {
            const tx = old.transaction("messages", "readwrite");
            const table = tx.objectStore("messages");
            for (let i = end - 1; i >= end - 1000; i--) table.add(make(i));
            tx.oncomplete = resolve;
            tx.onabort = () => reject(tx.error);
        });
    }
    old.close();
    await db.open();
    const size = async () => (await navigator.storage.estimate()).usage;
    const base = await size();
    const start = performance.now();
    await history.ensureHistory();
    const buildMs = performance.now() - start;
    const bytes = (await size()) - base;
    const measurements = {calendar: [], typing: [], jump: []};
    for (let i = 0; i < 25; i++) {
        const t = performance.now();
        await history.historyDays(sessionId, i % 2 ? "2024-01" : "2024-02");
        const t2 = performance.now();
        measurements.calendar.push(t2 - t);
        const results = await history.searchPage(sessionId, ["聊", "聊天", "聊天内", "HELLO.", "特例！"][i % 5]);
        const t3 = performance.now();
        measurements.typing.push(t3 - t2);
        const id = results.hits[i % 5].id;
        const win = await history.readWindow(sessionId, id, 25, 25);
        measurements.jump.push(performance.now() - t3);
        check(win?.messages.some(x => x.id === id), "jump");
    }
    const timings = {};
    for (const [k, list] of Object.entries(measurements)) {
        list.sort((a, b) => a - b);
        timings[k] = {p50: list[12], p95: list[23]};
    }
    let cursor, pages = 0;
    const ids = new Set();
    do {
        const {hits, next} = await history.searchPage(sessionId, "特例！", cursor);
        for (const x of [hits[0], hits[Math.floor(hits.length / 2)], hits.at(-1)]) {
            const win = await history.readWindow(sessionId, x.id, 25, 25);
            check(win?.messages.some(y => y.id === x.id), "missing page hit");
        }
        for (const x of hits) {
            check(!ids.has(x.id), "duplicate hit");
            ids.add(x.id);
        }
        pages++;
        cursor = next;
    } while (cursor);
    check(ids.size === Math.ceil(count / 101), "hit count");
    check(await history.dayFirst(sessionId, "2023-12-30") === "f000000", "midnight");
    check((await history.readWindow(sessionId, "f000000", 25, 25)).messages[1].id === "f000001", "tie");
    check(!(await history.readWindow("foreign", "f000000", 25, 25)), "scope");
    check(await history.dayFirst(sessionId, "2024-02-29") === "f087840", "leap day");
    check(!(await history.readWindow(sessionId, make(count - 1).id, 25, 25)).newer, "last");
    const dates = await history.historyDays(sessionId);
    check(dates.reduce((a, b) => a + b.user + b.assistant, 0) === count, "daily totals");
    check(interaction(dates, dates.at(-1).day).streak === 70, "streak");
    dbPutMessage({...make(0), content: "测试修改"});
    await flushPendingWrites();
    check((await history.searchPage(sessionId, "测试修改")).hits.length === 1, "edited");
    dbPutMessage({...make(0), isRetracted: true});
    await flushPendingWrites();
    check(!(await history.searchPage(sessionId, "测试修改")).hits.length, "retract");
    dbDeleteMessage(make(1).id);
    await flushPendingWrites();
    check(await history.dayFirst(sessionId, "2023-12-30") === "f000002", "delete");
    const other = { ...make(0), sessionId: "other", content: "仅上下文" };
    await dbBulkPutMessages([
        {...other, id: "a", role: "system"}, {...other, id: "b", role: "tool", mediaType: "tool_result"},
        {...other, id: "c", role: "user", content: "可搜索"},
    ]);
    check((await history.readWindow("other", "c", 2, 0)).messages.length === 3, "preserve context");
    check(await history.dayFirst("other", "2023-12-30") === "c", "first counted message");
    check(!(await history.searchPage("other", "仅上下文")).hits.length, "hidden notices");
    const cloud = {...other, id: "d", role: "assistant", content: "补收"};
    check((await dbPutCloudMessageAtomic(cloud, "cloud-1")).inserted, "new cloud row");
    check(!(await dbPutCloudMessageAtomic(cloud, "cloud-1")).inserted, "duplicate cloud row");
    check((await history.historyDays("other"))[0].assistant === 1, "cloud summary");
    dbDeleteMessagesBySession("other");
    await flushPendingWrites();
    check(!(await history.historyDays("other")).length, "clear");
    return {count, buildMs, bytes, timings, hits: ids.size, pages};
}"""


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=3001)
    options = parser.parse_args()
    origin = f"http://127.0.0.1:{options.port}"
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True)
        context = browser.new_context(timezone_id="Asia/Shanghai")
        page = context.new_page()
        page.route("**/*", lambda route: route.continue_() if route.request.url.startswith(origin + "/") else route.abort())
        page.route(origin + "/history-bench", lambda route: route.fulfill(content_type="text/html", body="<title>History</title>"))
        page.goto(origin + "/history-bench")
        result = page.evaluate(BENCHMARK)
        print(json.dumps({"chrome": browser.version, **result}, indent=2))
        browser.close()


if __name__ == "__main__":
    main()
