# Protected swap rollout: upload two builds, switch two registry rows

Runbook for rolling out the protected-swap deposit trigger and swapper (Instawards Sprint 2,
Deliverable 1; design:
[`design/2026-12-17-protected-swap-entry-point.md`](design/2026-12-17-protected-swap-entry-point.md);
issues #1281, #1282). **Testnet only** today ([CLAUDE.md §7.5](../CLAUDE.md#75-networks)).
Every step that touches the network, a deployed environment or its database needs the
owner's go-ahead at the time.

## Why not the usual tools

- `pnpm contracts:update-hashes` writes **every** kind and the factory address from
  `.env.local`, and looks for `paiflow_deposit_trigger.wasm` while the crate builds
  `deposit_trigger.wasm` (`scripts/registry-abi.ts`).
- `pnpm contracts:upload` uploads every built `.wasm` whose hash differs from `.env.local`,
  and switches each registry row as soon as its upload lands.
- `setWasmHash` writes one row per transaction, so it cannot switch two rows atomically.

So this rollout uses two narrow tools:

| Command                          | Does                                                                                                                                                               | Never                                                                                 |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| `pnpm contracts:upload-only`     | Uploads exactly the named `.wasm` files (skips code already on the network) and extends each to the maximum TTL; prints hashes, sizes and transactions             | Writes the registry, the database, `.env.local` or files                              |
| `pnpm contracts:switch-registry` | Switches the DEPOSIT_TRIGGER and SWAPPER rows of one network in **one** transaction, only if each holds the expected current hash; dry run unless `--apply`        | Creates rows, touches other kinds, writes env files                                   |
| `pnpm contracts:retain-registry` | One-time (#1307): registers the two builds the switch replaced again, as **retained** rows alongside the active ones, in one transaction; dry run unless `--apply` | Changes an active row, makes a retained build active, writes env files or the network |

`contracts:switch-registry` also refuses: a file not named `deposit_trigger.wasm` /
`paiflow_swapper.wasm`; a build that does not export `execute_swap_v1` /
`execute_step_protected`; a conditional-v2 build (the legacy-slot guard); a build whose code
is not on the network; and a registry where only one of the two rows is already switched.
Re-running it after a completed switch reports `already-switched` and writes nothing.

## Steps

1. **Build once**, from the merged commit, with the recorded recipe
   ([`soroban-smart-contracts.md` §4.2](soroban-smart-contracts.md#reproducible-builds)), into
   an empty target directory. Record the two hashes and sizes; they must equal the hash the
   app trusts (#1280).

   ```bash
   cd contracts && cargo build --locked --release --target wasm32v1-none --target-dir <empty dir>
   ```

   The builds land in `<empty dir>/wasm32v1-none/release/`; below, `<out>` stands for that
   directory.

2. **Release the app that trusts the new trigger hash** (#1280) to the environment first.
   Without it, new execution-v1 Pay/Split deploys fail once the DEPOSIT_TRIGGER row
   switches. From then on, never roll the app back below this release.
3. **Upload only the two files**, after a dry run (`UPLOADER_SECRET` = a funded account on
   the network; read from the shell first):

   ```bash
   pnpm contracts:upload-only --network=testnet --dry-run <out>/deposit_trigger.wasm <out>/paiflow_swapper.wasm
   pnpm contracts:upload-only --network=testnet <out>/deposit_trigger.wasm <out>/paiflow_swapper.wasm
   ```

   Check that each printed hash equals step 1's and that each TTL is `extended` or
   `already-max`. A failed extension prints the `pnpm contracts:extend-ttl --hash=…` retry.

4. **Switch the two rows**: dry run, then apply, with `DATABASE_URL` naming the target
   environment's database and the current hashes taken from that registry:

   ```bash
   pnpm contracts:switch-registry --network=testnet \
     --trigger=<out>/deposit_trigger.wasm --expect-trigger=<current DEPOSIT_TRIGGER hash> \
     --swapper=<out>/paiflow_swapper.wasm --expect-swapper=<current SWAPPER hash>
   # review the plan, then the same command with --apply
   ```

5. **Restart every service that caches hashes.** `lib/stellar/config.ts` caches registry
   hashes per process, so the app (and any separate cron worker) keeps the old hashes until
   it restarts.
6. **Republish affected flow-template versions.** A published version pins its builds; after
   the switch, preparing from a version that contains a deposit trigger or swapper fails with
   "publish a new version" (`lib/flow-templates/artifacts.ts`), unless the replaced build is
   then retained with the same ABI digest (next section). Instances already created are
   unaffected.
7. **The owner updates the hash variables**: `STELLAR_WASM_HASH_DEPOSIT_TRIGGER_TESTNET` and
   `STELLAR_WASM_HASH_SWAPPER_TESTNET` in `.env.local` and in Railway, so the configuration
   agrees with the registry. Otherwise `lib/stellar/config.ts`'s env fallback (used only when
   a registry row is missing) would name the old builds, and `pnpm contracts:update-hashes`
   would refuse to run for every kind (it finds no built file matching the old hashes), until
   the values are fixed.
8. **Verify**: the registry rows hold the new hashes; a new Receive → Swap → Pay flow
   deploys with them (the new contracts' code hash on stellar.expert); an ordinary
   Receive → Pay check and an execution-v1 Pay/Split deploy and `execute_v1` payment still
   work (#1282).

## Keep the replaced builds registered (#1307)

SOW D1: "the new versions are registered alongside the existing ones". The switch above
replaced the two rows in place, so this one-time step adds the replaced builds back:
DEPOSIT_TRIGGER `2bd7fd8d…` and SWAPPER `b26ca591…` (the older trigger `501864f2…` is not
re-added). The tool holds the two hashes; it takes no others and only `--network=testnet`.

How the registry holds them: `ContractTemplate.active` is TRUE on the one build per kind and
network that new deployments and new flow-template publications use, and NULL on a
**retained** build (never false: a CHECK refuses it). A retained row is read only by the pin
check of published flow-template versions: a version that pinned the build prepares again if
its pinned ABI digest equals the retained row's, and every policy check still applies. TTL
maintenance keeps a retained build's code alive. A retained build is **never made active
again** by the tools: `setWasmHash`, `switchWasmHashes` and `prisma/seed.ts` refuse its hash,
`contracts:update-hashes` before its first write. `contracts:upload` refuses only at its
registry write, after the upload and after earlier kinds' rows, so never point it at a
retained build.

1. **Release the app with the migration** `20261218090000_registry_retained_builds` (it runs
   on start, `scripts/start-railway.sh`). Existing rows become active; nothing else changes.
   From then on, do not roll the app back below this release while a retained row exists:
   older code assumes one row per kind and could read a retained build as the active one.
   Delete the retained rows first (owner-approved) if a rollback is ever needed.
2. **Fetch the two old builds read-only** from the network, for example with
   `stellar contract fetch --wasm-hash <hash> --network testnet -o <dir>/<name>.wasm`, or
   from RPC `getLedgerEntries` on the contract-code keys. Nothing is signed or submitted.
3. **Dry run**, with `DATABASE_URL` naming the target environment's database:

   ```bash
   pnpm contracts:retain-registry --network=testnet \
     --trigger=<dir>/deposit_trigger.wasm --swapper=<dir>/paiflow_swapper.wasm
   ```

   It refuses a file whose sha256 is not the named build, a conditional-v2 ABI, code that is
   missing or archived on the network, a kind without an active row, a hash that is the
   active build, a build already registered with other ABI metadata, and a half-retained
   set. It prints, per build, the ABI digest (sha256 of the canonical ABI JSON extracted
   from the exact bytes) and every published flow-template version node that pins the build,
   split into `matching` and `differing` digests.

4. **Compare the ABI digests** before applying. A version pinning the build prepares again
   only if its pinned `abiHash` equals the printed `abiDigest`. The three testnet versions
   that pin `2bd7fd8d` were published on 4-5 November 2026, before ABI extraction (#1209),
   so their digest may differ. The tool reports a difference and does not hide it; if any
   pin is in `differing`, stop and take it to the owner before applying. A read-only
   cross-check of the pins:

   ```sql
   SELECT v.id, v."createdAt", n->>'nodeId' AS node, n->>'wasmHash' AS wasm, n->>'abiHash' AS abi
   FROM "FlowTemplateVersion" v, jsonb_array_elements(v.artifacts->'nodes') n
   WHERE v.network = 'testnet'
     AND n->>'wasmHash' IN ('2bd7fd8d6251092f49833513f50e3c04b9188f8da47a7cb73e5c84b521dc16ec',
                            'b26ca591192cf9c092447585f487a2b754e6285dfde7804df144f8116196fe46');
   ```

5. **Apply**: the same command with `--apply`. Re-running reports `already-retained` and
   writes nothing.
6. **Read back every row** of the two kinds: one active and one retained each.

   ```sql
   SELECT kind, "wasmHash", active, "uploadedAt" FROM "ContractTemplate"
   WHERE network = 'testnet' AND kind IN ('DEPOSIT_TRIGGER', 'SWAPPER')
   ORDER BY kind, active NULLS LAST;
   ```

   No restart is needed for the retained rows: new deployments read only the active rows, and
   the pin check reads the registry on every preparation. The admin page `/admin/templates`
   marks each row ACTIVE or RETAINED.

## Reverting

The old builds stay installed on the network and trusted by the app, and deployed instances
keep their code, so reverting means pointing the two rows back at the old hashes, together,
in one transaction. `contracts:switch-registry` only moves forward to builds that export the
protected entry points, so a revert is an owner-approved incident step, not a routine
command. Once the old builds are retained (#1307), the tools also refuse to make
a retained build active again, so such a revert first removes the retained rows, in the same
owner-approved step. Never revert the app below the release from step 2 once any deployment uses the new
trigger.
