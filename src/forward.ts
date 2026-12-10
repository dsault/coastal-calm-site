import { EMAIL } from "./knowledge.ts";
import type { Env } from "./types.ts";

export interface InboundAttachment {
  type: string;
  url: string;
}

export interface ForwardInfo {
  channel: "page" | "instagram";
  senderId: string;
  text: string;
  attachments: InboundAttachment[];
  at: Date;
}

export interface ForwardResult {
  sent: boolean;
  to?: string;
  reason?: string;
}

export const DEFAULT_FROM = "chatbot@coastal-calm.com";
const PER_FILE_LIMIT = 8 * 1024 * 1024;
const TOTAL_LIMIT = 15 * 1024 * 1024;
const MAX_FILES = 5;
const ALLOWED_HOST_SUFFIXES = ["fbcdn.net", "facebook.com", "fbsbx.com", "cdninstagram.com", "instagram.com"];

export function isAllowedAttachmentUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return ALLOWED_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith("." + suffix));
}

export function recipientsFrom(env: Env): string[] {
  const raw = env.ATTACHMENT_EMAIL_TO?.trim() || EMAIL;
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(item));
}

export function manilaTimeLabel(at: Date): string {
  const text = new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(at);
  return `${text} (Asia/Manila)`;
}

function extensionFor(contentType: string, url: string): string {
  const fromType: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/gif": "gif",
    "image/webp": "webp",
    "application/pdf": "pdf",
    "application/msword": "doc",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  };
  const type = contentType.split(";")[0].trim().toLowerCase();
  if (fromType[type]) return fromType[type];
  try {
    const name = new URL(url).pathname.split("/").pop() ?? "";
    const match = /\.([A-Za-z0-9]{2,5})$/.exec(name);
    if (match) return match[1].toLowerCase();
  } catch {
    /* fall through */
  }
  return "bin";
}

function fileNameFor(url: string, index: number, contentType: string): string {
  try {
    const name = decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "");
    const clean = name.replace(/[^A-Za-z0-9._ -]/g, "").trim();
    if (/\.[A-Za-z0-9]{2,5}$/.test(clean) && clean.length <= 80) return clean;
  } catch {
    /* fall through */
  }
  return `attachment-${index + 1}.${extensionFor(contentType, url)}`;
}

async function lookupName(env: Env, info: ForwardInfo, fetchImpl: typeof fetch): Promise<string | undefined> {
  const token = env.META_PAGE_ACCESS_TOKEN?.trim();
  if (!token || token.length < 12) return undefined;
  const fields = info.channel === "instagram" ? "name,username" : "name";
  try {
    const res = await fetchImpl(`https://graph.facebook.com/v21.0/${encodeURIComponent(info.senderId)}?fields=${fields}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return undefined;
    const data = (await res.json()) as { name?: unknown; username?: unknown };
    const name = typeof data.name === "string" ? data.name.trim() : "";
    const user = typeof data.username === "string" ? data.username.trim() : "";
    const label = [name, user ? `@${user}` : ""].filter(Boolean).join(" ");
    return label ? label.slice(0, 120) : undefined;
  } catch {
    return undefined;
  }
}

/** Looks up the sender name for the chat log. Best effort. */
export async function senderName(env: Env, info: Pick<ForwardInfo, "channel" | "senderId">, fetchImpl: typeof fetch): Promise<string | undefined> {
  return lookupName(env, { ...info, text: "", attachments: [], at: new Date() }, fetchImpl);
}

/**
 * Emails a guest's file or photo to the resort inbox, with the sender, channel and time.
 * Files up to 8 MB each (15 MB total) are attached. Larger files, or any that cannot be downloaded, are listed as links.
 * Never throws.
 */
export async function forwardAttachments(
  env: Env,
  info: ForwardInfo,
  fetchImpl: typeof fetch,
  name?: string,
  viewerUrl?: string,
): Promise<ForwardResult> {
  try {
    if (!env.EMAIL) return { sent: false, reason: "email binding missing" };
    const recipients = recipientsFrom(env);
    if (!recipients.length) return { sent: false, reason: "no valid recipient" };
    const channelName = info.channel === "instagram" ? "Instagram" : "Facebook Messenger";
    const who = name || `sender ${info.senderId}`;

    const attached: Array<{ content: ArrayBuffer; filename: string; type: string; disposition: "attachment" }> = [];
    const lines: string[] = [];
    let total = 0;
    for (const [index, file] of info.attachments.slice(0, MAX_FILES).entries()) {
      const label = `${index + 1}. ${file.type}`;
      if (!isAllowedAttachmentUrl(file.url)) {
        lines.push(`${label}: link not trusted, not downloaded`);
        continue;
      }
      try {
        const res = await fetchImpl(file.url, { signal: AbortSignal.timeout(15000) });
        const length = Number(res.headers.get("content-length") ?? "0");
        if (!res.ok || length > PER_FILE_LIMIT || total + length > TOTAL_LIMIT) {
          lines.push(`${label}: not attached (${res.ok ? "too large" : "download failed"}). Link: ${file.url}`);
          continue;
        }
        const buffer = await res.arrayBuffer();
        if (buffer.byteLength > PER_FILE_LIMIT || total + buffer.byteLength > TOTAL_LIMIT) {
          lines.push(`${label}: not attached (too large). Link: ${file.url}`);
          continue;
        }
        const contentType = (res.headers.get("content-type") ?? "application/octet-stream").split(";")[0].trim() || "application/octet-stream";
        const filename = fileNameFor(file.url, index, contentType);
        total += buffer.byteLength;
        attached.push({ content: buffer, filename, type: contentType, disposition: "attachment" });
        lines.push(`${label}: attached as ${filename}`);
      } catch {
        lines.push(`${label}: not attached (download failed). Link: ${file.url}`);
      }
    }
    if (info.attachments.length > MAX_FILES) {
      lines.push(`${info.attachments.length - MAX_FILES} more file(s) were sent but not included.`);
    }

    const body = [
      `A guest sent a file or photo to the resort chat bot.`,
      ``,
      `From: ${who}`,
      `Channel: ${channelName}`,
      `Time: ${manilaTimeLabel(info.at)}`,
      info.text ? `Message: ${info.text}` : `Message: (no text)`,
      ``,
      `Files:`,
      ...lines,
      ``,
      `The bot told the guest that the front desk team will review it and follow up.`,
      ...(viewerUrl ? [`Conversation: ${viewerUrl}`] : []),
    ].join("\n");
    const subject = `Chat attachment from ${who} (${channelName})`.slice(0, 150);
    const from = { email: env.ATTACHMENT_EMAIL_FROM?.trim() || DEFAULT_FROM, name: "D&D Coastal Calm chat bot" };

    let lastError = "send failed";
    for (const to of recipients) {
      try {
        await env.EMAIL.send({ to, from, subject, text: body, attachments: attached });
        return { sent: true, to };
      } catch (error) {
        const code = error && typeof error === "object" && "code" in error ? String((error as { code: unknown }).code) : "";
        lastError = `${to}: ${code || (error instanceof Error ? error.message : "error")}`.slice(0, 200);
        console.error("attachment email failed", lastError);
      }
    }
    return { sent: false, reason: lastError };
  } catch (error) {
    console.error("attachment forward failed", error instanceof Error ? error.message : "error");
    return { sent: false, reason: "unexpected error" };
  }
}
