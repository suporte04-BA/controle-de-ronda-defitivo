import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  Loader2,
  Shield,
  ShieldOff,
  Trash2,
  UserPlus,
  Lock,
  Camera,
  X,
  ImagePlus,
  Pencil,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { SUPPORT_EMAIL } from "@/lib/config";
import {
  GESTOR_SETORES_PERMITIDOS,
  adminCreateUser,
  adminDeleteUser,
  adminUpdateUser,
  adminUpdateSetor,
  adminSetUserRole,
} from "@/lib/admin-users.functions";

export const Route = createFileRoute("/admin/usuarios")({
  component: Usuarios,
});

interface User {
  id: string;
  nome: string;
  email: string;
  setor_id: string | null;
  role: string;
  foto_url: string | null;
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function Usuarios() {
  const { user } = useAuth();
  const isSuperAdmin = user?.email?.toLowerCase() === SUPPORT_EMAIL;
  const createFn = useServerFn(adminCreateUser);
  const deleteFn = useServerFn(adminDeleteUser);
  const updateSetorFn = useServerFn(adminUpdateSetor);
  const setRoleFn = useServerFn(adminSetUserRole);
  const [users, setUsers] = useState<User[]>([]);
  const [setores, setSetores] = useState<{ id: string; nome: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [openNew, setOpenNew] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ nome: "", email: "", password: "", setor_id: "" });
  const [formFile, setFormFile] = useState<File | null>(null);
  const [formPreview, setFormPreview] = useState<string | null>(null);
  const formFileRef = useRef<HTMLInputElement | null>(null);
  const [editingPhoto, setEditingPhoto] = useState<string | null>(null);
  const [editingPreview, setEditingPreview] = useState<string | null>(null);
  const [editingFile, setEditingFile] = useState<File | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const updateFn = useServerFn(adminUpdateUser);
  const [openEdit, setOpenEdit] = useState(false);
  const [editBusy, setEditBusy] = useState(false);
  const [editUser, setEditUser] = useState<User | null>(null);
  const [editForm, setEditForm] = useState({
    nome: "",
    email: "",
    password: "",
    setor_id: "",
    isAdmin: false,
  });

  // Gestores veem e atribuem apenas CD - GUARDAS e LOJA - GUARDAS.
  const setoresPermitidos = isSuperAdmin
    ? setores
    : setores.filter((s) => (GESTOR_SETORES_PERMITIDOS as readonly string[]).includes(s.nome));

  const abrirEdicao = (u: User) => {
    setEditUser(u);
    setEditForm({
      nome: u.nome,
      email: u.email,
      password: "",
      setor_id: u.setor_id ?? "",
      isAdmin: u.role === "admin",
    });
    setOpenEdit(true);
  };

  const salvarEdicao = async () => {
    if (!editUser) return;
    if (!editForm.nome?.trim()) {
      toast.error("Informe o nome.");
      return;
    }
    if (!editForm.setor_id) {
      toast.error("Setor obrigatório.");
      return;
    }
    if (editForm.password && editForm.password.length < 6) {
      toast.error("Senha deve ter ao menos 6 caracteres.");
      return;
    }
    setEditBusy(true);
    try {
      await updateFn({
        data: {
          userId: editUser.id,
          nome: editForm.nome,
          email: editForm.email || undefined,
          password: editForm.password || undefined,
          setor_id: editForm.setor_id,
          ...(isSuperAdmin ? { isAdmin: editForm.isAdmin } : {}),
        },
      });
      toast.success("Usuário atualizado com sucesso.");
      setOpenEdit(false);
      setEditUser(null);
      carregar();
    } catch (e: any) {
      toast.error(e?.message ?? "Falha ao atualizar usuário.");
    } finally {
      setEditBusy(false);
    }
  };

