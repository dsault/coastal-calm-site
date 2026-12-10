import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { PHONE, EMAIL } from "../src/knowledge.ts";
import { ATTACHMENT_MARKER } from "../src/handoff.ts";
import {
  collectInboundTexts,
  computeHubSignature,
  evaluateWebhookGet,
  GRAPH_MESSAGES_URL,
  handleMessenger,
  isValidHubSignature,
  splitMessengerText,
  timingSafeEqual,
} from "../src/messenger.ts";
import { XAI_URL } from "../src/knowledge.ts";
import { APP_SECRET, collector, PAGE_TOKEN, signedRequest, testEnv, VERIFY_TOKEN, xaiReply } from "./helpers.ts";

describe("webhook verification", () => {
  it("returns the hub challenge when the verify token matches", () => {
    const url = new URL(
      `https://coastal-calm.com/api/messenger/webhook?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=challenge-42`,
    );
    const result = evaluateWebhookGet(url, VERIFY_TOKEN);
    assert.equal(result.ok, true);
    if (result.ok) assert.equal(result.challenge, "challenge-42");
  });

  it("rejects a wrong verify token, the wrong mode, and a missing secret", async () => {
    const wrong = new URL(
      "https://coastal-calm.com/api/messenger/webhook?hub.mode=subscribe&hub.verify_token=wrong-token-value&hub.challenge=1",
    );
    assert.equal(evaluateWebhookGet(wrong, VERIFY_TOKEN).ok, false);

    const mode = new URL(
      `https://coastal-calm.com/api/messenger/webhook?hub.mode=unsubscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=1`,
    );
    assert.equal(evaluateWebhookGet(mode, VERIFY_TOKEN).ok, false);

    const env = testEnv({ META_VERIFY_TOKEN: "" });
    const res = await handleMessenger(
      new Request(`https://coastal-calm.com/api/messenger/webhook?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=99`),
      env,
    );
    assert.equal(res.status, 503);
  });

  it("answers GET with the raw challenge", async () => {
    const res = await handleMessenger(
      new Request(
        `https://coastal-calm.com/api/messenger/webhook?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=884422`,
      ),
      testEnv(),
    );
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "884422");
    assert.match(res.headers.get("Content-Type") || "", /text\/plain/);
  });
});

describe("signature validation", () => {
  it("matches a Node HMAC and rejects a tampered body", async () => {
    const body = JSON.stringify({ object: "page", entry: [] });
    const expected = "sha256=" + createHmac("sha256", APP_SECRET).update(body).digest("hex");
    assert.equal(await computeHubSignature(APP_SECRET, body), expected);
    assert.equal(await isValidHubSignature(APP_SECRET, body, expected), true);
    assert.equal(await isValidHubSignature(APP_SECRET, body, expected.toUpperCase()), true);
    assert.equal(await isValidHubSignature(APP_SECRET, body + " ", expected), false);
    assert.equal(await isValidHubSignature(APP_SECRET, body, null), false);
    assert.equal(timingSafeEqual("abc", "abc"), true);
    assert.equal(timingSafeEqual("abc", "abd"), false);
    assert.equal(timingSafeEqual("abc", "abcd"), false);
  });

  it("rejects a POST with a bad signature before any reply is sent", async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      throw new Error("should not send");
    };
    const bag = collector();
    const res = await handleMessenger(
      new Request("https://coastal-calm.com/api/messenger/webhook", {
        method: "POST",
        headers: { "X-Hub-Signature-256": "sha256=deadbeef" },
        body: JSON.stringify({ object: "page", entry: [] }),
      }),
      testEnv(),
      bag.ctx,
      { fetchImpl },
    );
    await bag.done();
    assert.equal(res.status, 403);
    assert.equal(calls, 0);
    assert.equal(bag.ctx ? true : false, true);
  });

  it("rejects a POST when the app secret is not configured", async () => {
    const res = await handleMessenger(
      new Request("https://coastal-calm.com/api/messenger/webhook", {
        method: "POST",
        body: "{}",
      }),
      testEnv({ META_APP_SECRET: "" }),
    );
    assert.equal(res.status, 503);
  });
});

