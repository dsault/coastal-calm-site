import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { handleAdmin, isAuthorized, manilaDayRange } from "../src/admin.ts";
import { logExchange, sanitizePageUrl } from "../src/chatlog.ts";
import { handleChat } from "../src/chat.ts";
import { forwardAttachments, isAllowedAttachmentUrl, recipientsFrom } from "../src/forward.ts";
import { routeRequest } from "../src/index.ts";
import { computeHubSignature } from "../src/messenger.ts";
import type { EmailSender } from "../src/types.ts";
import { memoryD1 } from "./d1.ts";
import { allowAll, APP_SECRET, testEnv } from "./helpers.ts";

const PASSWORD = "test-admin-password-123";

function basic(password: string): HeadersInit {
  return { Authorization: "Basic " + btoa("don:" + password) };
}

function postChat(body: unknown, headers: HeadersInit = {}): Request {
  return new Request("https://coastal-calm.com/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

describe("website chat history", () => {
  it("saves the guest message, the bot reply, the session id and the page, without any IP address", async () => {
    const db = memoryD1();
    const res = await handleChat(
      postChat(
        { messages: [{ role: "user", content: "What time is the ferry?" }], sessionId: "sess-abc", page: "https://coastal-calm.com/rooms.html?x=1#top" },
        { "CF-Connecting-IP": "203.0.113.9" },
      ),
      testEnv({ XAI_API_KEY: "", DB: db }),
      { allowRequest: allowAll(), now: () => new Date("2026-12-10T06:00:00.000Z") },
    );
    assert.equal(res.status, 200);
    const conv = db.raw.prepare("SELECT * FROM conversations").all() as Array<Record<string, unknown>>;
    assert.equal(conv.length, 1);
    assert.equal(conv[0].id, "web:sess-abc");
    assert.equal(conv[0].channel, "web");
    assert.equal(conv[0].page_url, "https://coastal-calm.com/rooms.html");
    assert.equal(conv[0].message_count, 2);
    const msgs = db.raw.prepare("SELECT role, content, created_at FROM messages ORDER BY id").all() as Array<Record<string, string>>;
    assert.deepEqual(msgs.map((m) => m.role), ["user", "assistant"]);
    assert.equal(msgs[0].content, "What time is the ferry?");
    assert.match(msgs[1].content, /ferry/i);
    assert.equal(msgs[0].created_at, "2026-12-10T06:00:00.000Z");
    const everything = JSON.stringify([conv, msgs]);
    assert.equal(everything.includes("203.0.113.9"), false);
  });

  it("appends to the same conversation and falls back to the Referer page", async () => {
    const db = memoryD1();
    const env = testEnv({ XAI_API_KEY: "", DB: db });
    for (const text of ["What time is the ferry?", "Is the pool open?"]) {
      await handleChat(postChat({ messages: [{ role: "user", content: text }], sessionId: "s1" }, { Referer: "https://coastal-calm.com/booking.html?a=b" }), env, {
        allowRequest: allowAll(),
      });
    }
    const conv = db.raw.prepare("SELECT message_count, page_url FROM conversations").all() as Array<Record<string, unknown>>;
    assert.equal(conv.length, 1);
    assert.equal(conv[0].message_count, 4);
    assert.equal(conv[0].page_url, "https://coastal-calm.com/booking.html");
  });

  it("still answers the guest when the database fails or is missing", async () => {
    const broken = { prepare: () => { throw new Error("D1 down"); }, batch: async () => [] };
    const res = await handleChat(postChat({ messages: [{ role: "user", content: "What time is the ferry?" }], sessionId: "s2" }), testEnv({ XAI_API_KEY: "", DB: broken as never }), { allowRequest: allowAll() });
    assert.equal(res.status, 200);
    assert.equal(await logExchange(undefined, { conversationId: "x", channel: "web", userText: "a", botReply: "b", at: new Date() }), false);
  });

  it("only keeps page paths on the resort site", () => {
    assert.equal(sanitizePageUrl("https://coastal-calm.com/policies.html?x=1"), "https://coastal-calm.com/policies.html");
    assert.equal(sanitizePageUrl("https://evil.example/page"), undefined);
    assert.equal(sanitizePageUrl("not a url"), undefined);
  });
});

describe("Messenger history and attachment email", () => {
  function webhook(body: unknown): Promise<Request> {
    const raw = JSON.stringify(body);
    return computeHubSignature(APP_SECRET, raw).then(
      (sig) => new Request("https://coastal-calm.com/api/messenger/webhook", { method: "POST", headers: { "X-Hub-Signature-256": sig }, body: raw }),
    );
  }

  function recorder() {
    const sent: Array<Record<string, unknown>> = [];
    const email: EmailSender = {
      async send(message) {
        sent.push(message as unknown as Record<string, unknown>);
        return { messageId: "m1" };
      },
    };
    return { sent, email };
  }

  const fetchImpl: typeof fetch = async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith("https://graph.facebook.com/v21.0/USER1?fields=")) return new Response(JSON.stringify({ name: "Maria Santos" }), { status: 200 });
    if (url.includes("graph.facebook.com/v21.0/me/messages")) return new Response("{}", { status: 200 });
    if (url === "https://scontent.xx.fbcdn.net/v/resume.pdf") return new Response(new Uint8Array([37, 80, 68, 70]), { status: 200, headers: { "content-type": "application/pdf" } });
    if (url === "https://scontent.xx.fbcdn.net/v/pay.jpg") return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "image/jpeg" } });
    return new Response("nope", { status: 404 });
  };

  it("saves a text conversation tagged by channel", async () => {
    const db = memoryD1();
    const res = await routeRequest(
      await webhook({ object: "instagram", entry: [{ id: "IG", messaging: [{ sender: { id: "USER1" }, message: { text: "What time is the ferry?" } }] }] }),
      testEnv({ DB: db }),
      undefined,
      { fetchImpl, now: () => new Date("2026-12-10T07:00:00.000Z") },
    );
    assert.equal(res.status, 200);
    const conv = db.raw.prepare("SELECT id, channel, participant, display_name FROM conversations").all() as Array<Record<string, unknown>>;
    assert.deepEqual(JSON.parse(JSON.stringify(conv)), [{ id: "instagram:USER1", channel: "instagram", participant: "USER1", display_name: "Maria Santos" }]);
    const msgs = db.raw.prepare("SELECT role FROM messages ORDER BY id").all() as Array<Record<string, string>>;
    assert.equal(msgs.length, 2);
  });

  it("emails a file with the sender name, channel and Manila time, and keeps the neutral guest reply", async () => {
    const db = memoryD1();
    const { sent, email } = recorder();
    const graphBodies: string[] = [];
    const spy: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/me/messages")) graphBodies.push(String(init?.body ?? ""));
      return fetchImpl(input, init);
    };
    await routeRequest(
      await webhook({
        object: "page",
        entry: [
          {
            id: "PAGE",
            messaging: [
              {
                sender: { id: "USER1" },
                message: {
                  attachments: [
                    { type: "file", payload: { url: "https://scontent.xx.fbcdn.net/v/resume.pdf" } },
                    { type: "image", payload: { url: "https://scontent.xx.fbcdn.net/v/pay.jpg" } },
                    { type: "image", payload: { url: "https://scontent.xx.fbcdn.net/v/sticker.png", sticker_id: 123 } },
                  ],
                },
              },
            ],
          },
        ],
      }),
      testEnv({ DB: db, EMAIL: email }),
      undefined,
      { fetchImpl: spy, now: () => new Date("2026-12-10T07:00:00.000Z") },
    );
    // One attachment email, plus one attention alert each to Don and Dina (a guest file is flagged).
    assert.equal(sent.length, 3);
    const alerts = sent.slice(0, 2) as Array<{ to: string; subject: string }>;
    assert.deepEqual(alerts.map((m) => m.to), ["dsault@woodstone.ca", "dhia_luchavez@yahoo.com"]);
    assert.match(alerts[0].subject, /needs attention/);
    const mail = sent[2] as { to: string; from: { email: string }; subject: string; text: string; attachments: Array<{ filename: string; type: string }> };
    assert.equal(mail.to, "info@coastal-calm.com");
    assert.equal(mail.from.email, "chatbot@coastal-calm.com");
    assert.match(mail.subject, /Maria Santos/);
    assert.match(mail.subject, /Facebook Messenger/);
    assert.match(mail.text, /3:00 pm \(Asia\/Manila\)/i);
    assert.equal(mail.attachments.length, 2);
    assert.deepEqual(mail.attachments.map((a) => a.type), ["application/pdf", "image/jpeg"]);
    assert.match(mail.text, /admin\/chats\/view\?id=messenger%3AUSER1/);
    assert.equal(graphBodies.length, 1);
    assert.match(graphBodies[0], /we received your file/);
    const files = db.raw.prepare("SELECT attachments FROM messages WHERE role = 'user'").all() as Array<Record<string, string>>;
    assert.equal(files[0].attachments, JSON.stringify([{ type: "file" }, { type: "image" }]));
  });

  it("tries the next recipient, and a failing email never stops the reply", async () => {
    const calls: string[] = [];
    const email: EmailSender = {
      async send(message) {
        const to = String((message as { to: unknown }).to);
        calls.push(to);
        if (to === "info@coastal-calm.com") throw Object.assign(new Error("not allowed"), { code: "E_RECIPIENT_PLAN_RESTRICTED" });
        return {};
      },
    };
    const info = { channel: "page" as const, senderId: "USER1", text: "", attachments: [{ type: "file", url: "https://scontent.xx.fbcdn.net/v/resume.pdf" }], at: new Date() };
    const ok = await forwardAttachments(testEnv({ EMAIL: email, ATTACHMENT_EMAIL_TO: "info@coastal-calm.com, owner@example.com" }), info, fetchImpl);
    assert.deepEqual(calls, ["info@coastal-calm.com", "owner@example.com"]);
    assert.equal(ok.sent, true);
    const bad = await forwardAttachments(testEnv({ EMAIL: { send: async () => { throw new Error("down"); } } }), info, fetchImpl);
    assert.equal(bad.sent, false);
    assert.equal((await forwardAttachments(testEnv(), info, fetchImpl)).sent, false);
  });

  it("lists a file as a link when it cannot be downloaded and rejects untrusted hosts", async () => {
    const { sent, email } = recorder();
    const info = {
      channel: "instagram" as const,
      senderId: "U9",
      text: "my cv",
      attachments: [
        { type: "file", url: "https://scontent.xx.fbcdn.net/v/missing.pdf" },
        { type: "file", url: "https://evil.example/a.pdf" },
      ],
      at: new Date("2026-12-10T07:00:00.000Z"),
    };
    const result = await forwardAttachments(testEnv({ EMAIL: email }), info, fetchImpl);
    assert.equal(result.sent, true);
    const mail = sent[0] as { text: string; attachments: unknown[] };
    assert.equal(mail.attachments.length, 0);
    assert.match(mail.text, /Link: https:\/\/scontent\.xx\.fbcdn\.net\/v\/missing\.pdf/);
    assert.match(mail.text, /not trusted/);
    assert.match(mail.text, /Message: my cv/);
    assert.equal(isAllowedAttachmentUrl("http://scontent.xx.fbcdn.net/a"), false);
    assert.deepEqual(recipientsFrom(testEnv({ ATTACHMENT_EMAIL_TO: "bad, a@b.co" })), ["a@b.co"]);
  });
});

