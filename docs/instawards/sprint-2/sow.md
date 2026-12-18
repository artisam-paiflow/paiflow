# Paiflow — Instawards Sprint 2 Statement of Work

> Statement of Work for the Stellar Development Foundation Instawards program (Philippines chapter),
> Sprint 2. Submitted 20-Nov-2026 and approved; the sprint started 17-Dec-2026. This is the
> reference for what Sprint 2 delivers and how it is evidenced; it is reproduced verbatim from the
> submitted Word document and is not edited to track the code. Only the layout is converted to
> Markdown: the page header ("Instawards Statement of Work (SOW) — 30-Day Scoped Engagement") is
> omitted, and the Annex A cross-reference in §3.4 points to Annex A at the end of this page rather
> than to the source document.

---

## 1. Project & Team Information

| Field                           | Value                                               |
| ------------------------------- | --------------------------------------------------- |
| Project Name:                   | Paiflow                                             |
| Builder / Team Name:            | Mychal Andres B. Pejana                             |
| Primary Contact (Name + Email): | Mychal Andres B. Pejana / mychalpejana.mp@gmail.com |
| Ambassador Chapter:             | Philippines                                         |
| Ambassador Chapter Lead:        | Nelson Lumbres                                      |
| Date Submitted:                 | 20-Nov-2026                                         |
| Suggested Sprint Start Date:    | 30-Nov-2026                                         |

**X Account:** https://x.com/paiflow_xyz

**Live App URL:** https://paiflow.xyz (Stellar testnet)

**Github:** https://github.com/artisam-paiflow/paiflow

**Wallet Address:** GAJBJFQP7VMC62RLTR33UHIXA4MOWE5WIVH72RF4P3YEOWK7XHJVWVYB

**Previous Instaward:** Sprint 1 (Phase 1), 7 Sep – 4 Oct 2026 ($5,000): real-DEX swapper, developer API and shared builder inputs on Stellar testnet. Evidence index: https://paiflow.gitbook.io/paiflow-docs/reference/evidence

## 2. Instawards Overview & Intent

### 2.1 Instawards Purpose (for Builder Context)

Instawards are designed to support short, clearly scoped, execution-focused work that helps a project make tangible progress toward building on Stellar. Instawards are meant to fund specific, achievable outcomes that can be completed and demonstrated within 30 days or less.

This SOW represents a shared commitment between the Builder and the Ambassador Chapter Lead on what will be delivered, why it matters, and how success will be verified.

## 3. Problem Statement & Objective

### Problem Being Addressed

_What specific problem, gap, or blocker is this Instaward intended to solve?_

Paiflow’s first Instawards sprint delivered real-DEX swapping, a configurable slippage setting with a live quote in the builder, and developer API access on Stellar testnet. Paiflow has since published @paiflow/sdk independently. The Receive XLM → Swap → Pay USDC workflow now works, but the protections around each payment don’t yet match what the payer approves:

1. **Swap limits follow the market, not the payer.** The swapper calculates its minimum output from the pool price at execution time, using a slippage percentage set at deployment. If the price moves between preview and execution, the minimum moves with it, so the recipient can be paid less USDC than the quote shown when the payment was set up.

2. **Signed transactions aren’t checked against the approved payment.** For swap payments, Paiflow verifies the network, signature, contract and function, but doesn’t compare swap-specific details (recipient, tokens, amount, minimum output, expiry) against what was approved. The developer API’s deposit submission path, which swap payments use, has no stored intent to compare against.

3. **Quotes aren’t bound to what the payer signs.** For swap payments, the payer signs a deposit of an amount only. No quote, minimum or expiry is attached, and a stale quote can’t be detected.

4. **Developers can’t use these protections.** The API and SDK offer an estimate-only quote, with no way to pass or enforce an approved minimum and expiry.

This Instaward addresses these gaps for the Receive XLM → Swap → Pay USDC workflow on Stellar testnet.

### Objective of This Instaward

_In one or two sentences, what will be true at the end of 30 days if this Instaward is successful?_

By the end of 30 days, payers using Paiflow’s Receive XLM → Swap → Pay USDC workflow on Stellar testnet will approve a specific quote before signing, and that approval will be enforced on-chain and checked before submission, so the recipient never receives less USDC than the minimum the payer approved. Developers will access the same protections through the API and SDK, demonstrated by at least five successful testnet runs through the API/SDK and two through the app.

### 3.1 Relationship to the Customer Development Plan

This Instaward funds only the technical safeguards and API/SDK improvements below. Developer testing sessions are recorded separately in the Paiflow Customer Development Plan and aren’t funded by this SOW: no hours or budget here are allocated to events, recruitment, onboarding or outreach.

### 3.2 Key Outcome

At the end of this sprint, on Stellar testnet, payers and developers will be able to:

- Review a live quote and approve a minimum USDC output and quote expiry before signing a Receive XLM → Swap → Pay USDC payment.
- Sign only valid quotes. Expired quotes are blocked and must be re-quoted.
- Execute the payment with the approved minimum and expiry enforced on-chain, with no USDC paid if the swap fails or falls short.
- Rely on Paiflow to reject a signed transaction that doesn’t match the approved payment before it reaches Stellar.
- Use the same protections through Paiflow’s API and SDK, with docs and a runnable example.
- Verify the swap and recipient payment through transaction records on stellar.expert.

