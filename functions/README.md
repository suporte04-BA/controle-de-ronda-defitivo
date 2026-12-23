# Functions (relatórios)

Movidas de `supabase/functions/` para cá na migração do banco (23/12/2026).

| Função | Papel |
|---|---|
| `health/` | Health check simples |
| `send-daily-report/` | Relatório diário em PDF (por setor + fotos) por e-mail |
| `send-monthly-report/` | Relatório mensal consolidado |

Hoje essas funções **ainda rodam no Supabase Edge Functions (Deno)**, porque a
aplicação continua usando os serviços do Supabase para Auth, Storage e relatórios.
Quando a camada de autenticação/armazenamento for migrada para o servidor local,
elas devem ser portadas para Node (o banco já está local, em `database/`).

Configuração de ambiente (no Supabase atual): `RESEND_API_KEY`,
`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.
