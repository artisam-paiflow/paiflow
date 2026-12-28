# Quote approval on the payment page

> **Decided 2026-12-28.** This record fixes the design of Instawards Sprint 2, Deliverable 3, before
> any code is written, so #1396–#1399 implement one agreed design. **Owner decisions** 1–6 were made
> on 2026-12-28 and are in epic #1266. Everything else is a **design choice** made here, which the
> implementing issues may correct with a reason. File and line references are to `develop` at
> `26f3cdf5` and describe the code as it was then. For what the code does later, read the code.

**SOW:** Deliverable 3, [`../instawards/sprint-2/sow.md`](../instawards/sprint-2/sow.md) §3.10,
§4.1, §5.1 week 3, §6.1, §6.3 · **Date:** 2026-12-28 · **Network:** Stellar testnet only ·
**Builds on:** [D1](./2026-12-17-protected-swap-entry-point.md) and
[D2](./2026-12-21-verified-swap-payments.md)

## Problem

D2 built the server half: `protected-swap/prepare` quotes, builds, checks and stores a payment, and
`protected-swap/submit` sends only that payment. `/trigger/:deploymentId` does not use it. It signs a
plain `deposit` (`components/deploy/trigger-button.tsx:557-564`), so the payer sees no quote, no
minimum and no expiry.

Two gaps stand in the way:

- The prepare response has four fields and nothing to preview (`lib/swap-payments/service.ts:166-172`).
- `tx-status` cannot prove that a swap payment expired. `walletSubmissionHasExpired()` reads
  `WalletSubmissionPreparation` and the deploy transaction
  (`lib/stellar/wallet-submission-expiry.ts:42-71`), and swap payments are `WalletControlIntent` rows.
  A payer whose quote expired in the wallet could not pay again from that browser.

## Goals

1. The payer approves one specific quote before the wallet is asked for anything.
2. What the page shows is what the server stored and what the wallet signs.
3. An expired quote cannot be signed from the page, and the payer can always get a new one.
4. Every other flow on `/trigger/:id` keeps today's screen.

## Non-goals

- API, OpenAPI and SDK changes, caller-set limits and structured error codes (D4).
- Quotes for Swap → Split or any other flow; contract changes; mainnet.
- Automatic refresh of a quote.
- Stopping a direct `deposit` call on the contract. Anyone can still make one outside Paiflow, and no
  server can prevent it.

## Owner decisions (2026-12-28)

1. **The quote comes after connecting the wallet.** Connect, prepare, then show the stored values.
   There is no public quote route and no change to D2's rules. SOW §3.10 lists quote, approve, then
   build. Here the transaction is built first, and nothing is signed before approval.
2. **A quote stays valid for 50 seconds** (`SWAP_VALIDITY_SECONDS`), including reading, approving and
   signing. It is timed on a real phone once #1397 works, and lengthened only if payers run out of
   time.
3. **The payer cannot change the minimum.** They approve the server's minimum or do not pay.
4. **The recipient's guaranteed minimum is the main figure**, with the swap's `min_out` beside it when
   they differ. Fixed-amount Pay after a swap stays allowed, and the page says when USDC stays in the
   Pay contract.
5. **Swap → Split stays on the plain `deposit`.** `d3.md` says that it is not covered.
6. **The four phone-check suggestions go on the new screen.** Three of them are also fixed for other
   flows in #1401. A lasting result for other flows is #452, after D3.

## Design

### Which screen a deployment gets

`app/trigger/[deploymentId]/page.tsx` calls `recogniseSwapSnapshots(d)`
(`lib/swap-payments/recognition.ts:183`) after its existing `notFound()` check (`:74-80`), so
conditional, policy-v1 and closed deployments are already settled. It reads the database row only.

| Answer                              | Screen                                                                          |
| ----------------------------------- | ------------------------------------------------------------------------------- |
| `candidate`                         | The new screen                                                                  |
| `refused`                           | "This payment page can't take payments", with no pay button. Never the old one. |
| `legacy`, `policy` or `conditional` | Today's behaviour                                                               |

A `candidate` or `refused` deployment on another network is `notFound()`, as policy-v1 deployments
are (`:52`). The live contracts are checked by prepare, whose refusal the screen shows.

### Components

