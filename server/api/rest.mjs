// Camada REST compatível com o subconjunto do PostgREST usado pelo app.
// Executa no PostgreSQL local respeitando as políticas RLS existentes.
import { pool } from "./db.mjs";
import { verify } from "./jwt.mjs";
import { bearer } from "./auth.mjs";

const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const OPS = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=", like: "LIKE", ilike: "ILIKE" };
const RESERVED = new Set(["select", "order", "limit", "offset", "on_conflict", "columns"]);

const pkCache = new Map();

function httpError(status, message, extra = {}) {
  return Object.assign(new Error(message), { status, ...extra });
}

function qident(name) {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) throw httpError(400, `invalid identifier: ${name}`);
  return `"${name}"`;
}

function parseFilters(searchParams, params) {
  const where = [];
  for (const [key, raw] of searchParams) {
    if (RESERVED.has(key)) continue;
    const dot = raw.indexOf(".");
    const op = dot >= 0 ? raw.slice(0, dot) : "eq";
    const val = dot >= 0 ? raw.slice(dot + 1) : raw;
    if (op === "in") {
      const inner = val.replace(/^\(/, "").replace(/\)$/, "");
      const list = inner.length
        ? inner.match(/("([^"\\]|\\.)*"|[^,]+)/g).map((s) => s.trim().replace(/^"|"$/g, ""))
        : [];
      if (!list.length) {
        where.push("false");
        continue;
      }
      const ph = list.map((v) => {
        params.push(v);
        return `$${params.length}`;
      });
      where.push(`${qident(key)} IN (${ph.join(", ")})`);
    } else if (op === "is") {
      if (val === "null") where.push(`${qident(key)} IS NULL`);
      else if (val === "true" || val === "false") where.push(`${qident(key)} IS ${val.toUpperCase()}`);
      else {
        params.push(val);
        where.push(`${qident(key)} IS NOT DISTINCT FROM $${params.length}`);
      }
    } else if (OPS[op]) {
      params.push(val);
      where.push(`${qident(key)} ${OPS[op]} $${params.length}`);
    }
  }
  return where;
}

function parseSelect(sel) {
  if (!sel || sel.trim() === "*") return "*";
  const cols = sel.split(",").map((s) => s.trim()).filter(Boolean);
  if (!cols.length || cols.some((c) => !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(c))) return "*";
  return cols.map(qident).join(", ");
}

function parseOrder(order) {
  if (!order) return "";
  const parts = order
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const [col, ...mods] = p.split(".");
      let dir = "ASC";
      let nulls = "";
      for (const m of mods) {
        if (m === "asc") dir = "ASC";
        else if (m === "desc") dir = "DESC";
        else if (m === "nullsfirst") nulls = " NULLS FIRST";
        else if (m === "nullslast") nulls = " NULLS LAST";
      }
      return `${qident(col)} ${dir}${nulls}`;
    });
  return parts.length ? ` ORDER BY ${parts.join(", ")}` : "";
}

async function withClient(req, fn) {
  const token = bearer(req);
  const apikey = String(req.headers["apikey"] || "");
  const isService = !!SERVICE_KEY && (token === SERVICE_KEY || apikey === SERVICE_KEY);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (!isService) {
      const payload = verify(token);
      const claims = payload
        ? { sub: payload.sub, email: payload.email, role: "authenticated", aud: "authenticated" }
        : {};
      await client.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
      await client.query(`SET LOCAL ROLE ${payload ? "authenticated" : "anon"}`);
    }
    const result = await fn(client);
    await client.query("COMMIT");
    return { result, isService };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

function pgStatus(err) {
  switch (err.code) {
    case "42501":
      return 403;
    case "23505":
      return 409;
    case "23503":
    case "23502":
    case "23514":
      return 409;
    case "22P02":
    case "22007":
    case "22003":
      return 400;
    case "42P01":
      return 404;
    default:
      return 400;
  }
}

function errorBody(err) {
  return {
    code: err.code || "PGRST100",
    details: err.detail || null,
    hint: err.hint || null,
    message: err.message || String(err),
  };
}

function sendJson(res, status, body, headers = {}) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(data),
    ...headers,
  });
  res.end(data);
}

