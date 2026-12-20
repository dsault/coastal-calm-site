import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { handleAdmin } from "../src/admin.ts";
import { loadRecentHistory, logExchange } from "../src/chatlog.ts";
import { detectAttention, finalizeGuestReply, followUpClass } from "../src/handoff.ts";
import { buildSystemPrompt, MENU_EVENT_URL, MENU_REGULAR_URL, MENU_URL, PHONE, RESORT_KNOWLEDGE } from "../src/knowledge.ts";
import { deliverInbound } from "../src/messenger.ts";
import { quoteStay } from "../src/pricing.ts";
import { memoryD1 } from "./d1.ts";
import { testEnv } from "./helpers.ts";

describe("Dec 20, 2026 approved chatbot fixes", () => {
  it("1. removes PHP 1,000 refundable incidentals deposit and paid-in-full wording from prompt", () => {
    const prompt = buildSystemPrompt("2026-12-20");
    assert.equal(RESORT_KNOWLEDGE.includes("1,000"), false);
    assert.equal(prompt.includes("1,000"), false);
    assert.equal(prompt.includes("paid in full"), false);
    assert.equal(prompt.includes("Full room payment in advance"), false);
    assert.match(prompt, /50% of the total booking amount/);
  });

  it("2. removes canned 'received your file' line from LLM system prompt so plain texts never trigger it", () => {
    const prompt = buildSystemPrompt("2026-12-20");
    assert.equal(prompt.includes("Thank you, we received your file"), false);
    assert.match(prompt, /Never say "we received your file"/);
    for (const msg of ["14 and 11", "I'm referring to this message", "you mean this?", "Yes if possible", "🔥"]) {
      assert.equal(followUpClass(msg), null, msg);
    }
  });

  it("3. narrows payment replies: dining card question vs payment confirmation vs booking QR", () => {
    const dining = finalizeGuestReply("Do you accept credit card payment if mag dine in diha?", "");
    assert.equal(followUpClass("Do you accept credit card payment if mag dine in diha?"), "payment-dining");
    assert.equal(dining.reply.includes("QR code"), false);
    assert.equal(dining.reply.includes("letsbook.me"), false);
    assert.match(dining.reply, /\+63 956 172 9081/);

    const confirm = finalizeGuestReply(
      "nag pay po ako via gcash for booking sa website nyo, pwede poba mag update ng confirmation",
      "",
    );
    assert.equal(
      followUpClass("nag pay po ako via gcash for booking sa website nyo, pwede poba mag update ng confirmation"),
      "payment-confirm",
    );
    assert.match(confirm.reply, /check your payment|Susihon/i);
    assert.equal(confirm.reply.includes("QR code"), false);

    const att = detectAttention(
      "nag pay po ako via gcash for booking sa website nyo, pwede poba mag update ng confirmation",
      confirm.reply,
      confirm.handoff,
    );
    assert.equal(att.needsAttention, true);
    assert.equal(att.reason, "payment-confirm");
  });

  it("4. enforces 3-day advance rule on Opening Special / Plan Ahead and offers Flexible within 3 days", () => {
    const sameDay = quoteStay(
      { roomType: "Standard", nights: 1, adults: 2, checkInDate: "2026-12-20" },
      "2026-12-20",
    );
    assert.equal(sameDay.status, "ok");
    if (sameDay.status === "ok") {
      assert.equal(sameDay.planAheadAvailable, false);
      assert.doesNotMatch(sameDay.text, /Total, Plan Ahead/);
      assert.match(sameDay.text, /Total, Flexible[^\n]*: ₱1,650/);
      assert.match(sameDay.text, /at least 3 days before arrival/);
    }

    const twoDays = quoteStay(
      { roomType: "Standard", nights: 1, adults: 2, checkInDate: "2026-12-22" },
      "2026-12-20",
    );
    assert.equal(twoDays.status, "ok");
    if (twoDays.status === "ok") {
      assert.equal(twoDays.planAheadAvailable, false);
      assert.doesNotMatch(twoDays.text, /Total, Plan Ahead/);
    }

    const threeDays = quoteStay(
      { roomType: "Standard", nights: 1, adults: 2, checkInDate: "2026-12-23" },
      "2026-12-20",
    );
    assert.equal(threeDays.status, "ok");
    if (threeDays.status === "ok") {
      assert.equal(threeDays.planAheadAvailable, true);
      assert.match(threeDays.text, /Total, Plan Ahead \(non-refundable\): ₱1,500/);
      assert.match(threeDays.text, /50% of the total booking amount/);
    }
  });

  it("5. handles job and OJT follow-ups (already sent resume & invalid email address)", () => {
    const sent = finalizeGuestReply("I already sent my resume to your email po", "");
    assert.equal(followUpClass("I already sent my resume to your email po"), "job-followup");
    assert.match(sent.reply, /check the inbox/i);
    assert.doesNotMatch(sent.reply, /Please email your resume/);

    const inv = finalizeGuestReply("The email address is invalid po", "");
    assert.equal(followUpClass("The email address is invalid po"), "job-email-issue");
    assert.match(inv.reply, /sorry/i);
    assert.match(inv.reply, /info@coastal-calm\.com/);
    assert.match(inv.reply, /Messenger attachment/i);

    const stillInv = finalizeGuestReply("Still invalid", "", "Please email your resume to info@coastal-calm.com.");
    assert.equal(followUpClass("Still invalid", "Please email your resume to info@coastal-calm.com."), "job-email-issue");
    assert.match(stillInv.reply, /Messenger attachment/i);
  });

  it("6. does not trigger event-venue reply for room rate questions with a date like Dec 25, and includes menu links", () => {
    assert.equal(followUpClass("what is the rate for a standard room 2 people arriving dec 25 for 1 night"), null);
    assert.equal(followUpClass("How much is a wedding package for 50 people?"), "event");
    assert.equal(followUpClass("How much for a group of 30 guests?"), "event");
    assert.ok(RESORT_KNOWLEDGE.includes(MENU_URL));
    assert.ok(RESORT_KNOWLEDGE.includes(MENU_REGULAR_URL));
    assert.ok(RESORT_KNOWLEDGE.includes(MENU_EVENT_URL));
  });

  it("7. supports rooms configurable for up to 8 adults without naming room numbers or inventing a price", () => {
    const q = quoteStay(
      { roomType: "Deluxe with Balcony", nights: 1, adults: 6, childrenAges: [14, 11], checkInDate: "2027-01-06" },
      "2026-12-20",
    );
    assert.equal(q.status, "over_capacity");
    assert.match(q.text, /configured for up to 8 adults/i);
    assert.match(q.text, /confirm the room arrangement and price/i);
    assert.ok(q.text.includes(PHONE));
    assert.doesNotMatch(q.text, /room\s*(16|17|18|19|20|23|24)/i);
    assert.doesNotMatch(q.text, /₱4,750/);
  });

  it("8. loads recent Messenger history from D1 for follow-up context and flags attention in /admin/chats", async () => {
    const db = memoryD1();
    const env = testEnv({ DB: db, ADMIN_PASSWORD: "test-admin-password-123" });
    const t1 = new Date("2026-12-20T04:00:00Z");
    const t2 = new Date("2026-12-20T04:05:00Z");

    await logExchange(db, {
      conversationId: "messenger:guest8",
      channel: "messenger",
      participant: "guest8",
      userText: "Hi, we are 6 adults and 2 kids for Jan 6 to 7",
      botReply: "Could you share the ages of the two children?",
      at: t1,
    });

    const hist = await loadRecentHistory(db, "messenger:guest8", 10, t2);
    assert.equal(hist.length, 2);
    assert.equal(hist[0].role, "user");
    assert.equal(hist[1].role, "assistant");

    let capturedMessages: Array<{ role: string; content: string }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("api.x.ai")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { messages: Array<{ role: string; content: string }> };
        capturedMessages = body.messages;
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    "Some of our rooms can be configured for up to 8 adults. Please contact the resort at +63 956 172 9081 so our team can confirm the arrangement and price.",
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
    };

    await deliverInbound(
      env,
      [{ senderId: "guest8", text: "14 and 11", channel: "page" }],
      fetchImpl,
      () => t2,
    );

    // Verify Messenger sent prior history + new message to xAI
    assert.ok(capturedMessages.some((m) => m.role === "user" && m.content.includes("6 adults and 2 kids")));
    assert.ok(capturedMessages.some((m) => m.role === "user" && m.content === "14 and 11"));

    // Verify D1 flagged the conversation as needing attention and /admin/chats?attention=1 shows it
    const row = await db
      .prepare("SELECT needs_attention, attention_reason FROM conversations WHERE id = ?")
      .bind("messenger:guest8")
      .first<{ needs_attention: number; attention_reason: string | null }>();
    assert.equal(row?.needs_attention, 1);
    assert.equal(row?.attention_reason, "group-configuration");

    const auth = "Basic " + btoa("admin:test-admin-password-123");
    const res = await handleAdmin(
      new Request("https://coastal-calm.com/admin/chats?attention=1", { headers: { Authorization: auth } }),
      env,
    );
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /Needs attention: group-configuration/);
  });
});
