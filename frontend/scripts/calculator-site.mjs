import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../../docs", import.meta.url));
const types = {
  ".html": "text/html; charset=utf-8",
  ".mjs": "text/javascript",
  ".js": "text/javascript",
  ".wasm": "application/wasm",
  ".css": "text/css",
  ".json": "application/json",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

export async function roomCeiling() {
  const data = JSON.parse(await readFile(resolve(root, "api/v1/calculator/index.json"), "utf8"));
  return data.br_values.at(-1);
}

export async function calculatorSite(remote) {
  if (remote) return { url: remote };
  const server = createServer(async (request, response) => {
    try {
      const path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
      const file = resolve(root, "." + path, path.endsWith("/") ? "index.html" : "");
      if (!file.startsWith(root + sep)) return response.writeHead(403).end();
      const content = await readFile(file);
      response.setHeader("Content-Type", types[extname(file)] ?? "application/octet-stream");
      response.end(content);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((ready, reject) => server.once("error", reject).listen(0, "127.0.0.1", ready));
  return {
    url: `http://127.0.0.1:${server.address().port}/calculator/`,
    close: () => new Promise(done => server.close(done)),
  };
}
