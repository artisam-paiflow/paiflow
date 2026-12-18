# Paiflow — Specification

> **"Zaps for money"** — a visual builder where users connect triggers ("when this happens") to
> actions ("pay this") and deploy a live Soroban contract on the Stellar network in under a minute.

## What this document is

This is the **product** spec: the authority on what Paiflow is for and what its primitives mean.
[`CLAUDE.md`](./CLAUDE.md) is the authority on _how_ to build here.

It deliberately does **not** restate the implementation. Earlier revisions carried a domain model, a
page table, an endpoint table and a file tree. All four drifted within a release or two — the domain
model ended up documenting a database model that never existed, and the endpoint table listed 29 of
83 routes. A prose inventory of code cannot be kept true, so those sections are gone rather than
merely corrected. Read the artefact that is generated from the system instead:

| You want                                    | Read                                                                   |
| ------------------------------------------- | ---------------------------------------------------------------------- |
| Data model                                  | [`prisma/schema.prisma`](./prisma/schema.prisma)                       |
| Pages and API endpoints                     | `app/` and `app/api/`                                                  |
| Stack, project layout, env vars, deployment | [`README.md`](./README.md)                                             |
| Architecture, conventions, security rules   | [`CLAUDE.md`](./CLAUDE.md)                                             |
| Architecture diagrams                       | [`docs/architecture-diagrams.md`](./docs/architecture-diagrams.md)     |
| Contract surface and build pipeline         | [`docs/soroban-smart-contracts.md`](./docs/soroban-smart-contracts.md) |
| Mainnet go-live                             | [`docs/mainnet-cutover.md`](./docs/mainnet-cutover.md)                 |