### 3.3 The Gap (Analysis, Current Challenges, and Limitations)

Programmable payment workflows can be difficult for application developers with limited smart-contract experience to configure, understand and use in their projects. Paiflow addresses this gap through a visual, drag-and-drop payment-flow builder on Stellar, with transactions authorized through users’ own wallets.

Within Paiflow, real-DEX swapping already works on Stellar testnet. The remaining gap is that swap protections follow the market rather than the payer: approved quotes aren’t bound to what the payer signs or enforced on-chain, signed transactions aren’t checked against swap-specific payment details, and developers can’t use these protections through the API and SDK.

| Existing Solution                                              | Key Limitation                                                                                                                        | What Your Build Adds                                                                                                                                                            |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SmartDeploy, WebSoroban IDE, Loam, AutoAction                  | Focus on contract development, deployment, management or automation rather than visual composition of predefined payment-flow blocks. | A visual payment-flow builder where users compose predefined Stellar contract blocks, deploy through wallet-signed transactions and monitor execution through live event feeds. |
| Splito, Paystreme, Subs, P'aid Payrolling, MugglePay, HedgePay | Use-case-focused payment applications. Supported workflows, programmability and custody arrangements vary by product.                 | A composable, non-custodial canvas where operators combine split, stream, condition, and swap blocks across many use cases.                                                     |
| Stripe Connect, Dots, Routable, Tipalti, Modern Treasury       | Payment and payout orchestration through provider APIs. Availability, fees and custody arrangements vary by provider.                 | Non-custodial, programmable on-chain flows with transparent smart-contract logic, where funds move according to configured on-chain payment rules.                              |
| Zapier, Make, n8n, Activepieces                                | Automate integrations through external applications and APIs. Settlement guarantees depend on the payment system invoked.             | Executes supported on-chain payment steps atomically within a Stellar transaction, with verifiable transaction hashes.                                                          |

### 3.4 Existing Approaches

Existing approaches include payment platforms, workflow automation tools and smart-contract frameworks. Paiflow combines visual payment-flow configuration with wallet-authorized execution on Stellar, aiming to make programmable payments more accessible to application developers with limited smart-contract experience.

