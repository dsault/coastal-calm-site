export interface AssetFetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

/** The small part of the Cloudflare D1 API that this Worker uses. */
export interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  run(): Promise<unknown>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
}

export interface D1Like {
  prepare(sql: string): D1Statement;
  batch(statements: D1Statement[]): Promise<unknown[]>;
}

export interface EmailAttachment {
  content: string | ArrayBuffer | ArrayBufferView;
  filename: string;
  type: string;
  disposition: "attachment" | "inline";
}

export interface EmailSender {
  send(message: {
    to: string | string[];
    from: string | { email: string; name: string };
    subject: string;
    text?: string;
    html?: string;
    attachments?: EmailAttachment[];
  }): Promise<unknown>;
}

export interface Env {
  ASSETS?: AssetFetcher;
  XAI_API_KEY?: string;
  XAI_MODEL?: string;
  META_VERIFY_TOKEN?: string;
  META_PAGE_ACCESS_TOKEN?: string;
  META_APP_SECRET?: string;
  /** D1 database for chat history. Optional: logging is skipped when it is missing. */
  DB?: D1Like;
  /** Password for /admin/chats. Stored as a Worker secret. */
  ADMIN_PASSWORD?: string;
  /** Email Service binding used to forward Messenger and Instagram attachments. Optional. */
  EMAIL?: EmailSender;
  /** Comma separated recipients for forwarded attachments, tried in order. Default info@coastal-calm.com. */
  ATTACHMENT_EMAIL_TO?: string;
  /** Sender address on the resort domain for forwarded attachments. */
  ATTACHMENT_EMAIL_FROM?: string;
}

export interface WaitUntilCtx {
  waitUntil(promise: Promise<unknown>): void;
}

export interface FetchDeps {
  fetchImpl?: typeof fetch;
  allowRequest?: (key: string) => boolean;
  now?: () => Date;
}
