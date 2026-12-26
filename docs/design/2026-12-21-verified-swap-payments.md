# Verified swap payments: the swap intent and its checks

> **Decided 2026-12-21.** This record fixes the design of Instawards Sprint 2, Deliverable 2,
> before any code is written, so #1331–#1334 implement one agreed design. Owner decisions 1–11
> are in epic #1265 (body and comments); decision 12 was added by the owner on 2026-12-21 while
> this record was written, decision 13 on 2026-12-22 at its review, decisions 14 and 15 on
> 2026-12-22 during implementation (#1332), decision 16 on 2026-12-22 at the review of #1333, and
> decision 17 on 2026-12-22 after the review of #1334.
> Everything marked **Proposed in this record** is a choice the issues left to the record; the
> rest restates a decision. The SOW is the contract and is not edited; where this record reads it,
> that is stated here. File and line references are to `develop`
> at `b172509d` and describe the code as it was when the record was written, not what it will
> become. For what the code does later, read the code.

**SOW:** Deliverable 2, [`../instawards/sprint-2/sow.md`](../instawards/sprint-2/sow.md) §3.9,
§4.1, §5.1 week 2, §6.1, §6.3 · **Date:** 2026-12-21 · **Network:** Stellar testnet only ·
**Builds on:** [D1 design record](./2026-12-17-protected-swap-entry-point.md)

## Problem

D1 gave the deposit trigger a payer-signed entry point,
`execute_swap_v1(payer, asset, amount, nonce, expires_at_ledger, asset_out, min_out)`
(`contracts/triggers/deposit_trigger/src/lib.rs:234-295`). The contract enforces the minimum and
the expiry, but it cannot check what it was not built to check: whether the swapper behind it is
a genuine D1 swapper, whether the USDC goes to the recipient the payer expects, or whether the
signed minimum is reasonable. Contracts cannot inspect each other's code, so the D1 record left
those checks to D2 ("What D2 must check").

Paiflow's servers also have nothing to compare a signed swap transaction with. The app's
trigger page and the API's legacy `execute` branch prepare a plain `deposit` and keep no intent:
the API's legacy branch returns the XDR and stores nothing
(`app/api/v1/deployments/[id]/execute/route.ts:87-125`), and its submit branch checks only that
the envelope calls `deposit` on the trigger and is signed by its source
(`lib/api/v1/execute.ts:111-154`). Policy-v1 executions do store an intent
(`lib/api/v1/execution-persistence.ts:45-189`), but a swap flow cannot be policy-configured
(`executionPath` refuses a swap node, `lib/flows/execution-v1.ts:38-39`).

SOW §4.1 D2 asks Paiflow to store the approved swap intent when a swap transaction is prepared,
check that the prepared transaction encodes it, and accept a signed transaction only if it
matches, all before anything is sent to Soroban RPC.

## Goals

1. A **swap intent** with every field the checks need, stored when a protected swap transaction
   is prepared, on the developer API path and on new app server routes.
2. A server-side answer to "does this deployment take the protected path?", decided from the
   deployment's snapshots where possible and from the ledger where it matters, never from stored
   JSON alone.
3. A **verifier** that checks, field by field, that a transaction encodes the intent and names
   the failed check. It runs before a transaction is returned for signing and again at
   submission.
4. Submission accepts a signed transaction only if it matches a stored, checked intent, and
   refuses an `execute_swap_v1` submission with no matching intent, before any RPC call.
5. Non-swap deposits, existing swap deployments, Swap → Split, policy-v1 and conditional
   (version-2) payments behave exactly as before.

## Non-goals

- **Caller-supplied limits.** In D2 the server picks `min_out` and the expiry (decision 1). The
  payer's quote preview and approval are D3; the API's approved-limit parameters and binding
  quote response are D4.
- **The trigger page UI.** It keeps plain `deposit` until D3 (decision 4). D2's app path is the
  new server routes and their tests.
- **Structured error codes, OpenAPI and SDK changes.** D2 errors are clear messages naming the
  check; structured codes are D4.
- **Swap → Split and every other shape.** Only Receive XLM → Swap (XLM → USDC) → Pay, with Pay
  last (decisions 3 and 12). The D1 record's splitter checks do not arise in D2.
- **Contract changes, migrations, mainnet.** No contract is edited and no column is added
  (decision 6).
- **Fixes to earlier features** (#547).

## Decisions

Decisions 1–11 are the owner's, confirmed 2026-12-21 in #1265, where their full wording is.
They are summarised here so the design below can cite them. Decisions 12 to 17 were
added after that.

1. **Who picks the values in D2:** the server picks `min_out` and the expiry (about 60 s) from a
   fresh quote. The service takes both as parameters so D3 (app) and D4 (API/SDK) can pass caller
   input later.
2. **Minimum floor:** `min_out` ≥ max(router quote × (1 − deployment slippage), router quote ×
   (1 − 5%)). The quote is the router's actual output, not the spot price. In D2 the server uses
   exactly the floor.
3. **Swap → Pay only**, every Pay setting. Recognition decides from the snapshots first, with no
   RPC call; policy-configured and conditional deployments are never protected; otherwise the
   ledger is read, and a mismatch is **refused** (fails closed, never plain `deposit`). An RPC
   failure here is an error, never legacy.
4. **Switch:** the API uses the protected path by default for protected-capable deployments and
   refuses plain `deposit` there. The app's trigger page switches in D3.
5. **Audit:** D2 writes audit rows for its own new refusals and failures, never the envelope.
6. **Storage:** the swap intent is a `WalletControlIntent` with a new action, `swap.execute`.
   No migration; the signed-transaction kind reuses an existing enum value.
7. **Open intents:** a payer may hold several prepared swap intents. An unsent intent past its
   `maxTime` is expired only on the existing proof (`reconcileControlIntent` /
   `allowanceHasExpired`), never by timeout alone.
8. **Submission lookup:** decode, then find the intent by deployment, payer and `nonce`, in any
   state; exactly one match. A sent intent returns its status. A first send runs the verifier,
   then the exact-hash `envelope` check. No intent → "no matching intent". Nothing reaches
   `sendTransaction` on any refusal.
9. **Floor at submission:** checked against the floor stored in the intent; no fresh quote.
10. **Simulate before sending**, protected path only, first send only. A failure, a resource or
    fee shortfall, or a simulation RPC error is refused before sending.
11. **Quote ledger:** the quote returns the ledger it was simulated on (`quoteLedger`);
    `expires_at_ledger` is counted from it.
12. **Pay must be the last step** (owner, 2026-12-21). A deployment is protected-capable only if
    its graph is exactly Receive XLM → Swap (native → USDC) → Pay with **no outgoing edge from
    the Pay node** in the snapshot graph. A graph with any step after Pay (for example
    Swap → Pay → Pay) does not match the shape and is **legacy**: today's plain `deposit` path,
    unchanged, decided from the snapshot with no RPC call, like Swap → Split. For a matching
    graph, the ledger read requires the payer contract's on-chain `NextSteps` to be **empty**
    (and so equal to the snapshot); otherwise the deployment is **refused** (fails closed).
    Why: `set_next_steps` lets the payer's admin change `NextSteps` after deployment
    (`contracts/actions/payer/src/lib.rs:183-188`), and `forward_remaining` sends the payer's
    whole remaining balance to the first next step (`:461-495`), a contract D2 does not verify.
    D2 verifies only the Pay recipient and settings, so Pay must be terminal for the
    verified-recipient claim to hold. It also matches the SOW scope, "Receive XLM → Swap → Pay
    USDC".
13. **The trigger build comes from the stored deploy transaction** (owner, 2026-12-22). Recognition
    reads it from `Deployment.unsignedXdr`, with no RPC call; if it cannot be determined, the
    deployment is **legacy**. The alternative, a ledger read for every deployment of the protected
    shape, was rejected: it adds an RPC read to every deposit into an old Swap → Pay deployment
    and makes those deposits fail when RPC is down, which they do not today.
14. **No cap on open swap intents per payer** (owner, 2026-12-22). `createSwapIntent` has no
    open-intent limit. The bounds are the rate limits (per IP on the app routes, per token on the
    API) and the expiry cron, which closes an unsent intent once `allowanceHasExpired` proves it.
    A cap was rejected because preparing is public and unsigned: anyone could fill the cap in a
    payer's name and block that payer from paying. Accepted consequence: anyone can also create
    open intents within those limits, and an open intent blocks retirement until it is reconciled.
15. **Headroom at preparation** (owner, 2026-12-22). The prepared transaction declares more than
    its simulation asked for: the simulation runs with an instruction leeway of 1 000 000, and the
    declared resource fee is the simulated `minResourceFee` plus 5%, rounded up. The submission
    rule does not change: any shortfall is refused, with no tolerance.
    Why: preparation's simulation records the authorization, and submission's (`enforce`) checks
    it, which costs more. On testnet, against D1's deployed flow, recording declared 7 575 524
    instructions and `enforce` asked for 7 620 326, every time, and the resource fee rose by about
    10 stroops a ledger. Declaring exactly the first simulation would therefore refuse every valid
    payment. RPC applies the larger of its own margin (about 4%) and the leeway, not their sum: a
    leeway of 100 000 changes nothing, and 1 000 000 declares 8 284 158. That raises the resource
    fee by about 213 stroops; the network returns the unused part of the 5%.
    **Known limit:** D2 does not cap the fee RPC proposes, as `execute_v1` does not today.
16. **Look up before refusing** (owner, 2026-12-22). On a first send, before Paiflow refuses the
    exact prepared transaction (its hash equals the stored hash, and its payer signed it), it
    looks that hash up on the network once.
    - `SUCCESS` or `FAILED`: the real result is recorded and the transaction's status returned, as
      for an intent already sent. It is not a refusal and nothing is sent.
    - `NOT_FOUND`: refused by the same check name and for the same reason, and the refusal also
      says to check the original transaction's hash before paying again. The intent stays
      `PREPARED`.
    - The lookup fails: `UPSTREAM_RPC`, saying that the result could not be confirmed, that this
      request sent nothing, and to check the transaction's hash before preparing another payment.

    It applies to every refusal of the exact transaction: an expired first send, `floor`, `wiring`,
    `recipient`, `simulation`, and a deployment that closes meanwhile. An altered or unsigned
    transaction is still refused with no RPC call, and an RPC failure inside a check is not a
    refusal, so nothing is looked up. Nor is a deployment whose own record fails recognition
    (rows 1–5): it is refused before any intent is looked for, and the same record had to pass
    before the payment could be prepared. This replaces "expired first send → refused before RPC" for
    the exact transaction only.
    Why: the payer can broadcast the prepared transaction themselves, and refusing a payment that
    landed invites paying twice. It is most likely after `maxTime` and before the expiry cron has
    recorded the result.

17. **Prepare limit and backlog alert** (owner, 2026-12-22).
    - On the public app routes, one IP address may make at most 30 requests to prepare a minute
      over all deployments. The other limits stay, and submitting is never blocked by this one.
    - The cron logs an error when the oldest swap intent that is past its `maxTime` and still
      open is more than one day overdue.

    Why: one address could store 120 intents a minute, and the expiry cron closes about 60 for the
    whole app. Kept up for about 14 days, the oldest would pass RPC's 7-day history. It could then
    never be proven expired and would block its deployment's retirement for good, which decision
    14 does not accept: it accepts a block only until the intent is reconciled.
    **Accepted limits:** people behind one address share the 30, and several addresses together
    can still exceed what the cron closes. The alert is for that case; it leaves about six days.

## Design

### The trusted builds

| Role    | WASM hash                                                          | Where it is pinned today                                                                       |
| ------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Trigger | `9404daa608b8002cbe5c32413f92ec2efa71c44bf3d631190c672b5eaeec98cf` | `ADDITIONAL_MUTATION_V1_WASM_HASHES.DEPOSIT_TRIGGER` (`lib/stellar/execution-artifacts.ts:31`) |
| Swapper | `0d39bd89386a82702baf59eb44dd0c2cf72e518a5c16e94ef3e15ff1ff4be78e` | Nowhere in the app (the D1 record: "Nothing checks the SWAPPER hash")                          |
| Payer   | `dcfc03ef0b4f608148313059c531e034ae43d3c2b6ae6149f9766e341c887318` | `MUTATION_V1_WASM_HASHES.PAYER` (`lib/stellar/execution-artifacts.ts:14`)                      |

**Proposed in this record:** #1331 adds a separate **protected set** holding exactly these three
hashes, one per role. The existing execution and mutation lists stay byte-identical: their
meaning ("enforces execution v1 policies", "enforces guarded mutation v1") is not "safe for a
protected swap", and fixtures read them as one string per kind.

### Recognition: protected, legacy or refused

**Inputs.** `Deployment.graphSnapshot`, `Deployment.paramsSnapshot`,
`Deployment.pipelineSnapshot`, the trigger build (see "Where the trigger build comes from"), and
for candidates one ledger read. The answer is one of:

- **protected:** take the protected path (prepare, verify, store, submit as below);
- **legacy:** today's behaviour, unchanged, with no new RPC call;
- **refused:** a named reason (`wiring` or `recipient`); the deployment takes no payment through
  `execute` until fixed, and never falls back to plain `deposit`.

**Decision table.** Rows are evaluated in order; the first that matches decides. Rows 1–5 use
only the database row and make no RPC call.

| #   | Condition                                                                                                                                                                                                                                                                                                                                                                         | Answer                                     | Stage    |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | -------- |
| 1   | Conditional declaration in `paramsSnapshot` (`hasConditionalDeploymentDeclaration`, `lib/flows/conditional-deployment.ts:72`)                                                                                                                                                                                                                                                     | Existing conditional path, never protected | Snapshot |
| 2   | Field policies in the graph (`hasExecutionPolicies`, `lib/api/v1/execution-schema.ts:114`)                                                                                                                                                                                                                                                                                        | Existing policy-v1 path, never protected   | Snapshot |
| 3   | The graph is not **exactly** the protected shape (below), including any step after Pay (decision 12)                                                                                                                                                                                                                                                                              | Legacy                                     | Snapshot |
| 4   | The deployment's trigger build (the deploy-transaction blueprint for the snapshot's single `DEPOSIT_TRIGGER` entry) is not `9404daa6…`, or cannot be determined                                                                                                                                                                                                                   | Legacy                                     | Snapshot |
| 5   | `pipelineSnapshot` does not hold exactly three nodes matching the graph: `DEPOSIT_TRIGGER`, `SWAPPER`, `PAYER`, one per graph node ID, distinct valid `C…` addresses (**proposed in this record**: decision 3 does not cover a malformed snapshot; refusing keeps it fail-closed)                                                                                                 | Refused (`wiring`)                         | Snapshot |
| 6   | One `getLedgerEntries` read of the three contract instances (below) fails, times out or returns an inconsistent answer                                                                                                                                                                                                                                                            | Error (`UPSTREAM_RPC`), never legacy       | Ledger   |
| 7   | Any executable hash differs from the protected set; or trigger `Asset` ≠ XLM SAC or trigger `NextSteps` ≠ [swapper]; or swapper `AssetIn` ≠ XLM SAC, `AssetOut` ≠ USDC SAC, `SlippageBps` ≠ snapshot, `Router` ≠ the environment's router, `ParentNode` ≠ trigger or `NextSteps` ≠ [payer contract]; or payer `Asset` ≠ USDC SAC, `ParentNode` ≠ swapper or `NextSteps` not empty | Refused (`wiring`)                         | Ledger   |
| 8   | Payer `Recipient`, `Amount` or `PercentageBps` differs from the snapshot                                                                                                                                                                                                                                                                                                          | Refused (`recipient`)                      | Ledger   |
| 9   | Otherwise                                                                                                                                                                                                                                                                                                                                                                         | Protected                                  | Ledger   |

**The protected shape** (row 3 and decision 12): `graphSnapshot` parses with `FlowGraphSchema`,
which first applies `migrateFlowGraph` (`lib/flows/schema.ts:224`, `:561`), as every stored-graph
reader does, so a legacy `email_notify` node is judged after its migration. The parsed graph has
exactly three nodes and exactly two edges:

- an `on_receive` node whose asset is native XLM;
- a `swap` node with `assetIn` native and `assetOut` USDC, compared by Stellar Asset Contract
  ID (`assetContractId`, `lib/stellar/assets.ts:30`) against the network's known USDC
  (`{ kind: "known", symbol: "USDC" }`), so a custom asset spelled the same way with the same
  issuer counts and any other asset does not (**proposed in this record**);
- a `pay` node, in any setting (full amount, percentage or fixed);
- edges `on_receive → swap` and `swap → pay`, neither with a branch handle, and **no edge whose
  source is the Pay node**.

Anything else (Receive → Pay, Receive → Split, Swap → Split, Swap → Swap, a swap with other
assets, extra or disconnected nodes, Swap → Pay → Pay) is legacy at row 3, with no RPC call.

**What the snapshot means at rows 7 and 8.** The expected on-chain values are the constructor
arguments the deployment was built with: the payer node's params in `paramsSnapshot` (written by
`flowToPipeline` at preparation, `app/api/deployments/prepare/route.ts:311`), which encode a
full-amount Pay as `Amount` 0 and `PercentageBps` 10 000, a percentage Pay as `Amount` 0 and its
basis points, and a fixed Pay as its amount and `PercentageBps` 0 (`lib/flows/to-params.ts:848-888`,
`lib/stellar/scval.ts:289-302`). The recipient is the resolved address the constructor received. The
graph and `paramsSnapshot` must agree; a disagreement refuses under `recipient` (**proposed in this
record**). Next-step lists compare both `address` and `data` (the constructor writes `data` as the
empty string, `lib/stellar/scval.ts:62-73`). The swapper's expected `Router` is the environment's
`soroswapRouterAddress()`: the router is injected at deploy time and never stored in the snapshot
(`lib/stellar/deploy.ts:188-195`), and SPEC §3.2 pins it per environment. **Proposed in this
record:** requiring this equality, because the floor is only meaningful if the quote comes from the
router the swapper will call.

