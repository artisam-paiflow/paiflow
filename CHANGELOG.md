# Changelog

Noteworthy Paiflow app changes are recorded here. Version selection and release
steps are defined in [docs/releasing.md](docs/releasing.md).

## [Unreleased]

- Fix three `pnpm audit` advisories by raising transitive overrides: `ws` 8.23.4+ in the wallet
  dependencies
  ([GHSA-8862-65x6-997w](https://github.com/advisories/GHSA-8862-65x6-997w),
  [GHSA-25qv-j4h4-x525](https://github.com/advisories/GHSA-25qv-j4h4-x525)) and `js-yaml` 4.3.3+ in
  the development tooling
  ([GHSA-2xrw-5p2q-h55j](https://github.com/advisories/GHSA-2xrw-5p2q-h55j)).

- Fix two `pnpm audit` advisories by raising transitive overrides: `ua-parser-js` 2.0.11+ in the
  wallet dependencies
  ([GHSA-xmcr-vgrj-vxj8](https://github.com/advisories/GHSA-xmcr-vgrj-vxj8)) and `minimatch`
  11.0.25+ in the development tooling
  ([GHSA-p9q2-3w37-w9wr](https://github.com/advisories/GHSA-p9q2-3w37-w9wr)), with the
  `brace-expansion` 5.1.6+ it requires.

- A Receive XLM → Swap → Pay USDC flow with protected swaps can no longer be paid through the app's
  old payment requests, which had no quote and no minimum (#1399). A payment page left open from
  before this release asks you to reload it when you pay. If you had already signed there, nothing
  is sent. The page may first say the result is unknown: after about three minutes, press
  **Check transaction status** or reload, and it says the request expired. A payment that was
  already sent still reports its result, so nobody is asked to pay twice. The owner's "invoke" QR
  link is refused for these flows too. So are the SDK's `publicPayment.prepare` and
  `publicPayment.submit`, which use the same requests; the SDK's README says what to use instead.
  All other flows work as before.

- The payment page of a Receive XLM → Swap → Pay USDC flow now counts down to the moment its quote
  expires (#1398). It warns in the last 15 seconds, and by itself replaces **Approve and sign** with
  **Get a new quote** 5 seconds before the limit. A new quote shows the previous price beside the new
  one and what changed, and always needs a new approval. A confirmed payment now stands out, with a
  large icon, what was paid and a short notice. While a payment waits in the Freighter app, the page
  says what to do if Freighter shows nothing to approve, and still says it if you come back after the
  quote expired. The page also explains in plain words that
  the balance is too low, the account isn't funded, the wallet's account changed, or too many quotes
  were requested. The partner API's messages are unchanged.

- Every signing screen now checks a browser extension's network when it first connects, not only
  when it is used again (#1398). A wallet on the wrong network is refused before anything is
  prepared. If you refuse the connection, the page says so in plain words.

- The payment page of a Receive XLM → Swap → Pay USDC flow now shows a live quote to approve before
  signing (#1397). It shows what you pay, who gets paid, the least they get, the estimate, when
  the quote expires, the network and the contracts, and your wallet is asked only after
  **Approve and sign**. An expired quote is never given to a wallet, and a signature that arrives
  too late is never sent. If a payment is refused, the page says why. The result stays on the page,
  and paying again takes a deliberate step. Flows deployed before protected swaps, Swap → Split
  and all other payment pages work as before.

- Preparing a protected swap payment in the app now also returns the terms the payer approves
  (#1396): the estimated USDC, the signed minimum, what the recipient is guaranteed, whether any
  USDC stays in the Pay contract, and the contracts involved. All of them come from the stored
  payment. A payment that expired unpaid, or whose result the network no longer keeps, now gets
  a final status instead of staying pending. The payment page starts using this in #1397. The
  partner API's responses are unchanged.

- **Recent deployments** on the dashboard no longer overlaps on a phone (#1392). On phones and
  tablets each deployment is now a card with labelled fields and the full flow name, and its
  actions are easier to tap. Screen readers now also read the status, network, contract and
  date of each deployment, at every size.

- The payment and subscription allowance pages no longer look stuck on a phone while the
  wallet has the request (#1387). The button that opens the wallet is now in the same dialog
  as on the deploy page, and stays above the payment button if you hide the dialog. The page
  says which wallet it is waiting for, and calls the outcome unknown only when it is, such as
  after a reload. If the request expires unsigned, the page notices by itself, also when you
  come back to it, and lets you try again. It does so only on proof from the network, and a
  signature that arrives later is never submitted. The deploy page has the same clearer
  waiting text.

- On a phone, a wallet app that refuses to connect no longer closes the page's dialog with
  "Transaction cancelled" (#1356). Freighter can refuse by itself when it was closed and is
  still starting. The dialog now stays, says that nothing was signed, and offers **Try
  again**, which opens the same wallet with a new connection request. This covers every
  signing screen, including the payment and allowance pages. A wallet that doesn't answer in
  time gets the same kind of dialog, and Paiflow's 60-second limit pauses while you are in
  the wallet app.

- Switching the account in your browser extension before signing no longer puts the
  transaction on hold (#1384). Paiflow now checks the extension's account before it records
  a signing request. If the account changed, or the extension is locked, it says so and you
  can try again at once. Once the wallet has been asked to sign, an unclear outcome still
  keeps the transaction on hold, so it can't be paid twice.

- Paiflow remembers the wallet you last used, on every signing screen (#1370). A second
  deploy, payment or contract action no longer needs a new connection or the wallet list,
  whether you use a phone, a QR code or a browser extension. The screen names the wallet and
  account before you sign, with **Use another wallet** to change it. Every transaction still
  needs its own signature. If the connection ended, Paiflow asks you to connect again; if
  the extension is on another account, it asks before going on. On phones, the button that
  opens your wallet now appears only after the request has been sent. Signing out forgets
  the wallet.

- Admin users: **Reset PW** now opens a dialog instead of a browser prompt (#1381). It
  names the user, says they will be signed out everywhere, hides the password unless
  shown, and says so when it is under 12 or over 256 characters instead of doing nothing.

- The deploy page no longer gets wider than a phone screen (#1374). Contract addresses,
  transaction hashes and other long text now wrap and stay readable in full, so the
  "Approve in Freighter" dialog is centred instead of partly off the right edge. Error
  messages with long values also wrap, on every page, instead of being cut off.

- The wallet list on the payment and subscription allowance pages is readable on
  iPhones again (#1373). It had no background, and in Safari it was drawn over the
  page's own text. It now covers the whole screen on a solid card, keeps the page behind
  it still, and closes with Escape. The new-flow and validation-issues dialogs had the
  same missing background.
- Fix the password reset form, which did nothing when submitted (#1371). The page
  was built ahead of time, so its scripts had no nonce and the Content Security
  Policy blocked them all. Every page, including the 404 page, now renders per
  request, and a test fails if a page could be prerendered again.

- The payment and subscription allowance pages no longer rewrite the amount someone
  types (#1372). `1,5` used to become `15`, `-5` became `5`, and digits past 7
  decimals were dropped. The field now keeps the text, says why it can't be read,
  and blocks the payment until it is corrected. An `?amount=` link follows the
  same rules. Valid amounts convert to the same stroops as before.

- Admin users on a phone (#1375): each user is now a card, so the username and every
  column and action are visible without sideways scrolling. On every screen size,
  changing a role or deactivating a user first asks for confirmation and names the user.

- A deploy that expires before it is signed no longer leaves the deploy page stuck on
  "Deploying…" in that browser (#1362). `tx-status` can now answer `EXPIRED` for a
  deploy, with the same on-chain proof as payments (#1357), and the page then says
  nothing was deployed and lets the user deploy the flow again. It also checks by
  itself while a wallet request is open and when the user returns to the browser.

- The flow builder's Blocks panel is now pinned open by default on desktop, so new
  users can find it. A saved pin or unpin choice is kept. On phones it still starts
  collapsed, and the collapsed strip now has a clickable "BLOCKS" label.

- Fix a `pnpm audit` advisory in the Stellar SDK dependencies by raising the
  transitive `axios` override to 1.22.0+
  ([GHSA-26pv-57r2-4g6r](https://github.com/advisories/GHSA-26pv-57r2-4g6r)).

- Fix signing on Android phones outside the payment page (#1356): deploys and the
  other wallet screens now list Freighter, LOBSTR and xBull by name and open the
  chosen app directly. Before, they sent a generic link that Freighter doesn't
  answer. While the wallet holds a request, the page shows a button back to it.

- Fix two `pnpm audit` advisories in the wallet and Stellar SDK dependencies by
  raising transitive overrides: `axios` 1.21.0+
  ([GHSA-6746-99mh-37fc](https://github.com/advisories/GHSA-6746-99mh-37fc))
  and a new `es-toolkit` 1.53.1+ override
  ([GHSA-mc5p-3gj7-h877](https://github.com/advisories/GHSA-mc5p-3gj7-h877)).

- A payment that expires before it is signed no longer blocks the payment page in
  that browser for good (#1357). `tx-status` can now answer `EXPIRED`, only when the
  network proves the transaction can never land, and the payer can then try again.
  Pressing Cancel in a WalletConnect wallet also frees the page at once.

- `cron/reconcile-transactions` closes abandoned swap payments faster (#1334,
  Sprint 2 D2): about 60 a run instead of about 10, in the same 2-second
  budget. It reads the network's latest ledger once a run and then makes one
  RPC call for each intent. The proof that a payment can never land has not
  changed. A deployment locked by another connection no longer holds the run
  up. It also reports how many are overdue, and logs an error
  (`SWAP_INTENT_BACKLOG`) when the oldest is more than a day overdue, because
  after about 7 days one could block its deployment's retirement for good.

- Contract errors are explained in more cases: when the network returns only an
  error number, plain deposits and protected swaps now find the contract that
  raised it. A swap quote for an amount too small to swap is a `422` that says
  so, not a `502`, and a malformed deployment id in the app routes is a `404`,
  not a `500`.

- Fix a `pnpm audit` advisory in the test tooling: update jsdom's transitive
  `parse5` to 8.1.1
  ([GHSA-wp8c-jm64-5g84](https://github.com/advisories/GHSA-wp8c-jm64-5g84)),
  with the `entities` 9.0.0 it requires. Lockfile only; no runtime dependency
  changes.

- Add public app routes for protected swap payments (#1334, Sprint 2 D2):
  `POST /api/deployments/:id/protected-swap/prepare` and `…/submit`. They use
  the same preparation, checks, single send and refusal audit as the partner
  API, need no login or token because the payer's signature authorizes the
  payment, and are limited for each IP address: 120 requests a minute overall,
  30 of them preparations, and 12 preparations and 20 submissions a minute for
  one deployment. Sandbox sessions may use them. The trigger page still uses
  the plain deposit until D3. No migration.

- The partner API protects swap payments by default (#1333, Sprint 2 D2). For a
  Receive XLM → Swap to USDC → Pay deployment whose contracts support it,
  `POST /api/v1/deployments/:id/execute` returns an `execute_swap_v1`
  transaction with a minimum output from a live quote, valid for about 50
  seconds instead of 180, and stores its intent. `…/execute/submit` sends only
  that exact transaction, once, after checking it against the stored intent,
  the live contracts and a new simulation; a refusal names the failed check and
  is audited without the envelope. Before refusing the exact prepared
  transaction, it looks its hash up once, so a payment the payer broadcast
  themselves is reported as paid, not refused. Those deployments no longer accept a plain
  `deposit` through the API, but one submitted before still returns its status.
  Their status can also be `UNKNOWN` or `REJECTED`. Too little XLM, and an
  amount too small to swap, are refused with a message that says so. Every
  other deployment is unchanged. `cron/reconcile-transactions`
  closes expired swap intents. No migration.

- Add the alpha testing round 2 materials under `docs/alpha-round-2/`: one
  leaner, recorded test (setup off-camera, a 19-minute screen-and-voice
  recording that includes watching a short tutorial video, a short survey), designed
  PDF guides for laptops and Android phones, 50 unique scenario cards whose
  flows pass `validateFlow`, the survey spec with an Apps Script that builds the
  Google Form (`create-survey-form.gs`), and an organiser checklist. The
  September guides stay, marked superseded, because Sprint 1 evidence links to
  them.

- A new person picks their Google account once (#1293). Create account and
  Sign in now share one **Continue with Google** button; when Google confirms
  an identity with no account, Paiflow keeps that result as a ten-minute,
  single-use pending sign-up (`GooglePendingSignup`, HttpOnly cookie) and
  **Complete your signup** asks for the username, the Terms and, while codes
  are on, the access code. **Create account** creates the account and signs the
  person in without a second Google trip. A taken username is now refused on
  the field instead of being given a suffix. Migration
  `20261218120000_google_pending_signup` drops the old pre-Google grant table
  (`GoogleSignupIntent`); a sign-up in progress during the deploy starts again.

- The contract registry keeps a replaced build registered alongside the new
  one (#1307, Sprint 2 D1: "registered alongside the existing ones"). Each
  kind has one active `ContractTemplate` row per network, which new
  deployments and new flow-template publications use, and may have retained
  rows (`active` NULL). A published template version pinned to a retained
  build keeps preparing if its ABI digest still matches; the factory and
  policy checks are unchanged. TTL maintenance keeps retained builds' code
  alive. Registry writers refuse to make a retained build active again. New
  one-time `pnpm contracts:retain-registry` re-adds the testnet DEPOSIT_TRIGGER
  `2bd7fd8d…` and SWAPPER `b26ca591…` builds (dry run unless `--apply`;
  runbook `docs/protected-swap-rollout.md`). `/admin/templates` marks rows
  ACTIVE or RETAINED. Migration `20261218090000_registry_retained_builds`;
  do not roll the app back below it while a retained row exists.

- `FEATURE_PRIVATE_TEMPLATES_UI_ENABLED` (on unless set; UI only) hides the
  private templates page (not found), its account-menu and Developer API
  links, the builder's "Create private template from saved flow" button and the
  Developer API key template pickers. When hidden, editing a key's deployments
  leaves its template grants untouched, and the key list notes how many private
  templates a key also grants. The `/api/flow-templates` and `/api/v1` template
  routes are not affected.

- Create account shows the Google sign-up form (username, Terms box, one
  Continue with Google button) on the page instead of behind a second button
  and dialog, and the login page links new people to Create account while
  registration is open. A new person starting from Create account presses
  Continue with Google once and picks a Google account once (#1293).

- New Google accounts must tick a box accepting the Terms of Service and
  Privacy Policy (linked to beta.paiflow.xyz) on Complete your signup (#1293).
  The server enforces it; the accepted Terms (`2026-09-15`) and Privacy
  (`2026-09-17`) versions and the time are stored on the user, with a
  `TERMS_ACCEPTED` audit entry. Migration
  `20261218053657_google_signup_terms`.

- `GOOGLE_SIGNUP_REQUIRES_CODE` (default `true`) can switch off the access
  code for new Google accounts (#1293). Sign-up then asks only for a username.
  Accounts created without a code are marked `walletSignedOnly` and, like
  sandbox sessions, may only deploy On Receive, Pay, Split and Swap pipelines;
  conditional deployments and private template instances are refused, the
  relayer never pays to extend their contracts, and event polling stops after
  24 hours, as for sandbox sessions. The switch fails closed: only `false`
  drops the code. Migration
  `20261218052809_google_signup_without_code` makes the sign-up grant's code
  optional and adds the marker.

- The app trusts the Sprint 2 D1 deposit trigger build (`9404daa6…`) for
  execution-v1 and guarded mutation-v1 flows, through a separate list of
  further reviewed builds; the original trusted builds are unchanged and still
  accepted. Once a deployment uses the new build, do not roll the app back
  below this release. `scripts/check-execution-artifacts.ts` accepts several
  reviewed builds per kind, `--kind=` and `--dir=` (#1280).

- Flow validation refuses a fixed-amount Split anywhere after a swap ("After a
  swap, a split must use percentages"): new swaps are paid only through the
  protected path, which guarantees each payment's minimum, and a fixed-amount
  split pays only once its total is reached. Percentage Split and every Pay
  setting stay allowed; existing deployments are unaffected (#1280).

- The deposit trigger contract gains `execute_swap_v1`, the payer-signed
  protected swap (Sprint 2 D1). The payer's signature covers every argument:
  input token and amount, a single-use nonce, the quote-expiry ledger (at most
  720 ledgers ahead), the output token and the minimum output. It reuses
  execute-v1's wallet-only payer, nonce and expiry checks, moves the funds to
  the single next step and calls its `execute_step_protected`; any failure
  reverts the whole transaction. It is refused on a policy-configured trigger
  or one without exactly one next step. Existing entry points are unchanged;
  deployed triggers are not upgraded (#1278).

- The swapper contract gains `execute_step_protected`, the payer-approved
  protected swap (Sprint 2 D1), taking the asset, amount, output token,
  minimum output and quote-expiry ledger. Only the stored parent may call it;
  it refuses an expired quote (more than 720 ledgers ahead or already past,
  new error `Expired = 9`) and a wrong output token, swaps exactly `amount`
  with `min_out` as the minimum, checks the actual increase in its output
  balance, and forwards exactly that. Existing entry points are unchanged;
  deployed swappers are not upgraded (#1277).

- Two narrow contract tools for rolling out the protected-swap builds:
  `pnpm contracts:upload-only` uploads exactly the named `.wasm` files and
  extends their TTL without writing the registry or any file, and
  `pnpm contracts:switch-registry` switches the DEPOSIT_TRIGGER and SWAPPER
  registry rows in one transaction, only if each still holds the expected
  hash (dry run unless `--apply`). Runbook: `docs/protected-swap-rollout.md`
  (#1281).

- The deposit trigger's conditional-v2 code now compiles only with the
  `conditional-v2` Cargo feature, which is off by default, so `pnpm
contracts:build` produces the standard trigger the legacy DEPOSIT_TRIGGER
  registry slot accepts. Its exported interface is identical to the registered
  build's. Conditional deployments keep their pinned builds (tag
  `conditional-v2-artifacts`); the conditional acceptance build now passes
  `--features deposit_trigger/conditional-v2` (#1276).

- `pnpm instawards:metrics` and `pnpm instawards:transactions` take
  `--sprint=1|2` from a shared `scripts/instawards-sprint.ts` config. The
  default stays Sprint 1, so existing runs and outputs are unchanged; Sprint 2
  uses `docs/instawards/sprint-2/evidence`, links its own SOW and has no
  archive section. Sprint 2 counts from its 17 December 2026 start, reports its
  own SOW targets, names the existing factory it deploys through (SOW §4.1), and
  names its new contract IDs and WASM hashes only once D1 records them.

- Add the Instawards Sprint 2 documentation skeleton under `docs/instawards/sprint-2/`
  and the Sprint 2 Statement of Work, reproduced verbatim (#1264–#1267).

- A terminal transaction outcome (`CONFIRMED` or `FAILED`) is now always
  recorded. Concurrent resend bookkeeping or send outcomes could previously
  exhaust the outcome write's retries and leave the row non-terminal; the
  terminal write now takes its row lock (`FOR NO KEY UPDATE`) before reading,
  so those writers wait for it (#1257).

- `pnpm contracts:upload` now extends each newly uploaded WASM to the network's
  maximum TTL, so fresh uploads no longer archive after the ~7-day minimum.
  `--no-extend-ttl` opts out; TTL helpers are shared with `contracts:extend-ttl`.

- Fix `pnpm audit` advisories by raising transitive dependency overrides:
  `dompurify` 3.5.0+ (SAFE_FOR_TEMPLATES bypasses), `ws` 8.23.0+ (pong
  memory-exhaustion DoS), `protobufjs` 7.6.6+ (unbounded recursion, malformed
  input decoding), `vite` 6.4.6+ (network-exposed dev server RCE),
  `minimatch` 11.0.8+, and new `cross-spawn@7` 7.1.1+, `semver@7` 7.8.6+ and
  `terser@5` 5.51.3+ overrides.

- Remove unused runtime dependencies `@auth/prisma-adapter`,
  `@tanstack/react-query`, `class-variance-authority`, `qrcode.react` and
  `zustand` (#1251).

- Fix `pnpm audit` advisories: update Next.js to 15.5.29 (SVG image
  optimization bypass, HttpOnly cookie exposure, cross-client response
  injection) and override the transitive `effect` dependency to 3.22.1 or
  later (Schema.TemplateLiteral ReDoS) used by Prisma config.

- Update dev tooling patch releases: Tailwind CSS and `@tailwindcss/postcss`
  4.3.5, PostCSS 8.5.33, `@testing-library/user-event` 14.6.13 and
  `typedoc-plugin-markdown` 4.14.1; regenerate `homepage/styles.css`.

- Add conditional artifact configuration separate from legacy/template registry
  slots, protect legacy upload/sync writers from conditional binaries, and retain
  admitted deployment recovery when fresh preparation is unavailable. Add local
  compiled factory/resource and cross-layer readiness evidence; live activation
  and funded wallet acceptance remain separate (#1229).

- Add explicit opt-in conditional hosted payments with selected-branch inputs,
  immutable owner-return review, versioned wallet ownership proofs and exact-original
  recovery through the existing engine. Preserve legacy/v1 behavior; artifact
  activation and funded wallet acceptance remain separate (#1228).

- Add explicit conditional reusable authoring, compiled deployment review before signing, keyed original recovery and owner threshold/branch editing. Preserve v1/templates, guard stale graph writes and seal conditional initial evidence; no artifact activation or live release is included.

- Add explicit conditional v2 configuration updates and observed history across owner/API/SDK operations, preserving exact originals, whole-graph obligation checks and default v1 compatibility. No artifact activation or live release is included.

- Add explicit API/SDK conditional execution protocol v2 with whole-graph pinned
  reads, selected-branch inputs and exact-original payment recovery. Keep default
  v1 requests/receipts unchanged and refuse conditional generations on legacy
  entry points. No artifacts, deployments or SDK packages are activated
  ([#1225](https://github.com/webnxt-2030/pinkraft/issues/1225)).

- Add conditional-v2 guarded threshold and Pay/Split updates with complete-graph
  revision and obligation checks, including inactive-branch debt. Preserve initial
  policies, constants and immutable owner-return routing; grouped admin updates
  move no funds. Conditional runtime activation remains unavailable
  ([#1224](https://github.com/webnxt-2030/pinkraft/issues/1224)).

- Add local conditional-v2 contract execution and a separate complete-graph compiler
  for strict amount branches and immutable owner returns. Preserve legacy/v1
  constructor arities and event shapes through tagged adapters and versioned getters.
  Conditional runtime discovery/deployment remain gated pending guarded mutation
  and API enforcement; no artifacts are activated
  ([#1223](https://github.com/webnxt-2030/pinkraft/issues/1223)).

- Define isolated conditional reusable-flow v2 schemas and ABI/design handoffs for
  strict amount branches, immutable owner returns and whole-graph guarded updates.
  Reject unsupported generations before legacy parsing/deployment; retained v1
  payloads and artifact pins remain supported. Conditional runtime capabilities
  remain unavailable; no artifacts or templates are activated or expanded
  ([#1222](https://github.com/webnxt-2030/pinkraft/issues/1222)).

- Reduce public Subscription allowance preparation RPC work by sharing one validated
  relayer account snapshot within each POST, with separate simulation account objects.
  Keep the approval source lookup fresh and the 25-second deadline unchanged; add
  sanitized request-correlated preparation stage timings.

- Reduce public Subscription allowance preparation latency by overlapping the
  allowance and ledger reads and reusing the captured ledger for approval expiry.
  Preserve fresh allowance/account reads, original-expiry evidence and the shared
  25-second RPC deadline.

- Recover desktop WalletConnect cancellation without reloading the payment page.
  Scope QR cleanup to its connection attempt, reject overlapping pairings, and
  ignore late approvals while preserving exact account, network and signing checks
  ([#1211](https://github.com/webnxt-2030/pinkraft/issues/1211)).

- Reduce configuration and hosted-payment RPC work by deriving capabilities from
  verified reviewed executables, overlapping payer account loading with the closing
  consistency check, and verifying hosted review with a complete post-admission
  instance fence. Preserve exact-original recovery and the 25-second deadline; add
  sanitized account/simulation/review timings ([#1210](https://github.com/webnxt-2030/pinkraft/issues/1210)).

- Preserve registered ABI metadata during same-hash synchronization and reject
  hash changes without matching ABI evidence. Upload and hash synchronization
  extract complete specifications from the exact WASM, with a scoped inspection
  and repair mode for existing metadata. ABI changes still invalidate immutable
  template pins; see [registry ABI synchronization](docs/registry-abi-sync.md)
  ([#1209](https://github.com/webnxt-2030/pinkraft/issues/1209)). No live registry
  or contract changes are applied by this source fix.

- Restore expired unsigned deployment recovery when Stellar RPC returns retention
  timestamps as decimal strings. Reject malformed or unsafe timestamps and retain
  full non-inclusion coverage, closed-ledger expiry and durable submission checks
  before releasing a pending private-instance reservation.

- Reduce configuration-update preparation latency by overlapping independent
  account and instance reads and keeping up to four verified getters in flight.
  Settle failed attempts before retrying, stop at the existing RPC deadline, and
  report sanitized phase timings while retaining all configuration, authority,
  obligation and original-transaction safeguards. No contract or API change.

- Upgrade the Stellar SDK to decode Protocol 30 ledger headers and metadata,
  restoring Subscription allowance preparation and ledger-time finality reads
  without weakening unknown-transaction protection. Cover both millisecond
  close-time variants and retain Protocol 29 compatibility
  ([#792](https://github.com/webnxt-2030/pinkraft/issues/792)).

- Bind legacy public payment and authenticated wallet-control submissions to the
  exact server-prepared transaction. Refuse unsigned, wrong-network and unrelated
  envelopes locally, preserve legitimate Subscription/streamer controls, and
  recover recorded originals without resending unknown transactions. Requires an
  additive preparation-evidence migration; no SDK or contract update. See [#851](https://github.com/webnxt-2030/pinkraft/issues/851).

- Publish SDK beta `0.3.0` with parameterized execution, private-template instance
  and guarded configuration clients. Independently verify the npm artifact and
  clean consumer; preserve `latest=0.1.0`. Verify a bounded registry-installed
  TESTNET payment and original-identity retry, duplicate submission and explicit
  recovery with exact accounting. Later live phase acceptance remains pending;
  no backend deployment is implied.

- Automatically converge wallet-control intents and matching pending service
  transaction records from authoritative original-hash finality, including after
  a crash or provider history expiry. Retained RPC service receipts also repair
  interrupted intent/signed-record finalization. Keep unknown outcomes, conflicting
  evidence and original work blockers; recover explicit receipts from durable proof
  before RPC ([#1193](https://github.com/webnxt-2030/pinkraft/issues/1193)).

- Fix policy-aware payment and stored-configuration verification failing across
  ordinary ledger closes. Verify unchanged whole-path contract instance versions
  around configuration and obligation reads while retaining code, authority and
  revision checks; preserve original hosted-payment recovery after a late review
  failure ([#1192](https://github.com/webnxt-2030/pinkraft/issues/1192)). No contract
  artifacts or hosted services are changed.

- Fix deployment-image builds by excluding fixture-dependent local acceptance
  scripts from the shared build context. Ship explicit app runtime files instead
  of SDK/application sources, local tools and the whole build workspace; retain
  migrations, Next configuration and installed runtime tooling. Image smoke
  verifies source exclusion and served assets.

- Disable new Multisig deployments, private-template publication and fresh instances
  on the server, including saved graphs/direct API calls and submission of previously
  prepared unsent deployments. Multisig remains outside this release pending its
  constructor/forwarding repair (#1167); existing history and submitted/unknown
  transaction recovery are preserved. No contract or artifact change is made.

- Add exact developer-admin signed Pay/Split configuration APIs and SDK, durable mutation recovery, confirmed current-config reads and immutable observed revision history with explicit gaps (#1169). Reconcile external updates, refresh current owner previews and preserve original snapshots/contact privacy; no artifacts or hosted services are activated.

- Add an authenticated private-template workspace with finite typed creation inputs,
  immutable version selection, developer wallet fee/network review and exact
  instance signing/recovery (#1166). Add explicit private-template token selections
  and an owner-only read of original admission terms, including persisted compiled
  agreement dates, full constant recipient addresses and final router/relayer
  bindings verified against the saved envelope before signing. No artifacts or hosted
  services are activated.

- Add explicit owned-template grants and developer-signed private-template instance prepare/sign/submit/reconcile/history support (#1165). Preserve uncertain RPC refusals under the original admission/hash, and bind canonical SDK receipts to the requested instance.

- Add guarded admin-authorized stored Pay/Split updates for newly reviewed-artifact immediate paths, with atomic whole-path obligation admission, immutable policies and initial evidence, revision-bound payments, valid initial mutable rosters, and retained execution-only artifact compatibility (#1168). Owner editing remains subsequent work; no live artifacts are activated.

### Added

- Cross-layer stored-mutation safety evidence links production constructor, update
  and payment packets with local contract execution, actual configuration events,
  API/SDK admission and owner review (#1171). Cover zero-balance obligations,
  immutable constants, stale signed terms, private-instance snapshots and durable
  non-admission recovery. Document guarded-artifact compatibility and a phased
  activation/rollback plan; earlier release blockers and live acceptance remain
  open, with no artifacts or hosted services activated.

- Owner review and exact admin signing for declared mutable Pay/Split values,
  current configuration and observed history (#1170). Add complete initial stored
  roster authoring and guarded-artifact deployment checks. Persist immutable,
  request-bound non-admission refusals so stale rejected preparations can be
  reviewed again without allowing delayed or unknown transactions to be replaced.
  Existing deployments, lifetime modes and constants remain unchanged; no artifacts
  or hosted services are activated.

- Private-instance cross-layer isolation evidence for immediate payments, schedules,
  subscriptions and time conditions, with same-version signing/retirement checks,
  unsigned production constructor vectors and local compiled-WASM probes (#1167).
  Document confirmed pre-existing Multisig constructor/forwarding incompatibilities,
  per-instance costs/admission and remaining release gates; readiness remains blocked
  and no artifacts or hosted services are activated.

- Cross-layer execution acceptance vectors join the production compiler, hosted/API
  payment lifecycle and reviewed contract WASMs (#1163), including fixed 15% shares,
  varied recipients, exact fixed rosters and resource-failure admission. Document
  artifact compatibility, conditional activation/rollback and unperformed live gates;
  no artifacts or hosted services are activated.

- Private flow template drafts and immutable published versions with owner-only
  management APIs, declared typed creation bindings, retained retirement evidence
  and pinned network/factory/WASM/ABI compatibility checks (#1164). Binding previews
  validate all supported standard flow types without deploying instances.

- Opt-in hosted payment forms for policy-v1 deployments (#1162). Wallet-only payers
  review required execution inputs, fixed destinations, revisions, amounts, fees
  and network before signing. Owner publishing is authenticated and audited;
  receipt-scoped recovery preserves uncertain payments across reloads and opt-out.
  A separate sign-only wallet ownership proof prevents anonymous callers from
  reserving another payer before preparation; recovery needs no new proof.
  Existing deployments remain disabled by default; no artifacts are activated.

- Builder declarations for payer-supplied Pay recipients and Split recipients,
  allocations and additional rosters (#1161), with constant defaults and stable
  configured rows. Review the full immediate payment path and its exact constants
  before deployment; unsupported artifacts block deployment while allowing draft
  authoring. Stored configuration updates remain unavailable. No artifacts are activated.

- Exact payer-signed execution preparations for new policy-v1 deployments (#1160):
  verified pinned artifacts/current revisions, required node inputs, idempotent
  prepare receipts and one-send recovery through uncertain outcomes. API/SDK reads
  and reconciliation preserve original evidence; legacy public submit paths refuse
  policy-v1. No artifact activation or hosted opt-in is implied.

- Payer-bound execution input contracts and compiler support (#1159) for immediate
  Receive → Pay → terminal Pay/Split paths. Preserve constant recipients/allocations,
  enforce exact fixed execution splits, revisions and replay deadlines, and prevent
  old entry points/routing setters from bypassing new policies. Deployment refuses
  unknown/legacy artifacts and records reviewed hashes/capabilities; no artifacts are
  uploaded or activated by this change. Existing mode-less deployments stay unchanged.

- Shared versioned field-policy and input contracts for reusable flows (#1158):
  distinguish execution arguments, private template creation bindings and guarded
  stored updates. Preserve policies on draft save and reject explicit v1 deployment
  until compatible contracts enforce them. Existing deployments and mode-less flow
  behavior remain unchanged; this foundation activates no runtime capability.

### Removed

- Payroll trigger, owner management APIs, scheduled payroll charges, contract build target and payroll capability/SDK metadata (#1144). Preserve historical payroll storage and the reviewed cancelled TESTNET fixture while refusing new or resumed payroll work. See [payroll retirement](docs/payroll-retirement.md) for the corrective migration disposition, cutover requirements and intentional compatibility exception.

- Retire fiat off-ramping, bank/KYC editors, provider processing and callbacks, Cash Out
  contracts and deployment support (#1141). New Pay/Split/payroll flows use crypto recipients.
  Remove verified blank bank fields from saved graphs/deployment graph snapshots and drop
  empty feature storage under strict migration guards. Preserve crypto deployments, events
  and unknown transaction outcomes; coordinate changed Payer/Splitter ABIs with new WASM activation.
  Hosted settlement, credential revocation and scheduler shutdown require the separate
  [cutover procedure](docs/offramp-retirement.md).

- Remove mutable dev-mode flows, deferred API-filled configuration, builder/deployment controls,
  legacy dev tokens, dedicated dev endpoints and per-payment-recipient payout APIs (#1138).
  Existing-client compatibility is intentionally discontinued for these removed surfaces.
  Standard payments, subscriptions and payroll remain supported;
  retained payroll management now requires an owner session. Off-ramp-only treasury/refund
  operations and fiat payroll configuration are subsequently retired in #1141. The migration deletes undeployed
  dev drafts and strips dev settings from deployment-linked current drafts without restoring
  old graphs or changing deployment snapshots/history. See [the removal notes](docs/dev-mode-removal.md)
  for migration guards and rollout limits.

### Changed

- Recover a hosted first-preparation RPC failure by re-proving the same immutable
  request/capability while retaining non-editable uncertainty. Concurrent original
  and retry simulations preserve one intent; known receipts and uncertain payment
  signatures never become replacement payments (#1163).

- Replay the complete current migration chain after both historical payroll
  preservation paths before schema comparison, retaining checksum and financial
  evidence guards (#1163).

- Add Aklan winners and the Blocktrain: Paiflow x Web3Iloilo showcase, include JRU’s fourth winning project Pundar, use champion/runner-up award labels throughout, and include the supplied Aklan and Iloilo winner/group photos.

- Begin hackathon AI guidance with problem discovery, make Receive → Pay the simplest payment exercise, and label Split walkthroughs and sample apps as optional inspiration. Add varied flow examples, align shared context with retired mutable configuration and participant feature availability, and regenerate the Paiflow Guide PDF.

- Clarify the hackathon app-building challenge around Paiflow, label examples and past winners as optional inspiration, and add examples beyond splitting. Set a two-minute pitch/demo with optional slides and three-minute Q&A; publish the five judging weights (15/20/10/30/25%), preserve the Excel rubric in an internal reference, and highlight the prize pool. Update onboarding, resource links, organiser guidance and the template PDF with flexible pagination.

- Retire stored-file uploads, downloads and deletion with authenticated HTTP 410 responses; remove exclusive storage drivers, MinIO dependencies and configuration. The new migration removes stored-file metadata; underlying object cleanup remains separate. See the [retirement procedure](docs/file-storage-retirement.md) (#989, #881).

- Add confirmed JRU team names to winning-project cards and first-through-fourth placements to the team photo gallery (#1090).

- Run Node CI checks, the full unit suite, and build/SSE verification in parallel while retaining the required `node` gate and all existing checks; cache Next.js build data between compatible host builds (#1129).

- Add 20-entry pagination to the admin audit log, display timestamps in the admin’s browser timezone with UTC available on hover, and fix skipped events between pages (#1102).

- Reorganize Developer API around a compact token list, expandable details, dedicated creation panel and Quickstart. Search eligible deployments across pages while preserving explicit selections and one-time token reveal protections. Add the flow-name index migration; OpenAPI revision 1.2.0 documents the optional owner-session deployment search parameter.

### Security

- Verify the paying source account's signature on the environment network before
  relaying retained v1 execute submissions; unsigned, wrong-key and wrong-network
  envelopes are refused before attribution or RPC submission (#550, #1160).

- Raise the `follow-redirects` override to >=1.16.2 and consolidate transitive `minimatch` versions on >=11.0.1 to address GHSA-mrwp-f3q8-3g9p and GHSA-g3hv-75wg-m249. Preserve the existing audit exception without adding new ignores.

- Remove the obsolete stream-json audit exception because the lockfile resolves patched version 3.7.0; retain the separately accepted elliptic exception and all dependency versions (#1110, #753).

- Request uncompressed tenant-relayer responses for subscription and payroll charging, rejecting other response encodings before JSON parsing or response-driven submission with safe errors. This protocol hardening complements the required patched Node runtime (#1109).

- Build the app from a digest-pinned official Node 22.23.4 image with the bundled Brotli fix, avoiding custom Node source compilation; validate the actual deployment image and migration-first startup in CI (#1113).

- Require Node.js 22.23.4 or newer in the 22.x line, require the Brotli decoder security fix and update the daily-report image, and reject unsupported Node versions or missing decoder API markers during install/build and before deployed startup (#1096).

- Update jsdom's transitive `undici` dependency to 8.12.3 to fix EventSource parser resource exhaustion and mixed-case Subresource Integrity verification ([GHSA-4qv8-2p9j-2685](https://github.com/advisories/GHSA-4qv8-2p9j-2685), [GHSA-f72v-6w45-q472](https://github.com/advisories/GHSA-f72v-6w45-q472)).

- Upgrade Zod's runtime collection parser and its form resolver to address oversized constrained-collection resource exhaustion, preserving existing identifier, integer, default and form validation behavior ([GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5)).

- Update the Rust contract workspace's transitive `serde_with` and `serde_with_macros` dependencies to 3.21.0 to fix the KeyValueMap serialization panic ([GHSA-7gcf-g7xr-8hxj](https://github.com/advisories/GHSA-7gcf-g7xr-8hxj)).

### Fixed

- Refuse deployment preparation when the saved flow type, raw graph or stored parameters identify retired Payroll instructions, before artifact lookup or RPC work; preserve historical records and ordinary payment preparation (#1148).

- Preserve the reviewed cancelled payroll deployment, roster, original transaction identities and audit history during payroll retirement; retain historical schema without active payroll CRUD and block payroll recovery, ordinary-subscription admission and TTL spending. Support both unapplied and completed original-cleanup migration histories with explicit checksum checks and a forward schema restoration (#1144, #1146).

- Encode public embed customer-payment QR links using the configured public app URL so reverse-proxy container addresses do not reach customers (#577).

- Keep the app Docker configuration in `.railway/app.json` with explicit app-service selection, avoiding app build settings as repository-wide defaults for sibling services (#1113).

- Prepare `/data/files` for the non-root app image so the configured file-storage path remains writable without changing deployment settings (#1113).

- Allow anonymous visitors and signed-in non-owners to load the public embed's customer payment-page QR while retaining deployment retirement checks and public read limits (#577).

- Hydrate stored deployment events consistently across server and browser locales/timezones, then show event timestamps in the browser’s local time with UTC available on hover (#1119).

- Reconcile develop deployment preparation/resumption with Lantern integration signing guards: retain unknown hashes, resume only proven-safe original preparations, and retry explicitly unaccepted submissions using identical in-memory signed bytes (#1106).

- Retry an initial automatic Hold probe read failure after one minute while retaining longer backoff for repeated failures, contract reverts and submission/finality errors (#1076).

- Check recent deployment attempts on each ordinary minute reconciliation tick instead of allowing missing RPC reads to grow into multi-minute confirmation backoff; preserve original-hash recovery and long-term unresolved history (#1079).

- Reconcile durable funding and service transaction finality in the background after the browser leaves, including completed submission work and existing confirmed signed transactions; retain unknown outcomes and original hashes with bounded fair retries (#1097).

- Keep flows whose deployments have all retired out of the default dashboard, with paginated access to retained definitions in Retired flows and clearer counts for the displayed results (#1092).

- Return a state conflict for a verified already-active Subscription reactivation during wallet preparation, while retaining upstream classification for unproven or unrelated failures (#1078).

- Reconcile Subscription billing history from confirmed charge-event ledger times, including cancelled subscriptions and retained events behind the cursor; fence stale schedule refreshes against newer configuration, cancellation and retirement observations (#1077).

- Preserve Schedule vested entitlement when pause/resume crosses its fixed window; keep duplicate controls idempotent and reject inconsistent accounting before claims or retrieval. Streamer artifact version 6 requires separate activation and does not repair existing instances (#1075).

- Update vulnerable runtime and test dependencies to restore the CI audit gate without adding exceptions. The wallet SDK's TOML parser now rejects integers that cannot be represented safely instead of returning rounded metadata.

- Bound public Subscription allowance reads, approval preparation, submission eligibility and status recovery to shared interactive RPC deadlines; distinguish unavailable RPC services from absent accounts while preserving original approval hashes and uncertain finality (#1074).

- Bound guarded Schedule state, funding and control reads to one interactive RPC deadline; distinguish unavailable and malformed upstream responses while preserving controller checks and original-hash recovery.

- Reject execute amounts above the contract i128 maximum with a field-level validation error before RPC lookup or transaction preparation.

- Bound Subscription control submission checks, state reads and reconciliation to one interactive RPC deadline, and distinguish unavailable account/allowance reads from genuine missing accounts without changing transaction recovery.

- Give deployment preparation one shared 25-second network budget across funding, account lookup and simulation; distinguish unavailable RPC services from unfunded accounts and allow safe preparation retries before signing.

- Give Subscription cancellation and reactivation preparation one shared 25-second RPC budget; report source-account and simulation transport failures as upstream errors without reserving an intent when preparation fails.

- Keep deployment submissions with uncertain RPC outcomes pending under their original transaction hash, including relayer deployments; resume the original unsigned preparation after a reload when it was never accepted, and permit deliberate replacement only after proving expiry.

- Report payment source-account RPC failures as upstream errors instead of misleading unfunded-account errors; reserve funding guidance for a successful ledger read proving the account is absent.

- Give interactive payment preparation, submission and original-hash status recovery one shared 25-second RPC budget; keep background workers at their existing timeout and preserve confirmed outcomes when optional event catch-up runs out of time.

- Preserve uncertain payment submissions with original-hash recovery guidance, and catch up indexed events after successful status recovery without changing confirmed financial outcomes.

- Preserve optional parameter defaults and inline return fields in the generated SDK reference; align validation assertions with the current address guidance.

- Point SDK package repository metadata to the public source mirror for future releases.

- Preserve typed wallet destinations on Enter until contacts are deliberately navigated; make contact search reachable with Tab and return to the wallet with Shift+Tab or Escape.

### Added

- Showcase the first JRU and NVC Aklan hackathons on the marketing homepage, with an event hub, photo galleries, JRU winning projects and repository links, and shared builder resources (#1090).

- Consolidate Windows setup into one guide and PDF following one path: set up the Paiflow starter, then Engr with Kimi.

- Add the October 20 Aklan hackathon primer and PDF with the event schedule, pitch deck requirements and linked Paiflow Guide; refresh the guide access code and SDK reference links.

- Complete the SDK onboarding README and generated Markdown method/type reference with CI drift checks; align OpenAPI/Postman guidance with the published beta and bounded testnet evidence (API specification correction 1.1.1).

- Reproducible local app/API/packed-SDK developer-token verification, including live selection edits and financial recovery boundaries (#1034).

- Document selected-deployment developer credentials, owner-session management and safe recovery; add a two-deployment server example with separate wallet consent and packed-consumer validation (#1033).

- Unreleased Node SDK support for developer credentials across selected deployments,
  with typed, bounded deployment discovery and credential isolation ([#1032](https://github.com/webnxt-2030/pinkraft/issues/1032)).

- Self-service Developer API panel for creating, selecting deployments, inspecting and revoking multi-deployment tokens, with one-time secret reveal and read/operate permissions ([#1031](https://github.com/webnxt-2030/pinkraft/issues/1031)).

- API v1 support for selected-deployment developer credentials, read/operate permissions, scoped deployment discovery, shared limits and durable caller attribution ([#1030](https://github.com/webnxt-2030/pinkraft/issues/1030)).

- Owner-managed developer token lifecycle APIs with explicit deployment grants, immutable read/operate permissions, expiry and revocation. API v1 credential acceptance follows separately ([#1029](https://github.com/webnxt-2030/pinkraft/issues/1029)).

### Changed

- Restore sign-only Lantern Apps-tab support for public Testnet trigger and
  Subscription allowance pages, adapting the preserved bridge to pre-sign recovery
  and scoped approval intents. Trusted frames bypass WalletConnect and wallet
  navigation; real Android/extension acceptance remains pending (#930, #931, #933).

- Enable the pinned Lantern desktop module in the Testnet wallet picker, with
  synchronous account/network/revocation invalidation, sign-only validation and
  controlled recovery errors. Mobile and mainnet Lantern remain unavailable;
  real-extension joint acceptance is still pending (#1001).

- Persist the prepared transaction hash before wallet signing for deploys, triggers,
  allowance approvals and shared contract calls. Preserve unknown signing outcomes
  across reloads, release only matching explicit cancellations, and recheck account
  and network before a single submission (#1065).

- Record Lantern’s reported desktop API/build readiness, artifact and executable-fixture
  gates, error/recovery acceptance, and completed scanner-fixture handoff; keep the
  provisional adapter disabled until the real module and extension are verified (#1001).

- Permit app framing only by Lantern's exact Android and Chrome-extension origins,
  with consistent CSP protection on middleware and static responses; embedded
  authentication and signing remain unverified (#1021).

- Recover wallet deployments after an RPC timeout through authenticated owner status checks; retain pending recovery until the matching deployment is confirmed in the app. (#1000, #1003)

- Isolate shared wallet signing from deprecated payroll recovery names while retaining
  legacy deployment-request reservations; exclude payroll/off-ramp from Lantern acceptance
  and document the existing flags that block new use without stopping settlement.

- Record five expired real unsigned Testnet scan samples: factory deployment,
  deposit, Streamer top-up, one-stroop token approval, and a read-only actual-builder
  distribution simulation. Preserve public metadata and explicit remaining Lantern
  acceptance and capture-provenance limits;
  retain the five synthetic examples (#1003).

- Align alpha testing guides and PDFs with the shared wallet picker, keeping
  Freighter as the wallet for this test plan and Lantern explicitly unavailable.

- Reject a contract action's mismatched server network before asking a desktop
  wallet to sign, while retaining signed-envelope validation before submission.

- Keep new-flow controls natively disabled until hydration can handle a click,
  preventing an enabled server-rendered button from silently losing the first tap
  on a slow connection (#1003).

- Preserve unresolved payroll update requests and every returned transaction hash
  across navigation and reloads. Block replacement actions, cancel stale roster
  approvals and validate all wallet responses before dispatch.

- Report browser wallet-deployment acceptance as explicitly pending rather than
  passing after a timeout; retain active draft-builder and deployment-review
  assertions (#1003).

- Validate every deployment wallet response and persist its public deployment ID
  and transaction hash before submission. Preserve unresolved submissions across
  navigation and reloads, with status-only recovery and browser admission locks.

- Bind payment-trigger and allowance signatures to the exact approved wallet
  session and unchanged transaction. Cancel stale approvals before dispatch;
  preserve submitted hashes across view changes and reloads, and share transaction
  admission with contract controls while retaining allowance-specific reconciliation
  (#1003). Legacy unbound mobile wallet returns require reconnecting.

- Centralize mobile wallet names, icons and handoff links while preserving existing
  Freighter, LOBSTR and xBull behavior; keep Lantern gated on official metadata.

- Keep contract-action signing bound to the selected wallet connection, cancelling
  stale approvals when the deployment, network or action arguments change. Preserve
  submitted hashes across view changes and reloads until finality is known; require
  browser transaction locks and recovery storage before sending (#1003).

- Share wallet initialization between payment triggers and contract calls, preserving
  mobile pairing, wallet return and pending-transaction recovery (#397).

- Use the shared wallet picker for deployment and payroll employee updates, record
  the chosen wallet, and sign with the server-provided transaction network. Bind
  WalletConnect signing to the approved session and cancel stale view attempts.
- Link the Windows Setup Guide from the Paiflow Guide and Iloilo primer, clarify
  its companion PDF role and current Iloilo scope, and align API/AI payment
  guidance with shared RPC deadlines and original-transaction recovery.

- Rename the Web3 Iloilo participant guide to an event primer matching Aklan's section structure, using Iloilo's updated event dates, agenda and meeting links; remove the additional mechanics and onboarding subsections and regenerate the PDF.

- Split Part 2 of the Paiflow Guide into the recommended starter video tutorial (2.a) and written instructions for a fresh repository (2.b), with highlighted guidance for choosing a path.

- Refresh the Paiflow Guide for the minimal SDK payment starter and regenerate the shared guide and event-primer template PDFs.

- Make the SDK the default Node integration path in hackathon resources and shared AI context, with the payment-only SDK starter as an optional example; retain Campus Snacks as a domain sample for its planned SDK migration.

- Shorten address validation messages to actionable instructions without repeating the entered address, and show builder errors in the regular UI font.

- Keep builder address fields within the settings panel while typing invalid addresses; wrap long validation messages.

- Make inline address-book saving discoverable with a labeled Save contact button, full-address review, keyboard controls, and saved-contact status; keep wallet input focus and prevent inline saves from replacing existing contact names.

- Adopt shared builder controls for Receive, Schedule, HTTP Webhook, Subscription, crypto Pay/Split, and amount/time conditions, preserving numeric clearing, precision, and validation behavior.

- Dock builder node settings over the right side, including the English preview, with a full-height scrolling form; clicking blank canvas closes settings, and AI chat shares the same space. Mobile keeps its bottom sheet.

- Align the builder's English preview to the far right of its desktop toolbar.

- Simplify deployment API access into Quickstart, Credentials and Reference tabs,
  with flow-specific examples, grouped operations and separate token history.
  Condense Developer API guidance into a server-storage reminder and expandable
  permission and access details.

- Make the Paiflow guide a two-part end-to-end walkthrough for the app and SDK,
  including Google signup, access codes, per-step videos, developer-token setup,
  SDK 0.2.0 installation, payout verification and original-transaction recovery.

- Consolidate participant PDFs into the event primer and Paiflow Guide; move the
  standalone HTTP checkout example into the API README and retire the API
  quickstart Markdown, PDF and dedicated renderer. Keep detailed SDK/API
  references on GitHub and document both supported API credential families.

- Limit developer and deployment API token last-used timestamp writes to once per
  five minutes per token, while retaining authentication checks on every request.

- Save analytics snapshots beside an explicitly selected environment file by
  default; retain `--dir` overrides and the existing fallback without `--env-file`.

- Add an optional total relayer transaction fee ceiling before envelope signing;
  configuring it also refuses automatic restoration in the invocation builder.

- Publish the first `@paiflow/sdk@0.1.0` beta under the separately approved release
  and annotated `sdk-js-v0.1.0` tag on 15 October 2026.

- Reconcile SDK installation/release status and API/hackathon verification guidance
  with the dated testnet evidence, retaining fee-blocked payout tests and environment limits.

- Record the successful bounded testnet Swap rehearsal, exact USDC receipt and
  measured storage-rent fees, closing the deferred execution evidence gap (#982).

- Document bounded SDK testnet verification and explicit Swap fee, demo-token,
  scheduler and release-readiness limits, with links to the live evidence (#964).

### Added

- Deterministic unsigned TESTNET envelope samples for Lantern scan-fixture
  preparation, with synthetic-state limits and builder/decoder verification (#1003).

- Prepare an experimental Lantern desktop adapter with fake-provider tests and
  an explicitly unavailable picker entry pending upstream provider verification
  and real-extension acceptance (#1001).
- A reusable hackathon event primer template and PDF, with embedded resource links
  and organiser notes for event decisions, schedule checks and documentation structure.

- Include API request totals, endpoint/method counts and deltas in analytics
  snapshots by default, with compatible API baselines and `--no-api` opt-out.

- Optional host-scoped PostHog event/account aggregates in analytics snapshots,
  retaining separate compatible baselines and publishing history atomically.

- Default snapshots to staging/testnet, EXTERNAL and PostHog enabled; add
  `--env-file` for an explicit private credential source and `--no-posthog` opt-out.

- A daily API report batch command and separate Railway cron configuration, saving
  dated report revisions with bounded refresh for late-arriving telemetry.

- Durable daily API request aggregates and a `--daily` report mode, preserving
  endpoint counts and mergeable latency statistics beyond 30-day raw retention.

- Save compatible cumulative analytics snapshots with exact integer deltas between
  runs using `pnpm analytics:snapshot` (#995).

- SDK quickstart, API migration/coverage guide and packed-package examples for
  browser-wallet payments, controls, funding, allowance, Webhooks and event recovery (#963).

- Typed SDK keyed and explicitly unkeyed webhook callbacks with isolated secrets,
  signed-authorization error redaction and token-authorized early release (#962).

- Typed SDK Subscription state, cancellation/reactivation wallet controls and
  public additive allowance consent, preserving distinct intent/status protocols (#961).

- Typed SDK Schedule state and explicit pause/resume/retrieve wallet controls,
  retaining server reconciliation and replacement evidence (#960).

- Typed SDK funding discovery, preparation, explicit signing/submission and intent
  reconciliation for Schedule and Webhook nodes, preserving wallet consent and
  uncertain transaction recovery (#959).

- Explicit SDK execute/public payment preparation, submission and legacy status,
  with optional caller signing, cancellation and preparation metadata retention (#958).

- Typed Node SDK deployment reads, bounded event pagination, public utilities,
  hosted URL helpers and public embed snapshot SSE (#957).

- Add the unreleased SDK HTTP foundation: isolated authentication, response metadata,
  typed errors and cancellation/timeouts (#956).

- Unreleased standalone Node SDK package scaffold with ESM declarations and clean-consumer artifact validation ([#955](https://github.com/webnxt-2030/pinkraft/issues/955)).

- Proposed Node SDK contract and existing-deployment API coverage ([#954](https://github.com/webnxt-2030/pinkraft/issues/954)); no package published yet.

- App, API, and future SDK release policy, with contributor and agent guidance.

### Fixed

- Handle static deployment-discovery route contexts and restore readable Developer API primary-button contrast, found by integrated browser/API verification (#1034).

- Reconcile the staging-only Railway configuration with the distinct live/archive
  database volumes and guard its target; infrastructure applies remain separately
  controlled (#529).

- Improve builder interval labels and field errors, and show asset restrictions and
  recipient allocations without requiring hover (#988).

- Allow anonymous Schedule state reads through middleware while retaining sandbox,
  deployment lifecycle and mutation authentication guards (#977).

- Harden SDK cancellation cleanup and JSON bounds, retain contract-address validation
  diagnostics, and remove stale build outputs before packing; record beta coverage
  and outstanding live verification (#964).

- Run the existing Node and Rust CI checks for pushes and pull requests to `testing`.

Historical releases have not been reconstructed. The existing `0.1.0` package
version does not establish a release date or deployment history.
