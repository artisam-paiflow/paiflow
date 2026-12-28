# Alpha round 2 — scenario cards

Fifty cards. The same card can go to more than one tester. Send each tester **one** card together with the guide, by copying
the text between the rules. Cards never name blocks: working out the flow is part of the test.
Answer key (one valid way to build each, plus the expected results):
[`scenario-cards.json`](scenario-cards.json). Cards C29–C50 convert XLM to USDC; the USDC
amounts are estimates at the 18 December 2026 testnet rate (about 0.587 USDC per XLM) and
will move.

| Card | Title                          | Pay    | Converts | Accounts used                  |
| ---- | ------------------------------ | ------ | -------- | ------------------------------ |
| C01  | Online shop savings            | 10 XLM | no       | Recipient A                    |
| C02  | Money for Lola                 | 15 XLM | no       | Recipient B                    |
| C03  | Tutoring fees                  | 12 XLM | no       | Recipient A                    |
| C04  | Raffle for the barangay        | 20 XLM | no       | Recipient B                    |
| C05  | Delivery rider fee             | 8 XLM  | no       | Recipient A                    |
| C06  | Rent share                     | 25 XLM | no       | Recipient B                    |
| C07  | Club membership                | 6 XLM  | no       | Recipient A                    |
| C08  | Shop partners                  | 10 XLM | no       | Main, Recipient A              |
| C09  | Jeepney boundary               | 20 XLM | no       | Recipient A, Recipient B       |
| C10  | Carinderia co-owners           | 16 XLM | no       | Recipient A, Recipient B       |
| C11  | Designer and copywriter        | 12 XLM | no       | Recipient A, Recipient B       |
| C12  | Ukay-ukay stall                | 15 XLM | no       | Main, Recipient A              |
| C13  | Band gig                       | 10 XLM | no       | Recipient A, Recipient B, Main |
| C14  | Group project fund             | 25 XLM | no       | Recipient A, Recipient B, Main |
| C15  | Food stall                     | 20 XLM | no       | Recipient A, Main, Recipient B |
| C16  | Family remittance              | 40 XLM | no       | Recipient A, Recipient B, Main |
| C17  | Event tickets                  | 20 XLM | no       | Recipient A, Recipient B, Main |
| C18  | Two tutors                     | 10 XLM | no       | Recipient A, Recipient B       |
| C19  | Bayanihan contribution         | 20 XLM | no       | Recipient A, Recipient B       |
| C20  | Catering crew                  | 12 XLM | no       | Recipient A, Recipient B       |
| C21  | Carpool                        | 9 XLM  | no       | Recipient A, Recipient B       |
| C22  | Marketplace fee                | 20 XLM | no       | Recipient A, Recipient B       |
| C23  | Rental agent                   | 30 XLM | no       | Recipient A, Recipient B       |
| C24  | Venue booking                  | 18 XLM | no       | Recipient B, Recipient A       |
| C25  | Repair shop                    | 14 XLM | no       | Recipient A, Main              |
| C26  | Coffee cart                    | 20 XLM | no       | Recipient A, Recipient B, Main |
| C27  | Jeepney fuel fund              | 25 XLM | no       | Recipient A, Recipient B, Main |
| C28  | Tiangge stall                  | 40 XLM | no       | Recipient A, Main, Recipient B |
| C29  | Freelancer in dollars          | 10 XLM | yes      | Recipient A                    |
| C30  | Paying a supplier in dollars   | 20 XLM | yes      | Recipient B                    |
| C31  | Scholarship gift               | 15 XLM | yes      | Recipient A                    |
| C32  | Tip jar in dollars             | 12 XLM | yes      | Recipient B                    |
| C33  | Event sponsor                  | 30 XLM | yes      | Recipient A                    |
| C34  | Rent in dollars                | 25 XLM | yes      | Recipient B                    |
| C35  | Supplier and savings           | 20 XLM | yes      | Recipient A, Recipient B       |
| C36  | Co-founders                    | 10 XLM | yes      | Recipient A, Recipient B       |
| C37  | Remote team                    | 30 XLM | yes      | Recipient A, Recipient B       |
| C38  | Family in dollars              | 15 XLM | yes      | Recipient A, Recipient B       |
| C39  | Charity drive                  | 25 XLM | yes      | Recipient A, Recipient B       |
| C40  | Podcast sponsor                | 18 XLM | yes      | Recipient A, Recipient B       |
| C41  | Remittance with a handling fee | 15 XLM | yes      | Main, Recipient B              |
| C42  | Food delivery                  | 20 XLM | yes      | Recipient A, Recipient B       |
| C43  | Marketplace in dollars         | 12 XLM | yes      | Main, Recipient A              |
| C44  | Gig tickets                    | 24 XLM | yes      | Recipient B, Recipient A       |
| C45  | Tutoring with a school fee     | 10 XLM | yes      | Main, Recipient B              |
| C46  | Booking agent                  | 20 XLM | yes      | Recipient A, Recipient B       |
| C47  | Sales commission               | 30 XLM | yes      | Recipient B, Recipient A       |
| C48  | Crowdfunding                   | 40 XLM | yes      | Recipient A, Recipient B       |
| C49  | Artist manager                 | 25 XLM | yes      | Recipient B, Recipient A       |
| C50  | Farmers' cooperative           | 16 XLM | yes      | Recipient A, Recipient B       |

