// Deterministic stay-total calculator. All guest-facing totals come from this file, never from model arithmetic.

export type Lang = "en" | "ceb";
export type RateWindow = "december" | "holiday" | "january" | "regular";

export const EXTRA_ADULT_PER_NIGHT = 500;
export const EXTRA_CHILD_BED_PER_NIGHT = 300;
// Children aged 5 and under sharing the existing bed are free and do not count toward room limits.
// Children aged 6 to 17 are PHP 300 extra per night and count toward room occupancy.
export const FREE_CHILD_MAX_AGE = 5;
export const MAX_CHILD_AGE = 17;
export const CONFIGURABLE_MAX_GUESTS = 8;
export const PLAN_AHEAD_MIN_DAYS = 3;

export interface RoomType {
  name: string;
  family: "standard" | "deluxe";
  rates: Record<RateWindow, { planAhead: number; flexible: number }>;
}

export const ROOM_TYPES: RoomType[] = [
  { name: "Standard", family: "standard", rates: { december: { planAhead: 1500, flexible: 1650 }, holiday: { planAhead: 2000, flexible: 2200 }, january: { planAhead: 2000, flexible: 2200 }, regular: { planAhead: 2520, flexible: 2800 } } },
  { name: "Standard with Balcony", family: "standard", rates: { december: { planAhead: 1600, flexible: 1800 }, holiday: { planAhead: 2150, flexible: 2400 }, january: { planAhead: 2150, flexible: 2400 }, regular: { planAhead: 2700, flexible: 3000 } } },
  { name: "Deluxe with Sunset Ocean View", family: "deluxe", rates: { december: { planAhead: 2150, flexible: 2400 }, holiday: { planAhead: 2900, flexible: 3200 }, january: { planAhead: 2900, flexible: 3200 }, regular: { planAhead: 3600, flexible: 4000 } } },
  { name: "Deluxe with Balcony", family: "deluxe", rates: { december: { planAhead: 2150, flexible: 2400 }, holiday: { planAhead: 2900, flexible: 3200 }, january: { planAhead: 2900, flexible: 3200 }, regular: { planAhead: 3600, flexible: 4000 } } },
  { name: "Deluxe with Spa Tub", family: "deluxe", rates: { december: { planAhead: 2150, flexible: 2400 }, holiday: { planAhead: 2900, flexible: 3200 }, january: { planAhead: 2900, flexible: 3200 }, regular: { planAhead: 3600, flexible: 4000 } } },
  { name: "Deluxe with Spa Tub and Balcony", family: "deluxe", rates: { december: { planAhead: 2300, flexible: 2550 }, holiday: { planAhead: 3100, flexible: 3450 }, january: { planAhead: 3100, flexible: 3450 }, regular: { planAhead: 3870, flexible: 4300 } } },
  { name: "Deluxe with Sunset Ocean View, Balcony and Spa", family: "deluxe", rates: { december: { planAhead: 2450, flexible: 2700 }, holiday: { planAhead: 3250, flexible: 3600 }, january: { planAhead: 3250, flexible: 3600 }, regular: { planAhead: 4050, flexible: 4500 } } },
];

export const ROOM_NAMES = ROOM_TYPES.map((r) => r.name);

// Peak nights (2-night minimum). Inclusive night dates.
const PEAK_RANGES: Array<[string, string]> = [
  ["2026-12-24", "2027-01-02"],
  ["2027-02-05", "2027-02-07"],
  ["2027-03-20", "2027-03-29"],
  ["2027-04-30", "2027-05-02"],
  ["2027-06-11", "2027-06-13"],
  ["2027-12-24", "2028-01-02"],
];
// Peak nights inside the Standard January promo window that use regular rates.
const STANDARD_PROMO_EXCLUDED: Array<[string, string]> = [
  ["2027-02-05", "2027-02-07"],
  ["2027-03-20", "2027-03-29"],
];

export interface StayInput {
  roomType?: string;
  nights?: number;
  adults?: number;
  childrenCount?: number;
  childrenAges?: number[];
  /** How many of the children need their own bed (relevant for children aged 5 and under; children aged 6 to 17 are always PHP 300/night). */
  childrenNeedingBed?: number;
  /** Ages of the children who need their own bed, when known. */
  childrenNeedingBedAges?: number[];
  checkInDate?: string;
  language?: Lang;
}

