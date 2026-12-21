import { bookingLine, CHILD_BED_POLICY, EARLY_LATE_POLICY, EMAIL, OCCUPANCY_POLICY, handoffSentence, PHONE, BOOKING_URL, SITE_URL, VISITOR_HOURS, LOUNGE_KARAOKE_HOURS } from "./knowledge.ts";

export type FollowUpClass =
  | "human"
  | "complaint"
  | "event"
  | "ferry"
  | "pool"
  | "payment-confirm"
  | "payment-dining"
  | "payment"
  | "activity-fee"
  | "early-late"
  | "visitor-hours"
  | "child-bed"
  | "job-email-issue"
  | "job-followup"
  | "job"
  | "attachment";

export function guestLanguage(text: string): "en" | "ceb" {
  if (
    /\b(unsa|asa|pila|tagpila|pwede|palihog|palihug|salamat|maayong|maayo|kanus-a|unsaon|kumusta|ambot|reserba|kaayo|buntag|ngano|nganong|wala|naa|kuwarto|kwarto|gabii|reklamo|kasal|iskedyul|oras|bayad|presyo|tawag|motawag|gusto|makigstorya|dili|naay|pasayloa|kumpirmado|trabaho|akong|nimo|inyong|diha)\b/i.test(
      text,
    )
  ) {
    return "ceb";
  }
  return "en";
}

export function followUpClass(userText: string, priorAssistant = ""): FollowUpClass | null {
  const text = userText.trim();
  if (!text) return null;
  if (text.includes(ATTACHMENT_MARKER)) return "attachment";
  if (isEmailInvalidIssue(text, priorAssistant)) return "job-email-issue";
  if (isJobAlreadySent(text, priorAssistant)) return "job-followup";
  if (isJobApplication(text)) return "job";
  if (asksForHuman(text)) return "human";
  if (isComplaintOrRefund(text)) return "complaint";
  if (isPaymentConfirmation(text)) return "payment-confirm";
  if (isDiningPaymentQuestion(text)) return "payment-dining";
  if (isFerryQuestion(text)) return "ferry";
  if (isPoolHoursQuestion(text)) return "pool";
  const poolFeeQuestion = isPoolFeeQuestion(text);
  if (isVisitorHoursQuestion(text) && !poolFeeQuestion) return "visitor-hours";
  if (isChildBedQuestion(text) && !poolFeeQuestion) return "child-bed";
  if (isPaymentQuestion(text)) return "payment";
  if (isActivityFeeQuestion(text)) return "activity-fee";
  if (isEarlyLateQuestion(text)) return "early-late";
  if (isEventQuote(text)) return "event";
  return null;
}

/** Marker text used when a Messenger or Instagram message arrives with a file or image attachment and no text. */
export const ATTACHMENT_MARKER = "[The sender sent a file or image attachment with no text.]";

/** True when the person is asking about a job, OJT, applying, or sending a resume, CV, or application. */
export function isJobApplication(text: string): boolean {
  if (/\b(r[eé]sum[eé]s?|curriculum vitae|cvs?|bio-?data|biodata|ojt|on-the-job|intern|internship)\b/i.test(text)) return true;
  if (/\bjob\s+(application|applicant|opening|openings|vacanc(y|ies)|offer|posting|inquiry)\b/i.test(text)) return true;
  if (/\b(hiring|job\s*seeker|looking for (a )?job|work for (you|the resort)|trabaho)\b/i.test(text)) return true;
  if (/\b(apply|applying|applicant|aplikar|mo-?apply)\b[^.?!]{0,40}\b(job|jobs|position|work|employment|staff|resort|here|trabaho|ojt|intern)\b/i.test(text)) return true;
  if (/\b(job|jobs|position|employment|trabaho|ojt|intern)\b[^.?!]{0,40}\b(apply|applying|application|applicant)\b/i.test(text)) return true;
  return false;
}

/** True when an applicant says they already sent or emailed their resume/application. */
export function isJobAlreadySent(text: string, priorAssistant = ""): boolean {
  const sent = /\b(already\s+(sent|emailed|submitted|applied)|sent\s+(my|the|our)\s+(r[eé]sum[eé]|cv|application|requirements|file)|emailed\s+(my|the|our)|nagpadala\s+na|na-?send\s+na|napadala\s+na)\b/i.test(text);
  if (!sent) return false;
  return isJobApplication(text) || priorAssistant.includes(EMAIL) || /\b(r[eé]sum[eé]|cv|application|ojt|intern|requirements|email)\b/i.test(text);
}

