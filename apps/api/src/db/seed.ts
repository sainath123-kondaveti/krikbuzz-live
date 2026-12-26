import "dotenv/config";
import { db, closeDatabase } from "./client.js";
import { matches } from "./schema.js";
import { demoTeams } from "../balls/ipl-teams.js";

try {
  await db
    .insert(matches)
    .values({
      id: "demo",
      homeTeam: demoTeams.csk.name,
      awayTeam: demoTeams.rcb.name,
      status: "scheduled",
    })
    .onConflictDoNothing({ target: matches.id });

  console.info("Demo match is available");
} finally {
  await closeDatabase();
}
