const MAX = 12 * 1024 * 1024;
export function splitPages(raw: string) {
  const pages: string[] = [];
  for (const chapter of raw
    .replace(/\r\n?/g, "\n")
    .split(/(?=^#{1,4} |^第[一二三四五六七八九十百千万零〇两\d]+[章节卷])/mu)) {
    let rest = chapter.trim();
    while (rest) {
      let end = Math.min(rest.length, 850);
      if (end < rest.length) {
        const cut = Math.max(rest.lastIndexOf("\n", end - 1), rest.lastIndexOf("。", end - 1));
        if (cut > 390) end = cut + 1;
        if (/[\uD800-\uDBFF]/.test(rest[end - 1])) end--;
      }
      pages.push(rest.slice(0, end));
      rest = rest.slice(end).trimStart();
    }
  }
  return pages;
}
function xml(text: string) {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.querySelector("parsererror")) throw Error("EPUB 章节格式错误");
  return doc;
}
export async function pagesFromFile(file: File) {
  if (file.size > MAX) throw Error("请选择 12 MB 以内的文档");
  if (/\.(txt|md)$/i.test(file.name)) return splitPages(await file.text());
  if (!/\.epub$/i.test(file.name)) throw Error("仅支持 TXT、MD、EPUB");
  const zip = await (await import("jszip")).default.loadAsync(file);
  let bytes = 0;
  async function read(path: string) {
    const entry = zip.file(path);
    if (!entry) throw Error("找不到 EPUB 章节");
    const text = await new Promise<string>((resolve, reject) => {
      // JSZip exposes this incremental reader at runtime but omits it from JSZipObject.
      const stream = (
        entry as typeof entry & {
          internalStream(type: "uint8array"): import("jszip").JSZipStreamHelper<Uint8Array>;
        }
      ).internalStream("uint8array");
      const decoder = new TextDecoder();
      const parts: string[] = [];
      stream
        .on("data", (chunk) => {
          bytes += chunk.length;
          if (bytes > 2 * MAX) {
            stream.pause();
            reject(Error("解压后文档过大"));
            return;
          }
          parts.push(decoder.decode(chunk, { stream: true }));
        })
        .on("error", reject)
        .on("end", () => resolve(parts.join("") + decoder.decode()))
        .resume();
    });
    return xml(text);
  }
  const path = (await read("META-INF/container.xml")).querySelector("rootfile")?.getAttribute("full-path");
  if (!path) throw Error("无效的 EPUB 目录");
  const manifest = await read(path);
  const files = new Map(
    Array.from(manifest.querySelectorAll("manifest item"), (n) => [n.id, n.getAttribute("href")]),
  );
  const pages: string[] = [];
  const spine = Array.from(manifest.querySelectorAll("spine itemref"));
  if (spine.length > 2000) throw Error("章节数量过多");
  for (const item of spine) {
    const href = files.get(item.getAttribute("idref") || "");
    if (!href) continue;
    const url = new URL(href, "https://book.invalid/" + path);
    if (url.origin !== "https://book.invalid") continue;
    const doc = await read(decodeURIComponent(url.pathname.slice(1)));
    doc.querySelectorAll("style,script,iframe").forEach((node) => node.remove());
    doc.querySelectorAll("p,br,h1,h2,h3,li").forEach((node) => node.after("\n"));
    pages.push(...splitPages(doc.querySelector("body")?.textContent || ""));
  }
  return pages;
}
