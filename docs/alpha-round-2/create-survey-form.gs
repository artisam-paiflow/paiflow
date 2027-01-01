/**
 * Alpha round 2 — builds the tester survey as a Google Form.
 *
 * Mirrors docs/alpha-round-2/survey.md (the source of truth). If you change one, change the other.
 *
 * How to run:
 *   1. Go to https://script.google.com and click "New project" (signed in as the Google account that
 *      should own the form).
 *   2. Replace the contents of Code.gs with this whole file and click Save.
 *   3. Choose createAlphaSurvey in the function menu and click Run. Approve the permissions
 *      Google asks for (create forms, and create a spreadsheet for the responses).
 *   4. Open View → Logs (or the Execution log). It prints the link to send testers, the edit
 *      link and the responses spreadsheet.
 *   5. Put the tester link in the guide in place of [SURVEY LINK] and re-render the PDF.
 *
 * Running it again makes a second, separate form; it never changes an existing one.
 */

const SURVEY = {
  title: "Paiflow alpha test — survey",
  description:
    "Thanks for testing Paiflow! This takes about five minutes. " +
    "Your recording shows us what happened; this form collects your links and your own thoughts. " +
    "There are no wrong answers.",
  confirmation:
    "Thank you! We've got your answers. We'll check that your recording link opens, then be in " +
    "touch about your ₱200.\n\n" +
    "Know someone who'd like to test too? You get ₱100 for each friend you refer who finishes the " +
    "test, once they've submitted this survey with a working recording link. Ask them to put your " +
    "full name under \"Who referred you?\" on the sign-up form.",
  // Set to false to skip creating a responses spreadsheet.
  responsesSpreadsheet: true,
};

