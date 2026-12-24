const fs = require("node:fs");
const api = require("@neteasecloudmusicapienhanced/api");

let port = 18766;
try {
  const opts = JSON.parse(fs.readFileSync("/data/options.json", "utf8"));
  if (opts && typeof opts.port === "number" && opts.port > 0) {
    port = opts.port;
  }
} catch {
  // use default port
}

process.env.CORS_ALLOW_ORIGIN = "*";

const start = async () => {
  console.log(`[netease_music_api] Starting on 0.0.0.0:${port} ...`);
  const serveNcmApi = api.serveNcmApi || (api.default && api.default.serveNcmApi);
  if (typeof serveNcmApi !== "function") {
    throw new Error("serveNcmApi not found in @neteasecloudmusicapienhanced/api");
  }
  await serveNcmApi({
    port,
    host: "0.0.0.0",
    checkVersion: false,
  });
};

start().catch((err) => {
  console.error("[netease_music_api] Fatal startup error:", err);
  process.exit(1);
});
