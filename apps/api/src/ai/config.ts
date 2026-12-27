import { z } from "zod";

const aiConfigSchema = z.object({
  provider: z.enum(["openai", "groq"]).default("openai"),
  apiKey: z.string().optional(),
  model: z.string().trim().min(1).default("gpt-4.1-mini"),
  timeoutMs: z.coerce.number().int().min(100).max(60_000).default(8_000),
  maxAttempts: z.coerce.number().int().min(1).max(5).default(3),
});

export function getAiConfig() {
  const provider = process.env.AI_PROVIDER ?? "openai";
  return aiConfigSchema.parse({
    provider,
    apiKey: provider === "groq" ? process.env.GROQ_API_KEY : process.env.OPENAI_API_KEY,
    model: process.env.AI_MODEL ?? (provider === "groq" ? "openai/gpt-oss-20b" : undefined),
    timeoutMs: process.env.AI_TIMEOUT_MS,
    maxAttempts: process.env.AI_MAX_ATTEMPTS,
  });
}
