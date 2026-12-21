import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { followUpClass } from "../src/handoff.ts";
import { RESORT_KNOWLEDGE, buildSystemPrompt } from "../src/knowledge.ts";

describe("day use pool and jacuzzi fees (21 December 2026)", () => {
  it("lists the pool and jacuzzi fees beside the day-use entrance fees in the knowledge base", () => {
    for (const line of [
      "Adult Pool (4 hours): ₱120.",
      "Child Pool (4 hours): ₱70.",
      "Adult-only Jacuzzi (2 hours): ₱150.",
      "Pool and jacuzzi use is charged on top of (in addition to) the day-use entrance fee.",
      "applies to the day-use entrance fee only",
    ]) {
      assert.ok(RESORT_KNOWLEDGE.includes(line), `knowledge missing: ${line}`);
    }
    assert.match(buildSystemPrompt(), /DAY USE, ENTRANCE, AND POOL FEES/);
  });

  it("lists the pool and jacuzzi fees on the policies page", () => {
    const policies = readFileSync("policies.html", "utf8");
    const start = policies.indexOf("<h2>Day use entrance</h2>");
    const end = policies.indexOf("<h2>Find us</h2>", start);
    const dayUse = policies.slice(start, end);
    for (const line of ["<h3>Day use pool and jacuzzi</h3>", "charged on top of the day-use entrance fee", "₱120", "₱70", "₱150"]) {
      assert.ok(dayUse.includes(line), `policies page missing: ${line}`);
    }
  });

  it("lets pool and jacuzzi fee questions reach the model", () => {
    for (const q of ["How much is the child pool?", "Can children use the pool?", "Can we visit and swim in the pool?", "How much is pool use?", "How much is the jacuzzi?"]) {
      assert.equal(followUpClass(q), null, q);
    }
    assert.equal(followUpClass("What time does the pool open?"), "pool");
    assert.equal(followUpClass("How much is the pool table?"), "activity-fee");
    assert.equal(followUpClass("How much is an extra bed for kids?"), "child-bed");
    assert.equal(followUpClass("What time can we visit?"), "visitor-hours");
  });
});
