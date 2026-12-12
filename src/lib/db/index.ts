import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema";

/**
 * The connection to the history store. DATABASE_URL is any Postgres: Neon,
 * Supabase, Vercel Postgres, RDS, or a local one. Tables are created on first
 * use. Without DATABASE_URL every function in db/ quietly does nothing.
 */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

let current: { db: Db; ready: Promise<void> } | null = null;
let override: Db | null = null;

export const dbConfigured = (env: Record<string, string | undefined> = process.env) => override !== null || !!env.DATABASE_URL?.trim();

async function migrate(db: Db) {
  for (const statement of schema.CREATE_SQL.split(";").map((s) => s.trim()).filter(Boolean)) {
    await db.execute(sql.raw(statement));
  }
}

/** The database, ready to use, or null when none is configured. */
export async function getDb(env: Record<string, string | undefined> = process.env): Promise<Db | null> {
  if (override) return override;
  const url = env.DATABASE_URL?.trim();
  if (!url) return null;
  if (!current) {
    // A small pool: serverless functions open many short-lived connections.
    const client = postgres(url, { max: 3, idle_timeout: 20, prepare: false });
    const db = drizzle(client, { schema }) as unknown as Db;
    current = { db, ready: migrate(db) };
    current.ready.catch(() => {
      current = null;
    });
  }
  await current.ready;
  return current.db;
}

/** For tests: use this database (an in-memory PGlite) instead of DATABASE_URL. */
export async function useDbForTests(db: Db | null): Promise<void> {
  override = db;
  if (db) await migrate(db);
}

export { schema };
