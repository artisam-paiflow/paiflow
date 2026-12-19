// Vitest global setup for the node project: make sure the scratch-database
// template exists before any worker starts (#1257). Building it here keeps the
// build out of the 10 s hook timeout.
//
// The template is kept between runs and never dropped here. It is named by a
// hash of prisma/migrations, so a later run with the same migrations reuses it
// (a check of about 40 ms), and a changed migration gets a new template.
// Dropping it at the end of a run would break a concurrent run sharing the same
// Postgres, which would then rebuild it inside a test hook. Templates for other
// hashes are not pruned for the same reason; tests/CLAUDE.md has the manual
// cleanup query.
//
// Best effort: every node-project run, even of pure unit tests, connects to the
// loopback DATABASE_URL here. With no reachable Postgres it fails fast and does
// nothing, and tests/helpers/scratch-database.ts builds the template itself if
// a test needs one. A template left by a crashed build is reused only once it
// was completely built.
import {
  adminConnection,
  ensureTemplate,
  templateName,
  withTemplateLock,
} from "@/tests/helpers/scratch-template";

function connection() {
  // Same fallback as tests/unit/setup.ts, so workers clone what was built here.
  const url = process.env.DATABASE_URL ?? "postgresql://paiflow:paiflow@localhost:5432/paiflow";
  try {
    return adminConnection(url);
  } catch {
    return undefined;
  }
}

export default async function setup() {
  const conn = connection();
  if (!conn) return;
  try {
    await withTemplateLock(conn, () => ensureTemplate(conn, templateName()));
  } catch {
    // Unreachable Postgres, or a failed migration: a test that needs the
    // template retries the build and reports the real error.
  }
}
