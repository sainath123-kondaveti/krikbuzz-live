import { z } from "zod";

const environmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().trim().min(1).default("127.0.0.1"),
  WEB_ORIGINS: z.string().optional(),
});

export function getServerConfig(env: NodeJS.ProcessEnv = process.env) {
  const config = environmentSchema.parse(env);
  const rawOrigins = config.WEB_ORIGINS?.split(",").map((origin) => origin.trim()).filter(Boolean)
    ?? (config.NODE_ENV === "production" ? [] : [
      "http://localhost:3000", "http://localhost:3001",
      "http://127.0.0.1:3000", "http://127.0.0.1:3001",
    ]);
  if (rawOrigins.length === 0) throw new Error("WEB_ORIGINS must contain at least one origin");
  const webOrigins = [...new Set(rawOrigins.map((origin) => {
    const url = new URL(origin);
    if (!["http:", "https:"].includes(url.protocol) || url.origin !== origin ||
      (config.NODE_ENV === "production" && url.protocol !== "https:")) {
      throw new Error("WEB_ORIGINS must contain exact HTTP(S) origins, using HTTPS in production");
    }
    return url.origin;
  }))];
  return { port: config.PORT, host: config.HOST, webOrigins };
}

// Non-browser clients may omit Origin. Browser origins must match exactly.
export function isAllowedOrigin(origin: string | undefined, allowed: readonly string[]) {
  return origin === undefined || allowed.includes(origin);
}
