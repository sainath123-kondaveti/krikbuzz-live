import { eq } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { db } from "../db/client.js";
import { users } from "../db/schema.js";

const userIdSchema = z.uuid();

export async function getAuthenticatedUser(request: FastifyRequest) {
  try {
    await request.jwtVerify();
  } catch {
    return null;
  }

  if (!userIdSchema.safeParse(request.user.sub).success) return null;

  const [user] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
    })
    .from(users)
    .where(eq(users.id, request.user.sub))
    .limit(1);

  return user ?? null;
}
