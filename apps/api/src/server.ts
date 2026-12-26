import Fastify from "fastify";
import cors from "@fastify/cors";
import "dotenv/config";
import { sql } from "drizzle-orm";
import { db, closeDatabase } from "./db/client.js";
import matchesRoutes from "./routes/matches.js";
import jwt from "@fastify/jwt";
import authRoutes from "./routes/auth.js";

const app = Fastify({
  logger: true,
});

const jwtSecret = process.env.JWT_SECRET;

if (!jwtSecret || jwtSecret.length < 32) {
  throw new Error("JWT_SECRET must be at least 32 characters in apps/api/.env");
}
app.register(jwt, {
  secret: jwtSecret,
  sign: {
    expiresIn: "1h",
  },
});

app.register(cors, {
  origin: ["http://localhost:3000", "http://localhost:3001"],
});

app.register(authRoutes, { prefix: "/api/auth" });

app.get("/api/health", async () => {
  return { status: "ok" };
});

app.register(matchesRoutes, { prefix: "/api" });

const start = async () => {
  try {
    await db.execute(sql`select 1`);
    app.log.info("Database connection established");

    await app.listen({ host: "127.0.0.1", port: 4000 });
  } catch (error) {
    app.log.error(error);
    await closeDatabase();
    process.exitCode = 1;
  }
};

void start();