/** True when someone reports the resort email address as invalid, bounced, or not working. */
export function isEmailInvalidIssue(text: string, priorAssistant = ""): boolean {
  const problem = /\b(invalid|not\s+working|doesn'?t\s+work|does\s+not\s+work|bounced?|failed\s+to\s+send|can'?t\s+send|cannot\s+send|wrong\s+email|exact\s+email)\b/i.test(text);
  if (!problem) return false;
  return /\b(e-?mail|address|gmail|coastal-?calm)\b/i.test(text) || priorAssistant.includes(EMAIL);
}

/** Fixed short reply for job seekers. Never promises an interview and never discusses salary. */
export function jobApplicationReply(lang: "en" | "ceb"): string {
  if (lang === "ceb") {
    return `Salamat sa imong interes sa pag-apply sa D&D Coastal Calm Resort! Palihug ipadala ang imong resume o aplikasyon pinaagi sa email sa ${EMAIL}.`;
  }
  return `Thank you for your interest in working with D&D Coastal Calm Resort! Please email your resume or application to ${EMAIL}.`;
}

/** Reply when an applicant says they already sent their resume. */
export function jobFollowUpReply(lang: "en" | "ceb"): string {
  if (lang === "ceb") {
    return `Salamat sa pagpadala sa imong aplikasyon! Susihon sa among team ang inbox sa ${EMAIL} ug i-review kini.`;
  }
  return `Thank you for sending your application! Our team will check the inbox at ${EMAIL} and review it.`;
}

/** Reply when someone says the email address is invalid or not working. */
export function jobEmailIssueReply(lang: "en" | "ceb"): string {
  if (lang === "ceb") {
    return `Pasayloa sa kalisod sa email address. Ang eksaktong email address kay ${EMAIL} (naay hyphen sa tunga sa coastal ug calm). Kon dili gihapon mosulod, pwede pud nimo ipadala ang imong resume o file dinhi pinaagi sa Messenger attachment, ug i-forward kini sa among team.`;
  }
  return `I am sorry for the trouble with the email address. The exact email address is ${EMAIL} (with a hyphen between coastal and calm). If it still does not go through, you can also send your resume or file directly here as a Messenger attachment, and it will be forwarded to our team.`;
}

/** Neutral reply for a Messenger or Instagram file or image sent with no text (payment screenshot, photo of a problem, or a resume). */
export function attachmentReply(lang: "en" | "ceb"): string {
  if (lang === "ceb") {
    return `Salamat, nadawat namo ang imong file. Susihon kini sa among front desk team ug sila ang mobalik kanimo. Kon nag-apply ka ug trabaho, palihug ipadala ang imong resume pinaagi sa email sa ${EMAIL}.`;
  }
  return `Thank you, we received your file. Our front desk team will review it and follow up. If you are applying for a job, please email your resume to ${EMAIL}.`;
}

export function wantsBookingLink(userText: string): boolean {
  return /\b(book|booking|reserve|reservation|availability|rates?|special|price|prices|how much|pila|tagpila|reserba|rooms?|kuwarto|kwarto|photo|photos|picture|pictures|litrato|amenit(?:y|ies)|amenidad)\b/i.test(
    userText,
  );
}

export function asksForGuideLinks(userText: string): boolean {
  return /\b(link|website|site|photo|photos|picture|pictures|litrato|amenit(?:y|ies)|amenidad|availab|book|booking|reserve|reservation|reserba)\b/i.test(
    userText,
  );
}

export function guideLine(lang: "en" | "ceb"): string {
  if (lang === "ceb") {
    return `Tan-awa ang mga kuwarto, litrato, amenidad, direksyon, ug polisiya sa ${SITE_URL} I-check ang availability ug pag-book dinhi: ${BOOKING_URL}`;
  }
  return `See room details, photos, amenities, directions, and policies at ${SITE_URL} Check live availability and book directly at ${BOOKING_URL}`;
}

