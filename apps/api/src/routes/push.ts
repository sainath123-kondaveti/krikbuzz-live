import { and, eq } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { getAuthenticatedUser } from "../auth/require-user.js";
import { db } from "../db/client.js";
import { matches, pushSubscriptions } from "../db/schema.js";
import { getPushConfig, isAllowedPushEndpoint } from "../push/config.js";

const endpoint = z.string().max(2048).refine(isAllowedPushEndpoint);
const subscription = z.object({ endpoint, keys: z.object({
  p256dh: z.string().regex(/^[A-Za-z0-9_-]+$/).refine((s) => Buffer.from(s, "base64url").length === 65),
  auth: z.string().regex(/^[A-Za-z0-9_-]+$/).refine((s) => Buffer.from(s, "base64url").length === 16),
}) });
const matchParams = z.object({ id: z.string().trim().min(1).max(100) });
const pushRoutes: FastifyPluginAsync = async (app) => {
  app.get("/push/key", async (_request, reply) => {
    const config = getPushConfig();
    return config ? { publicKey: config.publicKey } : reply.code(503).send({ error: "PUSH_UNAVAILABLE" });
  });
  for (const action of ["subscribe", "status", "unsubscribe"] as const) {
    app.post<{ Params: { id: string } }>(`/matches/:id/push/${action}`, { bodyLimit: 4096 }, async (request, reply) => {
      const user = await getAuthenticatedUser(request);
      if (!user) return reply.code(401).send({ error: "UNAUTHORIZED" });
      const params = matchParams.safeParse(request.params);
      const body = action === "subscribe" ? subscription.safeParse(request.body) : z.object({ endpoint }).safeParse(request.body);
      if (!params.success || !body.success) return reply.code(400).send({ error: "INVALID_SUBSCRIPTION" });
      const scope = and(eq(pushSubscriptions.userId, user.id), eq(pushSubscriptions.matchId, params.data.id),
        eq(pushSubscriptions.endpoint, body.data.endpoint));
      if (action === "status") {
        const [row] = await db.select({ id: pushSubscriptions.id }).from(pushSubscriptions).where(scope).limit(1);
        return { subscribed: Boolean(row) };
      }
      if (action === "unsubscribe") {
        await db.delete(pushSubscriptions).where(scope);
        return { subscribed: false };
      }
      if (!getPushConfig()) return reply.code(503).send({ error: "PUSH_UNAVAILABLE" });
      const [match] = await db.select({ id: matches.id }).from(matches).where(eq(matches.id, params.data.id)).limit(1);
      if (!match) return reply.code(404).send({ error: "MATCH_NOT_FOUND" });
      const data = subscription.parse(request.body);
      await db.insert(pushSubscriptions).values({ userId: user.id, matchId: match.id, endpoint: data.endpoint,
        p256dh: data.keys.p256dh, auth: data.keys.auth }).onConflictDoNothing();
      const [owned] = await db.select({ id: pushSubscriptions.id }).from(pushSubscriptions).where(scope).limit(1);
      if (!owned) return reply.code(409).send({ error: "SUBSCRIPTION_OWNED_BY_ANOTHER_ACCOUNT" });
      return { subscribed: true };
    });
  }
};
export default pushRoutes;
