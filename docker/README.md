# Docker — Controle de Ronda (100% local)

Este diretório entrega o projeto inteiro em **um único Dockerfile autocontido**:
o projeto (código + build de produção `dist/` + dependências do servidor) vai
**compactado em base64 dentro do próprio Dockerfile**. Em outro servidor basta
transferir o `Dockerfile` e rodar o build.

O container roda:

- o **frontend + SSR** (TanStack Start, buildado por `vite build`);
- a **API local** em `/auth/v1`, `/rest/v1` e `/storage/v1` (login JWT, dados e
  fotos), falando com o **PostgreSQL local** da pasta [`../database`](../database/README.md);
- as **server functions** do app (criar/editar/excluir usuários, setores, etc.),
  com as políticas RLS do banco.

> Não usa Supabase nem Cloudflare: tudo no seu servidor.
> As Edge Functions de relatório por e-mail (`functions/`) ainda não foram portadas
> para o runtime local — a rota `/functions/v1/*` responde 501 até lá.

---

## 1. Arquivos

| Arquivo | Função |
|---|---|
| `Dockerfile` | **Gerado** por `build-dockerfile.sh`. Autocontido (~5 MB): `node:22-alpine` + projeto compactado. |
| `docker-compose.yml` | Sobe o container na porta `2768`, conectado ao PostgreSQL local. |
| `.env.example` | Modelo das variáveis (banco, chaves locais, JWT). |
| `build-dockerfile.sh` | Roda o build, empacota e regenera o `Dockerfile`. |

O servidor HTTP é `server/server.mjs` (no repositório), junto com a API local em
`server/api/` (`auth.mjs`, `rest.mjs`, `storage.mjs`, `db.mjs`, `jwt.mjs`).

---

## 2. Como funciona o Dockerfile

1. Imagem base `node:22-alpine`.
2. O projeto compactado (base64) é gravado em blocos de 60 KB e descompactado em `/app`.
3. `CMD ["node", "server/server.mjs"]` sobe o servidor na porta `2768`:
   - assets estáticos de `dist/client`;
   - SSR e server functions de `dist/server`;
   - API local (`/auth/v1`, `/rest/v1`, `/storage/v1`) → PostgreSQL.

Nenhum `npm install` é executado no servidor de destino: as dependências do
servidor (`pg`, `bcryptjs`) já vão dentro do pacote.

---

## 3. Requisitos

- Docker 20.10+ (funciona com o builder clássico).
- Acesso à internet apenas para baixar `node:22-alpine` (ou imagem em cache).
- Um PostgreSQL local com os dados restaurados (`database/`, porta 5434).
- Porta `2768` liberada.

---

## 4. Importar e rodar em outro servidor

```bash
# 1) copie o Dockerfile
scp docker/Dockerfile usuario@servidor:/opt/controle-ronda/Dockerfile

# 2) no servidor
cd /opt/controle-ronda
docker build -t controle-ronda .

# 3) crie o .env (seção 5)
docker run -d --name controle-ronda --restart unless-stopped \
  -p 2768:2768 --env-file .env controle-ronda
```

Com compose (recomendado, já configura `host.docker.internal` para o banco):

```bash
scp -r docker/ usuario@servidor:/opt/controle-ronda/
cd /opt/controle-ronda/docker && cp .env.example .env   # edite
docker compose up -d --build
```

Acesse `http://<ip-do-servidor>:2768`.

---

## 5. Variáveis de ambiente

| Variável | Obrigatória | Uso |
|---|---|---|
| `DATABASE_URL` | sim | Conexão do PostgreSQL local (`database/`) |
| `JWT_SECRET` | sim | Assinatura dos tokens de login e das URLs assinadas |
| `SUPABASE_SERVICE_ROLE_KEY` | sim | Chave administrativa interna (server functions) |
| `SUPABASE_PUBLISHABLE_KEY` | sim | Chave pública enviada pelo frontend (`local-anon-key`) |
| `SUPABASE_URL` | no | `http://127.0.0.1:2768` (API do próprio container) |
| `STORAGE_DIR` | no | Pasta das fotos (padrão `/app/storage-data`) |
| `PORT` / `HOST` | no | Padrão `2768` / `0.0.0.0` |