export function missingGuideLinks(reply: string, lang: "en" | "ceb"): string {
  const hasBooking = reply.includes(BOOKING_URL);
  const hasSite = reply.includes("https://coastal-calm.com");
  if (hasBooking && hasSite) return "";
  if (!hasBooking && !hasSite) return guideLine(lang);
  if (!hasSite) {
    if (lang === "ceb") return `Tan-awa ang mga kuwarto, litrato, amenidad, direksyon, ug polisiya sa ${SITE_URL}`;
    return `See room details, photos, amenities, directions, and policies at ${SITE_URL}`;
  }
  return bookingLine(lang);
}

export function fixedFollowUp(kind: FollowUpClass, lang: "en" | "ceb"): string {
  const close = handoffSentence(lang);
  if (lang === "ceb") {
    switch (kind) {
      case "attachment":
        return attachmentReply(lang);
      case "job":
        return jobApplicationReply(lang);
      case "job-followup":
        return jobFollowUpReply(lang);
      case "job-email-issue":
        return jobEmailIssueReply(lang);
      case "human":
        return close;
      case "complaint":
        return `Pasayloa mi. ${close}`;
      case "ferry":
        return `Wala koy kumpirmado nga iskedyul sa ferry, busa dili ko magtag-an. ${close}`;
      case "pool":
        return `Wala koy kumpirmado nga oras sa pool ug jacuzzi, busa dili ko magtag-an. ${close}`;
      case "payment-confirm":
        return `Salamat sa pagpahibalo bahin sa imong bayad. Susihon sa among front desk team ang imong bayad ug sila ang mobalik kanimo aron makumpirma ang imong booking. Mahimo pud ka motawag sa ${PHONE} o mag-email sa ${EMAIL}.`;
      case "payment-dining":
        return `Wala koy kumpirmado nga pamaagi sa pagbayad para sa dining o pagbayad sa resort mismo, busa dili ko magtag-an. ${close}`;
      case "payment":
        return `Sa among direct booking site, ${BOOKING_URL}, pwede na magbayad pinaagi sa bank transfer QR code nga makita sa checkout. Para sa Opening Special / Plan Ahead nga rate, kinahanglan i-book labing menos 3 ka adlaw daan ug magbayad ug 50% sa tibuok kantidad aron makumpirma ang rate ug reserbasyon. ${close}`;
      case "visitor-hours":
        return "Ang day use ug visitor hours kay 8:00 AM hangtod 10:00 PM. Ang mga bisita kinahanglan mo-uli sa 10:00 PM gawas kon naa silay pre-approved nga event, o mogamit sa lounge o karaoke panahon sa extended hours.";
      case "child-bed":
        return `${CHILD_BED_POLICY} ${OCCUPANCY_POLICY} Para sa extra bed, kontaka ang resort sa ${PHONE}.`;
      case "activity-fee":
        return `Naa mi karaoke ug billiards. Wala koy kumpirmado nga bayad, busa dili ko magtag-an. ${close}`;
      case "early-late":
        return `Ang check-in kay gikan 3:00 PM hangtod 10:00 PM (kon mas ulahi sa 10:00 PM, kinahanglan hangyoon una sa resort) ug ang check-out kay 11:00 AM. Ang sayo nga check-in ug late check-out kay subject sa availability, busa palihug hangyoa kini inig book. Ang sayo nga check-in hangtod 2 ka oras sa wala pa ang 3:00 PM (gikan 1:00 PM) kay libre, ug kon mas sayo pa niana, 25% sa room rate ang bayad. Ang late check-out hangtod 1 ka oras human sa 11:00 AM kay libre, ug ang mas ulahi nga check-out hangtod 5:00 PM kay 25% sa room rate. ${close}`;
      case "event":
        return `Naay Event Tent (hangtod 200 ka bisita), Function Hall (150 sa restaurant ug lounge), mga ocean patio, pool deck, ug bamboo structures. Wala koy presyo sa event o group package, busa dili ko magtag-an. ${close} ${bookingLine(lang)}`;
      default:
        return close;
    }
  }
  switch (kind) {
    case "attachment":
      return attachmentReply(lang);
    case "job":
      return jobApplicationReply(lang);
    case "job-followup":
      return jobFollowUpReply(lang);
    case "job-email-issue":
      return jobEmailIssueReply(lang);
    case "human":
      return close;
    case "complaint":
      return `I am sorry this has been frustrating. ${close}`;
    case "ferry":
      return `I do not have a confirmed ferry schedule, so I will not guess one. ${close}`;
    case "pool":
      return `I do not have confirmed pool or jacuzzi hours, so I will not guess them. ${close}`;
    case "payment-confirm":
      return `Thank you for letting us know about your payment. Our front desk team will check your payment and follow up to confirm your booking. You can also reach the resort at ${PHONE} or ${EMAIL}.`;
    case "payment-dining":
      return `I do not have confirmed payment methods for dining or on-site payments at the resort, so I will not guess. ${close}`;
    case "payment":
      return `On our direct booking site, ${BOOKING_URL}, you can pay by bank transfer QR code, which is offered at checkout. For the Opening Special / Plan Ahead rate, bookings must be made at least 3 days before arrival and a 50% deposit of the total booking amount is required to confirm the rate and reservation. ${close}`;
    case "visitor-hours":
      return VISITOR_HOURS;
    case "child-bed":
      return `${CHILD_BED_POLICY} ${OCCUPANCY_POLICY} For an extra bed, contact the resort at ${PHONE}.`;
    case "activity-fee":
      return `Karaoke and billiards are available. I do not have a confirmed fee, so I will not guess one. ${close}`;
    case "early-late":
      return `Check-in is from 3:00 PM until 10:00 PM (arrival after 10:00 PM must be arranged in advance) and check-out is 11:00 AM. ${EARLY_LATE_POLICY} ${close}`;
    case "event":
      return `We can host groups at the Event Tent (up to 200 guests), the Function Hall (150 across the restaurant and lounge), the ocean patios, the pool deck, and the bamboo structures. I do not have package prices. ${close} ${bookingLine(lang)}`;
    default:
      return close;
  }
}

