import { maybeSendAttentionAlert } from "./alert.ts";
import { loadRecentHistory, logExchange } from "./chatlog.ts";
import { forwardAttachments, senderName, type InboundAttachment } from "./forward.ts";
import { isConfiguredSecret } from "./http.ts";
import { ATTACHMENT_MARKER, detectAttention } from "./handoff.ts";
import { DECEMBER_CARD_URL, MESSENGER_TEXT_LIMIT, asksAboutDecemberRates, isDecemberSpecialActive } from "./knowledge.ts";
import { createGuestReply } from "./reply.ts";
import type { Env, FetchDeps, WaitUntilCtx } from "./types.ts";

export const GRAPH_MESSAGES_URL = "https://graph.facebook.com/v21.0/me/messages";

export interface InboundText {
  senderId: string;
  text: string;
  channel: "page" | "instagram";
  /** Set when the guest sent a file or image with no text. */
  attachmentOnly?: boolean;
  /** Files or photos that came with the message (stickers are not included). */
  attachments?: InboundAttachment[];
}

export function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const aa = enc.encode(a);
  const bb = enc.encode(b);
  const len = Math.max(aa.length, bb.length, 1);
  let out = aa.length === bb.length ? 0 : 1;
  for (let i = 0; i < len; i++) {
    const av = i < aa.length ? aa[i] : 0;
    const bv = i < bb.length ? bb[i] : 0;
    out |= av ^ bv;
  }
  return out === 0;
}

export async function computeHubSignature(appSecret: string, rawBody: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(appSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody));
  const hex = [...new Uint8Array(mac)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `sha256=${hex}`;
}

export async function isValidHubSignature(appSecret: string, rawBody: string, header: string | null): Promise<boolean> {
  if (!appSecret || !header) return false;
  const expected = await computeHubSignature(appSecret, rawBody);
  return timingSafeEqual(expected.toLowerCase(), header.trim().toLowerCase());
}

export function evaluateWebhookGet(url: URL, verifyToken: string | undefined): { ok: true; challenge: string } | { ok: false; status: number } {
  if (!isConfiguredSecret(verifyToken)) return { ok: false, status: 503 };
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  if (mode !== "subscribe" || !token || !challenge) return { ok: false, status: 403 };
  if (challenge.length > 256) return { ok: false, status: 400 };
  if (!timingSafeEqual(token, verifyToken.trim())) return { ok: false, status: 403 };
  return { ok: true, challenge };
}

export function shouldIgnoreMessagingEvent(event: unknown, entryId?: string): boolean {
  if (!event || typeof event !== "object") return true;
  const record = event as Record<string, unknown>;
  if ("delivery" in record || "read" in record) return true;
  const message = record.message;
  if (!message || typeof message !== "object") return true;
  const msg = message as Record<string, unknown>;
  if (msg.is_echo === true || msg.is_echo === 1 || msg.is_echo === "true") return true;
  const hasText = typeof msg.text === "string" && Boolean(msg.text.trim());
  if (!hasText && !hasFileOrImageAttachment(msg)) return true;
  const sender = record.sender;
  if (!sender || typeof sender !== "object") return true;
  const senderId = (sender as { id?: unknown }).id;
  if (typeof senderId !== "string" || !senderId.trim()) return true;
  if (entryId && senderId === entryId) return true;
  return false;
}

/** True when the message carries a file or image attachment (stickers and reactions are not counted). */
export function hasFileOrImageAttachment(message: unknown): boolean {
  if (!message || typeof message !== "object") return false;
  const attachments = (message as { attachments?: unknown }).attachments;
  if (!Array.isArray(attachments)) return false;
  return attachments.some((attachment) => {
    if (!attachment || typeof attachment !== "object") return false;
    const type = (attachment as { type?: unknown }).type;
    if (type === "file") return true;
    if (type !== "image") return false;
    const payload = (attachment as { payload?: unknown }).payload;
    const sticker = payload && typeof payload === "object" ? (payload as { sticker_id?: unknown }).sticker_id : undefined;
    return sticker === undefined || sticker === null;
  });
}

