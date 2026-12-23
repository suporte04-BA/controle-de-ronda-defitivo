# BA Elétrica — Controle de Ronda (projeto definitivo)

Sistema de controle de rondas de segurança da BA Elétrica, com validação por
foto, fuso horário de Manaus (America/Manaus, UTC‑4), relatórios diários e
mensais em PDF por e-mail, painel administrativo e PWA responsiva.

- **Produção atual (Cloudflare, até a migração):** https://controle-ronda.suporte04.workers.dev
- **Dev local:** `npm run dev` → http://localhost:8080 (ou `-- --port 2768`)
- **Deploy alternativo em servidor próprio:** pasta [`docker/`](./docker/README.md) — um único Dockerfile autocontido.

> Repositório baseado na última versão do antigo `suporte04-BA/controle-ronda`
> (`HEAD 4b1557c`, 2026‑10‑07), auditado contra o deploy ativo no Cloudflare
> (`54e0bd3b`) e contra o banco Supabase `rdmbayprbfqbjhfqcasp`.
> Relatório completo da auditoria: [`ARQUITETURA_E_DEPLOY.md`](./ARQUITETURA_E_DEPLOY.md).

---

## 1. Visão geral

O sistema registra rondas de vigilância em dois locais (CD e LOJA). Cada ronda é
um ciclo composto por **início (`check_in`)** + **8 passos intermediários
(`meio1`…`meio8`)** + **fim (`check_out_2`)**, cada passo com uma foto obrigatória
armazenada no Supabase Storage (bucket privado `fotos_ponto`).

- **Vigilantes** (`user`) batem ponto pelo celular em `/app`.
- **Gestores** (`admin`) acompanham tudo pelo painel `/admin`.
- **Relatórios** diário e mensal são montados em PDF e enviados por e-mail via
  Resend todos os dias por `pg_cron`.

### Regras de negócio principais

| Regra | Detalhe |
|---|---|
| Perfil de acesso | `user` (Funcionário) ou `admin` (Administrador), tabela `user_roles` |
| Quem recebe relatório | **Somente administradores cujo setor contenha "GESTOR"** no nome |
| Setores de gestor | `GESTOR`, `GESTOR - CD`, `GESTOR - LOJA` |
| Setores de ronda | `CD - GUARDAS`, `LOJA - GUARDAS` |
| Setor no cadastro | **Obrigatório** |
| Setores que gestores atribuem | **Apenas `CD - GUARDAS` e `LOJA - GUARDAS`** |
| Criar setores GESTOR/TI / promover admin | **Exclusivo da conta `suporte04@baeletrica.com.br`** |
| Encerramento da ronda | `check_out_2`; se a ronda ficar aberta, é encerrada automaticamente no **primeiro 07:00 (Manaus)** após o início |
| Limite do painel | 1000 rondas mais recentes (histórico completo permanece no banco, nada é apagado) |

---

## 2. Stack

| Camada | Tecnologia |
|---|---|
| UI | React 19, TypeScript, Tailwind CSS 4, shadcn/ui (Radix), lucide-react, Recharts |
| App/SSR | TanStack Start + TanStack Router, Vite 7 |
| Hospedagem web | **Node 22+/Docker** (`server/server.mjs`, pasta [`docker/`](./docker/README.md)); Cloudflare Workers apenas como legado |
| Banco de dados | **PostgreSQL 17 local** em `127.0.0.1:5434` (`inventario_db`, container `controle-ronda-db`) — ver [`database/`](./database/README.md) |
| API (auth/dados/storage) | **API local** em Node (`server/api/`): JWT + bcrypt, REST com RLS e storage em disco |
| Relatórios | Edge Functions Deno (`functions/`) + `pg_cron` — ainda hospedadas no Supabase até a portabilidade |
| E-mail | Resend (`relatorio@baeletrica.com.br`, domínio `baeletrica.com.br` verificado) |
| PDF | `pdf-lib` (gerado na Edge Function e no painel) |
| Agendador legado | Google Apps Script (fallback do e-mail diário) |

---

## 3. Funcionalidades

### Área do vigilante (`/app`)
- **Bater Ponto** (`/app`): câmera do celular, foto com overlay de data/hora, sequência guiada `check_in → meio1…meio8 → check_out_2`, observação opcional.
- **Histórico** (`/app/historico`): rondas do próprio usuário.
- **Perfil** (`/app/perfil`): dados, foto, tema claro/escuro.

