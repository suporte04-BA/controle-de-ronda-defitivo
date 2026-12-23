// Servidor Node do Controle de Ronda (100% local, sem Supabase/Cloudflare).
// - Serve dist/client (assets) e dist/server (SSR + server functions)
// - Monta a API local em /auth/v1, /rest/v1 e /storage/v1 (PostgreSQL local)
import "./env.mjs";
import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

import { isApiPath, handleApi } from "./api/index.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CLIENT_DIR = join(ROOT, "dist", "client");
const PORT = Number(process.env.PORT || 2768);
const HOST = process.env.HOST || "0.0.0.0";
const MAX_BODY = 100 * 1024 * 1024;

const entryModule = await import(join(ROOT, "dist", "server", "index.js"));
const entry = entryModule.default ?? entryModule;
const app = typeof entry.fetch === "function" ? entry : entry.default;
if (!app || typeof app.fetch !== "function") {
  throw new Error("Handler SSR não encontrado em dist/server/index.js");
}

const MIME = {
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
};

async function staticFile(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const filePath = normalize(join(CLIENT_DIR, decoded));
  if (!filePath.startsWith(CLIENT_DIR)) return null;
  try {
    const info = await stat(filePath);
    if (!info.isFile()) return null;
    return { filePath, data: await readFile(filePath) };
  } catch {
    return null;
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error("payload too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

    if (url.pathname === "/_health") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ ok: true, timestamp: new Date().toISOString() }));
    }

    if (isApiPath(url.pathname)) {
      const raw = req.method === "GET" || req.method === "HEAD" ? Buffer.alloc(0) : await readBody(req);
      const ct = String(req.headers["content-type"] || "");
      if (raw.length && ct.includes("application/json")) {
        try {
          req.bodyJson = JSON.parse(raw.toString("utf8"));
        } catch {
          res.writeHead(400, { "content-type": "application/json" });
          return res.end(JSON.stringify({ message: "invalid JSON body" }));
        }
      }
      return await handleApi(req, res, url, raw);
    }

    if (url.pathname.startsWith("/functions/v1/")) {
      res.writeHead(501, { "content-type": "application/json; charset=utf-8" });
      return res.end(
        JSON.stringify({
          ok: false,
          error:
            "Edge Function não disponível no servidor local. Os relatórios por e-mail seguem no Supabase até a portabilidade.",
        }),
      );
    }

    if (req.method === "GET" || req.method === "HEAD") {
      const file = await staticFile(url.pathname);
      if (file) {
        res.writeHead(200, {
          "content-type": MIME[extname(file.filePath)] || "application/octet-stream",
          "cache-control": url.pathname.startsWith("/assets/")
            ? "public, max-age=31536000, immutable"
            : "no-cache",
          "content-length": file.data.length,
        });
        return res.end(req.method === "HEAD" ? undefined : file.data);
      }
    }

    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
      else if (v !== undefined) headers.set(k, v);
    }
    const hasBody = req.method !== "GET" && req.method !== "HEAD";
    const request = new Request(url, {
      method: req.method,
      headers,
      body: hasBody ? req : undefined,
      duplex: hasBody ? "half" : undefined,
    });

    const response = await app.fetch(request, process.env, {});
    const outHeaders = {};
    response.headers.forEach((v, k) => {
      outHeaders[k] = v;
    });
    res.writeHead(response.status, outHeaders);
    if (response.body) {
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(Buffer.from(value));
      }
    }
    res.end();
  } catch (err) {
    console.error("[server]", err);
    if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
    res.end("Erro interno");
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Controle de Ronda rodando em http://${HOST}:${PORT}`);
});

for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
  });
}
