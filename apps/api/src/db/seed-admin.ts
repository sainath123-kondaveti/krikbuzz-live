import "dotenv/config";
import argon2 from "argon2";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, closeDatabase } from "./client.js";
import { users } from "./schema.js";

const adminSeedSchema = z.object({
  enabled: z.literal("true"),
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().email().max(320),
  password: z.string().min(8).max(128),
});

async function seedAdmin() {
  const result = adminSeedSchema.safeParse({
    enabled: process.env.ADMIN_PROVISIONING_ENABLED,
    name: process.env.ADMIN_NAME,
    email: process.env.ADMIN_EMAIL,
    password: process.env.ADMIN_PASSWORD,
  });

  if (!result.success) {
    throw new Error(
      "Admin provisioning is disabled or its environment values are invalid."
    );
  }

  const { name, email, password } = result.data;

  const [existingUser] = await db
    .select({
      id: users.id,
      role: users.role,
    })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  if (existingUser) {
    if (existingUser.role === "admin") {
      console.info("Admin account already exists");
      return;
    }

    throw new Error(
      "That email belongs to an existing account; its role was not changed."
    );
  }

  const passwordHash = await argon2.hash(password);

  const [admin] = await db
    .insert(users)
    .values({
      name,
      email,
      passwordHash,
      role: "admin",
    })
    .onConflictDoNothing({ target: users.email })
    .returning({ id: users.id });

  if (!admin) {
    throw new Error(
      "An account with that email was created concurrently; no role was changed."
    );
  }

  console.info("Admin account provisioned");
}

try {
  await seedAdmin();
} catch (error) {
  const message =
    error instanceof Error ? error.message : "Unexpected admin provisioning error.";
  console.error(message);
  process.exitCode = 1;
} finally {
  await closeDatabase();
}