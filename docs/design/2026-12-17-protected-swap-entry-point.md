# Protected swap: a payer-signed minimum and quote expiry

> **Note 2026-12-21 (#1330):** D2 protects Receive XLM → Swap → Pay only, with Pay as the last
> step (owner decisions 3 and 12 in #1265). The splitter checks in "What D2 must check" (a
> splitter after the swapper, its recipients, no fixed-mode splitter) therefore do not arise in
> D2: a Swap → Split deployment keeps plain `deposit`. The "`min_out` is not far below the quote"
> check became the floor in decision 2. "New swap flows are paid only through the protected path"
> (in "What `min_out` protects") now holds for that shape only. See the
> [D2 design record](./2026-12-21-verified-swap-payments.md).
>
> **Corrected 2026-12-18 (#1282 rollout):** the testnet SWAPPER row held `b26ca591…`, built
> from `e8b0cd42` (public mirror `653d79ac`), not `e9482ff0…` (`e8b0cd42~1`, public
> `882dda28`) as "Building and registering" says. The two
> differ only by a comment, which moves the line numbers built into the binary; the D1 swapper
> keeps every entry point of both. Record:
> `docs/instawards/sprint-2/evidence/d1/07-registry-switch.txt`.
>
> **Amended 2026-12-18 (#1307):** the switch replaced the DEPOSIT_TRIGGER and SWAPPER
> rows in place (Goal 5, "Cutover"); the replaced builds were then registered again as
> retained rows, so both builds are registered. See "SOW wording, as read here".
>
> **Amended 2026-12-18 (#1277 implementation):** in `execute_step_protected`, the swapper
> reads its `asset_out` balance **before** the pre-authorization (steps 4–5 below), because
> `authorize_as_current_contract` covers only the next contract call; a read in between
> makes the router's nested transfer fail. The order of the input checks in step 3 (and in
> `execute_swap_v1`'s step 2) is not specified: it only decides which error code returns
> when two inputs are wrong.
>
> **Decided 2026-12-17; amended 2026-12-18 after a plan review.** This record fixes the
> contract design of Instawards Sprint 2, Deliverable 1, before any contract code is
> written. Decisions and their discussion: epic #1264 and its comments; work items
> #1275–#1282. The SOW is the contract and is not edited; where this record reads or
> narrows its wording, that is stated here. For what the contracts do today, read
> `contracts/triggers/deposit_trigger/src/lib.rs` and
> `contracts/actions/swapper/src/lib.rs`, not this file.

**SOW:** Deliverable 1, [`../instawards/sprint-2/sow.md`](../instawards/sprint-2/sow.md)
§4.1, §5.1 week 1, §6.1, §6.3 · **Date:** 2026-12-17 · **Network:** Stellar testnet only

## Problem

In a Receive XLM → Swap → Pay USDC flow the payer signs `deposit(from, amount)` on the
deposit trigger. Nothing else is signed. The swapper then computes its own minimum
output from the pool's spot price less a slippage percentage fixed at deployment
(`contracts/actions/swapper/src/lib.rs`, `do_swap`). If the price moves between the
preview and execution, the minimum moves with it, so the recipient can receive less
USDC than the quote the payer saw. A stale quote cannot be detected, because no expiry
travels with the payment. These are problems 1 and 3 in SOW §3.

The SOW asks for a new payer-signed entry point on new versions of the trigger and
swapper. The payer's signed call carries an approved minimum USDC output and a quote
expiry; the swapper enforces them; execution is rejected when the output is below the
minimum, the quote has expired or the swap fails; and the USDC payment runs only after
a successful swap. It must reuse execution-v1's payer authorization, single-use nonce
and ledger-expiry pattern, and leave the existing entry points unchanged.

## Goals

1. A new trigger function the payer signs, whose arguments include the minimum output,
   the output token and the quote expiry. Changing any of them invalidates the
   signature.
2. A new swapper function, callable only by the swapper's stored parent, that swaps
   exactly the amount it is given with the payer's minimum and refuses an expired
   quote.
3. One atomic transaction: if the swap is rejected or fails, nothing moves, and no USDC
   reaches the recipient.
4. Every existing entry point behaves exactly as before, on both contracts.
5. The new builds replace the DEPOSIT_TRIGGER and SWAPPER registry rows on testnet, so
   every new flow gets them, without breaking new execution-v1 Pay/Split flows.

## Non-goals

- **Upgrading or migrating deployed instances.** Existing deployments keep their code.
- **Changing `deposit`.** It stays on-chain, unchanged. For new swap deployments,
  Paiflow's app and API use only the protected path; each refusal ships with its
  replacement (app in D3, API in D2/D4).
- **Changing `execute_v1`, `mutate_v1` or `execute_v2`**, or `contracts/execution-v1.rs`
  and `contracts/conditional-v2.rs`. The new code lives in the trigger and swapper
  crates only, so the execution-v1 code compiled into the trigger is untouched.
- **A marker read function** such as `protected_swap_v1()` (owner decision 2026-12-18).
  A marker is self-asserted. The instance's executable WASM hash on the ledger is
  authoritative and can be cached, because neither contract can upgrade itself. D2
  reads it.
- **New event kinds.** The existing `deposit` and `swap` events are kept.
- **Other flow shapes or assets.** Receive XLM → Swap → Pay (or percentage Split) USDC
  only. Swap → fixed-amount Split is not offered for new flows (see "What `min_out`
  protects").
- **Smart-contract (`C…`) payers.** See "Authorization".
- **Mainnet.**

## Design

### Signatures

Names confirmed by the owner 2026-12-18. The app matches function names exactly
(`lib/api/v1/execute.ts:144`), so they are fixed from here on.

```rust
// Deposit trigger (new)
pub fn execute_swap_v1(
    env: Env,
    payer: Address,
    asset: Address,          // input token (XLM SAC); must equal the stored asset
    amount: i128,            // input amount, > 0
    nonce: BytesN<32>,       // single-use per payer
    expires_at_ledger: u32,  // quote expiry; now < expires_at_ledger <= now + 720
    asset_out: Address,      // output token (USDC SAC) min_out is denominated in
    min_out: i128,           // minimum swap output, > 0
);

// Swapper (new)
pub fn execute_step_protected(
    env: Env,
    asset: Address,          // must equal the stored asset_in
    amount: i128,            // exactly what the parent just transferred
    asset_out: Address,      // must equal the stored asset_out
    min_out: i128,
    expires_at_ledger: u32,
);
```

**Why `asset_out` is signed** (owner decision 2026-12-18). On-chain it is not needed for
safety: the payer's signature names the trigger contract, whose next step and whose
swapper's output token are set only in their constructors. It is added because:

- the payer's wallet then shows which token `min_out` is denominated in;
- D2 must check that the prepared transaction "encodes … token identifiers" (SOW §4.1
  D2) and show altered transactions rejected for "tokens" (§6.1). Without it only the
  input token is in the transaction;
- a flow wired to a swapper with a different output token is refused instead of
  paying `min_out` units of the wrong token;
- it cannot be added after the upload without another upload and registry switch.

### Authorization

- **Payer.** `payer.require_auth()` covers every argument of `execute_swap_v1`,
  including `asset_out`, `min_out` and `expires_at_ledger`. A third party cannot lower
  the minimum or extend the expiry: any change invalidates the signature (SOW §3.9,
  "approved limits passed without the payer's authorization").
- **`require_wallet(payer)`** applies, as in `execute_v1` (owner decision 2026-12-18):
  payers are `G…` accounts only. The SOW names only Freighter and a Node testnet key.
- **Swapper.** `execute_step_protected` is gated by the same stored-parent
  `parent.require_auth()` as `execute_step` (`contracts/actions/swapper/src/lib.rs:137-141`).
  The trigger is the direct invoker, so invoker authorization satisfies it; nothing
  else can call it, including another flow's trigger.
- **Reading of SOW §3.9.** The SOW's risk table says the limits reach the swapper
  "only through the existing parent-authorized call". This design adds a **new**
  swapper function behind the **existing** parent gate rather than changing
  `execute_step`, because `execute_step`'s arguments are fixed and must stay unchanged.
  SOW §5.1 week 1 says "through the parent-authorized call" without "existing", which
  supports this reading.

### Funds flow

`execute_swap_v1`, in order:

1. Refuse on a conditional-v2 trigger (`require_not_v2`; only in feature-on builds,
   see #1276) and on a policy-configured trigger (`execution_v1::require_legacy`).
2. Check `asset` equals the stored asset; `amount > 0`; `min_out > 0`; the expiry
   window; `require_wallet(payer)`; exactly one next step.
3. `payer.require_auth()`.
4. Reject a used `(payer, nonce)`; store it until expiry.
5. Extend the contract instance's TTL (`bump_ttl`), as every existing entry point does.
6. `transfer_exact` `amount` from the payer to the trigger, then from the trigger to
   the swapper. (`transfer_exact` checks both balances move by exactly `amount`.)
7. Invoke the swapper's `execute_step_protected` with a plain `invoke_contract` (never
   `try_invoke`), so any failure below reverts the whole transaction.
8. Emit the existing `deposit` event, `(deposit, payer) → amount`, **after**
   forwarding, as `execute_v1` does (owner decision 2026-12-18). Plain `deposit` emits
   before forwarding. A failed transaction emits no events either way.

`execute_step_protected`, in order:

1. Extend the contract instance's TTL (`bump_ttl`), as `execute_step` does.
2. `parent.require_auth()`.
3. Check the expiry window; `asset` equals the stored `asset_in`; `asset_out` equals
   the stored `asset_out`; `amount > 0`; `min_out > 0`.
4. Record the swapper's `asset_out` balance. This must come before the
   pre-authorization, which covers only the next contract call.
5. Pre-authorize the router's nested `asset_in.transfer(swapper → pair, amount)`, as
   `do_swap` does.
6. Call the router's `swap_exact_tokens_for_tokens` with `amount`, `min_out` as
   `amount_out_min`, the path `[asset_in, asset_out]`, the swapper as recipient and the
   deadline, then measure the **balance increase**. Require it to be ≥ `min_out`. This
   is the swapper's own backstop, and it is independent of the router's return value
   (owner decision 2026-12-18): the guarantee rests on tokens actually received, so a
   router that reports more than it delivers is rejected, and `asset_out` already held
   by the swapper never counts toward `min_out`. Cost: two balance reads. The
   subtraction uses checked arithmetic.
7. Transfer exactly that increase to the single next step and call its `execute_step`.
8. Emit the existing `swap` event.

The protected path is written as its own function, not as a change to `do_swap`, so the
existing `execute_step` and `receive_and_forward` code paths are not edited. It swaps
exactly `amount` and forwards exactly what that swap produced: funds already sitting
in the swapper are neither swapped nor forwarded. (`receive_and_forward` is
permissionless and can leave idle balances; see
`docs/soroban-smart-contracts.md` §4.1.1.)

### Expiry and nonce

- **One ledger-based expiry**, `expires_at_ledger`, with execution-v1's rule:
  accepted when `now < expires_at_ledger <= now + 720` (`contracts/execution-v1.rs:355`).
  The trigger and the swapper both check it. In one atomic transaction the swapper's
  check cannot disagree with the trigger's; it matters only if another parent ever
  calls the swapper, and it is cheap.
- **The app's quote lifetime** is short (about 60 s, D3/D4), and the transaction's
  `maxTime` ends no later than the expiry ledger's expected close time (D2 checks it).
- **Router deadline** stays `now + the swapper's stored deadline_secs`, as on the
  existing paths (owner decision 2026-12-18). Within one transaction the ledger time is
  fixed, so it cannot fail; `expires_at_ledger` is the real quote expiry.
- **Nonce.** `PolicyKey::Nonce(payer, nonce)` in temporary storage, set before any
  funds move and kept until `expires_at_ledger`, exactly as `execute_v1` does. Its TTL
  ends at the expiry ledger and the last accepted ledger is `expires_at_ledger - 1`, so
  there is no window in which an expired-but-forgotten approval could replay. The key
  cannot collide with `execute_v1` nonces: `execute_v1` needs a policy-configured
  trigger, and the protected path refuses one. Using the execution-v1 key on a legacy
  trigger is sound because `has_policy` checks only the instance keys Root, Pay and
  Split (`contracts/execution-v1.rs:309-312`).

### The minimum

- The protected path passes the payer's `min_out` to the router as `amount_out_min` and
  checks it again itself. The slippage-based minimum is **not** applied on this path:
  the SOW's tools table (§3.5 "Why Stellar", line 123) says the new swapper calls the
  router "with the payer-approved minimum output instead of the slippage set at
  deployment". The existing paths keep the slippage-based minimum unchanged.
- Because the slippage floor is dropped, D2 refuses a `min_out` far below the quote
  (see "What D2 must check").

### What `min_out` protects (owner decision A)

`min_out` is the minimum **swap output delivered to the next step**. The recipient's
guaranteed minimum follows from that step's setting (payer:
`contracts/actions/payer/src/lib.rs:434-444`; splitter:
`contracts/actions/splitter/src/lib.rs:599-621`):

| Next step                                               | Recipient's guaranteed minimum                                                                                                         |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Pay, full amount                                        | `min_out`                                                                                                                              |
| Pay, percentage                                         | that share of `min_out`, rounded down (`contracts/payment-math.rs:1-3`)                                                                |
| Pay, fixed amount                                       | min(fixed, `min_out`)                                                                                                                  |
| Split, percentages (covered, owner decision 2026-12-18) | each recipient's share of `min_out` under the splitter's rules: percentage shares rounded down; the last recipient takes the remainder |
| Split, fixed amounts                                    | **none per payment**: not offered after a swap (owner decision 2026-12-18, below)                                                      |

**Fixed-amount Split after a swap is not offered** (owner decision 2026-12-18). A
fixed-amount splitter does not pay per payment: it adds each incoming amount to a running
balance and pays every recipient only once that balance reaches the fixed total;
otherwise it emits `shortfall` and keeps the USDC
(`contracts/actions/splitter/src/lib.rs:625-667`, `:724-725`). A protected swap into one
can meet `min_out` and still pay every recipient 0 in that transaction, so no per-payment
minimum exists. Because new swap flows are paid only through the protected path, the
builder's flow validation refuses a fixed-amount Split downstream of a swap in new flows
(an app rule, tracked on #1280); percentage Split and every Pay setting stay allowed.
Existing deployments are unaffected: they run the old swapper and plain `deposit`. D2
also refuses a protected-swap transaction whose deployment has a fixed-mode splitter
after the swapper, in case such a flow was created before the rule.

The SOW's promise, "the recipient never receives less USDC than the minimum the payer
approved", applies directly to full-amount Pay, which is the SOW's workflow. The D3/D4
previews show both values, and all evidence runs use full-amount Pay. Letting the payer
approve the recipient's minimum and deriving `min_out` from it is noted on #1266/#1267
and decided at D3; it needs no contract change.

### Refusals and error codes

The codes below are an owner decision (2026-12-18). They become part of each contract's
interface at upload. The trigger reuses execution-v1's codes for the same conditions
`execute_v1` reports, so `contracts/execution-v1.rs` is not edited and existing error
translations apply. The swapper keeps its existing codes and adds only `Expired`.

Trigger (`ExecutionError`, `contracts/execution-v1.rs:12-23`; no new codes):

| Condition                                        | Error                                                      |
| ------------------------------------------------ | ---------------------------------------------------------- |
| Policy-configured trigger (Root, Pay or Split)   | `Unsupported` (106)                                        |
| Not exactly one next step                        | `Unsupported` (106)                                        |
| `asset` differs from the stored asset            | `Unauthorized` (104)                                       |
| `amount <= 0` or `min_out <= 0`                  | `InvalidAmount` (103)                                      |
| Expired, or more than 720 ledgers ahead          | `Expired` (107)                                            |
| Payer is not a `G…` account                      | `InvalidInput` (102)                                       |
| Not signed by the payer, or any argument changed | host authorization error                                   |
| `(payer, nonce)` already used                    | `Replayed` (108)                                           |
| Payer's XLM balance below `amount`               | `InvalidAmount` (103), from `transfer_exact`               |
| Balances did not move by exactly `amount`        | `InvalidAmount` (103), from `transfer_exact`               |
| Balance arithmetic overflow                      | `ArithmeticOverflow` (109), from `transfer_exact`          |
| Next step has no `execute_step_protected`        | host error from `invoke_contract`; the transaction reverts |

A trigger cannot inspect another contract's code on-chain, so a next step that is not a
new swapper is not detected by the trigger: the call traps and everything reverts.

Swapper (`Error`, `contracts/actions/swapper/src/lib.rs:37-46`; one new code):

| Condition                                                        | Error                                                                                  |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Caller is not the stored parent                                  | host authorization error                                                               |
| Expired, or more than 720 ledgers ahead                          | `Expired` (9, **new**)                                                                 |
| `asset` ≠ stored `asset_in`, or `asset_out` ≠ stored `asset_out` | `Unauthorized` (2)                                                                     |
| `amount <= 0` or `min_out <= 0`                                  | `InvalidAmount` (3)                                                                    |
| Router rejects (below minimum, no liquidity, any failure)        | the router's error propagates                                                          |
| Balance increase below `min_out`                                 | `InsufficientOutput` (4)                                                               |
| Balance-increase arithmetic overflow                             | `InvalidAmount` (3), as `do_swap` uses for overflow (the swapper has no overflow code) |
| Deadline overflow                                                | `BadDeadline` (6)                                                                      |

### What D2 must check

On-chain, the guarantee holds only if the trigger's next step is a genuine new swapper
whose next step is the payer or splitter. Contracts cannot check each other's code, so
D2 (and D4 through the API) must check, before returning a transaction for signing and
again at submission:

- the executable WASM hashes of the trigger, the swapper and the payer or splitter,
  read from the ledger and compared with trusted hashes;
- the wiring from `pipelineSnapshot`: trigger → swapper, the swapper's parent is the
  trigger, swapper → payer or splitter, and the recipient(s) against the deployed
  configuration;
- that no fixed-mode splitter follows the swapper (see "What `min_out` protects");
- the signed arguments against the stored intent: amount, `asset`, `asset_out`,
  `min_out`, `expires_at_ledger`, the transaction's time bounds, and the authorization
  entries (root `execute_swap_v1` on the trigger, with the nested
  `transfer(payer → trigger, amount)`);
- that `min_out` is not far below the quote.

### Building and registering

- **The D1 trigger is built without conditional-v2 code** behind a Cargo feature that is
  off by default (#1276). The registered trigger `2bd7fd8d…` predates conditional v2,
  and the legacy registry slot refuses any build exporting `*_v2` methods
  (`lib/stellar/conditional-artifact-config-schema.ts:57-90`). The new trigger is
  therefore today's registered trigger plus `execute_swap_v1`.
- **Reproducibility.** The release `.wasm` embeds source paths and panic line numbers,
  and absolute `CARGO_HOME` and rustup paths. Any edit to these sources, even a comment,
  changes the hash. The recorded recipe (Rust 1.95.0, `--locked`,
  `CARGO_HOME=$HOME/.cargo`, rustup under `$HOME/.rustup`) reproduces the registered
  builds byte for byte from their pin commits: `ebe8692e` → DEPOSIT_TRIGGER `2bd7fd8d…`
  and PAYER `dcfc03ef…`; `e8b0cd42~1` → SWAPPER `e9482ff0…`. `contracts/` is frozen
  after the end-to-end tests (#1279) until the trusted build is uploaded (#1282).
- **Trusted builds.** The app keeps its existing trusted-hash lists byte-identical and
  adds a separate set for the new trigger, which counts as mutation-capable (#1280).
  Without it, every new execution-v1 Pay/Split deploy would fail once the registry
  switches. Nothing checks the SWAPPER hash, and the factory needs no change.
- **Cutover** ([runbook](../protected-swap-rollout.md), #1281; rollout #1282): build once → release the app that trusts the new
  hash → upload only the two files and extend their TTL → switch the DEPOSIT_TRIGGER
  and SWAPPER rows in one transaction, checking each row's current hash → restart every
  service that caches hashes → republish affected flow-template versions → the owner
  updates `.env.local` and the Railway hash values. `contracts:update-hashes` and
  `contracts:upload` are not used: they write every row. No app rollback below the
  trusting release once a deployment uses the new trigger.

### SOW wording, as read here

- **"Registered alongside the existing ones."** The registry keeps one **active** row
  per `(kind, network)`, which new deployments and new flow-template publications use,
  plus **retained** rows (#1307). The new builds are the active DEPOSIT_TRIGGER and
  SWAPPER rows; the builds they replaced, trigger `2bd7fd8d…` and swapper `b26ca591…`,
  are retained, so both are registered, and published template versions that pinned the
  old trigger prepare again
  ([runbook](../protected-swap-rollout.md#keep-the-replaced-builds-registered-1307);
  record: `docs/instawards/sprint-2/evidence/d1/07-registry-switch.txt`). The old builds
  stay installed on-chain and trusted, and existing deployments keep their code. A new
  template kind would be a "new contract template", which SOW §3.7 puts out of scope.
  TTL maintenance keeps extending the code deployed instances run
  (`lib/stellar/ttl-maintenance.ts:353,419`), so old builds stay covered after the
  switch.
  [Superseded by #1307, 18 December 2026; as first written:] "The registry holds one row
  per `(kind, network)`, so the DEPOSIT_TRIGGER and SWAPPER rows are **replaced**."
- **"The existing execute_v1 and execute_v2 entry points are unchanged."**
  `execute_v1`: its code is not edited, and regression tests run it on the shipped
  bytes. `execute_v2`: the registered trigger `2bd7fd8d…` never had it (it predates
  conditional v2); conditional deployments keep their own pinned builds (tag
  `conditional-v2-artifacts`, which rebuilds `8ad4a907…`); the D1 trigger is built
  without that code.
- **"Through the existing parent-authorized call."** See "Authorization".
- **"The recipient never receives less USDC than the minimum the payer approved."** See
  "What `min_out` protects".

### Unchanged entry points

How each is shown unchanged: **spec** = its exported spec entry is byte-identical to the
registered build's (the gated or edited builds cannot match byte for byte; see
"Reproducibility"); **tests** = the existing tests pass unedited; **shipped** =
regression tests run against the release `.wasm` that will be uploaded (#1279).

- Trigger: `__constructor`, `deposit`, `execute_v1`, `mutate_v1`, `capabilities`,
  `config_revision`, `field_policy`, `current_config`, `next_steps`, `asset`: spec,
  tests, shipped (`deposit`, `execute_v1` Pay and Split, `mutate_v1`).
- Swapper: `__constructor`, `execute_step`, `receive_and_forward`, `asset_in`,
  `asset_out`, `slippage_bps`, `router`, `deadline_secs`, `next_steps`: spec, tests.
  The swapper's `Error` type gains `Expired = 9`, so the type's spec entry changes;
  the existing codes keep their values.

## Verification

Each SOW §6.1 / §6.3 item and the test that proves it. Unit tests are in the swapper
(#1277) and trigger (#1278) crates; end-to-end tests with the real trigger, swapper and
payer are under `contracts/actions/payer/tests/` (#1279), including a variant on the
shipped `.wasm` files.

| SOW item                                                                            | Test                                                                                                                                                           |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Successful swap meeting the approved minimum                                        | #1277 output ≥ `min_out` forwarded in full; output exactly `min_out` accepted. #1279 full-amount Pay: recipient ≥ minimum, balances exact                      |
| Rejection of below-minimum output                                                   | #1277 output one unit below rejected; #1279 no-payment proof                                                                                                   |
| Rejection of expired quotes                                                         | #1277/#1278 `now` and `now + 721` rejected, `now + 1` and `now + 720` accepted; #1279 no-payment proof                                                         |
| Rejection of failed swaps                                                           | #1277 router error propagates; #1279 no-payment proof                                                                                                          |
| Rejection of replayed approvals                                                     | #1278 same approval in a new transaction → `Replayed`; #1279 no second payment                                                                                 |
| Rejection of unauthorized callers                                                   | #1277 non-parent and another flow's trigger rejected; #1278 unsigned call, and changed `asset_out`, `min_out` or expiry under the signature                    |
| No USDC paid after a rejected swap                                                  | #1279: recipient USDC and payer XLM unchanged, no contract keeps funds (below minimum, expired, failed swap)                                                   |
| Wrong output token                                                                  | #1277 `asset_out` ≠ stored → rejected, nothing swapped                                                                                                         |
| Idle funds untouched                                                                | #1277 idle `asset_in`/`asset_out` in the swapper are neither swapped nor forwarded                                                                             |
| Percentage, fixed and Split minimums                                                | #1279 each recipient ≥ its derived minimum (Pay: percentage, fixed; Split: percentages). Fixed-amount Split after a swap is refused by flow validation (#1280) |
| §6.3 "Swaps executed below the payer-approved minimum: 0"                           | Below-minimum tests above                                                                                                                                      |
| §6.3 "Expired quotes executed on-chain: 0"                                          | Expiry tests above                                                                                                                                             |
| Existing entry points unchanged                                                     | "Unchanged entry points" above; #1276 recipe proof and spec equality                                                                                           |
| §5.1 "Check XLM/USDC liquidity on testnet Soroswap" (and the risks table, line 166) | #1282: reserves, ledger and time recorded as evidence before the runs                                                                                          |
| Deployed through the factory and registry; IDs and hashes                           | #1282 testnet rollout and evidence                                                                                                                             |