---

### C01 — Online shop savings

**The situation.** A customer pays your online shop. Send the whole payment straight to your savings account.

**Who's who.** Use these accounts from your Freighter wallet:

- Your savings account → **Recipient A**

**Test it** by paying **10 XLM** from **Main**.

**When it works:** Recipient A receives 10 XLM.

---

### C02 — Money for Lola

**The situation.** Your cousin abroad sends money for Lola. Forward all of it to Lola.

**Who's who.** Use these accounts from your Freighter wallet:

- Lola → **Recipient B**

**Test it** by paying **15 XLM** from **Main**.

**When it works:** Recipient B receives 15 XLM.

---

### C03 — Tutoring fees

**The situation.** Parents pay you after each tutoring session. Move every payment to your school-fund account.

**Who's who.** Use these accounts from your Freighter wallet:

- Your school-fund account → **Recipient A**

**Test it** by paying **12 XLM** from **Main**.

**When it works:** Recipient A receives 12 XLM.

---

### C04 — Raffle for the barangay

**The situation.** Raffle ticket sales come in one payment at a time. Pass everything on to the barangay fund.

**Who's who.** Use these accounts from your Freighter wallet:

- Barangay fund → **Recipient B**

**Test it** by paying **20 XLM** from **Main**.

**When it works:** Recipient B receives 20 XLM.

---

### C05 — Delivery rider fee

**The situation.** A customer pays the delivery fee. Send exactly 8 XLM of it to the rider.

**Who's who.** Use these accounts from your Freighter wallet:

- Rider → **Recipient A**

**Test it** by paying **8 XLM** from **Main**.

**When it works:** Recipient A receives 8 XLM.

---

### C06 — Rent share

**The situation.** Your housemate pays their share of the rent. Send exactly 25 XLM to the landlord.

**Who's who.** Use these accounts from your Freighter wallet:

- Landlord → **Recipient B**

**Test it** by paying **25 XLM** from **Main**.

**When it works:** Recipient B receives 25 XLM.

---

### C07 — Club membership

**The situation.** A member pays the club fee. Send exactly 6 XLM to the treasurer.

**Who's who.** Use these accounts from your Freighter wallet:

- Treasurer → **Recipient A**

**Test it** by paying **6 XLM** from **Main**.

**When it works:** Recipient A receives 6 XLM.

---

### C08 — Shop partners

**The situation.** You run a small shop with a partner. Every sale is shared: 60% to you and 40% to your partner.

**Who's who.** Use these accounts from your Freighter wallet:

- You → **Main**
- Your partner → **Recipient A**

**Test it** by paying **10 XLM** from **Main**.

**When it works:** Main receives 6 XLM; Recipient A receives 4 XLM.

---

### C09 — Jeepney boundary

**The situation.** Fares come in during the day. 70% goes to the driver and 30% to the operator.

**Who's who.** Use these accounts from your Freighter wallet:

- Driver → **Recipient A**
- Operator → **Recipient B**

**Test it** by paying **20 XLM** from **Main**.

**When it works:** Recipient A receives 14 XLM; Recipient B receives 6 XLM.

---

### C10 — Carinderia co-owners

**The situation.** Two friends own a carinderia together. Every payment is shared equally between them.

**Who's who.** Use these accounts from your Freighter wallet:

