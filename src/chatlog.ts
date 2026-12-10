import type { D1Like } from "./types.ts";
import { isAllowedOrigin } from "./http.ts";

export type Channel = "web" | "messenger" | "instagram";

export interface LoggedAttachment {
  type: string;
}

export interface Exchange {
  conversationId: string;
  channel: Channel;
  /** Messenger or Instagram scoped sender id. Never an IP address. */
  participant?: string;
  displayName?: string;
  pageUrl?: string;
  userText: string;
  userAttachments?: LoggedAttachment[];
  botReply: string;
  at: Date;
}

export const MAX_STORED_CHARS = 4000;

function clip(text: string): string {
  return text.length > MAX_STORED_CHARS ? text.slice(0, MAX_STORED_CHARS) : text;
}

/** Keeps only the path of a page on the resort site. Query strings and fragments are dropped. */
export function sanitizePageUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim() || value.length > 500) return undefined;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return undefined;
  }
  if (!isAllowedOrigin(url.origin)) return undefined;
  return url.origin + url.pathname;
}

/**
 * Saves one guest message and the bot reply. Never throws: a logging problem must not stop a guest from getting an answer.
 * Returns true when the rows were written.
 */
export async function logExchange(db: D1Like | undefined, ex: Exchange): Promise<boolean> {
  if (!db) return false;
  try {
    const at = ex.at.toISOString();
    const attachments = ex.userAttachments && ex.userAttachments.length ? JSON.stringify(ex.userAttachments.slice(0, 10)) : null;
    const upsert = db
      .prepare(
        `INSERT INTO conversations (id, channel, participant, display_name, page_url, started_at, last_at, message_count)
         VALUES (?, ?, ?, ?, ?, ?, ?, 2)
         ON CONFLICT(id) DO UPDATE SET
           last_at = excluded.last_at,
           message_count = conversations.message_count + 2,
           page_url = COALESCE(conversations.page_url, excluded.page_url),
           display_name = COALESCE(excluded.display_name, conversations.display_name)`,
      )
      .bind(ex.conversationId, ex.channel, ex.participant ?? null, ex.displayName ?? null, ex.pageUrl ?? null, at, at);
    const insertMessage = (role: string, content: string, files: string | null, time: string) =>
      db
        .prepare("INSERT INTO messages (conversation_id, role, content, attachments, created_at) VALUES (?, ?, ?, ?, ?)")
        .bind(ex.conversationId, role, clip(content), files, time);
    // The bot reply is stamped one millisecond later so the order is stable.
    const replyAt = new Date(ex.at.getTime() + 1).toISOString();
    await db.batch([upsert, insertMessage("user", ex.userText, attachments, at), insertMessage("assistant", ex.botReply, null, replyAt)]);
    return true;
  } catch (error) {
    console.error("chat log failed", error instanceof Error ? error.message : "error");
    return false;
  }
}