### Área administrativa (`/admin`)
- **Dashboard** (`/admin`): KPIs, rondas do dia, ranking, gráficos.
- **Registros** (`/admin/registros`): consulta, filtros, exportação, envio de relatório de teste.
- **Relatório de Ronda** (`/admin/relatorio-ronda`): lista as rondas com status efetivo (Finalizado / Finalizado auto 07:00 / Em Andamento), filtros por período/setor/busca, detalhe e exclusão manual.
- **Observações** (`/admin/observacoes`): observações registradas nos fins de ronda.
- **Setores** (`/admin/setores`): gestão de setores (restrita).
- **Usuários** (`/admin/usuarios`): criar/editar/excluir, setor obrigatório, foto do perfil, promoção de admin (só super-admin).

### Relatórios por e-mail
- **Diário** (`send-daily-report`): PDF por setor + fotos, HTML resumido.
- **Mensal** (`send-monthly-report`): consolidado do mês.
- **Teste** (`send-daily-report` com `{"modo":"teste"}`): todos os setores.

Assuntos oficiais:

```
BA Elétrica — Relatório de Ronda — BA ELÉTRICA CD - ( CD - GUARDAS)
BA Elétrica — Relatório de Ronda — BA ELÉTRICA LOJA - ( LOJA - GUARDAS)
BA Elétrica — Relatório de Ronda — Geral (CD + LOJA)
```

---

## 4. APIs utilizadas

### API local (mesmo servidor, `server/api/`)
| Serviço | Caminho | Uso |
|---|---|---|
| Auth local | `/auth/v1/*` | Login (bcrypt), JWT, sessão, administração de usuários |
| REST local | `/rest/v1/<tabela>` | CRUD com RLS do PostgreSQL (`profiles`, `setores`, `user_roles`, `registros_ponto`, `contratos`, `equipamentos`, `ordens_servico`, `assinaturas`, `comprovantes_entrega`, `email_logs`, `notas`) |
| Storage local | `/storage/v1/object/*` | Fotos `fotos_ponto`, avatares e anexos (URLs assinadas) |
| Health | `/_health` | Verificação de saúde |

### Serviços externos (apenas relatórios por e-mail, ainda no Supabase)
| API | Endpoint | Uso |
|---|---|---|
| Resend | `POST https://api.resend.com/emails` | Envio dos relatórios |
| Google Apps Script | Web App `…/exec` | Fallback do relatório diário |

### Endpoints internos (server functions do TanStack Start)
RPC same-origin consumidos pelo frontend: `adminCreateUser`, `adminUpdateUser`,
`adminDeleteUser`, `adminUpdateSetor`, `adminSetUserRole`, `syncCurrentUserAccess`,
`resolveLoginEmail`, `sendTestReport`. Protegidos por `requireSupabaseAuth`
(Bearer token do usuário) e verificação de `admin` quando aplicável.

---

## 5. Modelo de dados (PostgreSQL local `public`)

| Tabela | Conteúdo (23/12/2026) |
|---|---|
| `profiles` | 18 perfis (nome, e-mail, setor, foto) |
| `setores` | 6 setores |
| `user_roles` | 25 linhas (7 admins, 18 users) |
| `registros_ponto` | 6.536 registros de ronda (desde 14/07/2026) |
| `contratos` / `equipamentos` / `ordens_servico` | 6 / 8 / 8 |
| `assinaturas`, `comprovantes_entrega`, `email_logs`, `notas` | vazias (estrutura mantida) |

Enums: `app_role` (`admin`,`user`), `tipo_acao_ponto`
(`check_in`,`meio1..meio8`,`check_out_1`,`check_out_2`). Função SQL `has_role`.
Migrações em [`database/migrations/`](./database/migrations).

---

## 6. Variáveis de ambiente

| Variável | Onde | Descrição |
|---|---|---|
| `DATABASE_URL` | Servidor | Conexão do PostgreSQL local |
| `JWT_SECRET` | **Secret** servidor | Assinatura dos tokens de login |
| `SUPABASE_URL` | Servidor | URL da API local (`http://127.0.0.1:2768`) |
| `SUPABASE_PUBLISHABLE_KEY` | Build/servidor | Chave pública (`local-anon-key`) |
| `SUPABASE_SERVICE_ROLE_KEY` | **Secret** servidor | Chave administrativa interna |
| `STORAGE_DIR` | Servidor | Pasta das fotos em disco |
| `RESEND_API_KEY` | Edge Functions | Envio de e-mail (relatórios) |

