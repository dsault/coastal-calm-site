import { EMAIL, PHONE } from "./knowledge.ts";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export type ParseResult =
  | { ok: true; messages: ChatMessage[]; sessionId?: string; page?: string }
  | { ok: false; status: number; error: string; reply: string };

export const LIMITS = {
  maxMessages: 16,
  maxMessageChars: 2000,
  maxTotalChars: 8000,
  maxBodyChars: 30000,
  rateLimit: 20,
  rateWindowMs: 60_000,
};

const ALLOWED_SITE_ORIGINS = new Set([
  "https://coastal-calm.com",
  "https://www.coastal-calm.com",
]);

export function isAllowedOrigin(origin: string | null): boolean {
  if (!origin) return false;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.username || url.password || url.search || url.hash) return false;
  if (url.pathname !== "/" && url.pathname !== "") return false;
  if (ALLOWED_SITE_ORIGINS.has(url.origin)) return true;
  if (url.protocol !== "http:") return false;
  return url.hostname === "localhost" || url.hostname === "127.0.0.1";
}

export function corsHeaders(origin: string): Headers {
  const headers = new Headers();
  headers.set("Access-Control-Allow-Origin", origin);
  headers.set("Vary", "Origin");
  headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Content-Type");
  headers.set("Access-Control-Max-Age", "86400");
  return headers;
}

export function jsonResponse(status: number, body: unknown, request: Request): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  const origin = request.headers.get("Origin");
  if (origin && isAllowedOrigin(origin)) {
    const extra = corsHeaders(origin);
    extra.forEach((value, key) => headers.set(key, value));
  }
  return new Response(JSON.stringify(body), { status, headers });
}

export function clientKey(request: Request): string {
  const cf = request.headers.get("CF-Connecting-IP");
  if (cf && cf.trim()) return cf.trim();
  return "local";
}

export function createRateLimiter(limit: number, windowMs: number) {
  const buckets = new Map<string, { count: number; reset: number }>();
  return function allow(key: string, now = Date.now()): boolean {
    if (buckets.size > 500) {
      for (const [bucketKey, bucket] of buckets) {
        if (now > bucket.reset) buckets.delete(bucketKey);
      }
    }
    const bucket = buckets.get(key);
    if (!bucket || now > bucket.reset) {
      buckets.set(key, { count: 1, reset: now + windowMs });
      return true;
    }
    if (bucket.count >= limit) return false;
    bucket.count += 1;
    return true;
  };
}

export const defaultAllowRequest = createRateLimiter(LIMITS.rateLimit, LIMITS.rateWindowMs);

export function parseChatPayload(body: unknown): ParseResult {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return invalid("Send a JSON object with a messages array.");
  }
  const record = body as Record<string, unknown>;
  const rawMessages = record.messages;
  if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
    return invalid("Send a messages array with at least one guest message.");
  }
  if (rawMessages.length > LIMITS.maxMessages) {
    return invalid("Too many messages. Please start a shorter conversation.");
  }

  const messages: ChatMessage[] = [];
  let total = 0;
  for (const item of rawMessages) {
    if (!item || typeof item !== "object") {
      return invalid("Each message needs a role of user or assistant and text content.");
    }
    const msg = item as Record<string, unknown>;
    if (msg.role !== "user" && msg.role !== "assistant") {
      return invalid("Each message needs a role of user or assistant and text content.");
    }
    if (typeof msg.content !== "string") {
      return invalid("Each message needs a role of user or assistant and text content.");
    }
    const content = msg.content.trim();
    if (!content) return invalid("Message is empty.");
    if (content.length > LIMITS.maxMessageChars) {
      return invalid("That message is too long. Please keep it under 2000 characters.");
    }
    total += content.length;
    if (total > LIMITS.maxTotalChars) {
      return invalid("The conversation is too long. Please start a shorter conversation.");
    }
    messages.push({ role: msg.role, content });
  }

  if (messages[messages.length - 1].role !== "user") {
    return invalid("The last message must be from the guest.");
  }

  let sessionId: string | undefined;
  if (record.sessionId !== undefined && record.sessionId !== null) {
    if (typeof record.sessionId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(record.sessionId)) {
      return invalid("sessionId is not valid.");
    }
    sessionId = record.sessionId;
  }

  const page = typeof record.page === "string" ? record.page.slice(0, 500) : undefined;
  return { ok: true, messages, sessionId, page };
}

function invalid(reply: string): ParseResult {
  return { ok: false, status: 400, error: "invalid_request", reply };
}

export function isConfiguredSecret(value: string | undefined): boolean {
  return typeof value === "string" && value.trim().length >= 12;
}

export function pathnameOf(url: URL): string {
  const path = url.pathname;
  if (path.length > 1 && path.endsWith("/")) return path.slice(0, -1);
  return path;
}

export function tooManyMessage(): string {
  return `Too many messages from this network. Please wait a minute, or contact the front desk at ${PHONE} or ${EMAIL}.`;
}
