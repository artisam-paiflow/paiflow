# Alpha round 2 — survey (Google Form spec)

Source of truth for the one Google Form testers submit at the end of the
[round 2 guide](guide.md). [`create-survey-form.gs`](create-survey-form.gs) builds the form from
this page in one run (Google Apps Script; instructions at the top of the file); keep the two in
sync. Then put the form's link in the guide (Markdown and HTML) in place of `[SURVEY LINK]` and
re-render the PDF.

Keep it short (about five minutes): the recording carries most of what we learn, so the form only
collects what the recording can't — links, ratings, and the tester's own thoughts on Paiflow and on
what they just did. English only. Mark required questions with **(required)**.

Form settings: **don't** collect email addresses automatically (question 2 asks for the one that
matters), **don't** require sign-in, one response per person is enough. The script also adds a
progress bar, a thank-you message that mentions the ₱200 and the ₱100 referral, a responses
spreadsheet, and answer checks on question 2 (an email), question 3 (C and two digits) and question
7 (a link).

## Section 1 — You and your card

**Privacy** **(required)** — one checkbox, the first item in the form. It has no number, so the question
numbers below stay the same. The sign-up form has a shorter one that covers only what
that form asks for.

- Help text:

  > This form asks for your name, Google email, feedback and a link to the test recording you made. We
  > use what you share to improve Paiflow, find your test account and send your reward.
  >
  > It's kept in Google Forms, Google Drive and Loom. Only the Paiflow team and the people who review or
  > fund this test can see it. If you ask us, we'll delete our copies of the data you've given us.
  >
  > How the app itself handles your data: https://beta.paiflow.xyz/privacy.html

- Checkbox: "I've read this and agree to Paiflow using what I share this way."

1. **Your name** **(required)** — short answer.
2. **The Google email you signed in to Paiflow with** **(required)** — short answer. Help text:
   "So we can find your account."
3. **Your card number**, for example C08 **(required)** — short answer.
4. **What best describes you?** — multiple choice: student · software developer · business owner or
   freelancer · works in finance · crypto user · other.
5. **Do you have a tech background?** **(required)** — multiple choice: yes, I work or have worked in
   tech · yes, I'm studying or studied a tech course · a little, I've taught myself some coding · no.
   Help text: "For example, you studied or are studying Computer Science, IT or Engineering, or you've
   worked as a software developer. Being good with apps and gadgets doesn't count."
6. **Before today, had you used a crypto wallet?** — multiple choice: never · once or twice ·
   regularly.

## Section 2 — Links

7. **Link to your recording** **(required)** — short answer. Help text: "Anyone with the link must
   be able to view it."
8. **Address of your deployment page**, or "none" if you didn't get that far **(required)** — short
   answer.
9. **How far did you get?** **(required)** — multiple choice: signed in · built the flow (DEPLOY no
   longer grey) · deployed it · paid it and saw the money arrive.
10. **Did you watch the tutorial video?** — multiple choice: yes, all of it · part of it · no.

## Section 3 — Ratings (1 = very hard, 5 = very easy)

11. Understanding what Paiflow does from the first page.
12. Turning your card's situation into a flow.
13. Understanding what Freighter asked you to approve.
14. Checking that the money went to the right people.

## Section 4 — What happened

15. **Where did you get stuck or slow down the most?** **(required)** — paragraph.
16. **Was there a moment you weren't sure whether money had moved?** What would have made it
    clear? — paragraph.
17. **How did you feel when your payment went through, or when it didn't?** — paragraph.

## Section 5 — Your thoughts on Paiflow

18. **In one sentence, what does Paiflow do?** **(required)** — paragraph. Help text: "In your own
    words. There's no wrong answer."
19. **The flow you built today: when would you, or someone you know, actually use something like
    it?** — paragraph.
20. **What was the most useful or interesting part?** — paragraph.
21. **Would you trust a tool like this with real money?** Why or why not? — paragraph.
22. **How likely are you to recommend Paiflow to a friend or colleague?** **(required)** — linear
    scale 0–10, labels "0 = not at all likely", "10 = extremely likely".
23. **What would make you use Paiflow again?** — paragraph.
24. **Is there anything you wanted Paiflow to do that it didn't, or anything else to tell us?** —
    paragraph.

Question 22 is the standard Net Promoter Score question. Score it as the percentage of 9–10
answers minus the percentage of 0–6 answers (7–8 count toward the total only), so rounds can be
compared on one number.

## Matching and the reward

- Match each response to its tester by **Google email + card number**, and check the card number
  against the card that tester was sent. The email finds their Paiflow account.
- The reward (₱200) is released for a submitted form with a recording link that opens and shows
  the screen with the tester's voice. How far the tester got does not matter.
- The same check releases ₱100 to the person who referred them, named in the sign-up form. A sign-up
  without a finished test earns no referral.
- Recording-link problems: reply to the tester once asking for a viewable link before deciding.
