import Fastify from "fastify";
import cors from "@fastify/cors";
import "dotenv/config";
import { sql } from "drizzle-orm";
import { db, closeDatabase } from "./db/client.js";
import matchesRoutes from "./routes/matches.js";
import { createDemoSimulator } from "./balls/demo-simulator.js";
import websocket from "@fastify/websocket";
import jwt from "@fastify/jwt";
import authRoutes from "./routes/auth.js";
import liveRoutes from "./routes/live.js";
import predictionsRoutes from "./routes/predictions.js";
import chatRoutes from "./routes/chat.js";
import askRoutes from "./routes/ask.js";
import pushRoutes from "./routes/push.js";
import { createWicketPushWorker } from "./push/worker.js";
import { createCommentaryWorker } from "./commentary/worker.js";
import { getServerConfig, isAllowedOrigin } from "./config.js";
import { getAiConfig } from "./ai/config.js";
import { createGroqQuota } from "./ai/quota-store.js";

const config = getServerConfig();
const aiConfig = getAiConfig();
const aiQuota = aiConfig.provider === "groq" ? createGroqQuota(aiConfig.model) : undefined;
if (process.env.NODE_ENV === "production" && !getAiConfig().apiKey?.trim()) {
  throw new Error("The configured AI provider API key is required for production AI features");
}

const app = Fastify({
  logger: true,
});

const demoSimulator = createDemoSimulator(app.log);
const commentaryWorker = createCommentaryWorker(app.log, { config: aiConfig, quota: aiQuota });
const pushWorker = createWicketPushWorker(app.log);

app.addHook("onClose", async () => {
  await Promise.all([demoSimulator.stop(), commentaryWorker.stop(), pushWorker.stop()]);
  await closeDatabase();
});

app.register(websocket, {
  options: { maxPayload: 1_024 },
});

const jwtSecret = process.env.JWT_SECRET;

if (!jwtSecret || jwtSecret.length < 32) {
  throw new Error("JWT_SECRET must be at least 32 characters");
}
app.register(jwt, {
  secret: jwtSecret,
  sign: {
    expiresIn: "1h",
  },
});

app.register(cors, {
  origin: (origin, callback) => callback(null, isAllowedOrigin(origin, config.webOrigins)),
  exposedHeaders: ["Retry-After"],
});

// CORS does not protect WebSocket upgrades. Check their Origin separately.
app.addHook("onRequest", async (request, reply) => {
  if (request.headers.upgrade?.toLowerCase() === "websocket" &&
    !isAllowedOrigin(request.headers.origin, config.webOrigins)) {
    return reply.code(403).send({ error: "Origin not allowed" });
  }
});

app.register(authRoutes, { prefix: "/api/auth" });
app.register(predictionsRoutes, { prefix: "/api" });
app.register(chatRoutes, { prefix: "/api", quota: aiQuota });
app.register(askRoutes, { prefix: "/api", quota: aiQuota });
app.register(pushRoutes, { prefix: "/api" });
app.register(liveRoutes);

app.get("/api/health", async () => {
  return { status: "ok" };
});

app.register(matchesRoutes, { prefix: "/api", simulator: demoSimulator });

const start = async () => {
  try {
    await db.execute(sql`select 1`);
    app.log.info("Database connection established");

    await app.listen({ host: config.host, port: config.port });
    commentaryWorker.start();
    pushWorker.start();
    demoSimulator.start();
  } catch (error) {
    app.log.error(error);
    await closeDatabase();
    process.exitCode = 1;
  }
};

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void app.close().catch(() => {
      process.exitCode = 1;
    });
  });
}

void start();