/** Files and photos in a message, with their download links. Stickers are skipped. */
export function readAttachments(message: unknown): InboundAttachment[] {
  if (!message || typeof message !== "object") return [];
  const attachments = (message as { attachments?: unknown }).attachments;
  if (!Array.isArray(attachments)) return [];
  const out: InboundAttachment[] = [];
  for (const attachment of attachments) {
    if (!attachment || typeof attachment !== "object") continue;
    const type = (attachment as { type?: unknown }).type;
    if (type !== "file" && type !== "image") continue;
    const payload = (attachment as { payload?: unknown }).payload;
    const record = payload && typeof payload === "object" ? (payload as { sticker_id?: unknown; url?: unknown }) : {};
    if (record.sticker_id !== undefined && record.sticker_id !== null) continue;
    out.push({ type, url: typeof record.url === "string" ? record.url : "" });
  }
  return out;
}

export function collectInboundTexts(payload: unknown): InboundText[] {
  if (!payload || typeof payload !== "object") return [];
  const object = (payload as { object?: unknown }).object;
  if (object !== "page" && object !== "instagram") return [];
  const channel = object;
  const entries = (payload as { entry?: unknown }).entry;
  if (!Array.isArray(entries)) return [];
  const inbound: InboundText[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    const entryId = typeof (entry as { id?: unknown }).id === "string" ? (entry as { id: string }).id : undefined;
    const messaging = (entry as { messaging?: unknown }).messaging;
    if (!Array.isArray(messaging)) continue;
    for (const event of messaging) {
      if (shouldIgnoreMessagingEvent(event, entryId)) continue;
      const record = event as { sender: { id: string }; message: { text?: unknown } };
      const rawText = typeof record.message.text === "string" ? record.message.text.trim() : "";
      const attachmentOnly = !rawText && hasFileOrImageAttachment(record.message);
      const files = readAttachments(record.message);
      inbound.push({
        senderId: record.sender.id,
        text: attachmentOnly ? ATTACHMENT_MARKER : rawText,
        channel,
        ...(attachmentOnly ? { attachmentOnly: true } : {}),
        ...(files.length ? { attachments: files } : {}),
      });
    }
  }
  return inbound;
}

export function splitMessengerText(text: string, limit = MESSENGER_TEXT_LIMIT): string[] {
  const clean = text.replace(/\r\n/g, "\n").trim();
  if (!clean) return [];
  if (clean.length <= limit) return [clean];

  const parts: string[] = [];
  let rest = clean;
  while (rest.length > limit) {
    const window = rest.slice(0, limit);
    let cut = window.lastIndexOf("\n\n");
    if (cut < Math.floor(limit * 0.5)) cut = window.lastIndexOf("\n");
    if (cut < Math.floor(limit * 0.5)) cut = window.lastIndexOf(". ");
    if (cut < Math.floor(limit * 0.5)) cut = window.lastIndexOf(" ");
    if (cut < 1) cut = limit;
    else if (window[cut] === ".") cut += 1;

    let piece = rest.slice(0, cut).trim();
    if (!piece) {
      piece = rest.slice(0, limit);
      rest = rest.slice(limit).trim();
    } else {
      rest = rest.slice(cut).trim();
    }
    if (piece.length > limit) piece = piece.slice(0, limit);
    parts.push(piece);
  }
  if (rest) parts.push(rest.length > limit ? rest.slice(0, limit) : rest);
  return parts.filter(Boolean);
}

export async function sendMessengerTexts(
  token: string,
  inbound: InboundText,
  texts: string[],
  fetchImpl: typeof fetch,
): Promise<void> {
  for (const text of texts) {
    const message: Record<string, unknown> = {
      recipient: { id: inbound.senderId },
      message: { text },
    };
    if (inbound.channel === "page") message.messaging_type = "RESPONSE";
    const res = await fetchImpl(GRAPH_MESSAGES_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(message),
    });
    if (!res.ok) {
      console.error("graph send failed", res.status);
      return;
    }
  }
}

/** Sends one image attachment by public URL. A failure is logged and does not block the text reply already sent. */
export async function sendMessengerImage(
  token: string,
  inbound: InboundText,
  imageUrl: string,
  fetchImpl: typeof fetch,
): Promise<void> {
  const message: Record<string, unknown> = {
    recipient: { id: inbound.senderId },
    message: { attachment: { type: "image", payload: { url: imageUrl, is_reusable: true } } },
  };
  if (inbound.channel === "page") message.messaging_type = "RESPONSE";
  try {
    const res = await fetchImpl(GRAPH_MESSAGES_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(message),
    });
    if (!res.ok) console.error("graph image send failed", res.status);
  } catch (error) {
    console.error("graph image send failed", error instanceof Error ? error.message : "error");
  }
}