- **`components/deploy/swap-payment-form.tsx`**: the new screen's state and actions.
- **`components/deploy/swap-quote-preview.tsx`**: draws the terms. No fetching.
- **`trigger-button.tsx` is not changed.** It connects, prepares and signs in one run, and each of its
  three wallet paths ends in `submitTrigger()` (`:544`). Stopping it halfway for approval would touch
  every flow. The review-then-sign screen for policy payments already has the right shape: it holds
  one connection between two steps (`components/deploy/hosted-payment-form.tsx:276-296`, `:419-487`).

The new screen reuses these shared pieces as they are:

| Need                                                   | Existing code                                                                                    |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| Connect: extensions, saved wallet, phone picker, retry | `connectSelectedWallet()` (`selected-wallet-connection.ts:346`)                                  |
| Drop a wallet forgotten in another tab                 | `useDropForgottenConnection()`, `wasForgotten()` (`saved-wallet.ts`)                             |
| "Approve in Freighter" dialog on a phone               | Built into that connection (`promptedWalletConnect`, `:57`)                                      |
| Record before signing, release after a refusal         | `signWithRecovery()` (`lib/wallet-signing-recovery.ts:57`)                                       |
| Pending record and lock                                | `lib/contract-call-pending.ts`, with the same key as the old screen                              |
| End a wallet request that can no longer land           | `useSigningExpiry()` (`lib/hooks/use-signing-expiry.ts:19`)                                      |
| Follow a sent payment                                  | `pollTxStatus()` (`lib/tx-status-poll.ts`)                                                       |
| Other unresolved actions on this deployment            | `assertNoPendingDeploymentRequest()`, `readAllowancePendingHash()`, as `trigger-button.tsx` does |

**Lantern's own frame** is the one path `connectSelectedWallet()` does not have. When
`selectLanternWallet(network)` returns a wallet (`components/deploy/lantern-wallet.ts:307`), the screen
uses its `getAddress()` and `signTransaction()` as the connection, and calls `disconnect()` on unmount.
The Lantern browser extension on desktop goes through `connectSelectedWallet()`.

`TriggerClient` keeps the old screen. Its header gets the network chip
(`data-testid="network-chip"`), and so do the new screen and the refused message.

### States

```
amount ──Get quote──▶ connecting ──▶ quoting ──▶ quoted ──time──▶ expired
  ▲                       │             │          │ ▲               │
  └──cancelled or failed──┴─────────────┘   Approve│ │refused in     │Get a new quote
                                            and sign▼ │the wallet     ▼
                                                 signing          quoting
                                                    │
             ┌──────────────signed in time──────────┤
             ▼                                      │expired, or no clear answer
         submitting ──▶ confirming ──▶ paid         ▼
             │              │     └──▶ failed    resolving ──proof──▶ expired
             └─▶ refused ───┴──no final answer──▶ unknown ──Check status──▶ confirming
```

| State                   | What the payer sees                                                        | Leaves when                                                                                                                         |
| ----------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `amount`                | Amount field, saved wallet notice, one button                              | A valid amount and a press                                                                                                          |
| `connecting`, `quoting` | Progress, amount locked                                                    | Prepared → `quoted`. Cancelled or failed → `amount`, with the reason                                                                |
| `quoted`                | Preview, countdown, "Approve and sign". `fresh`, then `expiring`           | Press → `signing`. Signing cut-off reached → `expired`. "Change amount" → `amount`                                                  |
| `expired`               | Old preview marked expired, no sign button, "Get a new quote"              | Press → `quoting`                                                                                                                   |
| `signing`               | "Waiting for Freighter", preview still visible                             | Signed before `maxTime` → `submitting`. Explicit refusal, or the wallet was never asked → `quoted` or `expired`. Else → `resolving` |
| `resolving`             | "This quote expired. Nothing was sent. Making sure it can't be paid…"      | Proof → `expired`. Found on-chain → `paid` or `failed`                                                                              |
| `submitting`            | "Sending payment"                                                          | The answer, see "Submission answers"                                                                                                |
| `confirming`            | "Waiting for the network"                                                  | `SUCCESS` → `paid`. `FAILED` → `failed`. `EXPIRED` → `expired`. No answer in 60 s → `unknown`                                       |
| `refused`               | The reason at once, then "Making sure it can't be paid…"                   | As `confirming`; the reason stays on the page                                                                                       |
| `unknown`               | Hash, explorer link, "Check status", "Don't pay again until this is known" | "Check status" → `confirming`                                                                                                       |
| `paid`                  | Amount, recipient, hash, explorer link                                     | "Make another payment" → `amount`, field empty                                                                                      |
| `failed`                | "The payment failed. No XLM was swapped and no USDC was paid.", hash       | "Get a new quote" → `quoting`                                                                                                       |

