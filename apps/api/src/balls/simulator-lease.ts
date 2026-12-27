import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { serviceLeases } from "../db/schema.js";

export function createSimulatorLease() {
  const owner = randomUUID();
  const key = "demo-simulator";
  return {
    async acquire() {
      const rows = await db.insert(serviceLeases).values({
        key, owner, expiresAt: sql`clock_timestamp() + interval '15 seconds'`,
      }).onConflictDoUpdate({
        target: serviceLeases.key,
        set: { owner, expiresAt: sql`clock_timestamp() + interval '15 seconds'` },
        setWhere: sql`${serviceLeases.owner} = ${owner}::uuid or ${serviceLeases.expiresAt} <= clock_timestamp()`,
      }).returning({ owner: serviceLeases.owner });
      return rows.length > 0;
    },
    async release() {
      await db.delete(serviceLeases).where(and(eq(serviceLeases.key, key), eq(serviceLeases.owner, owner)));
    },
  };
}
