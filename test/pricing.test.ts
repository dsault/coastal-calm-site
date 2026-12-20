import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hasStayIntent, createGuestReply, looksLikeStayQuote } from "../src/reply.ts";
import { computeExtras, quoteStay, rateWindowForNight, ROOM_TYPES, matchRoom } from "../src/pricing.ts";
import { RESORT_KNOWLEDGE } from "../src/knowledge.ts";
import { testEnv } from "./helpers.ts";

const TODAY = "2026-12-07";

describe("extra-person charges", () => {
  it("applies Don's rules from 18 December 2026: children 5 and under sharing free, children 6 to 17 PHP 300, extra adult 500", () => {
    assert.deepEqual(computeExtras(2, []).perNight, 0);
    assert.equal(computeExtras(2, [5]).perNight, 0);
    assert.equal(computeExtras(2, [4]).perNight, 0);
    assert.equal(computeExtras(2, [6]).perNight, 300);
    assert.equal(computeExtras(2, [10]).perNight, 300);
    assert.equal(computeExtras(2, [17]).perNight, 300);
    assert.equal(computeExtras(2, [4, 10]).perNight, 300);
    assert.equal(computeExtras(2, [3, 5, 10]).perNight, 300);
    assert.equal(computeExtras(2, [10], 0).perNight, 300);
    assert.equal(computeExtras(2, [12], 1).perNight, 300);
    assert.equal(computeExtras(2, [4], 1).perNight, 300);
    assert.equal(computeExtras(2, [3, 5, 10], 1).perNight, 300);
    assert.equal(computeExtras(2, [3, 5, 10], 3).perNight, 900);
    assert.equal(computeExtras(2, [3, 5, 10], 9).perNight, 900);
    assert.equal(computeExtras(3, []).perNight, 500);
    assert.equal(computeExtras(3, [4, 10]).perNight, 800);
    assert.equal(computeExtras(3, [4, 10], 1).perNight, 800);
    assert.equal(computeExtras(4, [10, 12], 2).perNight, 1600);
    assert.equal(computeExtras(1, [8]).perNight, 300);
  });

  it("charges 6 to 17 automatically plus any young child named as needing a bed", () => {
    const e = computeExtras(2, [4, 10], 1, [4]);
    assert.deepEqual(e.bedChildren, [4, 10]);
    assert.deepEqual(e.freeChildren, []);
  });
});