- One button starts a quote. It says "Get quote" when a wallet is saved, and "Connect wallet and get
  quote" when none is.
- **There is no "Confirm amount" step.** The press uses the amount in the field, so an "unconfirmed
  amount" cannot occur here. An invalid amount shows its own message. `?amount=` fills the field and
  never starts a quote.
- Messages that matter stay on the page. A toast can vanish while the payer is in the wallet app.

### The app's prepare response

`POST /api/deployments/:id/protected-swap/prepare` keeps its four fields and adds two:

```jsonc
{
  "data": {
    "xdr": "AAAA…",
    "networkPassphrase": "Test SDF Network ; September 2015",
    "network": "testnet",
    "expiresAt": "2026-12-28T09:00:50.000Z", // maxTime
    "serverTime": "2026-12-28T09:00:03.412Z", // when this response was built
    "terms": {
      "amountStroops": "1000000000", // intent.amountStroops
      "estimatedOutStroops": "100000000", // intent.quote.amountOutStroops
      "minOutStroops": "99000000", // intent.minOutStroops
      "expiresAtLedger": 1234567, // intent.expiresAtLedger
      "recipient": {
        "address": "G…", // intent.pay.recipient
        "setting": { "mode": "percentage", "percentageBps": 5000 },
        "minimumStroops": "49500000", // recipientMinimum()
        "remainder": "always", // "none" | "possible" | "always"
      },
      "contracts": {
        "trigger": "C…",
        "swapper": "C…",
        "pay": "C…",
        "asset": "C…",
        "assetOut": "C…",
      },
    },
  },
}
```

`setting` is one of `{ mode: "full" }`, `{ mode: "percentage", percentageBps }` or
`{ mode: "fixed", amountStroops }`. "Full" is stored as 10,000 bps.

- `swapPaymentTerms(intent: SwapIntent)` in `lib/swap-payments/terms.ts` builds `terms` from the
  stored intent, and nothing is quoted again. The body gets a Zod schema in
  `lib/swap-payments/schema.ts`, which the page uses to parse it.
- **The partner API's response does not change.** `prepareSwapPayment()` serves both paths
  (`app/api/v1/deployments/[id]/execute/route.ts:97`), and SDK 0.3.0 refuses an `intent`, `txHash` or
  `walletAddress` without a policy-v1 `execution`. The service therefore returns
  `{ prepared, intent }`. The API route returns `prepared` alone, and the app route adds the two
  fields.
- The page computes the hash itself from `xdr`, as `signWithRecovery()` does.

### The recipient's minimum

```ts
/** What the Pay step sends its recipient when the swap delivers `outStroops`. */
export function recipientMinimum(
  pay: Pick<SwapIntent["pay"], "amountStroops" | "percentageBps">,
  outStroops: string,
): string;
```

It mirrors `execute_payment` (`contracts/actions/payer/src/lib.rs:417-446`), in `bigint`:

| Setting                | Result at `min_out`                                                       | USDC left in the Pay contract                                    |
| ---------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Full (10,000 bps)      | `min_out`                                                                 | `none`                                                           |
| Percentage, under 100% | `min_out × bps / 10,000`, rounded down (`contracts/payment-math.rs:3-11`) | `always`                                                         |
| Fixed                  | The smaller of the fixed amount and `min_out`                             | `always` if `min_out` is above the fixed amount, else `possible` |

Each result never falls when the output rises, so its value at `min_out` is a true minimum. USDC stays
because Pay is the last step on this path (D2 decision 12), and only the Pay contract's admin can take
it out. The page says so for `possible` and `always`.

### Countdown and signing cut-off

The countdown runs to `maxTime` (`expiresAt`). That is the earlier of the two limits: D2 sets it
before the ledger in which the contract would refuse the payment.

```
elapsed   = max(performance.now() − perfAtReceipt, Date.now() − dateAtReceipt)
remaining = expiresAt − serverTime − elapsed
```

`serverTime` removes the phone clock's error. Two clocks are needed after that: `performance.now()`
can pause while a phone sleeps, and `Date.now()` can be changed by the user. Taking the larger can only
end a quote early, never late. The server still refuses a late first send by its own clock.

