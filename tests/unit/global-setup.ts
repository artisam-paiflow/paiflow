// Vitest global setup for the node project: migrate the scratch-database
// template once per run, before any worker starts, and drop it afterwards
// (#1257). Running here keeps the build out of the 10 s hook timeout.
//
// Best effort: with no reachable loopback Postgres (a run of pure unit tests),
// it does nothing, and tests/helpers/scratch-database.ts builds the template
// itself if a test needs one. A template left by a crashed run is reused only
// if its migrations hash matches, and only once it was completely built.
import {
  adminConnection,
  dropTemplate,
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
  const template = templateName();
  try {
    await withTemplateLock(conn, () => ensureTemplate(conn, template));
  } catch {
    // Unreachable Postgres, or a failed migration: a test that needs the
    // template retries the build and reports the real error.
  }
  return async () => {
    try {
      await withTemplateLock(conn, () => dropTemplate(conn, template));
    } catch {
      // Nothing to clean up without a reachable server.
    }
  };
}
