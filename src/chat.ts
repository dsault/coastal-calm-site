import {
  clientKey,
  defaultAllowRequest,
  isAllowedOrigin,
  jsonResponse,
  LIMITS,
  parseChatPayload,
  tooManyMessage,
  corsHeaders,
} from "./http.ts";
import { maybeSendAttentionAlert } from "./alert.ts";
import { logExchange, sanitizePageUrl } from "./chatlog.ts";
import { detectAttention } from "./handoff.ts";
import { DECEMBER_CARD_URL, asksAboutDecemberRates, isDecemberSpecialActive } from "./knowledge.ts";
import { createGuestReply } from "./reply.ts";
import type { Env, FetchDeps, WaitUntilCtx } from "./types.ts";

export async function handleChat(request: Request, env: Env, deps?: FetchDeps, ctx?: WaitUntilCtx): Promise<Response> {
  const origin = request.headers.get("Origin");
  if (origin && !isAllowedOrigin(origin)) {
    return new Response(JSON.stringify({ error: "origin_not_allowed" }), {
      status: 403,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  if (request.method === "OPTIONS") {
    const headers = origin && isAllowedOrigin(origin) ? corsHeaders(origin) : new Headers();
    headers.set("Cache-Control", "no-store");
    return new Response(null, { status: 204, headers });
  }

  if (request.method !== "POST") {
    return jsonResponse(405, { error: "method_not_allowed", reply: "Use POST to send a chat message." }, request);
  }

  const raw = await request.text();
  if (raw.length > LIMITS.maxBodyChars) {
    return jsonResponse(413, { error: "too_large", reply: "Request is too large." }, request);
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch {
    return jsonResponse(400, { error: "invalid_request", reply: "Request body must be JSON." }, request);
  }

  const parsed = parseChatPayload(parsedJson);
  if (!parsed.ok) {
    return jsonResponse(parsed.status, { error: parsed.error, reply: parsed.reply }, request);
  }

  const allow = deps?.allowRequest ?? defaultAllowRequest;
  if (!allow(clientKey(request))) {
    const limited = jsonResponse(429, { error: "rate_limited", reply: tooManyMessage() }, request);
    limited.headers.set("Retry-After", "60");
    return limited;
  }

  const result = await createGuestReply(env, parsed.messages, deps);
  const payload: Record<string, unknown> = {
    reply: result.reply,
    handoff: result.handoff,
  };
  if (parsed.sessionId) payload.sessionId = parsed.sessionId;
  const lastUser = [...parsed.messages].reverse().find((m) => m.role === "user")?.content ?? "";
  const priorAssistant = parsed.messages
    .filter((m) => m.role === "assistant")
    .map((m) => m.content)
    .join("\n");
  if (
    (result.source === "model" || result.source === "script") &&
    isDecemberSpecialActive() &&
    asksAboutDecemberRates(lastUser)
  ) {
    payload.image = { url: DECEMBER_CARD_URL, alt: "December Opening Special rates card" };
  }

  if (env.DB) {
    const at = deps?.now ? deps.now() : new Date();
    const attention = detectAttention(lastUser, result.reply, result.handoff, false, priorAssistant);
    const conversationId = `web:${parsed.sessionId ?? crypto.randomUUID()}`;
    const saved = logExchange(env.DB, {
      conversationId,
      channel: "web",
      pageUrl: sanitizePageUrl(parsed.page) ?? sanitizePageUrl(request.headers.get("Referer")),
      userText: lastUser,
      botReply: result.reply,
      needsAttention: attention.needsAttention,
      attentionReason: attention.reason,
      at,
    }).then(async (logged) => {
      if (!logged || !attention.needsAttention) return;
      await maybeSendAttentionAlert(env, {
        conversationId,
        channel: "web",
        userText: lastUser,
        botReply: result.reply,
        needsAttention: attention.needsAttention,
        attentionReason: attention.reason,
        at,
      });
    });
    if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(saved);
    else await saved;
  }

  if (result.source === "unconfigured") {
    return jsonResponse(503, { error: "not_configured", ...payload }, request);
  }
  if (result.source === "upstream_error") {
    return jsonResponse(502, { error: "upstream", ...payload }, request);
  }
  return jsonResponse(200, payload, request);
}
