# Banco de dados local (PostgreSQL 17)

Substitui a pasta `supabase/` do projeto antigo. Todo o banco do Controle de Ronda
agora roda em **PostgreSQL 17 no próprio servidor** (container Docker
`controle-ronda-db`, porta **5434**), sem depender do Supabase para armazenar dados.

| Item | Valor |
|---|---|
| Host/porta | `127.0.0.1:5434` (container `controle-ronda-db`) |
| Banco | `inventario_db` |
| Usuário | `postgres` |
| Senha | `/home/transobra/backups/controle-ronda-final/.pg_password` (fora do repositório) |
| Volume | `controle-ronda-pgdata` |
| Versão | PostgreSQL 17 (mesma do projeto original) |

## Estado restaurado (2026‑12‑23)

| Tabela | Linhas |
|---|---|
| `profiles` / `auth.users` | 18 / 18 |
| `setores` | 6 |
| `user_roles` | 25 |
| `registros_ponto` | 6.536 |
| `contratos` / `equipamentos` / `ordens_servico` | 6 / 8 / 8 |
| `storage.objects` (referências) | 6.418 |
| `rondas_status` (view) | 663 rondas |

As fotos originais (603 MB) continuam em
`/home/transobra/backups/controle-ronda-final/storage/` (fora do repositório).

## Arquivos

| Arquivo | Descrição |
|---|---|
| `schema.sql` | Schema completo de referência (`pg_dump --schema-only`): tabelas, FKs, índices, funções, **31 políticas RLS**, triggers, view `rondas_status` e schemas de compatibilidade `auth`/`storage`. |
| `docker-compose.yml` | Sobe o PostgreSQL local na porta 5434. |
| `.env.example` | Variáveis do banco (`POSTGRES_*`, `DATABASE_URL`). |
| `restore.sh` | Restaura schema + dados a partir do backup privado. |
| `migrations/` | Histórico SQL da era Supabase (inclui pg_cron, RLS e correções). Mantido como referência; `20261223120000_gestor_setores_e_rondas.sql` contém as regras atuais. |

## Restaurar em outro servidor

```bash
cp .env.example .env       # defina POSTGRES_PASSWORD
chmod +x restore.sh
BACKUP_DIR=/caminho/do/backup ./restore.sh
```

O `BACKUP_DIR` precisa conter `sql/` (arquivos `.insert.sql` com os dados).
O backup completo verificado está em `/home/transobra/backups/controle-ronda-final/`
(ver `README_BACKUP.md` lá). **Os dados pessoais não são versionados no Git.**

## Acesso

```bash
docker exec -it controle-ronda-db psql -U postgres -d inventario_db
# ou, de outra máquina da rede:
psql "postgresql://postgres:<senha>@192.168.0.94:5434/inventario_db"
```

## Observações

- O schema `auth` e `storage` são **de compatibilidade** (recriados localmente para
  as políticas RLS e dados importados), não são os serviços do Supabase.
- A aplicação web em `192.168.0.94:2768` roda 100% local: frontend/SSR + API local
  (`server/api/`) consultando este banco. As Edge Functions de relatório por
  e-mail (`functions/`) ainda dependem do Supabase até serem portadas.
- Papéis `anon` e `authenticated` recebem grants nas tabelas; o controle de acesso
  é feito pelas **31 políticas RLS** exportadas do projeto original.
- `pg_cron` e `pg_net` não rodam neste banco local por padrão (eram serviços do
  Supabase); os agendamentos estão em `migrations/` apenas como histórico.
