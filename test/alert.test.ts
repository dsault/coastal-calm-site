import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isTestConversation, maybeSendAttentionAlert } from "../src/alert.ts";
import { logExchange } from "../src/chatlog.ts";
import { routeRequest } from "../src/index.ts";
import type { EmailSender } from "../src/types.ts";
import { memoryD1 } from "./d1.ts";
import { allowAll, testEnv } from "./helpers.ts";

interface Sent {
  to: string;
  from: { email: string };
  subject: string;
  text: string;
}

function recorder(failFor: string[] = []) {
  const sent: Sent[] = [];
  const email: EmailSender = {
    async send(message) {
      const m = message as unknown as Sent;
      if (failFor.includes(String(m.to))) throw Object.assign(new Error("not verified"), { code: "E_RECIPIENT_NOT_ALLOWED" });
      sent.push(m);
      return {};
    },
  };
  return { sent, email };
}

async function save(db: ReturnType<typeof memoryD1>, id: string, text: string, reply: string, at: Date, flagged = true, reason = "reservation-request") {
  await logExchange(db, {
    conversationId: id,
    channel: id.startsWith("web:") ? "web" : "messenger",
    userText: text,
    botReply: reply,
    needsAttention: flagged,
    attentionReason: flagged ? reason : undefined,
    at,
  });
}

const PASSWORD = "test-admin-password-123";

