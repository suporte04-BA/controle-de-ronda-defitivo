# Docker — Controle de Ronda

Este diretório entrega o projeto inteiro em **um único Dockerfile autocontido**:
o projeto (código-fonte + build de produção `dist/`) vai **compactado em base64
dentro do próprio Dockerfile**. Em outro servidor você só precisa transferir o
`Dockerfile` e rodar o build — não precisa copiar o repositório.

> Não há etapa de `npm install` durante o build do Docker: o `dist/` já vem
> compilado dentro do arquivo. O build é rápido e não exige internet no servidor
> de destino (apenas a imagem base `node:22-alpine`).

---

## 1. Arquivos

| Arquivo | Função |
|---|---|
| `Dockerfile` | **Gerado** por `build-dockerfile.sh`. Autocontido (~5 MB): imagem `node:22-alpine` + projeto compactado + servidor Node. |
| `server.mjs` | Servidor HTTP Node: serve `dist/client` (assets) e delega SSR + server functions ao handler `dist/server/index.js`. |
| `docker-compose.yml` | Sobe o container na porta `2768` lendo `docker/.env`. |
| `.env.example` | Modelo das variáveis (Supabase, porta, etc.). |
| `build-dockerfile.sh` | Gera o `Dockerfile` (roda `vite build`, compacta o projeto e embute). Rode sempre que o código mudar. |

---

## 2. Como o Dockerfile funciona

```dockerfile
FROM node:22-alpine
WORKDIR /app
COPY <<'PROJECT_B64' /tmp/project.b64
<projeto.tar.gz em base64>
PROJECT_B64
RUN base64 -d /tmp/project.b64 | tar -xz -C /app && rm /tmp/project.b64
EXPOSE 2768
CMD ["node", "docker/server.mjs"]
```

1. Usa a imagem oficial `node:22-alpine` (Node 22, runtime LTS).
2. O heredoc `COPY` grava o arquivo base64 no container.
3. O `RUN` decodifica, descompacta o projeto em `/app` e apaga o base64.
4. `server.mjs` sobe um servidor HTTP na porta `2768`:
   - `GET /assets/*` e arquivos estáticos → direto de `dist/client` (cache imutável para assets);
   - qualquer outra rota (`/`, `/login`, `/app`, `/admin`, RPCs das server functions) → handler SSR do TanStack Start em `dist/server/index.js`.

O que vai dentro do pacote: todo o repositório (código, Supabase functions/migrations,
docs, docker/) **exceto** segredos: `node_modules`, `.git`, `.env`, `.dev.vars`,
`.wrangler` e o próprio `Dockerfile`. O `dist/` compilado vai incluído.

---

## 3. Requisitos do servidor de destino

- Docker 20.10+ com BuildKit (heredoc exige Dockerfile `1.7`, baixado automaticamente com `# syntax=docker/dockerfile:1.7`).
- Acesso à internet para baixar `node:22-alpine` (ou a imagem já em cache).
- Porta `2768` liberada no firewall.
- **Nenhuma dependência de Node no host** — tudo roda dentro do container.

---

## 4. Importar e rodar em outro servidor

### Opção A — só o Dockerfile (mais simples)
```bash
# 1) copie o Dockerfile para o servidor (scp, USB, git...)
scp docker/Dockerfile usuario@servidor:/opt/controle-ronda/Dockerfile

# 2) no servidor
cd /opt/controle-ronda
docker build -t controle-ronda .

# 3) crie o .env (veja seção 5)
docker run -d --name controle-ronda --restart unless-stopped \
  -p 2768:2768 --env-file .env controle-ronda
```

### Opção B — pasta docker/ completa com compose
```bash
scp -r docker/ usuario@servidor:/opt/controle-ronda/
cd /opt/controle-ronda/docker
cp .env.example .env   # edite o .env
docker compose up -d --build
```

Acesse: `http://<ip-do-servidor>:2768`.

---

## 5. Variáveis de ambiente

| Variável | Obrigatória | Uso |
|---|---|---|
| `SUPABASE_URL` | sim | URL da API Supabase |
| `SUPABASE_PUBLISHABLE_KEY` | sim | Chave pública (anon) usada pelo navegador |
| `SUPABASE_SERVICE_ROLE_KEY` | sim (área admin) | Chave secreta para operações server-side |
| `SUPABASE_PROJECT_ID` | não | Identificação do projeto |
| `EVOLUTION_API_KEY` | não | Integração WhatsApp |
| `PORT` / `HOST` | não | Padrão `2768` / `0.0.0.0` |

