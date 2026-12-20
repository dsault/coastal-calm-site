import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import type { D1Like, D1Statement } from "../src/types.ts";

/** A D1 look-alike backed by node:sqlite, so tests run the real SQL. */
export function memoryD1(): D1Like & { raw: DatabaseSync } {
  const raw = new DatabaseSync(":memory:");
  raw.exec(readFileSync(new URL("../migrations/0001_chat_history.sql", import.meta.url), "utf8"));
  raw.exec(readFileSync(new URL("../migrations/0002_attention_flag.sql", import.meta.url), "utf8"));
  raw.exec(readFileSync(new URL("../migrations/0003_attention_alert.sql", import.meta.url), "utf8"));
  const statement = (sql: string, values: unknown[] = []): D1Statement => ({
    bind: (...next: unknown[]) => statement(sql, next),
    async run() {
      return raw.prepare(sql).run(...(values as never[]));
    },
    async all<T>() {
      return { results: raw.prepare(sql).all(...(values as never[])) as T[] };
    },
    async first<T>() {
      return (raw.prepare(sql).get(...(values as never[])) as T | undefined) ?? null;
    },
  });
  return {
    raw,
    prepare: (sql: string) => statement(sql),
    async batch(statements: D1Statement[]) {
      const out: unknown[] = [];
      raw.exec("BEGIN");
      try {
        for (const item of statements) out.push(await item.run());
        raw.exec("COMMIT");
      } catch (error) {
        raw.exec("ROLLBACK");
        throw error;
      }
      return out;
    },
  };
}