_(For a more comprehensive list of existing solutions, visit [Annex A](#a-similar-projects))_

| Platform                                            | Primary Focus                                                                                                                                         |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web2 Marketplace Rails (Stripe Connect, Dots)       | Fiat/stablecoin payouts and revenue splits for business platforms through provider APIs.                                                              |
| Web2 Automation (Zapier, Make)                      | Trigger-action SaaS workflows; off-chain operational integration rather than money settlement.                                                        |
| Crypto-Native Protocols (0xSplits, Superfluid)      | EVM protocols providing payment primitives such as splitting, streaming and proportional distributions through smart contracts and developer tooling. |
| Developer Infrastructure _(thirdweb, OpenZeppelin)_ | EVM backend tooling, wallet infrastructure, and contract scaffolding for engineers.                                                                   |
| No-Code Web3 Builders (CryptoDo)                    | Visual configuration and deployment of supported smart contracts and web applications on EVM networks.                                                |

### 3.5 Why Stellar

Paiflow’s promise is to make programmable payment flows easy to build and deploy through a visual interface. Delivering that experience calls for fast settlement, low transaction costs and atomic execution—capabilities that make Stellar a strong foundation for small-value, programmable money:

- **Soroban authorization** lets the payer’s own wallet signature cover the approved minimum output and quote expiry, so the contract enforces the minimum and expiry the payer signed; any change to the signed minimum or expiry invalidates the authorization and the transaction is rejected.
- **Native, atomic asset transfers** + USDC Payment actions executed within the same transaction succeed or fail together.
- **Soroban adds programmable contract logic** to Stellar’s asset-transfer infrastructure, supporting workflows such as splits, escrow, streaming and conditional payments.
- **SEP-7 deep links + mobile wallets** make the "scan a QR, sign on your phone, money moves" demo native to the platform, not bolted on.

**Stellar tools used this sprint**

| Tool                                        | Use in Sprint 2                                                                                                                                                                                                              | Deliverable |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| Soroban smart contracts (Rust, soroban-sdk) | Used since Sprint 1. Sprint 2 adds new trigger and swapper versions with a payer-signed swap entry point that enforces the approved minimum and quote expiry, covered by Rust end-to-end tests.                              | D1          |
| Soroswap (testnet)                          | Router integrated in Sprint 1. The new swapper calls it with the payer-approved minimum output instead of the slippage set at deployment.                                                                                    | D1          |
| Soroban RPC                                 | simulateTransaction to build and check each protected-swap transaction before signing; sendTransaction and getTransaction to submit it after validation and track the result. Also used to deploy the new contract versions. | D1–D4       |
| Stellar SDK (@stellar/stellar-sdk)          | Decodes the signed XDR and compares its Soroban authorization entries, call arguments and time bounds with the stored swap intent (D2). Builds the quote-bound transaction in the app and SDK (D3–D4).                       | D2–D4       |
| Freighter (Varial) wallet                   | The payer signs the quote-bound swap payment in the browser (D3), and in the D4 browser example.                                                                                                                             | D3, D4      |
| stellar.expert (testnet)                    | Public evidence: contract IDs, wasm hashes and transaction hashes for the app and API/SDK runs.                                                                                                                              | All         |

### 3.6 Benefits to the Ecosystem

This sprint’s results are reusable by other Stellar developers:

- **Reusable protected-swap pattern.** The payer-signed minimum-and-expiry swap entry point and its end-to-end tests are open source, so other Soroban projects that swap through Soroswap can reuse the pattern.
- **Safer USDC payments.** Payments that convert XLM to USDC can’t pay the recipient less than the payer approved, and transactions that don’t match the approved payment are rejected before they reach the network.
- **Public developer tooling.** The updated API, OpenAPI spec, @paiflow/sdk release and runnable example show how to use Soroban authorization and atomic swaps in a payment integration.

### 3.7 Validation Scope and Practical Use Cases

**Validation Scope:** this sprint validates, on Stellar testnet, payer-approved swap limits enforced on-chain, validation of signed swap transactions against the approved payment, quote approval bound to each signed transaction, and API and SDK support for these protections. Validation uses contract, integration and UI tests, plus testnet transactions through the app and through the API/SDK. Other flow types, new contract templates, additional assets and fiat off-ramps are outside this sprint’s scope.

**Use Cases:**

- **Contributor payouts:** Receive XLM, convert it to USDC and pay a contributor through a configured payment flow.
- **Treasury conversion:** Convert incoming XLM to USDC and forward it to a designated wallet, with a user-approved minimum output.
- **Revenue and collaborator splits (existing capability):** Distribute payments among collaborators using configured shares. This remains part of Paiflow’s broader product offering; this sprint’s protections apply to the Receive XLM → Swap → Pay USDC workflow only.

### 3.8 Sprint Constraints & Targets

- **Testnet only:** all work and validation run on Stellar testnet. No real funds move.
- **Open & accessible:** updated source code in the public repository, a public testnet app and a released SDK version.
- **Technical target:** payer-approved minimum and expiry enforced on-chain, signed-transaction validation in the app and API paths, quote approval bound to each transaction, and API/SDK support.
- **Testnet validation target:** at least five successful Receive XLM → Swap → Pay USDC runs through the API/SDK and at least two through the app, each with its own testnet transaction hash showing the swap result and recipient payment.
- **Sprint constraint:** complete the scoped work within 30 calendar days. Other flow types and the other items in 4.1 Out-of-Scope are excluded.

### 3.9 Security and Risk Considerations

| Risk                                                                                                              | Mitigation                                                                                                                                                                                                                                                          |
| ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Smart-contract logic or authorization errors                                                                      | Review the selected workflow and test successful execution, unauthorized actions and failure cases on testnet. Record results in the test results submitted for each deliverable (Section 6.1).                                                                     |
| Misconfigured payments or unexpected signed transactions                                                          | Show the amount, recipient, network and swap limits before signing. Validate submitted transactions against the intended payment and simulate before submission.                                                                                                    |
| Price changes, expired quotes or failed swaps                                                                     | Enforce the user-approved minimum output and expiry in the contract. Verify that rejected swaps do not produce a downstream payment.                                                                                                                                |
| Incorrect AI-generated payment configuration or disclosure of flow information to an external AI provider         | The AI assistant is disabled on the public testnet app for this sprint, as it was for Sprint 1. AI features are out of scope and left for future sprints.                                                                                                           |
| Approved limits passed without the payer’s authorization (for example, a lower minimum injected by a third party) | The minimum and expiry are covered by the payer’s signature on the new swap entry point and reach the swapper only through the existing parent-authorized call. Tested with unauthorized callers.                                                                   |
| An approved payment replayed                                                                                      | Each approval carries a single-use nonce, using the same replay protection as execution-v1. Tested by resubmitting a used approval in a new transaction.                                                                                                            |
| Changing the shared contract interface breaks existing deployments                                                | The new behavior is a separate entry point on new contract versions registered alongside the existing ones. Already-deployed instances aren’t upgraded and the existing execute_v1 and execute_v2 entry points are unchanged, so existing deployments keep working. |
| Low testnet Soroswap liquidity blocks successful runs                                                             | Liquidity is checked in Week 1, so any problem shows up early, and run amounts stay small.                                                                                                                                                                          |

### 3.10 How it works

**Build and deploy (operator)**

```
Operator drags triggers & actions onto the canvas and wires a money flow (no Rust)
        ↓
Paiflow validates the flow & shows a plain-English summary of what the contract will do
        ↓
Backend builds and simulates the deployment transaction; the operator’s wallet signs it (users’ private keys never touch the server).
        ↓
Signed transaction is submitted via Soroban RPC; backend polls until the contract finalizes on-chain
        ↓
Deployment renders a QR / webhook endpoint — a scan, HTTP POST, or schedule fires the contract
```

**Pay (payer, Receive XLM → Swap → Pay USDC)**

```
Payer opens the payment page, or a developer calls the API/SDK, and sees a live quote
        ↓
Payer approves the minimum USDC output and quote expiry. Signing is blocked if the quote expires.
        ↓
Backend builds and simulates the payment transaction with the approved values bound into it; the payer’s wallet signs it.
        ↓
Paiflow checks the signed transaction against the approved payment and rejects a mismatch before submission.
        ↓
Submitted via Soroban RPC; the swap and USDC payment execute atomically in one transaction, and the contract rejects the payment if the output is below the approved minimum or the quote has expired.
        ↓
The live event feed shows execution records verifiable on stellar.expert.
```

## 4. Scope of Work (30-Day Deliverables)

**Important guidance:** This scope must be achievable within **30 calendar days**. If the work feels larger, it should be reduced or split into more achievable phases.

_Sprint 1 delivered real-DEX swapping, a configurable slippage setting with a live quote in the builder, and developer API access on Stellar testnet; @paiflow/sdk was published independently afterwards. That work is not claimed again, and no hours in this SOW are spent reviewing, verifying or refining it. This sprint funds only new development, testing and documentation below for the Receive XLM → Swap → Pay USDC workflow: payer-approved swap limits enforced on-chain, validation of signed swap transactions against the approved payment, quote approval bound to each transaction, and API and SDK support for these protections. All work and validation take place on Stellar testnet._

_Implementation methods and task sequencing may be adjusted while preserving the deliverables, required evidence and 30-day completion period. Material changes will be agreed with the Ambassador Chapter Lead._

### 4.1 In-Scope Deliverables

| Deliverable                                                         | Description (What will be built or produced?)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Why this matters                                                                                                                                        |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deliverable 1<br>**Guaranteed Minimum Payout** (Week 1)             | Add a new payer-signed swap entry point to new versions of the deposit trigger and Soroswap swapper contracts. The payer’s signed call carries a minimum USDC output and quote expiry approved for that payment, and the swapper enforces them. The entry point reuses execution-v1’s payer authorization, single-use nonce and ledger-expiry pattern; the existing execute_v1 and execute_v2 entry points are unchanged. Execution is rejected when: 1) the swap output is below the approved minimum; 2) the quote has expired; or 3) the swap fails. The downstream USDC payment runs only after a successful swap. The new versions are registered alongside the existing ones and already-deployed instances aren’t upgraded, so existing deployments, including execution-v1 Pay and Split flows, keep working. They are deployed through the existing factory and template registry on Stellar testnet. Add Rust end-to-end contract tests covering trigger → swapper → payer, including proof that no USDC is paid when a swap is rejected.<br><br>**Existing vs new:** Paiflow’s existing execution-v1 protocol (not funded by any Instaward) gives Pay and Split flows a payer-signed entry point with a single-use nonce and ledger expiry. It supports a single asset per payment, so swap flows are excluded from it. For swaps, the current swapper calculates its minimum at execution time from live pool reserves and a slippage percentage set at deployment, with a deadline a fixed number of seconds after execution. The trigger passes only the asset and amount. **New in this sprint**: the payer-signed swap entry point carrying a per-payment approved minimum and quote expiry, their enforcement in the swapper, and the end-to-end contract tests. The nonce and expiry pattern is reused from execution-v1, not claimed as new. | The recipient never receives less USDC than the minimum the payer approved. If the swap can’t meet it, no payment is made.                              |
| Deliverable 2<br>**Verified Payments** (Week 2)                     | Store the approved swap intent when a swap transaction is prepared, in both the app and developer API paths. Before returning a transaction for signing, check that it encodes the approved intent: XLM input amount, token identifiers, approved minimum output and quote expiry, transaction time bounds and Soroban authorization entries, with the USDC recipient checked against the deployed payment configuration. At submission, accept a signed transaction only if it matches the stored, checked intent, and reject submissions to the new protected swap entry point that have no matching intent, all before anything is sent to Soroban RPC. Existing swap deployments without the new entry point are unchanged. Mismatches are rejected with a clear error. Each new check has an automated test using altered or mismatched transactions. Validation is implemented for the Receive XLM → Swap → Pay USDC workflow, and the validation layer is designed to extend to other flow types in future work.<br><br>**Existing vs new:** Paiflow already decodes signed transactions using the configured network and checks the signature, single operation, contract and function. App submissions must match their prepared transaction exactly, and policy-v1 API executions already store an intent. These are reused unchanged and not claimed. **New in this sprint:** the swap intent, the check that each prepared swap transaction encodes it, and intent binding for swap payments on the developer API’s deposit path, which has none today. Non-swap deposit submissions on that path are unchanged.                                                                                                                                                                                                                                    | The transaction sent to Stellar matches the payment the user approved on every checked field, whether it comes from the app or a developer integration. |
| Deliverable 3<br>**Quote-Bound Transactions** (Week 3)              | Add quote approval at payment time to the swap workflow. Before signing, the payer sees a live quote and approves a minimum USDC output and quote expiry for that payment. The preview shows the XLM input amount, USDC recipient, estimated USDC output, approved minimum, an expiry countdown, the network and contract identifiers. When the quote expires, signing is blocked and the payer re-quotes, with any price change from the previous quote highlighted. The approved values are written into the transaction the payer signs, so they’re enforced on-chain (D1) and checked before submission (D2).<br><br>**Existing vs new:** Sprint 1 delivered the slippage setting, a live quote in the builder and deploy review, and a basic preview, and these aren’t claimed again. Today the payer sees no quote and signs a deposit of an amount only. Quote approval at payment time, binding into the transaction, expiry handling and the preview’s new fields (estimated USDC output, approved minimum and expiry countdown) are new.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | The payer approves a specific quote for each payment, and can’t sign a stale quote.                                                                     |
| Deliverable 4<br>**API & SDK Support for Protected Swaps** (Week 4) | Extend the developer API, OpenAPI specification and @paiflow/sdk to support D1–D3: the quote response includes the estimate, approved minimum and expiry; payment preparation accepts the approved minimum and expiry; and signed transactions submitted through the API pass D2 validation, with structured error responses.<br><br>Publish updated docs and a runnable JavaScript/TypeScript example covering quote, preparation, signing (Freighter in the browser, or a testnet key in Node), validated submission, transaction polling and result retrieval, and release the updated SDK version. Execute and record five successful Receive XLM → Swap → Pay USDC runs on Stellar testnet through the API/SDK, each with its own transaction hash showing the swap result and recipient payment. Provide a screen-recorded end-to-end demo, including one rejected case (expired quote).<br><br>**Existing vs new:** @paiflow/sdk 0.3.0 (beta) and the API already offer an estimate-only swap quote, generic payment preparation and submission, and a browser example with Freighter signing for plain payments, which the new example builds on. Approved-limit parameters, binding quotes with expiry, validation errors in the API and SDK, the protected-swap example and the recorded testnet runs are new.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Developers can integrate the protected swap-and-pay workflow into their own apps, and the testnet runs and demo show it working end to end.             |

