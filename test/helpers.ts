import { computeHubSignature } from "../src/messenger.ts";
import type { Env } from "../src/types.ts";

export const XAI_KEY = "xai-test-key-123456";
export const APP_SECRET = "meta-app-secret-123456";
export const VERIFY_TOKEN = "verify-token-123456";
export const PAGE_TOKEN = "page-access-token-123456";

export function testEnv(overrides: Partial<Env> = {}): Env {
  return {
    XAI_API_KEY: XAI_KEY,
    XAI_MODEL: "grok-4.20-0309-non-reasoning",
    META_VERIFY_TOKEN: VERIFY_TOKEN,
    META_APP_SECRET: APP_SECRET,
    META_PAGE_ACCESS_TOKEN: PAGE_TOKEN,
    ...overrides,
  };
}

export function allowAll(): () => boolean {
  return () => true;
}

export function collector() {
  const pending: Promise<unknown>[] = [];
  return {
    ctx: {
      waitUntil(promise: Promise<unknown>) {
        pending.push(promise);
      },
    },
    done() {
      return Promise.all(pending);
    },
  };
}

export async function signedRequest(url: string, secret: string, raw: string, headers: Record<string, string> = {}): Promise<Request> {
  const signature = await computeHubSignature(secret, raw);
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Hub-Signature-256": signature, ...headers },
    body: raw,
  });
}

export function xaiReply(text: string) {
  return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: text } }] }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}
