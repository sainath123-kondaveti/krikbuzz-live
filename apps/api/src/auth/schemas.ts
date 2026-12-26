import { z } from "zod";

const emailSchema = z.string().trim().toLowerCase().email().max(320);

export const signupBodySchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    email: emailSchema,
    password: z.string().min(8).max(128),
  })
  .strict();

export const loginBodySchema = z
  .object({
    email: emailSchema,
    password: z.string().min(1).max(128),
  })
  .strict();