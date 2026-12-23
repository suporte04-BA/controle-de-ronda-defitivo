// Servidor Node do Controle de Ronda (sem Cloudflare).
// Serve os assets estáticos de dist/client e delega o resto (SSR + server functions)
// ao handler fetch gerado por `vite build` em dist/server/index.js.
import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CLIENT_DIR = join(ROOT, "dist", "client");
const PORT = Number(process.env.PORT || 2768);
const HOST = process.env.HOST || "0.0.0.0";

const entryModule = await import(join(ROOT, "dist", "server", "index.js"));
const entry = entryModule.default ?? entryModule;
const handler = typeof entry.fetch === "function" ? entry : entry.default;
if (!handler || typeof handler.fetch !== "function") {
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

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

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
        res.end(req.method === "HEAD" ? undefined : file.data);
        return;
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

    const response = await handler.fetch(request, process.env, {});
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
    console.error("[node-server]", err);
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