**The ledger read** (rows 6–8). One `getLedgerEntries` call over the three contract instance
keys, following `readInstances` (`lib/stellar/execution-state.ts:86-122`): each key must appear
exactly once, `lastModifiedLedgerSeq` ≤ the reported ledger ≤ `liveUntilLedgerSeq`, persistent
`ContractData` holding a `ContractInstance` with a WASM executable. From each instance it
decodes the executable hash and these instance storage keys:

| Contract | Keys read                                                                  | Contract source                                    |
| -------- | -------------------------------------------------------------------------- | -------------------------------------------------- |
| Trigger  | `Asset`, `NextSteps`                                                       | `contracts/triggers/deposit_trigger/src/lib.rs:40` |
| Swapper  | `AssetIn`, `AssetOut`, `SlippageBps`, `Router`, `ParentNode`, `NextSteps`  | `contracts/actions/swapper/src/lib.rs:26-36`       |
| Payer    | `Asset`, `Recipient`, `Amount`, `PercentageBps`, `ParentNode`, `NextSteps` | `contracts/actions/payer/src/lib.rs:27-36`         |

`ParentNode` has no getter on the swapper or payer, which is why the instance itself is read
rather than getters simulated. The read has no side effects and writes nothing. It is **not**
`readMutationState()` (`lib/stellar/mutation-state.ts:31`), which refuses graphs without field
policies and writes `ConfigurationHistory`. `readInstances` itself cannot be reused as is: it is
not exported, it compares each executable hash with a `wasmHash` stored in the snapshot (which a
Swap → Pay snapshot does not have, see "Corrections") and it returns raw XDR only. #1331 adds a
sibling in `lib/stellar/` (all RPC calls live there) that decodes the hash and the keys above,
and returns the reported ledger as `stateLedger`. The read runs with the same interactive RPC
budget as other preparation reads.

