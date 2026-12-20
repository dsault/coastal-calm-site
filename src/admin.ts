import { sendTestAlert } from "./alert.ts";
import { timingSafeEqual } from "./messenger.ts";
import type { D1Like, Env } from "./types.ts";

const PAGE_SIZE = 50;
const MANILA_OFFSET_MS = 8 * 3600 * 1000;

interface ConversationRow {
  id: string;
  channel: string;
  participant: string | null;
  display_name: string | null;
  page_url: string | null;
  started_at: string;
  last_at: string;
  message_count: number;
  needs_attention: number;
  attention_reason: string | null;
  first_message: string | null;
}

interface MessageRow {
  role: string;
  content: string;
  attachments: string | null;
  created_at: string;
}

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function noStoreHeaders(contentType = "text/html; charset=utf-8"): Headers {
  return new Headers({
    "Content-Type": contentType,
    "Cache-Control": "no-store",
    "X-Robots-Tag": "noindex, nofollow",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'",
  });
}

/** Checks the HTTP Basic password. The user name is ignored. */
export function isAuthorized(request: Request, password: string | undefined): boolean {
  if (!password || password.trim().length < 12) return false;
  const header = request.headers.get("Authorization") ?? "";
  if (!header.toLowerCase().startsWith("basic ")) return false;
  let decoded = "";
  try {
    decoded = new TextDecoder().decode(Uint8Array.from(atob(header.slice(6).trim()), (c) => c.charCodeAt(0)));
  } catch {
    return false;
  }
  const colon = decoded.indexOf(":");
  const given = colon === -1 ? decoded : decoded.slice(colon + 1);
  return timingSafeEqual(given, password.trim());
}

const MANILA_FORMAT = new Intl.DateTimeFormat("en-PH", {
  timeZone: "Asia/Manila",
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
const MANILA_DAY = new Intl.DateTimeFormat("en-PH", {
  timeZone: "Asia/Manila",
  weekday: "long",
  year: "numeric",
  month: "long",
  day: "numeric",
});
const MANILA_TIME = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" });

export function manilaDateKey(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  return new Date(t + MANILA_OFFSET_MS).toISOString().slice(0, 10);
}

/** UTC start and end (exclusive) of a Manila calendar day given as YYYY-MM-DD. */
export function manilaDayRange(day: string): { start: string; end: string } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const startMs = Date.parse(`${day}T00:00:00Z`) - MANILA_OFFSET_MS;
  if (Number.isNaN(startMs)) return null;
  return { start: new Date(startMs).toISOString(), end: new Date(startMs + 24 * 3600 * 1000).toISOString() };
}

function shiftDay(day: string, delta: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + delta * 24 * 3600 * 1000).toISOString().slice(0, 10);
}

const CHANNEL_LABEL: Record<string, string> = { web: "Website", messenger: "Messenger", instagram: "Instagram" };

const STYLE = `
*{box-sizing:border-box}body{margin:0;font:16px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#f4f1ea;color:#1d2a33}
header{background:#12303f;color:#fff;padding:14px 16px}header h1{margin:0;font-size:1.15rem}header p{margin:2px 0 0;font-size:.85rem;opacity:.8}
main{max-width:760px;margin:0 auto;padding:12px}
a{color:#0b5c7a}
.bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0 12px}
.bar a,.bar button,.bar input{font:inherit;padding:8px 12px;border-radius:8px;border:1px solid #c9c2b2;background:#fff;color:#12303f;text-decoration:none}
.day{margin:18px 0 6px;font-weight:700;color:#12303f}
.card{display:block;background:#fff;border:1px solid #ddd6c6;border-radius:10px;padding:10px 12px;margin:0 0 8px;color:inherit;text-decoration:none}
.card:active,.card:hover{border-color:#12303f}
.meta{display:flex;justify-content:space-between;gap:8px;font-size:.85rem;color:#5a6670}
.tag{display:inline-block;padding:1px 8px;border-radius:999px;font-size:.75rem;font-weight:600;background:#e6eef2;color:#12303f}
.tag.messenger{background:#e3ecff}.tag.instagram{background:#fde7f1}.tag.web{background:#e4f2e6}.tag.attention{background:#fde2d9;color:#8f2208}
.preview{margin-top:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.msg{max-width:88%;margin:8px 0;padding:8px 12px;border-radius:12px;white-space:pre-wrap;overflow-wrap:anywhere}
.msg.user{background:#d9ecf5;margin-right:auto}.msg.assistant{background:#fff;border:1px solid #ddd6c6;margin-left:auto}
.when{display:block;font-size:.75rem;color:#5a6670;margin-top:4px}
.files{font-size:.85rem;color:#7a4a00;margin-top:4px}
.empty{padding:24px;text-align:center;color:#5a6670}
`;

