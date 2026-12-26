import "dotenv/config";
import { db, closeDatabase } from "./client.js";
import { matches } from "./schema.js";

try {
  await db
    .insert(matches)
    .values({
      id: "demo",
      homeTeam: "North Stars",
      awayTeam: "Coastal Kings",
      status: "scheduled",
    })
    .onConflictDoNothing({ target: matches.id });

  console.info("Demo match is available");
} finally {
  await closeDatabase();
}