| Constant (`lib/swap-payments/terms.ts`) | Value | Why                                                                                                                                 |
| --------------------------------------- | ----- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `SWAP_EXPIRING_SECONDS`                 | 15    | The preview turns to `expiring`. Enough for a desktop signature, and a warning on a phone.                                          |
| `SWAP_SIGN_CUTOFF_SECONDS`              | 5     | `expired` starts here and signing is blocked. Ledgers close about every 5 s, so later approvals may have no ledger left to land in. |

- The check runs on every tick, when the page becomes visible, and again when the button is pressed. A
  paused phone page cannot offer a stale quote.
- A signature is submitted if any time is left before `maxTime`, not only before the cut-off.
- The countdown is announced to screen readers at `expiring` and `expired`, not every second.
- #1397's phone timing may change both values, and `SWAP_VALIDITY_SECONDS` with them (owner
  decision 2).

### Expiry while the wallet is open

Paiflow cannot withdraw a request that a wallet already shows. The payer may still approve it there.
Then:

- the page does not submit a signature that arrives at or after `maxTime`;
- the server refuses it too (`lib/api/v1/control-submission.ts:63-67`), and the network never accepts
  a transaction past its time bounds;
- the page goes to `resolving`, because the wallet was asked and the record is still there.

### When the payer may pay again

The pending record is written just before the wallet is asked and holds only a hash. It is released in
three cases, which are today's rules:

1. the server's proof: `SUCCESS`, `FAILED` or `EXPIRED` from `tx-status`;
2. the wallet's explicit refusal (`isExplicitSigningRejection()`);
3. the wallet was never asked (`walletNeverAsked()`).

Never by the countdown, a refusal from our server, or a timeout. While a record exists, "Get a new
quote" is disabled, so a new quote does not run down behind it. A quote that never reached the wallet
has no record, and can be replaced at once.

The proof needs a ledger that closed after `maxTime`, and an open wallet request is checked every 15 s.
A payer who lets a quote expire in the wallet therefore waits up to about 20 s after expiry. This is
accepted for now and is part of the phone timing check.

### `tx-status` for swap payments

`walletSubmissionHasExpired(deploymentId, txHash)` also looks for a `WalletControlIntent` with this
`txHash` (unique), this deployment and network, and action `swap.execute`:

| Intent state                | Answer when RPC says `NOT_FOUND`                                                                                                        |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `EXPIRED` (set by the cron) | `EXPIRED`, with no further RPC call. The cron already had the proof.                                                                    |
| `PREPARED`                  | `EXPIRED` only if `lookUpExpiry()` proves it from the intent's `maxTime` and `preparationLedger` (`lib/stellar/allowance-status.ts:65`) |
| `SUBMITTING` (sent)         | The same proof. A closed ledger past `maxTime` with full history rules out a sent payment too.                                          |
| `SUCCESS` or `FAILED`       | `PENDING`. A missing record never overrides a stored result.                                                                            |

`SUBMITTING` is included on purpose. RPC can refuse a payment after our claim (`RPC_REJECTED`), which
is not proof by itself, and without this the payer would stay blocked. The route stays read-only: the
expiry cron still closes the intent. A failed or partial lookup answers `PENDING`, as today.

### Submission answers

The page posts to `protected-swap/submit` without `wait` and reads the answer. The old screen ignores
it (`trigger-button.tsx:733-737`). The record is already marked `submitted`, and every row except the
first two then follows `tx-status`.

| Answer                                              | State        | Message                                                                                            |
| --------------------------------------------------- | ------------ | -------------------------------------------------------------------------------------------------- |
| `SUCCESS`                                           | `paid`       | The result                                                                                         |
| `FAILED`                                            | `failed`     | The failure                                                                                        |
| `PENDING`                                           | `confirming` | "Waiting for the network"                                                                          |
| `UNKNOWN`                                           | `confirming` | "We couldn't tell whether the network received this payment. Don't pay again until this is known." |
| `REJECTED`, `RPC_REJECTED`                          | `refused`    | "The network didn't accept this payment." Not proof, so the record stays.                          |
| `REJECTED`, `EXPIRED`                               | `refused`    | "This quote expired before it was paid." `tx-status` confirms it at once.                          |
| 422 or 409                                          | `refused`    | The server's message, which names the failed check                                                 |
| 429, 5xx, an unreadable answer, or no answer at all | `confirming` | "We couldn't confirm that the payment was sent. Checking the network."                             |

The page never sends the same signature twice. If a payment was not sent, its proof of expiry arrives
within about a minute and the payer starts again.

### Reload and return on a phone

