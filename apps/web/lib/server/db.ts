import "server-only";
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { eq, sql } from "drizzle-orm";
import { jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { createHash, randomBytes } from "node:crypto";
import type { StoredCircuit } from "@apex/shared";

/** circuits are stored as JSON (no PostGIS in v1, SPEC 3.1). */
export const circuits = pgTable("circuits", {
  id: text("id").primaryKey(),
  data: jsonb("data").$type<StoredCircuit>().notNull(),
  editTokenHash: text("edit_token_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const hasDb = () => !!process.env.DATABASE_URL;

let ready: Promise<void> | null = null;
function db() {
  const client = neon(process.env.DATABASE_URL!);
  const d = drizzle(client);
  if (!ready) {
    ready = d
      .execute(
        sql`CREATE TABLE IF NOT EXISTS circuits (id text PRIMARY KEY, data jsonb NOT NULL, edit_token_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now())`,
      )
      .then(() => undefined);
  }
  return { d, ready };
}

const hash = (t: string) => createHash("sha256").update(t).digest("hex");
const newId = () => randomBytes(6).toString("base64url");

export async function createCircuit(data: Omit<StoredCircuit, "id" | "createdAt">): Promise<{ id: string; editToken: string; circuit: StoredCircuit }> {
  const { d, ready: r } = db();
  await r;
  const id = newId();
  const editToken = randomBytes(24).toString("base64url");
  const circuit: StoredCircuit = { ...data, id, createdAt: new Date().toISOString() };
  await d.insert(circuits).values({ id, data: circuit, editTokenHash: hash(editToken) });
  return { id, editToken, circuit };
}

export async function getCircuit(id: string): Promise<StoredCircuit | null> {
  const { d, ready: r } = db();
  await r;
  const rows = await d.select().from(circuits).where(eq(circuits.id, id)).limit(1);
  return rows[0]?.data ?? null;
}

export async function updateCircuit(id: string, token: string, data: Omit<StoredCircuit, "id" | "createdAt">): Promise<StoredCircuit | "forbidden" | null> {
  const { d, ready: r } = db();
  await r;
  const rows = await d.select().from(circuits).where(eq(circuits.id, id)).limit(1);
  const row = rows[0];
  if (!row) return null;
  if (row.editTokenHash !== hash(token)) return "forbidden";
  const circuit: StoredCircuit = { ...data, id, createdAt: row.data.createdAt };
  await d.update(circuits).set({ data: circuit, updatedAt: new Date() }).where(eq(circuits.id, id));
  return circuit;
}