describe("admin chat viewer", () => {
  async function seeded() {
    const db = memoryD1();
    await logExchange(db, { conversationId: "web:a", channel: "web", pageUrl: "https://coastal-calm.com/rooms.html", userText: "Hello <b>there</b>", botReply: "Hi! & welcome", at: new Date("2026-12-10T15:59:00.000Z") });
    await logExchange(db, { conversationId: "messenger:u1", channel: "messenger", participant: "u1", displayName: "Maria Santos", userText: "Pila ang kwarto?", botReply: "Palihug tan-awa", at: new Date("2026-12-10T16:30:00.000Z") });
    return db;
  }
  const env = (db: unknown) => testEnv({ ADMIN_PASSWORD: PASSWORD, DB: db as never });
  const get = (path: string, headers: HeadersInit = basic(PASSWORD)) => new Request("https://coastal-calm.com" + path, { headers });

  it("is closed without the secret, and asks for a password otherwise", async () => {
    assert.equal((await handleAdmin(get("/admin/chats"), testEnv())).status, 503);
    const denied = await handleAdmin(get("/admin/chats", {}), env(await seeded()));
    assert.equal(denied.status, 401);
    assert.match(denied.headers.get("WWW-Authenticate") ?? "", /Basic/);
    assert.equal((await handleAdmin(get("/admin/chats", basic("wrong-password-123456")), env(await seeded()))).status, 401);
    assert.equal(isAuthorized(get("/", basic(PASSWORD)), PASSWORD), true);
    assert.equal(isAuthorized(get("/", basic(PASSWORD)), "short"), false);
  });

  it("lists newest first with Manila dates and a day filter, and escapes text", async () => {
    const db = await seeded();
    const res = await handleAdmin(get("/admin/chats"), env(db));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    assert.match(res.headers.get("X-Robots-Tag") ?? "", /noindex/);
    const html = await res.text();
    assert.ok(html.indexOf("Maria Santos") < html.indexOf("Website visitor"), "newest first");
    // 16:30 UTC on 10 Dec is 12:30 AM on 11 Dec in Manila, 15:59 UTC is 11:59 PM on 10 Dec.
    assert.match(html, /Friday, December 11, 2026/);
    assert.match(html, /Thursday, December 10, 2026/);
    assert.equal(html.includes("<b>there</b>"), false);
    assert.match(html, /Hello &lt;b&gt;there&lt;\/b&gt;/);
    const day = await (await handleAdmin(get("/admin/chats?date=2026-12-10"), env(db))).text();
    assert.match(day, /Website visitor/);
    assert.equal(day.includes("Maria Santos"), false);
    const chan = await (await handleAdmin(get("/admin/chats?channel=messenger"), env(db))).text();
    assert.equal(chan.includes("Website visitor"), false);
    assert.deepEqual(manilaDayRange("2026-12-10"), { start: "2026-12-09T16:00:00.000Z", end: "2026-12-10T16:00:00.000Z" });
    assert.equal(manilaDayRange("nope"), null);
  });

  it("shows the full conversation with Manila times", async () => {
    const db = await seeded();
    const html = await (await handleAdmin(get("/admin/chats/view?id=web%3Aa"), env(db))).text();
    assert.match(html, /Hello &lt;b&gt;there&lt;\/b&gt;/);
    assert.match(html, /Hi! &amp; welcome/);
    assert.match(html, /11:59 pm/i);
    assert.match(html, /rooms\.html/);
    assert.equal((await handleAdmin(get("/admin/chats/view?id=missing"), env(db))).status, 404);
    assert.equal((await handleAdmin(new Request("https://coastal-calm.com/admin/chats", { method: "POST", headers: basic(PASSWORD) }), env(db))).status, 405);
  });

  it("is reached through the router and not served from static assets", async () => {
    const res = await routeRequest(get("/admin/chats", {}), env(await seeded()));
    assert.equal(res.status, 401);
  });
});
