import { loadRecentHistory } from "./chatlog.ts";
import { DEFAULT_FROM, manilaTimeLabel } from "./forward.ts";
import type { Channel } from "./chatlog.ts";
import type { D1Like, Env } from "./types.ts";

/**
 * Immediate email alerts when a guest chat is flagged as needing staff attention.
 * Alerts go only to Don and Dina. Each recipient is sent separately, so one failure does not stop the other.
 * Never throws: an alert problem must not stop a guest from getting an answer.
 */

export const ALERT_RECIPIENTS = ["dsault@woodstone.ca", "dhia_luchavez@yahoo.com"] as const;
export const TEST_ALERT_RECIPIENT = "dsault@woodstone.ca";
export const QUIET_PERIOD_MS = 30 * 60 * 1000;
const VIEW_BASE = "https://coastal-calm.com/admin/chats/view?id=";

const CHANNEL_LABEL: Record<string, string> = { web: "Website chat", messenger: "Facebook Messenger", instagram: "Instagram" };

const REASON_LABEL: Record<string, string> = {
  attachment: "Guest sent a file or photo",
  complaint: "Complaint or refund request",
  human: "Asked to talk to a person or staff",
  "payment-confirm": "Says they paid and wants confirmation",
  "payment-dining": "Question about paying for dining",
  event: "Event or group quote",
  "job-email-issue": "Job applicant says the email address did not work",
  "job-followup": "Job applicant following up",
  ferry: "Ferry question",
  pool: "Pool or jacuzzi hours question",
  "activity-fee": "Activity fee question",
  "reservation-request": "Reservation or booking request",
  "group-configuration": "Group that may need a room configured for up to 8",
  "staff-followup": "Bot said front desk staff will follow up",
};

export function reasonLabel(reason: string): string {
  return REASON_LABEL[reason] ?? reason.replaceAll("-", " ");
}

/** Internal test conversations, identified by their session id. */
export function isTestConversation(conversationId: string): boolean {
  const id = conversationId.toLowerCase();
  if (!id.startsWith("web:")) return false;
  const session = id.slice(4);
  return /(^|[-_])(sunny|test|holiday-check|fireworks-test)([-_]|$)/.test(session) || /sunny|test|holiday-check|fireworks/.test(session);
}

function safeReason(reason: string | undefined): string {
  const clean = (reason ?? "staff-followup").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 60);
  return clean || "staff-followup";
}

export interface AlertInput {
  conversationId: string;
  channel: Channel;
  displayName?: string;
  userText: string;
  botReply: string;
  needsAttention: boolean;
  attentionReason?: string;
  at: Date;
}

export interface AlertResult {
  sent: boolean;
  reason: string;
  delivered?: string[];
  failed?: string[];
}

interface ClaimRow {
  attention_alert_at: string | null;
  attention_alert_reasons: string | null;
  display_name: string | null;
}

/**
 * Decides whether this flagged exchange should send an alert, and records the decision atomically.
 * Sends when the conversation was never alerted, when this reason was not alerted before,
 * or when the last alert is at least 30 minutes old.
 */
async function claimAlert(db: D1Like, conversationId: string, reason: string, at: Date): Promise<{ claimed: boolean; previous?: ClaimRow | null; name?: string | null }> {
  const previous = await db
    .prepare("SELECT attention_alert_at, attention_alert_reasons, display_name FROM conversations WHERE id = ?")
    .bind(conversationId)
    .first<ClaimRow>();
  const nowIso = at.toISOString();
  const quietBefore = new Date(at.getTime() - QUIET_PERIOD_MS).toISOString();
  const claimed = await db
    .prepare(
      `UPDATE conversations
         SET attention_alert_at = ?1,
             attention_alert_reasons = CASE
               WHEN attention_alert_reasons IS NULL OR attention_alert_reasons = '' THEN ?2
               WHEN instr(',' || attention_alert_reasons || ',', ',' || ?2 || ',') > 0 THEN attention_alert_reasons
               ELSE attention_alert_reasons || ',' || ?2
             END
       WHERE id = ?3
         AND (attention_alert_at IS NULL
              OR instr(',' || COALESCE(attention_alert_reasons, '') || ',', ',' || ?2 || ',') = 0
              OR attention_alert_at <= ?4)
       RETURNING id`,
    )
    .bind(nowIso, reason, conversationId, quietBefore)
    .first<{ id: string }>();
  return { claimed: Boolean(claimed), previous, name: previous?.display_name ?? null };
}

async function restoreClaim(db: D1Like, conversationId: string, claimedAt: string, previous: ClaimRow | null | undefined): Promise<void> {
  try {
    await db
      .prepare("UPDATE conversations SET attention_alert_at = ?, attention_alert_reasons = ? WHERE id = ? AND attention_alert_at = ?")
      .bind(previous?.attention_alert_at ?? null, previous?.attention_alert_reasons ?? null, conversationId, claimedAt)
      .run();
  } catch (error) {
    console.error("attention alert reset failed", error instanceof Error ? error.message : "error");
  }
}

function clipText(text: string, max = 1500): string {
  const clean = text.trim();
  return clean.length > max ? clean.slice(0, max) + "…" : clean;
}

