import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { finalizeGuestReply, followUpClass, guestLanguage } from "../src/handoff.ts";
import { BOOKING_URL, buildSystemPrompt, CHILD_BED_POLICY, EARLY_LATE_POLICY, EMAIL, LOUNGE_KARAOKE_HOURS, OCCUPANCY_POLICY, PHONE, RESORT_KNOWLEDGE, SITE_URL, VISITOR_HOURS } from "../src/knowledge.ts";

describe("human handoff", () => {
  it("classifies staff requests, complaints, event quotes, and unconfirmed details", () => {
    assert.equal(followUpClass("Can I talk to a human?"), "human");
    assert.equal(followUpClass("Gusto ko makigstorya sa staff"), "human");
    assert.equal(followUpClass("I want a refund"), "complaint");
    assert.equal(followUpClass("What is your cancellation policy?"), null);
    assert.equal(followUpClass("How much is a wedding for 80 guests?"), "event");
    assert.equal(followUpClass("What is the January special for a Standard room?"), null);
    assert.equal(followUpClass("What time is the ferry from Danao?"), "ferry");
    assert.equal(followUpClass("What if the ferry is cancelled?"), null);
    assert.equal(followUpClass("What time does the pool open?"), "pool");
    assert.equal(followUpClass("Do you have a pool?"), null);
    assert.equal(followUpClass("Do you accept GCash?"), "payment");
    assert.equal(followUpClass("How much is karaoke?"), "activity-fee");
    assert.equal(followUpClass("Do children stay free?"), "child-bed");
    assert.equal(followUpClass("We need an extra bed"), "child-bed");
    assert.equal(followUpClass("what time can we visit"), "visitor-hours");
    assert.equal(followUpClass("can we stay late"), "visitor-hours");
    assert.equal(followUpClass("how late is the karaoke"), "visitor-hours");
    assert.equal(followUpClass("Is there a late check-out fee?"), "early-late");
    assert.equal(guestLanguage("Unsa ang oras sa pool?"), "ceb");
    assert.equal(guestLanguage("What is the January special?"), "en");
  });

  it("tells the guest that front desk staff will follow up", () => {
    const english = finalizeGuestReply("Please let me speak with the front desk", "A manager will call you sometime.");
    assert.equal(english.handoff, true);
    assert.match(english.reply, /Front desk staff will follow up/);
    assert.ok(english.reply.includes(PHONE));
    assert.ok(english.reply.includes(EMAIL));

    const cebuano = finalizeGuestReply("Unsa ang oras sa jacuzzi?", "Abi nako 6:00 AM.");
    assert.equal(cebuano.handoff, true);
    assert.equal(cebuano.reply.includes("6:00"), false);
    assert.match(cebuano.reply, /front desk staff maoy mo follow up/i);
    assert.ok(cebuano.reply.includes(PHONE));

    const event = finalizeGuestReply("Can I get a quote for the function hall?", "It is ₱50,000.");
    assert.equal(event.handoff, true);
    assert.equal(event.reply.includes("50,000"), false);
    assert.match(event.reply, /200/);
    assert.ok(event.reply.includes(BOOKING_URL));

    const rates = finalizeGuestReply("What is the January special?", "Standard is ₱2,000 Plan Ahead.");
    assert.equal(rates.handoff, false);
    assert.match(rates.reply, /₱2,000/);
    assert.ok(rates.reply.includes(BOOKING_URL));
  });

  it("keeps the authoritative rates and contacts in the shared knowledge base", () => {
    const facts = [
      "21 rooms",
      "4 rooms",
      "5 rooms",
      "Sitio Mahaba, Barangay Mercedes, Poro, Cebu 6049",
      PHONE,
      EMAIL,
      BOOKING_URL,
      "₱1,500 / ₱1,650",
      "₱1,600 / ₱1,800",
      "₱2,150 / ₱2,400",
      "₱2,300 / ₱2,550",
      "₱2,450 / ₱2,700",
      "₱2,000 / ₱2,200 (through 31 Mar 2027, excl. peak)",
      "₱2,900 / ₱3,200",
      "₱3,100 / ₱3,450",
      "₱3,250 / ₱3,600",
      "₱2,520 / ₱2,800",
      "₱2,700 / ₱3,000",
      "₱3,600 / ₱4,000",
      "₱3,870 / ₱4,300",
      "₱4,050 / ₱4,500",
      "₱300 per night",
      "₱500 per night",
      "₱50 per night",
      "maximum of 5 guests in total",
      "Early check-in up to 2 hours before 3:00 PM (from 1:00 PM) is free",
      "Late check-out up to 1 hour after 11:00 AM is free",
      "25% of the room rate",
      "₱250 per person per night",
      "₱1,000 refundable",
      "₱5,000",
      "₱500 per person, each way",
      "Overnight room guests: free.",
      "Children age 5 and under: free.",
      "Ages 6 to 17: ₱20.",
      "Adults: ₱35.",
      "Seniors: ₱30.",
      "at least ₱250 per person at the resort or restaurant",
      "8:00 AM to 10:00 PM",
      "7:00 AM",
      "10:00 PM to 7:00 AM",
      "3:00 PM, 3 days before check-in",
      "up to 200",
      "150",
    ];
    for (const fact of facts) {
      assert.ok(RESORT_KNOWLEDGE.includes(fact), `missing fact: ${fact}`);
    }
    const policies = readFileSync("policies.html", "utf8");
    const dayUseStart = policies.indexOf("<h2>Day use entrance</h2>");
    const dayUseEnd = policies.indexOf("<h2>Find us</h2>", dayUseStart);
    const dayUse = policies.slice(dayUseStart, dayUseEnd);
    assert.ok(dayUseStart > 0);
    for (const line of ["Overnight room guests:", "Children age 5 and under:", "Ages 6 to 17:", "₱20", "Adults:", "₱35", "Seniors:", "₱30", "at least ₱250 per person"]) {
      assert.ok(dayUse.includes(line), `policies page missing: ${line}`);
    }
    assert.equal(dayUse.includes("\u2014"), false);
    assert.equal(dayUse.includes("\u2013"), false);
    assert.ok(dayUse.includes(VISITOR_HOURS));
    assert.ok(dayUse.includes(LOUNGE_KARAOKE_HOURS));
    assert.ok(RESORT_KNOWLEDGE.includes(VISITOR_HOURS));
    assert.ok(RESORT_KNOWLEDGE.includes(LOUNGE_KARAOKE_HOURS));
    assert.ok(buildSystemPrompt().includes(VISITOR_HOURS));
    assert.match(buildSystemPrompt(), /₱100 per hour per person/);
    assert.equal(buildSystemPrompt().includes("amount is not set yet"), false);

    const visit = finalizeGuestReply("what time can we visit", "Karaoke is open until midnight.");
    assert.equal(visit.reply, VISITOR_HOURS);
    assert.equal(visit.reply.includes("midnight"), false);

    const late = finalizeGuestReply("can we stay late", "You can stay until 1:00 AM.");
    assert.ok(late.reply.startsWith(VISITOR_HOURS));
    assert.ok(late.reply.includes(PHONE));
    assert.equal(late.reply.includes("1:00"), false);
    assert.ok(late.reply.includes(LOUNGE_KARAOKE_HOURS));
    assert.ok(late.reply.includes(PHONE));
    assert.match(late.reply, /₱100 per hour per person/);

    const karaoke = finalizeGuestReply("how late is the karaoke", "Karaoke closes at 11:00 PM.");
    assert.ok(karaoke.reply.startsWith(VISITOR_HOURS));
    assert.ok(karaoke.reply.includes(PHONE));
    assert.equal(karaoke.reply.includes("11:00"), false);
    assert.ok(karaoke.reply.includes("open until 10:00 PM"));
    assert.match(karaoke.reply, /₱100 per hour per person/);
    const example = finalizeGuestReply("can we stay late, 3 people for 2 hours", "That would be ₱9,000.");
    assert.ok(example.reply.includes(LOUNGE_KARAOKE_HOURS));
    assert.ok(example.reply.includes("For example, 3 people for 2 hours is ₱600."));
    assert.equal(example.reply.includes("₱9,000"), false);
    assert.ok(example.reply.includes(PHONE));
    const onePerson = finalizeGuestReply("can 1 person stay late for 2 hours", "Yes, ₱200.");
    assert.ok(onePerson.reply.includes("The minimum is 2 people."));
    assert.equal(onePerson.reply.includes("₱200"), false);
    const prompt = buildSystemPrompt();
    assert.ok(prompt.includes(RESORT_KNOWLEDGE));
    assert.match(prompt, /English or Cebuano/);
    assert.match(prompt, /Do not use an em dash or an en dash/);
    assert.match(prompt, /Never confuse Standard with Balcony with Deluxe with Balcony/);
    assert.match(prompt, /no single room holds 6 guests/);
    assert.match(prompt, /December 2026 Opening Special, Holiday rate \(24, 25 and 31 December\), January 2027 Grand Opening Special, or Regular rate/);
    assert.ok(prompt.includes(SITE_URL));
    assert.ok(prompt.includes(BOOKING_URL));
    assert.match(prompt, /Facebook Messenger, Instagram direct messages, and the website chat/);
    assert.match(prompt, /rooms, rates, photos, amenities, availability, or how to book/);
    assert.match(prompt, /Do not repeat both links on a short follow-up/);
  });

  it("adds the website and booking links once, then skips them on a short follow-up", () => {
    const first = finalizeGuestReply("What rooms and rates do you have?", "We have 21 rooms.");
    assert.ok(first.reply.includes(SITE_URL));
    assert.ok(first.reply.includes(BOOKING_URL));

    const photos = finalizeGuestReply("Can I see photos of the rooms?", "Yes, the rooms are oceanfront.");
    assert.ok(photos.reply.includes("https://coastal-calm.com"));
    assert.ok(photos.reply.includes(BOOKING_URL));

    const prior = `See room details at ${SITE_URL} Book at ${BOOKING_URL}`;
    const followUp = finalizeGuestReply("And the flexible price?", "Flexible is ₱2,200.", prior);
    assert.equal(followUp.reply.includes(SITE_URL), false);
    assert.equal(followUp.reply.includes(BOOKING_URL), false);

    const bookAgain = finalizeGuestReply("How do I book?", "I can help with that.", prior);
    assert.ok(bookAgain.reply.includes(SITE_URL));
    assert.ok(bookAgain.reply.includes(BOOKING_URL));
  });

  it("quotes the child and extra bed policy exactly", () => {
    const pages = ["policies.html", "rooms.html", "index.html", "terms.html", "privacy.html", "booking.html"];
    for (const page of pages) {
      assert.ok(readFileSync(page, "utf8").includes(CHILD_BED_POLICY), page);
    }
    assert.ok(RESORT_KNOWLEDGE.includes(CHILD_BED_POLICY));
    assert.ok(buildSystemPrompt().includes(CHILD_BED_POLICY));
    const site = ["policies.html", "rooms.html", "index.html", "terms.html", "privacy.html", "booking.html", "src/knowledge.ts"]
      .map((page) => readFileSync(page, "utf8"))
      .join("\n");
    assert.equal(site.includes("No extra bed fee"), false);
    assert.equal(site.includes("Children under 5 stay free when sharing the existing bed"), false);
    const kids = finalizeGuestReply("Do children stay free?", "All children stay free.");
    assert.ok(kids.reply.startsWith(CHILD_BED_POLICY));
    assert.ok(kids.reply.includes(PHONE));
    assert.equal(kids.reply.includes("All children stay free"), false);
    const bed = finalizeGuestReply("We need an extra bed", "There is no extra bed fee.");
    assert.ok(bed.reply.startsWith(CHILD_BED_POLICY));
    assert.ok(bed.reply.includes(PHONE));
    assert.equal(bed.reply.includes("no extra bed fee"), false);
    const adult = finalizeGuestReply("How much is an extra adult?", "Extra adult is ₱500.");
    assert.ok(adult.reply.startsWith(CHILD_BED_POLICY));
    assert.equal(adult.reply.includes("₱500."), false);
    assert.ok(adult.reply.includes(OCCUPANCY_POLICY));
  });

  it("quotes the early check-in and late check-out policy exactly", () => {
    assert.ok(buildSystemPrompt().includes(EARLY_LATE_POLICY));
    const late = finalizeGuestReply("Is there a late check-out fee?", "I do not know.");
    assert.ok(late.reply.includes(EARLY_LATE_POLICY));
    assert.ok(late.reply.includes(PHONE));
    assert.equal(late.reply.includes("will not guess"), false);
    assert.ok(readFileSync("terms.html", "utf8").includes(EARLY_LATE_POLICY));
    const policies = readFileSync("policies.html", "utf8");
    assert.ok(policies.includes("Early check-in: up to 2 hours before 3:00 PM (from 1:00 PM) is free."));
    assert.ok(policies.includes("Late check-out: up to 1 hour after 11:00 AM (until 12:00 PM) is free."));
    assert.ok(policies.includes("Each extra adult beyond the base occupancy of 2 adults: ₱500 per night"));
    assert.ok(policies.includes("Any child who needs a bed: ₱300 extra per night."));
    assert.ok(policies.includes("Children up to 17 years old who share the bed with their parents: free."));
    for (const page of ["policies.html", "terms.html", "index.html"]) {
      assert.ok(readFileSync(page, "utf8").includes("maximum of 5 guests in total"), page);
    }
    assert.ok(RESORT_KNOWLEDGE.includes(OCCUPANCY_POLICY));
  });

  it("lists each room type on its own rate row", () => {
    const rows = RESORT_KNOWLEDGE.split("\n").filter((line) => line.startsWith("| Standard") || line.startsWith("| Deluxe"));
    assert.deepEqual(
      rows.map((line) => line.split("|")[1].trim()),
      [
        "Standard (4 rooms)",
        "Standard with Balcony (5 rooms)",
        "Deluxe with Sunset Ocean View (1 room)",
        "Deluxe with Balcony (5 rooms)",
        "Deluxe with Spa Tub (2 rooms)",
        "Deluxe with Spa Tub and Balcony (3 rooms)",
        "Deluxe with Sunset Ocean View, Balcony and Spa (Presidential tier, 1 room)",
      ],
    );

    const standardBalcony = rows[1].split("|").map((cell) => cell.trim());
    const deluxeBalcony = rows[3].split("|").map((cell) => cell.trim());
    assert.equal(standardBalcony[3], "₱1,600 / ₱1,800");
    assert.equal(deluxeBalcony[3], "₱2,150 / ₱2,400");
    assert.equal(deluxeBalcony[4], "₱2,900 / ₱3,200");
    assert.equal(deluxeBalcony[2], "Up to 5 guests in total, not counting kids 5 and under sharing the bed (most include a sofa bed)");
    assert.equal(deluxeBalcony[3].includes("₱1,600"), false);
    assert.equal(standardBalcony[3].includes("₱2,150"), false);

    assert.equal(RESORT_KNOWLEDGE.includes("Deluxe with Sunset Ocean View, Deluxe with Balcony"), false);
    assert.equal(RESORT_KNOWLEDGE.includes("Deluxe (Sunset Ocean View"), false);
    assert.equal(RESORT_KNOWLEDGE.includes("Deluxe (Ocean View"), false);
  });
});
