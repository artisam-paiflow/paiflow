# Paiflow alpha test — round 2

> The designed PDF handed to testers is rendered from
> [`docs/pdf/alpha-round-2-guide.html`](../pdf/alpha-round-2-guide.html) with
> `pnpm docs:pdf docs/pdf/alpha-round-2-guide.html`. This Markdown carries the same content for
> reading in the repo; the two are kept in sync by hand.

Thanks for helping test Paiflow. This takes **about 35 minutes**: 12 minutes of setup, a
**15-minute recording** of you using the app, and a short survey. You don't need to know how to
code. The incentive is **₱100**.

**What Paiflow is.** A way to build payment flows without code. You connect blocks — "when money
arrives", "pay someone", "split it", "convert it" — and Paiflow turns them into contracts on the
Stellar network. Your own wallet approves everything.

**What we want to learn.** Where you get stuck. **We are testing Paiflow, not you.** Mistakes,
wrong turns and "I don't get this" are exactly what we need, so there is nothing to get right.

**Your scenario card.** Together with this guide, we sent you a **scenario card**: a short
real-life situation, like "a customer pays your shop; 60% goes to you and 40% to your partner".
Every tester has a different one. You'll build a flow that does what your card says.

> **Everything here runs on Stellar testnet.** Testnet money is free and worthless. You will never
> be asked for real funds, a card number, or a recovery phrase. If anything asks you for one, stop
> and tell us.

> **What we collect.** If any of it concerns you, contact us before you start.
>
> - **Your recording**: your screen and your voice (your face only if you choose to show it). We
>   watch it to see where the app was unclear. Close anything private before you start recording.
> - **Your Google name and email**, from signing in with Google, and the username you choose.
> - **Usage analytics** (PostHog): which screens and buttons you reach, and where errors appear,
>   tied to your account's internal ID, not your name.
> - **Your wallet's public addresses and transactions**, which are public on testnet anyway, linked
>   to your account. We never see or store a secret key or recovery phrase.
> - **Your survey answers**, stored in Google Forms and read by the Paiflow team.

---

## What you need

