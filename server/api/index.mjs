import { handleAuth } from "./auth.mjs";
import { handleRest } from "./rest.mjs";
import { handleStorage } from "./storage.mjs";

export function isApiPath(pathname) {
  return (
    pathname.startsWith("/auth/v1/") ||
    pathname.startsWith("/rest/v1/") ||
    pathname.startsWith("/storage/v1/")
  );
}

export async function handleApi(req, res, url, rawBody) {
  if (url.pathname.startsWith("/auth/v1/")) return handleAuth(req, res, url, req.bodyJson);
  if (url.pathname.startsWith("/rest/v1/")) return handleRest(req, res, url);
  if (url.pathname.startsWith("/storage/v1/")) return handleStorage(req, res, url, rawBody);
}