export type StayQuote =
  | { status: "ok"; text: string; planAheadTotal: number; flexibleTotal: number; extrasPerNight: number; planAheadAvailable: boolean }
  | { status: "missing" | "over_capacity" | "invalid"; text: string };

export function formatPeso(n: number): string {
  return "₱" + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export function manilaToday(now: Date = new Date()): string {
  const manila = new Date(now.getTime() + 8 * 3600 * 1000);
  return manila.toISOString().slice(0, 10);
}

function inRanges(iso: string, ranges: Array<[string, string]>): boolean {
  return ranges.some(([a, b]) => iso >= a && iso <= b);
}

export function addDays(iso: string, days: number): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(fromIso: string, toIso: string): number {
  const a = Date.parse(fromIso + "T00:00:00Z");
  const b = Date.parse(toIso + "T00:00:00Z");
  return Math.round((b - a) / (24 * 3600 * 1000));
}

export function isValidIsoDate(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const d = new Date(iso + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso;
}

export function rateWindowForNight(room: RoomType, nightIso: string): RateWindow {
  if (nightIso < "2027-01-01") {
    // Holiday nights (owner approved 16 Dec 2026): holiday rates equal to the January Grand Opening rates.
    if (nightIso === "2026-12-24" || nightIso === "2026-12-25" || nightIso === "2026-12-31") return "holiday";
    return "december";
  }
  if (room.name === "Standard") {
    if (nightIso <= "2027-03-31" && !inRanges(nightIso, STANDARD_PROMO_EXCLUDED)) return "january";
    return "regular";
  }
  if (nightIso <= "2027-01-31") return "january";
  return "regular";
}

const WINDOW_LABEL: Record<Lang, Record<RateWindow, string>> = {
  en: { december: "December 2026 Opening Special", holiday: "Holiday rate (24, 25 and 31 December)", january: "January 2027 Grand Opening Special", regular: "Regular rate" },
  ceb: { december: "December 2026 Opening Special", holiday: "Holiday nga rate (24, 25 ug 31 Disyembre)", january: "January 2027 Grand Opening Special", regular: "Regular nga rate" },
};

export function matchRoom(name: string | undefined): RoomType | undefined {
  if (!name) return undefined;
  const key = name.toLowerCase().replace(/&/g, "and").replace(/\s+/g, " ").trim();
  const alias: Record<string, string> = {
    presidential: "Deluxe with Sunset Ocean View, Balcony and Spa",
    "presidential room": "Deluxe with Sunset Ocean View, Balcony and Spa",
    "presidential tier": "Deluxe with Sunset Ocean View, Balcony and Spa",
    "standard room": "Standard",
    "standard with balcony room": "Standard with Balcony",
  };
  const target = (alias[key] ?? key).toLowerCase();
  return ROOM_TYPES.find((r) => r.name.toLowerCase() === target);
}

function listAges(ages: number[], and = "and"): string {
  if (ages.length <= 1) return ages.join("");
  return `${ages.slice(0, -1).join(", ")} ${and} ${ages[ages.length - 1]}`;
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

export interface Extras {
  extraAdults: number;
  /** Children aged 5 and under who share the existing bed with their parents: free. */
  freeChildren: number[];
  /** Paid children: all children aged 6 to 17, plus any child aged 5 and under needing their own bed (PHP 300 each per night). */
  bedChildren: number[];
  perNight: number;
}

export function computeExtras(adults: number, ages: number[], childrenNeedingBed = 0, bedAges: number[] = []): Extras {
  const extraAdults = Math.max(0, adults - 2);
  // Dec 18 rule: children aged 6 to 17 are always PHP 300 per night and count toward occupancy.
  // Children aged 5 and under sharing the existing bed are free; if they need their own bed, they are PHP 300 per night.
  const olderChildren = ages.filter((a) => a > FREE_CHILD_MAX_AGE);
  const youngRemaining = ages.filter((a) => a <= FREE_CHILD_MAX_AGE);
  const youngBed: number[] = [];

  for (const age of bedAges) {
    if (age > FREE_CHILD_MAX_AGE) continue;
    const i = youngRemaining.indexOf(age);
    if (i >= 0) youngBed.push(...youngRemaining.splice(i, 1));
  }
  const extraYoungNeed = Math.max(0, Math.floor(childrenNeedingBed) - olderChildren.length - youngBed.length);
  youngRemaining.sort((a, b) => b - a);
  for (let i = 0; i < extraYoungNeed && youngRemaining.length > 0; i++) {
    youngBed.push(youngRemaining.shift() as number);
  }

  const paid = [...olderChildren, ...youngBed].sort((a, b) => a - b);
  const free = youngRemaining.sort((a, b) => a - b);

  return {
    extraAdults,
    freeChildren: free,
    bedChildren: paid,
    perNight: extraAdults * EXTRA_ADULT_PER_NIGHT + paid.length * EXTRA_CHILD_BED_PER_NIGHT,
  };
}

const T = {
  en: {
    needIntro: "To calculate your total I need a few more details.",
    adults: "how many adults (age 18 and over)",
    ages: "the age of each child",
    room: "the room type",
    nights: "how many nights",
    date: "your check-in date",
    send: "Please send everything in one message, for example: \"3 adults, children aged 4 and 10, Deluxe with Balcony, 2 nights from 24 December\".",
    roomsList: "Room types: ",
    extrasHeader: "Extra-person charges for your group, per night:",
    extraAdults: (n: number, per: number) => `${n} extra ${plural(n, "adult", "adults")} x ${formatPeso(per)} (includes the extra bed or bed space)`,
    paidChild: (age: number, per: number) =>
      age <= FREE_CHILD_MAX_AGE ? `Child aged ${age} needing a bed: ${formatPeso(per)}` : `Child aged ${age} (6 to 17): ${formatPeso(per)}`,
    freeChild: (ages: number[]) => `${plural(ages.length, "Child", "Children")} aged ${listAges(ages)} sharing the existing bed: free`,
    noExtras: "No extra-person charges: the room rate for 2 adults covers your group.",
    perNightTotal: (n: number) => `Extra-person charges per night: ${formatPeso(n)}`,
    stay: (room: string, nights: number, date: string) => `Stay estimate: ${room}, ${nights} ${plural(nights, "night", "nights")}, check-in ${date}`,
    guests: (a: number, ages: number[]) => `Guests: ${a} ${plural(a, "adult", "adults")}${ages.length ? `, ${ages.length} ${plural(ages.length, "child", "children")} (${plural(ages.length, "age", "ages")} ${ages.join(", ")})` : ""}`,
    roomLines: "Room rate (base, for 2 adults):",
    roomLineBoth: (label: string, nights: number, pa: number, fx: number) => `${label}: ${nights} ${plural(nights, "night", "nights")}, Plan Ahead ${formatPeso(pa)} per night, Flexible ${formatPeso(fx)} per night`,
    roomLineFlexOnly: (label: string, nights: number, fx: number) => `${label}: ${nights} ${plural(nights, "night", "nights")}, Flexible ${formatPeso(fx)} per night`,
    extraAdultsTotal: (n: number, per: number, nights: number) => `Extra ${plural(n, "adult", "adults")}: ${n} x ${formatPeso(per)} x ${nights} ${plural(nights, "night", "nights")} = ${formatPeso(n * per * nights)}`,
    paidChildrenTotal: (ages: number[], per: number, nights: number) => `Extra ${plural(ages.length, "child", "children")} (${plural(ages.length, "age", "ages")} ${ages.join(", ")}): ${ages.length} x ${formatPeso(per)} x ${nights} ${plural(nights, "night", "nights")} = ${formatPeso(ages.length * per * nights)}`,
    youngBedNote: "This assumes children aged 5 and under share the existing bed with parents (free). If a child aged 5 and under needs their own bed, add ₱300 per night.",
    totalPA: "Total, Plan Ahead (non-refundable)",
    totalFX: "Total, Flexible (free cancellation until 3:00 PM, three days before check-in)",
    planAheadUnavailable: "The Opening Special / Plan Ahead rate is available only for bookings made at least 3 days before arrival, so the Flexible rate applies for this check-in date.",
    planAheadTerms: "Opening Special / Plan Ahead rate: available only for bookings made at least 3 days before arrival, and a payment of 50% of the total booking amount is required to confirm this rate and the reservation.",
    notIncluded: "Not included: breakfast (₱250 per person per night when booked in advance with the room), extra pillow (₱50 per night), port transfers. The Senior and PWD discount does not stack with Plan Ahead.",
    assumedDate: (d: string) => `No check-in date was given, so I used today (${d}) to pick the rate. Send your check-in date for the exact total.`,
    peakNote: "Some of these nights are peak dates, which have a 2-night minimum.",
    longNote: "For dates after 31 March 2027 these are regular rates. The live price shows on the booking page.",
    standardCap: (room: string) => `A ${room} room holds a maximum of 2 adults plus 1 child aged 6 to 17, so it cannot take extra adults.`,
    freeKidsNote: "Children aged 5 and under sharing the existing bed are free and do not count toward the room's maximum.",
    deluxeCap: "Standard Deluxe rooms hold up to 5 guests in total, not counting children aged 5 and under sharing the existing bed.",
    doesNotFit: (room: string, a: number, c: number, g: number) => `Your group of ${a} ${plural(a, "adult", "adults")} and ${c} ${plural(c, "child", "children")} aged 6 to 17 (${g} guests counted toward the room limit) does not fit in one ${room} room.`,
    option: "Option",
    deluxeOption: "One Deluxe room (up to 5 guests):",
    twoRooms: "Or two rooms, with adjoining rooms available. Tell me how you would split the group and I will calculate each room.",
    sameRate: "Deluxe with Sunset Ocean View and Deluxe with Spa Tub have the same rate. Deluxe with Spa Tub and Balcony and the Presidential tier room cost more.",
    pastDate: "That check-in date has already passed. Please send a check-in date from today onward.",
    badInput: "I could not read those guest details. Please send the number of adults (age 18 and over) and the age of each child.",
    configurableUpTo8: "Some of our rooms can be configured for up to 8 adults. Please contact the resort at +63 956 172 9081 so our team can confirm the room arrangement and price for your group. Adjoining rooms and multiple rooms are also available if you prefer. Extra-person charges are ₱500 per extra adult and ₱300 per child aged 6 to 17 per night.",
    tooMany: "For more than 8 guests, please book 2 or more rooms. Adjoining rooms are available. Tell me how you would split the group and I will calculate each room, or contact the resort at +63 956 172 9081.",
    childAgeBad: "Children are guests aged 17 and under. Please send each child's age as a whole number from 0 to 17.",
  },
  ceb: {
    needIntro: "Aron makalkulo ang imong total, kinahanglan pa nako ang pipila ka detalye.",
    adults: "pila ka hamtong (18 anyos pataas)",
    ages: "ang edad sa matag bata",
    room: "ang klase sa kwarto",
    nights: "pila ka gabii",
    date: "ang imong check-in nga petsa",
    send: "Palihug ipadala tanan sa usa ka mensahe, pananglitan: \"3 ka hamtong, mga bata nga 4 ug 10 anyos, Deluxe with Balcony, 2 ka gabii gikan sa Disyembre 24\".",
    roomsList: "Mga klase sa kwarto: ",
    extrasHeader: "Dugang nga bayad sa tawo para sa inyong grupo, kada gabii:",
    extraAdults: (n: number, per: number) => `${n} ka extra nga hamtong x ${formatPeso(per)} (apil na ang extra bed o lugar sa pagbatok)`,
    paidChild: (age: number, per: number) =>
      age <= FREE_CHILD_MAX_AGE ? `Bata nga ${age} anyos nga nanginahanglan ug kama: ${formatPeso(per)}` : `Bata nga ${age} anyos (6 hangtod 17): ${formatPeso(per)}`,
    freeChild: (ages: number[]) => `${plural(ages.length, "Bata", "Mga bata")} nga ${listAges(ages, "ug")} anyos nga mag-share sa kasamtangang kama: libre`,
    noExtras: "Walay extra nga bayad sa tawo: ang rate sa kwarto para sa 2 ka hamtong sakop na ang inyong grupo.",
    perNightTotal: (n: number) => `Dugang nga bayad sa tawo kada gabii: ${formatPeso(n)}`,
    stay: (room: string, nights: number, date: string) => `Banabana sa pagpuyo: ${room}, ${nights} ka gabii, check-in ${date}`,
    guests: (a: number, ages: number[]) => `Mga bisita: ${a} ka hamtong${ages.length ? `, ${ages.length} ka bata (${plural(ages.length, "edad", "mga edad")} ${ages.join(", ")})` : ""}`,
    roomLines: "Rate sa kwarto (base, para sa 2 ka hamtong):",
    roomLineBoth: (label: string, nights: number, pa: number, fx: number) => `${label}: ${nights} ka gabii, Plan Ahead ${formatPeso(pa)} kada gabii, Flexible ${formatPeso(fx)} kada gabii`,
    roomLineFlexOnly: (label: string, nights: number, fx: number) => `${label}: ${nights} ka gabii, Flexible ${formatPeso(fx)} kada gabii`,
    extraAdultsTotal: (n: number, per: number, nights: number) => `Extra nga hamtong: ${n} x ${formatPeso(per)} x ${nights} ka gabii = ${formatPeso(n * per * nights)}`,
    paidChildrenTotal: (ages: number[], per: number, nights: number) => `Extra nga bata (edad ${ages.join(", ")}): ${ages.length} x ${formatPeso(per)} x ${nights} ka gabii = ${formatPeso(ages.length * per * nights)}`,
    youngBedNote: "Giisip niini nga ang mga bata nga 5 anyos paubos mag-share sa kasamtangang kama uban sa ginikanan (libre). Kon ang bata nga 5 anyos paubos nanginahanglan ug kaugalingong kama, dugang ₱300 kada gabii.",
    totalPA: "Total, Plan Ahead (non-refundable)",
    totalFX: "Total, Flexible (libre ang pag-cancel hangtod 3:00 PM, tulo ka adlaw sa wala pa ang check-in)",
    planAheadUnavailable: "Ang Opening Special / Plan Ahead nga rate magamit lang kon i-book labing menos 3 ka adlaw sa wala pa ang pag-abot, busa ang Flexible nga rate ang magamit para niini nga petsa.",
    planAheadTerms: "Opening Special / Plan Ahead nga rate: magamit lang kon i-book labing menos 3 ka adlaw sa wala pa ang pag-abot, ug gikinahanglan ang 50% nga bayad sa tibuok kantidad aron makumpirma ang rate ug reserbasyon.",
    notIncluded: "Dili apil: breakfast (₱250 kada tawo kada gabii kon i-book daan uban sa kwarto), extra nga unlan (₱50 kada gabii), port transfer. Ang Senior ug PWD discount dili mag-stack sa Plan Ahead.",
    assumedDate: (d: string) => `Wala ka maghatag ug check-in nga petsa, busa gigamit nako ang karon (${d}) sa pagpili sa rate. Ipadala ang imong check-in nga petsa para sa eksaktong total.`,
    peakNote: "Ang pipila niini nga gabii kay peak dates, nga naay 2-ka-gabii nga minimum.",
    longNote: "Para sa mga petsa human sa 31 Marso 2027, regular rates kini. Ang live nga presyo makita sa booking page.",
    standardCap: (room: string) => `Ang ${room} nga kwarto kay hangtod 2 ka hamtong ug 1 ka bata nga 6 hangtod 17 anyos lang, busa dili makadawat ug extra nga hamtong.`,
    freeKidsNote: "Ang mga bata nga 5 anyos paubos nga mag-share sa kasamtangang kama kay libre ug dili apil sa limit sa kwarto.",
    deluxeCap: "Ang standard Deluxe nga kwarto kay hangtod 5 ka bisita sa kinatibuk-an, walay labot ang mga bata nga 5 anyos paubos nga mag-share sa kasamtangang kama.",
    doesNotFit: (room: string, a: number, c: number, g: number) => `Ang inyong grupo nga ${a} ka hamtong ug ${c} ka bata nga 6 hangtod 17 anyos (${g} ka bisita nga giapil sa limit) dili masulod sa usa ka ${room} nga kwarto.`,
    option: "Opsyon",
    deluxeOption: "Usa ka Deluxe nga kwarto (hangtod 5 ka bisita):",
    twoRooms: "O duha ka kwarto, naay adjoining rooms. Ingna ko unsaon ninyo pagbahin ang grupo ug akong kalkulohon ang matag kwarto.",
    sameRate: "Parehas ang rate sa Deluxe with Sunset Ocean View ug Deluxe with Spa Tub. Mas mahal ang Deluxe with Spa Tub and Balcony ug ang Presidential.",
    pastDate: "Milabay na kana nga petsa sa check-in. Palihug ipadala ang petsa gikan karon pataas.",
    badInput: "Wala nako masabti ang mga detalye sa bisita. Palihug ipadala pila ka hamtong (18 anyos pataas) ug ang edad sa matag bata.",
    configurableUpTo8: "Naa mi mga kuwarto nga mahimong i-configure para sa hangtod 8 ka hamtong. Palihug kontaka ang resort sa +63 956 172 9081 aron makumpirma sa among team ang arrangement sa kuwarto ug ang presyo para sa inyong grupo. Naa pud mi adjoining rooms ug daghang kuwarto kon gusto ninyo. Ang dugang nga bayad sa tawo kay ₱500 kada extra nga hamtong ug ₱300 kada bata nga 6 hangtod 17 anyos kada gabii.",
    tooMany: "Para sa sobra sa 8 ka bisita, palihug pag-book ug 2 o mas daghan pang kwarto. Naa mi adjoining rooms. Ingna ko unsaon ninyo pagbahin ang grupo ug akong kalkulohon ang matag kwarto, o kontaka ang resort sa +63 956 172 9081.",
    childAgeBad: "Ang bata kay 17 anyos paubos. Palihug ipadala ang edad sa matag bata gikan 0 hangtod 17.",
  },
};

function isInt(n: unknown, min: number, max: number): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;
}

function extrasLines(lang: Lang, e: Extras): string[] {
  const t = T[lang];
  const lines: string[] = [];
  if (e.extraAdults > 0) lines.push(t.extraAdults(e.extraAdults, EXTRA_ADULT_PER_NIGHT));
  for (const age of e.bedChildren) lines.push(t.paidChild(age, EXTRA_CHILD_BED_PER_NIGHT));
  if (e.freeChildren.length > 0) lines.push(t.freeChild(e.freeChildren));
  return lines;
}

function fmtDate(iso: string): string {
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${months[m - 1]} ${y}`;
}

interface Breakdown {
  planAheadTotal: number;
  flexibleTotal: number;
  lines: string[];
  hasPeak: boolean;
  afterMarch: boolean;
  hasDecember: boolean;
}

function buildBreakdown(
  room: RoomType,
  nights: number,
  checkIn: string,
  e: Extras,
  lang: Lang,
  ages: number[],
  adults: number,
  planAheadAllowed: boolean,
): Breakdown {
  const t = T[lang];
  const perWindow = new Map<RateWindow, { n: number; pa: number; fx: number }>();
  let paSum = 0;
  let fxSum = 0;
  let hasPeak = false;
  let afterMarch = false;
  let hasDecember = false;
  for (let i = 0; i < nights; i++) {
    const night = addDays(checkIn, i);
    const w = rateWindowForNight(room, night);
    const r = room.rates[w];
    paSum += r.planAhead;
    fxSum += r.flexible;
    const cur = perWindow.get(w) ?? { n: 0, pa: r.planAhead, fx: r.flexible };
    cur.n += 1;
    perWindow.set(w, cur);
    if (w === "december" && night >= "2026-12-01") hasDecember = true;
    if (inRanges(night, PEAK_RANGES)) hasPeak = true;
    if (night > "2027-03-31") afterMarch = true;
  }
  const lines: string[] = [];
  lines.push(t.stay(room.name, nights, fmtDate(checkIn)));
  lines.push(t.guests(adults, ages));
  lines.push("");
  lines.push(t.roomLines);
  for (const w of ["december", "holiday", "january", "regular"] as RateWindow[]) {
    const v = perWindow.get(w);
    if (v) {
      lines.push(
        "- " +
          (planAheadAllowed
            ? t.roomLineBoth(WINDOW_LABEL[lang][w], v.n, v.pa, v.fx)
            : t.roomLineFlexOnly(WINDOW_LABEL[lang][w], v.n, v.fx)),
      );
    }
  }
  let extrasTotal = 0;
  if (e.extraAdults > 0) {
    lines.push(t.extraAdultsTotal(e.extraAdults, EXTRA_ADULT_PER_NIGHT, nights));
    extrasTotal += e.extraAdults * EXTRA_ADULT_PER_NIGHT * nights;
  }
  if (e.bedChildren.length > 0) {
    lines.push(t.paidChildrenTotal(e.bedChildren, EXTRA_CHILD_BED_PER_NIGHT, nights));
    extrasTotal += e.bedChildren.length * EXTRA_CHILD_BED_PER_NIGHT * nights;
  }
  if (e.freeChildren.length > 0) lines.push(t.freeChild(e.freeChildren));
  if (e.extraAdults === 0 && e.bedChildren.length === 0) lines.push(t.noExtras);
  lines.push("");
  const pa = paSum + extrasTotal;
  const fx = fxSum + extrasTotal;
  if (planAheadAllowed) {
    lines.push(`${t.totalPA}: ${formatPeso(pa)}`);
  }
  lines.push(`${t.totalFX}: ${formatPeso(fx)}`);
  return { planAheadTotal: pa, flexibleTotal: fx, lines, hasPeak, afterMarch, hasDecember };
}

export function quoteStay(input: StayInput, today: string = manilaToday()): StayQuote {
  const lang: Lang = input.language === "ceb" ? "ceb" : "en";
  const t = T[lang];
  const needingBedAgesHint = input.childrenNeedingBedAges ?? [];
  const room = matchRoom(input.roomType);

  // Validate and normalise the guests.
  let ages: number[] | undefined;
  if (Array.isArray(input.childrenAges) && input.childrenAges.length > 0) {
    if (!input.childrenAges.every((a) => isInt(a, 0, 99))) return { status: "invalid", text: t.childAgeBad };
    ages = [...input.childrenAges];
  }
  let adults = input.adults;
  if (adults !== undefined && !isInt(adults, 0, 50)) return { status: "invalid", text: t.badInput };
  const count = input.childrenCount;
  if (count !== undefined && !isInt(count, 0, 50)) return { status: "invalid", text: t.badInput };
  // Anyone aged 18 or over counts as an adult.
  let declaredChildren = Math.max(count ?? 0, ages?.length ?? 0);
  if (ages) {
    const grown = ages.filter((a) => a > MAX_CHILD_AGE).length;
    if (grown > 0) {
      ages = ages.filter((a) => a <= MAX_CHILD_AGE);
      adults = (adults ?? 0) + grown;
      declaredChildren = Math.max(declaredChildren - grown, ages.length);
    }
  }
  // Children without a stated age: ask. No mention of children: none.
  const agesKnown = ages ? ages.length : 0;
  const agesMissing = declaredChildren > agesKnown;
  let needingBed = 0;
  let bedKnown = true;
  let bedAges: number[] = [];
  const need = input.childrenNeedingBed;
  if (need !== undefined) {
    if (!isInt(need, 0, 50)) return { status: "invalid", text: t.badInput };
    needingBed = need;
  } else if (agesMissing || (ages ?? []).length === 0) {
    needingBed = 0;
  } else {
    bedKnown = false;
  }
  if (needingBed > 0 && ages && !agesMissing) {
    bedAges = ages.filter((a) => needingBedAgesHint.includes(a));
  }

  // Early check for groups of 6 to 8 counted guests even if room/nights/date are not all given.
  if (adults !== undefined && adults >= 1 && !agesMissing) {
    const chNow = ages ?? [];
    const countedNow = chNow.filter((x) => x > FREE_CHILD_MAX_AGE).length;
    const totalCounted = adults + countedNow;
    if (totalCounted > 5 && totalCounted <= CONFIGURABLE_MAX_GUESTS) {
      return { status: "over_capacity", text: t.configurableUpTo8 };
    }
    if (totalCounted > CONFIGURABLE_MAX_GUESTS) {
      return { status: "over_capacity", text: t.tooMany };
    }
  }

  const missing: string[] = [];
  if (adults === undefined || adults < 1) missing.push(t.adults);
  if (agesMissing) missing.push(t.ages);
  if (!room) missing.push(t.room);
  if (!isInt(input.nights, 1, 60)) missing.push(t.nights);
  let checkIn = input.checkInDate;
  if (checkIn !== undefined && !isValidIsoDate(checkIn)) checkIn = undefined;
  if (!checkIn) missing.push(t.date);
  else if (checkIn < today) return { status: "invalid", text: t.pastDate };

  // A missing check-in date alone should not block the quote: price it from today and say so.
  let assumedDate = false;
  if (!checkIn && missing.length === 1) {
    checkIn = today;
    assumedDate = true;
    missing.length = 0;
  }
  const dateNote = assumedDate ? `\n\n${t.assumedDate(fmtDate(today))}` : "";

  const askLines = (): string => {
    const parts: string[] = [t.needIntro, "- " + missing.join("\n- ")];
    if (!room) parts.push(t.roomsList + ROOM_NAMES.join(", ") + ".");
    parts.push(t.send);
    return parts.join("\n");
  };

  if (missing.length > 0) {
    const preface: string[] = [];
    if (adults !== undefined && adults >= 1 && !agesMissing) {
      const e = computeExtras(adults, ages ?? [], needingBed, bedAges);
      preface.push(t.extrasHeader);
      const lines = extrasLines(lang, e);
      if (lines.length === 0) preface.push(t.noExtras);
      else {
        preface.push(...lines.map((l) => "- " + l));
        preface.push(t.perNightTotal(e.perNight));
      }
      if (!bedKnown && e.freeChildren.length > 0) preface.push(t.youngBedNote);
      preface.push("");
    }
    return { status: "missing", text: preface.join("\n") + askLines() };
  }

  const a = adults as number;
  const ch = ages ?? [];
  const r = room as RoomType;
  const n = input.nights as number;
  const e = computeExtras(a, ch, needingBed, bedAges);
  // Occupancy: children aged 5 or under sharing a bed do not count toward the room's maximum.
  // Children aged 6 to 17 count toward occupancy.
  const countedChildren = ch.filter((x) => x > FREE_CHILD_MAX_AGE).length;
  const guests = a + countedChildren;
  const planAheadAllowed = daysBetween(today, checkIn as string) >= PLAN_AHEAD_MIN_DAYS;

  // Capacity.
  if (r.family === "standard") {
    if (a > 2 || countedChildren > 1) {
      return {
        status: "over_capacity",
        text: capacityAnswer(r, a, ch, n, checkIn as string, lang, guests, needingBed, bedAges, planAheadAllowed) + dateNote,
      };
    }
  } else {
    if (guests > 5 && guests <= CONFIGURABLE_MAX_GUESTS) {
      return { status: "over_capacity", text: t.configurableUpTo8 };
    }
    if (guests > CONFIGURABLE_MAX_GUESTS) {
      return { status: "over_capacity", text: t.tooMany };
    }
  }
  if (a < 1) return { status: "invalid", text: t.badInput };

  const b = buildBreakdown(r, n, checkIn as string, e, lang, ch, a, planAheadAllowed);
  const lines = [...b.lines];
  const notes: string[] = [];
  if (!planAheadAllowed) {
    notes.push(t.planAheadUnavailable);
  } else {
    notes.push(t.planAheadTerms);
  }
  if (b.hasPeak) notes.push(t.peakNote);
  if (b.afterMarch) notes.push(t.longNote);
  if (!bedKnown && e.freeChildren.length > 0) lines.push("", t.youngBedNote);
  lines.push("", t.notIncluded, ...notes);
  return {
    status: "ok",
    text: lines.join("\n") + dateNote,
    planAheadTotal: b.planAheadTotal,
    flexibleTotal: b.flexibleTotal,
    extrasPerNight: e.perNight,
    planAheadAvailable: planAheadAllowed,
  };
}

function capacityAnswer(
  room: RoomType,
  a: number,
  ch: number[],
  n: number,
  checkIn: string,
  lang: Lang,
  guests: number,
  needingBed: number,
  bedAges: number[],
  planAheadAllowed: boolean,
): string {
  const t = T[lang];
  const counted = ch.filter((x) => x > FREE_CHILD_MAX_AGE).length;
  const out: string[] = [t.doesNotFit(room.name, a, counted, guests), t.standardCap(room.name), t.freeKidsNote];
  if (guests <= 5) {
    const deluxe = ROOM_TYPES.find((r) => r.name === "Deluxe with Balcony") as RoomType;
    const e = computeExtras(a, ch, needingBed, bedAges);
    const b = buildBreakdown(deluxe, n, checkIn, e, lang, ch, a, planAheadAllowed);
    out.push("", `${t.option} 1. ${t.deluxeOption}`, ...b.lines, "", t.sameRate, "", `${t.option} 2. ${t.twoRooms}`);
  } else if (guests <= CONFIGURABLE_MAX_GUESTS) {
    out.push("", t.configurableUpTo8);
  } else {
    out.push("", t.tooMany);
  }
  return out.join("\n");
}
