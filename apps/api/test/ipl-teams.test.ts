import assert from "node:assert/strict";
import test from "node:test";
import { demoTeams, getDemoPlayers } from "../src/balls/ipl-teams.js";

test("IPL demo uses opposing teams and rotates bowlers by over", () => {
  assert.equal(demoTeams.csk.batters.length, 11);
  assert.equal(demoTeams.rcb.batters.length, 11);
  for (const team of [demoTeams.csk, demoTeams.rcb]) {
    assert.equal(new Set(team.batters).size, 11);
    assert.ok(team.bowlers.every((name) => (team.batters as readonly string[]).includes(name)));
  }
  assert.deepEqual(getDemoPlayers(1, 0, 1), { batter: "Ruturaj Gaikwad", bowler: "Bhuvneshwar Kumar" });
  assert.deepEqual(getDemoPlayers(2, 0, 1), { batter: "Virat Kohli", bowler: "Anshul Kamboj" });
  assert.notEqual(getDemoPlayers(1, 0, 1).bowler, getDemoPlayers(1, 0, 2).bowler);
  assert.equal(getDemoPlayers(2, 1, 2).batter, "Phil Salt");
});
