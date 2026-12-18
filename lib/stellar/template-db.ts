import { Prisma, type PrismaClient, TemplateKind } from "@prisma/client";
import { assertLegacyArtifactRegistryHash } from "./conditional-artifact-config-schema";
import { contentHash } from "@/lib/flow-templates/content-hash";
import { db } from "@/lib/prisma";

/** Registers or changes the ACTIVE build of a kind on a network: the one new
 *  deployments and new publications use. Retained builds (#1307) are never
 *  touched here; a hash already registered as one is refused. */
export async function setWasmHash(
  kind: TemplateKind,
  network: string,
  wasmHash: string,
  abiJson?: object,
  options?: { expectedCurrentHash: string },
): Promise<void> {
  assertLegacyArtifactRegistryHash(wasmHash, abiJson);
  if (
    abiJson !== undefined &&
    (abiJson === null || Array.isArray(abiJson) || Object.keys(abiJson).length === 0)
  )
    throw new Error("Empty ABI metadata cannot replace registered contract evidence");

  // Serializable admission keeps a concurrent hash change from reusing ABI
  // evidence read for a different artifact. A serialization conflict is safe to
  // retry because this transaction performs only this registry write.
  for (let attempt = 0; ; attempt++) {
    try {
      await db.$transaction(
        async (tx) => {
          const where = { active_build: { kind, network, active: true } };
          const current = await tx.contractTemplate.findUnique({ where });
          if (options && current?.wasmHash !== options.expectedCurrentHash)
            throw new Error(
              "Registry hash changed or is absent; ABI repair requires the exact existing artifact",
            );
          if (current && current.wasmHash !== wasmHash && abiJson === undefined)
            throw new Error("Changing a registered WASM hash requires its matching ABI metadata");
          if (current?.wasmHash !== wasmHash) await assertNotRetained(tx, kind, network, wasmHash);
          await tx.contractTemplate.upsert({
            where,
            update: { wasmHash, ...(abiJson !== undefined ? { abiJson } : {}) },
            create: { kind, network, wasmHash, abiJson: abiJson ?? {} },
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
      return;
    } catch (error) {
      if (
        attempt < 2 &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2034"
      )
        continue;
      throw error;
    }
  }
}

export type RegistrySwitchRow = {
  kind: TemplateKind;
  /** The new build's hash, already uploaded to the network. */
  wasmHash: string;
  /** ABI metadata extracted from the exact new build. */
  abiJson: object;
  /** The hash the row must hold now; anything else refuses the whole switch. */
  expectedCurrentHash: string;
};

export type RegistrySwitchResult = "switched" | "already-switched";

/**
 * Switches several registry rows of one network to new builds in ONE
 * transaction: either every row moves, or none does. Each row must currently
 * hold its expected hash. Re-running after a completed switch is a no-op
 * ("already-switched"); a mix of switched and unswitched rows is refused,
 * since a single transaction can never leave one. The legacy-slot guard
 * applies to every row, as in `setWasmHash`. Rows must already exist: this is
 * a switch, not a first registration.
 */
export async function switchWasmHashes(
  network: string,
  rows: RegistrySwitchRow[],
  client: Pick<PrismaClient, "$transaction"> = db,
): Promise<RegistrySwitchResult> {
  if (rows.length === 0) throw new Error("A registry switch needs at least one row");
  if (new Set(rows.map((row) => row.kind)).size !== rows.length)
    throw new Error("A registry switch names each kind once");
  for (const row of rows) {
    assertLegacyArtifactRegistryHash(row.wasmHash, row.abiJson);
    if (
      row.abiJson === null ||
      typeof row.abiJson !== "object" ||
      Array.isArray(row.abiJson) ||
      Object.keys(row.abiJson).length === 0
    )
      throw new Error("A registry switch requires the new build's ABI metadata");
    if (row.wasmHash === row.expectedCurrentHash)
      throw new Error(`${row.kind}: the new hash equals the expected current hash`);
  }

  for (let attempt = 0; ; attempt++) {
    try {
      return await client.$transaction(
        async (tx) => {
          let alreadySwitched = 0;
          for (const row of rows) {
            const current = await tx.contractTemplate.findUnique({
              where: { active_build: { kind: row.kind, network, active: true } },
            });
            if (current?.wasmHash === row.wasmHash) alreadySwitched++;
            else if (current?.wasmHash !== row.expectedCurrentHash)
              throw new Error(
                `${row.kind}@${network}: registry holds ${current?.wasmHash ?? "no row"}, ` +
                  `expected ${row.expectedCurrentHash}; nothing was switched`,
              );
          }
          if (alreadySwitched === rows.length) return "already-switched";
          if (alreadySwitched > 0)
            throw new Error("Registry rows are partly switched; refusing to continue");
          for (const row of rows) await assertNotRetained(tx, row.kind, network, row.wasmHash);
          for (const row of rows)
            await tx.contractTemplate.update({
              where: { active_build: { kind: row.kind, network, active: true } },
              data: { wasmHash: row.wasmHash, abiJson: row.abiJson },
            });
          return "switched";
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      if (
        attempt < 2 &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2034"
      )
        continue;
      throw error;
    }
  }
}

/** A build kept registered alongside the active one (#1307). */
export type RetainedBuild = {
  kind: TemplateKind;
  wasmHash: string;
  /** ABI metadata extracted from the exact build. Flow-template versions pin
   *  its digest, so it must be the representation they were published with. */
  abiJson: object;
};

export type RetainResult = "retained" | "already-retained";

/**
 * Registers replaced builds of one network again, ALONGSIDE the active builds,
 * in ONE transaction: either every row is added, or none is. New deployments
 * and new publications keep using the active row; a retained row only lets
 * flow-template versions that pinned the build keep preparing (SOW Sprint 2
 * D1, "registered alongside the existing ones"; #1307).
 *
 * Each kind must already have an active row holding a different build.
 * Re-running with the same rows is a no-op ("already-retained"); a row that
 * exists with other ABI metadata, or a mix of present and absent rows, is
 * refused. The legacy-slot guard applies as in `setWasmHash`.
 */
export async function retainWasmHashes(
  network: string,
  rows: RetainedBuild[],
  client: Pick<PrismaClient, "$transaction"> = db,
): Promise<RetainResult> {
  if (rows.length === 0) throw new Error("Retaining builds needs at least one row");
  if (new Set(rows.map((row) => `${row.kind}:${row.wasmHash}`)).size !== rows.length)
    throw new Error("Each retained build is named once");
  for (const row of rows) {
    assertLegacyArtifactRegistryHash(row.wasmHash, row.abiJson);
    if (!/^[a-f0-9]{64}$/.test(row.wasmHash))
      throw new Error(`${row.kind}: a retained build needs a 64-character lowercase hex hash`);
    if (
      row.abiJson === null ||
      typeof row.abiJson !== "object" ||
      Array.isArray(row.abiJson) ||
      Object.keys(row.abiJson).length === 0
    )
      throw new Error(`${row.kind}: a retained build requires its ABI metadata`);
  }

  for (let attempt = 0; ; attempt++) {
    try {
      return await client.$transaction(
        async (tx) => {
          let present = 0;
          for (const row of rows) {
            const active = await tx.contractTemplate.findUnique({
              where: { active_build: { kind: row.kind, network, active: true } },
            });
            if (!active)
              throw new Error(`${row.kind}@${network}: no active build; nothing was retained`);
            if (active.wasmHash === row.wasmHash)
              throw new Error(
                `${row.kind}@${network}: ${row.wasmHash} is the active build; nothing was retained`,
              );
            const existing = await tx.contractTemplate.findUnique({
              where: {
                registered_build: { kind: row.kind, network, wasmHash: row.wasmHash },
              },
            });
            if (!existing) continue;
            if (
              existing.active !== null ||
              contentHash(existing.abiJson) !== contentHash(row.abiJson)
            )
              throw new Error(
                `${row.kind}@${network}: ${row.wasmHash} is registered with other metadata; ` +
                  "nothing was retained",
              );
            present++;
          }
          if (present === rows.length) return "already-retained";
          if (present > 0)
            throw new Error("Retained builds are partly registered; refusing to continue");
          for (const row of rows)
            await tx.contractTemplate.create({
              data: {
                kind: row.kind,
                network,
                wasmHash: row.wasmHash,
                abiJson: row.abiJson,
                active: null,
              },
            });
          return "retained";
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      if (
        attempt < 2 &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2034"
      )
        continue;
      throw error;
    }
  }
}

/** The active build of a kind may never also be one of its retained builds. */
async function assertNotRetained(
  tx: Prisma.TransactionClient,
  kind: TemplateKind,
  network: string,
  wasmHash: string,
): Promise<void> {
  const retained = await tx.contractTemplate.findUnique({
    where: { registered_build: { kind, network, wasmHash } },
  });
  if (retained && retained.active === null)
    throw new Error(
      `${kind}@${network}: ${wasmHash} is registered as a retained build; ` +
        "making it active again is not supported",
    );
}

export async function setFactoryAddress(
  network: string,
  address: string,
  wasmHash?: string,
): Promise<void> {
  await db.factoryDeployment.upsert({
    where: { network },
    update: { address, ...(wasmHash !== undefined ? { wasmHash } : {}) },
    create: { network, address, wasmHash },
  });
}

export async function getWasmHashesFromDb(
  kinds: TemplateKind[],
  network: string,
): Promise<Map<TemplateKind, string>> {
  const rows = await db.contractTemplate.findMany({
    where: { network, kind: { in: kinds }, active: true },
  });
  return new Map(rows.map((r) => [r.kind, r.wasmHash]));
}

export async function getWasmHashFromDb(
  kind: TemplateKind,
  network: string,
): Promise<string | undefined> {
  const row = await db.contractTemplate.findUnique({
    where: { active_build: { kind, network, active: true } },
  });
  return row?.wasmHash;
}

export async function getFactoryAddressFromDb(network: string): Promise<string | undefined> {
  const row = await db.factoryDeployment.findUnique({ where: { network } });
  return row?.address;
}