- First owner → **Recipient A**
- Second owner → **Recipient B**

**Test it** by paying **16 XLM** from **Main**.

**When it works:** Recipient A receives 8 XLM; Recipient B receives 8 XLM.

---

### C11 — Designer and copywriter

**The situation.** A client pays for a website. The designer gets 75% and the copywriter 25%.

**Who's who.** Use these accounts from your Freighter wallet:

- Designer → **Recipient A**
- Copywriter → **Recipient B**

**Test it** by paying **12 XLM** from **Main**.

**When it works:** Recipient A receives 9 XLM; Recipient B receives 3 XLM.

---

### C12 — Ukay-ukay stall

**The situation.** You run an ukay-ukay stall with a helper. Each sale: 80% to you, 20% to your helper.

**Who's who.** Use these accounts from your Freighter wallet:

- You → **Main**
- Your helper → **Recipient A**

**Test it** by paying **15 XLM** from **Main**.

**When it works:** Main receives 12 XLM; Recipient A receives 3 XLM.

---

### C13 — Band gig

**The situation.** Your band gets paid for a gig. The vocalist gets 50%, the guitarist 30% and the drummer 20%.

**Who's who.** Use these accounts from your Freighter wallet:

- Vocalist → **Recipient A**
- Guitarist → **Recipient B**
- Drummer (you) → **Main**

**Test it** by paying **10 XLM** from **Main**.

**When it works:** Recipient A receives 5 XLM; Recipient B receives 3 XLM; Main receives 2 XLM.

---

### C14 — Group project fund

**The situation.** Classmates chip in for a project. 40% goes to printing, 40% to materials and 20% to you for snacks.

**Who's who.** Use these accounts from your Freighter wallet:

- Printing → **Recipient A**
- Materials → **Recipient B**
- You → **Main**

**Test it** by paying **25 XLM** from **Main**.

**When it works:** Recipient A receives 10 XLM; Recipient B receives 10 XLM; Main receives 5 XLM.

---

### C15 — Food stall

**The situation.** Your food stall gets paid. 50% goes to your supplier, 30% to you and 20% to savings.

**Who's who.** Use these accounts from your Freighter wallet:

- Supplier → **Recipient A**
- You → **Main**
- Savings → **Recipient B**

**Test it** by paying **20 XLM** from **Main**.

**When it works:** Recipient A receives 10 XLM; Main receives 6 XLM; Recipient B receives 4 XLM.

---

### C16 — Family remittance

**The situation.** A family member abroad sends money home. Mama gets 50%, Kuya 25% and you 25%.

**Who's who.** Use these accounts from your Freighter wallet:

- Mama → **Recipient A**
- Kuya → **Recipient B**
- You → **Main**

**Test it** by paying **40 XLM** from **Main**.

**When it works:** Recipient A receives 20 XLM; Recipient B receives 10 XLM; Main receives 10 XLM.

---

### C17 — Event tickets

**The situation.** Ticket sales for a small concert: 60% to the venue, 25% to the sound system and 15% to you as organiser.

**Who's who.** Use these accounts from your Freighter wallet:

- Venue → **Recipient A**
- Sound system → **Recipient B**
- You (organiser) → **Main**

**Test it** by paying **20 XLM** from **Main**.

**When it works:** Recipient A receives 12 XLM; Recipient B receives 5 XLM; Main receives 3 XLM.

---

### C18 — Two tutors

**The situation.** A parent pays for a lesson taught by two tutors. The first tutor gets 6 XLM and the second 4 XLM.

**Who's who.** Use these accounts from your Freighter wallet:

- First tutor → **Recipient A**
- Second tutor → **Recipient B**

**Test it** by paying **10 XLM** from **Main**.

**When it works:** Recipient A receives 6 XLM; Recipient B receives 4 XLM.

---

### C19 — Bayanihan contribution

**The situation.** A neighbour contributes to a house move. 15 XLM goes to the truck and 5 XLM to snacks for the helpers.

**Who's who.** Use these accounts from your Freighter wallet:

- Truck → **Recipient A**
- Snacks → **Recipient B**

**Test it** by paying **20 XLM** from **Main**.

**When it works:** Recipient A receives 15 XLM; Recipient B receives 5 XLM.

---

### C20 — Catering crew

**The situation.** A client pays for catering. The cook gets 9 XLM and the server 3 XLM.

