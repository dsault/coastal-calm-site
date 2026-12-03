import type { ChatMessage } from "./http.ts";
import { buildSystemPrompt, DEFAULT_MODEL, XAI_TEMPERATURE, XAI_URL } from "./knowledge.ts";
import type { Env } from "./types.ts";

export function resolveModel(env: Env): string {
  const raw = env.XAI_MODEL?.trim() || DEFAULT_MODEL;
  if (!/^[A-Za-z0-9._:-]{1,64}$/.test(raw)) return DEFAULT_MODEL;
  return raw;
}

export function buildXaiRequest(env: Env, messages: ChatMessage[]) {
  return {
    model: resolveModel(env),
    temperature: XAI_TEMPERATURE,
    max_tokens: 1000,
    messages: [{ role: "system", content: buildSystemPrompt() }, ...messages],
  };
}

export async function completeWithXai(env: Env, messages: ChatMessage[], fetchImpl: typeof fetch): Promise<string> {
  const res = await fetchImpl(XAI_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.XAI_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(buildXaiRequest(env, messages)),
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) {
    throw new Error(`xAI status ${res.status}`);
  }
  const data: unknown = await res.json();
  const text = readAssistantText(data);
  if (!text) throw new Error("xAI empty reply");
  return text.length > 6000 ? text.slice(0, 6000) : text;
}

function readAssistantText(data: unknown): string {
  if (!data || typeof data !== "object") return "";
  const choices = (data as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || !choices[0] || typeof choices[0] !== "object") return "";
  const message = (choices[0] as { message?: unknown }).message;
  if (!message || typeof message !== "object") return "";
  const content = (message as { content?: unknown }).content;
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const part of content) {
    if (typeof part === "string") parts.push(part);
    else if (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string") {
      parts.push((part as { text: string }).text);
    }
  }
  return parts.join("").trim();
}