Executable hashes are reported under the `wiring` check name; they have no check name of their
own.

#### Where the trigger build comes from (row 4)

Decision 13. A Swap → Pay deployment's `pipelineSnapshot`
records no WASM hash: `preparePipelineDeployTx` writes `wasmHash` only for policy-aware nodes
(`lib/stellar/deploy.ts:209-221`), and a swap flow cannot have field policies. The trigger
build is, however, recorded without an RPC call in the deployment's prepared deploy transaction,
`Deployment.unsignedXdr`: its single `deploy_pipeline(deployer, blueprints)` call carries each
node's `wasm_hash` and `salt` (`lib/stellar/scval.ts:306-323`), and
`/api/deployments/:id/submit` accepts only a signed transaction with exactly that hash
(`lib/deployments/submit.ts:180-196`). Row 4 decodes it and takes the blueprint whose salt
equals the `salt` the snapshot stores for its trigger entry (`lib/stellar/deploy.ts:209-214`;
Prisma stores that `Buffer` as a base64 string inside the Json column). A snapshot rebuilt by deployment recovery has no salt
(`lib/deployments/deployment-recovery.ts:110-115`). If the transaction or the salt is missing, or
no single blueprint matches, the build is unknown and the
deployment is legacy, which is today's behaviour. The ledger read (row 7) still checks the
actual executable, so a wrong answer here can only make a deployment legacy, never wrongly
protected.

### The swap intent (v1)

Stored as JSON in `WalletControlIntent.executionIntent` (see "Storage"). Stroops are decimal
strings; ledgers are integers; Unix times are decimal strings, as in the `maxTime` column.
**Proposed in this record:** the field names and grouping. #1331 writes `SwapIntentSchema`
(Zod, strict, with `SwapIntent` inferred).

| Field                   | Type                                                            | Source                                                                                                                                                                                      |
| ----------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `version`               | `1`                                                             | Constant                                                                                                                                                                                    |
| `flowType`              | `"receive_swap_pay"`                                            | Constant; selects the verifier                                                                                                                                                              |
| `networkPassphraseHash` | 64 hex                                                          | SHA-256 of `stellarPassphrase()`, as the policy-v1 intent (`lib/api/v1/execution-payments.ts:87`)                                                                                           |
| `deploymentId`          | UUID                                                            | The deployment row                                                                                                                                                                          |
| `payer`                 | `G…`                                                            | API `from`, app `userAddress`; also the transaction source                                                                                                                                  |
| `trigger`               | `{ nodeId, contract }`                                          | `pipelineSnapshot`                                                                                                                                                                          |
| `swapper`               | `{ nodeId, contract }`                                          | `pipelineSnapshot`                                                                                                                                                                          |
| `pay`                   | `{ nodeId, contract, recipient, amountStroops, percentageBps }` | Node and contract from `pipelineSnapshot`; the three settings as read from the ledger (row 8 makes them equal the snapshot)                                                                 |
| `asset`                 | `C…`                                                            | The XLM SAC, read from the trigger's `Asset` (equal to the swapper's `AssetIn`)                                                                                                             |
| `assetOut`              | `C…`                                                            | The USDC SAC, read from the swapper's `AssetOut` (equal to the payer's `Asset`)                                                                                                             |
| `amountStroops`         | string, > 0, ≤ i128 max                                         | The request's `amount`                                                                                                                                                                      |
| `quote`                 | `{ amountOutStroops, quoteLedger, requestedAt, router }`        | The router's `router_get_amounts_out` output for `amountStroops`, the `latestLedger` of that simulation, the server's Unix second just before sending it, and the router read (decision 11) |
| `floor`                 | `{ slippageBps, amountStroops }`                                | `slippageBps` = min(swapper `SlippageBps`, 500); `amountStroops` from "The floor" below                                                                                                     |
| `minOutStroops`         | string                                                          | In D2, equal to `floor.amountStroops` (decisions 1, 2)                                                                                                                                      |
| `expiresAtLedger`       | integer                                                         | `quote.quoteLedger` + 12 (see "Expiry and time bounds")                                                                                                                                     |
| `maxTime`               | string                                                          | `quote.requestedAt` + 50 (see "Expiry and time bounds")                                                                                                                                     |
| `nonce`                 | 64 hex (32 bytes)                                               | `randomBytes(32)`, fresh per preparation                                                                                                                                                    |
| `stateLedger`           | integer                                                         | The `latestLedger` of the recognition ledger read                                                                                                                                           |
| `codeHashes`            | `{ trigger, swapper, payer }`, 64 hex each                      | The executables read from the ledger; equal to the protected set                                                                                                                            |

