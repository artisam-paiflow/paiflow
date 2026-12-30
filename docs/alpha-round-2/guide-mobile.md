# Paiflow alpha test on an Android phone — round 2

> For Android phones only; iPhones aren't part of this round. The designed PDF is rendered from
> [`docs/pdf/alpha-round-2-guide-mobile.html`](../pdf/alpha-round-2-guide-mobile.html) with
> `pnpm docs:pdf docs/pdf/alpha-round-2-guide-mobile.html`. The two are kept in sync by hand. On a
> laptop, use [`guide.md`](guide.md) instead.

Thanks for helping test Paiflow. This takes **about 35 minutes**: 10 minutes of setup, a **19-minute
recording** of you using the app, and a short survey. You don't need to know how to code. The reward
is **₱200**, plus **₱100** for each friend you refer who finishes the test
([how it works](#your-reward-and-referrals)).

**What Paiflow is.** A way to build payment flows without code. You connect blocks — "when money
arrives", "pay someone", "split it" — and Paiflow turns them into contracts on the Stellar network.
Your own wallet approves everything.

**What we want to learn.** Where you get stuck. **We are testing Paiflow, not you.** Mistakes, wrong
turns and "I don't get this" are exactly what we need, so there is nothing to get right.

**Your scenario card.** We send you a **scenario card** in a private message: a short real-life
situation, like "a customer pays your shop; 60% goes to you and 40% to your partner". You'll build a
flow that does what your card says.

> **Everything here runs on Stellar testnet.** Testnet money is free and worthless. You will never be
> asked for real funds, a card number, or a recovery phrase. If anything asks you for one, stop and
> tell us.

> **What we collect.** If any of it concerns you, contact us before you start.
>
> - **Your recording**, which you make and share with us. We watch it to see where the app was unclear.
> - **Your Google name and email**, from signing in with Google, and the username you choose.
> - **Usage analytics** (PostHog): which screens and buttons you reach, and where errors appear, tied
>   to your account's internal ID, not your name.
> - **Your wallet's public addresses and transactions**, which are public on testnet anyway, linked to
>   your account. We never see or store a secret key or recovery phrase.
> - **Your survey answers**, stored in Google Forms and seen only by our team and the people who
>   review or fund this test.

---

## What you need

- An **Android phone** with **Chrome**. iPhones aren't part of this round.
- A **Google account** to sign in with.
- Your **scenario card** (sent to you privately).
- Your phone's **screen recorder**, with the **microphone on**. Most Android phones have one: swipe down
  from the top and look for **Screen record** or **Screen recorder**.

---

## Part 1 — Set up your wallet (about 10 minutes, not recorded)

Do this **before** you start recording.

> **Freighter is now called Varial.** Google Play and the app say Varial, while Paiflow still says
> Freighter. They're the same wallet; this guide calls it Freighter.

> **Already have this wallet app?** Don't use your existing wallet for this test. Open the app, do steps 1 and 2 of
> 1.3 to switch to **Test Net**, then add a new wallet for **Main** the way 1.4 does.

### 1.1 Install Freighter

1. Install **[Varial Wallet](https://play.google.com/store/apps/details?id=org.stellar.freighterwallet)**
   from Google Play.

### 1.2 Create your wallet

1. Open it and tap **Create a new wallet**.
2. Choose a password (at least 8 characters), type it again and tap **Next**.
3. Tap **I understand. Reveal my phrase** and write the words down on paper. Don't screenshot them or paste
   them anywhere. **Optional:** you can skip writing them down. This wallet only holds free testnet money,
   so losing it costs nothing. Tap **Next**.
4. If it offers fingerprint or face unlock, turn it on: approving is faster. Or tap **Skip for now**.

### 1.3 Switch to testnet and fund it

1. Tap your account at the top, then the **gear icon** (Settings) → **Network**.
2. Open **Current network** and choose **Test Net**. (It starts on Main Net, the real network.) Go back to the
   home screen.
3. Tap **Fund with Friendbot**. Friendbot is a free testnet faucet. It can take several seconds to show, so tap
   it only once.
4. Tap your account at the top, then the **pencil** icon (the last of the four round buttons). Type `Main` and tap
   **Save name**.

- [ ] Your wallet is on **Test Net** and shows **10,000 XLM**. **Main** deploys and pays your flow.

### 1.4 Add Recipient A and Recipient B

The people on your card — a partner, a supplier, a driver — are played by wallets you own.

1. Tap your account at the top → **Add wallet** → **Create a new wallet**, enter your password, and tap
   **Create New Wallet**.
2. Tap **Fund with Friendbot** and wait for the 10,000 XLM, then rename it **Recipient A** with the pencil icon.
3. Do the same again for **Recipient B**.

### 1.5 Save the addresses

1. Tap your account at the top and choose **Recipient A**. Then tap the **copy** icon (the second round button)
   and paste the address into your notes app. It starts with `G`.
2. Do the same for **Recipient B**, and for **Main** if your card pays it.
3. **Switch back to Main.** The active wallet is the one that signs.

- [ ] Your notes have an address for everyone on your card, and **Main** is the active wallet.

### 1.6 Ready to record

- [ ] **Do Not Disturb** is on, so messages don't pop up in the recording.
- [ ] Private Chrome tabs are closed.
- [ ] **Freighter is open and unlocked** in the background. If it's fully closed, the first connection can
      fail.
- [ ] The screen recorder's **microphone is on**.

---

## Part 2 — Record (about 19 minutes)

**Start recording now**, and keep it running until the end of step 4.

**Think out loud the whole time**: what you're looking for, what you expect to happen, what surprised
you. **If you're stuck for about three minutes, say what you're stuck on and move on.** That is a useful
result, and it doesn't affect your reward.

**Answer the questions, don't just read them.** Where a step says **Answer out loud**, say what _you_ think, in
your own words: "I think … because …". A guess or "I don't know" is fine. There are no wrong answers.

> **Freighter's screens record as black.** The app blocks screen recording to protect your wallet. That's
> fine and doesn't affect your reward. **Say out loud** what Freighter shows and what you tap.

### Step 1 — First look and sign in (3 minutes)

1. In Chrome, open [beta.paiflow.xyz](https://beta.paiflow.xyz). Look at the page for **ten seconds** without
   scrolling or tapping.
2. **Answer out loud:** what do you think Paiflow does, and who is it for?
3. Tap **Build a flow**, then **Create account** (below the sign-in box).
4. Tap **Continue with Google** and pick your Google account. On **Complete your signup**, keep or change the
   **username**, tick the box to accept the **Terms of Service and Privacy Policy**, and tap **Create
   account**. You land on your dashboard.

### Step 2 — Build the flow on your card (10 minutes)

**Watch this first:** [Build your first payment flow](https://youtu.be/RbLD_BHoq1A) (3 minutes). It builds, deploys and pays
a small example. It was recorded on a laptop. The order is the same on a phone, but the taps and the wallet approvals
are different, so **follow this guide for those**. **Keep recording while you watch**; you don't need to talk over it.
Close the video when it ends. The voice is AI-generated.

1. Read your scenario card **out loud**.
2. Tap **NEW FLOW**, name it after your card number (for example `C08`), and tap **CREATE FLOW**. The builder
   opens with an example flow.

   ![The builder on a phone: an On Receive block connected to a Split block](mobile-builder.png)

3. **To keep your email out of the English Preview**, tap the **envelope** button under **DEPLOY**, set **Notify me** to
   **Off**, and tap **Done**. Your email still shows briefly in that window and when you sign in with Google.
4. Change the flow so it does what your card says. The video shows an example, not your card, so there
   are no exact steps to copy: do it the way that makes sense to you, **by hand** (**Ask AI** isn't part of this round).

**You're done when** the sentence in the **English Preview** describes your card: who gets what, in which
asset. Tap the small arrow in its bar to open it. The example flow can already be deployed, so a pink
**DEPLOY** button on its own doesn't mean you're done.

**Hints, only if you're stuck:**

- Tap a block to open its settings. They open at the bottom of the screen and scroll.
- **Every block has its own asset.** Changing one doesn't change the others, so set each one to match your
  card.
- To add a block, tap **BLOCKS** on the left edge, then tap the block. Tap the canvas to close the list.
- To connect two blocks, drag from the circle at the bottom of one to the circle at the top of the next.
- To remove a block, open its settings and tap **Delete**.
- If DEPLOY stays grey, the red **Error** button in the English Preview bar says what's missing.

### Step 3 — Deploy it (3 minutes)

1. Tap **DEPLOY**. A review page opens. Read it.
2. **Before you tap DEPLOY TO TESTNET, answer out loud:** what do you think will happen? Will anyone receive money
   at this point?
3. Tap **DEPLOY TO TESTNET** and choose **Freighter**.

   ![The Select Wallet window, with Freighter first in the list](mobile-select-wallet.png)

4. **First approval: connect.** Freighter first warns **Proceed with caution**, because it can't check sites on
   testnet. Check that the site is `beta.app.paiflow.xyz` and tap **Continue**. **Answer out loud:** what is it
   asking you? Then tap **Continue** (or **Connect**). **Switch back to Chrome.**
5. **Second approval: sign.** In Chrome, tap **OPEN FREIGHTER TO SIGN**. The same warning
   comes first: tap **Continue**. Check it says **Test Net**. **Answer out loud:** what do you think you're
   being asked to approve? Then tap **Continue** (or **Confirm**).

   ![The Approve in Freighter window, with the Open Freighter to sign button](mobile-open-to-sign.png)

6. **Switch straight back to Chrome and stay there.** Paiflow can only finish while it's on your screen, and
   each request expires after about 3 minutes.

- [ ] Within about half a minute, your flow's deployment page opens.

### Step 4 — Pay it and check (3 minutes)

1. On the deployment page, scroll down and tap **OPEN TRIGGER PAGE**.
2. **Look at the button under the amount** and follow the steps for it:
   - **CONFIRM AMOUNT**: follow **A**. Most cards.
   - **GET QUOTE** or **CONNECT WALLET & GET QUOTE**: follow **B**. Cards **C29 to C34**.

#### A — Your button says CONFIRM AMOUNT

1. Enter the amount from your card and tap **CONFIRM AMOUNT**. If you skip this, the page says "Enter a valid
   amount".

   ![The payment page, with the amount filled in and the Confirm amount button below it](mobile-pay.png)

2. Tap the **CONNECT WALLET &** button, then **Send with** your Main wallet. You don't need to connect again.
3. Tap **OPEN FREIGHTER TO SIGN** and approve it as before. Freighter can't show the amount clearly on testnet, so
   check it on the Paiflow page first. Then **switch straight back to Chrome**. A "Distribution triggered!" message appears.

   ![The payment page after paying: a Distribution triggered message, with the amount still filled in](mobile-paid.png)

4. **Pay only once.** That message disappears after a few seconds and your amount stays filled in. That doesn't
   mean it failed.

#### B — Your button says GET QUOTE (cards C29 to C34)

Paiflow shows you a price first, called a **quote**. It lasts **50 seconds**. If it runs out, nothing was paid and you
can get another.

1. Enter the amount from your card and tap the button. If it asks for a wallet, connect **Main** the way you did in
   step 3. If a yellow warning says the recipient can't receive this payout yet, stop and message us.
2. Read the quote: it shows what the recipient gets **at least**, and a countdown. The number can differ a little from
   your card.

   ![An example quote on a phone: what the recipient gets at least, the countdown and the Approve and sign button](mobile-quote.png)

   This is an example. Your addresses and numbers will be different.

3. Tap **APPROVE AND SIGN** within about 45 seconds, then **OPEN FREIGHTER TO SIGN**. Approve as before, before the 50
   seconds are over, and **switch straight back to Chrome**.
4. **Nothing to approve in Freighter?** Close it completely, open it again, then get a new quote in Chrome.
5. If you see **This quote expired**, nothing was paid. Tap **GET A NEW QUOTE** and approve that one.
6. Wait for **Payment confirmed**. It stays on the page. **Pay only once**: don't tap **Make another payment**.

#### Then, for every card

1. Tap Chrome's **Back** to return to the deployment page and look at **Live events** (it can take up to a minute).
2. **Answer out loud:** did the money go where your card says? How can you tell?

**Stop recording.**

---

## Part 3 — Send it in (about 5 minutes)

1. Upload your recording to **Google Drive** and set sharing to **Anyone with the link → Viewer**.
2. Open the survey: **[forms.gle/zAqqSSCfU8sggbo67](https://forms.gle/zAqqSSCfU8sggbo67)**. It asks for:
   - your **name**, your **card number**, and the **Google email you signed in with** (so we can find your
     account);
   - the **link to your recording**;
   - the **address of your deployment page** (copy it from Chrome's address bar), or "none" if you didn't
     get that far;
   - a few ratings, short questions about how it went, and **your thoughts on Paiflow**. Please mention that
     you used a phone, and which one.
3. Press **Submit**.

### Your reward and referrals

- **₱200 for testing.** You get it when you submit the survey with a recording link that works. "I got stuck at
  step 2" counts exactly the same as a perfect run. We'll reply about it on the message this guide came in.
- **₱100 for each friend you refer who finishes the test.** You're paid only after **your friend** has submitted
  the survey with a recording link that works. You don't have to take the test yourself to refer someone.

To refer someone, send them the sign-up form you used and tell them to put **your full name** under **Who
referred you?** That's how we know to pay you.

**Thank you.** Hearing you think out loud is the most useful thing we get.

---

## If something goes wrong

| What you see                                                                         | Try this                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Freighter says you're logged out or locked, or shows no request                      | Unlock it and leave it open. Go back to Chrome and tap **Try again**, or start that step again.                                                                                                                                  |
| Freighter says **Wrong Network**                                                     | Switch it to **Test Net** (1.3) and try again.                                                                                                                                                                                   |
| Freighter says **Proceed with caution**, or that the transaction doesn't appear safe | Expected in this test: it can't check anything on testnet. Continue only if it says **Test Net** and the site is `beta.app.paiflow.xyz`.                                                                                         |
| "Signing outcome is unknown"                                                         | Chrome reloaded the page, so that request can't finish. Don't approve it in Freighter. Wait about 3 minutes, tap **CHECK TRANSACTION STATUS** (or **CHECK DEPLOYMENT STATUS**), and start again only when the page says you can. |
| Nothing happens after you approve                                                    | Stay on the Chrome page for half a minute. A request that runs out of time clears by itself after about 3 minutes; then try again.                                                                                               |
| **Checking this payment** or **Payment status unknown**                              | Don't pay again yet. Stay on the page, or tap **CHECK STATUS**, until it says what happened.                                                                                                                                     |
| **Fund with Friendbot** fails                                                        | Close and reopen Freighter. Tap it again only if the balance is still empty after a minute.                                                                                                                                      |
| The payment page says the payment failed                                             | Check **Live events** first — the payment sometimes goes through anyway.                                                                                                                                                         |
| Google sign-in brings you back to the start                                          | Try once more with the right Google account. If it keeps failing, say so on the recording and in the survey.                                                                                                                     |

Anything else: say it out loud on the recording, then tell us in the survey.

**Not part of this round:** Ask AI, iPhones, USDC (unless your card converts to it), other blocks than the ones your card needs, and the
Profile page.
