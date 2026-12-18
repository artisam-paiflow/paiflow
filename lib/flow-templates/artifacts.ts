import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import type { FlowGraph } from "@/lib/flows/schema";
import { flowToPipeline } from "@/lib/flows/to-params";
import { assertExecutionArtifact, assertMutationArtifact } from "@/lib/stellar/execution-artifacts";
import { hasMutablePolicies } from "@/lib/flows/execution-v1";
import { contentHash } from "./content-hash";
import { TemplateArtifactsSchema, type TemplateArtifacts } from "./schema";

export { contentHash };

/** Publication requires synchronized DB artifact evidence; it never uploads or activates anything.
 * New publications pin each kind's ACTIVE registry row. */
export async function pinTemplateArtifacts(
  graph: FlowGraph,
  network: string,
  tx: Prisma.TransactionClient = db,
): Promise<TemplateArtifacts> {
  return resolveTemplateArtifacts(graph, network, tx);
}

/** `pinned` maps nodeId to the build a published version pinned: when that build
 * is still registered (active or retained, #1307) it is used for the node, so a
 * version that pinned a replaced build keeps its evidence. Otherwise the active
 * row is used, and a changed build fails the caller's digest comparison. */
async function resolveTemplateArtifacts(
  graph: FlowGraph,
  network: string,
  tx: Prisma.TransactionClient,
  pinned?: ReadonlyMap<string, string>,
): Promise<TemplateArtifacts> {
  if (network !== env().STELLAR_NETWORK)
    throw new AppError("CONFLICT", "Template network differs from this environment");
  const pipeline = flowToPipeline(graph, undefined, { forValidation: true });
  const kinds = pipeline.map((node) => node.templateKind);
  const pinnedHashes = [...new Set(pinned?.values() ?? [])];
  const [factory, rows] = await Promise.all([
    tx.factoryDeployment.findUnique({ where: { network } }),
    tx.contractTemplate.findMany({
      where:
        pinnedHashes.length > 0
          ? {
              network,
              kind: { in: kinds },
              OR: [{ active: true }, { wasmHash: { in: pinnedHashes } }],
            }
          : { network, kind: { in: kinds }, active: true },
    }),
  ]);
  if (!factory?.wasmHash)
    throw new AppError(
      "CONFLICT",
      "Factory address and WASM evidence must be synchronized before publication",
    );
  return TemplateArtifactsSchema.parse({
    version: 1,
    compilerAbi: 1,
    factoryAddress: factory.address,
    factoryWasmHash: factory.wasmHash,
    nodes: pipeline.map((node) => {
      const pinnedHash = pinned?.get(node.nodeId);
      const artifact =
        rows.find((row) => row.kind === node.templateKind && row.wasmHash === pinnedHash) ??
        // `active` is TRUE or NULL (retained), never false.
        rows.find((row) => row.kind === node.templateKind && row.active !== null);
      if (!artifact)
        throw new AppError(
          "CONFLICT",
          `No synchronized ${node.templateKind} artifact for publication`,
        );
      if (graph.fieldPolicies) {
        try {
          assertExecutionArtifact(node.templateKind, artifact.wasmHash);
          if (hasMutablePolicies(graph))
            assertMutationArtifact(node.templateKind, artifact.wasmHash);
        } catch {
          throw new AppError(
            "CONFLICT",
            "Configured artifacts do not enforce this template's policies",
          );
        }
      }
      return {
        nodeId: node.nodeId,
        templateKind: node.templateKind,
        wasmHash: artifact.wasmHash,
        abiHash: contentHash(artifact.abiJson),
        policyVersion: graph.fieldPolicies ? 1 : 0,
      };
    }),
  });
}
/** New preparations fail closed after registry/ABI cutover, never silently repin.
 * A pinned build that is still registered, active or retained alongside a newer
 * one (#1307), keeps preparing; its ABI digest, the factory and the policy
 * checks must still match exactly.
 * Already-prepared intents retain their original evidence and ordinary expiry. */
export async function assertPinnedTemplateArtifacts(
  graph: FlowGraph,
  network: string,
  rawArtifacts: unknown,
  tx: Prisma.TransactionClient = db,
) {
  const artifacts = TemplateArtifactsSchema.parse(rawArtifacts);
  const current = await resolveTemplateArtifacts(
    graph,
    network,
    tx,
    new Map(artifacts.nodes.map((node) => [node.nodeId, node.wasmHash])),
  );
  if (contentHash(current) !== contentHash(artifacts))
    throw new AppError(
      "CONFLICT",
      "Pinned template artifacts are unavailable or incompatible; publish a new version",
    );
  return artifacts;
}