**Who's who.** Use these accounts from your Freighter wallet:

- Cook → **Recipient A**
- Server → **Recipient B**

**Test it** by paying **12 XLM** from **Main**.

**When it works:** Recipient A receives 9 XLM; Recipient B receives 3 XLM.

---

### C21 — Carpool

**The situation.** A passenger pays for a carpool ride. 7 XLM goes to the driver and 2 XLM to the toll fund.

**Who's who.** Use these accounts from your Freighter wallet:

- Driver → **Recipient A**
- Toll fund → **Recipient B**

**Test it** by paying **9 XLM** from **Main**.

**When it works:** Recipient A receives 7 XLM; Recipient B receives 2 XLM.

---

### C22 — Marketplace fee

**The situation.** A buyer pays on an online marketplace. The platform takes a 2 XLM fee and the seller gets everything else.

**Who's who.** Use these accounts from your Freighter wallet:

- Platform → **Recipient A**
- Seller → **Recipient B**

**Test it** by paying **20 XLM** from **Main**.

**When it works:** Recipient A receives 2 XLM; Recipient B receives 18 XLM.

---

### C23 — Rental agent

**The situation.** A tenant pays rent. The agent gets a 5 XLM commission and the landlord gets the rest.

**Who's who.** Use these accounts from your Freighter wallet:

- Agent → **Recipient A**
- Landlord → **Recipient B**

**Test it** by paying **30 XLM** from **Main**.

**When it works:** Recipient A receives 5 XLM; Recipient B receives 25 XLM.

---

### C24 — Venue booking

**The situation.** A customer books a venue. 3 XLM goes to the booking service and the rest to the venue.

**Who's who.** Use these accounts from your Freighter wallet:

- Booking service → **Recipient B**
- Venue → **Recipient A**

**Test it** by paying **18 XLM** from **Main**.

**When it works:** Recipient B receives 3 XLM; Recipient A receives 15 XLM.

---

### C25 — Repair shop

**The situation.** A customer pays for a phone repair. 4 XLM goes to the parts supplier and the rest to you.

**Who's who.** Use these accounts from your Freighter wallet:

- Parts supplier → **Recipient A**
- You → **Main**

**Test it** by paying **14 XLM** from **Main**.

**When it works:** Recipient A receives 4 XLM; Main receives 10 XLM.

---

### C26 — Coffee cart

**The situation.** A customer pays at your coffee cart. 10% is a tip for the barista; the rest is shared equally by the two owners.

**Who's who.** Use these accounts from your Freighter wallet:

- Barista → **Recipient A**
- First owner → **Recipient B**
- Second owner (you) → **Main**

**Test it** by paying **20 XLM** from **Main**.

**When it works:** Recipient A receives 2 XLM; Recipient B receives 9 XLM; Main receives 9 XLM.

---

### C27 — Jeepney fuel fund

**The situation.** Fares come in. 20% goes to the fuel fund; what is left goes 60% to the driver and 40% to the conductor.

**Who's who.** Use these accounts from your Freighter wallet:

- Fuel fund → **Recipient A**
- Driver → **Recipient B**
- Conductor (you) → **Main**

**Test it** by paying **25 XLM** from **Main**.

**When it works:** Recipient A receives 5 XLM; Recipient B receives 12 XLM; Main receives 8 XLM.

---

### C28 — Tiangge stall

**The situation.** A shopper pays at your tiangge stall. 5% goes to the market association; the rest goes 70% to you and 30% to your partner.

**Who's who.** Use these accounts from your Freighter wallet:

- Market association → **Recipient A**
- You → **Main**
- Your partner → **Recipient B**

**Test it** by paying **40 XLM** from **Main**.

**When it works:** Recipient A receives 2 XLM; Main receives 26.6 XLM; Recipient B receives 11.4 XLM.

---

### C29 — Freelancer in dollars

**The situation.** A client pays you in XLM, but you want to keep dollars. Convert each payment to USDC and send it all to your savings.

**Who's who.** Use these accounts from your Freighter wallet:

- Your savings → **Recipient A**

**Test it** by paying **10 XLM** from **Main**.

**When it works:** Recipient A receives about 5.87 USDC.

---

### C30 — Paying a supplier in dollars

**The situation.** An overseas buyer pays your shop in XLM. Your supplier only takes dollars: convert it to USDC and send all of it to them.

