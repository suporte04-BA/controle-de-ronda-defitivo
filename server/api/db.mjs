import "../env.mjs";
import pg from "pg";

const { Pool } = pg;

// Conexão com o PostgreSQL local (database/). Pode ser sobrescrita por DATABASE_URL.
export const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL ||
    "postgresql://postgres:postgres@127.0.0.1:5434/inventario_db",
  max: Number(process.env.DB_POOL_MAX || 10),
});

pool.on("error", (err) => console.error("[db] pool error:", err.message));
