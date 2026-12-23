import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { SUPPORT_EMAIL } from "@/lib/config";

/** Setores que gestores podem visualizar e atribuir. Gestor NÃO cria nem designa GESTOR / DEPARTAMENTO TI. */
export const GESTOR_SETORES_PERMITIDOS = ["CD - GUARDAS", "LOJA - GUARDAS"] as const;

function slugify(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ".")
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 40);
}

// E-mail é opcional: se não for informado, gera um e-mail corporativo a partir do nome
// para que o usuário ainda possa acessar o portal (login é por e-mail).
function resolverEmail(nome: string, email?: string): string {
  const e = (email ?? "").trim().toLowerCase();
  if (e) return e;
  return `${slugify(nome) || "usuario"}-${Math.random().toString(36).slice(2, 6)}@baeletrica.com.br`;
}

function isSuperAdminEmail(email: unknown): boolean {
  return String(email ?? "").trim().toLowerCase() === SUPPORT_EMAIL;
}

export const resolveLoginEmail = createServerFn({ method: "POST" })
  .validator((d: { nomeOuEmail: string }) => d)
  .handler(async ({ data }) => {
    const input = data.nomeOuEmail.trim();
    if (input.includes("@")) return { email: input.toLowerCase() };

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const normalize = (s: string) =>
      s
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .trim();

    const inputNorm = normalize(input);

    const { data: profs } = await supabaseAdmin.from("profiles").select("email, nome");

    const match = (profs ?? []).find((p: any) => normalize(p.nome) === inputNorm);
    if (!match?.email) throw new Error("Usuário não encontrado. Use o e-mail para entrar.");
    return { email: match.email.toLowerCase() };
  });

/** Verifica se o chamador é admin e devolve se é o super-administrador (suporte04). */
async function assertAdmin(ctx: { supabase: any; userId: string; claims?: Record<string, unknown> }) {
  const { data } = await ctx.supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", ctx.userId)
    .eq("role", "admin")
    .maybeSingle();
  if (!data) throw new Error("Acesso negado: apenas administradores.");
  const isSuperAdmin = isSuperAdminEmail(ctx.claims?.email);
  return { isSuperAdmin };
}

/** Setor é obrigatório; gestores só podem usar CD - GUARDAS ou LOJA - GUARDAS. */
async function validarSetorAtribuivel(
  supabaseAdmin: any,
  setorId: string | null | undefined,
  isSuperAdmin: boolean,
): Promise<string> {
  if (!setorId || setorId === "none") {
    throw new Error("Setor obrigatório: selecione CD - GUARDAS ou LOJA - GUARDAS.");
  }
  const { data: setor, error } = await supabaseAdmin
    .from("setores")
    .select("id,nome")
    .eq("id", setorId)
    .maybeSingle();
  if (error || !setor) throw new Error("Setor inválido.");
  if (!isSuperAdmin && !(GESTOR_SETORES_PERMITIDOS as readonly string[]).includes(setor.nome)) {
    throw new Error(
      "Gestores só podem atribuir os setores CD - GUARDAS ou LOJA - GUARDAS. " +
        "Setores de GESTOR e DEPARTAMENTO TI são restritos à administração.",
    );
  }
  return setor.nome;
}

/** Verifica se o alvo pertence a um setor restrito (GESTOR / DEPARTAMENTO TI). */
async function isSetorRestrito(supabaseAdmin: any, userId: string): Promise<boolean> {
  const { data: prof } = await supabaseAdmin
    .from("profiles")
    .select("setor_id")
    .eq("id", userId)
    .maybeSingle();
  if (!prof?.setor_id) return false;
  const { data: setor } = await supabaseAdmin
    .from("setores")
    .select("nome")
    .eq("id", prof.setor_id)
    .maybeSingle();
  const nome = String(setor?.nome ?? "").toUpperCase();
  return nome.includes("GESTOR") || nome.includes("TI") || nome.includes("DEPARTAMENTO");
}