- **Reload during connecting or while a quote is shown:** the wallet has not been asked to sign, so
  there is nothing to recover. The amount is restored and the payer presses the button again. A
  finished connection is reused through the saved wallet.
- **A reload during the first pairing** needs a new approval in the wallet. The builder, deploy and
  policy payment screens already work this way. The old screen resumes that pairing
  (`trigger-button.tsx:1077`), but by going straight to signing, which cannot be allowed here.
- **Reload while signing or later:** the record is found on load and followed to its end.

A record has no amounts, so the page keeps a display-only summary in `sessionStorage`, under
`paiflow_swap_payment:<deploymentId>:<network>`: the typed amount, and once there is a quote its hash,
`terms` and last final result. It is parsed with Zod, used for a payment only when its hash matches, and never decides whether the payer may pay. Without
it the page shows the hash alone. It also keeps `paid` on the page after a reload, until "Make another
payment". No signed or unsigned transaction is ever stored.

### Re-quote and price change

A new quote is a new prepare for the same amount, started by the payer. It is never automatic: every
prepare stores an intent, and the limits per IP address are 12 a minute per deployment and 30 overall
(`lib/swap-payments/app-request.ts:15-23`). A `429` says how long to wait.

The page keeps one prepared transaction. A new quote replaces it, so the old one cannot be signed from
the page. A new quote always needs a new approval.

```ts
type QuoteChange = { direction: "up" | "down" | "same"; differenceStroops: string };
export function compareQuotes(previousStroops: string, nextStroops: string): QuoteChange;
```

It runs on the estimate and on the recipient's minimum. The baseline is the last quote shown for the
same amount; changing the amount clears it. Up and down are shown in words and a sign as well as color,
and an unchanged price says so.

### Old routes (#1399)

`trigger` refuses `candidate` and `refused` deployments. `submit-trigger` refuses a first send for them
and still reports a `deposit` that was already submitted, as `refuseDeposit()` does
(`lib/swap-payments/service.ts:321-331`).

An old page left open shows the refusal from `trigger`. It ignores the answer of `submit-trigger`, so a
payer who had already signed there sees "That request expired and never went through" once that is
proven. That message is true, but the refusal itself is not shown.

### Merging and release

`develop` stays usable after each merge, and staging gets #1397, #1398 and #1399 together.

| After | `develop` does this                                                                                                                                                                                                   |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #1396 | Nothing changes on the page. The response has more fields, and `tx-status` can answer `EXPIRED` for swaps.                                                                                                            |
| #1397 | The page uses the protected path. **It already blocks signing after the cut-off when the button is pressed**, and never submits a late signature. It shows the expiry time, and "Get a new quote" with no comparison. |
| #1398 | Adds the countdown, the `expiring` and `expired` looks, and the price comparison.                                                                                                                                     |
| #1399 | Closes the old routes for these deployments. Before this they still work, but no Paiflow page calls them for a protected flow.                                                                                        |

### What D4 inherits

- `swapPaymentTerms()` and `recipientMinimum()` can serve the API's quote response.
- `prepareSwapTransaction()` already takes `minOutStroops` and `expiresAtLedger`
  (`lib/swap-payments/preparation.ts:24-28`), and a minimum above the floor already passes.
- **A caller-set expiry does not work yet, and D3 does not change that.** The verifier refuses anything
  but the quote's ledger + 12 (`lib/swap-payments/verifier.ts:119-120`), `maxTime` does not follow the
  ledger, and storage refuses more than 60 s (`lib/swap-payments/persistence.ts:15`). D4 has to choose
  the allowed range and change all three.

## Open questions

None for the owner. The phone timing check (owner decision 2) may change the constants above.

## Verification

- **#1396:** terms, stored intent and decoded transaction agree for full, percentage and fixed Pay;
  rounding cases; the partner response has the same four fields; each row of the `tx-status` table.
- **#1397:** the wallet is not called before approval; previewed values equal the transaction given to
  the wallet, against the real prepare route with RPC mocked (SOW §6.3, 100%); each submission answer;
  reload in each state; other flows unchanged.
- **#1398:** no path asks the wallet to sign after the cut-off, with the button, the keyboard, a resumed
  page and a clock wrong in either direction (SOW §6.3, 0 signable); a late signature is not submitted;
  price up, down and unchanged.
- **#1399:** both old routes refuse, `sendTransaction` is never called, and an earlier `deposit` still
  reports its result.
- **On testnet (#1400):** two payments through the page, and a screenshot of each SOW state.
