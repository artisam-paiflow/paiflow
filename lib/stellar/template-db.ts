import { Prisma, type PrismaClient, TemplateKind } from "@prisma/client";
import { assertLegacyArtifactRegistryHash } from "./conditional-artifact-config-schema";
import { db } from "@/lib/prisma";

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
          const where = { kind_network: { kind, network } };
          const current = await tx.contractTemplate.findUnique({ where });
          if (options && current?.wasmHash !== options.expectedCurrentHash)
            throw new Error(
              "Registry hash changed or is absent; ABI repair requires the exact existing artifact",
            );
          if (current && current.wasmHash !== wasmHash && abiJson === undefined)
            throw new Error("Changing a registered WASM hash requires its matching ABI metadata");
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
              where: { kind_network: { kind: row.kind, network } },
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
          for (const row of rows)
            await tx.contractTemplate.update({
              where: { kind_network: { kind: row.kind, network } },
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
    where: { network, kind: { in: kinds } },
  });
  return new Map(rows.map((r) => [r.kind, r.wasmHash]));
}

export async function getWasmHashFromDb(
  kind: TemplateKind,
  network: string,
): Promise<string | undefined> {
  const row = await db.contractTemplate.findUnique({
    where: { kind_network: { kind, network } },
  });
  return row?.wasmHash;
}

export async function getFactoryAddressFromDb(network: string): Promise<string | undefined> {
  const row = await db.factoryDeployment.findUnique({ where: { network } });
  return row?.address;
}