### Out-of-Scope (Explicitly Not Included)

- Any deployment outside Stellar testnet. Every deliverable is built, tested and demonstrated on Stellar testnet only.
- Validation and protections for flow types other than Receive XLM → Swap → Pay USDC.
- Marketing, events, hackathon organization, participant recruitment, onboarding, surveys and customer-feedback reporting.
- New contract templates, additional assets or stablecoins, MoneyGram or other fiat off-ramps.
- A new standalone SDK, or API/SDK expansion beyond D4.
- An independent security audit.
- AI assistant features. Disabled for this sprint; future work.
- Migration of existing deployments to the new contract versions.
- Fixes to Sprint 1 or earlier features. Any such fixes are unbilled and outside this SOW. Funded work extends existing code only where a deliverable requires it, as stated in each deliverable’s “Existing vs new” note.

### 4.2 Deliverable-Aligned Budget Request

| Requested Budget Amount | Rationale for Budget Request                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| $5,000                  | 160 hours at a flat $31.25/hour. All hours are technical: development, testing and technical documentation.<br><br>**Deliverable 1 — Guaranteed Minimum Payout (Week 1): $1,750 (56 hours).** New trigger and swapper contract versions with a payer-signed swap entry point, swapper enforcement of the approved minimum and expiry, factory and registry integration, and end-to-end contract tests.<br>**Deliverable 2 — Verified Payments (Week 2): $1,000 (32 hours).** Swap intent storage, validation that each prepared swap transaction encodes the approved intent, intent binding for swap payments on the developer API deposit path, and automated tests for each new check.<br>**Deliverable 3 — Quote-Bound Transactions (Week 3): $1,250 (40 hours).** Quote approval at payment time, expiry countdown and re-quote handling, extended preview, binding into the transaction, UI and integration tests, and at least two testnet runs through the app.<br>**Deliverable 4 — API & SDK Support for Protected Swaps (Week 4): $1,000 (32 hours).** API, OpenAPI and SDK updates, structured validation errors, docs and a runnable example, an SDK release, five recorded testnet runs and the end-to-end demo.<br><br>All 160 hours are new testnet development, testing and documentation for D1–D4. No hours are allocated to reviewing or re-verifying earlier work, and no funding is allocated to marketing, events, onboarding, infrastructure or other non-technical work. |