  const carregar = async () => {
    setLoading(true);
    try {
      const [{ data: profs }, { data: roles }, { data: sets }] = await Promise.all([
        supabase.from("profiles").select("id,nome,email,setor_id,foto_url"),
        supabase.from("user_roles").select("user_id,role"),
        supabase.from("setores").select("id,nome").order("nome"),
      ]);
      const roleMap = new Map<string, string>();
      (roles ?? []).forEach((r: any) => {
        if (r.role === "admin" || !roleMap.has(r.user_id)) roleMap.set(r.user_id, r.role);
      });
      setUsers((profs ?? []).map((p: any) => ({ ...p, role: roleMap.get(p.id) ?? "user" })));
      setSetores(sets ?? []);
    } catch (e: any) {
      console.error("Erro ao carregar usuários:", e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    carregar();
  }, []);

  const atualizarSetor = async (id: string, setor_id: string) => {
    if (!setor_id) {
      toast.error("Setor obrigatório.");
      return;
    }
    try {
      await updateSetorFn({ data: { userId: id, setor_id } });
      toast.success("Setor atualizado");
      carregar();
    } catch (e: any) {
      toast.error(e?.message ?? "Erro ao atualizar setor");
    }
  };

  const toggleAdmin = async (u: User) => {
    if (!isSuperAdmin) {
      toast.error("Apenas a conta de suporte pode alterar administradores.");
      return;
    }
    if (u.email.toLowerCase() === SUPPORT_EMAIL && u.role === "admin") {
      toast.error("Conta de suporte é protegida.");
      return;
    }
    if (u.role === "admin") {
      const adminCount = users.filter((x) => x.role === "admin").length;
      if (adminCount <= 1) {
        toast.error("Não é possível remover o último administrador.");
        return;
      }
    }
    try {
      await setRoleFn({ data: { userId: u.id, isAdmin: u.role !== "admin" } });
      toast.success(u.role === "admin" ? "Admin removido" : "Promovido a admin");
      carregar();
    } catch (e: any) {
      toast.error(e?.message ?? "Erro ao alterar perfil");
    }
  };

  const remover = async (u: User) => {
    if (u.email.toLowerCase() === SUPPORT_EMAIL) {
      toast.error("Conta de suporte é protegida.");
      return;
    }
    if (!confirm(`Excluir ${u.nome} (${u.email})? Esta ação não pode ser desfeita.`)) return;
    try {
      await deleteFn({ data: { userId: u.id } });
      toast.success("Usuário excluído");
      carregar();
    } catch (e: any) {
      toast.error(e?.message ?? "Falha ao excluir");
    }
  };

  const resetForm = () => {
    setForm({ nome: "", email: "", password: "", setor_id: "" });
    setFormFile(null);
    setFormPreview(null);
  };

  const criar = async () => {
    if (!form.nome?.trim()) {
      toast.error("Nome obrigatório");
      return;
    }
    if (!form.password || form.password.length < 6) {
      toast.error("Senha obrigatória (mín. 6 caracteres)");
      return;
    }
    if (!form.setor_id) {
      toast.error("Setor obrigatório: selecione CD - GUARDAS ou LOJA - GUARDAS");
      return;
    }
    setBusy(true);
    try {
      const fotoDataUrl = formFile ? await fileToDataUrl(formFile) : null;
      await createFn({
        data: {
          nome: form.nome.trim(),
          email: form.email?.trim() || undefined,
          password: form.password,
          setor_id: form.setor_id,
          fotoDataUrl,
        },
      });
      toast.success("Usuário criado — login imediato disponível.");
      setOpenNew(false);
      resetForm();
      carregar();
    } catch (e: any) {
      toast.error(e?.message ?? "Falha ao criar usuário");
    } finally {
      setBusy(false);
    }
  };

  const handleFormFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (formPreview) URL.revokeObjectURL(formPreview);
    setFormFile(file);
    setFormPreview(URL.createObjectURL(file));
  };

  const openEditPhoto = (userId: string) => {
    if (editingPreview) URL.revokeObjectURL(editingPreview);
    setEditingPhoto(userId);
    setEditingFile(null);
    setEditingPreview(null);
  };

