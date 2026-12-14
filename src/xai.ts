import type { ChatMessage } from "./http.ts";
import { buildSystemPrompt, DEFAULT_MODEL, XAI_TEMPERATURE, XAI_URL } from "./knowledge.ts";
import { quoteStay, ROOM_NAMES, type StayInput, type StayQuote } from "./pricing.ts";
import type { Env } from "./types.ts";

export const STAY_TOOL_NAME = "calculate_stay_total";

export const STAY_TOOL = {
  type: "function",
  function: {
    name: STAY_TOOL_NAME,
    description:
      "Calculate the itemized stay total (room rate plus extra adult and child bed charges, times nights) for a guest party, or return the question to ask for missing details. Always use this instead of doing arithmetic. Pass only facts the guest stated.",
    parameters: {
      type: "object",
      properties: {
        adults: { type: "integer", description: "Number of adults, age 18 and over." },
        children_count: { type: "integer", description: "Number of children (age 17 and under) when the guest says how many." },
        children_ages: { type: "array", items: { type: "integer" }, description: "Age of each child, in years. Omit if the guest did not give ages." },
        children_needing_bed: {
          type: "integer",
          description:
            "How many of the children need their own bed (an extra bed, a separate bed, or a sofa bed). 0 when the guest says the children share the bed with the parents. Omit when the guest does not say whether the children share the bed or need a bed.",
        },
        children_needing_bed_ages: { type: "array", items: { type: "integer" }, description: "Ages of the children who need their own bed, only when the guest says which children need a bed." },
        room_type: { type: "string", enum: ROOM_NAMES, description: "Exact room type. Omit if the guest has not chosen one." },
        nights: { type: "integer", description: "Number of nights. Omit if not stated." },
        check_in_date: { type: "string", description: "Check-in date as YYYY-MM-DD. Omit if not stated." },
        language: { type: "string", enum: ["en", "ceb"], description: "Language of the guest's latest message." },
      },
      additionalProperties: false,
    },
  },
} as const;

export function stayInputFromArgs(raw: unknown): StayInput {
  let args: Record<string, unknown> = {};
  if (typeof raw === "string") {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object") args = parsed as Record<string, unknown>;
    } catch {
      args = {};
    }
  } else if (raw && typeof raw === "object") {
    args = raw as Record<string, unknown>;
  }
  const num = (v: unknown): number | undefined => {
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string" && /^\d+$/.test(v.trim())) return Number(v.trim());
    return undefined;
  };
  const bedAges = Array.isArray(args.children_needing_bed_ages)
    ? (args.children_needing_bed_ages.map(num).filter((n): n is number => n !== undefined) as number[])
    : undefined;
  const ages = Array.isArray(args.children_ages)
    ? (args.children_ages.map(num).filter((n): n is number => n !== undefined) as number[])
    : undefined;
  return {
    adults: num(args.adults),
    childrenCount: num(args.children_count),
    childrenAges: ages && ages.length > 0 ? ages : undefined,
    childrenNeedingBed: num(args.children_needing_bed) ?? (bedAges && bedAges.length > 0 ? bedAges.length : undefined),
    childrenNeedingBedAges: bedAges && bedAges.length > 0 ? bedAges : undefined,
    roomType: typeof args.room_type === "string" ? args.room_type : undefined,
    nights: num(args.nights),
    checkInDate: typeof args.check_in_date === "string" ? args.check_in_date : undefined,
    language: args.language === "ceb" ? "ceb" : "en",
  };
}

export function resolveModel(env: Env): string {
  const raw = env.XAI_MODEL?.trim() || DEFAULT_MODEL;
  if (!/^[A-Za-z0-9._:-]{1,64}$/.test(raw)) return DEFAULT_MODEL;
  return raw;
}

// Words that show the guest said whether children share the bed or need their own bed.
export const BED_HINT =
  /\b(shar(e|es|ing|ed)|same bed|together|with (us|me|parents|mom|dad)|own beds?|separate beds?|extra beds?|another bed|different beds?|sofa bed|needs? (a |an |the |his |her |their |its |own )*bed|need beds|beds? for|mag-?share|magkauban|kauban|kaugalingon|lain nga kama|bulag)\b/i;

const SHARE_HINT = /\b(shar(e|es|ing|ed)|same bed|mag-?share|magkauban)\b/i;
const NEED_BED_HINT =
  /\b(own beds?|separate beds?|extra beds?|another bed|different beds?|sofa bed|needs? (a |an |the |his |her |their |its |own )*bed|need beds|beds? for|kaugalingon\w* kama|lain nga kama|bulag)\b/i;

