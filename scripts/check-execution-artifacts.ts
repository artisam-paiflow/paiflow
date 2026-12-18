/** Read-only local build verification; never uploads or changes registry/env values.
 *
 * Usage: check-execution-artifacts.ts [--execution-only] [--kind=KIND] [--dir=PATH]
 * - default: each build must be a reviewed mutation-v1 build (the pin or an
 *   additional reviewed build); --execution-only: the execution-only pin.
 * - --kind: check one kind (DEPOSIT_TRIGGER, PAYER or SPLITTER).
 * - --dir: the release directory (default contracts/target/wasm32v1-none/release),
 *   e.g. a recipe build's own --target-dir plus /wasm32v1-none/release. */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { acceptedHashes, ARTIFACT_FILENAMES, parseCheckArgs } from "./execution-artifact-check";

async function main() {
  const { executionOnly, kinds, dir } = parseCheckArgs(process.argv.slice(2));
  for (const kind of kinds) {
    const bytes = await readFile(resolve(dir, `${ARTIFACT_FILENAMES[kind]}.wasm`));
    const actual = createHash("sha256").update(bytes).digest("hex");
    if (!acceptedHashes(kind, executionOnly).includes(actual))
      throw new Error(`${kind} local WASM differs from reviewed execution manifest`);
    process.stdout.write(`${kind}: ${actual} (${bytes.length} bytes)\n`);
  }
}
void main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? error.message : "Artifact verification failed"}\n`,
  );
  process.exitCode = 1;
});