describe("attention alert emails", () => {
  it("emails Don and Dina separately with channel, Manila time, message, reason, context and link", async () => {
    const db = memoryD1();
    const { sent, email } = recorder();
    const at = new Date("2026-12-20T05:04:00.000Z");
    await save(db, "messenger:123", "Please send qr code for payment", "You can book on our booking site.", at);
    const result = await maybeSendAttentionAlert(testEnv({ DB: db, EMAIL: email }), {
      conversationId: "messenger:123",
      channel: "messenger",
      displayName: "Guest A",
      userText: "Please send qr code for payment",
      botReply: "You can book on our booking site.",
      needsAttention: true,
      attentionReason: "reservation-request",
      at,
    });
    assert.equal(result.sent, true);
    assert.deepEqual(sent.map((m) => m.to), ["dsault@woodstone.ca", "dhia_luchavez@yahoo.com"]);
    assert.equal(sent[0].from.email, "chatbot@coastal-calm.com");
    assert.match(sent[0].subject, /needs attention/);
    assert.match(sent[0].text, /Facebook Messenger/);
    assert.match(sent[0].text, /1:04 pm \(Asia\/Manila\)/i);
    assert.match(sent[0].text, /Please send qr code for payment/);
    assert.match(sent[0].text, /Reservation or booking request/);
    assert.match(sent[0].text, /Recent conversation:/);
    assert.match(sent[0].text, /admin\/chats\/view\?id=messenger%3A123/);
  });

  it("still emails Don when sending to Dina fails", async () => {
    const db = memoryD1();
    const { sent, email } = recorder(["dhia_luchavez@yahoo.com"]);
    const at = new Date("2026-12-20T05:04:00.000Z");
    await save(db, "messenger:124", "pa reserve me", "Rates...", at);
    const result = await maybeSendAttentionAlert(testEnv({ DB: db, EMAIL: email }), {
      conversationId: "messenger:124", channel: "messenger", userText: "pa reserve me", botReply: "Rates...",
      needsAttention: true, attentionReason: "reservation-request", at,
    });
    assert.equal(result.sent, true);
    assert.deepEqual(result.delivered, ["dsault@woodstone.ca"]);
    assert.deepEqual(result.failed, ["dhia_luchavez@yahoo.com"]);
    assert.deepEqual(sent.map((m) => m.to), ["dsault@woodstone.ca"]);
  });

  it("throttles back-to-back messages, resends for a new reason, and resends after 30 quiet minutes", async () => {
    const db = memoryD1();
    const { sent, email } = recorder();
    const env = testEnv({ DB: db, EMAIL: email });
    const t0 = new Date("2026-12-20T05:00:00.000Z");
    const fire = async (at: Date, reason: string) => {
      await save(db, "messenger:125", "msg " + reason, "reply", at, true, reason);
      return maybeSendAttentionAlert(env, {
        conversationId: "messenger:125", channel: "messenger", userText: "msg " + reason, botReply: "reply",
        needsAttention: true, attentionReason: reason, at,
      });
    };
    assert.equal((await fire(t0, "reservation-request")).sent, true);
    assert.equal((await fire(new Date(t0.getTime() + 2 * 60_000), "reservation-request")).reason, "throttled");
    assert.equal((await fire(new Date(t0.getTime() + 5 * 60_000), "payment-confirm")).sent, true);
    // An earlier reason coming back within 30 minutes of the last alert is not new.
    assert.equal((await fire(new Date(t0.getTime() + 8 * 60_000), "reservation-request")).reason, "throttled");
    assert.equal((await fire(new Date(t0.getTime() + 20 * 60_000), "reservation-request")).reason, "throttled");
    assert.equal((await fire(new Date(t0.getTime() + 36 * 60_000), "reservation-request")).sent, true);
    assert.equal(sent.length, 6);
  });

  it("does not email for unflagged messages or internal test conversations", async () => {
    const db = memoryD1();
    const { sent, email } = recorder();
    const env = testEnv({ DB: db, EMAIL: email });
    const at = new Date();
    await save(db, "messenger:126", "hello", "hi", at, false);
    const plain = await maybeSendAttentionAlert(env, { conversationId: "messenger:126", channel: "messenger", userText: "hello", botReply: "hi", needsAttention: false, at });
    assert.equal(plain.sent, false);
    for (const id of ["web:sunny-fireworks-test-ff01bbf4", "web:holiday-check-dec16-a", "web:test-123", "web:sunny-1"]) {
      await save(db, id, "pa reserve me", "reply", at);
      const r = await maybeSendAttentionAlert(env, { conversationId: id, channel: "web", userText: "pa reserve me", botReply: "reply", needsAttention: true, attentionReason: "reservation-request", at });
      assert.equal(r.reason, "test conversation", id);
    }
    assert.equal(sent.length, 0);
    assert.equal(isTestConversation("web:5613ecc8-3508-413e-a82e-1e707c1f02a8"), false);
    assert.equal(isTestConversation("messenger:29693156233640004"), false);
  });

  it("lets a later message retry when every alert email failed", async () => {
    const db = memoryD1();
    const bad = recorder(["dsault@woodstone.ca", "dhia_luchavez@yahoo.com"]);
    const at = new Date("2026-12-20T05:00:00.000Z");
    await save(db, "messenger:127", "pa reserve me", "reply", at);
    const input = { conversationId: "messenger:127", channel: "messenger" as const, userText: "pa reserve me", botReply: "reply", needsAttention: true, attentionReason: "reservation-request", at };
    assert.equal((await maybeSendAttentionAlert(testEnv({ DB: db, EMAIL: bad.email }), input)).sent, false);
    const good = recorder();
    const later = { ...input, at: new Date(at.getTime() + 60_000) };
    assert.equal((await maybeSendAttentionAlert(testEnv({ DB: db, EMAIL: good.email }), later)).sent, true);
  });

  it("website chat still answers the guest when every alert email fails", async () => {
    const db = memoryD1();
    const attempts: string[] = [];
    const email: EmailSender = { async send(m) { attempts.push(String((m as { to: unknown }).to)); throw new Error("down"); } };
    const res = await routeRequest(
      new Request("https://coastal-calm.com/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://coastal-calm.com" },
        body: JSON.stringify({ messages: [{ role: "user", content: "pa reserve me standard with balcony from December 26 to 30" }], sessionId: "guest-abc-1" }),
      }),
      testEnv({ XAI_API_KEY: "", DB: db, EMAIL: email }),
      undefined,
      { allowRequest: allowAll() },
    );
    assert.equal(res.status, 503);
    const body = (await res.json()) as { reply: string };
    assert.ok(body.reply.length > 0);
    assert.deepEqual(attempts, ["dsault@woodstone.ca", "dhia_luchavez@yahoo.com"]);
  });

  it("test alert endpoint needs the admin password and sends only to Don", async () => {
    const { sent, email } = recorder();
    const env = testEnv({ EMAIL: email, ADMIN_PASSWORD: PASSWORD });
    const noAuth = await routeRequest(new Request("https://coastal-calm.com/admin/chats/test-alert", { method: "POST" }), env);
    assert.equal(noAuth.status, 401);
    const get = await routeRequest(new Request("https://coastal-calm.com/admin/chats/test-alert"), env);
    assert.equal(get.status, 405);
    const ok = await routeRequest(
      new Request("https://coastal-calm.com/admin/chats/test-alert", { method: "POST", headers: { Authorization: "Basic " + btoa("don:" + PASSWORD) } }),
      env,
    );
    assert.equal(ok.status, 200);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, "dsault@woodstone.ca");
    assert.match(sent[0].subject, /^TEST - /);
  });
});