describe("echo and receipt filtering", () => {
  it("keeps guest text and drops echoes, receipts, and page-authored events", () => {
    const payload = {
      object: "page",
      entry: [
        {
          id: "PAGE",
          messaging: [
            { sender: { id: "PAGE" }, message: { is_echo: true, text: "echo" } },
            { sender: { id: "USER" }, delivery: { mids: ["m1"], watermark: 1 } },
            { sender: { id: "USER" }, read: { watermark: 2 } },
            { sender: { id: "PAGE" }, message: { text: "page said this" } },
            { sender: { id: "USER" }, message: { attachments: [{ type: "image" }] } },
            { sender: { id: "USER" }, message: { text: "  What time is the ferry?  " } },
          ],
        },
      ],
    };
    const inbound = collectInboundTexts(payload);
    assert.deepEqual(inbound, [
      { senderId: "USER", text: ATTACHMENT_MARKER, channel: "page", attachmentOnly: true, attachments: [{ type: "image", url: "" }] },
      { senderId: "USER", text: "What time is the ferry?", channel: "page" },
    ]);
    assert.deepEqual(collectInboundTexts({ object: "whatsapp", entry: [] }), []);
  });

  it("does not reply to an echo or a read receipt", async () => {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      calls.push(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
      return new Response("ok", { status: 200 });
    };
    const raw = JSON.stringify({
      object: "page",
      entry: [
        {
          id: "PAGE",
          messaging: [
            { sender: { id: "PAGE" }, recipient: { id: "USER" }, message: { is_echo: true, text: "Hello" } },
            { sender: { id: "USER" }, read: { watermark: 9 } },
          ],
        },
      ],
    });
    const bag = collector();
    const res = await handleMessenger(
      await signedRequest("https://coastal-calm.com/api/messenger/webhook", APP_SECRET, raw),
      testEnv(),
      bag.ctx,
      { fetchImpl },
    );
    await bag.done();
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "EVENT_RECEIVED");
    assert.deepEqual(calls, []);
  });
});

describe("messenger replies", () => {
  it("sends a scripted handoff for a ferry question without calling xAI", async () => {
    const calls: { url: string; body: string; auth: string }[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const headers = init?.headers as Record<string, string>;
      calls.push({ url, body: String(init?.body || ""), auth: headers.Authorization });
      return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
    };
    const raw = JSON.stringify({
      object: "page",
      entry: [
        {
          id: "PAGE",
          messaging: [{ sender: { id: "GUEST1" }, message: { text: "What time is the ferry?" } }],
        },
      ],
    });
    const bag = collector();
    const res = await handleMessenger(
      await signedRequest("https://coastal-calm.com/api/messenger/webhook", APP_SECRET, raw),
      testEnv(),
      bag.ctx,
      { fetchImpl },
    );
    await bag.done();
    assert.equal(res.status, 200);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, GRAPH_MESSAGES_URL);
    assert.equal(calls[0].auth, `Bearer ${PAGE_TOKEN}`);
    assert.equal(calls[0].url.includes(PAGE_TOKEN), false);
    const sent = JSON.parse(calls[0].body);
    assert.equal(sent.recipient.id, "GUEST1");
    assert.equal(sent.messaging_type, "RESPONSE");
    assert.match(sent.message.text, new RegExp(PHONE.replace("+", "\\+")));
    assert.match(sent.message.text, new RegExp(EMAIL.replace(".", "\\.")));
    assert.equal(calls.some((call) => call.url === XAI_URL), false);
  });

  it("handles an Instagram text and omits the Facebook messaging_type field", async () => {
    const bodies: string[] = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      bodies.push(String(init?.body || ""));
      return new Response("{}", { status: 200 });
    };
    const raw = JSON.stringify({
      object: "instagram",
      entry: [{ id: "IG", messaging: [{ sender: { id: "IGUSER" }, message: { text: "pool hours please" } }] }],
    });
    const bag = collector();
    const res = await handleMessenger(
      await signedRequest("https://coastal-calm.com/api/messenger/webhook", APP_SECRET, raw),
      testEnv(),
      bag.ctx,
      { fetchImpl },
    );
    await bag.done();
    assert.equal(res.status, 200);
    assert.equal(bodies.length, 1);
    const sent = JSON.parse(bodies[0]);
    assert.equal(sent.recipient.id, "IGUSER");
    assert.equal("messaging_type" in sent, false);
    assert.match(sent.message.text, /pool or jacuzzi hours/i);
  });

  it("splits a long model reply into 2000 character Graph messages", async () => {
    const long = `${"Calm water. ".repeat(40)}${"A".repeat(4300)}`;
    const texts: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === XAI_URL) return xaiReply(long);
      texts.push(JSON.parse(String(init?.body)).message.text);
      return new Response("{}", { status: 200 });
    };
    const raw = JSON.stringify({
      object: "page",
      entry: [{ id: "PAGE", messaging: [{ sender: { id: "GUEST2" }, message: { text: "Tell me about the sea breeze." } }] }],
    });
    const bag = collector();
    await handleMessenger(
      await signedRequest("https://coastal-calm.com/api/messenger/webhook", APP_SECRET, raw),
      testEnv(),
      bag.ctx,
      { fetchImpl },
    );
    await bag.done();
    assert.ok(texts.length >= 2);
    for (const text of texts) assert.ok(text.length <= 2000, `chunk length ${text.length}`);
    assert.match(texts[0], /Calm water/);
  });
});

describe("splitMessengerText", () => {
  it("keeps short text intact and breaks long text on a sentence", () => {
    assert.deepEqual(splitMessengerText("Hello guest."), ["Hello guest."]);
    const sentence = "The resort is on Mahaba Road in Poro. ";
    const text = sentence.repeat(80);
    const parts = splitMessengerText(text);
    assert.ok(parts.length > 1);
    for (const part of parts) {
      assert.ok(part.length <= 2000);
      assert.ok(part.endsWith(".") || part === parts[parts.length - 1]);
    }
    assert.ok(parts.join(" ").includes("Mahaba Road"));
  });
});
