import { createRequire } from "node:module";
import { build } from "esbuild";
import "fake-indexeddb/auto";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
export async function load(contents, stubs = {}) {
  const result = await build({
    stdin: { contents, resolveDir: root, loader: "ts" },
    format: "cjs",
    platform: "node",
    bundle: true,
    packages: "external",
    write: false,
    jsx: "automatic",
    alias: { "@": root },
    plugins: [
      {
        name: "fixtures",
        setup(b) {
          b.onResolve({ filter: /.*/ }, (a) => {
            const key = Object.keys(stubs).find((k) => a.path === k || a.path.endsWith("/" + k));
            if (key) return { path: key, namespace: "mock" };
          });
          b.onLoad({ filter: /.*/, namespace: "mock" }, (args) => ({
            contents: "module.exports=fixtures[" + JSON.stringify(args.path) + "]",
          }));
        },
      },
    ],
  });
  const mod = { exports: {} };
  new Function("module", "exports", "require", "fixtures", result.outputFiles[0].text)(
    mod,
    mod.exports,
    createRequire(import.meta.url),
    stubs,
  );
  return mod.exports;
}