> A chave `service_role` dá acesso total ao banco: coloque-a apenas no `.env` do
> servidor (permissão `chmod 600`) ou em um cofre de segredos. Ela nunca vai para o
> navegador nem para o Git.

---

## 6. APIs do projeto (o que o container consome)

### 6.1 Supabase (backend do app) — `https://rdmbayprbfqbjhfqcasp.supabase.co`
| API | Endpoint | Usada por |
|---|---|---|
| Auth (GoTrue) | `/auth/v1/token`, `/auth/v1/user`, `/auth/v1/logout` | Login/sessão (JWT no `localStorage`) |
| REST (PostgREST) | `/rest/v1/<tabela>` | `profiles`, `setores`, `user_roles`, `registros_ponto`, `contratos`, `equipamentos`, `ordens_servico`, `assinaturas`, `comprovantes_entrega`, `email_logs`, `notas` |
| Storage | `/storage/v1/object/<bucket>/<path>` | Buckets `fotos_ponto` (privado), `avatars`, `relatorios`, `assinaturas`, `comprovantes` |
| Edge Functions | `/functions/v1/health` · `/functions/v1/send-daily-report` · `/functions/v1/send-monthly-report` | Relatórios e health-check |

### 6.2 Resend (e-mail) — `https://api.resend.com/emails`
Chamada **de dentro das Edge Functions do Supabase** (não do container), com a
`RESEND_API_KEY` configurada nos secrets do projeto Supabase.
Remetente: `BA Elétrica <relatorio@baeletrica.com.br>`; domínio `baeletrica.com.br` verificado.

### 6.3 Server functions internas (rodam dentro deste container)
RPC same-origin do TanStack Start, protegidas por `Bearer` token do Supabase:
`adminCreateUser`, `adminUpdateUser`, `adminDeleteUser`, `adminUpdateSetor`,
`adminSetUserRole`, `syncCurrentUserAccess`, `resolveLoginEmail`, `sendTestReport`.
Regras: setor obrigatório; gestores só usam `CD - GUARDAS`/`LOJA - GUARDAS`;
somente `suporte04@baeletrica.com.br` promove administradores.

### 6.4 Google Apps Script (fallback)
Web App `/exec` chamado pela Edge Function diária caso o Resend falhe.

---

## 7. Quem recebe os e-mails

Somente usuários com papel **admin** **e** setor cujo nome contém **GESTOR**
(`GESTOR`, `GESTOR - CD`, `GESTOR - LOJA`). Hoje: 6 destinatários.
Vigilantes de `CD - GUARDAS` / `LOJA - GUARDAS` não recebem, e administradores
fora de setor GESTOR (ex.: Marcelo Fonseca, em CD - GUARDAS) também não.

Horários (Manaus, UTC‑4): **07:00** relatório CD, **07:05** LOJA, **06:59** teste e
**08:00** mensal (dia 1). A ronda aberta é encerrada automaticamente às **07:00**.

---

## 8. Regerar o Dockerfile após mudanças no código

```bash
cd docker
./build-dockerfile.sh      # npm build + empacota + regenera docker/Dockerfile
docker build -t controle-ronda .
docker run --rm -p 2768:2768 --env-file .env controle-ronda
```

O script exclui automaticamente segredos (`/.env`, `/.dev.vars`) do pacote.

---

## 9. Testes recomendados após subir

```bash
curl -I http://localhost:2768/           # 200 text/html
curl -I http://localhost:2768/login      # 200 text/html
curl -I http://localhost:2768/logo.png   # 200 image/png
docker logs -f controle-ronda           # sem erros de Supabase
```
Abra `http://<servidor>:2768`, faça login e valide uma ronda com foto.

---

## 10. Problemas comuns

| Sintoma | Causa / solução |
|---|---|
| `Missing Supabase environment variable` | `.env` não carregado: use `--env-file .env` ou `env_file` no compose |
| Tela branca / assets 404 | Imagem construída sem o `dist/` — regenere com `build-dockerfile.sh` |
| `no matching manifest for linux/arm64` | A imagem base é multiarch; use `--platform linux/amd64` se necessário |
| Login falha | Projeto Supabase pausado (plano free) ou chave pública errada |
| E-mail não chega | `RESEND_API_KEY` ausente/ inválida nos secrets do Supabase ou domínio não verificado |

---

## 11. Observação sobre a migração completa

Este container hospeda **a aplicação web** (frontend + SSR + server functions).
O **banco, autenticação, storage e Edge Functions continuam no Supabase** até a
migração final. O backup completo do banco e das fotos está em
`/home/transobra/backups/controle-ronda-final/` (com `restore.sh`) e poderá ser
restaurado em um PostgreSQL local quando o app for adaptado para rodar 100% offline.