## 5. 30-Day Execution Plan & Timeline

### 5.1 Weekly Breakdown

| Week   | Planned Work                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Expected Output                                                                                                                                                                                                               |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Week 1 | **Guaranteed Minimum Payout**<br>- Design the payer-signed swap entry point and swapper interface for the approved minimum and expiry, carried in the payer’s signed call and passed to the swapper through the parent-authorized call, reusing execution-v1’s authorization, nonce and expiry pattern.<br>- Implement on-chain enforcement in the swapper, and apply the reused nonce replay protection to the new entry point.<br>- Write contract tests: success, below minimum, expired quote, failed swap, replay, unauthorized caller.<br>- Add end-to-end trigger → swapper → payer tests.<br>- Deploy the new versions on testnet through the factory and template registry.<br>- Check XLM/USDC liquidity on testnet Soroswap. | - New contract versions deployed on testnet (contract IDs and wasm hashes).<br>- Contract test results.                                                                                                                       |
| Week 2 | **Verified Payments**<br>- Define the swap intent and store it at preparation in the app and API paths.<br>- Check that each prepared transaction encodes the intent (amount, tokens, minimum and expiry, time bounds, authorization entries; recipient against the deployed configuration).<br>- Bind swap submissions on the API deposit path to the stored intent, as app submissions already are, and reject protected-swap submissions with no matching intent. Non-swap deposit submissions and existing swap deployments are unchanged.<br>- Return clear rejection errors.<br>- Write automated tests with altered and mismatched transactions for each new check.                                                              | - Validation working in both paths.<br>- Test results covering every new check.                                                                                                                                               |
| Week 3 | **Quote-Bound Transactions**<br>- Build quote approval at payment time.<br>- Extend the preview (amount, recipient, estimate, approved minimum, expiry countdown, network, contract IDs).<br>- Block signing on expired quotes, add re-quote and highlight price changes.<br>- Bind the approved values into the signed transaction.<br>- Write UI and integration tests, and run the full flow through the app on testnet at least twice.                                                                                                                                                                                                                                                                                              | - The approved-quote flow working in the app.<br>- Screenshots of each state (fresh, expiring (countdown near zero), expired, re-quoted).<br>- Test results.<br>- At least two testnet hashes for runs through the app.       |
| Week 4 | **API & SDK Support for Protected Swaps**<br>- Add approved-limit parameters, the binding quote response and structured validation errors to the API, OpenAPI and SDK.<br>- Write docs and a runnable JS/TS example.<br>- Release the updated SDK.<br>- Execute five testnet runs through the API/SDK.<br>- Record the end-to-end demo, including an expired-quote rejection.<br>- Compile the evidence package.                                                                                                                                                                                                                                                                                                                        | - Updated API, OpenAPI and SDK release.<br>- Docs and a runnable example.<br>- Five testnet transaction hashes showing the swap result and recipient payment.<br>- Demo recording.<br>- Final evidence package (Section 6.1). |