**Who's who.** Use these accounts from your Freighter wallet:

- Supplier → **Recipient B**

**Test it** by paying **20 XLM** from **Main**.

**When it works:** Recipient B receives about 11.74 USDC.

---

### C31 — Scholarship gift

**The situation.** A donor gives XLM to a scholar. Convert it to USDC so its value holds, and send it all to the student.

**Who's who.** Use these accounts from your Freighter wallet:

- Student → **Recipient A**

**Test it** by paying **15 XLM** from **Main**.

**When it works:** Recipient A receives about 8.81 USDC.

---

### C32 — Tip jar in dollars

**The situation.** Viewers drop XLM tips into your stream's tip jar. Convert every tip to USDC and send it to your dollar savings.

**Who's who.** Use these accounts from your Freighter wallet:

- Your dollar savings → **Recipient B**

**Test it** by paying **12 XLM** from **Main**.

**When it works:** Recipient B receives about 7.04 USDC.

---

### C33 — Event sponsor

**The situation.** A sponsor pays your org in XLM. The treasurer keeps funds in USDC: convert it and send all of it to the treasurer.

**Who's who.** Use these accounts from your Freighter wallet:

- Treasurer → **Recipient A**

**Test it** by paying **30 XLM** from **Main**.

**When it works:** Recipient A receives about 17.61 USDC.

---

### C34 — Rent in dollars

**The situation.** Your tenant pays rent in XLM. The owner wants USDC: convert it and pass all of it on.

**Who's who.** Use these accounts from your Freighter wallet:

- Owner → **Recipient B**

**Test it** by paying **25 XLM** from **Main**.

**When it works:** Recipient B receives about 14.68 USDC.

---

### C35 — Supplier and savings

**The situation.** Your shop is paid in XLM. Convert it to USDC; 80% goes to your supplier and 20% to your dollar savings.

**Who's who.** Use these accounts from your Freighter wallet:

- Supplier → **Recipient A**
- Your dollar savings → **Recipient B**

**Test it** by paying **20 XLM** from **Main**.

**When it works:** Recipient A receives about 9.39 USDC; Recipient B receives about 2.35 USDC.

---

### C36 — Co-founders

**The situation.** Your startup is paid in XLM. Convert it to USDC and share it equally between the two co-founders.

**Who's who.** Use these accounts from your Freighter wallet:

- First co-founder → **Recipient A**
- Second co-founder → **Recipient B**

**Test it** by paying **10 XLM** from **Main**.

**When it works:** Recipient A receives about 2.93 USDC; Recipient B receives about 2.93 USDC.

---

### C37 — Remote team

**The situation.** A client pays your remote team in XLM. Convert it to USDC: 70% to the developer, 30% to the designer.

**Who's who.** Use these accounts from your Freighter wallet:

- Developer → **Recipient A**
- Designer → **Recipient B**

**Test it** by paying **30 XLM** from **Main**.

**When it works:** Recipient A receives about 12.33 USDC; Recipient B receives about 5.28 USDC.

---

### C38 — Family in dollars

**The situation.** Money for the family arrives in XLM. Convert it to USDC: 60% to Tatay, 40% to Nanay.

**Who's who.** Use these accounts from your Freighter wallet:

- Tatay → **Recipient A**
- Nanay → **Recipient B**

**Test it** by paying **15 XLM** from **Main**.

**When it works:** Recipient A receives about 5.28 USDC; Recipient B receives about 3.52 USDC.

---

### C39 — Charity drive

**The situation.** Donations arrive in XLM. Convert them to USDC: 90% to the beneficiary and 10% to running costs.

**Who's who.** Use these accounts from your Freighter wallet:

- Beneficiary → **Recipient A**
- Running costs → **Recipient B**

**Test it** by paying **25 XLM** from **Main**.

**When it works:** Recipient A receives about 13.21 USDC; Recipient B receives about 1.47 USDC.

---

### C40 — Podcast sponsor

**The situation.** A sponsor pays your podcast in XLM. Convert it to USDC: 55% to the host, 45% to the editor.

**Who's who.** Use these accounts from your Freighter wallet:

- Host → **Recipient A**
- Editor → **Recipient B**

**Test it** by paying **18 XLM** from **Main**.

**When it works:** Recipient A receives about 5.81 USDC; Recipient B receives about 4.75 USDC.

---

### C41 — Remittance with a handling fee