## 7. Desenvolvimento

```bash
npm ci
npm run dev            # http://localhost:8080 (ou -- --port 2768)
npm run lint
npx tsc --noEmit
npm run build          # gera dist/client + dist/server/wrangler.json
```

---

## 8. Deploy

### 8.1 Cloudflare Workers (legado, ainda em produção até a migração)
```bash
npm run deploy   # vite build && wrangler deploy --config dist/server/wrangler.json
```
> Nunca rode `wrangler deploy` sem `--config dist/server/wrangler.json`.
> O `wrangler.toml` da raiz é apenas a entrada do plugin Vite.

### 8.2 Servidor próprio com Docker (recomendado para a saída do Cloudflare)
A pasta [`docker/`](./docker/README.md) contém um **Dockerfile autocontido** (todo o
projeto compactado dentro dele), `docker-compose.yml`, `.env.example` e um README
detalhado. Para transferir para outro servidor, basta copiar `docker/Dockerfile`
e rodar:

```bash
docker build -t controle-ronda -f Dockerfile .
docker run -d --name controle-ronda -p 2768:2768 --env-file .env controle-ronda
```

---

## 9. Agendamentos (pg_cron)

| Job | Horário (UTC) | Horário Manaus | Ação |
|---|---|---|---|
| 10 | `10:59` diário | 06:59 | Relatório de teste (todos os setores) |
| 11 | `11:00` diário | **07:00** | Relatório diário CD |
| 12 | `11:05` diário | 07:05 | Relatório diário LOJA |
| 2 | `12:00` dia 1 | 08:00 | Relatório mensal |

O ciclo de uma ronda **fecha no `check_out_2`** (ou automaticamente às 07:00 se ficou
aberta) e o período do relatório diário cobre **ontem 07:00 → hoje 06:59 (Manaus)**.

---

## 10. Banco local e migração de dados

O banco deixou de ser o Supabase: todos os dados foram restaurados no
**PostgreSQL 17 local** (`127.0.0.1:5434`, `inventario_db`) em 23/12/2026.
A referência do schema está em [`database/schema.sql`](./database/schema.sql) e o
procedimento de restauração em [`database/restore.sh`](./database/restore.sh).

Backup completo verificado (dados + 6.418 arquivos de Storage) em
`/home/transobra/backups/controle-ronda-final/` (fora do repositório, por conter
dados pessoais). Inclui SQL, JSON/CSV e checksums. Detalhes no `README_BACKUP.md`.

---

## 11. Estrutura do repositório

```
src/                        App ativo (rotas, componentes, libs, integração Supabase)
database/                   Schema de referência, migrations e docker do PostgreSQL local
functions/                  Edge Functions (relatórios) movidas para o futuro runtime local
docker/                     Dockerfile autocontido, compose, .env.example e README
public/logo.png             Logo servida em /logo.png
wrangler.toml               Config de entrada do plugin Cloudflare/Vite (legado)
.github/workflows/          Keep-alive do Supabase
docs/MANUAL_TECNICO.md      Manual técnico detalhado
backend/, frontend/, google-apps-script/, docker-compose.yml, nginx.conf
                            Componentes auxiliares/legado (não fazem parte do deploy do Worker)
ARQUITETURA_E_DEPLOY.md     Auditoria técnica, causa raiz do rollback e histórico de correções
```

---

## 12. Segurança

- Nenhum segredo é versionado (`SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, tokens).
- RLS habilitada em todas as tabelas de `public`.
- Senhas gerenciadas pelo Supabase Auth (hash bcrypt).
- Pontos de atenção conhecidos em [`ARQUITETURA_E_DEPLOY.md`](./ARQUITETURA_E_DEPLOY.md#7-auditoria-de-regras-de-negócio-e-correções-20261223): service role embutida no `Code.gs`, Edge Functions com `verify_jwt = false`, chaves legadas a migrar até 2027.

---

## 13. Créditos

Desenvolvido para BA Elétrica · Suporte: `suporte04@baeletrica.com.br`
