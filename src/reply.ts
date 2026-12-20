import { finalizeGuestReply, followUpClass, guestLanguage } from "./handoff.ts";
import type { ChatMessage } from "./http.ts";
import { isConfiguredSecret } from "./http.ts";
import { bookingLine, FALLBACK_REPLY } from "./knowledge.ts";
import { manilaToday } from "./pricing.ts";
import type { Env, FetchDeps } from "./types.ts";
import { completeWithXaiDetailed } from "./xai.ts";

export interface GuestReply {
  reply: string;
  handoff: boolean;
  source: "script" | "model" | "unconfigured" | "upstream_error";
}

function priorAssistantText(messages: ChatMessage[]): string {
  return messages
    .filter((message) => message.role === "assistant")
    .map((message) => message.content)
    .join("\n");
}

// Guest gave party numbers (adults, ages, or child count) or is following up on a stay quote.
const PARTY_DETAIL =
  /\b(\d+\s*(adults?|kids?|children|child|hamtong|bata|pax|guests?|people|persons?)|aged?\s*\d+|ages?\s*\d+|\d+\s*(and|ug|&)\s*\d+|\d+\s*(years?\s*old|yo|anyos))\b/i;
const QUOTE_FOLLOWUP =
  /\b(extra\s*bed|own\s*bed|separate\s*bed|sofa\s*bed|shar(e|es|ing|ed)|same\s*bed|need(s)?\s*(a\s*)?bed|how\s*much|total|pila|tagpila|price|cost|quote|calculate)\b/i;

export function looksLikeStayQuote(messages: ChatMessage[]): boolean {
  const recentUser = messages.filter((m) => m.role === "user").slice(-4);
  if (recentUser.some((m) => PARTY_DETAIL.test(m.content))) return true;
  const last = recentUser[recentUser.length - 1]?.content ?? "";
  if (!QUOTE_FOLLOWUP.test(last)) return false;
  return messages.some((m) => m.role === "assistant" && /Stay estimate:|Banabana sa pagpuyo:|To calculate your total|Aron makalkulo ang imong total|Extra-person charges/i.test(m.content));
}

export function hasStayIntent(messages: ChatMessage[]): boolean {
  if (looksLikeStayQuote(messages)) return true;
  const recentUser = messages.filter((m) => m.role === "user").slice(-4);
  return recentUser.some(
    (m) => PARTY_DETAIL.test(m.content) && /\b(adults?|hamtong|nights?|gabii|room|kwarto|total|how much|pila|tagpila|cost|price|charge|bayad|rate)\b/i.test(m.content),
  );
}

export async function createGuestReply(env: Env, messages: ChatMessage[], deps?: FetchDeps): Promise<GuestReply> {
  const lastUser = [...messages].reverse().find((message) => message.role === "user")?.content ?? "";
  const prior = priorAssistantText(messages);
  const kind = followUpClass(lastUser, prior);
  const quoteFlow = kind === "child-bed" && looksLikeStayQuote(messages);
  if (kind && !quoteFlow) {
    const scripted = finalizeGuestReply(lastUser, "", prior);
    return { ...scripted, source: "script" };
  }
  if (!isConfiguredSecret(env.XAI_API_KEY)) {
    const fallback = finalizeGuestReply(lastUser, FALLBACK_REPLY, prior);
    return { ...fallback, source: "unconfigured" };
  }
  try {
    const fetchImpl = deps?.fetchImpl ?? fetch;
    const today = manilaToday(deps?.now ? deps.now() : new Date());
    const result = await completeWithXaiDetailed(env, messages, fetchImpl, today, hasStayIntent(messages));
    if (result.quoted) {
      // Deterministic calculator output. Do not let the generic child-bed script replace it.
      const lang = guestLanguage(lastUser);
      const complete = result.quotes.some((q) => q.status === "ok");
      const reply = complete ? `${result.text}\n\n${bookingLine(lang)}` : result.text;
      return { reply, handoff: false, source: "model" };
    }
    const finalized = finalizeGuestReply(lastUser, result.text, prior);
    return { ...finalized, source: "model" };
  } catch (error) {
    console.error("xai chat failed", error instanceof Error ? error.message : "error");
    const fallback = finalizeGuestReply(lastUser, FALLBACK_REPLY, prior);
    return { ...fallback, source: "upstream_error" };
  }
}
