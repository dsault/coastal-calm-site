import { isConfiguredSecret, type ChatMessage } from "./http.ts";
import { FALLBACK_REPLY } from "./knowledge.ts";
import { finalizeGuestReply, followUpClass } from "./handoff.ts";
import type { Env, FetchDeps } from "./types.ts";
import { completeWithXai } from "./xai.ts";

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

export async function createGuestReply(env: Env, messages: ChatMessage[], deps?: FetchDeps): Promise<GuestReply> {
  const lastUser = [...messages].reverse().find((message) => message.role === "user")?.content ?? "";
  const prior = priorAssistantText(messages);
  if (followUpClass(lastUser)) {
    const scripted = finalizeGuestReply(lastUser, "", prior);
    return { ...scripted, source: "script" };
  }
  if (!isConfiguredSecret(env.XAI_API_KEY)) {
    const fallback = finalizeGuestReply(lastUser, FALLBACK_REPLY, prior);
    return { ...fallback, source: "unconfigured" };
  }
  try {
    const fetchImpl = deps?.fetchImpl ?? fetch;
    const text = await completeWithXai(env, messages, fetchImpl);
    const finalized = finalizeGuestReply(lastUser, text, prior);
    return { ...finalized, source: "model" };
  } catch (error) {
    console.error("xai chat failed", error instanceof Error ? error.message : "error");
    const fallback = finalizeGuestReply(lastUser, FALLBACK_REPLY, prior);
    return { ...fallback, source: "upstream_error" };
  }
}
