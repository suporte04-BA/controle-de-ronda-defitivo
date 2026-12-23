import crypto from "node:crypto";
import bcrypt from "bcryptjs";

import { pool } from "./db.mjs";
import { sign, verify } from "./jwt.mjs";

const ACCESS_TTL = 3600;
const REFRESH_TTL = 60 * 60 * 24 * 30;
const AUTO_CONFIRM = process.env.AUTH_AUTO_CONFIRM !== "false";

function json(res, status, body, headers = {}) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(data),
    ...headers,
  });
  res.end(data);
}

function gotrueError(res, status, msg, errorCode = "unexpected_failure") {
  json(res, status, { code: status, error_code: errorCode, msg });
}

export function userToJson(row) {
  if (!row) return null;
  return {
    id: row.id,
    aud: row.aud || "authenticated",
    role: row.role || "authenticated",
    email: row.email,
    email_confirmed_at: row.email_confirmed_at,
    phone: row.phone || "",
    confirmed_at: row.confirmed_at || row.email_confirmed_at,
    last_sign_in_at: row.last_sign_in_at,
    app_metadata: row.raw_app_meta_data || { provider: "email", providers: ["email"] },
    user_metadata: row.raw_user_meta_data || {},
    identities: [],
    created_at: row.created_at,
    updated_at: row.updated_at,
    is_anonymous: false,
  };
}

async function getUserById(id) {
  const { rows } = await pool.query(
    "SELECT id,aud,role,email,encrypted_password,email_confirmed_at,phone,confirmed_at,last_sign_in_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at FROM auth.users WHERE id = $1",
    [id],
  );
  return rows[0] ?? null;
}

async function getUserByEmail(email) {
  const { rows } = await pool.query(
    "SELECT id,aud,role,email,encrypted_password,email_confirmed_at,phone,confirmed_at,last_sign_in_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at FROM auth.users WHERE lower(email) = lower($1) LIMIT 1",
    [email],
  );
  return rows[0] ?? null;
}

function issueSession(user) {
  const sessionId = crypto.randomUUID();
  const access_token = sign(
    { sub: user.id, email: user.email, role: "authenticated", aud: "authenticated", session_id: sessionId },
    ACCESS_TTL,
  );
  const refresh_token = sign({ sub: user.id, type: "refresh", session_id: sessionId }, REFRESH_TTL);
  return {
    access_token,
    token_type: "bearer",
    expires_in: ACCESS_TTL,
    expires_at: Math.floor(Date.now() / 1000) + ACCESS_TTL,
    refresh_token,
    user: userToJson(user),
  };
}

async function createUser({ email, password, email_confirm = AUTO_CONFIRM, user_metadata = {}, app_metadata = {} }) {
  if (!email || !password) throw Object.assign(new Error("email and password are required"), { status: 422 });
  const existing = await getUserByEmail(email);
  if (existing) {
    throw Object.assign(new Error("User already registered"), { status: 422, code: "user_already_exists" });
  }
  const hash = await bcrypt.hash(password, 10);
  const now = new Date().toISOString();
  const { rows } = await pool.query(
    `INSERT INTO auth.users
       (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at,
        raw_app_meta_data, raw_user_meta_data, confirmation_token, recovery_token, email_change, email_change_token_new)
     VALUES ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', $1, $2,
             CASE WHEN $3 THEN now() ELSE NULL END, $4, $4, $5::jsonb, $6::jsonb, '', '', '', '')
     RETURNING *`,
    [email.toLowerCase(), hash, !!email_confirm, now, JSON.stringify(app_metadata), JSON.stringify(user_metadata)],
  );
  return rows[0];
}

