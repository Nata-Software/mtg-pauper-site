#!/usr/bin/env node
/**
 * Restore the players melee never saw at a Trios Open.
 *
 * A Trios event registers one player per team, so the scrape brings back 9 rows
 * for 27 players: the other two score nothing, and the stage cannot be counted
 * towards the ranking without wronging them. This script reads the confirmed
 * rosters and writes an MplResult for each team-mate we can identify, carrying
 * the team's own rank and points.
 *
 * Additive and idempotent: it only inserts rows that are missing, so running it
 * twice is a no-op. It is deliberately NOT folded into the import, because
 * importing a stage REPLACES that stage's rows -- re-run this afterwards.
 *
 *   DATABASE_URL="$PROD" node scripts/apply-trios-roster.mjs            # dry run
 *   DATABASE_URL="$PROD" node scripts/apply-trios-roster.mjs --apply
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import pg from "pg";
import "dotenv/config";

const here = dirname(fileURLToPath(import.meta.url));
const apply = process.argv.includes("--apply");
const roster = JSON.parse(
  fs.readFileSync(join(here, "mpl-data", "trios-roster.json"), "utf8"),
);

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();

const { rows: stages } = await client.query(
  `SELECT id, name FROM "MplStage" WHERE season=$1 AND kind='open' AND ordinal=$2`,
  [roster.season, roster.ordinal],
);
if (!stages.length) {
  console.error(`No stage ${roster.ordinal} in season ${roster.season}.`);
  process.exit(1);
}
const stage = stages[0];

const { rows: results } = await client.query(
  `SELECT username, player, rank, record, points FROM "MplResult" WHERE "stageId"=$1`,
  [stage.id],
);
const byUsername = new Map(results.map((r) => [r.username, r]));

const planned = [];
const unresolved = [];
for (const team of roster.teams) {
  const captain = byUsername.get(team.b);
  if (!captain) {
    console.error(`!! "${team.b}" is not in the ${roster.ordinal}º standings — roster out of date?`);
    process.exit(1);
  }
  for (const slot of ["a", "c"]) {
    const mate = team[slot];
    if (!mate.handle) {
      unresolved.push({ player: mate.name, team: team.b, points: captain.points });
      continue;
    }
    if (byUsername.has(mate.handle)) continue; // already there
    planned.push({ username: mate.handle, player: mate.name, rank: captain.rank, record: captain.record, points: captain.points });
  }
}

console.log(stage.name);
console.log(`  teams: ${roster.teams.length} | rows already present: ${results.length}`);
if (planned.length) console.table(planned);
else console.log("  nothing to add — every known team-mate already has a row.");
if (unresolved.length) {
  console.log(`\n  ${unresolved.length} team-mate(s) have no melee handle on file, so they cannot be scored.`);
  console.log("  Add their handle to scripts/mpl-data/trios-roster.json and re-run:");
  console.table(unresolved);
}

if (!apply) {
  console.log("\nDRY RUN — nothing written. Re-run with --apply.");
} else {
  for (const p of planned) {
    await client.query(
      `INSERT INTO "MplResult" ("stageId",username,player,rank,record,points) VALUES ($1,$2,$3,$4,$5,$6)`,
      [stage.id, p.username, p.player, p.rank, p.record, p.points],
    );
  }
  // Importing a team event sets countsForRanking=false, because a Trios stage
  // with only its captains scored would be unfair to the other two thirds of
  // every team. Once the roster is in, it is scoreable -- so the same re-run
  // that repairs the rows after a re-import also puts the stage back in.
  const { rowCount } = await client.query(
    `UPDATE "MplStage" SET "countsForRanking"=true WHERE id=$1 AND "countsForRanking"=false`,
    [stage.id],
  );
  console.log(`\nadded ${planned.length} result rows ✅`);
  if (rowCount) console.log("stage now counts towards the Opens ranking ✅");
  if (unresolved.length)
    console.log(`\n!! ${unresolved.length} team-mate(s) still score nothing — see the table above.`);
}
await client.end();