export function finalizeGuestReply(
  userText: string,
  modelReply: string,
  priorAssistant = "",
): { reply: string; handoff: boolean } {
  const lang = guestLanguage(userText);
  const kind = followUpClass(userText, priorAssistant);
  let reply = (modelReply || "").replaceAll("[[HANDOFF]]", "").trim();

  if (kind) {
    reply = fixedFollowUp(kind, lang);
  }

  const noExtraHandoff = new Set<FollowUpClass>(["visitor-hours", "child-bed", "job", "job-followup", "job-email-issue", "attachment"]);
  if (kind && !noExtraHandoff.has(kind) && (!reply.includes(PHONE) || !reply.includes(EMAIL))) {
    reply = `${reply}\n\n${handoffSentence(lang)}`.trim();
  }
  if (kind === "visitor-hours" && asksAboutExtendedHours(userText) && !reply.includes(PHONE)) {
    const example = extendedSpendExample(userText);
    const extra =
      lang === "ceb"
        ? `${LOUNGE_KARAOKE_HOURS}${example ? ` ${example}` : ""} I-arrange kini sa resort sa ${PHONE}.`
        : `${LOUNGE_KARAOKE_HOURS}${example ? ` ${example}` : ""} Please arrange it with the resort at ${PHONE}.`;
    reply = `${reply} ${extra}`;
  }

  const alreadyShared =
    priorAssistant.includes(BOOKING_URL) && priorAssistant.includes("https://coastal-calm.com");
  const shouldLink = kind === "event" || (!kind && wantsBookingLink(userText));
  const repeatLinks = asksForGuideLinks(userText);
  if (kind === "event" && !reply.includes(BOOKING_URL)) {
    reply = `${reply}\n\n${bookingLine(lang)}`.trim();
  } else if (!kind && shouldLink && (repeatLinks || !alreadyShared)) {
    const extra = missingGuideLinks(reply, lang);
    if (extra) reply = `${reply}\n\n${extra}`.trim();
  }

  if (!reply) {
    reply = `${handoffSentence(lang)}\n\n${bookingLine(lang)}`;
  }

  return { reply, handoff: kind !== null };
}