  const handleEditFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (editingPreview) URL.revokeObjectURL(editingPreview);
    setEditingFile(file);
    setEditingPreview(URL.createObjectURL(file));
  };

  const saveEditPhoto = async () => {
    if (!editingPhoto || !editingFile) return;
    setUploadingPhoto(true);
    try {
      const path = `${editingPhoto}/avatar.jpg`;
      const { error: upErr } = await supabase.storage
        .from("avatars")
        .upload(path, editingFile, { contentType: editingFile.type, upsert: true });
      if (upErr) throw upErr;
      const { error: dbErr } = await supabase
        .from("profiles")
        .update({ foto_url: path })
        .eq("id", editingPhoto);
      if (dbErr) throw dbErr;
      toast.success("Foto atualizada!");
      setEditingPhoto(null);
      carregar();
    } catch (err: any) {
      toast.error("Erro ao salvar foto", { description: err?.message });
    } finally {
      setUploadingPhoto(false);
    }
  };

  const removeEditPhoto = async (userId: string) => {
    setUploadingPhoto(true);
    try {
      const userRow = users.find((u) => u.id === userId);
      if (userRow?.foto_url) {
        const { error: storageErr } = await supabase.storage
          .from("avatars")
          .remove([userRow.foto_url]);
        if (storageErr) console.warn("Storage remove failed:", storageErr.message);
      }
      const { error: dbErr } = await supabase
        .from("profiles")
        .update({ foto_url: null })
        .eq("id", userId);
      if (dbErr) throw dbErr;
      toast.success("Foto removida!");
      setEditingPhoto(null);
      carregar();
    } catch (err: any) {
      toast.error("Erro ao remover foto", { description: err?.message });
    } finally {
      setUploadingPhoto(false);
    }
  };

  return (
    <div className="p-4 sm:p-8 space-y-6">
      <header className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Usuários</h1>
          <p className="text-sm text-muted-foreground">{users.length} usuário(s) cadastrado(s)</p>
        </div>
        <Button onClick={() => setOpenNew(true)}>
          <UserPlus className="w-4 h-4 mr-2" /> Novo usuário
        </Button>
      </header>

      <div className="card-neon overflow-hidden">
        {loading ? (
          <div className="flex justify-center py-10">
            <Loader2 className="w-6 h-6 animate-spin text-neon-cyan" />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-secondary/50 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="text-left px-4 py-3 hidden sm:table-cell">Foto</th>
                  <th className="text-left px-4 py-3">Nome</th>
                  <th className="text-left px-4 py-3 hidden md:table-cell">E-mail</th>
                  <th className="text-left px-4 py-3 hidden lg:table-cell">Setor</th>
                  <th className="text-left px-4 py-3 hidden md:table-cell">Função</th>
                  <th className="text-right px-4 py-3">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-subtle">
                {users.map((u) => {
                  const isSupport = u.email.toLowerCase() === SUPPORT_EMAIL;
                  const setorRestrito = !setoresPermitidos.some((s) => s.id === u.setor_id);
                  const podeGerenciar = isSuperAdmin || !setorRestrito;
                  return (
                    <tr key={u.id} className="hover:bg-hover-subtle transition-colors">
                      <td className="px-4 py-3 hidden sm:table-cell">
                        <div
                          className="relative group cursor-pointer"
                          onClick={() => openEditPhoto(u.id)}
                        >
                          {u.foto_url ? (
                            <AvatarThumb userId={u.id} fotoUrl={u.foto_url} />
                          ) : (
                            <div className="w-10 h-10 rounded-full bg-secondary flex items-center justify-center text-muted-foreground">
                              <Camera className="w-4 h-4" />
                            </div>
                          )}
                          <div className="absolute inset-0 rounded-full bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                            <Camera className="w-3.5 h-3.5 text-white" />
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-medium">
                        <div className="flex items-center gap-2 sm:hidden mb-1">
                          <div
                            className="relative group cursor-pointer"
                            onClick={() => openEditPhoto(u.id)}
                          >
                            {u.foto_url ? (
                              <AvatarThumb userId={u.id} fotoUrl={u.foto_url} size="sm" />
                            ) : (
                              <div className="w-8 h-8 rounded-full bg-secondary flex items-center justify-center text-muted-foreground">
                                <Camera className="w-4 h-4" />
                              </div>
                            )}
                          </div>
                        </div>
                        {u.nome}
                        {isSupport && <Lock className="w-3.5 h-3.5 text-amber-600 inline ml-1" />}
                        <div className="text-xs text-muted-foreground md:hidden">{u.email}</div>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground hidden md:table-cell">
                        {u.email}
                      </td>
                      <td className="px-4 py-3 hidden lg:table-cell">
                        {podeGerenciar ? (
                          <Select
                            value={u.setor_id ?? ""}
                            onValueChange={(v) => atualizarSetor(u.id, v)}
                          >
                            <SelectTrigger className="w-[180px]">
                              <SelectValue placeholder="Selecione o setor" />
                            </SelectTrigger>
                            <SelectContent>
                              {setoresPermitidos.map((s) => (
                                <SelectItem key={s.id} value={s.id}>
                                  {s.nome}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            {setores.find((s) => s.id === u.setor_id)?.nome ?? "—"}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 hidden md:table-cell">
                        <span
                          className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                            u.role === "admin"
                              ? "bg-neon-pink/15 text-neon-pink border border-neon-pink/20"
                              : "bg-secondary/50 text-muted-foreground border border-border-subtle"
                          }`}
                        >
                          {u.role === "admin" ? "Administrador" : "Funcionário"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right space-x-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="sm:hidden"
                          onClick={() => openEditPhoto(u.id)}
                        >
                          <Camera className="w-4 h-4" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={isSupport || !podeGerenciar}
                          onClick={() => abrirEdicao(u)}
                          title="Editar usuário"
                        >
                          <Pencil className="w-4 h-4" />
                        </Button>
                        {isSuperAdmin && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={isSupport && u.role === "admin"}
                            onClick={() => toggleAdmin(u)}
                          >
                            {u.role === "admin" ? (
                              <>
                                <ShieldOff className="w-4 h-4 mr-1" /> Remover admin
                              </>
                            ) : (
                              <>
                                <Shield className="w-4 h-4 mr-1" /> Tornar admin
                              </>
                            )}
                          </Button>
                        )}
                        {!isSupport && podeGerenciar && (
                          <Button size="sm" variant="destructive" onClick={() => remover(u)}>
                            <Trash2 className="w-4 h-4 mr-1" /> Excluir
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Dialog
        open={openNew}
        onOpenChange={(open) => {
          setOpenNew(open);
          if (!open) resetForm();
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cadastrar novo usuário</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div>
              <label htmlFor="new-nome" className="text-xs text-muted-foreground">
                Nome *
              </label>
              <Input
                id="new-nome"
                value={form.nome}
                onChange={(e) => setForm({ ...form, nome: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="new-email" className="text-xs text-muted-foreground">
                E-mail
              </label>
              <Input
                id="new-email"
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="new-password" className="text-xs text-muted-foreground">
                Senha (mín. 6) *
              </label>
              <Input
                id="new-password"
                type="password"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
              />
            </div>
            <div>
              <label className="text-xs text-muted-foreground">Setor *</label>
              <Select
                value={form.setor_id}
                onValueChange={(v) => setForm({ ...form, setor_id: v })}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Selecione o setor" />
                </SelectTrigger>
                <SelectContent>
                  {setoresPermitidos.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.nome}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="text-xs text-muted-foreground">Foto (opcional)</label>
              <div className="flex items-center gap-3 mt-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => formFileRef.current?.click()}
                >
                  <ImagePlus className="w-4 h-4 mr-2" /> Selecionar
                </Button>
                {formPreview && (
                  <img
                    src={formPreview}
                    alt="Preview"
                    className="w-10 h-10 rounded-full object-cover"
                  />
                )}
              </div>
              <input
                ref={formFileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handleFormFile}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              Conta ativada imediatamente, sem necessidade de e-mail de confirmação. Novos usuários
              recebem perfil de <strong>Funcionário</strong> e o setor selecionado (
              {GESTOR_SETORES_PERMITIDOS.join(" ou ")}).
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpenNew(false)} disabled={busy}>
              Cancelar
            </Button>
            <Button onClick={criar} disabled={busy}>
              {busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />} Criar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {openEdit && editUser && (
        <Dialog
          open={openEdit}
          onOpenChange={(open) => {
            setOpenEdit(open);
            if (!open) setEditUser(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Editar usuário</DialogTitle>
            </DialogHeader>
            <div className="space-y-3 py-2">
              <div>
                <label className="text-xs text-muted-foreground">Nome *</label>
                <Input
                  value={editForm.nome}
                  onChange={(e) => setEditForm({ ...editForm, nome: e.target.value })}
                />
              </div>
              <div>
                <label className="text-xs text-muted-foreground">E-mail</label>
                <Input
                  type="email"
                  value={editForm.email}
                  onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                />
              </div>
              <div>
                <label className="text-xs text-muted-foreground">Nova senha (opcional, mín. 6)</label>
                <Input
                  type="password"
                  value={editForm.password}
                  onChange={(e) => setEditForm({ ...editForm, password: e.target.value })}
                />
              </div>
              <div>
                <label className="text-xs text-muted-foreground">Setor *</label>
                <Select
                  value={editForm.setor_id}
                  onValueChange={(v) => setEditForm({ ...editForm, setor_id: v })}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Selecione o setor" />
                  </SelectTrigger>
                  <SelectContent>
                    {setoresPermitidos.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.nome}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {isSuperAdmin && (
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={editForm.isAdmin}
                    onChange={(e) => setEditForm({ ...editForm, isAdmin: e.target.checked })}
                  />
                  Perfil Administrador (gestor)
                </label>
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setOpenEdit(false)} disabled={editBusy}>
                Cancelar
              </Button>
              <Button onClick={salvarEdicao} disabled={editBusy}>
                {editBusy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />} Salvar
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      <Dialog
        open={!!editingPhoto}
        onOpenChange={() => {
          if (editingPreview) URL.revokeObjectURL(editingPreview);
          setEditingPhoto(null);
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Editar foto do usuário</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col items-center gap-4 py-2">
            {editingPreview ? (
              <img
                src={editingPreview}
                alt="Preview"
                className="w-24 h-24 rounded-full object-cover border-2 border-primary/30"
              />
            ) : editingPhoto ? (
              <AvatarThumb
                userId={editingPhoto}
                fotoUrl={users.find((u) => u.id === editingPhoto)?.foto_url ?? null}
                size="lg"
              />
            ) : null}
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const input = document.createElement("input");
                  input.type = "file";
                  input.accept = "image/*";
                  input.onchange = () => {
                    const f = input.files?.[0];
                    if (!f) return;
                    if (editingPreview) URL.revokeObjectURL(editingPreview);
                    setEditingFile(f);
                    setEditingPreview(URL.createObjectURL(f));
                  };
                  input.click();
                }}
              >
                Selecionar
              </Button>
              {editingPhoto && users.find((u) => u.id === editingPhoto)?.foto_url && (
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={uploadingPhoto}
                  onClick={() => removeEditPhoto(editingPhoto)}
                >
                  Remover
                </Button>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditingPhoto(null)} disabled={uploadingPhoto}>
              Cancelar
            </Button>
            <Button onClick={saveEditPhoto} disabled={!editingFile || uploadingPhoto}>
              {uploadingPhoto && <Loader2 className="w-4 h-4 mr-2 animate-spin" />} Salvar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function AvatarThumb({
  userId,
  fotoUrl,
  size = "md",
}: {
  userId: string;
  fotoUrl: string | null;
  size?: "sm" | "md" | "lg";
}) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!fotoUrl) return;
    let cancelled = false;
    (async () => {
      const path = fotoUrl.includes("/fotos_ponto/")
        ? fotoUrl.substring(fotoUrl.indexOf("/fotos_ponto/") + "/fotos_ponto/".length)
        : fotoUrl;
      const { data } = await supabase.storage
        .from("avatars")
        .createSignedUrl(path, 3600);
      if (!cancelled) setUrl(data?.signedUrl ?? null);
    })();
    return () => {
      cancelled = true;
    };
  }, [fotoUrl, userId]);
  const dim = size === "sm" ? "w-8 h-8" : size === "lg" ? "w-24 h-24" : "w-10 h-10";
  return url ? (
    <img src={url} alt="Foto" className={`${dim} rounded-full object-cover`} />
  ) : (
    <div className={`${dim} rounded-full bg-secondary flex items-center justify-center`}>
      <Camera className="w-4 h-4 text-muted-foreground" />
    </div>
  );
}
