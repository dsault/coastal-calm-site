import { isConfiguredSecret, type ChatMessage } from "./http.ts";
import { bookingLine, FALLBACK_REPLY } from "./knowledge.ts";
import { finalizeGuestReply, followUpClass, guestLanguage } from "./handoff.ts";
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

const PARTY_DETAIL =
  /\b(\d+|one|two|three|four|five|six|seven|eight|isa|duha|tulo|upat|lima)\s*(ka\s+)?(adults?|hamtong|kids?|child(?:ren)?|bata|pax|persons?|people|guests?|nights?|gabii)\b|\b(ages?|aged|years?\s*old|yo|anyos)\b|\b(adults?|hamtong)\b/i;

/** True when a child or extra-bed question is really a request for a priced stay (party details, or a quote already in progress). */
export function looksLikeStayQuote(messages: ChatMessage[]): boolean {
  const lastUser = [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
  if (PARTY_DETAIL.test(lastUser) && /\b(adults?|hamtong|nights?|gabii|room|kwarto|total|how much|pila|tagpila|cost|price|charge|bayad)\b/i.test(lastUser)) {
    return true;
  }
  const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant")?.content ?? "";
  return /To calculate your total I need|kinahanglan pa nako ang pipila ka detalye|Stay estimate:|Banabana sa pagpuyo:/.test(lastAssistant);
}

export async function createGuestReply(env: Env, messages: ChatMessage[], deps?: FetchDeps): Promise<GuestReply> {
  const lastUser = [...messages].reverse().find((message) => message.role === "user")?.content ?? "";
  const prior = priorAssistantText(messages);
  const kind = followUpClass(lastUser);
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
    const result = await completeWithXaiDetailed(env, messages, fetchImpl, manilaToday());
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