- A **laptop or desktop** with a browser that supports the Freighter wallet extension: **Chrome**,
  **Brave**, **Edge**, etc. (Freighter doesn't work in Safari or on phones.)
- A **Google account** to sign in with.
- Your **scenario card** (sent to you).
- A **screen recorder that captures your whole screen and your microphone**. Any tool is fine, for
  example:
  - **Windows 11:** Snipping Tool → **Record** (or **Win + Shift + R**). Turn the microphone on.
  - **macOS:** **Cmd + Shift + 5** → **Record Entire Screen**, and pick your microphone under
    **Options**.
  - **Any system:** [OBS Studio](https://obsproject.com/) (free).

  Record the **whole screen**, not one window: Freighter's pop-ups open in their own small window
  and we need to see them.

---

## Part 1 — Set up your wallet (about 12 minutes, not recorded)

Do this **before** you start recording. Freighter shows your recovery phrase during setup, and it
must never appear in a video.

### 1.1 Install Freighter and switch it to testnet

1. Install the [Freighter wallet extension](https://www.freighter.app/) and pin it to your toolbar.
2. Open Freighter → **Create new wallet**. Write the recovery phrase down somewhere safe and
   private.
3. Open the network menu at the top of Freighter and choose **Testnet**.

- [ ] Freighter shows **Testnet** at the top.

### 1.2 Get free testnet XLM

1. In Freighter, copy your address (it starts with `G`).
2. Open `https://friendbot.stellar.org/?addr=YOUR_ADDRESS` in a new tab, replacing `YOUR_ADDRESS`.
   (Freighter may show a **Fund with Friendbot** button instead — it does the same thing.)

- [ ] Freighter shows **10,000 XLM**. This account is **Main**: it deploys and pays your flow.

### 1.3 Add two more accounts

Your card's people — a partner, a supplier, a driver — are played by accounts you own.

1. In Freighter, open the account menu → **Add a new wallet** (or **Create account**). Name it
   **Recipient A**, and fund it with Friendbot as in 1.2.
2. Do the same for **Recipient B**.

- [ ] Main, Recipient A and Recipient B each show 10,000 XLM.

### 1.4 Let Recipient A and Recipient B hold USDC

Some cards convert XLM into **USDC** (a testnet dollar token). An account has to opt in to a token
before it can hold it.

1. Switch Freighter to **Recipient A**. Open **Manage assets** → **Add an asset** (the wording
   varies a little between Freighter versions).
2. Search for **USDC** and pick the one whose issuer is
   `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`. Confirm.
3. Repeat for **Recipient B**, then switch Freighter back to **Main**.

- [ ] Recipient A and Recipient B both list **USDC** with a balance of 0.

### 1.5 Ready to record

- [ ] Copy the three `G…` addresses into a note; you'll paste them into Paiflow.
- [ ] Close private tabs, email and chat windows.
- [ ] Your recorder is set to the **whole screen** with the **microphone on**.

---

## Part 2 — Record (about 15 minutes)

**Start recording now**, and keep it running until the end of step 4.

**Think out loud the whole time**: what you're looking for, what you expect to happen, what
surprised you. Silence is the one thing we can't learn from. **If you're stuck for about three
minutes, say what you're stuck on and move on to the next step.** That is a useful result, and it
doesn't affect your incentive.

### Step 1 — First look and sign in (3 minutes)

1. Open [beta.paiflow.xyz](https://beta.paiflow.xyz). Look at the page for **ten seconds** without
   scrolling or clicking.
2. **Say out loud:** what do you think Paiflow does, and who is it for?
3. Click **Build a flow**, then **Continue with Google**, and pick the Google account you want to
   use.
4. Choose a **username** and accept the **terms**. You land on your dashboard.

### Step 2 — Build the flow on your card (7 minutes)

1. Read your scenario card **out loud**.
2. On your dashboard, click **NEW FLOW**, name the flow after your card number (for example
   `C08`), and click **CREATE FLOW**. The builder opens with an example flow on the canvas.
3. Change it so it does what your card says. There are no step-by-step instructions on purpose:
   do it the way that makes sense to you, **by hand** (the **Ask AI** panel isn't part of this
   round). Use your Freighter accounts as the people on your card.

**You're done when** the **DEPLOY** button at the top is no longer greyed out, and the sentence in
the **English Preview** describes your card.

**Hints, only if you're stuck:**

- Click a block to open its settings. Blocks can be dragged in from the left, connected by dragging
  from one block's edge to another, and removed with **Delete**.
- Every block has an **asset** — check that each one matches your card.
- If DEPLOY stays grey, the red **Errors** button in the English Preview bar lists what's missing.

### Step 3 — Deploy it (3 minutes)

1. Click **DEPLOY**. A review page opens. Read it.
2. **Before you click DEPLOY TO TESTNET, say out loud:** what do you think will happen when you
   click it? Will anyone receive money at this point?
3. Click **DEPLOY TO TESTNET** and choose **Freighter** in the wallet picker. When Freighter pops
   up, check it says **Testnet** and shows **Main**. **Say out loud what you think you're being
   asked to approve**, then approve it.

- [ ] A "Contract deployed" message appears and you're taken to your flow's deployment page.
      Within about a minute a QR code and an **OPEN TRIGGER PAGE** button appear.

### Step 4 — Pay it and check (3 minutes)

1. On the deployment page, click **OPEN TRIGGER PAGE**.
2. Enter the amount from your card, click **CONFIRM AMOUNT**, then the **CONNECT WALLET &** button,
   and approve with **Main** in Freighter.
3. Go back to the deployment page and watch **Live events** (it can take up to a minute).
4. **Say out loud:** did the money go where your card says? How can you tell? You can also switch
   Freighter between accounts to look at the balances.

**Stop recording.**

---

## Part 3 — Send it in (about 5 minutes)

1. Upload your recording to **Google Drive** (or anywhere that gives a link that opens without
   signing in) and set sharing to **Anyone with the link → Viewer**.
2. Open the survey: **[SURVEY LINK]**. It asks for:
   - your **name**, your **card number**, and the **Google email you signed in with** (so we can
     find your account);
   - the **link to your recording**;
   - the **address of your deployment page** (copy it from your browser's address bar), or "none"
     if you didn't get that far;
   - a few ratings and short questions about how it went.
3. Press **Submit**.

The submitted survey and a working recording link make you eligible for the **₱100** incentive.
"I got stuck at step 2" counts exactly the same as a perfect run. We'll reply about the incentive on
the message this guide came in.

**Thank you.** Fifteen minutes of somebody thinking out loud is the most useful thing we get.

---

## If something goes wrong

| What you see                                         | Try this                                                                                                                      |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Google sign-in fails or brings you back to the start | Try once more, making sure you pick the right Google account. If it keeps failing, say so on the recording and in the survey. |
| Friendbot shows an error                             | Wait a minute and try again; it's a shared free service.                                                                      |
| USDC doesn't appear when adding an asset             | Check Freighter is on **Testnet**, then search for the issuer address in 1.4.                                                 |
| The trigger page says the payment failed             | Check **Live events** and Freighter first — the payment sometimes goes through anyway.                                        |
| Live events stay empty                               | Wait a minute and reload; the feed can lag behind the network.                                                                |
| The wallet picker offers other wallets               | Use **Freighter** for this round.                                                                                             |

Anything else: say it out loud on the recording, then tell us in the survey.

**Not part of this round:** Ask AI, phones, other blocks than the ones your card needs, and the
Profile page. You're welcome to look, but please do your card first.
