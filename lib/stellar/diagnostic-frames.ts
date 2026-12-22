import "server-only";
import { StrKey, type xdr } from "@stellar/stellar-sdk";

/**
 * Render diagnostic events in the text shape `translateSorobanError` reads from
 * a simulation dump (`contract:C…, topics:[error, Error(Contract, #N)]`),
 * newest first as that dump is. The RPC returns them in emission order, and
 * the originating frame is emitted first, so the array is reversed.
 */
export function renderDiagnostics(events: xdr.DiagnosticEvent[]): string {
  const lines: string[] = [];
  for (const d of [...events].reverse()) {
    const ev = d.event();
    const id = ev.contractId();
    if (!id) continue;
    const topics = ev.body().v0().topics();
    const err = topics[1];
    if (topics[0]?.switch().name !== "scvSymbol" || topics[0].sym().toString() !== "error") {
      continue;
    }
    if (err?.switch().name !== "scvError" || err.error().switch().name !== "sceContract") continue;
    const contract = StrKey.encodeContract(Buffer.from(id as unknown as Uint8Array));
    lines.push(
      `contract:${contract}, topics:[error, Error(Contract, #${err.error().contractCode()})]`,
    );
  }
  return lines.join("\n");
}
