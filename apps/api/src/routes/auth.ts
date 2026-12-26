import argon2 from "argon2";
import { eq } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { loginBodySchema, signupBodySchema } from "../auth/schemas.js";
import { db } from "../db/client.js";
import { users } from "../db/schema.js";
import { getAuthenticatedUser } from "../auth/require-user.js";

const authRoutes: FastifyPluginAsync = async (app) => {
  app.addHook("onRequest", async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
  });
  app.post("/signup", async (request, reply) => {
    const result = signupBodySchema.safeParse(request.body);

    if (!result.success) {
      return reply.code(400).send({
        error: "Invalid request",
        details: result.error.issues.map((issue) => ({
          field: issue.path.join("."),
          message: issue.message,
        })),
      });
    }

    const { name, email, password } = result.data;
    const passwordHash = await argon2.hash(password);

    const [user] = await db
      .insert(users)
      .values({ name, email, passwordHash })
      .onConflictDoNothing({ target: users.email })
      .returning({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
      });

    if (!user) {
      return reply.code(409).send({
        error: "An account with this email already exists.",
      });
    }

    const token = app.jwt.sign({ sub: user.id });

    return reply.code(201).send({ token, user });
  });

  app.post("/login", async (request, reply) => {
    const result = loginBodySchema.safeParse(request.body);

    if (!result.success) {
      return reply.code(400).send({
        error: "Invalid request",
        details: result.error.issues.map((issue) => ({
          field: issue.path.join("."),
          message: issue.message,
        })),
      });
    }

    const { email, password } = result.data;

    const [user] = await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        passwordHash: users.passwordHash,
      })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (!user || !(await argon2.verify(user.passwordHash, password))) {
      return reply.code(401).send({
        error: "Invalid email or password.",
      });
    }

    const token = app.jwt.sign({ sub: user.id });

    return reply.code(200).send({
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    });
  });

  app.get("/me", async (request, reply) => {
    const user = await getAuthenticatedUser(request);

    if (!user) {
      return reply.code(401).send({
        error: "Unauthorized",
      });
    }

    return reply.code(200).send({ user });
  });

};

export default authRoutes;
