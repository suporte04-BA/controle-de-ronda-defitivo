# Relatório de Auditoria Técnica — Controle de Ronda (versão definitiva)

**Data da auditoria:** 2026‑12‑23  
**Fonte analisada:** `https://github.com/suporte04-BA/controle-ronda.git` (`main`, `4b1557c`, 2026‑10‑07 14:02 UTC)  
**Produção auditada:** `https://controle-ronda.suporte04.workers.dev` (Worker `controle-ronda`, conta Cloudflare `3b8a5aa…540c`)  
**Supabase:** `https://rdmbayprbfqbjhfqcasp.supabase.co` (projeto `rdmbayprbfqbjhfqcasp`, status Healthy, plano Free/nano)

---

## 1. Estado real da produção (o que está ativo hoje)

| Item | Valor apurado via API Cloudflare / site |
|---|---|
| Worker | `controle-ronda` (`has_modules: true`, `has_assets: true`, `handlers: [fetch]`) |
| Versão **ativa** | `54e0bd3b-bc7e-4acc-99a7-580e05a348af` (#128, 2026‑09‑08 12:13 UTC) |
| Rollback | 2026‑10‑07 17:52:30 UTC — *"Rollback to previous version"* (após o deploy #129) |
| Última versão **enviada** | `d9db4f53-a38d-499b-b16e-1922449128af` (#129, 2026‑10‑07 14:02:54 UTC) — **não está ativa** |
| Total de versões | 130 (10 primeiras listadas no painel) |
| Observabilidade | `enabled: true`, logs `head_sampling_rate: 1`, traces `false` |
| Runtime | `compatibility_date = 2026-05-20`, flags `nodejs_compat` |
| Bindings | `SUPABASE_PROJECT_ID`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` (plain text); `SUPABASE_SERVICE_ROLE_KEY`, `EVOLUTION_API_KEY` (secret_text) |
| Site ao vivo | `<title>BA Elétrica — Controle de Ronda</title>`, "validação por foto e fuso de Manaus", `/logo.png`, dark/light |

### Bindings do Worker (valores públicos)
```
SUPABASE_PROJECT_ID      = rdmbayprbfqbjhfqcasp
SUPABASE_URL             = https://rdmbayprbfqbjhfqcasp.supabase.co
SUPABASE_PUBLISHABLE_KEY = eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9… (anon JWT, público)
SUPABASE_SERVICE_ROLE_KEY = <secret no Cloudflare — não versionado>
EVOLUTION_API_KEY         = <secret no Cloudflare — não versionado>
```

---

## 2. Causa raiz do rollback de 07/10/2026 (achado principal)

A last commit do GitHub (`4b1557c`) corresponde ao **deploy #129 (`d9db4f53`)**. O site hoje roda a versão **#128 (`54e0bd3b`)** porque o #129 falhou e sofreu rollback ~3h50 depois.

### Evidências
1. **Build local do `HEAD` reproduz exatamente a versão ativa (#128) no cliente:**
   - `npm ci && npx vite build` gerou `dist/client` com **46 arquivos**, dos quais
     **42/44 módulos têm byte-a-byte o mesmo tamanho** dos assets servidos hoje
     pelo site ativo (ex.: `styles-CZsDhUaF.css` 101.567 B, `logo.png` md5
     `ab5cdd9b…0d8d`, `admin.index` 416.334 B, `PDFButton` 429.084 B, `login` 13.141 B).
   - `admin.registros` e `index-C_uDEqpd.js` diferem apenas por renomeação de
     símbolos do minificador e pelo tamanho da chave pública injetada; **nenhuma
     string funcional (textos, URLs, e-mails) difere** entre o ativo e o `HEAD`.
   - Conclusão: **o código-fonte do `HEAD` é o mesmo do site ativo** — a diferença
     não está no código da aplicação, está no **pacote publicado**.
2. **O deploy #129 publicou `dist/server` como assets estáticos:**
   - Os 56 assets retornados pela API `GET /workers/scripts/controle-ronda` para o
     #129 batem com `dist/server/assets` (ex.: `worker-entry-CvUZPoI9.js`
     332.570 B, `index-couYVwVI.js` 208.909 B, `admin.registros-k76VBBs6.js`
     303.125 B, `admin.index-CztnXglh.js` 416.544 B) e **não contêm `styles.css`**.
   - Esses módulos importam `node:async_hooks`, `node:stream` e
     `./worker-entry-*.js` — código de servidor que não pode ser carregado pelo
     navegador como asset estático. O CSS/JS do cliente (`/assets/styles-*.css`,
     `/assets/index-*.js`) não foi servido → rollback.
3. **O `wrangler.toml` da raiz não é deployável diretamente:**
   - `main = "@tanstack/react-start/server-entry"` é um *entry de entrada* para o
     plugin `@cloudflare/vite-plugin`, não um arquivo do bundle.
   - `npx wrangler deploy` sem o config gerado falha com
     `The entry-point file at "@tanstack/react-start/server-entry" was not found`.
   - `npx vite build` gera `dist/server/wrangler.json` com
     `"main": "index.js"`, `"assets": {"directory": "../client"}`, além de
     `.wrangler/deploy/config.json` apontando para ele.
   - `npx wrangler deploy --config dist/server/wrangler.json --dry-run` valida
     corretamente: **49 arquivos lidos de `dist/client`** + **56 módulos do worker**.

### Correção aplicada neste repositório definitivo
- `package.json`: `"deploy": "npm run build && wrangler deploy --config dist/server/wrangler.json"`
  (e script `deploy:dry-run`).
- `.github/workflows/deploy.yml`: `command: deploy --config dist/server/wrangler.json`.
- `wrangler.toml`: documentação explícita de que é config de entrada do Vite.

Assim o repositório definitivo contém **a última versão do código (HEAD)** e
**o mesmo comportamento do site ativo**, com o deploy corrigido para não repetir o erro.

---

## 3. Arquitetura do app ativo

### Rotas (`src/routes/`)
| Rota | Função |
|---|---|
| `/login` | Login Supabase Auth, troca de tema, seleção de setor |
| `/app` (`app.tsx`) | Guard de autenticação; redireciona `admin` → `/admin`, demais → `/login` |
| `/app/index` | Bater Ponto (captura de foto, `check_in`, `meio1..meio8`, `check_out_1/2`) |
| `/app/historico` | Histórico de registros do colaborador |
| `/app/perfil` | Perfil, foto, setor, tema |
| `/admin` (`admin.tsx`) | Guard de admin (`role === "admin"`) |
| `/admin/index` | Dashboard administrativo (KPIs, filtros, gráficos, PDF) |
| `/admin/registros` | Consulta/exportação de registros de ponto |
| `/admin/observacoes` | Observações de ronda |
| `/admin/setores` | Gestão de setores |
| `/admin/usuarios` | Gestão de usuários e papéis |
| `/admin/relatorio-ronda` e `$id.$inicio` | Relatório de ronda / detalhe |
| `/admin/ronda-detalhe.$id.$inicio` | Detalhe de ronda |

### Integração Supabase (`src/integrations/supabase/`)
- `client.ts`: `createClient` com `VITE_SUPABASE_URL` / `SUPABASE_PUBLISHABLE_KEY` (fallback
  para os valores públicos do projeto); `persistSession: true` via `localStorage`.
- `client.server.ts`: `supabaseAdmin` (service role, `bypassa RLS`) — uso exclusivo em server functions.
- `auth-attacher.ts`: middleware **client** registrado em `src/start.ts` que anexa
  `Authorization: Bearer <access_token>` às chamadas de server functions.
- `auth-middleware.ts`: `requireSupabaseAuth` (middleware **server**) valida o Bearer
  via `supabase.auth.getUser(token)` e injeta `userId` / `claims`.
- `src/server.ts`: entry customizado que normaliza erros SSR 500 (h3) e define
  `Cache-Control: no-store` em HTML.

### Schema (de `src/integrations/supabase/types.ts` + `database/migrations/` + `database/schema.sql`)
Tabelas em `public`: `profiles`, `setores`, `user_roles`, `registros_ponto`.
Enums: `app_role` (`admin`, `user`), `tipo_acao_ponto` (`check_in`, `meio1`…`meio8`,
`check_out_1`, `check_out_2`). Função SQL: `has_role(_role, _user_id)`.
Storage: bucket `fotos_ponto` (URLs assinadas via `src/lib/storage.ts`).
Migrações incluem RLS, Security Advisor fixes (20260818*), `pg_cron` para relatórios
(20260715*, 20260728*, 20260729*), foto de perfil (20260612*) e observações de meio de ronda (20260715*).

### Edge Functions (`functions/`, antes em `supabase/functions/`)
- `health/index.ts` — health check usado pelo keep-alive diário.
- `send-daily-report/index.ts` (~48 KB) — relatório PDF diário com fotos, envio por e-mail;
  usa `DASHBOARD_URL = https://controle-ronda.suporte04.workers.dev` para `/logo.png` e CORS.
- `send-monthly-report/index.ts` (~36 KB) — relatório mensal, mesmo padrão.

---

## 4. Verificação das credenciais fornecidas

| Credencial | Resultado |
|---|---|
| Cloudflare API Token `cfut_…` | **Válido e ativo** (`GET /user/tokens/verify` → `success: true`, id `14b27072…0c511`). Acesso de leitura confirmado a `accounts`, `workers/scripts`, `bindings`, `deployments`, `versions`. |
| GitHub PAT `ghp_…` | **Válido** (`GET /user` → 200, owner `suporte04-BA`, escopo `repo`, expira 2027‑01‑22). Usado para publicar este repositório. |
| Supabase key `sbp_…` | **Inválida para o projeto ativo** `rdmbayprbfqbjhfqcasp` (`401 UNAUTHORIZED_INVALID_API_KEY` em `/auth/v1/health` e `/rest/v1/*`). Não foi gravada no repositório; o projeto ativo continua usando sua chave pública `eyJ…` + `SUPABASE_SERVICE_ROLE_KEY` existente como secret no Worker. Se esta chave se destina a **outro projeto Supabase**, informe a `SUPABASE_URL` correspondente para trocar as variáveis antes de um novo deploy. |

> Nota: o formato de chaves publishable/secret do Supabase é `sb_publishable_…` / `sb_secret_…`
> (legado: JWT `eyJ…` e `service_role`). Nenhuma chave secreta foi incluída nos arquivos
> deste repositório.

---

## 5. Dados e estado atual do site

- Dados transacionais ficam no Supabase `rdmbayprbfqbjhfqcasp`; as consultas anônimas
  à API REST retornam `[]` porque **todas as tabelas estão protegidas por RLS**
  (políticas para `authenticated`/`admin`). Portanto, não é possível — nem desejável —
  extrair registros de colaboradores sem sessão autenticada.
- O que foi confirmado como "dado ativo" sem quebrar RLS:
  - projeto `rdmbayprbfqbjhfqcasp` **Healthy**, compute nano, sem backups/migrações registradas no painel;
  - métricas recentes: Postgres / Edge Functions / Storage / Realtime / API Gateway sem erros;
  - `logo.png` e `styles-CZsDhUaF.css` idênticos ao build do `HEAD`;
  - rotas, tabelas, enums, funções e Edge Functions conforme o código-fonte auditado.

---

## 6. Checklist para promover este repositório à produção

1. Configure no repositório `suporte04-BA/controle-de-ronda-defitivo`:
   - GitHub Secret `CLOUDFLARE_API_TOKEN` (o token `cfut_…` fornecido, ou um dedicado com permissão **Workers Scripts: Edit**).
   - Secrets do Worker (se recriar do zero): `SUPABASE_SERVICE_ROLE_KEY`, `EVOLUTION_API_KEY`.
   - Variáveis públicas já presentes em `wrangler.toml` / `.github/workflows/deploy.yml`.
2. `npm ci && npm run deploy:dry-run` → confirmar "Read 49 files from the assets directory dist/client".
3. `npm run deploy` (ou push em `main` para acionar o GitHub Actions).
4. Validar no site: `GET /` (HTML + CSS), `/logo.png`, `/login`, fluxo de login,
   bater ponto com foto e um relatório admin.
5. Se algo falhar: rollback no painel Cloudflare para `54e0bd3b-bc7e-4acc-99a7-580e05a348af`.
6. Antes de janeiro/2027: migrar chaves legadas `anon`/`service_role` para
   `sb_publishable_*` / `sb_secret_*` e ativar RLS em qualquer tabela nova.

---

## 7. Auditoria de regras de negócio e correções (2026‑12‑23)

Revisão profunda de cadastro, setores, relatório de ronda, encerramento e destinatários de e-mail:

| Regra | Antes | Depois (corrigido e testado) |
|---|---|---|
| Setor no cadastro | Opcional (`— Sem setor —`) | **Obrigatório** no formulário, no `adminCreateUser` e em trigger `trg_profiles_setor_gestor` |
| Setores visíveis/atribuíveis a gestores | Todos os 6 (incluindo GESTOR e DEPARTAMENTO TI) | **Somente `CD - GUARDAS` e `LOJA - GUARDAS`**; gestor não cria/altera setores GESTOR/TI nem promove admins (apenas `suporte04@baeletrica.com.br`) |
| Perfil de novos usuários | Implícito (trigger) | **Sempre `Funcionário` (`user`)**, `email_confirm: true` (ativação imediata), foto opcional agora realmente enviada ao bucket `avatars` |
| Senhas em texto no client | `BULK_USERS` com 11 senhas (inclusive 4 admins) no bundle JS | **Removidas**; criação em lote e `adminBulkCreateUsers` eliminados |
| Ronda "Em Andamento" travada | Qualquer `check_in` sem `check_out_2` ficava aberto para sempre | **Encerramento automático no primeiro 07:00 America/Manaus** após o início (= 11:00 UTC, janela do relatório diário). Sem fabricar `check_out_2`: status efetivo calculado no app, nas Edge Functions e na view `public.rondas_status`. Em 23/12: **657 finalizadas + 6 auto‑encerradas + 0 em aberto** (total 663 ciclos) |
| Limite de rondas | Consulta `.range(0, 49999)` sem limite de cards | `MAX_RONDAS = 1000` (mais recentes), histórico preservado no banco, **nenhuma exclusão automática** ao abrir nova ronda |
| Destinatários | Diário: admins em setores `GESTOR*` (6); Mensal: excluía e-mail não corporativo (5, faltava Benjamin Marcos) | **Ambos alinhados**: 6 admins em setores `GESTOR*` (`benjaminmarcos215@gmail.com`, `suporte@`, `edsonfarias@`, `suporte02@`, `ricardogomes@`, `suporte04@`) |
| TypeScript / build | 5 erros `tsc --noEmit` | **`tsc --noEmit` e `vite build` limpos** |

Migration aplicada: `database/migrations/20261223120000_gestor_setores_e_rondas.sql`
(também incluída no backup local como `sql/08-regras-gestor-rondas.sql`).

**Teste final:** `send-daily-report` v67 disparado em 23/12/2026 15:17 UTC,
período `22/12 07:00 a 23/12 06:59 (America/Manaus)`, 30 registros,
enviado via Resend (`01a2a37a-fb6e-7735-918f-bdfd00883b48`) aos **6 gestores**, `delivered`.

### Assuntos padronizados dos e-mails (testados em 23/12/2026)

| Relatório | Assunto | ID Resend |
|---|---|---|
| CD | `BA Elétrica — Relatório de Ronda — BA ELÉTRICA CD - ( CD - GUARDAS)` | `01a2a3a6-6c88-7bff-8578-e2953fdcb425` |
| LOJA | `BA Elétrica — Relatório de Ronda — BA ELÉTRICA LOJA - ( LOJA - GUARDAS)` | `01a2a3a7-7bf6-77d3-8f00-4adfa8858513` |
| Geral (CD + LOJA) | `BA Elétrica — Relatório de Ronda — Geral (CD + LOJA)` | `01a2a3a8-890c-73bb-beb3-5fdaff2fe913` |

Os três foram enviados apenas para `suporte04@baeletrica.com.br` (teste isolado) e
retornaram `delivered`. O e-mail geral anexa `Relatorio_CD_GUARDAS.pdf` e
`Relatorio_LOJA_GUARDAS.pdf`. O fallback Google Apps Script (`Code.gs`) usa o mesmo molde.

### Deploy no Cloudflare removido (23/12/2026)
A pedido do cliente (saída do Cloudflare), o workflow `.github/workflows/deploy.yml` foi
excluído. O deploy, se necessário, passa a ser manual (`npm run deploy`).

---

## 7b. Limpeza realizada neste repositório definitivo

Removidos do versionamento (presentes no repositório antigo por descuido):
`backend/target/` (`.class`/`.jar`), `data/*.mv.db`/`*.lock.db`, `supabase/.temp/`,
`docs/MANUAL_TECNICO.pdf`, `frontend/assets/logo.png` (duplicata),
`base64_raw.txt`, `comprovante_teste.txt`, `CRON_SQL_PRONTO.sql`,
`tunnel_*.txt`, `test_*.json`, `test_response.html`, `qr*.js/html/png`,
`refresh_qr.ps1`, `TRANSOBRA_INFO_COMPLETA.txt`, `0`, `UTF8`.
`.gitignore` reforçado para não voltar a versionar esses artefatos.