The block library ([§3](#3-block-library)) is the one part of the system whose _intent_ is not
recoverable by reading the code. It is the reason this file still exists.

---

## Table of Contents

1. [Product Overview](#1-product-overview)
2. [Tech Stack & Dependencies](#2-tech-stack--dependencies)
3. [Block Library](#3-block-library)
4. [Authentication & Authorization](#4-authentication--authorization)
5. [Security Posture](#5-security-posture)
6. [Demo Script](#6-demo-script)
7. [Out of Scope](#7-out-of-scope)
8. [Appendix — Open Questions for Product](#appendix--open-questions-for-product)

---

## 1. Product Overview

### 1.1 Problem

Every fintech and SMB that wants **programmable payments** must hire a Rust developer or pick from
off-the-shelf SaaS. There is no middle layer.

### 1.2 Solution

Paiflow is the missing middle layer:

- Drag a trigger (`On Receive`, `On Schedule`, …) onto a canvas.
- Drop actions (`Pay`, `Split`, `Swap`, …) and optional logic (`Condition`).
- Click **Deploy** — reviewed, unit-tested Soroban contracts are instantiated on Stellar with the user's
  parameters, wired together as one pipeline in a single transaction.
- Show a QR code; anyone can send funds to it.
- A live event feed animates the contract's execution in real time.

### 1.3 Hero Demo Beat

> Presenter drags **`On Receive USDC` → `Split 60/30/10` → `[Alice, Bob, Charlie]`** on a phone.
> Hits **Deploy**. QR code appears. Audience member scans, sends 10 testnet USDC. Within 5 seconds,
> three transactions fan out on the explorer projected on screen.

### 1.4 Non-Goals

- Multi-tenant org / team management beyond admin + user accounts.
- A general-purpose Soroban IDE. Users compose the shipped templates; they do not author Rust.
- A per-deploy network picker. The Stellar network is pinned per environment — see
  [`CLAUDE.md` §7.5](./CLAUDE.md#75-networks). Which network a deployment lands on is an
  environment property, not a user choice.
- A mobile native app. The web app must be fully responsive for mobile demo.

---

## 2. Tech Stack & Dependencies

**See [`README.md` → "Stack at a glance"](README.md#stack-at-a-glance).** That table is the single
source of truth for languages, frameworks, and version lines; it is not duplicated here or in
`CLAUDE.md`.

Exact versions are pinned by `package.json` + `pnpm-lock.yaml` for the Node app, and by
`contracts/Cargo.toml` + `contracts/Cargo.lock` for the Rust workspace. Where this document and a
lockfile disagree, the lockfile is right.

The build/upload toolchain for the Soroban workspace (Rust target, `soroban-sdk`, artifact layout)
is documented in [`docs/soroban-smart-contracts.md`](docs/soroban-smart-contracts.md) §4.2–4.3.

---

## 3. Block Library

A flow is a directed acyclic graph of **blocks**. Every block has a strict Zod schema validated on
save and again server-side at deploy time. This section says what each block is _for_ and which
invariants exist because money is at stake — the parts a reader cannot infer from a type.

Three files hold the truth about a block, and they answer different questions:

| Question                  | Authority                                                     |
| ------------------------- | ------------------------------------------------------------- |
| What fields does it take? | `lib/flows/schema.ts` (`FlowNodeSchema` is the complete list) |
| Can a user place it?      | `components/builder/palette.tsx` (the `hidden` flag)          |
| What does it do on-chain? | its crate under `contracts/`                                  |

**Availability** below is read from the palette. Four blocks are defined, deployable, and reachable
from an older saved flow, but are not in the palette today — they are documented rather than
dropped, and marked ◦ instead of ●.

`lib/flows/validate.ts` enforces the invariants. `lib/flows/to-params.ts` (`flowToPipeline()`)
turns a valid graph into the array of contracts the factory deploys.

### 3.1 Triggers

A trigger is the root of the graph and decides **when** money moves. Exactly one per flow.

|     | Block          | Fires when                                                          | Why it exists                                                                                     |
| --- | -------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| ●   | `on_receive`   | The contract receives the configured asset (optional minimum)       | The default. Turns an address into a programmable inbox — the QR-code demo path.                  |
| ●   | `on_schedule`  | A recurring interval elapses (minute … month, optional end / count) | Push payments the payer does not want to initiate by hand. Optionally pausable and reclaimable.   |
| ●   | `subscription` | A period elapses **and** the subscriber has authorized an allowance | Pull payments. The subscriber consents once; the relayer charges per period without them signing. |
| ●   | `web2_webhook` | An authenticated HTTP call arrives at the deployment's trigger URL  | For callers with no Stellar key at all. Labelled **"HTTP Webhook"** in the builder.               |
| ◦   | `webhook`      | A named relayer address invokes the contract                        | The Stellar-native variant of the above. Superseded by `web2_webhook`; hidden.                    |
| ◦   | `oracle`       | A relayer reports a value that crosses the configured threshold     | Payment conditional on external state. The value is relayer-reported, not read from a feed.       |

`on_schedule` uses a fixed start/end window, including when an occurrence count determines the
end. Whole intervals of active time vest; partial active intervals carry across pauses. Pausing
freezes earned entitlement, which remains claimable. Resume counts only paused time inside the
window: time before the start or after the end cannot reduce earned entitlement. Pauses do not
extend the end and can reduce the number of payments. Repeated pause/resume calls are idempotent
after the contract checks controller authorization and pause permission. Permitted retrieval
while paused returns only holdings above vested, unpaid entitlement to the controller. Invalid
stored accounting must fail closed rather than reduce earned entitlement or inflate retrieval.

Payroll is retired (#1144): payroll graphs and prepared payroll deployments are refused, and
there are no payroll management or automation surfaces. See [the retirement procedure](docs/payroll-retirement.md).
Ordinary subscriptions and crypto splits remain supported.

### 3.2 Actions

An action decides **where** money goes. A flow must contain at least one.

|     | Block             | Does                                                     | Notes that matter                                                                                                                                    |
| --- | ----------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| ●   | `hold`            | Strictly locks funds until a time condition deadline     | Terminal before-side marker; after side must have a destination. No early release.                                                                   |
| ●   | `return_to_owner` | Returns the full incoming amount to the deploying wallet | Terminal after amount or time conditions; refused after `oracle_gte`. Recipient resolves during preparation, fixed at deployment.                    |
| ●   | `pay`             | Sends to one recipient                                   | Fixed amount, a percentage of what arrived, or the full amount, paid in crypto.                                                                      |
| ●   | `split`           | Fans out to up to 20 recipients                          | Percentage mode (basis points) or fixed mode — never mixed. See the invariants below.                                                                |
| ●   | `swap`            | Exchanges `assetIn` for `assetOut` on Soroswap           | A real DEX swap with a slippage bound; forwards the whole output to exactly one next step. See below.                                                |
| ◦   | `yield`           | Transfers the balance to a vault address                 | A plain token transfer; it does not call a vault protocol's deposit function and nothing accrues. Downstream steps are then invoked with `amount=0`. |

Fiat off-ramping and Cash Out are retired (#1141). Pay and Split accept crypto recipients only.
Retired fiat inputs are rejected; saved destinations are never converted into wallet addresses.
Targeted cleanup removes only verified blank legacy bank fields and unused off-ramp storage;
ordinary crypto deployment and transaction evidence remains intact. See [the retirement notes](docs/offramp-retirement.md).

**`swap` calls the Soroswap router.** `contracts/actions/swapper/src/lib.rs` swaps the amount it
receives for `assetOut` with `swap_exact_tokens_for_tokens` on the Soroswap router pinned by
`STELLAR_SOROSWAP_ROUTER_*`, then forwards the entire output to its single downstream step. The
minimum output is the pool's spot price less `slippageBps` (default 1%), so the bound covers
Soroswap's 0.3% fee plus price impact; the router reverts below it and the swapper asserts the same
bound as its own backstop, so a failed swap moves nothing downstream. `assetIn` and `assetOut` must
differ: Soroswap has no pair for an asset against itself, so a same-asset swap would deploy and then
revert on its first trigger. A swap node must have exactly one outgoing edge that carries money:
splitting is the splitter's job, and a swap with nowhere to send its output would strand it in a
contract that has no way to release it. The router is environment config, never part of the graph. Instawards Phase 1 Deliverable 1, [`docs/instawards-phase-1-sow.md`](./docs/instawards-phase-1-sow.md).

Email is a flow setting, not a block. New flows default to "Every time money moves";
existing graphs without `notify` stay off. "Only when a deposit falls short" and "Off" are
also available. Send to is pre-filled from the account email and never blocks save or deploy.
Owners receive one generated summary per transaction. Pay and Split recipient rows have an
optional email for that recipient's own payout only. Hold and Return to owner use the owner
summary. Legacy Email Notify nodes are converted on load by matching recipient addresses, then
removed with their edges; custom subjects and bodies are discarded. Sandbox notifications are
forced off. Notification addresses are private and never appear on public surfaces or in logs.

### 3.3 Logic

`condition` (●) gates everything downstream of it. Its `kind` selects the test: `amount_gt`,
`amount_lt`, `oracle_gte`, `time_after`, `time_before`, or `multisig` (N-of-M signer approval).
`multisig` is a condition kind, not a block of its own.

Multisig is deferred from the current release. It remains hidden in the builder;
server validation rejects new Multisig deployments, template publication and fresh
instances, including saved definitions and direct API requests. Feature switches
cannot enable it. Previously prepared unsent deployments are refused at submission.
Existing deployment/history reads and already-submitted or unknown transaction
recovery retain their original evidence. Constructor and forwarding protocol fixes
remain future work under #1167; no contract or artifact upgrade is implied.

An amount condition (`amount_gt`, `amount_lt`) has two outputs: **True** leads to the steps for a
payment that meets the test, **False** to the steps for one that doesn't.

A time condition (`time_after`, `time_before`) also has two outputs, but it does not test a payment:
it holds the funds and the release time picks the side. Released strictly before the deadline, the
funds go to the "before" step; released at or after it, to the "after" step. `time_before` names
the before side as True and the after side as False; `time_after` the other way round. Before the
deadline the before side can be chosen by the deploying wallet, and the contract also lets the
relayer release it on an authorised request (the owner's session, deployment API token or Read and operate developer token; that
request uses the supported early-release API). The scheduled auto-release always asks
for the after side, which the contract only allows at or after the deadline ("pay the freelancer on
delivery, refund the client after the deadline"). A release that names the wrong side for the
ledger time is refused, never redirected.

A `hold` marker on the before side changes a time condition to a strict lock: neither the wallet nor the relayer can release early. At or after the deadline the full balance follows the after destination. Hold is absorbed into that condition and has no contract of its own.

`return_to_owner` pays 100% of the incoming amount to the wallet signing deployment, never an address guessed when saving. Its recipient stays fixed at deployment. It can follow amount and time conditions, but not `oracle_gte`, whose fixed-amount release cannot express full-balance return. Historical Multisig definitions remain readable but cannot create new deployments. Both outcomes require exactly one incoming condition edge and no outgoing edges.

Every other kind has only the True output. An edge saved without a branch is the True branch.

### 3.4 Invariants

Graph shape:

- Exactly one trigger node, and it is the root.
- At least one action node.
- No cycles. Edges run trigger → (condition?) → action.

Money:

- **Split recipients must all use the same mode.** In percentage mode the basis points must sum to
  exactly `10_000`; in fixed mode every amount must be positive and the total greater than zero.
  Mixing the two would make the payout depend on arrival order.
- No duplicate recipient addresses in a split — a duplicate is far more likely a mistake than an
  intent to pay someone twice.
- A scheduled split requires a positive amount per interval.
- `amount_gt` and `amount_lt` are both strict. An amount condition sends every payment down one of
  two paths, and both must lead to a step: money routed to an empty path would sit in a contract
  that cannot release it. So both the True and the False output must be connected, each to one
  step, before an amount condition can deploy.
- A time condition holds the funds until they are released, and both sides must lead to a step for
  the same reason: a side with nothing on it would leave the funds in a contract that cannot
  release them. So both the True and the False output must be connected, each to one step, before
  a time condition can deploy. The deploying wallet can release at any time, and the relayer can
  release the before side on an authorised request, so who chooses the before side is a trust
  property of the flow's owner, not of the contract's counterparties.
  Exception: with Hold on the before side, both outputs are still connected but the before marker means strict locking rather than a destination. The after side must lead to one destination; no early release is possible.
  The deadline itself belongs to the after side: `time_before` is
  strict, `time_after` inclusive.
- Amounts are stroops as decimal strings end to end. See [`CLAUDE.md` §3.3](./CLAUDE.md#33-typescript).

Deferred configuration:

- Addresses may be left **pending** at design time and resolved before deploy.
- Recipients, payment values and schedules must satisfy ordinary validation before deployment.
  Post-deployment API-filled configuration and mutable dev-mode contracts have been removed
  ([#1138](https://github.com/webnxt-2030/pinkraft/issues/1138)). Incomplete drafts may still be
  saved, but cannot deploy until their required configuration is complete.

### 3.4.1 Reusable-flow field policies (phased delivery)

Hosted forms for policy-aware deployments require explicit owner opt-in, defaulting
off. A payer needs a wallet, not a Paiflow account, and reviews exact constants,
declared inputs, amounts, fees, revisions and network before signing the payment.
A separate sign-only, sequence-zero wallet ownership proof is required before a
new hosted preparation can reserve a payer; receipt recovery uses its original
capability and exact request without a fresh proof. Visibility
does not restrict direct on-chain calls. Opt-out closes new hosted payments while
retaining capability-scoped recovery of already prepared payments; unknown signing
or finality never invites a replacement payment. See [hosted execution](docs/hosted-execution.md).

New deployments will use one standard contract family with lifetime-fixed per-field
modes: constant (default), declared per-execution inputs, or admin-mutable stored
configuration. Pay execution inputs cover its recipient only; Split covers identified
recipients and percentage/fixed allocations, preserving constant rows. Mutable
eligibility covers Pay/Split stored recipients and payout values, with on-chain
revision binding and obligation-safe admission. Template creation bindings are a
separate, private, immutable-version mechanism; the developer signs, pays for and
owns each isolated instance. Existing deployments are not retrofitted.

The supported-field matrix, strict v1 wire schemas, immediate execution path subset,
rounding/conservation rules, immutable row/routing guarantees, phased capabilities
and ABI/storage ownership are specified in [reusable-flows.md](docs/reusable-flows.md).
Policy-aware immediate execution is implemented for Receive → zero or more Pay →
terminal Pay/Split. Deployment requires the exact reviewed policy-capable artifact
for every node; legacy and unknown hashes fail closed, including for all-constant
tables. New fixed Pay calls refuse underfunding; terminal Pay returns that invocation's
unused remainder to its payer. Execution-aware fixed Split calls require exact incoming
funding, while constant-only fixed Split retains accounted accumulation. No path sweeps
unsolicited holdings. Guarded Pay/Split stored mutation is implemented for new reviewed-artifact immediate paths with whole-path obligation admission and revision binding; exact admin-signed mutation APIs/SDK and confirmed observed history are implemented in [#1169](docs/api/configuration.md); [owner editing and signing review](docs/owner-configuration.md) implements #1170. See [mutation v1](docs/mutation-v1.md). Mode-less saved definitions keep existing configured behavior;
no new execution or mutation authority is inferred from an absent policy. Execution,
instances and mutation ship in that order; schemas alone do not activate a phase.
Local [mutation financial-safety evidence](docs/mutation-readiness.md) joins the
actual constructor/call ABI, contract observations, API/SDK, immutable instance
evidence, owner review and durable refusal recovery. It does not complete earlier
instance compatibility blockers or authorize artifact activation/live rollout.

The builder offers constant, eligible payer-supplied and admin-mutable stored sources
for Pay/Split fields, including complete initial stored appended Split rosters. It keeps configured constant rows and
their ordering. Execution fields need no fallback destination/value at deployment;
every declared input is supplied when paying. The full path is described in English,
including constant values, runtime permissions, rounding and fixed-funding rules.
Policy drafts may be saved before compatible artifacts are available, but their
deployment controls remain unavailable until every participating artifact matches the
reviewed manifest. Stored-update declarations require compatible guarded artifacts throughout the path
before deployment; source authoring does not activate those artifacts.

Private template persistence and owner-session management now save drafts and
publish immutable versions with typed declared creation bindings and pinned
artifact/ABI/network evidence. Binding previews create no deployment.
Developer-signed instance lifecycle now uses the backend API and SDK with explicit
owned-template credentials. The authenticated private-template UI provides typed
creation declarations, immutable version selection, exact developer wallet review,
signing and original-instance recovery. Publication requires a
configured deployable exemplar; required creation bindings never fall back to
its values. See [private template versions](docs/flow-templates.md).

Local same-version isolation and lifecycle evidence covers immediate, scheduled,
subscription and time-condition instances. Multisig is explicitly excluded from
this release because of confirmed constructor/forwarding incompatibilities; its
repair is deferred. Readiness is assessed for enabled flow types and still requires
actual artifact/network/hosted/wallet acceptance; publication eligibility does not
prove runtime ABI compatibility. See
[instance readiness and remaining release gates](docs/instance-readiness.md).

### 3.4.2 Conditional reusable payments (Phase 2)

New conditional reusable deployments use a separate version 2 domain and ABI:
one Receive, optional sequential partial Pays, exactly one strict `amount_gt` or
`amount_lt`, and one terminal Pay, Split or Return to owner on each True/False
branch. One asset; no joins, nested conditions, branch chains or arbitrary fan-out.
The test uses the current invocation's amount after prefix deductions. Equality
takes False for either comparison. Threshold is constant by default or explicitly
admin-mutable, never a per-payment input; zero through signed i128 max is valid.
Comparison kind, topology, field modes, asset and owner destination are immutable.

Only prefix plus selected-branch declared execution inputs are required/allowed.
Complete payment/mutation bindings always include root, prefix, condition, True
terminal and False terminal in that order, with every artifact/revision. Any bound
revision change invalidates an old payment before funding. Any accounted obligation
anywhere blocks every stored update, including inactive-branch accumulation or debt
with zero raw token balance. Grouped mutations require admin and parent auth and
commit atomically without moving funds. Preserve existing fixed funding/refund,
Split accumulation, conservation and rounding rules.

Return to owner is an immutable full payout to the deploying owner/admin wallet,
not the payer. Compile it through the Pay family while preserving its authored
meaning and exact resolved destination in immutable review evidence. It consumes
only its own incoming budget. Keep initial construction evidence separate from
verified current configuration and append-only observed history.

[Conditional v2](docs/conditional-v2.md) fixes strict schemas, complete ordering,
authenticated route/child forwarding, replay/expiry, getters/events, read consistency
and downstream handoffs. Contract and API/SDK enforcement, explicit ordinary-flow
[authoring/deployment review and owner editing](docs/conditional-authoring.md) are
implemented in separate source checkpoints. Drafts remain available before compatible
artifacts are configured; deployment requires every participating exact reviewed
v2 artifact. Prepared terms bind both branches, immutable initial states, salts,
source/network and the same original hash. Saved preparation keys survive lost
responses; acknowledgement precedes signing, and one existing recovery engine
retains uncertain originals. Stored editing requires a verified complete current
read and zero accounted obligations everywhere. Schemas or source support alone
never activate an artifact or grant capability. Explicit opt-in
[hosted conditional payments](docs/conditional-hosted-execution.md) reuse wallet-only
ownership proof, selected-route review and exact-original recovery. Existing
legacy/v1 payloads, pins and template
functionality remain unchanged; there is no retrofit or artifact activation. Source
readiness and actual network/wallet release acceptance remain distinct under #1229. Conditional deployment
configuration uses a separate, default-disabled network/version2 artifact set;
legacy/template registry slots and pins remain unchanged. Disabling fresh
preparation retains admitted original recovery. See
[readiness and rollout](docs/conditional-v2-readiness.md).
Swap, delayed/recurring nodes and other deferred capabilities remain outside scope.

### 3.5 English Preview Pane

`flowToEnglish(graph)` (`lib/flows/english.ts`) is a pure function rendering the canvas as prose, so
a non-technical operator can check the flow without reading the graph:

> "When this contract receives **USDC**, split **60%** to `GABC…XYZ`, **30%** to `GDEF…UVW`, **10%**
> to `GHIJ…RST`."

This is a product requirement, not a nicety: it is the last human-readable checkpoint before a user
signs a transaction that moves real money.

### 3.6 Beyond the block library

The block library is what a user assembles. This is the rest of the product surface — the parts that
have no palette entry. Each is one line plus where the truth lives; nothing here restates an
implementation.

| Surface                    | What it is                                                                                                                                                           | Where it lives                                                                           |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| **Relayer automation**     | Why `on_schedule`, `subscription` and timelock conditions fire at all. Paiflow's own key signs `*_by_relayer` calls on a cron so the user doesn't sign every period. | `app/api/cron/*`, `lib/stellar/relayer.ts`; [`CLAUDE.md` §2](./CLAUDE.md#2-architecture) |
| **QR-triggered execution** | Every deployment renders a public SEP-7 URL. Anyone with a wallet can scan, sign, and fire it — no account on Paiflow required.                                      | `/trigger/[deploymentId]`                                                                |
| **Live event feed**        | On-chain events are ingested, never trusted from the client: cron poll → `ContractEvent` → Redis → SSE to the open page.                                             | [`CLAUDE.md` §2](./CLAUDE.md#2-architecture)                                             |
| **Raft Log**               | Edit a flow by voice or text. Speech → transcript → a JSON patch that must pass the same validator as a hand-drawn edit before it touches the graph.                 | `/api/transcribe`, `/api/flows/[id]/edit`                                                |
| **Address book**           | Saved labels for Stellar addresses, reused by the builder and given to the AI so "pay Alice" resolves.                                                               | `AddressBookEntry`, `lib/address-book.ts`                                                |
| **Admin console**          | Users and the audit log.                                                                                                                                             | `/admin/*`                                                                               |
| **Deploys via a factory**  | One transaction deploys a whole pipeline, with child addresses pre-computed from deterministic salts.                                                                | [`docs/soroban-smart-contracts.md`](./docs/soroban-smart-contracts.md) §4                |

Two things deliberately absent: there is **no** per-deploy network picker (the network is pinned per
environment — [`CLAUDE.md` §7.5](./CLAUDE.md#75-networks)), and **no** in-app changelog. Feature
history is the git log.

---

## 4. Authentication & Authorization

### 4.1 Username/password and Google sign-in

- Auth.js v5 Credentials provider and opt-in Google OpenID Connect sign-in.
- Google availability, new Google registration and password registration are independently gated.
  New Google accounts have no local password and receive `USER` / `EXTERNAL`; audience is analytics
  classification only and does not restrict access. Existing accounts can explicitly link Google
  with recent authentication while retaining their role, classification, email and resources.
  Matching email alone never merges accounts; sandbox accounts cannot link Google.
- New Google accounts suggest a normalized email prefix as an editable Paiflow username during
  signup. A typed name that is taken is refused; a blank one uses the prefix, with a short random
  suffix if taken. Existing usernames remain stable when a Google email changes. Google identity
  continues to use the provider subject ID.
- New Google accounts require reusable admin-managed access codes with 1/7/30-day expiry and
  manual disable. A new person picks their Google account once (#1293): the identity Google
  confirmed is held as a single-use pending sign-up for ten minutes, and username, Terms and code
  are submitted against it; the account is created and signed in without a second Google trip.
  The code is checked atomically at account creation. Existing
  linked users sign in without codes. With `GOOGLE_SIGNUP_REQUIRES_CODE=false` (#1293) new Google accounts
  sign up without a code; such accounts may only deploy `SANDBOX_TEMPLATE_KINDS`
  (`User.walletSignedOnly`). New Google accounts must accept the Terms of Service and Privacy
  Policy at sign-up; both accepted versions and the time are stored on the user.
- Google-only accounts recover through Google. Local password change/reset and admin reset cannot
  enroll a password. Existing password recovery remains available. Configuration and hosted
  verification: [`docs/google-sign-in.md`](./docs/google-sign-in.md).
- Argon2id hashing (`memoryCost: 19456 KiB, timeCost: 2, parallelism: 1`).
- Lockout: 5 failed attempts → 15-minute lock (`User.lockedUntil`). Counter resets on success.
- Passwords: minimum 12 characters; rejected if the username appears as a substring; checked against
  the [HIBP k-anonymity API](https://haveibeenpwned.com/API/v3#PwnedPasswords) when
  `HIBP_CHECK_ENABLED` is set (fail-open on upstream error).
- Session: JWT in an `__Host-paiflow.session` cookie. `HttpOnly`, `Secure`, `SameSite=Lax`, 7-day
  lifetime.

### 4.2 Passkeys

- WebAuthn via `@simplewebauthn/*`, `rpId = AUTH_RP_ID`.
- Stored per-user in `Passkey`. The signature counter is incremented on assertion to detect clones.
- Passkeys are an additional sign-in method for password or Google accounts. A Google-created
  user may have passkeys without a local password; Google remains their account recovery method.

### 4.3 Authorization

- Two roles: `ADMIN`, `USER`.
- `requireSession(role?)` at the top of every owner- or admin-scoped Route Handler. Cron, webhook,
  and machine-token routes carry their own documented guards instead.
- Every flow/deployment endpoint verifies `resource.ownerId === session.user.id` unless the caller
  is an admin.
- Admin actions emit an `AuditLog` entry.

### 4.4 CSRF

Auth.js provides double-submit CSRF protection for **its own** `/api/auth/*` endpoints. The app's
other Route Handlers do not carry a CSRF token; they rely on the session cookie's `SameSite=Lax` and
`__Host-` prefix. Adding an origin check for state-changing handlers is tracked separately — do not
read this section as a claim that blanket CSRF coverage exists today.

### 4.5 Seeded Admin

Username `admin`, password from `ADMIN_SEED_PASSWORD` (required, no default; the seed exits non-zero
if it is missing or shorter than 12 characters).

### 4.6 Developer integration credentials

An authenticated non-sandbox owner can create a server-side developer credential for
1–100 explicitly selected existing CONFIRMED ACTIVE deployments they own at
`/account/developer`. Future deployments never inherit access. Immutable Read only
or Read and operate permission applies across all selections; replacing the
credential changes permission, label or expiry. Selection editing may suspend all
access; revocation retains transaction history and never cancels submitted work.
Existing deployment-only tokens keep their behavior. Neither credential creates
flows/deployments or replaces wallet consent/webhook secrets. Per-endpoint rate
allowances are shared across selections. Full lifecycle, limits and API contract:
[developer tokens](docs/api/developer-tokens.md).

---

## 5. Security Posture

The enforceable rules — the per-PR checklist, forbidden patterns, and an explicit register of rules
that tooling does **not** yet enforce — live in [`CLAUDE.md`](./CLAUDE.md) §10, §18 and §19. This
section states only the intent behind them, and the standing tension the product has to hold:

**Paiflow signs transactions that move real money, and is non-custodial.** Those two facts set the
posture. The backend may build and submit transactions; it never holds a user's private key. The one
server-held key is Paiflow's own relayer, which exists so scheduled charges can run without the user
signing each period, and the contracts enforce dual authorization (admin **or** relayer) so that key
cannot do anything an admin could not.

Consequences worth stating as product requirements rather than implementation detail:

- **Validate three times.** Client, server, and again inside the contract. A mis-parameterized
  splitter sends real money to the wrong address, and the on-chain leg cannot be recalled.
- **Every transaction-submitting surface shows which network it is on.** A user must never be
  unsure whether they are about to spend testnet or mainnet funds.
- **Amounts are integers, always.** Stroops as strings at every boundary; a float loses precision at
  exactly the resolution a stroop encodes.
- **Deployment configuration is validated before signing.** There is no dev-mode contract
  family or deferred-configuration bypass. Supported standard controls
  retain their explicit authorization rules.
- **Generic auth errors, specific audit logs.** The user learns nothing from a failed login; the
  audit log records everything about it.

Headers, CSP, rate limiting, and redaction are implemented in `next.config.ts`, `lib/csp.ts`,
`lib/rate-limit.ts`, and `lib/log.ts` respectively. Read those rather than a copy of them.

---

## 6. Demo Script

1. Presenter opens Paiflow on a phone.
2. Logs in with a passkey (Face ID).
3. Drags `On Receive USDC` → `Split`.
4. Adds three recipients: `Alice 60%`, `Bob 30%`, `Charlie 10%`.
5. The English preview reads: _"When this contract receives USDC, split 60% to GABC…, 30% to GDEF…,
   10% to GHIJ…."_
6. Hits **Deploy** → wallet pop-up → signs.
7. QR code + contract address appears.
8. Audience member scans the QR with their wallet, sends 10 testnet USDC.
9. On the projector: the trigger node flashes; arrows fan out; three payout rows appear in the live
   feed; explorer links are shown.
10. Total time from "drag" to "done": **~90 seconds**.

---

## 7. Out of Scope

- Custom user-authored Soroban contracts.
- Team / org features beyond admin and user.
- A marketplace of community-shared flows.
- A mobile native app.
- Mainnet by default. Testnet is the default everywhere, including the Railway environment named
  `production`; `production` moves to mainnet when mainnet is supported (see
  `docs/mainnet-cutover.md`).

---

## Appendix — Open Questions for Product

1. Should the seed flow grant the admin a pre-funded testnet account for demos, or must the admin
   friendbot-fund themselves?
2. Do we want a fee-bumper service so users without XLM can still deploy?
3. Should the embed page (`/deployments/[deploymentId]/embed`) require a signed URL to avoid leaking
   contract activity?