export async function deliverInbound(
  env: Env,
  inbound: InboundText[],
  fetchImpl: typeof fetch,
  now: () => Date = () => new Date(),
): Promise<void> {
  const canReply = isConfiguredSecret(env.META_PAGE_ACCESS_TOKEN);
  if (!canReply) console.error("messenger reply skipped: META_PAGE_ACCESS_TOKEN missing");
  const token = canReply ? (env.META_PAGE_ACCESS_TOKEN as string).trim() : "";
  for (const item of inbound) {
    const at = now();
    const channel = item.channel === "instagram" ? "instagram" : "messenger";
    const conversationId = `${channel}:${item.senderId}`;
    let reply = "";
    let handoff = false;
    let priorAssistant = "";
    if (canReply) {
      try {
        const history = item.attachmentOnly ? [] : await loadRecentHistory(env.DB, conversationId, 10, at);
        priorAssistant = history
          .filter((m) => m.role === "assistant")
          .map((m) => m.content)
          .join("\n");
        const result = await createGuestReply(env, [...history, { role: "user", content: item.text }], { fetchImpl, now });
        reply = result.reply;
        handoff = result.handoff;
        const parts = splitMessengerText(result.reply);
        await sendMessengerTexts(token, item, parts, fetchImpl);
        if (!item.attachmentOnly && isDecemberSpecialActive() && asksAboutDecemberRates(item.text)) {
          await sendMessengerImage(token, item, DECEMBER_CARD_URL, fetchImpl);
        }
      } catch (error) {
        console.error("messenger reply failed", error instanceof Error ? error.message : "error");
      }
    }
    const files = item.attachments ?? [];
    let name: string | undefined;
    if (env.DB || files.length) name = await senderName(env, { channel: item.channel, senderId: item.senderId }, fetchImpl);
    if (reply || files.length) {
      const attention = detectAttention(item.text, reply, handoff, files.length > 0, priorAssistant);
      const userText = item.attachmentOnly ? "(file or photo, no text)" : item.text;
      const logged = await logExchange(env.DB, {
        conversationId,
        channel,
        participant: item.senderId,
        displayName: name,
        userText,
        userAttachments: files.map((file) => ({ type: file.type })),
        botReply: reply || "(no reply sent)",
        needsAttention: attention.needsAttention,
        attentionReason: attention.reason,
        at,
      });
      if (logged && attention.needsAttention) {
        await maybeSendAttentionAlert(env, {
          conversationId,
          channel,
          displayName: name,
          userText,
          botReply: reply,
          needsAttention: attention.needsAttention,
          attentionReason: attention.reason,
          at,
        });
      }
    }
    if (files.length) {
      const result = await forwardAttachments(
        env,
        { channel: item.channel, senderId: item.senderId, text: item.attachmentOnly ? "" : item.text, attachments: files, at },
        fetchImpl,
        name,
        env.DB ? `https://coastal-calm.com/admin/chats/view?id=${encodeURIComponent(conversationId)}` : undefined,
      );
      if (!result.sent) console.error("attachment not emailed", result.reason ?? "unknown");
    }
  }
}

export async function handleMessenger(request: Request, env: Env, ctx?: WaitUntilCtx, deps?: FetchDeps): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "GET") {
    const result = evaluateWebhookGet(url, env.META_VERIFY_TOKEN);
    if (!result.ok) {
      const message = result.status === 503 ? "Messenger is not configured" : "Forbidden";
      return new Response(message, { status: result.status, headers: { "Cache-Control": "no-store" } });
    }
    return new Response(result.challenge, {
      status: 200,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  if (!isConfiguredSecret(env.META_APP_SECRET)) {
    return new Response("Messenger is not configured", { status: 503 });
  }

  const raw = await request.text();
  const valid = await isValidHubSignature(env.META_APP_SECRET.trim(), raw, request.headers.get("X-Hub-Signature-256"));
  if (!valid) return new Response("Invalid signature", { status: 403 });

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }

  const inbound = collectInboundTexts(payload);
  const fetchImpl = deps?.fetchImpl ?? fetch;
  const work = deliverInbound(env, inbound, fetchImpl, deps?.now);
  if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(work);
  else await work;

  return new Response("EVENT_RECEIVED", {
    status: 200,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