export function buildAlertEmail(input: {
  conversationId: string;
  channel: string;
  guestName?: string | null;
  userText: string;
  reason: string;
  context: Array<{ role: string; content: string }>;
  at: Date;
  test?: boolean;
}): { subject: string; text: string } {
  const channelName = CHANNEL_LABEL[input.channel] ?? input.channel;
  const who = input.guestName?.trim() || (input.channel === "web" ? "Website visitor" : "Guest");
  const lines = [
    ...(input.test ? ["TEST: this is a test of the guest chat attention alerts. No guest is waiting.", ""] : []),
    "A guest chat was flagged as needing attention.",
    "",
    `Channel: ${channelName}`,
    `Guest: ${who}`,
    `Time: ${manilaTimeLabel(input.at)}`,
    `Reason: ${reasonLabel(input.reason)} (${input.reason})`,
    "",
    "Guest's message:",
    clipText(input.userText) || "(no text)",
  ];
  if (input.context.length) {
    lines.push("", "Recent conversation:");
    for (const m of input.context) {
      lines.push(`${m.role === "user" ? "Guest" : "Bot"}: ${clipText(m.content, 600)}`);
    }
  }
  lines.push(
    "",
    `Open the conversation: ${VIEW_BASE}${encodeURIComponent(input.conversationId)}`,
    "",
    "Replies sent from the Facebook Page inbox are not shown in the chat history.",
  );
  const subject = `${input.test ? "TEST - " : ""}Guest chat needs attention: ${reasonLabel(input.reason)} (${channelName})`.slice(0, 150);
  return { subject, text: lines.join("\n") };
}

async function sendToEach(env: Env, recipients: readonly string[], subject: string, text: string): Promise<{ delivered: string[]; failed: string[] }> {
  const delivered: string[] = [];
  const failed: string[] = [];
  const from = { email: env.ATTACHMENT_EMAIL_FROM?.trim() || DEFAULT_FROM, name: "D&D Coastal Calm chat bot" };
  for (const to of recipients) {
    try {
      await env.EMAIL!.send({ to, from, subject, text });
      delivered.push(to);
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? String((error as { code: unknown }).code) : "";
      const message = `${to}: ${code || (error instanceof Error ? error.message : "error")}`.slice(0, 200);
      failed.push(to);
      console.error("attention alert email failed", message);
    }
  }
  return { delivered, failed };
}

/** Sends an attention alert if this exchange is flagged and not throttled. Never throws. */
export async function maybeSendAttentionAlert(env: Env, input: AlertInput): Promise<AlertResult> {
  try {
    if (!input.needsAttention) return { sent: false, reason: "not flagged" };
    if (isTestConversation(input.conversationId)) return { sent: false, reason: "test conversation" };
    if (!env.DB) return { sent: false, reason: "database missing" };
    if (!env.EMAIL) return { sent: false, reason: "email binding missing" };
    const reason = safeReason(input.attentionReason);
    const claim = await claimAlert(env.DB, input.conversationId, reason, input.at);
    if (!claim.claimed) return { sent: false, reason: claim.previous ? "throttled" : "conversation not saved" };

    const history = await loadRecentHistory(env.DB, input.conversationId, 8, new Date(input.at.getTime() + 60_000));
    const email = buildAlertEmail({
      conversationId: input.conversationId,
      channel: input.channel,
      guestName: input.displayName ?? claim.name,
      userText: input.userText,
      reason,
      context: history,
      at: input.at,
    });
    const { delivered, failed } = await sendToEach(env, ALERT_RECIPIENTS, email.subject, email.text);
    if (!delivered.length) {
      await restoreClaim(env.DB, input.conversationId, input.at.toISOString(), claim.previous);
      return { sent: false, reason: "send failed", delivered, failed };
    }
    return { sent: true, reason: "sent", delivered, failed };
  } catch (error) {
    console.error("attention alert failed", error instanceof Error ? error.message : "error");
    return { sent: false, reason: "unexpected error" };
  }
}

/** Sends one alert email labelled as a test, only to Don. Never throws. */
export async function sendTestAlert(env: Env, now: Date = new Date()): Promise<AlertResult> {
  try {
    if (!env.EMAIL) return { sent: false, reason: "email binding missing" };
    const email = buildAlertEmail({
      conversationId: "web:test-alert",
      channel: "web",
      guestName: "Test guest (not a real guest)",
      userText: "Please send qr code for payment. (sample message for this test)",
      reason: "reservation-request",
      context: [
        { role: "user", content: "We are 6 adults, 1 teen and 1 kid for January 6 to 7." },
        { role: "assistant", content: "Some of our rooms can be configured for up to 8 adults..." },
      ],
      at: now,
      test: true,
    });
    const { delivered, failed } = await sendToEach(env, [TEST_ALERT_RECIPIENT], email.subject, email.text);
    return { sent: delivered.length > 0, reason: delivered.length ? "sent" : "send failed", delivered, failed };
  } catch (error) {
    console.error("test alert failed", error instanceof Error ? error.message : "error");
    return { sent: false, reason: "unexpected error" };
  }
}