describe("stay quote", () => {
  it("itemizes a Deluxe stay for 3 adults + children aged 4 and 10 for 2 nights", () => {
    const q = quoteStay(
      { roomType: "Deluxe with Balcony", nights: 2, adults: 3, childrenAges: [4, 10], checkInDate: "2026-12-20" },
      TODAY,
    );
    assert.equal(q.status, "ok");
    if (q.status !== "ok") return;
    assert.equal(q.planAheadTotal, 2150 * 2 + 800 * 2);
    assert.equal(q.flexibleTotal, 2400 * 2 + 800 * 2);
    assert.match(q.text, /1 x ₱500 x 2 nights = ₱1,000/);
    assert.match(q.text, /Extra child \(age 10\): 1 x ₱300 x 2 nights = ₱600/);
    assert.match(q.text, /Child aged 4 sharing the existing bed: free/);
    assert.match(q.text, /Total, Plan Ahead \(non-refundable\): ₱5,900/);
    assert.match(q.text, /Flexible[^\n]*: ₱6,400/);
  });

  it("charges 300 per night for a child who needs a bed, whatever the child's age", () => {
    const q = quoteStay(
      { roomType: "Deluxe with Balcony", nights: 2, adults: 2, childrenAges: [12], childrenNeedingBed: 1, checkInDate: "2026-12-20" },
      TODAY,
    );
    assert.equal(q.status, "ok");
    if (q.status !== "ok") return;
    assert.equal(q.extrasPerNight, 300);
    assert.equal(q.planAheadTotal, 2150 * 2 + 300 * 2);
    assert.match(q.text, /Extra child \(age 12\): 1 x ₱300 x 2 nights = ₱600/);
    assert.doesNotMatch(q.text, /This assumes/);
    const young = quoteStay(
      { roomType: "Deluxe with Balcony", nights: 1, adults: 2, childrenAges: [4], childrenNeedingBed: 1, checkInDate: "2026-12-20" },
      TODAY,
    );
    assert.equal(young.status, "ok");
    if (young.status === "ok") assert.equal(young.extrasPerNight, 300);
    const sharing = quoteStay(
      { roomType: "Deluxe with Balcony", nights: 2, adults: 2, childrenAges: [10], childrenNeedingBed: 0, checkInDate: "2026-12-20" },
      TODAY,
    );
    assert.equal(sharing.status, "ok");
    if (sharing.status === "ok") {
      assert.equal(sharing.extrasPerNight, 300);
      assert.match(sharing.text, /Extra child \(age 10\): 1 x ₱300 x 2 nights = ₱600/);
      assert.doesNotMatch(sharing.text, /This assumes/);
    }
  });

  it("charges 500 per night for each extra adult with no children", () => {
    const q = quoteStay({ roomType: "Deluxe with Balcony", nights: 2, adults: 3, checkInDate: "2026-12-20" }, TODAY);
    assert.equal(q.status, "ok");
    if (q.status !== "ok") return;
    assert.equal(q.extrasPerNight, 500);
    assert.equal(q.planAheadTotal, 2150 * 2 + 500 * 2);
  });

  it("does not fit 3 adults in a Standard room and offers a Deluxe total", () => {
    const q = quoteStay({ roomType: "Standard", nights: 2, adults: 3, childrenAges: [4, 10], checkInDate: "2026-12-20" }, TODAY);
    assert.equal(q.status, "over_capacity");
    assert.match(q.text, /does not fit in one Standard room/);
    assert.match(q.text, /maximum of 2 adults plus 1 child aged 6 to 17/);
    assert.match(q.text, /One Deluxe room/);
    assert.match(q.text, /₱5,900/);
  });

  it("quotes a Standard room with one child and no extra adults, free when the child shares", () => {
    const q = quoteStay({ roomType: "Standard", nights: 3, adults: 2, childrenAges: [9], childrenNeedingBed: 0, checkInDate: "2026-12-10" }, TODAY);
    assert.equal(q.status, "ok");
    if (q.status !== "ok") return;
    assert.equal(q.planAheadTotal, 1500 * 3 + 300 * 3);
    assert.equal(q.flexibleTotal, 1650 * 3 + 300 * 3);
    const bed = quoteStay({ roomType: "Standard", nights: 3, adults: 2, childrenAges: [9], childrenNeedingBed: 1, checkInDate: "2026-12-10" }, TODAY);
    assert.equal(bed.status, "ok");
    if (bed.status !== "ok") return;
    assert.equal(bed.planAheadTotal, 1500 * 3 + 300 * 3);
  });

  it("fits 2 adults and two free children aged 3 and 5 in a Standard room", () => {
    const q = quoteStay({ roomType: "Standard", nights: 2, adults: 2, childrenAges: [3, 5], checkInDate: "2026-12-20" }, TODAY);
    assert.equal(q.status, "ok");
    if (q.status !== "ok") return;
    assert.equal(q.extrasPerNight, 0);
    assert.equal(q.planAheadTotal, 1500 * 2);
    assert.equal(q.flexibleTotal, 1650 * 2);
    assert.match(q.text, /Children aged 3 and 5 sharing the existing bed: free/);
    assert.match(q.text, /Total, Plan Ahead \(non-refundable\): ₱3,000/);
    assert.match(q.text, /Flexible[^\n]*: ₱3,300/);
  });

  it("fits 2 adults, a 10-year-old, and a 4-year-old in a Standard room, charging 300 for age 10 and free for age 4", () => {
    const q = quoteStay({ roomType: "Standard", nights: 2, adults: 2, childrenAges: [10, 4], checkInDate: "2026-12-20" }, TODAY);
    assert.equal(q.status, "ok");
    if (q.status !== "ok") return;
    assert.equal(q.extrasPerNight, 300);
    assert.equal(q.planAheadTotal, 1500 * 2 + 300 * 2);
    assert.equal(q.flexibleTotal, 1650 * 2 + 300 * 2);
    assert.match(q.text, /Child aged 4 sharing the existing bed: free/);
    assert.match(q.text, /Extra child \(age 10\): 1 x ₱300 x 2 nights = ₱600/);
  });

  it("does not fit 2 adults and two children aged 10 and 12 in a Standard room", () => {
    const q = quoteStay({ roomType: "Standard", nights: 2, adults: 2, childrenAges: [10, 12], checkInDate: "2026-12-20" }, TODAY);
    assert.equal(q.status, "over_capacity");
    assert.match(q.text, /does not fit in one Standard room/);
    assert.match(q.text, /do not count toward the room's maximum/);
  });

  it("fits 5 adults plus a free child in a Deluxe room, but not a sixth counted guest", () => {
    const ok = quoteStay({ roomType: "Deluxe with Balcony", nights: 1, adults: 5, childrenAges: [4], checkInDate: "2026-12-10" }, TODAY);
    assert.equal(ok.status, "ok");
    if (ok.status === "ok") {
      assert.equal(ok.extrasPerNight, 1500);
      assert.match(ok.text, /Child aged 4 sharing the existing bed: free/);
    }
    const over = quoteStay({ roomType: "Deluxe with Balcony", nights: 1, adults: 5, childrenAges: [4, 10], checkInDate: "2026-12-10" }, TODAY);
    assert.equal(over.status, "over_capacity");
    assert.match(over.text, /configured for up to 8 adults/);
    assert.match(over.text, /\+63 956 172 9081/);
  });

  it("asks for missing ages, room, nights, or dates and shows the known extra charges", () => {
    const q = quoteStay({ adults: 3, childrenCount: 2 }, TODAY);
    assert.equal(q.status, "missing");
    assert.match(q.text, /the age of each child/);
    assert.match(q.text, /the room type/);
    assert.match(q.text, /how many nights/);
    assert.match(q.text, /check-in date/);
    const withAges = quoteStay({ adults: 3, childrenAges: [4, 10], roomType: "Deluxe with Balcony" }, TODAY);
    assert.equal(withAges.status, "missing");
    assert.match(withAges.text, /Extra-person charges per night: ₱800/);
    assert.match(withAges.text, /share the existing bed/);
    assert.match(withAges.text, /how many nights/);
    assert.match(withAges.text, /your check-in date/);
  });

  it("charges nothing for two children aged 5 or under sharing the bed", () => {
    const q = quoteStay({ roomType: "Deluxe with Balcony", nights: 2, adults: 2, childrenAges: [3, 5], checkInDate: "2026-12-20" }, TODAY);
    assert.equal(q.status, "ok");
    if (q.status !== "ok") return;
    assert.equal(q.extrasPerNight, 0);
    assert.equal(q.planAheadTotal, 2150 * 2);
    assert.equal(q.flexibleTotal, 2400 * 2);
    assert.match(q.text, /Children aged 3 and 5 sharing the existing bed: free/);
    assert.match(q.text, /2 children \(ages 3, 5\)/);
    assert.doesNotMatch(q.text, /Extra bed/);
  });

  it("uses singular wording for one child", () => {
    const q = quoteStay({ roomType: "Deluxe with Balcony", nights: 1, adults: 2, childrenAges: [10], checkInDate: "2026-12-20" }, TODAY);
    assert.equal(q.status, "ok");
    if (q.status !== "ok") return;
    assert.match(q.text, /1 child \(age 10\)/);
    assert.doesNotMatch(q.text, /ages 10\)/);
  });

  it("charges only the child who needs a bed when mixing sharing and bed children", () => {
    const q = quoteStay({ roomType: "Deluxe with Balcony", nights: 2, adults: 2, childrenAges: [3, 5, 10], childrenNeedingBed: 1, checkInDate: "2026-12-20" }, TODAY);
    assert.equal(q.status, "ok");
    if (q.status !== "ok") return;
    assert.equal(q.extrasPerNight, 300);
    assert.match(q.text, /Children aged 3 and 5 sharing the existing bed: free/);
    assert.equal(q.planAheadTotal, 2150 * 2 + 600);
  });

  it("prices from today when only the check-in date is missing, and says so", () => {
    const q = quoteStay({ roomType: "Deluxe with Balcony", nights: 2, adults: 3, childrenAges: [4, 10] }, TODAY);
    assert.equal(q.status, "ok");
    if (q.status !== "ok") return;
    assert.equal(q.planAheadAvailable, false);
    assert.equal(q.flexibleTotal, 6400);
    assert.match(q.text, /No check-in date was given, so I used today \(7 December 2026\)/);
    const std = quoteStay({ roomType: "Standard", nights: 2, adults: 3, childrenAges: [4, 10] }, TODAY);
    assert.equal(std.status, "over_capacity");
    assert.match(std.text, /No check-in date was given/);
  });

  it("treats guests aged 18 and over as adults and rejects bad ages", () => {
    const q = quoteStay({ roomType: "Deluxe with Balcony", nights: 1, adults: 2, childrenAges: [18], checkInDate: "2026-12-10" }, TODAY);
    assert.equal(q.status, "ok");
    if (q.status !== "ok") return;
    assert.equal(q.extrasPerNight, 500);
    assert.equal(quoteStay({ adults: 2, childrenAges: [-1] }, TODAY).status, "invalid");
  });

  it("offers configurable rooms for 6 to 8 guests and multiple rooms for 9+", () => {
    const q = quoteStay({ roomType: "Deluxe with Spa Tub", nights: 1, adults: 4, childrenAges: [10, 11], checkInDate: "2026-12-10" }, TODAY);
    assert.equal(q.status, "over_capacity");
    assert.match(q.text, /configured for up to 8 adults/);
    const q9 = quoteStay({ roomType: "Deluxe with Spa Tub", nights: 1, adults: 9, checkInDate: "2026-12-10" }, TODAY);
    assert.equal(q9.status, "over_capacity");
    assert.match(q9.text, /2 or more rooms/);
  });

  it("uses the right rate window per night", () => {
    const standard = matchRoom("Standard")!;
    const deluxe = matchRoom("Deluxe with Balcony")!;
    assert.equal(rateWindowForNight(standard, "2026-12-20"), "december");
    assert.equal(rateWindowForNight(standard, "2026-12-24"), "holiday");
    assert.equal(rateWindowForNight(standard, "2026-12-25"), "holiday");
    assert.equal(rateWindowForNight(standard, "2026-12-31"), "holiday");
    assert.equal(rateWindowForNight(standard, "2026-12-26"), "december");
    assert.equal(rateWindowForNight(deluxe, "2026-12-25"), "holiday");
    assert.equal(rateWindowForNight(standard, "2027-01-05"), "january");
    assert.equal(rateWindowForNight(standard, "2027-03-01"), "january");
    assert.equal(rateWindowForNight(standard, "2027-03-22"), "regular");
    assert.equal(rateWindowForNight(standard, "2027-04-01"), "regular");
    assert.equal(rateWindowForNight(deluxe, "2027-01-31"), "january");
    assert.equal(rateWindowForNight(deluxe, "2027-02-01"), "regular");
    const split = quoteStay({ roomType: "Standard", nights: 2, adults: 2, checkInDate: "2026-12-30" }, TODAY);
    assert.equal(split.status, "ok");
    if (split.status !== "ok") return;
    assert.equal(split.planAheadTotal, 1500 + 2000);
    assert.match(split.text, /peak dates/);
  });

  it("uses the holiday rates on 24, 25 and 31 December", () => {
    const expected: Record<string, [number, number]> = {
      Standard: [2000, 2200],
      "Standard with Balcony": [2150, 2400],
      "Deluxe with Sunset Ocean View": [2900, 3200],
      "Deluxe with Balcony": [2900, 3200],
      "Deluxe with Spa Tub": [2900, 3200],
      "Deluxe with Spa Tub and Balcony": [3100, 3450],
      "Deluxe with Sunset Ocean View, Balcony and Spa": [3250, 3600],
    };
    for (const room of ROOM_TYPES) {
      const [pa, fx] = expected[room.name];
      assert.deepEqual(room.rates.holiday, { planAhead: pa, flexible: fx }, room.name);
      assert.deepEqual(room.rates.holiday, room.rates.january, room.name);
      for (const night of ["2026-12-24", "2026-12-25", "2026-12-31"]) {
        const q = quoteStay({ roomType: room.name, nights: 1, adults: 2, checkInDate: night }, TODAY);
        assert.equal(q.status, "ok");
        if (q.status !== "ok") continue;
        assert.equal(q.planAheadTotal, pa, room.name);
        assert.equal(q.flexibleTotal, fx, room.name);
        assert.match(q.text, /Holiday rate/);
      }
    }
  });

  it("prices a stay that spans holiday and December special nights per night", () => {
    // 23 Dec special, 24 and 25 Dec holiday, 26 Dec special.
    const q = quoteStay({ roomType: "Deluxe with Balcony", nights: 4, adults: 2, checkInDate: "2026-12-23" }, TODAY);
    assert.equal(q.status, "ok");
    if (q.status !== "ok") return;
    assert.equal(q.planAheadTotal, 2150 * 2 + 2900 * 2);
    assert.equal(q.flexibleTotal, 2400 * 2 + 3200 * 2);
    assert.match(q.text, /December 2026 Opening Special: 2 nights/);
    assert.match(q.text, /Holiday rate \(24, 25 and 31 December\): 2 nights/);
    // 30 Dec special, 31 Dec holiday, 1 Jan January special.
    const p = quoteStay({ roomType: "Presidential", nights: 3, adults: 2, checkInDate: "2026-12-30" }, TODAY);
    assert.equal(p.status, "ok");
    if (p.status !== "ok") return;
    assert.equal(p.planAheadTotal, 2450 + 3250 + 3250);
    assert.equal(p.flexibleTotal, 2700 + 3600 + 3600);
    // Holiday night with an extra adult and a child who needs a bed: extras unchanged.
    const e = quoteStay({ roomType: "Deluxe with Spa Tub", nights: 1, adults: 3, childrenAges: [8], childrenNeedingBed: 1, checkInDate: "2026-12-31" }, TODAY);
    assert.equal(e.status, "ok");
    if (e.status !== "ok") return;
    assert.equal(e.planAheadTotal, 2900 + 500 + 300);
  });

  it("answers in Cebuano when asked", () => {
    const q = quoteStay({ roomType: "Deluxe with Balcony", nights: 2, adults: 3, childrenAges: [4, 10], checkInDate: "2026-12-20", language: "ceb" }, TODAY);
    assert.equal(q.status, "ok");
    assert.match(q.text, /Banabana sa pagpuyo/);
    assert.match(q.text, /₱5,900/);
  });

  it("keeps the calculator rates in line with the guide table", () => {
    const rows = RESORT_KNOWLEDGE.split("\n").filter((line) => line.startsWith("| Standard") || line.startsWith("| Deluxe"));
    assert.equal(rows.length, ROOM_TYPES.length);
    for (const [i, room] of ROOM_TYPES.entries()) {
      const cells = rows[i].split("|").map((c) => c.trim());
      const peso = (n: number) => "₱" + n.toLocaleString("en-US");
      assert.ok(cells[3].startsWith(`${peso(room.rates.december.planAhead)} / ${peso(room.rates.december.flexible)}`), room.name);
      assert.ok(cells[4].startsWith(`${peso(room.rates.january.planAhead)} / ${peso(room.rates.january.flexible)}`), room.name);
      assert.ok(cells[5].startsWith(`${peso(room.rates.regular.planAhead)} / ${peso(room.rates.regular.flexible)}`), room.name);
    }
  });

  it("has no em or en dashes in calculator output", () => {
    const q = quoteStay({ roomType: "Standard", nights: 2, adults: 3, childrenAges: [4, 10], checkInDate: "2026-12-20" }, TODAY);
    assert.equal(/[\u2013\u2014]/.test(q.text), false);
  });
});

