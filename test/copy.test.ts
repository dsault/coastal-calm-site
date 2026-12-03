import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { BOOKING_URL, EMAIL, MESSENGER_URL, PHONE } from "../src/knowledge.ts";

const BANNED = ["\u2014", "\u2013"];

function walk(path: string): string[] {
  const info = statSync(path);
  if (info.isFile()) return [path];
  const files: string[] = [];
  for (const name of readdirSync(path)) {
    if (name === "node_modules" || name === ".git") continue;
    files.push(...walk(join(path, name)));
  }
  return files;
}

describe("guest-facing copy", () => {
  it("does not use em dashes or en dashes in the bot, widget, tests, or setup guide", () => {
    const files = [
      ...walk("src"),
      ...walk("test"),
      "assets/chat-widget.js",
      "assets/chat-widget.css",
      "CHATBOT_SETUP.md",
      "wrangler.jsonc",
      "package.json",
      "tsconfig.json",
      ".dev.vars.example",
    ];
    const hits: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      for (const mark of BANNED) {
        const at = text.indexOf(mark);
        if (at !== -1) hits.push(`${file} contains a banned dash near: ${text.slice(Math.max(0, at - 20), at + 20)}`);
      }
    }
    assert.deepEqual(hits, []);
  });

  it("puts the resort phone, email, booking link, and Messenger link in the widget", () => {
    const widget = readFileSync("assets/chat-widget.js", "utf8");
    assert.ok(widget.includes(PHONE));
    assert.ok(widget.includes(EMAIL));
    assert.ok(widget.includes(BOOKING_URL));
    assert.ok(widget.includes(MESSENGER_URL));
    assert.ok(widget.includes("Rooms & Rates"));
    assert.ok(widget.includes("January Special"));
    assert.ok(widget.includes("How to Book"));
    assert.ok(widget.includes("Getting Here"));
    assert.ok(widget.includes("sessionStorage"));
    assert.ok(widget.includes("Book Now"));
    assert.ok(widget.includes("Chat with us"));
  });
});
