# BA Elétrica — Controle de Ronda (versão definitiva)

Repositório definitivo do sistema **Controle de Ronda** em produção:
**https://controle-ronda.suporte04.workers.dev**

> Baseado na última versão do repositório `suporte04-BA/controle-ronda`
> (`HEAD 4b1557c`, 2026‑10‑07) e auditado contra o deploy **ativo** do Cloudflare
> Workers (`54e0bd3b`, rollback de 2026‑10‑07 17:52 UTC), o Supabase
> `rdmbayprbfqbjhfqcasp` e os assets servidos hoje pelo site.
>
> Ver [ARQUITETURA_E_DEPLOY.md](./ARQUITETURA_E_DEPLOY.md) para o relatório técnico
> completo da auditoria, causa raiz do rollback de 07/10 e checklist de deploy.

---

## Stack ativa (produção)

| Camada | Tecnologia | Onde roda |
|---|---|---|
| App / UI | React 19 + Vite 7 + Tailwind 4 + TanStack Router / React Start | Cloudflare Workers (SSR + assets estáticos) |
| Banco / Auth / Storage | Supabase (`rdmbayprbfqbjhfqcasp.supabase.co`) | Postgres + Auth + Storage `fotos_ponto` |
| Relatórios | Edge Functions Deno (`send-daily-report`, `send-monthly-report`, `health`) + pg_cron | Supabase Edge Functions |
| Deploy | Wrangler 4 via `@cloudflare/vite-plugin` | `controle-ronda.suporte04.workers.dev` |

**Domínio/fuso:** validação por foto e fuso horário de Manaus (America/Manaus).

### Funcionalidades ativas
- Login e perfis (`profiles`, `user_roles`: `admin` | `user`), sincronização de acesso via server function.
- **Bater Ponto**: `check_in`, `meio1`…`meio8`, `check_out_1`, `check_out_2`, com captura de foto e assinatura/overlay.
- **Histórico** e **Perfil** do colaborador; **Admin**: dashboard, registros, observações, setores, usuários, relatório de ronda e detalhe de ronda.
- Relatórios diário/mensal em PDF com fotos, envio por e-mail (Resend) e agendamento via `pg_cron`.

---

## Estrutura

```
src/                     # App ativo (TanStack Start + React)
  routes/                # Rotas /app/*, /admin/*, /login
  components/            # UI (shadcn/ui), CameraCapture, sidebars
  integrations/supabase/ # client, client.server (admin), auth-middleware, types
  lib/                   # auth, storage (signed URLs), timezone, relatórios, acessos
supabase/
  migrations/            # Schema, RLS, pg_cron, Security Advisor fixes
  functions/             # health, send-daily-report, send-monthly-report
public/logo.png          # Logo servida em /logo.png
wrangler.toml            # Config de entrada do Vite/Cloudflare plugin
.github/workflows/       # deploy.yml (Workers) + supabase-reports.yml (keep-alive)
docs/MANUAL_TECNICO.md   # Manual técnico completo
backend/ frontend/ docker-compose.yml nginx.conf google-apps-script/
                         # Componentes auxiliares/legado (não fazem parte do deploy do Worker)
```

---

## Variáveis de ambiente e secrets

**Públicas (podem estar no repositório / `wrangler.toml` `[vars]`):**
- `SUPABASE_PROJECT_ID=rdmbayprbfqbjhfqcasp`
- `SUPABASE_URL=https://rdmbayprbfqbjhfqcasp.supabase.co`
- `SUPABASE_PUBLISHABLE_KEY` (chave publishable/anon do projeto ativo)
- `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` (build do cliente)

**Secrets (NUNCA versionar — configurar no Cloudflare ou GitHub Secrets):**
- `SUPABASE_SERVICE_ROLE_KEY` — admin server-side (bypassa RLS)
- `EVOLUTION_API_KEY` — integração WhatsApp/Evolution API
- `CLOUDFLARE_API_TOKEN` — usado pelo GitHub Actions (`secrets.CLOUDFLARE_API_TOKEN`)

No Supabase Edge Functions: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY` e demais secrets via `supabase secrets set`.

---

## Desenvolvimento e deploy

```bash
npm ci
npm run dev                # local (Vite, porta 8080)
npm run build              # gera dist/client + dist/server/wrangler.json
npm run deploy:dry-run     # valida o bundle sem publicar
npm run deploy             # vite build && wrangler deploy --config dist/server/wrangler.json
```

> **Nunca rode `wrangler deploy` sem `--config dist/server/wrangler.json`.**
> O `wrangler.toml` da raiz usa `main = "@tanstack/react-start/server-entry"` e
> existe apenas como entrada do plugin Vite; o deploy sem o config gerado publica
> `dist/server` como assets estáticos e derruba o site (foi exatamente o que
> motivou o rollback de 07/10/2026).

### CI/CD
- O deploy automático para Cloudflare Workers foi **removido** (23/12/2026) a pedido — a empresa está saindo do Cloudflare. O deploy, quando necessário, é manual: `npm run deploy`.
- Cron diário 06:00 UTC → `.github/workflows/supabase-reports.yml` (keep-alive do projeto Supabase free, mantido enquanto o Supabase estiver ativo).

### Rollback
No painel Cloudflare ou via API, ativar a versão `54e0bd3b-bc7e-4acc-99a7-580e05a348af`
(última versão comprovadamente ativa) até que um novo deploy validado seja promovido.

---

## Auditoria de segurança
- Nenhuma chave secreta (`SUPABASE_SERVICE_ROLE_KEY`, `EVOLUTION_API_KEY`,
  `CLOUDFLARE_API_TOKEN`, tokens GitHub/Cloudflare) é versionada neste repositório.
- Chaves legadas `anon`/`service_role` serão descontinuadas pelo Supabase no
  início de 2027; migrar para `sb_publishable_*` / `sb_secret_*` conforme
  [ARQUITETURA_E_DEPLOY.md](./ARQUITETURA_E_DEPLOY.md).