Gere as chaves:

```bash
openssl rand -hex 32   # JWT_SECRET
openssl rand -hex 24   # SUPABASE_SERVICE_ROLE_KEY
```

---

## 6. APIs do projeto

### 6.1 API local (dentro do container) — implementada em `server/api/`
| Rota | Descrição |
|---|---|
| `POST /auth/v1/token?grant_type=password` | Login (bcrypt sobre `auth.users.encrypted_password`, JWT HS256) |
| `POST /auth/v1/token?grant_type=refresh_token` | Renovação da sessão |
| `GET /auth/v1/user` | Usuário do token |
| `POST /auth/v1/logout` | Logout |
| `POST /auth/v1/signup` | Cadastro |
| `GET/POST/PUT/DELETE /auth/v1/admin/users[/:id]` | Administração de usuários (service key) |
| `GET/POST/PATCH/DELETE /rest/v1/<tabela>` | Consultas e gravações com filtros PostgREST (`eq`, `gte`, `lte`, `in`, `order`, `limit`, `range`, `on_conflict`, upsert…) executadas com **RLS** |
| `POST /storage/v1/object/<bucket>/<path>` | Upload de arquivo |
| `POST /storage/v1/object/sign/<bucket>/<path>` | URL assinada (`expiresIn`) |
| `GET /storage/v1/object/sign/<bucket>/<path>?token=` | Download assinado |
| `DELETE /storage/v1/object/<bucket>` | Remoção (`prefixes`) |
| `GET /_health` | Health check |

Autenticação: `apikey` + `Authorization: Bearer <jwt>`; a chave de serviço
(`SUPABASE_SERVICE_ROLE_KEY`) executa operações administrativas.

### 6.2 PostgreSQL local
`127.0.0.1:5434` (container `controle-ronda-db`), banco `inventario_db`.
Schema em [`../database/schema.sql`](../database/schema.sql).

### 6.3 Serviços externos
Ainda necessários apenas para os relatórios por e-mail das Edge Functions
(`functions/`): Resend (`api.resend.com/emails`) e o fallback Google Apps Script.
Tudo o mais é local.

---

## 7. Quem recebe os relatórios

Somente administradores em setores cujo nome contém **GESTOR**: hoje 6 pessoas
(`benjaminmarcos215@gmail.com`, `suporte@`, `edsonfarias@`, `suporte02@`,
`ricardogomes@`, `suporte04@`). Marcelo Fonseca (admin em CD - GUARDAS) não recebe.
Horários (Manaus, UTC‑4): 07:00 CD, 07:05 LOJA, 06:59 teste, 08:00 mensal (dia 1).

---

## 8. Regerar o Dockerfile após mudanças

```bash
cd docker
./build-dockerfile.sh
docker build -t controle-ronda .
docker run --rm -p 2768:2768 --env-file .env controle-ronda
```

Segredos (`/.env`, `/.dev.vars`) são excluídos automaticamente do pacote.

---

## 9. Testes após subir

```bash
curl -I http://localhost:2768/            # 200 text/html
curl -I http://localhost:2768/login       # 200 text/html
curl -I http://localhost:2768/logo.png    # 200 image/png
curl http://localhost:2768/_health        # {"ok":true,...}
docker logs -f controle-ronda
```

Depois, abra o site, faça login e valide uma ronda com foto.

---

## 10. Problemas comuns

| Sintoma | Causa / solução |
|---|---|
| `ECONNREFUSED 5434` | PostgreSQL local não está rodando (`database/docker-compose.yml up -d`) |
| `password authentication failed` | `DATABASE_URL` com senha diferente de `database/.env` |
| Login inválido | `JWT_SECRET` diferente entre reinícios ou senha errada |
| Assets 404 / tela branca | Regenerar com `build-dockerfile.sh` |
| Foto não abre | `STORAGE_DIR` sem os arquivos/volume |
