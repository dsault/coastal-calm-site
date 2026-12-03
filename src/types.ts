export interface AssetFetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export interface Env {
  ASSETS?: AssetFetcher;
  XAI_API_KEY?: string;
  XAI_MODEL?: string;
  META_VERIFY_TOKEN?: string;
  META_PAGE_ACCESS_TOKEN?: string;
  META_APP_SECRET?: string;
}

export interface WaitUntilCtx {
  waitUntil(promise: Promise<unknown>): void;
}

export interface FetchDeps {
  fetchImpl?: typeof fetch;
  allowRequest?: (key: string) => boolean;
}