function sendEmpty(res, status, headers = {}) {
  res.writeHead(status, headers);
  res.end();
}

async function primaryKey(client, table) {
  if (pkCache.has(table)) return pkCache.get(table);
  const { rows } = await client.query(
    `SELECT a.attname AS col
       FROM pg_index i
       JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
      WHERE i.indrelid = $1::regclass AND i.indisprimary`,
    [`public.${table}`],
  );
  const cols = rows.map((r) => r.col);
  pkCache.set(table, cols);
  return cols;
}

function singleMode(req) {
  const accept = String(req.headers["accept"] || "");
  return accept.includes("vnd.pgrst.object+json");
}

function prefer(req) {
  return String(req.headers["prefer"] || "").toLowerCase();
}

function applySingle(res, rows, single, selectCols) {
  if (!single) return sendJson(res, 200, rows);
  if (rows.length !== 1) {
    return sendJson(res, 406, {
      code: "PGRST116",
      details: `The result contains ${rows.length} rows`,
      hint: null,
      message: "JSON object requested, multiple (or no) rows returned",
    });
  }
  return sendJson(res, 200, rows[0]);
}

export async function handleRest(req, res, url) {
  const table = url.pathname.replace(/^\/rest\/v1\//, "").replace(/\/$/, "");
  if (!table || !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(table)) {
    return sendJson(res, 404, { code: "PGRST205", message: `Table not found` });
  }
  const params = url.searchParams;
  const selectRaw = params.get("select");
  const selectCols = parseSelect(selectRaw);
  const order = parseOrder(params.get("order"));
  let limit = params.get("limit") ? Number(params.get("limit")) : null;
  let offset = params.get("offset") ? Number(params.get("offset")) : 0;
  const range = String(req.headers["range"] || "");
  if (range && /^\d+-\d+$/.test(range)) {
    const [from, to] = range.split("-").map(Number);
    offset = from;
    limit = to - from + 1;
  }
  const p = prefer(req);
  const wantsCount = p.includes("count=exact");
  const wantsRepresentation = p.includes("return=representation");
  const mergeDuplicates = p.includes("resolution=merge-duplicates");
  const single = singleMode(req);

  try {
    const { result } = await withClient(req, async (client) => {
      const whereParams = [];
      const where = parseFilters(params, whereParams);
      const whereSql = where.length ? ` WHERE ${where.join(" AND ")}` : "";

      if (req.method === "GET" || req.method === "HEAD") {
        let sql = `SELECT ${selectCols} FROM public.${qident(table)}${whereSql}${order}`;
        if (limit != null && Number.isFinite(limit)) sql += ` LIMIT ${Math.max(0, limit)}`;
        if (offset) sql += ` OFFSET ${Math.max(0, offset)}`;
        const { rows } = await client.query(sql, whereParams);
        let total = null;
        if (wantsCount) {
          const c = await client.query(
            `SELECT count(*)::int AS n FROM public.${qident(table)}${whereSql}`,
            whereParams,
          );
          total = c.rows[0].n;
        }
        return { rows, total, single, head: req.method === "HEAD" };
      }

      if (req.method === "POST") {
        const body = req.bodyJson;
        const list = Array.isArray(body) ? body : [body];
        if (!list.length) throw httpError(400, "empty payload");
        const cols = [...new Set(list.flatMap((r) => Object.keys(r)))];
        cols.forEach(qident);
        const paramsSql = [];
        const values = [];
        list.forEach((row) => {
          const ph = cols.map((c) => {
            const v = row[c];
            values.push(v !== undefined && v !== null && typeof v === "object" ? JSON.stringify(v) : v ?? null);
            return `$${values.length}`;
          });
          paramsSql.push(`(${ph.join(", ")})`);
        });
        let conflict = params.get("on_conflict");
        let conflictCols = conflict ? conflict.split(",").map((s) => s.trim()) : [];
        if (mergeDuplicates && !conflictCols.length) conflictCols = await primaryKey(client, table);
        let sql = `INSERT INTO public.${qident(table)} (${cols.map(qident).join(", ")}) VALUES ${paramsSql.join(", ")}`;
        if (mergeDuplicates && conflictCols.length) {
          const sets = cols
            .filter((c) => !conflictCols.includes(c))
            .map((c) => `${qident(c)} = EXCLUDED.${qident(c)}`);
          sql += ` ON CONFLICT (${conflictCols.map(qident).join(", ")}) ${sets.length ? `DO UPDATE SET ${sets.join(", ")}` : "DO NOTHING"}`;
        }
        if (wantsRepresentation) sql += ` RETURNING ${selectCols}`;
        const out = await client.query(sql, values);
        return { rows: out.rows, single: single && wantsRepresentation, inserted: true };
      }

      if (req.method === "PATCH") {
        const body = req.bodyJson || {};
        const keys = Object.keys(body);
        if (!keys.length) throw httpError(400, "empty payload");
        keys.forEach(qident);
        const paramsAll = [];
        const sets = keys.map((k) => {
          const v = body[k];
          paramsAll.push(v !== null && typeof v === "object" ? JSON.stringify(v) : v);
          return `${qident(k)} = $${paramsAll.length}`;
        });
        const whereParams = [];
        const where = parseFilters(params, whereParams);
        const shifted = where.map((w) => w.replace(/\$(\d+)/g, (_, n) => `$${Number(n) + paramsAll.length}`));
        let sql = `UPDATE public.${qident(table)} SET ${sets.join(", ")}${shifted.length ? ` WHERE ${shifted.join(" AND ")}` : ""}`;
        if (wantsRepresentation) sql += ` RETURNING ${selectCols}`;
        const out = await client.query(sql, [...paramsAll, ...whereParams]);
        return { rows: out.rows, single: single && wantsRepresentation, updated: true };
      }

      if (req.method === "DELETE") {
        const whereParams = [];
        const where = parseFilters(params, whereParams);
        if (!where.length) throw httpError(400, "DELETE requires filters");
        let sql = `DELETE FROM public.${qident(table)} WHERE ${where.join(" AND ")}`;
        if (wantsRepresentation) sql += ` RETURNING ${selectCols}`;
        const out = await client.query(sql, whereParams);
        return { rows: out.rows, single: single && wantsRepresentation, deleted: true };
      }

      throw httpError(405, `method not allowed: ${req.method}`);
    });

    const r = result;
    if (r.head) {
      const headers = {};
      if (r.total != null) headers["content-range"] = `*/${r.total}`;
      return sendEmpty(res, 200, headers);
    }
    if (r.inserted) {
      if (!wantsRepresentation) return sendEmpty(res, 201);
      if (r.single) return applySingle(res, r.rows, true);
      return sendJson(res, 201, r.rows);
    }
    if (r.updated || r.deleted) {
      if (!wantsRepresentation) return sendEmpty(res, 204);
      if (r.single) return applySingle(res, r.rows, true);
      return sendJson(res, 200, r.rows);
    }
    // GET
    const headers = {};
    if (r.total != null) headers["content-range"] = `${offset}-${offset + Math.max(r.rows.length - 1, 0)}/${r.total}`;
    if (r.single) {
      if (r.rows.length !== 1) {
        return sendJson(res, 406, {
          code: "PGRST116",
          details: `The result contains ${r.rows.length} rows`,
          hint: null,
          message: "JSON object requested, multiple (or no) rows returned",
        });
      }
      const data = JSON.stringify(r.rows[0]);
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(data), ...headers });
      return res.end(data);
    }
    const data = JSON.stringify(r.rows);
    res.writeHead(200, {
      "content-type": "application/json; charset=utf-8",
      "content-length": Buffer.byteLength(data),
      ...headers,
    });
    res.end(data);
  } catch (err) {
    const status = err.status || pgStatus(err);
    if (status === 406) return sendJson(res, 406, errorBody(err));
    return sendJson(res, status, errorBody(err));
  }
}
