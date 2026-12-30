# Paiflow alpha test — round 2

> The designed PDF handed to testers is rendered from
> [`docs/pdf/alpha-round-2-guide.html`](../pdf/alpha-round-2-guide.html) with
> `pnpm docs:pdf docs/pdf/alpha-round-2-guide.html`. This Markdown carries the same content for
> reading in the repo; the two are kept in sync by hand.

Thanks for helping test Paiflow. This takes **about 35 minutes**: 12 minutes of setup, a
**19-minute recording** of you using the app, and a short survey. You don't need to know how to
code. The reward is **₱200**, plus **₱100** for each friend you refer who finishes the test
([how it works](#your-reward-and-referrals)).

**What Paiflow is.** A way to build payment flows without code. You connect blocks — "when money
arrives", "pay someone", "split it", "convert it" — and Paiflow turns them into contracts on the
Stellar network. Your own wallet approves everything.

**What we want to learn.** Where you get stuck. **We are testing Paiflow, not you.** Mistakes,
wrong turns and "I don't get this" are exactly what we need, so there is nothing to get right.

**Your scenario card.** We send you a **scenario card** in a private message: a short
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
> - **Your survey answers**, stored in Google Forms and seen only by our team and the people who
>   review or fund this test.

---

## What you need

- A **laptop or desktop** with a browser that supports the Freighter wallet extension: **Chrome**,
  **Brave**, **Edge**, etc. (This extension doesn't work in Safari or on phones. Only have an Android
  phone? Use the Android phone guide in the WhatsApp group instead.)
- A **Google account** to sign in with.
- Your **scenario card** (sent to you privately).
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

> **Freighter is now called Varial.** Its website, the extension store and the wallet itself may
> say Varial, while Paiflow's wallet picker and the video still say Freighter. They're the same
> wallet; this guide calls it Freighter.

**Video walkthrough:** [Wallet setup](https://youtu.be/OBFtQsRe4b0) shows every step below. It names
its wallets Payer, Shop and Community fund; here they're **Main**, **Recipient A** and
**Recipient B**. You can skip its swap step: Main doesn't need USDC.

### 1.1 Install Freighter

1. Go to [varialwallet.com](https://varialwallet.com/) (freighter.app now leads there), click
   **Download**, then **Get extension**.
2. Add it to your browser and pin it to the toolbar.

### 1.2 Create your wallet

1. Open Freighter and click **Create new wallet**.
2. Choose a password (it unlocks Freighter on this computer only), tick **I have read and agree to
   Terms of Use**, and click **Confirm**.
3. Click **Show recovery phrase** and write every word down, in order, on paper. Don't screenshot
   it or paste it anywhere. Then tap the words in order when Freighter asks.
   **Optional:** you can skip writing it down if you'd like. This wallet only holds free testnet
   money, so losing access to it costs nothing.

- [ ] Freighter shows **You're all set!**

### 1.3 Switch to testnet and fund it

1. Click the account name at the top (**Account 1**), then the **gear icon** (Settings) →
   **Network**. Open the **Current Network** drop-down and choose **Test Net**. (Freighter starts
   on Main Net, the real network.) Then click **←** to go back.

   ![Freighter's Network screen, with Test Net chosen in the Current Network drop-down](freighter-network-testnet.png)

2. Click **Fund with Friendbot**. Friendbot is a free testnet faucet.
3. Click the account name at the top (**Account 1**) → **Rename wallet**, type `Main`, and click
   **Set name**.

- [ ] Freighter shows **Testnet** and **Stellar Lumens 10,000**. **Main** deploys and pays your
      flow.

### 1.4 Add Recipient A and Recipient B

The people on your card — a partner, a supplier, a driver — are played by wallets you own.

1. Click the account name → **Add wallet** → **Create a new wallet**, enter your password, and click
   **Create New Address**.
2. Click **Fund with Friendbot**, then rename the wallet **Recipient A**.
3. Do the same again for **Recipient B**.

To switch wallets, click the account name and tap a wallet in the list. The name at the top is the
active wallet, and it's the one that signs.

- [ ] The wallet list shows **Main**, **Recipient A** and **Recipient B**, each with 10,000 XLM.

### 1.5 Let Recipient A and Recipient B hold USDC

Some cards convert XLM into **USDC** (a testnet dollar token). A wallet has to add a token — a
**trustline** — before it can receive it.

1. Switch to **Recipient A** and click **Add token**.
2. Type `USDC` in the search and pick the **top result**.
3. Click **Add**. Many tokens are called USDC, so check you have the right one: open **Transaction details** and
   make sure **Token Issuer** starts `GBBD` and ends `FLA5`. Then click **Confirm**.

   If it's a different issuer, go back and search for this address instead:
   `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`

4. Repeat for **Recipient B**, then switch back to **Main**.

- [ ] Recipient A and Recipient B both show **USDC 0**.

### 1.6 Ready to record

- [ ] Copy each wallet's `G…` address into a note (account menu **⋯** → **Account details** →
      **Copy wallet address**); you'll paste them into Paiflow.
- [ ] Close private tabs, email and chat windows.
- [ ] Your Google email will show in the recording: Google shows it at sign-in, and the builder's
      **English Preview** ends with "emails you at …". To keep it out of the preview, click the
      **envelope** button under **DEPLOY** and set **Notify me** to **Off**.
- [ ] Your recorder is set to the **whole screen** with the **microphone on**.

---

## Part 2 — Record (about 19 minutes)

**Start recording now**, and keep it running until the end of step 4.

**Think out loud the whole time**: what you're looking for, what you expect to happen, what
surprised you. Silence is the one thing we can't learn from. **If you're stuck for about three
minutes, say what you're stuck on and move on to the next step.** That is a useful result, and it
doesn't affect your reward.

**Answer the questions, don't just read them.** Where a step says **Answer out loud**, say what _you_ think, in
your own words: "I think … because …". A guess or "I don't know" is fine. There are no wrong answers.

### Step 1 — First look and sign in (3 minutes)

1. Open [beta.paiflow.xyz](https://beta.paiflow.xyz). Look at the page for **ten seconds** without
   scrolling or clicking.
2. **Answer out loud:** what do you think Paiflow does, and who is it for?
3. Click **Build a flow**, then **Create account** (below the sign-in box).
4. Click **Continue with Google** and pick the Google account you want to use. On **Complete your
   signup**, keep or change the **username**, tick the box to accept the **Terms of Service and
   Privacy Policy**, and click **Create account**. You land on your dashboard.

### Step 2 — Build the flow on your card (10 minutes)

**Watch this first:** [Build your first payment flow](https://youtu.be/RbLD_BHoq1A) (3 minutes). It builds, deploys
and pays a small example. **Keep recording while you watch**; you don't need to talk over it. Close the video
when it ends. The voice is AI-generated.

1. Read your scenario card **out loud**.
2. On your dashboard, click **NEW FLOW**, name the flow after your card number (for example
   `C08`), and click **CREATE FLOW**. The builder opens with an example flow on the canvas.
3. Change it so it does what your card says. The video shows an example, not your card, so
   there are no exact steps to copy: do it the way that makes sense to you, **by hand** (the **Ask AI** panel isn't part of this
   round). Use your Freighter accounts as the people on your card.

**You're done when** the sentence in the **English Preview** describes your card: who gets what, in
which asset. The example flow can already be deployed, so a pink **DEPLOY** button on its own doesn't
mean you're done.

**Hints, only if you're stuck:**

- Click a block to open its settings. Click a block in the **Blocks** panel on the left to add it,
  connect blocks by dragging from one block's edge to another, and remove one with **Delete**.
- Every block has its own **asset**, and changing one doesn't change the others. Check that each one
  matches your card.
- If DEPLOY stays grey, the red **Errors** button in the English Preview bar lists what's missing.

### Step 3 — Deploy it (3 minutes)

1. Click **DEPLOY**. A review page opens. Read it.
2. **Before you click DEPLOY TO TESTNET, answer out loud:** what do you think will happen when you
   click it? Will anyone receive money at this point?
3. Click **DEPLOY TO TESTNET** and choose **Freighter** in the wallet picker. When Freighter pops
   up, check it says **Testnet** and shows **Main**. **Answer out loud:** what do you
   think you're being asked to approve? Then approve it.

- [ ] A "Contract deployed" message appears and you're taken to your flow's deployment page.
      Within about a minute a QR code and an **OPEN TRIGGER PAGE** button appear.

### Step 4 — Pay it and check (3 minutes)

1. On the deployment page, click **OPEN TRIGGER PAGE**.
2. **Look at the button under the amount** and follow the steps for it:
   - **CONFIRM AMOUNT**: follow **A**. Most cards.
   - **GET QUOTE** or **CONNECT WALLET & GET QUOTE**: follow **B**. Cards **C29 to C34**.

#### A — Your button says CONFIRM AMOUNT

1. Enter the amount from your card, click **CONFIRM AMOUNT**, then the **CONNECT WALLET &** button,
   and approve with **Main** in Freighter.
2. **Pay only once.** The result message disappears after a few seconds and your amount stays filled
   in. That doesn't mean it failed. Check **Live events** on the deployment page before you try again.

#### B — Your button says GET QUOTE (cards C29 to C34)

Paiflow shows you a price first, called a **quote**. It lasts **50 seconds**. If it runs out, nothing
was paid and you can get another.

1. Enter the amount from your card and click the button. If it asks for a wallet, choose
   **Freighter** and use **Main**.
2. Read the quote: it shows what the recipient gets **at least**, and a countdown. The number can
   differ a little from your card.
3. Click **APPROVE AND SIGN** within about 45 seconds, then approve in Freighter before the countdown
   ends.
4. If you see **This quote expired**, nothing was paid. Click **GET A NEW QUOTE** and approve that one.
5. Wait for **Payment confirmed**. It stays on the page. **Pay only once**: don't click **Make another
   payment**.

#### Then, for every card

1. Go back to the deployment page and watch **Live events** (it can take up to a minute).
2. **Answer out loud:** did the money go where your card says? How can you tell? You can also switch
   Freighter between accounts to look at the balances.

**Stop recording.**

---

## Part 3 — Send it in (about 5 minutes)

1. Upload your recording to **Google Drive** (or anywhere that gives a link that opens without
   signing in) and set sharing to **Anyone with the link → Viewer**.
2. Open the survey: **[forms.gle/zAqqSSCfU8sggbo67](https://forms.gle/zAqqSSCfU8sggbo67)**. It asks for:
   - your **name**, your **card number**, and the **Google email you signed in with** (so we can
     find your account);
   - the **link to your recording**;
   - the **address of your deployment page** (copy it from your browser's address bar), or "none"
     if you didn't get that far;
   - a few ratings, short questions about how it went, and **your thoughts on Paiflow** and the
     flow you built. It takes about five minutes.
3. Press **Submit**.

### Your reward and referrals

- **₱200 for testing.** You get it when you submit the survey with a recording link that works.
  "I got stuck at step 2" counts exactly the same as a perfect run. We'll reply about it on the
  message this guide came in.
- **₱100 for each friend you refer who finishes the test.** You're paid only after **your friend** has
  submitted the survey with a recording link that works. Signing up or joining the group isn't
  enough on its own. You don't have to take the test yourself to refer someone.

To refer someone, send them the sign-up form you used (ask us if you need the link again) and tell
them to put **your full name** under **Who referred you?** That's how we know to pay you.

**Thank you.** Hearing you think out loud is the most useful thing we get.

---

## If something goes wrong

| What you see                                             | Try this                                                                                                                              |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| **Complete your signup** after Continue with Google      | Normal for a new account. Choose a username, tick the terms box and click **Create account**. You pick your Google account only once. |
| Google sign-in fails or brings you back to the start     | Try once more, making sure you pick the right Google account. If it keeps failing, say so on the recording and in the survey.         |
| **Fund with Friendbot** fails or the balance stays empty | Close and reopen Freighter. Click Friendbot again only if the balance is still empty after a minute.                                  |
| USDC isn't in the **Add token** results                  | Check Freighter is on **Testnet**, then search `USDC` again, or paste the issuer address in 1.5.                                      |
| The trigger page says the payment failed                 | Check **Live events** and Freighter first — the payment sometimes goes through anyway.                                                |
| **Checking this payment** or **Payment status unknown**  | Don't pay again yet. Wait, or click **CHECK STATUS**, until the page says what happened.                                              |
| Live events stay empty                                   | Wait a minute and reload; the feed can lag behind the network.                                                                        |
| The wallet picker offers other wallets                   | Use **Freighter** for this round.                                                                                                     |

Anything else: say it out loud on the recording, then tell us in the survey.

**Not part of this round:** Ask AI, iPhones, other blocks than the ones your card needs, and the
Profile page. You're welcome to look, but please do your card first.
