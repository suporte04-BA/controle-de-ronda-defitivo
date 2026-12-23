import crypto from "node:crypto";

const SECRET = process.env.JWT_SECRET || "dev-local-secret-change-me";
const now = () => Math.floor(Date.now() / 1000);

export function sign(payload, expiresInSec = 3600) {
  const header = { alg: "HS256", typ: "JWT" };
  const body = { iat: now(), exp: now() + expiresInSec, ...payload };
  const data = `${Buffer.from(JSON.stringify(header)).toString("base64url")}.${Buffer.from(
    JSON.stringify(body),
  ).toString("base64url")}`;
  const sig = crypto.createHmac("sha256", SECRET).update(data).digest("base64url");
  return `${data}.${sig}`;
}

export function verify(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const data = `${parts[0]}.${parts[1]}`;
  const expected = crypto.createHmac("sha256", SECRET).update(data).digest("base64url");
  try {
    if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(parts[2]))) return null;
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (payload.exp && payload.exp < now()) return null;
    return payload;
  } catch {
    return null;
  }
}

export function signedToken(value, expiresAtMs) {
  const exp = Math.floor(expiresAtMs / 1000);
  const data = `${value}.${exp}`;
  return `${Buffer.from(data).toString("base64url")}.${crypto
    .createHmac("sha256", SECRET)
    .update(data)
    .digest("base64url")}`;
}

export function verifySignedToken(token) {
  try {
    const [payloadB64, sig] = token.split(".");
    const payload = Buffer.from(payloadB64, "base64url").toString("utf8");
    const expected = crypto.createHmac("sha256", SECRET).update(payload).digest("base64url");
    if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) return null;
    const idx = payload.lastIndexOf(".");
    const value = payload.slice(0, idx);
    const exp = Number(payload.slice(idx + 1));
    if (!exp || exp * 1000 < Date.now()) return null;
    return { value, exp };
  } catch {
    return null;
  }
}