/** Identifies conversations that need staff attention so they can be flagged in D1 and /admin/chats. */
export function detectAttention(
  userText: string,
  botReply: string,
  handoff: boolean,
  hasAttachments = false,
  priorAssistant = "",
): { needsAttention: boolean; reason?: string } {
  if (hasAttachments) return { needsAttention: true, reason: "attachment" };
  const kind = followUpClass(userText, priorAssistant);
  const attentionKinds = new Set<FollowUpClass>([
    "complaint",
    "human",
    "payment-confirm",
    "payment-dining",
    "event",
    "job-email-issue",
    "job-followup",
    "ferry",
    "pool",
    "activity-fee",
  ]);
  if (kind && attentionKinds.has(kind)) {
    return { needsAttention: true, reason: kind };
  }
  if (
    /\b(pa\s*reserve|pareserve|reserve\s+me|please\s+book|book\s+a\s+room|want\s+to\s+reserve|send\s+qr\s+code|confirm\s+(my|our)\s+(booking|reservation|payment))\b/i.test(
      userText,
    )
  ) {
    return { needsAttention: true, reason: "reservation-request" };
  }
  if (/configured for up to 8|confirm the (room )?arrangement|i-configure para sa hangtod 8/i.test(botReply)) {
    return { needsAttention: true, reason: "group-configuration" };
  }
  if (/front desk (staff|team) will (follow up|review|check|confirm)|mobalik kanimo/i.test(botReply)) {
    return { needsAttention: true, reason: "staff-followup" };
  }
  if (handoff && kind && kind !== "visitor-hours" && kind !== "child-bed" && kind !== "early-late" && kind !== "job" && kind !== "payment") {
    return { needsAttention: true, reason: kind };
  }
  return { needsAttention: false };
}

function asksForHuman(text: string): boolean {
  return (
    /\b(talk|speak|chat|connect)\s+(to|with)\s+(a\s+)?(human|person|staff|manager|agent|someone)\b/i.test(text) ||
    /\b(real person|front desk|human agent|customer service|general manager)\b/i.test(text) ||
    /\b(makigstorya|istoryahan)\b/i.test(text) ||
    /\b(tawag|tawga|motawag).{0,24}\b(staff|tao|tawo|manager)\b/i.test(text) ||
    /\bstaff please\b/i.test(text)
  );
}

function isComplaintOrRefund(text: string): boolean {
  if (!/\b(refund|reimburse|money back|compensation|compensate|complaint|complain|reklamo)\b/i.test(text)) {
    return false;
  }
  const asksPolicy = /\b(policy|policies|rule|rules|cancellation|cancel)\b/i.test(text);
  const demands = /\b(i want|i need|please refund|my money|demand|complaint|complain|reklamo|unhappy|terrible|worst)\b/i.test(
    text,
  );
  if (asksPolicy && !demands) return false;
  return true;
}

function isFerryQuestion(text: string): boolean {
  if (!/\b(ferry|ferries|sailing|boat schedule)\b/i.test(text)) return false;
  if (/\b(cancel|cancelled|canceled|credit|refund|policy|hardship)\b/i.test(text)) return false;
  return true;
}

function isPoolHoursQuestion(text: string): boolean {
  if (!/\b(pool|jacuzzi)\b/i.test(text)) return false;
  return /\b(hour|hours|open|opens|close|closes|closing|until|schedule|what time|kanus-a|oras)\b/i.test(text);
}

function isPaymentConfirmation(text: string): boolean {
  return /\b(nag\s*pay|nagbayad|already\s+paid|i\s+paid|we\s+paid|paid\s+(via|through|by|already|using)|sent\s+(the\s+)?payment|payment\s+confirmation|update\s+(ng|sa|on)?\s*confirmation|confirm\s+(my|our)\s+(payment|booking|reservation)|proof\s+of\s+payment|payment\s+receipt)\b/i.test(
    text,
  );
}

function isDiningPaymentQuestion(text: string): boolean {
  const pay = /\b(credit card|debit card|visa|mastercard|card|gcash|maya|paypal|cash|pay|payment|bayad)\b/i.test(text);
  const dining = /\b(dine[\s-]?in|dining|restaurant|walk[\s-]?in|on[\s-]?site|at the resort|front desk)\b/i.test(text);
  return pay && dining;
}

