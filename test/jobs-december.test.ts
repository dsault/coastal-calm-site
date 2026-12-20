import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { handleChat } from "../src/chat.ts";
import { ATTACHMENT_MARKER, followUpClass, isJobApplication } from "../src/handoff.ts";
import { buildSystemPrompt, DECEMBER_CARD_URL, asksAboutDecemberRates, isDecemberSpecialActive } from "../src/knowledge.ts";
import { collectInboundTexts } from "../src/messenger.ts";
import { routeRequest } from "../src/index.ts";
import { allowAll, APP_SECRET, testEnv, xaiReply } from "./helpers.ts";
import { computeHubSignature } from "../src/messenger.ts";

function postChat(body: unknown): Request {
  return new Request("http://localhost:8787/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function chat(text: string) {
  const res = await handleChat(postChat({ messages: [{ role: "user", content: text }] }), testEnv({ XAI_API_KEY: "" }), {
    allowRequest: allowAll(),
  });
  return (await res.json()) as { reply: string; image?: { url: string } };
}

describe("job seekers and resumes", () => {
  it("detects job and resume messages", () => {
    for (const text of [
      "Hi, I'd like to apply for a job, where do I send my resume?",
      "Are you hiring?",
      "Here is my CV",
      "Asa ko maka send sa akong resume? Gusto ko mo apply ug trabaho.",
    ]) {
      assert.equal(isJobApplication(text), true, text);
    }
    for (const text of ["What are your room rates?", "Can I apply a discount?", "Do you have a pool?"]) {
      assert.equal(isJobApplication(text), false, text);
    }
  });

  it("tells job seekers to email their resume to info@ without promising interviews or pay", async () => {
    const data = await chat("Hi, I'd like to apply for a job, where do I send my resume?");
    assert.match(data.reply, /info@coastal-calm\.com/);
    assert.match(data.reply, /resume/i);
    assert.equal(/interview|salary|salaries|₱/i.test(data.reply), false);
    assert.equal(/letsbook/i.test(data.reply), false);
  });

  it("answers in Cebuano when the applicant writes in Cebuano", async () => {
    const data = await chat("Asa ko maka send sa akong resume? Gusto ko mo apply ug trabaho.");
    assert.match(data.reply, /info@coastal-calm\.com/);
    assert.match(data.reply, /Salamat/);
  });

  it("collects attachment-only Messenger and Instagram messages", () => {
    const inbound = collectInboundTexts({
      object: "instagram",
      entry: [
        {
          id: "IG",
          messaging: [
            { sender: { id: "U1" }, message: { attachments: [{ type: "file", payload: { url: "https://x/r.pdf" } }] } },
            { sender: { id: "U2" }, message: { attachments: [{ type: "image", payload: { sticker_id: 369239263222822 } }] } },
          ],
        },
      ],
    });
    assert.deepEqual(inbound, [
      { senderId: "U1", text: ATTACHMENT_MARKER, channel: "instagram", attachmentOnly: true, attachments: [{ type: "file", url: "https://x/r.pdf" }] },
    ]);
  });

  it("replies to an attachment-only Messenger message with the resume email instruction", async () => {
    const sent: string[] = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      const url = typeof _input === "string" ? _input : _input instanceof URL ? _input.toString() : _input.url;
      if (url.includes("/me/messages")) sent.push(String(init?.body ?? ""));
      return new Response("ok", { status: 200 });
    };
    const raw = JSON.stringify({
      object: "page",
      entry: [{ id: "PAGE", messaging: [{ sender: { id: "USER" }, message: { attachments: [{ type: "file" }] } }] }],
    });
    const res = await routeRequest(
      new Request("http://localhost:8787/api/messenger/webhook", {
        method: "POST",
        headers: { "X-Hub-Signature-256": await computeHubSignature(APP_SECRET, raw) },
        body: raw,
      }),
      testEnv(),
      undefined,
      { fetchImpl },
    );
    assert.equal(res.status, 200);
    assert.equal(sent.length, 1);
    const body = JSON.parse(sent[0]) as { message: { text: string } };
    assert.equal(
      body.message.text,
      "Thank you, we received your file. Our front desk team will review it and follow up. If you are applying for a job, please email your resume to info@coastal-calm.com.",
    );
  });

  it("keeps the job-specific reply for text job and resume messages, and uses the neutral reply for attachment-only", async () => {
    assert.equal(followUpClass(ATTACHMENT_MARKER), "attachment");
    assert.equal(followUpClass("Here is my resume"), "job");
    const job = await chat("I would like to apply for a job");
    assert.equal(job.reply, "Thank you for your interest in working with D&D Coastal Calm Resort! Please email your resume or application to info@coastal-calm.com.");
  });
});

describe("December Opening Special", () => {
  it("is active through 31 December 2026 and not after", () => {
    assert.equal(isDecemberSpecialActive("2026-12-10"), true);
    assert.equal(isDecemberSpecialActive("2026-12-31"), true);
    assert.equal(isDecemberSpecialActive("2027-01-01"), false);
  });

  it("puts the card facts in the prompt while active, and an ended note after", () => {
    const active = buildSystemPrompt("2026-12-10");
    assert.match(active, /December Opening Special \(confirmed by the resort's rates card/);
    assert.match(active, /available only for bookings made at least 3 days before arrival, and a payment of 50% of the total booking amount is required to confirm/);
    assert.match(active, /Breakfast is ₱250 per person per night when booked in advance with the room/);
    assert.match(active, /24, 25, and 31 December are holiday nights with special holiday rates/);
    assert.doesNotMatch(active, /Regular rates apply on 24, 25/);
    const ended = buildSystemPrompt("2027-01-01");
    assert.equal(ended.includes("December Opening Special (confirmed by the resort's rates card"), false);
    assert.match(ended, /December Opening Special ended/);
  });

  it("recognizes December rate questions", () => {
    assert.equal(asksAboutDecemberRates("What are your December rates?"), true);
    assert.equal(asksAboutDecemberRates("How much is a room?"), true);
    assert.equal(asksAboutDecemberRates("Pila ang rate sa December?"), true);
    assert.equal(asksAboutDecemberRates("What are your January rates?"), false);
    assert.equal(asksAboutDecemberRates("Do you have a pool?"), false);
  });

  it("returns the card image for a website rate question while the special is active", async () => {
    const fetchImpl: typeof fetch = async () => xaiReply("Our December 2026 Opening Special rates are listed on the card.");
    const res = await handleChat(postChat({ messages: [{ role: "user", content: "What are your room rates?" }] }), testEnv(), {
      fetchImpl,
      allowRequest: allowAll(),
    });
    const data = (await res.json()) as { reply: string; image?: { url: string } };
    if (isDecemberSpecialActive()) assert.equal(data.image?.url, DECEMBER_CARD_URL);
    else assert.equal(data.image, undefined);
  });
});

describe("December card is not sent for other price questions", () => {
  it("skips breakfast, transfer, and entrance fee questions", () => {
    assert.equal(asksAboutDecemberRates("How much is breakfast?"), false);
    assert.equal(asksAboutDecemberRates("How much is the port transfer?"), false);
    assert.equal(asksAboutDecemberRates("What is the day use entrance fee?"), false);
    assert.equal(asksAboutDecemberRates("How much is a Deluxe room in December?"), true);
  });
});