async function uploadFotoPerfil(supabaseAdmin: any, uid: string, fotoDataUrl?: string | null) {
  if (!fotoDataUrl || !fotoDataUrl.startsWith("data:image/")) return;
  const match = fotoDataUrl.match(/^data:image\/([a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) return;
  const bytes = Uint8Array.from(atob(match[2]), (c) => c.charCodeAt(0));
  const ext = match[1] === "jpeg" ? "jpg" : match[1];
  const path = `${uid}/avatar.${ext}`;
  const { error } = await supabaseAdmin.storage
    .from("avatars")
    .upload(path, bytes, { contentType: `image/${match[1]}`, upsert: true });
  if (!error) {
    await supabaseAdmin.from("profiles").update({ foto_url: path }).eq("id", uid);
  }
}

export const adminCreateUser = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (d: {
      nome: string;
      email?: string;
      password: string;
      setor_id: string;
      fotoDataUrl?: string | null;
    }) => d,
  )
  .handler(async ({ data, context }) => {
    const { isSuperAdmin } = await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    if (!data.nome?.trim() || !data.password || data.password.length < 6) {
      throw new Error("Nome, setor e senha (mínimo 6 caracteres) obrigatórios.");
    }
    await validarSetorAtribuivel(supabaseAdmin, data.setor_id, isSuperAdmin);

    const email = resolverEmail(data.nome, data.email);

    // Conta ativada imediatamente, sem e-mail de confirmação.
    const { data: created, error } = await supabaseAdmin.auth.admin.createUser({
      email,
      password: data.password,
      email_confirm: true,
      user_metadata: { nome: data.nome },
    });
    if (error || !created.user) throw new Error(error?.message || "Falha ao criar usuário.");

    const uid = created.user.id;
    const { error: profErr } = await supabaseAdmin.from("profiles").upsert({
      id: uid,
      nome: data.nome,
      email,
      setor_id: data.setor_id,
    });
    if (profErr) throw new Error(profErr.message);

    // Novos usuários recebem SEMPRE perfil de Funcionário ("user").
    await supabaseAdmin
      .from("user_roles")
      .delete()
      .eq("user_id", uid)
      .eq("role", "admin");
    const { error: roleErr } = await supabaseAdmin
      .from("user_roles")
      .upsert({ user_id: uid, role: "user" }, { onConflict: "user_id,role" });
    if (roleErr) throw new Error(roleErr.message);

    await uploadFotoPerfil(supabaseAdmin, uid, data.fotoDataUrl);
    return { id: uid };
  });

export const adminUpdateSetor = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { userId: string; setor_id: string }) => d)
  .handler(async ({ data, context }) => {
    const { isSuperAdmin } = await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: prof } = await supabaseAdmin
      .from("profiles")
      .select("email")
      .eq("id", data.userId)
      .maybeSingle();
    if (isSuperAdminEmail(prof?.email)) {
      throw new Error("A conta de suporte é protegida e não pode ser editada.");
    }
    if (!isSuperAdmin && (await isSetorRestrito(supabaseAdmin, data.userId))) {
      throw new Error("Apenas o super-administrador pode editar usuários de setores restritos.");
    }
    await validarSetorAtribuivel(supabaseAdmin, data.setor_id, isSuperAdmin);

    const { error } = await supabaseAdmin
      .from("profiles")
      .update({ setor_id: data.setor_id })
      .eq("id", data.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const adminSetUserRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { userId: string; isAdmin: boolean }) => d)
  .handler(async ({ data, context }) => {
    const { isSuperAdmin } = await assertAdmin(context);
    if (!isSuperAdmin) {
      throw new Error("Apenas a conta de suporte pode promover ou remover administradores.");
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: prof } = await supabaseAdmin
      .from("profiles")
      .select("email")
      .eq("id", data.userId)
      .maybeSingle();
    if (isSuperAdminEmail(prof?.email)) {
      throw new Error("A conta de suporte é protegida.");
    }
    if (data.isAdmin) {
      await supabaseAdmin.from("user_roles").upsert({ user_id: data.userId, role: "admin" });
    } else {
      const { data: admins } = await supabaseAdmin
        .from("user_roles")
        .select("user_id")
        .eq("role", "admin");
      if ((admins ?? []).length <= 1) throw new Error("Não é possível remover o último administrador.");
      await supabaseAdmin
        .from("user_roles")
        .delete()
        .eq("user_id", data.userId)
        .eq("role", "admin");
    }
    return { ok: true };
  });