function page(title: string, body: string, status = 200): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body><header><h1>${escapeHtml(title)}</h1><p>D&amp;D Coastal Calm Resort. All times are Asia/Manila.</p></header><main>${body}</main></body></html>`;
  return new Response(html, { status, headers: noStoreHeaders() });
}

async function listPage(db: D1Like, url: URL): Promise<Response> {
  const dayParam = url.searchParams.get("date") ?? "";
  const channel = url.searchParams.get("channel") ?? "";
  const attentionOnly = url.searchParams.get("attention") === "1";
  const before = url.searchParams.get("before") ?? "";
  const range = dayParam ? manilaDayRange(dayParam) : null;
  const where: string[] = [];
  const args: unknown[] = [];
  if (range) {
    where.push("c.last_at >= ? AND c.last_at < ?");
    args.push(range.start, range.end);
  }
  if (channel === "web" || channel === "messenger" || channel === "instagram") {
    where.push("c.channel = ?");
    args.push(channel);
  }
  if (attentionOnly) {
    where.push("c.needs_attention = 1");
  }
  if (/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(before)) {
    where.push("c.last_at < ?");
    args.push(before);
  }
  const sql = `SELECT c.id, c.channel, c.participant, c.display_name, c.page_url, c.started_at, c.last_at, c.message_count, c.needs_attention, c.attention_reason,
      (SELECT content FROM messages m WHERE m.conversation_id = c.id AND m.role = 'user' ORDER BY m.id ASC LIMIT 1) AS first_message
    FROM conversations c ${where.length ? "WHERE " + where.join(" AND ") : ""}
    ORDER BY c.last_at DESC LIMIT ${PAGE_SIZE + 1}`;
  const { results } = await db.prepare(sql).bind(...args).all<ConversationRow>();
  const rows = results.slice(0, PAGE_SIZE);
  const more = results.length > PAGE_SIZE;

  const today = manilaDateKey(new Date().toISOString());
  const current = range ? dayParam : "";
  const q = (params: Record<string, string>) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) sp.set(k, v);
    const text = sp.toString();
    return "/admin/chats" + (text ? "?" + text : "");
  };
  const chanParam = channel === "web" || channel === "messenger" || channel === "instagram" ? channel : "";
  let body = `<form class="bar" method="get" action="/admin/chats"><input type="date" name="date" value="${escapeHtml(current)}" max="${today}"><select name="channel" style="font:inherit;padding:8px;border-radius:8px;border:1px solid #c9c2b2;background:#fff"><option value="">All channels</option>${["web", "messenger", "instagram"]
    .map((c) => `<option value="${c}"${chanParam === c ? " selected" : ""}>${CHANNEL_LABEL[c]}</option>`)
    .join("")}</select><label style="display:inline-flex;align-items:center;gap:4px;font-size:.9rem"><input type="checkbox" name="attention" value="1"${attentionOnly ? " checked" : ""}> Needs attention</label><button type="submit">Show</button><a href="/admin/chats">Newest</a><a href="/admin/chats?attention=1">Flagged</a></form>`;
  if (current) {
    body += `<div class="bar"><a href="${q({ date: shiftDay(current, -1), channel: chanParam })}">Previous day</a><a href="${q({ date: today, channel: chanParam })}">Today</a>${
      current < today ? `<a href="${q({ date: shiftDay(current, 1), channel: chanParam })}">Next day</a>` : ""
    }</div>`;
  }
  if (!rows.length) body += `<div class="empty">No conversations found.</div>`;
  let lastDay = "";
  for (const row of rows) {
    const key = manilaDateKey(row.last_at);
    if (key !== lastDay) {
      lastDay = key;
      body += `<div class="day">${escapeHtml(MANILA_DAY.format(new Date(row.last_at)))}</div>`;
    }
    const who = row.display_name || (row.channel === "web" ? "Website visitor" : `Guest ${row.participant ?? ""}`.trim());
    const preview = (row.first_message ?? "").replace(/\s+/g, " ").slice(0, 140);
    const badge = row.needs_attention ? ` <span class="tag attention">Needs attention${row.attention_reason ? `: ${escapeHtml(row.attention_reason)}` : ""}</span>` : "";
    body += `<a class="card" href="/admin/chats/view?id=${encodeURIComponent(row.id)}"><div class="meta"><span><span class="tag ${escapeHtml(row.channel)}">${escapeHtml(CHANNEL_LABEL[row.channel] ?? row.channel)}</span>${badge} ${escapeHtml(who)}</span><span>${escapeHtml(MANILA_TIME.format(new Date(row.last_at)))} · ${row.message_count} msgs</span></div><div class="preview">${escapeHtml(preview)}</div></a>`;
  }
  if (more && rows.length) {
    const last = rows[rows.length - 1].last_at;
    body += `<div class="bar"><a href="${q({ date: current, channel: chanParam, attention: attentionOnly ? "1" : "", before: last })}">Older conversations</a></div>`;
  }
  return page("Chat conversations", body);
}

async function viewPage(db: D1Like, url: URL): Promise<Response> {
  const id = url.searchParams.get("id") ?? "";
  if (!id || id.length > 200) return page("Conversation not found", `<div class="empty">Not found.</div><div class="bar"><a href="/admin/chats">Back to the list</a></div>`, 404);
  const conv = await db
    .prepare("SELECT id, channel, participant, display_name, page_url, started_at, last_at, message_count, needs_attention, attention_reason FROM conversations WHERE id = ?")
    .bind(id)
    .first<ConversationRow>();
  if (!conv) return page("Conversation not found", `<div class="empty">Not found.</div><div class="bar"><a href="/admin/chats">Back to the list</a></div>`, 404);
  const { results } = await db
    .prepare("SELECT role, content, attachments, created_at FROM messages WHERE conversation_id = ? ORDER BY id ASC LIMIT 1000")
    .bind(id)
    .all<MessageRow>();
  const who = conv.display_name || (conv.channel === "web" ? "Website visitor" : `Guest ${conv.participant ?? ""}`.trim());
  const day = manilaDateKey(conv.last_at);
  let body = `<div class="bar"><a href="/admin/chats?date=${escapeHtml(day)}">Back to the list</a></div>`;
  const viewBadge = conv.needs_attention ? ` <span class="tag attention">Needs attention${conv.attention_reason ? `: ${escapeHtml(conv.attention_reason)}` : ""}</span>` : "";
  body += `<p><span class="tag ${escapeHtml(conv.channel)}">${escapeHtml(CHANNEL_LABEL[conv.channel] ?? conv.channel)}</span>${viewBadge} <strong>${escapeHtml(who)}</strong><br><span class="when">Started ${escapeHtml(MANILA_FORMAT.format(new Date(conv.started_at)))} · Last message ${escapeHtml(MANILA_FORMAT.format(new Date(conv.last_at)))}${
    conv.page_url ? ` · Page ${escapeHtml(conv.page_url)}` : ""
  }</span></p>`;
  for (const m of results) {
    let files = "";
    if (m.attachments) {
      try {
        const list = JSON.parse(m.attachments) as Array<{ type?: string }>;
        files = `<div class="files">Sent ${list.length} ${list.length === 1 ? "file or photo" : "files or photos"}. The file was emailed to the resort.</div>`;
      } catch {
        files = "";
      }
    }
    body += `<div class="msg ${m.role === "user" ? "user" : "assistant"}">${escapeHtml(m.content)}${files}<span class="when">${m.role === "user" ? "Guest" : "Bot"} · ${escapeHtml(MANILA_FORMAT.format(new Date(m.created_at)))}</span></div>`;
  }
  return page("Conversation", body);
}

export async function handleAdmin(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const requestPath = url.pathname.length > 1 && url.pathname.endsWith("/") ? url.pathname.slice(0, -1) : url.pathname;
  const isTestAlert = requestPath === "/admin/chats/test-alert";
  if (isTestAlert && request.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
  }
  if (!isTestAlert && request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  if (!env.ADMIN_PASSWORD || env.ADMIN_PASSWORD.trim().length < 12) {
    return new Response("The chat viewer is not set up yet.", { status: 503, headers: noStoreHeaders("text/plain; charset=utf-8") });
  }
  if (!isAuthorized(request, env.ADMIN_PASSWORD)) {
    const headers = noStoreHeaders("text/plain; charset=utf-8");
    headers.set("WWW-Authenticate", 'Basic realm="Coastal Calm chats", charset="UTF-8"');
    return new Response("Sign in to see the chats.", { status: 401, headers });
  }
  const path = url.pathname.length > 1 && url.pathname.endsWith("/") ? url.pathname.slice(0, -1) : url.pathname;
  if (path === "/admin") return Response.redirect(new URL("/admin/chats", url).toString(), 302);
  if (isTestAlert) {
    // Sends one alert email labelled TEST, only to Don, to check delivery.
    const result = await sendTestAlert(env);
    return new Response(JSON.stringify(result), {
      status: result.sent ? 200 : 502,
      headers: noStoreHeaders("application/json; charset=utf-8"),
    });
  }
  if (!env.DB) return page("Chat conversations", `<div class="empty">The chat database is not connected yet.</div>`, 503);
  try {
    if (path === "/admin/chats") return await listPage(env.DB, url);
    if (path === "/admin/chats/view") return await viewPage(env.DB, url);
  } catch (error) {
    console.error("admin page failed", error instanceof Error ? error.message : "error");
    return page("Chat conversations", `<div class="empty">Something went wrong reading the chats.</div>`, 500);
  }
  return new Response("Not found", { status: 404, headers: noStoreHeaders("text/plain; charset=utf-8") });
}
