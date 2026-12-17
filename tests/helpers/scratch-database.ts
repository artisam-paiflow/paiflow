import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { env } from "@/lib/env";
import {
  adminConnection,
  databaseUrl,
  ensureTemplate,
  psql,
  templateName,
  withTemplateLock,
} from "@/tests/helpers/scratch-template";

/** Real concurrency needs committed rows. Keep immutable financial fixtures intact
 * and destroy only a new, process-owned database, never tables in the caller DB.
 * Each database is a clone of a template migrated once per migrations hash and
 * kept between runs (#1257); the vitest global setup usually builds it, and
 * `start()` builds it if not. */
export function scratchDatabase() {
  if (env().NODE_ENV !== "test")
    throw new Error("Scratch database tests require loopback PostgreSQL in test mode");
  const conn = adminConnection(env().DATABASE_URL);
  const name = `qa_instances_${process.pid}_${randomUUID().replaceAll("-", "")}`;
  let created = false;
  let client: PrismaClient | undefined;
  return {
    async start() {
      const template = templateName();
      // Clone under the lock too: it is cheap, and no build or drop can then
      // touch the template mid-clone.
      await withTemplateLock(conn, () => {
        ensureTemplate(conn, template);
        psql(conn, `CREATE DATABASE "${name}" TEMPLATE "${template}"`);
      });
      created = true;
      client = new PrismaClient({ datasourceUrl: databaseUrl(conn, name) });
      return client;
    },
    async stop() {
      await client?.$disconnect();
      if (created) psql(conn, `DROP DATABASE "${name}" WITH (FORCE)`);
    },
  };
}