export const adminUpdateUser = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (d: {
      userId: string;
      nome?: string;
      email?: string;
      password?: string;
      setor_id?: string;
      isAdmin?: boolean;
    }) => d,
  )
  .handler(async ({ data, context }) => {
    const { isSuperAdmin } = await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: prof } = await supabaseAdmin
      .from("profiles")
      .select("email")
      .eq("id", data.userId)
      .maybeSingle();
    if (isSuperAdminEmail(prof?.email)) {
      throw new Error("A conta de suporte é protegida e não pode ser editada.");
    }
    if (!isSuperAdmin && (await isSetorRestrito(supabaseAdmin, data.userId))) {
      throw new Error("Apenas o super-administrador pode editar usuários de setores restritos.");
    }
    if (typeof data.isAdmin === "boolean" && !isSuperAdmin) {
      throw new Error("Apenas o super-administrador pode alterar o perfil de administrador.");
    }
    if (data.setor_id !== undefined) {
      await validarSetorAtribuivel(supabaseAdmin, data.setor_id, isSuperAdmin);
    }

    // Atualiza autenticação (e-mail / senha)
    const authUpdate: any = {};
    if (data.email?.trim()) authUpdate.email = data.email.trim().toLowerCase();
    if (data.password && data.password.length >= 6) authUpdate.password = data.password;
    if (Object.keys(authUpdate).length > 0) {
      const { error } = await supabaseAdmin.auth.admin.updateUserById(data.userId, authUpdate);
      if (error) throw new Error(error.message);
    }

    // Atualiza perfil
    const profileUpdate: any = {};
    if (data.nome?.trim()) profileUpdate.nome = data.nome.trim();
    if (data.email?.trim()) profileUpdate.email = data.email.trim().toLowerCase();
    if (data.setor_id !== undefined) profileUpdate.setor_id = data.setor_id;
    if (Object.keys(profileUpdate).length > 0) {
      const { error } = await supabaseAdmin.from("profiles").update(profileUpdate).eq("id", data.userId);
      if (error) throw new Error(error.message);
    }

    // Papel admin (somente super-administrador)
    if (typeof data.isAdmin === "boolean") {
      if (data.isAdmin) {
        await supabaseAdmin.from("user_roles").upsert({ user_id: data.userId, role: "admin" });
      } else {
        await supabaseAdmin
          .from("user_roles")
          .delete()
          .eq("user_id", data.userId)
          .eq("role", "admin");
      }
    }

    return { ok: true };
  });

export const adminDeleteUser = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { userId: string }) => d)
  .handler(async ({ data, context }) => {
    const { isSuperAdmin } = await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: prof } = await supabaseAdmin
      .from("profiles")
      .select("email")
      .eq("id", data.userId)
      .maybeSingle();
    if (isSuperAdminEmail(prof?.email)) {
      throw new Error("Esta conta é protegida e não pode ser removida.");
    }
    if (!isSuperAdmin) {
      if (await isSetorRestrito(supabaseAdmin, data.userId)) {
        throw new Error("Apenas o super-administrador pode remover usuários de setores restritos.");
      }
      const { data: role } = await supabaseAdmin
        .from("user_roles")
        .select("role")
        .eq("user_id", data.userId)
        .eq("role", "admin")
        .maybeSingle();
      if (role) throw new Error("Apenas o super-administrador pode remover administradores.");
    }

    const { error } = await supabaseAdmin.auth.admin.deleteUser(data.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });
