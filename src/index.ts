import { handleAdmin } from "./admin.ts";
import { handleChat } from "./chat.ts";
import { pathnameOf } from "./http.ts";
import { handleMessenger } from "./messenger.ts";
import type { Env, FetchDeps, WaitUntilCtx } from "./types.ts";

export async function routeRequest(request: Request, env: Env, ctx?: WaitUntilCtx, deps?: FetchDeps): Promise<Response> {
  const url = new URL(request.url);
  const path = pathnameOf(url);
  if (path === "/api/chat") return handleChat(request, env, deps, ctx);
  if (path === "/admin" || path.startsWith("/admin/")) return handleAdmin(request, env);
  if (path === "/api/messenger/webhook") return handleMessenger(request, env, ctx, deps);
  if (!env.ASSETS) return new Response("Not found", { status: 404 });
  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request: Request, env: Env, ctx: WaitUntilCtx): Promise<Response> {
    return routeRequest(request, env, ctx);
  },
};
