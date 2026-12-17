import { Pool } from "pg";

const globalForPg = globalThis;

function getPool() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not configured");
  }
  if (!globalForPg.masterbotPgPool) {
    globalForPg.masterbotPgPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false },
      max: 5,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 10000
    });
  }
  return globalForPg.masterbotPgPool;
}

export async function query(text, params = []) {
  return getPool().query(text, params);
}

export async function checkDatabase() {
  const result = await query("SELECT current_database() AS database, NOW() AS server_time");
  return result.rows[0];
}