## 6. Evidence of Completion (Required)

**Important guidance:** Evidence should be clear, verifiable, and easy to review by the Ambassador Chapter Lead **with minimal technical expertise**.

### 6.1 Planned Evidence to Be Submitted

| Deliverable                                                | Evidence Type<br>(link, repo, demo, screenshot, doc, tx hash, etc.)                                                                         | Description                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deliverable 1<br>**Guaranteed Minimum Payout**             | Repository links or PRs; contract test results; testnet contract IDs and wasm hashes                                                        | The new trigger and swapper contract source, and their contract IDs and wasm hashes on stellar.expert. Test results showing: a successful swap meeting the approved minimum, and rejection of below-minimum output, expired quotes, failed swaps, replayed approvals and unauthorized callers. End-to-end tests showing no USDC is paid after a rejected swap.                                                   |
| Deliverable 2<br>**Verified Payments**                     | Repository links or PRs; automated test results                                                                                             | Implementation of swap intent storage, prepared-transaction validation and intent binding for swap submissions on the API path. Test results showing valid transactions accepted and altered transactions rejected for each new check: amount, tokens, minimum and expiry, time bounds, authorization entries and recipient, plus API protected-swap submissions with no stored intent.                          |
| Deliverable 3<br>**Quote-Bound Transactions**              | Repository links or PRs; screenshots; UI and integration test results; testnet transaction hashes                                           | Screenshots of the preview in each state: fresh quote, expiring (countdown near zero), expired with signing blocked, and re-quoted. Tests showing an expired quote can’t be signed, a price change from the previous quote is highlighted on re-quote, and the previewed values match the signed transaction. At least two testnet runs through the app, each with its own hash.                                 |
| Deliverable 4<br>**API & SDK Support for Protected Swaps** | Repository links or PRs; updated OpenAPI spec and docs; runnable example; SDK release link; five testnet transaction hashes; demo recording | API and SDK changes, with test results for the new approved-limit parameters, binding quote response and structured validation errors. Docs and a runnable JS/TS example. The npm release of the updated SDK. Five successful testnet runs through the API/SDK, each with its own hash showing the swap result and recipient payment. A screen recording of the full flow, including an expired-quote rejection. |

Stellar testnet is reset from time to time, so the demo recording and screenshots in this package keep a copy of every result.

### 6.2 Evidence Verification Checklist (For Ambassador Use)

For each deliverable, the Ambassador Chapter Lead will assess whether evidence is present and sufficient.

| Deliverable   | Evidence Present | Evidence<br>Partial | Evidence Missing | Comments |
| ------------- | ---------------- | ------------------- | ---------------- | -------- |
| Deliverable 1 | ☐                | ☐                   | ☐                |          |
| Deliverable 2 | ☐                | ☐                   | ☐                |          |
| Deliverable 3 | ☐                | ☐                   | ☐                |          |
| Deliverable 4 | ☐                | ☐                   | ☐                |          |

### 6.3 Success Metrics

