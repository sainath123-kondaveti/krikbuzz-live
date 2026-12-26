import { asc } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { db } from "../db/client.js";
import { matches } from "../db/schema.js";

const matchesRoutes: FastifyPluginAsync = async (app) => {
  app.get("/matches", async () => {
    return db
      .select({
        id: matches.id,
        homeTeam: matches.homeTeam,
        awayTeam: matches.awayTeam,
        status: matches.status,
      })
      .from(matches)
      .orderBy(asc(matches.id));
  });
};

export default matchesRoutes;