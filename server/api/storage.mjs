// Storage local em disco (fotos_ponto, avatars, ...), compatível com o
// subconjunto da Storage API usado pelo app (upload, signed url, remove, list).
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { pool } from "./db.mjs";
import { verify, signedToken, verifySignedToken } from "./jwt.mjs";
import { bearer } from "./auth.mjs";

const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const STORAGE_DIR = process.env.STORAGE_DIR || path.join(process.cwd(), "storage-data");
const DEFAULT_TTL = 3600;

function json(res, status, body, headers = {}) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(data),
    ...headers,
  });
  res.end(data);
}

function storageError(res, status, message, code = "StorageApiError") {
  json(res, status, { statusCode: String(status), error: code, message });
}

function safePath(p) {
  const clean = path.posix.normalize(String(p)).replace(/^(\.\.\/)+/, "");
  if (clean.startsWith("../") || clean.includes("/../")) throw new Error("invalid path");
  return clean.replace(/^\/+/, "");
}

async function filePath(bucket, objectPath) {
  const full = path.join(STORAGE_DIR, safePath(bucket), safePath(objectPath));
  if (!full.startsWith(path.join(STORAGE_DIR, safePath(bucket)))) throw new Error("invalid path");
  return full;
}

/** Sessão da requisição: service, usuário autenticado ou anônimo. */
function session(req) {
  const token = bearer(req);
  const apikey = String(req.headers["apikey"] || "");
  if (SERVICE_KEY && (token === SERVICE_KEY || apikey === SERVICE_KEY)) return { mode: "service" };
  const payload = verify(token);
  if (payload?.sub) return { mode: "user", userId: payload.sub };
  return { mode: "anon" };
}

function parseMultipart(buf, boundary) {
  const parts = [];
  const delim = Buffer.from(`--${boundary}`);
  let idx = buf.indexOf(delim);
  while (idx !== -1) {
    const start = idx + delim.length;
    if (buf.slice(start, start + 2).toString() === "--") break;
    const next = buf.indexOf(delim, start);
    if (next === -1) break;
    const part = buf.slice(start + 2, next - 2);
    const headerEnd = part.indexOf("\r\n\r\n");
    if (headerEnd !== -1) {
      const headers = part.slice(0, headerEnd).toString("utf8");
      const content = part.slice(headerEnd + 4);
      const name = headers.match(/name="([^"]*)"/)?.[1] ?? "";
      const filename = headers.match(/filename="([^"]*)"/)?.[1];
      const contentType = headers.match(/content-type:\s*([^\r\n]+)/i)?.[1]?.trim();
      parts.push({ name, filename, contentType, content });
    }
    idx = next;
  }
  return parts;
}

function extractFile(req, raw) {
  const ct = String(req.headers["content-type"] || "");
  if (ct.startsWith("multipart/form-data")) {
    const boundary = ct.split("boundary=")[1];
    const parts = parseMultipart(raw, boundary);
    const file = parts.find((p) => p.filename !== undefined) || parts[parts.length - 1];
    return { content: file?.content ?? Buffer.alloc(0), contentType: file?.contentType };
  }
  return { content: raw, contentType: ct || "application/octet-stream" };
}

async function recordObject(bucket, name, size, mimetype, owner) {
  try {
    const meta = JSON.stringify({ size, mimetype });
    const upd = await pool.query(
      "UPDATE storage.objects SET metadata = $3::jsonb, updated_at = now() WHERE bucket_id = $1 AND name = $2",
      [bucket, name, meta],
    );
    if (upd.rowCount === 0) {
      await pool.query(
        `INSERT INTO storage.objects (id, bucket_id, name, owner, metadata, created_at, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4::jsonb, now(), now())`,
        [bucket, name, owner, meta],
      );
    }
  } catch (e) {
    console.warn("[storage] registro em storage.objects falhou:", e.message);
  }
}

async function serveFile(res, bucket, objectPath, req, cache = "private, max-age=3600") {
  try {
    const fp = await filePath(bucket, objectPath);
    const data = await fs.readFile(fp);
    const ct = guessMime(objectPath);
    res.writeHead(200, { "content-type": ct, "content-length": data.length, "cache-control": cache });
    res.end(req.method === "HEAD" ? undefined : data);
  } catch {
    storageError(res, 404, "Object not found", "NotFound");
  }
}