function isPaymentQuestion(text: string): boolean {
  return /\b(payment method|payment methods|mode of payment|how (can|do) (i|we) pay|do you accept|gcash|maya|paypal|credit card|debit card|visa|mastercard|bank transfer|bank deposit|qr code|qr)\b/i.test(
    text,
  );
}

function isChildBedQuestion(text: string): boolean {
  return /\b(children|child|kids?|extra bed|extra (adult|guest|person|people|pillow)s?|bunk|occupancy|under 5|5 years old)\b/i.test(text);
}

function isVisitorHoursQuestion(text: string): boolean {
  if (/\b(what time can we visit|when can we visit|can we visit|visitor hours|day use hours|day-use hours)\b/i.test(text)) {
    return true;
  }
  if (/\b(stay late|staying late|how late)\b/i.test(text)) return true;
  if (/\b(what time|when)\b/i.test(text) && /\b(visit|visitor|day use|day-use)\b/i.test(text)) return true;
  return /\b(karaoke|lounge)\b/i.test(text) && /\b(hour|hours|late|open|until|close|closes|closing|what time|how late|oras)\b/i.test(text);
}

function asksAboutExtendedHours(text: string): boolean {
  return /\b(late|karaoke|lounge|extended)\b/i.test(text);
}

export function extendedSpendExample(text: string): string {
  const hoursMatch = text.match(/\b(\d+)\s*hours?\b/i);
  const peopleMatch = text.match(/\b(\d+)\s*(?:people|persons|person|guests|pax)\b/i);
  if (!hoursMatch || !peopleMatch) return "";
  const hours = Number(hoursMatch[1]);
  const people = Number(peopleMatch[1]);
  if (!Number.isFinite(hours) || !Number.isFinite(people) || hours < 1 || people < 1) return "";
  if (people < 2) return "The minimum is 2 people.";
  const total = 100 * hours * people;
  const hourWord = hours === 1 ? "hour" : "hours";
  const personWord = people === 1 ? "person" : "people";
  const amount = "₱" + total.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `For example, ${people} ${personWord} for ${hours} ${hourWord} is ${amount}.`;
}

/** Pool or jacuzzi questions that are not about hours, so the model can quote the day-use pool and jacuzzi fees. */
function isPoolFeeQuestion(text: string): boolean {
  if (!/\b(pool|jacuzzi)\b/i.test(text) || /\bpool tables?\b/i.test(text)) return false;
  return !isPoolHoursQuestion(text);
}

function isActivityFeeQuestion(text: string): boolean {
  if (!/\b(karaoke|billiards|billiard|pool table)\b/i.test(text)) return false;
  if (/\b(hour|hours|late|open|until|close|closes|closing|what time|how late|oras|extended)\b/i.test(text)) return false;
  return true;
}

function isEarlyLateQuestion(text: string): boolean {
  return /\b(early check-?in|late check-?out|check-?in early|check-?out late|early arrival|latest check-?in|sayo nga check-?in)\b/i.test(text) || /\b(check[- ]?in|check[- ]?out)\b[^.?!]{0,20}\b(early|late)\b/i.test(text);
}

function isEventQuote(text: string): boolean {
  const event = /\b(wedding|kasal|reunion|seminar|conference|function hall|event tent|private event|corporate event|team building|event package|group package|group quote|event quote)\b/i.test(
    text,
  );
  const money = /\b(price|prices|cost|rate|rates|package|quote|quotation|how much|pila|tagpila|presyo|bayad)\b/i.test(text);
  if (event && money) return true;
  if (/\b(quote|quotation)\b/i.test(text) && /\b(event|wedding|group|function|tent|reunion|kasal)\b/i.test(text)) {
    return true;
  }
  const roomRateQuery =
    /\b(standard|deluxe|presidential)\s+(room|with\s+balcony|with\s+spa)\b/i.test(text) ||
    /\broom\s+rates?\b/i.test(text);
  if (roomRateQuery) return false;
  const headcount =
    /\b([1-9]\d+)\s*(?:people|persons|guests|pax)\b/i.test(text) ||
    /\b(?:group|party)\s+(?:of\s+)?([1-9]\d+)\b/i.test(text);
  return headcount && money;
}