function toolCallResponse(args: unknown): Response {
  return new Response(
    JSON.stringify({
      choices: [
        {
          message: {
            role: "assistant",
            content: "",
            tool_calls: [{ id: "call_1", type: "function", function: { name: "calculate_stay_total", arguments: JSON.stringify(args) } }],
          },
        },
      ],
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

describe("guest chat stay quote flow", () => {
  it("routes party details to the model instead of the generic child script", () => {
    assert.equal(looksLikeStayQuote([{ role: "user", content: "3 adults and 2 children aged 4 and 10 for 2 nights in a Standard room" }]), true);
    assert.equal(looksLikeStayQuote([{ role: "user", content: "Do children stay free?" }]), false);
    assert.equal(
      looksLikeStayQuote([
        { role: "user", content: "3 adults 2 kids" },
        { role: "assistant", content: "To calculate your total I need a few more details." },
        { role: "user", content: "ages 4 and 10" },
      ]),
      true,
    );
  });

  it("returns the calculator answer, not model arithmetic, when the model calls the tool", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      seen.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return toolCallResponse({
        adults: 3,
        children_ages: [4, 10],
        room_type: "Deluxe with Balcony",
        nights: 2,
        check_in_date: "2099-12-20",
      });
    }) as unknown as typeof fetch;
    const result = await createGuestReply(
      testEnv(),
      [{ role: "user", content: "3 adults, kids aged 4 and 10, Deluxe with Balcony, 2 nights from 20 Dec 2099" }],
      { fetchImpl },
    );
    assert.equal(result.source, "model");
    assert.match(result.reply, /Stay estimate: Deluxe with Balcony, 2 nights/);
    assert.match(result.reply, /Extra adult: 1 x ₱500 x 2 nights = ₱1,000/);
    assert.match(result.reply, /letsbook\.me/);
    const body = seen[0] as { tools?: unknown[]; messages: Array<{ content: string }> };
    assert.ok(Array.isArray(body.tools) && body.tools.length === 1);
    assert.match(body.messages[0].content, /calculate_stay_total/);
  });

  it("asks for missing details when the tool reports them", async () => {
    const fetchImpl = (async () => toolCallResponse({ adults: 3, children_count: 2 })) as unknown as typeof fetch;
    const result = await createGuestReply(testEnv(), [{ role: "user", content: "3 adults and 2 children, how much?" }], { fetchImpl });
    assert.match(result.reply, /To calculate your total I need/);
    assert.match(result.reply, /the age of each child/);
  });

  it("keeps the exact policy script for a plain child question", async () => {
    let called = false;
    const fetchImpl = (async () => {
      called = true;
      return toolCallResponse({});
    }) as unknown as typeof fetch;
    const result = await createGuestReply(testEnv(), [{ role: "user", content: "Do children stay free?" }], { fetchImpl });
    assert.equal(called, false);
    assert.equal(result.source, "script");
    assert.match(result.reply, /Children aged 5 and under who share the existing bed with their parents stay free/);
    assert.match(result.reply, /Children aged 6 to 17 are ₱300 extra per night/);
  });
  it("does not offer the calculator for an early check-in question, and answers with the policy script", async () => {
    assert.equal(hasStayIntent([{ role: "user", content: "Can we check in early? What time is the latest check-in?" }]), false);
    let called = false;
    const fetchImpl = (async () => {
      called = true;
      return toolCallResponse({ adults: 2, nights: 1 });
    }) as unknown as typeof fetch;
    const result = await createGuestReply(testEnv(), [{ role: "user", content: "Can we check in early? What time is the latest check-in?" }], { fetchImpl });
    assert.equal(called, false);
    assert.match(result.reply, /from 1:00 PM\) is free/);
    assert.match(result.reply, /until 10:00 PM/);
  });

  it("only sends the calculator tool when the guest asks for a priced stay", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const fetchImpl = (async (_u: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Hello" } }] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as unknown as typeof fetch;
    await createGuestReply(testEnv(), [{ role: "user", content: "Is there parking?" }], { fetchImpl });
    assert.equal(bodies[0].tools, undefined);
  });
  it("ignores a check-in date the guest never gave, even if the model invents one", async () => {
    const fetchImpl = (async () =>
      toolCallResponse({ adults: 3, children_ages: [4, 10], room_type: "Deluxe with Balcony", nights: 2, check_in_date: "2026-12-09" })) as unknown as typeof fetch;
    const result = await createGuestReply(testEnv(), [{ role: "user", content: "3 adults, kids aged 4 and 10, Deluxe with Balcony, 2 nights, how much?" }], { fetchImpl });
    assert.match(result.reply, /No check-in date was given/);
    assert.doesNotMatch(result.reply, /check-in 9 December/);
  });
});

describe("bed need from the guest's words", () => {
  it("reads sharing and needing a bed", async () => {
    const { inferChildrenNeedingBed } = await import("../src/xai.ts");
    assert.equal(inferChildrenNeedingBed("How much for 2 adults and a 10 year old sharing the bed?"), 0);
    assert.equal(inferChildrenNeedingBed("My 12 year old needs his own bed, how much extra?"), 1);
    assert.equal(inferChildrenNeedingBed("We need an extra bed for our 9 year old"), 1);
    assert.equal(inferChildrenNeedingBed("2 adults and 2 children aged 8 and 9, Deluxe, 1 night"), undefined);
  });
});