function guessMime(p) {
  const ext = path.extname(p).toLowerCase();
  return (
    {
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".png": "image/png",
      ".webp": "image/webp",
      ".pdf": "application/pdf",
      ".json": "application/json",
      ".txt": "text/plain",
    }[ext] || "application/octet-stream"
  );
}

export async function handleStorage(req, res, url, rawBody) {
  const sess = session(req);
  const rest = url.pathname.replace(/^\/storage\/v1/, "");

  // GET público: /object/public/:bucket/:path
  let m = rest.match(/^\/object\/public\/([^/]+)\/(.+)$/);
  if (m && req.method === "GET") {
    return serveFile(res, m[1], m[2], req, "public, max-age=3600");
  }

  // GET assinado: /object/sign/:bucket/:path?token=...
  m = rest.match(/^\/object\/sign\/([^/]+)\/(.+)$/);
  if (m && req.method === "GET") {
    const token = url.searchParams.get("token");
    const check = verifySignedToken(token || "");
    if (!check || check.value !== `${m[1]}/${m[2]}`) {
      return storageError(res, 403, "Invalid signature", "InvalidSignature");
    }
    return serveFile(res, m[1], m[2], req);
  }

  // POST assinar: /object/sign/:bucket/:path  { expiresIn }
  if (m && req.method === "POST") {
    if (sess.mode === "anon") return storageError(res, 401, "Unauthorized", "Unauthorized");
    const { expiresIn } = req.bodyJson || {};
    const exp = Date.now() + Number(expiresIn || DEFAULT_TTL) * 1000;
    const token = signedToken(`${m[1]}/${m[2]}`, exp);
    return json(res, 200, { signedURL: `/object/sign/${m[1]}/${m[2]}?token=${encodeURIComponent(token)}` });
  }

  // POST upload: /object/:bucket/:path
  m = rest.match(/^\/object\/([^/]+)\/(.+)$/);
  if (m && req.method === "POST") {
    if (sess.mode === "anon") return storageError(res, 401, "Unauthorized", "Unauthorized");
    const [, bucket, objectPath] = m;
    const { content, contentType } = extractFile(req, rawBody);
    const fp = await filePath(bucket, objectPath);
    await fs.mkdir(path.dirname(fp), { recursive: true });
    await fs.writeFile(fp, content);
    await recordObject(bucket, safePath(objectPath), content.length, contentType, sess.userId ?? null);
    return json(res, 200, { Id: crypto.randomUUID(), Key: `${bucket}/${objectPath}` });
  }

  // DELETE remove: /object/:bucket  { prefixes: [...] }
  m = rest.match(/^\/object\/([^/]+)$/);
  if (m && req.method === "DELETE") {
    if (sess.mode === "anon") return storageError(res, 401, "Unauthorized", "Unauthorized");
    const prefixes = req.bodyJson?.prefixes || [];
    const removed = [];
    for (const prefix of prefixes) {
      try {
        const fp = await filePath(m[1], prefix);
        await fs.unlink(fp);
        await pool.query("DELETE FROM storage.objects WHERE bucket_id = $1 AND name = $2", [m[1], safePath(prefix)]);
        removed.push({ name: prefix });
      } catch {}
    }
    return json(res, 200, removed);
  }

  // POST listar: /object/list/:bucket
  m = rest.match(/^\/object\/list\/([^/]+)$/);
  if (m && req.method === "POST") {
    if (sess.mode === "anon") return storageError(res, 401, "Unauthorized", "Unauthorized");
    const { prefix = "", limit = 100, offset = 0 } = req.bodyJson || {};
    const base = path.join(STORAGE_DIR, safePath(m[1]), safePath(prefix));
    const out = [];
    try {
      const entries = await fs.readdir(base, { withFileTypes: true });
      for (const e of entries) {
        if (!e.isFile()) continue;
        const st = await fs.stat(path.join(base, e.name));
        out.push({ name: e.name, id: null, updated_at: st.mtime.toISOString(), metadata: { size: st.size } });
      }
    } catch {}
    return json(res, 200, out.slice(offset, offset + limit));
  }

  storageError(res, 404, `Not found: ${req.method} ${rest}`);
}
