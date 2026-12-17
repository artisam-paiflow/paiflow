// A migrated template database that scratch databases are cloned from (#1257).
//
// Running `prisma migrate deploy` for every scratch database cost 1.2 s alone
// and 20 s or more under load, inside 10 s hooks. Cloning a template that was
// migrated once takes tens of milliseconds and yields the same database.
//
// Plain Node and psql only, with no `@/lib` or Prisma client import: vitest's
// global setup runs this in the main process, where constructing a Prisma
// client would load `.env` into the environment every worker inherits.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];
// pg_advisory_lock key serializing template builds, clones and drops across
// workers and concurrent runs. Any constant works; locks taken in the
// `postgres` maintenance database share one key space.
const LOCK_KEY = 1_257_000_001;
const MIGRATIONS_DIR = resolve("prisma/migrations");

/** Admin access to the maintenance database of a loopback test server. */
export type AdminConnection = { url: URL; args: string[]; env: NodeJS.ProcessEnv };

export function adminConnection(databaseUrl: string): AdminConnection {
  const url = new URL(databaseUrl);
  if (!LOOPBACK.includes(url.hostname))
    throw new Error("Scratch database tests require loopback PostgreSQL in test mode");
  const args = [
    "-h",
    url.hostname,
    "-p",
    url.port || "5432",
    "-U",
    decodeURIComponent(url.username),
    "-d",
    "postgres",
    "-X",
    "-q",
    "-t",
    "-A",
    "-v",
    "ON_ERROR_STOP=1",
  ];
  return { url, args, env: { ...process.env, PGPASSWORD: decodeURIComponent(url.password) } };
}

export function psql(conn: AdminConnection, statement: string): string {
  return execFileSync("psql", [...conn.args, "-c", statement], {
    env: conn.env,
    stdio: "pipe",
    encoding: "utf8",
  }).trim();
}

/** Connection URL for another database on the same server. */
export function databaseUrl(conn: AdminConnection, name: string): string {
  const url = new URL(conn.url);
  url.pathname = `/${name}`;
  url.searchParams.set("schema", "public");
  return url.toString();
}

/** Named by a hash of every file under prisma/migrations, so a template left by
 * an earlier run is reused only when it was built from the same migrations. */
export function templateName(): string {
  const hash = createHash("sha256");
  const files = readdirSync(MIGRATIONS_DIR, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
  for (const file of files) {
    hash.update(file.slice(MIGRATIONS_DIR.length)).update("\0");
    hash.update(readFileSync(file)).update("\0");
  }
  return `qa_template_${hash.digest("hex").slice(0, 24)}`;
}

/** Runs `fn` holding a session-level advisory lock. A psql child holds the
 * session, so the lock is released when it exits, including after a crash. */
export async function withTemplateLock<T>(conn: AdminConnection, fn: () => T): Promise<T> {
  const holder = spawn("psql", conn.args, { env: conn.env, stdio: ["pipe", "pipe", "pipe"] });
  let stderr = "";
  holder.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
  const exited = new Promise<number | null>((done) => holder.on("close", done));
  const locked = new Promise<void>((done, fail) => {
    let stdout = "";
    holder.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
      if (stdout.includes("locked")) done();
    });
    holder.on("error", fail);
    void exited.then((code) =>
      fail(new Error(`psql lock holder exited with ${code}: ${stderr.trim()}`)),
    );
  });
  holder.stdin.write(`SELECT 'locked' FROM pg_advisory_lock(${LOCK_KEY});\n`);
  try {
    await locked;
    return fn();
  } finally {
    holder.stdin.end();
    await exited;
  }
}

/** Builds the template unless a complete one exists. Call with the lock held.
 * Completion is marked by IS_TEMPLATE, set only after every migration applied,
 * so a half-built database left by a crash is dropped and rebuilt. */
export function ensureTemplate(conn: AdminConnection, name: string): boolean {
  const state = psql(conn, `SELECT datistemplate FROM pg_database WHERE datname = '${name}'`);
  if (state === "t") return false;
  if (state === "f") psql(conn, `DROP DATABASE "${name}" WITH (FORCE)`);
  psql(conn, `CREATE DATABASE "${name}"`);
  try {
    execFileSync(
      process.execPath,
      [resolve("node_modules/prisma/build/index.js"), "migrate", "deploy"],
      {
        env: { ...conn.env, DATABASE_URL: databaseUrl(conn, name) },
        stdio: "pipe",
        timeout: 120000,
      },
    );
    // Refusing connections keeps the template cloneable: CREATE DATABASE …
    // TEMPLATE fails while any other session is connected to the source.
    psql(conn, `ALTER DATABASE "${name}" WITH IS_TEMPLATE true ALLOW_CONNECTIONS false`);
  } catch (error) {
    try {
      dropTemplate(conn, name);
    } catch {
      // Keep the migrate error: it is the one worth reporting. A half-built
      // database left behind is dropped and rebuilt by the next call.
    }
    throw error;
  }
  return true;
}

/** Call with the lock held. */
export function dropTemplate(conn: AdminConnection, name: string): void {
  if (!psql(conn, `SELECT 1 FROM pg_database WHERE datname = '${name}'`)) return;
  psql(conn, `ALTER DATABASE "${name}" WITH IS_TEMPLATE false`);
  psql(conn, `DROP DATABASE "${name}" WITH (FORCE)`);
}
