/** The only builds a protected swap payment may run on: Sprint 2 D1's trigger and
 * swapper, and the payer they were accepted with. Deliberately apart from
 * `execution-artifacts.ts`: "enforces execution v1 / guarded mutation v1" does not
 * mean "safe for a protected swap". A contract cannot inspect another contract's
 * code, so Paiflow compares these with the executables it reads from the ledger
 * (docs/design/2026-12-21-verified-swap-payments.md, "The trusted builds"). */
export const PROTECTED_SWAP_WASM_HASHES = {
  trigger: "9404daa608b8002cbe5c32413f92ec2efa71c44bf3d631190c672b5eaeec98cf",
  swapper: "0d39bd89386a82702baf59eb44dd0c2cf72e518a5c16e94ef3e15ff1ff4be78e",
  payer: "dcfc03ef0b4f608148313059c531e034ae43d3c2b6ae6149f9766e341c887318",
} as const;