function createAlphaSurvey() {
  const form = FormApp.create(SURVEY.title);
  form
    .setDescription(SURVEY.description)
    .setConfirmationMessage(SURVEY.confirmation)
    // survey.md: don't collect emails automatically, don't require sign-in.
    .setCollectEmail(false)
    .setLimitOneResponsePerUser(false)
    .setAllowResponseEdits(false)
    .setShowLinkToRespondAgain(false)
    .setProgressBar(true)
    .setAcceptingResponses(true);
  // Newer Google accounts create forms unpublished; publish it when that's supported.
  if (typeof form.setPublished === "function") form.setPublished(true);

  // ---- Section 1 — You and your card ----
  // The privacy checkbox comes first and has no number in survey.md.
  const privacy = form.addCheckboxItem();
  privacy
    .setTitle("Privacy")
    .setHelpText(
      "This form asks for your name, Google email, feedback and a link to the test recording you " +
        "made. We use what you share to improve Paiflow, find your test account and send your " +
        "reward.\n\n" +
        "It's kept in Google Forms, Google Drive and Loom. Only the Paiflow team and the people who " +
        "review or fund this test can see it. If you ask us, we'll delete our copies of the data " +
        "you've given us.\n\n" +
        "How the app itself handles your data: https://beta.paiflow.xyz/privacy.html",
    )
    .setChoices([
      privacy.createChoice("I've read this and agree to Paiflow using what I share this way."),
    ])
    .setRequired(true);
  form
    .addTextItem()
    .setTitle("Your name")
    .setRequired(true);
  form
    .addTextItem()
    .setTitle("The Google email you signed in to Paiflow with")
    .setHelpText("So we can find your account.")
    .setRequired(true)
    .setValidation(
      FormApp.createTextValidation()
        .requireTextIsEmail()
        .setHelpText("Enter the email address of the Google account you used.")
        .build(),
    );
  form
    .addTextItem()
    .setTitle("Your card number")
    .setHelpText("For example C08. It's printed on the card we sent you.")
    .setRequired(true)
    .setValidation(
      FormApp.createTextValidation()
        .requireTextMatchesPattern("^\\s*[Cc]\\d{2}\\s*$")
        .setHelpText("Use the letter C and two digits, for example C08.")
        .build(),
    );
  multipleChoice(form, "What best describes you?", [
    "Student",
    "Software developer",
    "Business owner or freelancer",
    "Works in finance",
    "Crypto user",
  ], { other: true });
  multipleChoice(
    form,
    "Do you have a tech background?",
    [
      "Yes, I work or have worked in tech",
      "Yes, I'm studying or studied a tech course",
      "A little, I've taught myself some coding",
      "No",
    ],
    {
      required: true,
      help:
        "For example, you studied or are studying Computer Science, IT or Engineering, or you've " +
        "worked as a software developer. Being good with apps and gadgets doesn't count.",
    },
  );
  multipleChoice(form, "Before today, had you used a crypto wallet?", [
    "Never",
    "Once or twice",
    "Regularly",
  ]);

  // ---- Section 2 — Links ----
  form.addPageBreakItem().setTitle("Links");
  form
    .addTextItem()
    .setTitle("Link to your recording")
    .setHelpText("Anyone with the link must be able to view it.")
    .setRequired(true)
    .setValidation(
      FormApp.createTextValidation()
        .requireTextIsUrl()
        .setHelpText("Paste the full link, starting with https://")
        .build(),
    );
  form
    .addTextItem()
    .setTitle("Address of your deployment page")
    .setHelpText('Copy it from your browser\'s address bar, or write "none" if you didn\'t get that far.')
    .setRequired(true);
  multipleChoice(
    form,
    "How far did you get?",
    [
      "Signed in",
      "Built the flow (DEPLOY no longer grey)",
      "Deployed it",
      "Paid it and saw the money arrive",
    ],
    { required: true },
  );
  multipleChoice(form, "Did you watch the tutorial video?", [
    "Yes, all of it",
    "Part of it",
    "No",
  ]);

  // ---- Section 3 — Ratings (1 = very hard, 5 = very easy) ----
  form
    .addPageBreakItem()
    .setTitle("Ratings")
    .setHelpText("How easy was each of these? 1 = very hard, 5 = very easy.");
  [
    "Understanding what Paiflow does from the first page",
    "Turning your card's situation into a flow",
    "Understanding what Freighter asked you to approve",
    "Checking that the money went to the right people",
  ].forEach((title) => {
    form.addScaleItem().setTitle(title).setBounds(1, 5).setLabels("Very hard", "Very easy");
  });

  // ---- Section 4 — What happened ----
  form.addPageBreakItem().setTitle("What happened");
  paragraph(form, "Where did you get stuck or slow down the most?", { required: true });
  paragraph(form, "Was there a moment you weren't sure whether money had moved?", {
    help: "What would have made it clear?",
  });
  paragraph(form, "How did you feel when your payment went through, or when it didn't?");

  // ---- Section 5 — Your thoughts on Paiflow ----
  form.addPageBreakItem().setTitle("Your thoughts on Paiflow");
  paragraph(form, "In one sentence, what does Paiflow do?", {
    required: true,
    help: "In your own words. There's no wrong answer.",
  });
  paragraph(
    form,
    "The flow you built today: when would you, or someone you know, actually use something like it?",
  );
  paragraph(form, "What was the most useful or interesting part?");
  paragraph(form, "Would you trust a tool like this with real money?", { help: "Why or why not?" });
  form
    .addScaleItem()
    .setTitle("How likely are you to recommend Paiflow to a friend or colleague?")
    .setBounds(0, 10)
    .setLabels("Not at all likely", "Extremely likely")
    .setRequired(true);
  paragraph(form, "What would make you use Paiflow again?");
  paragraph(
    form,
    "Is there anything you wanted Paiflow to do that it didn't, or anything else to tell us?",
  );

  let sheetUrl = "(none)";
  if (SURVEY.responsesSpreadsheet) {
    const sheet = SpreadsheetApp.create(SURVEY.title + " (responses)");
    form.setDestination(FormApp.DestinationType.SPREADSHEET, sheet.getId());
    sheetUrl = sheet.getUrl();
  }

  Logger.log("Send testers this link:  " + form.getPublishedUrl());
  Logger.log("Edit the form here:      " + form.getEditUrl());
  Logger.log("Responses spreadsheet:   " + sheetUrl);
}

function multipleChoice(form, title, choices, options) {
  const opts = options || {};
  const item = form.addMultipleChoiceItem().setTitle(title).setChoiceValues(choices);
  if (opts.help) item.setHelpText(opts.help);
  if (opts.other) item.showOtherOption(true);
  if (opts.required) item.setRequired(true);
  return item;
}

function paragraph(form, title, options) {
  const opts = options || {};
  const item = form.addParagraphTextItem().setTitle(title);
  if (opts.help) item.setHelpText(opts.help);
  if (opts.required) item.setRequired(true);
  return item;
}