async function handleToken(req, res, url, body) {
  const grant = url.searchParams.get("grant_type");
  if (grant === "password") {
    const email = String(body?.email ?? "").trim().toLowerCase();
    const password = String(body?.password ?? "");
    const user = await getUserByEmail(email);
    if (!user || !user.encrypted_password || !(await bcrypt.compare(password, user.encrypted_password))) {
      return gotrueError(res, 400, "Invalid login credentials", "invalid_credentials");
    }
    await pool.query("UPDATE auth.users SET last_sign_in_at = now() WHERE id = $1", [user.id]);
    return json(res, 200, issueSession({ ...user, last_sign_in_at: new Date().toISOString() }));
  }
  if (grant === "refresh_token") {
    const payload = verify(body?.refresh_token);
    if (!payload || payload.type !== "refresh") {
      return gotrueError(res, 400, "Invalid Refresh Token: Refresh Token Not Found", "refresh_token_not_found");
    }
    const user = await getUserById(payload.sub);
    if (!user) return gotrueError(res, 400, "Invalid Refresh Token: User Not Found", "refresh_token_not_found");
    return json(res, 200, issueSession(user));
  }
  return gotrueError(res, 400, `Unsupported grant_type: ${grant}`, "unsupported_grant_type");
}

export async function handleAuth(req, res, url, body) {
  const path = url.pathname.replace(/^\/auth\/v1/, "") || "/";
  const method = req.method;

  if (path === "/token" && method === "POST") return handleToken(req, res, url, body);

  if (path === "/signup" && method === "POST") {
    const user = await createUser({
      email: body?.email,
      password: body?.password,
      user_metadata: body?.data ?? {},
      email_confirm: AUTO_CONFIRM,
    });
    return json(res, 200, { user: userToJson(user), session: null });
  }

  if (path === "/user" && method === "GET") {
    const payload = verify(bearer(req));
    if (!payload || !payload.sub) return gotrueError(res, 401, "invalid claim: missing sub claim", "bad_jwt");
    const user = await getUserById(payload.sub);
    if (!user) return gotrueError(res, 403, "User from sub claim in JWT does not exist", "user_not_found");
    return json(res, 200, userToJson(user));
  }

  if (path === "/logout" && method === "POST") {
    res.writeHead(204);
    return res.end();
  }

  // ---- Admin API (usada por client.server.ts com a service key) ----
  if (path === "/admin/users" && method === "POST") {
    try {
      const user = await createUser({
        email: body?.email,
        password: body?.password,
        email_confirm: body?.email_confirm ?? AUTO_CONFIRM,
        user_metadata: body?.user_metadata ?? {},
        app_metadata: body?.app_metadata ?? {},
      });
      return json(res, 200, userToJson(user));
    } catch (e) {
      if (e.code === "user_already_exists") {
        return gotrueError(res, 422, "A user with this email address has already been registered", "user_already_exists");
      }
      throw e;
    }
  }

  const adminMatch = path.match(/^\/admin\/users\/([0-9a-f-]{36})$/i);
  if (adminMatch) {
    const id = adminMatch[1];
    const user = await getUserById(id);
    if (!user) return gotrueError(res, 404, "User not found", "user_not_found");
    if (method === "GET") return json(res, 200, userToJson(user));
    if (method === "PUT") {
      const sets = [];
      const params = [];
      if (body?.email) {
        params.push(String(body.email).toLowerCase());
        sets.push(`email = $${params.length}`);
      }
      if (body?.password) {
        params.push(await bcrypt.hash(String(body.password), 10));
        sets.push(`encrypted_password = $${params.length}`);
      }
      if (body?.user_metadata) {
        params.push(JSON.stringify(body.user_metadata));
        sets.push(`raw_user_meta_data = $${params.length}::jsonb`);
      }
      if (body?.email_confirm) sets.push("email_confirmed_at = now()");
      sets.push("updated_at = now()");
      params.push(id);
      const { rows } = await pool.query(
        `UPDATE auth.users SET ${sets.join(", ")} WHERE id = $${params.length} RETURNING *`,
        params,
      );
      return json(res, 200, userToJson(rows[0]));
    }
    if (method === "DELETE") {
      await pool.query("DELETE FROM auth.users WHERE id = $1", [id]);
      return json(res, 200, { message: "User deleted" });
    }
  }

  if (path === "/admin/users" && method === "GET") {
    const { rows } = await pool.query("SELECT * FROM auth.users ORDER BY created_at DESC LIMIT 200");
    return json(res, 200, { users: rows.map(userToJson), aud: "authenticated" });
  }

  gotrueError(res, 404, `Not found: ${method} ${path}`, "not_found");
}

export function bearer(req) {
  const h = req.headers["authorization"] || "";
  return h.startsWith("Bearer ") ? h.slice(7) : "";
}