**The situation.** You help a relative send money home. Keep 1 XLM for your trouble, convert the rest to USDC and send it to the family.

**Who's who.** Use these accounts from your Freighter wallet:

- You → **Main**
- Family → **Recipient B**

**Test it** by paying **15 XLM** from **Main**.

**When it works:** Main receives 1 XLM; Recipient B receives about 8.22 USDC.

---

### C42 — Food delivery

**The situation.** A food order is paid in XLM. 3 XLM goes to the rider as is; convert the rest to USDC for the restaurant.

**Who's who.** Use these accounts from your Freighter wallet:

- Rider → **Recipient A**
- Restaurant → **Recipient B**

**Test it** by paying **20 XLM** from **Main**.

**When it works:** Recipient A receives 3 XLM; Recipient B receives about 9.98 USDC.

---

### C43 — Marketplace in dollars

**The situation.** A buyer pays in XLM. You keep a 2 XLM platform fee; convert the rest to USDC for the seller.

**Who's who.** Use these accounts from your Freighter wallet:

- You (platform) → **Main**
- Seller → **Recipient A**

**Test it** by paying **12 XLM** from **Main**.

**When it works:** Main receives 2 XLM; Recipient A receives about 5.87 USDC.

---

### C44 — Gig tickets

**The situation.** Ticket money arrives in XLM. 4 XLM goes to the venue as is; convert the rest to USDC for the artist.

**Who's who.** Use these accounts from your Freighter wallet:

- Venue → **Recipient B**
- Artist → **Recipient A**

**Test it** by paying **24 XLM** from **Main**.

**When it works:** Recipient B receives 4 XLM; Recipient A receives about 11.74 USDC.

---

### C45 — Tutoring with a school fee

**The situation.** A tutoring payment arrives in XLM. 2 XLM goes to you for the school fund; convert the rest to USDC for the tutor.

**Who's who.** Use these accounts from your Freighter wallet:

- You (school fund) → **Main**
- Tutor → **Recipient B**

**Test it** by paying **10 XLM** from **Main**.

**When it works:** Main receives 2 XLM; Recipient B receives about 4.7 USDC.

---

### C46 — Booking agent

**The situation.** A client pays in XLM. Convert it to USDC; the agent gets 10% and the performer gets the rest.

**Who's who.** Use these accounts from your Freighter wallet:

- Agent → **Recipient A**
- Performer → **Recipient B**

**Test it** by paying **20 XLM** from **Main**.

**When it works:** Recipient A receives about 1.17 USDC; Recipient B receives about 10.57 USDC.

---

### C47 — Sales commission

**The situation.** A customer pays in XLM. Convert it to USDC; the sales rep gets 15% and the company the rest.

**Who's who.** Use these accounts from your Freighter wallet:

- Sales rep → **Recipient B**
- Company → **Recipient A**

**Test it** by paying **30 XLM** from **Main**.

**When it works:** Recipient B receives about 2.64 USDC; Recipient A receives about 14.97 USDC.

---

### C48 — Crowdfunding

**The situation.** Backers pledge in XLM. Convert each pledge to USDC; the platform keeps 5% and the project gets the rest.

**Who's who.** Use these accounts from your Freighter wallet:

- Platform → **Recipient A**
- Project → **Recipient B**

**Test it** by paying **40 XLM** from **Main**.

**When it works:** Recipient A receives about 1.17 USDC; Recipient B receives about 22.31 USDC.

---

### C49 — Artist manager

**The situation.** A gig pays in XLM. Convert it to USDC; the manager gets 20% and the artist the rest.

**Who's who.** Use these accounts from your Freighter wallet:

- Manager → **Recipient B**
- Artist → **Recipient A**

**Test it** by paying **25 XLM** from **Main**.

**When it works:** Recipient B receives about 2.93 USDC; Recipient A receives about 11.74 USDC.

---

### C50 — Farmers' cooperative

**The situation.** A buyer pays the cooperative in XLM. Convert it to USDC; 25% goes to the co-op savings and the rest to the farmer.

**Who's who.** Use these accounts from your Freighter wallet:

- Co-op savings → **Recipient A**
- Farmer → **Recipient B**

**Test it** by paying **16 XLM** from **Main**.

**When it works:** Recipient A receives about 2.35 USDC; Recipient B receives about 7.04 USDC.

---