**_Why several targets are 0:_** _these metrics count failures the safeguards prevent. Each is checked by an automated test that deliberately attempts the failure, and 0 means the protection worked in every tested case._

| Metric                                                              | Baseline (today)                                           | Target                                             |
| ------------------------------------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------- |
| New trigger and swapper versions deployed on testnet                | Configured slippage only                                   | **Yes** (contract IDs and wasm hashes)             |
| Swaps executed below the payer-approved minimum                     | No per-payment approved minimum                            | **0** (contract tests)                             |
| Expired quotes executed on-chain                                    | No quote expiry                                            | **0** (contract tests)                             |
| USDC payments made after a rejected or failed swap                  | Not tested end to end                                      | **0** (end-to-end contract test)                   |
| Altered or mismatched swap transactions submitted to RPC            | Swap fields not checked; no intent on the API deposit path | **0** (one test per new check, app and API)        |
| Expired quotes signable in the app                                  | No quote expiry                                            | **0** (UI test)                                    |
| Previewed values match the signed transaction                       | No values bound                                            | **100%** (integration test)                        |
| API/SDK support for approved minimum, expiry and validation errors  | Estimate-only quote                                        | **Released** (SDK version on npm, OpenAPI updated) |
| Successful testnet runs through the API/SDK, each with its own hash | 0 with approved minimum and expiry                         | **≥ 5**                                            |
| End-to-end demo with a rejected case                                | None                                                       | **1 recording**                                    |

## 7. Next-Step Alignment

### 7.1 Anticipated Next Step After Completion

After this Instaward, the most likely next step is:

- ☑ Apply to SCF Build Award
- ☐ Continue development independently
- ☑ Apply for a follow-on Instaward (if eligible)
- ☑ Seek other ecosystem support
- ☐ Other:

## 8. Instawards Constraints Acknowledgement

By submitting this SOW, the Builder acknowledges:

- ☑ This scope will be completed within **30 days or less**.
- ☑ Instawards support execution, not open-ended exploration.
- ☑ A project may receive **no more than two follow-on Instawards**.
- ☑ Each Instaward is capped at **$5,000**.
- ☑ Total Instawards funding may not exceed **$15,000**.

## 9. Submission Confirmation

Once finalized, this Statement of Work will be submitted by the Ambassador Chapter Lead via the Instawards Airtable submission form for review and approval.

## A. Similar Projects

### Stellar-native

#### Direct visual no-code payment-flow builders

None found

#### Partial overlaps (payment, split, stream, subscription, automation)