/** 0 when the guest says the children share the bed, 1 or more when a child needs a bed, undefined when unclear. */
export function inferChildrenNeedingBed(text: string): number | undefined {
  const needs = NEED_BED_HINT.test(text);
  const shares = SHARE_HINT.test(text);
  if (needs && !shares) {
    const count = text.match(/\b(\d+|two|three)\s+(kids|children|child)\b[^.?!]{0,40}\b(need|own|separate|extra)\b/i);
    if (count) {
      const words: Record<string, number> = { two: 2, three: 3 };
      return words[count[1].toLowerCase()] ?? Number(count[1]);
    }
    return 1;
  }
  if (shares && !needs) return 0;
  return undefined;
}

const DATE_HINT =
  /\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|jun(e)?|jul(y)?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?|enero|pebrero|marso|abril|mayo|hunyo|hulyo|agosto|setyembre|oktubre|nobyembre|disyembre|today|tonight|tomorrow|weekend|next|this (mon|tues|wednes|thurs|fri|satur|sun)day|karon|ugma|sunod)\b|\b\d{1,2}[/-]\d{1,2}\b|\b\d{4}-\d{2}-\d{2}\b/i;

export function buildXaiRequest(env: Env, messages: ChatMessage[], today?: string, allowTools = true) {
  const tools = allowTools ? { tools: [STAY_TOOL], tool_choice: "auto" } : {};
  return {
    model: resolveModel(env),
    temperature: XAI_TEMPERATURE,
    max_tokens: 1000,
    messages: [{ role: "system", content: buildSystemPrompt(today) }, ...messages],
    ...tools,
  };
}

export interface XaiResult {
  text: string;
  quoted: boolean;
  quotes: StayQuote[];
}

export async function completeWithXai(env: Env, messages: ChatMessage[], fetchImpl: typeof fetch): Promise<string> {
  return (await completeWithXaiDetailed(env, messages, fetchImpl)).text;
}

export async function completeWithXaiDetailed(
  env: Env,
  messages: ChatMessage[],
  fetchImpl: typeof fetch,
  today?: string,
  allowTools = true,
): Promise<XaiResult> {
  const res = await fetchImpl(XAI_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.XAI_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(buildXaiRequest(env, messages, today, allowTools)),
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) {
    throw new Error(`xAI status ${res.status}`);
  }
  const data: unknown = await res.json();
  const calls = allowTools ? readStayToolCalls(data) : [];
  if (calls.length > 0) {
    // The model only extracts the facts. Every number in the answer comes from quoteStay().
    // Never accept a check-in date the guest did not give: the model must not guess one.
    const guestText = messages.filter((m) => m.role === "user").slice(-4).map((m) => m.content).join("\n");
    const dated = DATE_HINT.test(guestText);
    const quotes = calls.slice(0, 3).map((raw) => {
      const input = stayInputFromArgs(raw);
      if (!dated) input.checkInDate = undefined;
      // Never accept a bed need the guest did not state. When unstated, the calculator assumes sharing (free) and says so.
      if (!BED_HINT.test(guestText)) {
        input.childrenNeedingBed = undefined;
        input.childrenNeedingBedAges = undefined;
      } else if (input.childrenNeedingBed === undefined) {
        // The guest talked about beds but the model did not say how many children need one. Read it from the guest's words.
        input.childrenNeedingBed = inferChildrenNeedingBed(guestText);
      }
      return quoteStay(input, today);
    });
    const text = quotes.map((q) => q.text).join("\n\n");
    return { text, quoted: true, quotes };
  }
  const text = readAssistantText(data);
  if (!text) throw new Error("xAI empty reply");
  return { text: text.length > 6000 ? text.slice(0, 6000) : text, quoted: false, quotes: [] };
}

function readStayToolCalls(data: unknown): unknown[] {
  if (!data || typeof data !== "object") return [];
  const choices = (data as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || !choices[0] || typeof choices[0] !== "object") return [];
  const message = (choices[0] as { message?: unknown }).message;
  if (!message || typeof message !== "object") return [];
  const toolCalls = (message as { tool_calls?: unknown }).tool_calls;
  if (!Array.isArray(toolCalls)) return [];
  const out: unknown[] = [];
  for (const call of toolCalls) {
    if (!call || typeof call !== "object") continue;
    const fn = (call as { function?: unknown }).function;
    if (!fn || typeof fn !== "object") continue;
    if ((fn as { name?: unknown }).name !== STAY_TOOL_NAME) continue;
    out.push((fn as { arguments?: unknown }).arguments ?? "{}");
  }
  return out;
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