The deployment's slippage is stored once, inside `floor`, as the value actually used
(`slippageBps` is the capped value; the deployment's own value is on-chain and in the snapshot).

### The floor

Decision 2 as an integer formula. Let `Q` be `quote.amountOutStroops` and `s` the swapper's
on-chain `SlippageBps`. Because max(Q × (1 − s), Q × (1 − 5%)) is the term with the smaller
discount:

```
b     = min(s, 500)
floor = ceil(Q × (10 000 − b) / 10 000)   // = (Q × (10 000 − b) + 9 999) / 10 000, bigint
```

**Proposed in this record:** rounding **up**. The floor is a lower bound the signed minimum must
meet; rounding up never lets `min_out` fall below the exact real-valued bound, at the cost of at
most 1 stroop. `Q` > 0 (`routerOutput` in `lib/stellar/soroswap.ts` refuses anything else)
and b ≤ 500, so `floor` ≥ 1, which satisfies the contracts' `min_out > 0`; `floor` ≤ Q, so it
fits in i128. All arithmetic is bigint. Examples: `s` = 100 → `b` = 100, the deployment's value
applies; `s` = 800 → `b` = 500, the 5% cap applies; `s` = 0 → `floor` = Q.

The quote is the router's actual output, never the spot-based `minOut()` / `spotOut()` that
`readSoroswapContractQuote` also returns (`lib/stellar/soroswap.ts:180-247`). #1332 adds a
variant that also returns `sim.latestLedger`, through a sibling of `simulateContractCall`
(`lib/stellar/contract-read.ts:71-145`, which returns only the decoded value); existing callers
are unchanged. The quote reads the swapper's on-chain `Router`, which row 7 requires to equal the
environment's router.

**Checked** at preparation (the stored floor equals the formula applied to the stored quote and
slippage, and `minOutStroops` ≥ it) and at submission against the stored floor only, with no
fresh quote (decision 9). A preparation whose `min_out` is one stroop below the floor, or a stored
intent whose `minOutStroops` is below its `floor.amountStroops`, is refused with `floor`.

### Expiry and time bounds

**Proposed in this record:** the constants and the `maxTime` formula.

- **Ledgers in ~60 s:** 12, at the network's 5-second ledger target.
- `expires_at_ledger = quoteLedger + 12` (decision 11). It also satisfies the contracts' window,
  now < `expires_at_ledger` ≤ now + 720, at preparation.
- `maxTime = requestedAt + 50`, where `requestedAt` is the server's Unix second (rounded down)
  read immediately before the quote simulation is sent. Reasoning: `quoteLedger` was the latest
  closed ledger when RPC ran the simulation, at or after `requestedAt`, so it closed no more than
  about one ledger (5 s) before `requestedAt`. The contracts accept a transaction only in a
  ledger before `expires_at_ledger` (`now < expires_at_ledger`), so the last ledger that can
  include it is `quoteLedger + 11`, expected to close at least `requestedAt − 5 + 55` =
  `requestedAt + 50`. With `maxTime` there, the time bounds stop the transaction before the
  ledger in which the contract would refuse it, so a payer is not charged a fee for a
  transaction that can only fail with `Expired`. This reads the D1 record's "`maxTime` ends no
  later than the expiry ledger's expected close" strictly: no later than the close of the last
  ledger the contract accepts. A lagging RPC node or slow ledgers move the real closes by
  seconds; if the expiry ledger still arrives first, the contract refuses with `Expired` and
  nothing moves.
- `minTime` = 0. No other preconditions (ledger bounds, minimum sequence, extra signers).
- The builder sets the time bounds explicitly (`setTimebounds(0, maxTime)`), never
  `TimeoutInfinite`. 50 s is below the 180 s used by the other builders.
- Stored `maxTime` must also be in the future and at most 60 s ahead when the intent is created.

### The verifier

**Proposed in this record:** the interface shape and file names; the check names are those in
#1330.

```ts
type VerificationCheck =
  | "amount"
  | "tokens"
  | "minimum"
  | "expiry"
  | "time_bounds"
  | "auth"
  | "recipient"
  | "wiring"
  | "floor"
  | "envelope"
  | "simulation";

type VerificationResult = { ok: true } | { ok: false; check: VerificationCheck; message: string };

/** One implementation per flow type. D2 implements "receive_swap_pay". */
interface FlowPaymentVerifier<Intent, LedgerState> {
  readonly flowType: string;
  /** Rows 1–5: database row only, never RPC. Rows 1–2 keep their existing paths. */
  recognise(deployment: Deployment): "conditional" | "policy" | "legacy" | "candidate" | Refusal;
  /** Rows 6–8 input: one ledger read. */
  readState(deployment: Deployment): Promise<LedgerState>;
  /** recipient, wiring: ledger state against the snapshot and, when given, the intent. */
  checkState(deployment: Deployment, state: LedgerState, intent?: Intent): VerificationResult;
  /** amount, tokens, minimum, expiry, time_bounds, auth, floor: transaction against intent. */
  checkTransaction(tx: Transaction, intent: Intent): VerificationResult;
  /** envelope: exact prepared hash. Submission only. */
  checkEnvelope(tx: Transaction, preparedTxHash: string): VerificationResult;
}
```

Domain code lives under `lib/swap-payments/` (schema, recognition, verifier, persistence,
service); RPC code under `lib/stellar/` (ledger read, quote variant, builder, simulation helper).
Checks run in a fixed order, and the first failure is reported, so each altered transaction has
one predictable check name. At preparation the order is `wiring`, `recipient` (the ledger read,
before anything is built), then the table's transaction checks from `amount` to `floor`. At
submission it is the transaction checks from `amount` to `floor`, then `envelope`, then, inside
`assertEligible`, `wiring`, `recipient` and `simulation` (see "Submission").

| Check         | What it compares                                                                                                                                                                                | Preparation | Submission (first send)               |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ------------------------------------- |
| `wiring`      | Table rows 5 and 7: hashes, assets, router, parents and next steps (payer `NextSteps` empty)                                                                                                    | Yes         | Yes, live re-read in `assertEligible` |
| `recipient`   | Table row 8: payer `Recipient`, `Amount`, `PercentageBps` against the snapshot and the intent's `pay`                                                                                           | Yes         | Yes, live re-read in `assertEligible` |
| `amount`      | Argument 3 is an i128 equal to `amountStroops`                                                                                                                                                  | Yes         | Yes                                   |
| `tokens`      | Argument 2 equals `asset`; argument 6 equals `assetOut`                                                                                                                                         | Yes         | Yes                                   |
| `minimum`     | Argument 7 is an i128 equal to `minOutStroops`                                                                                                                                                  | Yes         | Yes                                   |
| `expiry`      | Argument 5 is a u32 equal to `expiresAtLedger`; `expiresAtLedger` = `quoteLedger` + 12 and in (`stateLedger`, `stateLedger` + 720]. At submission also: the first send happens before `maxTime` | Yes         | Yes                                   |
| `time_bounds` | The transaction has time bounds, `minTime` 0, `maxTime` equal to the intent's, `maxTime` ≤ `requestedAt` + 50, no other preconditions                                                           | Yes         | Yes                                   |
| `auth`        | Exactly the tree below                                                                                                                                                                          | Yes         | Yes                                   |
| `floor`       | "The floor": the stored floor against the formula (preparation) and `minOutStroops` ≥ `floor.amountStroops`                                                                                     | Yes         | Yes, stored floor only                |
| `envelope`    | The transaction hash equals the intent's prepared `txHash` (catches fee, memo, sequence, resources, footprint and anything else the field checks do not cover)                                  | No          | Yes                                   |
| `simulation`  | "Simulation at submission"                                                                                                                                                                      | No          | Yes, in `assertEligible`              |

The structural checks that already exist and are **reused, not claimed** (SOW §4.1 "Existing
vs new"): network-bound decoding, no fee bump, exactly one `invokeHostFunction` operation with no
operation source other than the payer, an `invokeContract` call on the intent's trigger, function
`execute_swap_v1`, seven arguments, argument 1 equal to the payer and the transaction source, the
source signature (`assertControlTransaction` and `verifyControlTransaction`,
`lib/api/v1/control-intent.ts:86-186`). They report the existing generic message. The nonce
(argument 4) has no check name of its own: at submission it is the lookup key, so an altered
nonce gives "no matching intent", or `envelope` if it happens to match another intent of the same
payer. At preparation the verifier compares it with the intent like the other arguments.

**The authorization tree accepted** (`auth`). The transaction's single operation carries exactly
one `SorobanAuthorizationEntry`, and:

- its credentials are `sorobanCredentialsSourceAccount` (the payer is the source, so its
  transaction signature authorizes it; address credentials are refused, as
  `lib/api/v1/control-intent.ts:164-171` already does);
- its root invocation is `contractFn`: contract = the intent's trigger, function
  `execute_swap_v1`, arguments XDR-equal to the operation's seven arguments;
- the root has exactly one sub-invocation: `contractFn` on contract = `asset` (the XLM SAC),
  function `transfer`, arguments `[payer, trigger, i128 amountStroops]`, with no
  sub-invocations of its own.

This is the whole tree the contracts produce: `payer.require_auth()` in `execute_swap_v1` is the
root; `transfer_exact(asset, payer, trigger, amount)` calls `transfer`, the only nested call the
payer authorizes (`contracts/execution-v1.rs:472-490`). The trigger → swapper transfer and the
swapper's `parent.require_auth()` are satisfied by the invoking contract; the swapper
pre-authorizes the router's transfer itself (`contracts/actions/swapper/src/lib.rs:356-368`); the
payer's `require_parent` is satisfied by the swapper as invoker. None needs an entry.

### Storage: `swap.execute`

A swap intent is one `WalletControlIntent` row (decision 6). No migration: `action` is a string
and the signed-transaction kind reuses existing enum values.

| Column                                                                                            | Value                                                                                                     |
| ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `deploymentId`, `network`                                                                         | The deployment and `env().STELLAR_NETWORK`                                                                |
| `nodeId`, `contractAddress`                                                                       | The trigger node and contract                                                                             |
| `action`                                                                                          | `swap.execute`                                                                                            |
| `walletAddress`                                                                                   | The payer                                                                                                 |
| `txHash`, `maxTime`                                                                               | The prepared transaction's hash and `maxTime`                                                             |
| `preparationLedger`                                                                               | `stateLedger`: the first ledger read of the preparation, so expiry proof covers the whole validity window |
| `unsignedXdr`                                                                                     | The prepared, unsigned transaction                                                                        |
| `executionIntent`                                                                                 | The swap intent (**proposed in this record**)                                                             |
| `executionArtifacts`, `mutationIntent`, `idempotencyKeyHash`, `requestDigest`, `hostedAccessHash` | Null                                                                                                      |

**Why `executionIntent`.** Every existing reader of that column is scoped to
`payment.execute` before it parses it (`lib/api/v1/execution-intent.ts:45`,
`lib/api/v1/conditional-execution-intent.ts:24`, `lib/hosted-execution/service.ts:83`, and
`readControlIntent(…, "payment.execute")` in `lib/api/v1/execution-payments.ts:137`), so a
`swap.execute` row is never used as a policy intent. (The hosted receipt check `safeParse`s the
column before its action check, `lib/hosted-execution/service.ts:79`; a swap intent simply fails
that parse, and swap rows carry no hosted key anyway.) `mutationIntent` would mislead, and a new
column needs a migration. The code hashes live inside the intent, so `executionArtifacts` stays
empty.

**The plumbing** (#1333 adds it; #1334 uses it):

1. `WalletControlActionSchema` and the `actions` map (`lib/api/v1/control-intent.ts:33-61`):
   add `"swap.execute": { method: "execute_swap_v1", kinds: ["DEPOSIT_TRIGGER"] }`.
2. `assertControlTransaction` (`lib/api/v1/control-intent.ts:86-175`): an `execute_swap_v1`
   branch. Today any other action with arguments throws (`:163`). The branch requires seven
   arguments, argument 1 equal to the wallet, argument 3 a positive i128, and, when the binding
   carries a swap intent, every argument XDR-equal to the intent's and the intent's deployment,
   trigger, payer and network hash equal to the binding's. The existing source-credentials rule
   (`:164-171`) still applies.
3. A swap-specific creator, `createSwapIntent`, instead of `createControlIntent`
   (`lib/api/v1/control-intent.ts:188-249`), whose one-open-intent-per-node rule (`:228-241`)
   would break decision 7. Modelled on `createPaymentExecutionIntent`
   (`lib/api/v1/execution-persistence.ts:45-189`): parse the intent; deployment confirmed, on
   this network and `ACTIVE` under the deployment row lock; `assertControlTransaction`; unsigned;
   `maxTime` in the future and at most 60 s ahead; then create the row. It has **no** open-intent
   rule (decision 14).
4. `submitControlIntent` (`lib/api/v1/control-submission.ts:25-147`):
   - the token-less check (`:41-46`) also allows `swap.execute`, for the public app routes;
   - the signed-transaction kind (`:71-76`) treats `swap.execute` like `payment.execute`:
     `API_EXECUTE` with a token, `TRIGGER` without one;
   - the audit action written when the send is claimed (`:88-93`) does the same:
     `API_EXECUTE_SUBMITTED` with a token, `DEPLOY_TRIGGER` without one, with metadata
     `method` set to `swap.execute`. Both are in `SUBMITTED_TX_ACTIONS`
     (`lib/audit.ts:75-81`), so `tx-status` bookkeeping works for app submissions.
5. `controlSignedKinds` (`lib/deployments/control-finality.ts:22-37`): `swap.execute` →
   `["API_EXECUTE", "TRIGGER"]`. Without it, stored finality is never found and
   `projectControlFinality` refuses the signed row as a conflicting attribution.
6. The action list in `lib/stellar/reconcile-control-intents.ts:47-50`: add `swap.execute` to the
   `API_EXECUTE` / `TRIGGER` arm. That module stays DB-only.
7. Deployment retirement parses each intent's action with `WalletControlActionSchema`
   (`lib/deployments/retirement.ts:125`); step 1 covers it. Open `swap.execute` intents block
   retirement like any other (`:87-88`, `:278-279`) and are reconciled by its existing loop
   (`:213-222`).

Other queries that touch `WalletControlIntent` are scoped by action or by idempotency key, so
`swap.execute` rows do not change them. The only other actions on a `DEPOSIT_TRIGGER` node,
`payment.execute` and `configuration.mutate`, need a policy-configured trigger, which a
protected-capable deployment never has.

### Expiry of unsent intents

Decision 7. An intent Paiflow never sent stays `PREPARED` (`submitControlIntent` moves it to
`SUBMITTING` before sending). The existing control-intent cron selects only intents with a
`SignedTransaction` row and acts only on stored proof of finality
(`lib/stellar/reconcile-control-intents.ts:37-78`, `:96-100`), so it never sees an unsent one, and
it never expires a sent one that did not land.

**Proposed in this record:** a new bounded batch, `reconcileExpiredSwapIntents()` in
`lib/stellar/`, run from the existing `reconcile-transactions` cron
(`app/api/cron/reconcile-transactions/route.ts`) after `reconcileControlIntents()`, with its own
`CRON_LIMITS` entry (`lib/cron/config.ts`; batch 100, 16 rows at once, budget 2 s). It:

- selects, in SQL and before `LIMIT`, `swap.execute` intents on this network in state `PREPARED`
  or `SUBMITTING` whose `maxTime` (cast to bigint) is in the past, whose deployment is `ACTIVE`
  (retirement reconciles its own, `lib/deployments/retirement.ts:213-222`), and whose
  `finalityNextCheckAt` is due, oldest first (index `[network, finalityNextCheckAt, id]`).
  `SUBMITTING` is included because a swap intent has no caller-facing reconcile route (see "API
  behaviour"): without it, a sent transaction that never landed would stay open until
  retirement;
- claims each row by moving `finalityNextCheckAt` one minute ahead, as
  `reconcileControlIntents` does (`:86-91`), inside `runDeploymentWork`;
- reads the network's latest ledger and its close time **once**, before any lookup
  (`readLatestLedger`, one `getLatestLedger` call inside the batch's own budget). If that fails,
  the run claims and changes nothing;
- calls `reconcileControlIntent(id, deploymentId, "swap.execute", ledger)`
  (`lib/api/v1/control-intent.ts`), which then makes one RPC call, `getTransaction`. That records
  the real result if the transaction landed (including one the payer broadcast themselves), marks
  the intent `EXPIRED` only when `lookUpExpiry` proves it (`lib/stellar/allowance-status.ts`: a
  ledger closed after `maxTime`, and RPC history covering `preparationLedger` to `maxTime`), and
  otherwise leaves it as it was, to be retried. A row whose `maxTime` is not before that ledger's
  close waits for a later run, without a lookup;
- does not wait long for a deployment lock that another connection holds
  (`withDeploymentLockLimit`: a `lock_timeout` of 0.5 s, for that transaction only; Postgres counts
  it again behind another waiting connection, so about 1 s at most). Such a row stays open,
  counts as failed and is tried again a minute later: an expiry is never recorded without the
  lock, and the same transaction closes the payment's service transaction. Every other caller of `lockDeployment` still waits until it gets the lock;
- catches every error per row, as `reconcileControlIntents` does (`:94-130`), and counts it.
  `reconcileControlIntent` throws `UPSTREAM_RPC` when RPC is unavailable, and
  `runDeploymentWork` passes on everything except `CONFLICT` and `NOT_FOUND`
  (`lib/deployments/service-work.ts:137-150`), so one RPC failure must not end the batch or skip
  the steps after it in the shared cron (service transactions, outbox, request history,
  retirements, `app/api/cron/reconcile-transactions/route.ts:21-39`).

**The proof is the same for a batch as for one intent.** `allowanceHasExpired`, which every other
caller uses, ends in the same `lookUpExpiry` with the same conditions. Sharing the ledger read does
not weaken them: the ledger is still read before every lookup, and each lookup must show by itself
that it is at least as recent as that ledger, that its own latest ledger closed after `maxTime`,
and that its history reaches back to `preparationLedger`.

**Throughput** (measured 2026-12-22 from a developer machine against public testnet RPC, read-only,
150 due intents with random hashes, local PostgreSQL). Before: about five calls a row, two of them
returning a whole ledger (about 1 MB, 1 s each), so 5 to 11 rows a run. Now: 32 to 80 rows a run,
usually about 60, once a minute. That holds with every intent on one deployment and a pool of 3 or
5 database connections, where a payer's own lock on that deployment waited at most 61 ms. A run
whose ledger read takes longer than the budget (1 in 25 samples) closes nothing and the next one
goes on.

**The limit is about 60 abandoned payments a minute for the whole app**, not for each caller. One
API token abandoning everything it may prepare (30 a minute) is within it. Two such tokens reach
it, and until decision 17 one IP address using all of the app routes' allowance (120 a minute, over
ten or more deployments) exceeded it. Above the limit the oldest open intent falls behind: at 120 a minute it
takes about 14 days without pause, and at 240 about 9, before it outlives RPC's 7-day history and
can never be proven expired. Since decision 17 one address may prepare only 30 a minute, so it
takes more than two of them, or the API tokens above, to get there.

**The backlog alert** (decision 17). After the batch, `checkOverdueSwapIntents()`
(`lib/stellar/overdue-swap-intents.ts`) counts the swap intents on this network that are past
`maxTime` and still `PREPARED` or `SUBMITTING`, and takes the age of the oldest. It includes
`RETIRING` deployments, which the batch leaves to retirement: one there can outlive RPC's history
too. A `RETIRED` deployment has none, because an open intent prevents that state.

- Every run returns `overdueSwapIntents: { overdue, oldestOverdueSeconds, alert }` in the cron's
  JSON.
- Over one day it also logs an error with code `SWAP_INTENT_BACKLOG`, the count and the age in
  hours, at most once an hour for each process. Neither holds an address, a hash or an envelope.
- **It reaches no one by itself.** The app has no operator notification: Sentry is a stub, and
  the cron still answers 200, because cron-job.org stops calling a job that keeps failing. Someone
  must watch the logs for both codes named here, or a log alert must be set up outside the app.
- It is one query, which uses an existing index while few intents are open: 7 ms with 300,000
  closed ones. With 300,000 open ones it took 0.2 to 1.8 s. The query is given up after 2 s, so it
  cannot hold up the cron; that, or any other failure, returns `{ unavailable: true }` and logs an
  error with code `SWAP_INTENT_BACKLOG_CHECK_FAILED`, also at most once an hour. If the cron does not run at all, nothing is reported.

A resubmission of the exact signed transaction can record a landed result before this batch does
(decision 16). The batch never expires by timeout alone, never submits, and runs every minute,
well inside the RPC history window, because an unproven intent blocks retirement.

### Preparation

API `POST /api/v1/deployments/:id/execute` and the app prepare route share one service. In order:

1. Recognition rows 1–5 (no RPC). Legacy → the existing branch; refused → refuse.
2. The ledger read and rows 6–9. Refused → refuse with the named check (`wiring` or
   `recipient`); RPC failure → `UPSTREAM_RPC`.
3. Load the payer's account (the payer is source, signer and fee payer).
4. Read `requestedAt`, then the quote and `quoteLedger`. `quoteLedger` must be ≥ `stateLedger`;
   otherwise the RPC answers are inconsistent and the preparation fails with `UPSTREAM_RPC`
   (**proposed in this record**). A quote of exactly 0 means the amount is too small to swap: 422,
   field `amount`. Any other unusable answer is `UPSTREAM_RPC`.
5. Compute the floor, `min_out` (= floor in D2), `expires_at_ledger`, `maxTime` and a fresh nonce.
6. Build one `execute_swap_v1` call, explicit fee (`BASE_FEE` before assembly), time bounds as
   above; simulate with an instruction leeway of 1 000 000; raise the simulated resource fee by
   5%, rounded up (decision 15); `rpc.assembleTransaction(tx, sim).build()`. The transaction's
   fee is `BASE_FEE` plus the declared resource fee.
7. Run every preparation check on the assembled transaction against the intent.
8. Store the intent (`createSwapIntent`), then return the transaction.

Request bodies are today's: API `{ amount, from }` (`ExecutePrepareSchema`,
`lib/api/v1/schema.ts:42`); `arguments` is refused as on the legacy branch
(`app/api/v1/deployments/[id]/execute/route.ts:87-90`). **Proposed in this record:**
`Idempotency-Key` is ignored on the protected branch in D2, as on the legacy branch, because each
preparation is a fresh quote and several open intents are allowed; D4 may add it.

### Submission

API `POST /api/v1/deployments/:id/execute/submit` and the app submit route share one service.
Recognition rows 1–5 run first, from the database only. For a candidate (rows 1–5 passed), in
this order (decisions 8 and 10):

1. **Decode**, network-bound (`parseControlTransaction`). The transaction must be one
   `invokeContract` call on this deployment's trigger. A `deposit` call is never sent. If the
   database shows that this exact transaction was already submitted for this deployment, before it
   took protected swaps only, the answer is its status (`getTransactionStatus`; the app route uses
   that transaction's own lookup allowance), with no refusal and no refusal audit row. A stored
   transaction that was never sent is `UNKNOWN` or `REJECTED`. Otherwise it is refused with no RPC
   call: "This deployment takes protected swap payments only" (decision 4), and the hash to check
   first. The same holds for a deployment refused by rows 1–5. Any other function is refused
   as not a protected swap. A body `intent` is refused, as on the legacy branch: protected swaps
   are matched by payer and nonce (**proposed in this record**).
2. **Find** the intent: `findMany` on `deploymentId`, `network`, `action: "swap.execute"`,
   `walletAddress` = argument 1, and a JSON filter `executionIntent.nonce` = argument 4 as hex,
   in any state. No unique constraint on the nonce exists, so exactly one row must match;
   zero or more than one → "no matching intent". No RPC call has been made at this point.
3. **Sent already** (state is not `PREPARED`): call `submitControlIntent`, which verifies the
   exact hash and signature and returns the stored status, with no re-check and no simulation
   (`lib/api/v1/control-submission.ts:47-50`).
4. **Expired first send**: `maxTime` has passed → refused, `expiry`, after the lookup below when
   it is the exact transaction. (`submitControlIntent`'s own `CONFLICT` at `:52-56` remains as a
   backstop.)
5. **Verifier**: the transaction field checks (`amount`, `tokens`, `minimum`, `expiry`,
   `time_bounds`, `auth`, `floor`) against the stored intent, so a refusal names the field.
6. **`envelope`**: the transaction hash equals the intent's `txHash`.
7. **`submitControlIntent`** with `assertEligible` =
   1. the live ledger read and rows 6–8 against the snapshot **and** the intent's stored code
      hashes, addresses and `pay` settings (`wiring`, `recipient`);
   2. simulation of the signed transaction (`simulation`).

   `assertEligible` runs only for a `PREPARED` intent before `maxTime` (`:50-57`), before the
   send is claimed, so a refusal leaves the intent `PREPARED`.

8. `submitControlIntent` claims and sends, with its existing finality and replay behaviour.

**Before any refusal in steps 4 to 8 up to the claim** (decision 16): if the hash and the payer's
signature show that this is the exact prepared transaction, look the hash up once
(`getTransaction`), inside the request's RPC budget. A landed payment is recorded
(`recordControlFinality`) and its status returned; `NOT_FOUND` lets the refusal stand, with the
hash to check; a failed lookup is `UPSTREAM_RPC`. If a simultaneous request claimed the intent
during the lookup, the answer is `UNKNOWN`, not a refusal. An altered or unsigned transaction is
refused with no RPC call.

Then `?wait` (default `true`, `ExecuteSubmitQuerySchema`, `lib/api/v1/schema.ts:112-118`) is
honoured as `submitExecutionPayment` does (`lib/api/v1/execution-payments.ts:192-211`): wait for
finality only on `PENDING`, within a wait slot keyed by the API token, or for the app route by
`public-execution:<deployment>:<payer>`.

A legacy deployment keeps its legacy submit branch, which already refuses `execute_swap_v1`
(the function must be `deposit`, `lib/api/v1/execute.ts:144-146`).

### Simulation at submission

Decision 10, first send only, inside `assertEligible`, after the live ledger read.

The app's server code uses `@stellar/stellar-sdk` **16.4.1** (`package.json`), not 13.3.0 (a
Trezor dependency in the lockfile; see "Corrections"). 16.4.1's
`simulateTransaction(tx, addlResources?, authMode?)` accepts an auth mode. **Proposed in this
record:** the helper passes `authMode: "enforce"` explicitly, so RPC checks the authorization
entries already in the signed transaction instead of recording new ones, without depending on
RPC's default for a transaction that carries entries. The helper refuses with `simulation` when:

- RPC returns a simulation error or a restore preamble;
- the simulated `transactionData` needs more than the transaction declares: any footprint key
  not in the transaction's read-only or read-write footprint, or more instructions, disk read
  bytes or write bytes than declared;
- the simulated `minResourceFee` exceeds the transaction's declared resource fee, or the
  transaction's fee does not cover it;
- the RPC call fails or times out (reported as `UPSTREAM_RPC`, message naming `simulation`).

There is no tolerance, and this simulation passes no instruction leeway: the room between what
preparation recorded and what `enforce` asks for is declared at preparation (decision 15).

The transaction is never re-assembled: the payer signed its exact bytes. Simulation is a read and
not a guarantee; the contract's own `min_out` and expiry checks remain the protection.

### API behaviour

- **Default switch** (decision 4). For a protected-capable deployment, `execute` always prepares
  the protected transaction, and `execute/submit` refuses a plain `deposit`. The existing
  version-2, conditional and policy-v1 branches run first and are unchanged
  (`execute/route.ts:38-86`, `execute/submit/route.ts:30-56`); the protected branch sits between
  them and the legacy branch.
- **Prepare response** — only `xdr`, `networkPassphrase`, `network` and `expiresAt` (= `maxTime`
  as ISO time), the shape the legacy branch returns (`execute/route.ts:119-124`). SDK 0.3.0
  throws if any of `intent`, `txHash`, `walletAddress` or `execution` arrives without a policy-v1
  `execution` (`packages/sdk/src/payment.ts:73-78`), so none of them is returned.
- **Submit response** — the `TransactionStatus` shape `submitControlIntent` returns (`txHash`,
  `network`, `status`, optional `ledger` and `error`, `lib/api/v1/schema.ts:218-224`), which SDK
  0.3.0 parses (`packages/sdk/src/payment.ts:94-104`), with `wait=true` and `wait=false`.
- **Reconcile.** `execute/reconcile` stays `payment.execute` only; swap intents, unsent or sent,
  are reconciled by the cron above once their `maxTime` has passed. A payer with an unknown outcome
  resubmits the same signed transaction, which returns its status (step 3 of "Submission").

### Errors

Every check failure is an `AppError("VALIDATION", …)`, with a message naming the check and what
differed, and `fields: { check: ["<name>"] }` (**proposed in this record**), for example
`Swap payment refused: minimum check failed (min_out differs from the prepared intent)`.
Non-check refusals have plain messages: "no matching intent", "plain deposit", "not a protected
swap". RPC unavailability during the ledger read or the simulation is `UPSTREAM_RPC`, with the
check named in the message. A failed lookup before a refusal (decision 16) is also `UPSTREAM_RPC`:
it says that the result could not be confirmed and that nothing was sent, and it is audited with
reason `rpc_unavailable`. When the lookup finds nothing, every refusal (failed checks, and the
`CONFLICT` of a closed deployment or of `submitControlIntent`'s own expiry) keeps its code,
`fields`, diagnostics and reason, and adds: "It was not found on the network. If you already sent
it yourself, check transaction `<hash>` before paying again.", because `NOT_FOUND` just after a
broadcast is not proof. Refusals without a lookup do not say this, except that a refused plain
`deposit` also names its hash to check before paying again. Structured error codes in OpenAPI and
the SDK are D4.

RPC gives a reverted simulation only a bare code (`Error(Contract, #103)`) and names the contracts
in its diagnostic events, so the message is translated from those (`depositSimulationFailure`), for
the contract that raised the code. A payer with too little XLM gets the trigger's `InvalidAmount`
(103), or `BalanceError` (10) from XLM's own contract when the payment would leave less than the
account's minimum balance. The second is explained as the payer's reserve only when the refused
transfer was out of the payer's account.

### App routes

**Proposed in this record:**

- `POST /api/deployments/:id/protected-swap/prepare`, body `{ amount, userAddress }` (the trigger
  page's existing field names, `LegacyTriggerPrepareSchema`), response as the API's prepare.
- `POST /api/deployments/:id/protected-swap/submit`, body `{ signedXdr }`, `?wait` as the API,
  response `TransactionStatus`.

Both are public and token-less: the payer's signature is the authorization, as on
`trigger` / `submit-trigger` and the `hosted-execution` routes. They are wrapped in
`deploymentServiceRoute(…, "public")` (`lib/deployments/service-route.ts:12-52`), as
`trigger` and `submit-trigger` are (`app/api/deployments/[id]/submit-trigger/route.ts:101`), and
rate-limited per IP as the hosted routes are (`lib/hosted-execution/routes.ts:60-69`): 120 a
minute per IP overall (`protected-swap:ip:<ip>`), and per deployment and IP 12 a minute for
prepare and 20 for submit. Decision 17 adds 30 prepares a minute per IP over all deployments
(`protected-swap:prepare-ip:<ip>`). It is checked first, so a preparation it refuses does not count
toward the 120. The windows are fixed and start at different times, so at most about 60 prepares can
fall into one window of the 120, and at least about 60 requests stay for submitting. A deployment that is not protected-capable is refused
("This deployment does not take protected swap payments").

- `middleware.ts`: add `/^\/api\/deployments\/[^/]+\/protected-swap\/(prepare|submit)$/` to
  `PUBLIC_PATHS`, next to the hosted-execution entry (`:32`).
- `lib/sandbox-paths.ts`: add both routes to `SANDBOX_PATHS`. A sandbox session may deploy
  Receive → Swap → Pay (every kind is in `SANDBOX_TEMPLATE_KINDS`, `lib/sandbox.ts:20-25`) and
  may already use `trigger` and `submit-trigger` (`lib/sandbox-paths.ts:82-84`); the protected
  routes are wallet-signed end to end and use no relayer key (the quote's read-only simulation
  uses the relayer's address only as a source account, `lib/stellar/contract-read.ts:79`).

The existing `trigger` and `submit-trigger` routes and the trigger page are unchanged in D2.

**Settled while building them (#1334):**

- The deployment id is lower-cased in the rate-limit key, because PostgreSQL reads a UUID in any
  letter case and each spelling would otherwise open another allowance.
- An unknown, unconfirmed or other-network deployment gives one answer, "Deployment not found".
- The refusal of a deployment that is not protected-capable writes no audit row: nothing about a
  swap payment was refused, and none of the reasons under "Audit" describes it.
- `submitControlIntent` writes `DEPLOY_TRIGGER` when it claims a token-less send, before the
  network answers. The status lookup used to read that row as proof that the network took the
  transaction, so a retry after an unanswered or refused send said `PENDING`. For `swap.execute`
  only the recorded acceptance counts now, so the retry says `UNKNOWN` or `REJECTED`, as on the
  API path.
- Reading the status of a sent swap costs an RPC lookup from an allowance of 60 a minute that a
  whole deployment shares, API tokens included. A resubmission with no token counts for its own
  transaction instead, so a stranger cannot use up the lookups that others depend on.

### Audit

Decision 5. **Proposed in this record:** two new `AuditAction` values (`lib/audit.ts`; `action`
is a string column, so no migration):

- `SWAP_PAYMENT_PREPARE_REFUSED`: a protected preparation refused or failed after the request
  was parsed (recognition refusal, a failed check, a quote, build or simulation failure, an RPC
  error).
- `SWAP_PAYMENT_SUBMIT_REFUSED`: a protected submission refused before sending (no matching
  intent, plain deposit, not a protected swap, expired first send, a failed check, `envelope`,
  `simulation`, an RPC error). A payment that the lookup finds landed is not a refusal and writes
  no such row (decision 16).

Metadata: `deploymentId`, `path` (`"api"` or `"app"`), `check` (a check name) or `reason`
(`no_matching_intent`, `plain_deposit`, `not_protected_swap`, `rpc_unavailable`), `intent` (when
one was found), `txHash` (the transaction's hash, when it decoded), `payer`, `tokenId` and
`tokenType` on the API path, and `message`. Never the envelope, signed or unsigned. `userId` is
the deployment owner on the API path, as `API_EXECUTE_PREPARED` does, and null on the public app
path. Malformed bodies and undecodable XDR (existing generic validation) and rate-limit refusals
write no row.

Successful protected preparations on the API path write the existing `API_EXECUTE_PREPARED` with
`intent`, `txHash`, `from`, `amount` and `protectedSwap: true`. Successful sends write what
`submitControlIntent` writes (see "Storage", step 4).

### SOW wording, as read here

The three notes under the decisions in #1265, for the D2 evidence (#1335):

- **Hash binding is new on the API path only.** App submissions already had to match their
  prepared transaction exactly (`WalletSubmissionPreparation`, through `trigger` and
  `submit-trigger`); the SOW's "Existing vs new" says that is "reused unchanged and not claimed".
  The new app routes also require the exact prepared hash (`envelope`), but that rule is not
  claimed as new on the app path. What is new is the swap intent, the check that each prepared
  swap transaction encodes it (on both paths), and intent binding for swap payments on the API
  deposit path, which had none.
- **Submission-time reads are not sending.** "All before anything is sent to Soroban RPC" reads
  as: the signed transaction is not sent (`sendTransaction`) before every check passes. The
  ledger re-read, the simulation and the lookup before a refusal (decision 16) at submission are
  RPC **reads**; every refusal happens before `sendTransaction`, and a submission with no stored
  intent makes no RPC call at all.
- **Errors are D2's clear messages; structured codes are D4.** "Mismatches are rejected with a
  clear error" is met by messages naming the check. Structured error codes in OpenAPI and the SDK
  are D4's "structured validation errors".

## Corrections to the issues, from the code

Checked against `develop` at `b172509d`:

1. **The snapshot has no trigger build for a Swap → Pay deployment.** Decision 3 and #1330 say
   "a snapshot trigger build other than `9404daa6…`". `pipelineSnapshot` records `wasmHash` only
   for policy-aware nodes (`lib/stellar/deploy.ts:209-221`), and a swap flow cannot be
   policy-aware. The build comes from the stored deploy transaction instead
   (decision 13).
2. **`readInstances` cannot be reused unchanged.** It ends at `:122`, not `:123`; it is
   private, compares each executable with the snapshot's `wasmHash` and throws otherwise, and
   returns raw XDR. #1331 needs a sibling, as described above.
3. **SDK version.** The app uses `@stellar/stellar-sdk` 16.4.1, whose `simulateTransaction`
   takes an `authMode` argument (`"enforce" | "record" | "record_allow_nonroot"`). 13.3.0 is a
   transitive dependency of `@trezor/blockchain-link`, not the app's SDK. The record passes
   `authMode: "enforce"` explicitly instead of relying on the default.
4. **Hosted-execution routes are not wrapped in `deploymentServiceRoute`.** `hostedPublicRoute`
   (`lib/hosted-execution/routes.ts:46-120`) has its own error handling, IP rate limits and
   per-action `withDeploymentWork`; only the owner visibility route uses
   `deploymentServiceRoute` (`:184`). The new routes follow `trigger` / `submit-trigger` for the
   wrapper and the hosted routes for rate limits.
5. **Line references that moved:** `assertControlTransaction`'s "any other action with
   arguments throws" is at `lib/api/v1/control-intent.ts:163` (not `:161`); the
   one-open-intent-per-node rule is at `:228-241` (not `:222-235`); the `actions` map ends at
   `:61`; in `control-submission.ts` the signed kind is at `:71-76` and the audit action at
   `:88-93`, inside the claim at `:59-113`; `contracts/actions/payer/src/lib.rs`'s
   `execute_payment` is now at `:417-453`. The others cited in #1330–#1335 are current:
   `soroswap.ts:180`, `contract-read.ts:71-145`, `execution-payments.ts:192-211`,
   `payment.ts:74-78`, `control-finality.ts:22-37`, `reconcile-control-intents.ts:47-50`,
   `retirement.ts:125`, `middleware.ts:32`, `control-submission.ts:41-46`.

## Verification

Each check needs a valid transaction accepted and an altered or mismatched one rejected, on both
paths (SOW §6.1 D2). Where each is tested:

| What                                                                                                             | Test                                                                                                                                                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Swap intent schema, realistic and adversarial                                                                    | #1331                                                                                                                                                                                                                                              |
| Recognition: every table row, Swap → Pay → Pay legacy, payer `NextSteps` non-empty refused, RPC failure an error | #1331 (mocked RPC; rows 1–5 assert no RPC call)                                                                                                                                                                                                    |
| `amount`, `tokens`, `minimum`, `expiry`, `time_bounds`, `auth` at preparation                                    | #1332, one altered transaction each                                                                                                                                                                                                                |
| `recipient`, `wiring` (code hashes included)                                                                     | #1331 through #1332                                                                                                                                                                                                                                |
| `floor` (cap and deployment value; floor − 1; stored intent below its floor)                                     | #1332                                                                                                                                                                                                                                              |
| `envelope` (raised fee, added memo)                                                                              | #1332, then on both paths                                                                                                                                                                                                                          |
| `simulation` (failure, shortfall, RPC error)                                                                     | #1332 helper; #1333 and #1334: `sendTransaction` never called, intent stays `PREPARED`                                                                                                                                                             |
| Every check again at submission, before sending                                                                  | #1333 (API), #1334 (app)                                                                                                                                                                                                                           |
| No stored intent → refused, no RPC call                                                                          | #1333 (API, SOW §6.1), #1334 (app)                                                                                                                                                                                                                 |
| Sent intent returns its status, no simulation                                                                    | #1333, #1334                                                                                                                                                                                                                                       |
| Decision 16: the exact transaction landed, was not found, or its lookup failed; one lookup at most               | #1333, #1334                                                                                                                                                                                                                                       |
| Plain `deposit` to a protected-capable deployment refused (API)                                                  | #1333                                                                                                                                                                                                                                              |
| An intent past `maxTime` (unsent, or sent and not landed) expired only with the proof                            | #1333                                                                                                                                                                                                                                              |
| SDK 0.3.0 parses prepare and submit responses                                                                    | #1333                                                                                                                                                                                                                                              |
| Unchanged: Receive → Pay (no new RPC call), old swap deployments, Swap → Split, policy, conditional              | #1333 regressions                                                                                                                                                                                                                                  |
| `execute_swap_v1` refused by existing submission routes                                                          | #1333, as regressions of existing allowlists, not claimed as new                                                                                                                                                                                   |
| §6.3 "Altered or mismatched swap transactions submitted to RPC: 0"                                               | Altered transactions are refused before any RPC call, so the tests assert no RPC call at all; refusals of the exact prepared transaction (live `wiring`/`recipient`, `simulation`, `expiry` by the clock) assert `sendTransaction` is never called |