| Solution                                                                                | What it is                                                                           | Paiflow's edge                                                                                                                                                       |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [SmartDeploy (SCF)](https://launch.smartdeploy.dev/)                                    | A Smart contract management tool for soroban devs                                    | SmartDeploy still requires users to know how to                                                                                                                      |
| [Splito (SCF)](https://communityfund.stellar.org/project/splito-aoj)                    | Consumer app bridging crypto and real-world payments.                                | Splito is consumer payment tooling, not a visual builder for programmable flows. Paiflow is B2B/operator-facing with composable split/stream/condition/swap blocks.  |
| [Paystreme (SCF)](https://communityfund.stellar.org/project/paystreme-lpy)              | Payment streaming platform for real-time service payments.                           | Paystreme is a single-use-case streaming app. Paiflow generalizes streaming as one block inside a larger visual flow.                                                |
| [Subs (SCF)](https://stellar.subsprotocol.com/)                                         | SDK for blockchain subscriptions on Soroban.                                         | Subs is a developer SDK; Paiflow exposes subscription-like logic to non-technical operators via a canvas.                                                            |
| [P'aid Payrolling (SCF)](https://communityfund.stellar.org/project/paid-payrolling-0sk) | Payroll app with blockchain abstracted away.                                         | P'aid is payroll-centric and likely custodial/abstracted. Paiflow is non-custodial and composable across use cases, not just payroll.                                |
| [MugglePay (SCF)](https://mugglepay.com)                                                | Merchant crypto checkout with auto-swap on Soroban.                                  | MugglePay is checkout/payment acceptance. Paiflow is workflow orchestration (split, stream, condition, swap) deployed as user-owned contracts.                       |
| [HedgePay (SCF)](https://hedgepay.app)                                                  | Self-custodial mobile wallet with DeFi savings and automated transactions for LatAm. | HedgePay targets end consumers. Paiflow targets operators/fintechs building payment flows. Also, it functions more like a bank account                               |
| [AutoAction](https://github.com/57blocks/Stellar-AutoAction)                            | Smart-contract automation tool for time/event-based transactions.                    | AutoAction is developer tooling for automation bots (interface is CLI). Paiflow is a no-code canvas where operators design the contract + automation logic visually. |
| [Soroban Timelock Contract](https://github.com/57blocks/stellar-timelock-contract)      | Standard timelock contract for Soroban devs.                                         | A single primitive. Paiflow packages timelock-like behavior into a visual condition block, no Rust required.                                                         |
| [WebSoroban IDE](https://www.websoroban.in/)                                            | Browser-based code IDE for writing and shipping Soroban contracts, with AI copilot.  | Code-first IDE for developers. Paiflow is no-code for operators.                                                                                                     |
| Loam                                                                                    | Framework for creating composable smart contracts                                    | Loam still requires users to know how to code in rust. Paiflow supports both developers and non-developers                                                           |

### On-Chain

| Solution                                                           | What it is                                                                                                            | Paiflow's edge                                                                                                                                                              |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [0xSplits / Splits.org](https://splits.org)                        | Decentralized revenue-splitting protocol on EVM. Immutable split contracts, widely integrated.                        | Paiflow offers split plus stream, condition, swap, and trigger logic in one canvas on Stellar. Splits is EVM-only and single-purpose.                                       |
| [Superfluid](https://superfluid.org)                               | Real-time money streaming on EVM. Per-second programmable cashflows.                                                  | Paiflow can bundle streaming with splitting/conditions in one deploy. Superfluid is EVM-only and requires dev integration.                                                  |
| [Sablier](https://sablier.com)                                     | Token streaming for vesting, payroll, airdrops on EVM.                                                                | Paiflow is a multi-block visual builder; Sablier is a streaming-specialist protocol.                                                                                        |
| [LlamaPay](https://llamapay.io)                                    | Recurring payment streams focused on DAO payroll.                                                                     | Paiflow generalizes streaming as one block among many; non-custodial on Stellar with cheaper fees.                                                                          |
| [Streamflow](https://streamflow.finance)                           | Solana-native token vesting, streaming, batch payouts, airdrops, payroll.                                             | Streamflow is the closest cross-chain analog, but Solana-only and protocol-centric. Paiflow differentiates on Stellar, visual canvas, and user-owned contract deploy model. |
| [Coinshift](https://docs.coinshift.xyz/business/about-us/overview) | Non-custodial multi-chain treasury management on Safe; mass payouts to 150 addresses, Superfluid streams, accounting. | Coinshift is treasury/DAO-centric and Safe-dependent. Paiflow targets fintechs/MSMEs with a simpler "if-this-then-pay" canvas and no multi-sig overhead.                    |
| [Request Network / Request Finance](https://request.network)       | Non-custodial crypto invoicing and payouts; $2B+ processed, 0.25% fee.                                                | Request is invoice/payment-request first. Paiflow is flow-automation first (split, stream, condition, swap triggered by events).                                            |
| [DeFi Saver](https://defisaver.com)                                | No-code DeFi automation with Recipes, Actions, Triggers, Strategies on EVM.                                           | Conceptually closest to Paiflow's trigger-action model, but DeFi Saver is DeFi-position management, not payment-flow orchestration, and EVM-only.                           |
| [Coinrule](https://coinrule.com)                                   | No-code rule-based trading-bot automation.                                                                            | Coinrule is trading/investment automation, not payment distribution or payout orchestration.                                                                                |
| [disperse.app](https://disperse.app)                               | Batch-send ETH/ERC-20 to many addresses.                                                                              | A single primitive; Paiflow offers persistent, condition-governed contracts with live event feeds.                                                                          |

### Off-Chain

| Solution                                          | What it is                                                                        | Paiflow's edge                                                                                                                                                               |
| ------------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Stripe Connect](https://stripe.com/connect)      | Marketplace/creator payout orchestration on fiat rails.                           | Stripe is custodial, fee-stacked, geographically restricted, and not Stellar-native. Paiflow is non-custodial, cheaper, and programmable on-chain.                           |
| [Dots](https://usedots.com)                       | Unified payouts API with 300+ rails incl. stablecoins.                            | Dots is an API for platforms; Paiflow is a no-code canvas where operators own the contract logic and keys.                                                                   |
| [Routable](https://www.routable.com)              | B2B/mass payout orchestration across fiat rails.                                  | Routable is fiat API-first, not blockchain-native. Paiflow offers transparent, auditable smart-contract logic.                                                               |
| [Tipalti](https://tipalti.com)                    | Enterprise AP automation and global payables.                                     | Tipalti is ERP/workflow-first for finance teams. Paiflow is real-time, programmable, and non-custodial.                                                                      |
| [Modern Treasury](https://www.moderntreasury.com) | API-first treasury and money movement across fiat + stablecoins; $600B processed. | Modern Treasury is the strongest "programmable money movement" off-chain player, but it is API/SaaS, not a consumer/operator visual builder, and requires bank partnerships. |
| [Zapier](https://zapier.com)                      | No-code workflow automation across 6,000+ apps.                                   | Zapier cannot natively settle money atomically; it moves data, not value. Paiflow moves value directly on-chain.                                                             |
| [Make / n8n / Activepieces](https://n8n.io)       | Open-source workflow automation.                                                  | Same as Zapier: no native money settlement. They can trigger Stripe/QuickBooks, but the actual money layer is custodial and off-chain.                                       |
| [Gusto / Deel / Remote](https://gusto.com)        | Payroll SaaS for employees/contractors.                                           | Custodial, jurisdiction-bound, no smart-contract transparency or composability.                                                                                              |
| [Brex / Ramp / Mercury](https://brex.com)         | Treasury/spend management.                                                        | Corporate cards and bill pay, not programmable payout flows.                                                                                                                 |
