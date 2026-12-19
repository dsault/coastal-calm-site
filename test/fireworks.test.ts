import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildSystemPrompt, RESORT_KNOWLEDGE } from "../src/knowledge.ts";

describe("Fireworks on December 24 and December 31", () => {
  it("tells the shared guest prompt to mention the fireworks when appropriate", () => {
    assert.match(RESORT_KNOWLEDGE, /D&D Coastal Calm Resort has fireworks on December 24 and December 31\./);
    for (const today of ["2026-12-19", "2027-01-01"]) {
      const prompt = buildSystemPrompt(today);
      assert.match(prompt, /D&D Coastal Calm Resort has fireworks on December 24 and December 31\./);
      assert.match(prompt, /Mention this when it is appropriate/);
      assert.match(prompt, /Do not give a time for the fireworks/);
    }
  });
});
