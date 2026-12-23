// Cliente da API local (compatível com a interface do supabase-js).
// Nenhum serviço do Supabase é usado: as requisições vão para o próprio servidor
// local em /auth/v1, /rest/v1 e /storage/v1 (server/api/*).
import { createClient } from "@supabase/supabase-js";
import type { Database } from "./types";

const LOCAL_FALLBACK_PORT = (typeof process !== "undefined" && process.env?.PORT) || "2768";

function localBaseUrl(): string {
  if (typeof window !== "undefined") return window.location.origin;
  return `http://127.0.0.1:${LOCAL_FALLBACK_PORT}`;
}

function createSupabaseClient() {
  // VITE_SUPABASE_URL permite apontar para outro host local; sem ela usa a origem atual.
  const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || localBaseUrl();
  const SUPABASE_PUBLISHABLE_KEY =
    import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || "local-anon-key";

  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
    const missing = [
      ...(!SUPABASE_URL ? ["SUPABASE_URL"] : []),
      ...(!SUPABASE_PUBLISHABLE_KEY ? ["SUPABASE_PUBLISHABLE_KEY"] : []),
    ];
    const message = `Missing local API environment variable(s): ${missing.join(", ")}`;
    console.error(`[api] ${message}`);
    throw new Error(message);
  }

  return createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      storage: typeof window !== "undefined" ? localStorage : undefined,
      persistSession: true,
      autoRefreshToken: true,
    },
  });
}

let _supabase: ReturnType<typeof createSupabaseClient> | undefined;

// Mantém o nome `supabase` para compatibilidade com as rotas existentes.
export const supabase = new Proxy({} as ReturnType<typeof createSupabaseClient>, {
  get(_, prop, receiver) {
    if (!_supabase) _supabase = createSupabaseClient();
    return Reflect.get(_supabase, prop, receiver);
  },
});
