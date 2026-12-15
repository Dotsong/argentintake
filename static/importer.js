/* Import an intake from an email, text message, voicemail transcript, referral letter,
   web-form notification, PDF or scanned paper form. Runs entirely in the browser (no AI
   service, nothing leaves the computer). The parser fills what it can; an agent reviews
   everything before it is saved. Same approach as MeridianDesk's importer. */

const IMPORT_SAMPLES = [
  { title: "Email: turning 65", file: "1 - Email - turning 65.eml", text:
`From: Linda Alvarez <linda.alvarez@example.com>
To: info@example.com
Subject: Help with Medicare - turning 65 in April
Date: Mon, 7 Dec 2026 09:14:22 -0500

Hello,

A coworker gave me your name. I turn 65 on April 18 and I'm retiring from the school district at the end of April, so my employer insurance ends April 30. I haven't signed up for Medicare yet and honestly I don't know where to start.

I was born 04/18/1962 and I live in Marietta, GA 30062 (Cobb County). I take atorvastatin 20 mg once a day and levothyroxine 75 mcg every morning, and I use the CVS on Roswell Road. I really want to keep my cardiologist, Dr. Sanjay Patel, and my primary care doctor, Dr. Emily Hart. Dental coverage would be nice too.

I'd prefer to meet in person if possible. Weekday mornings are best.

Thank you,
Linda Alvarez
(555) 214-8890` },
  { title: "Text message: doctor leaving network", file: "2 - Text message - plan change.txt", text:
`hi this is frank deluca. my humana advantage plan is dropping my heart doctor next year and i want to switch to something that keeps him. on eliquis and metformin. can someone call me back asap? 555-301-8826` },
  { title: "Website form: moved states", file: "3 - Website form - moved.txt", text:
`New submission from: Contact form (agency website)

Name: Priya Raman
Email: priya.raman@example.com
Phone: +1 555 418 2290
ZIP code: 33704
Date of birth: 1956-11-22
Medicare number: 1EG4-TE5-MK73

Message:
I moved from Columbus, Ohio to St. Petersburg in November. I have a Mutual of Omaha Medicare Supplement Plan G and a Wellcare Part D drug plan from Ohio. Do I need to change anything now that I've moved? I take Jardiance 10 mg daily and lisinopril 20 mg. Please email me - I work part time and can't always pick up.` },
  { title: "Referral letter: nursing home", file: "4 - Referral letter - nursing home.txt", text:
`Maple Grove Care Center
2200 Oak Hollow Drive, Bayview

December 9, 2026

Re: Dorothy Kim   DOB: 02/11/1951
Phone: (555) 760-3381

Dear Medicare Advisor,

I am the social worker at Maple Grove Care Center and I am referring Mrs. Dorothy Kim, a long-term resident, for help reviewing her Medicare coverage. She has full Medicaid and Medicare and is currently in Original Medicare with a stand-alone drug plan. She has dementia and congestive heart failure.

Her daughter, Susan Kim, is her power of attorney and can be reached at (555) 760-9120. Susan has asked that you call her to set up a meeting; Mrs. Kim's primary language is Korean.

Kind regards,
Angela Brooks, LCSW
Maple Grove Care Center` },
  { title: "Voicemail: retiring, no Part B", file: "5 - Voicemail - retiring.txt", text:
`Voicemail transcript (received 4:42 PM, 1 min 12 sec):

"Hi, this is Raymond Okafor. I'm 67 and I'm retiring at the end of March. I've been on my company's insurance through Cigna so I only took Part A when I turned 65, I never signed up for Part B. I'm diabetic, I take insulin and Ozempic. I want to make sure I don't get a penalty and that I'm covered on April 1. I don't smoke. My number is 555-889-0423 and my email is r.okafor@example.com. Thank you!"` },
];

/* ---------- small helpers (shared with MeridianDesk) ---------- */
/* ---------- small helpers ---------- */
const IMP = {};
IMP.norm = (t) => (t || "").replace(/\r\n?/g, "\n").replace(/ /g, " ").replace(/[ \t]+/g, " ");
IMP.ABBR = /\b(Mr|Mrs|Ms|Dr|St|Mt|Jr|Sr|vs|approx|e\.g|i\.e|etc|No)\./g;
IMP.sentences = (t) => {
  const prot = t.replace(IMP.ABBR, "$1\u2024");                  // protect "Mr." etc.
  const out = [];
  for (const line of prot.split(/\n+/)) {
    for (let piece of line.split(/(?<=[.!?])["')]?\s+/)) {
      piece = piece.trim().replace(/^["'(]+|["')]+$/g, "");
      if (!piece) continue;
      // casual messages often have no full stops: split very long runs into clauses
      if (piece.length > 170) out.push(...piece.split(/,\s+|;\s+|\s+-\s+/).map((c) => c.trim()).filter((c) => c.length > 3));
      else out.push(piece);
    }
  }
  return out.map((s) => s.replace(/\u2024/g, "."));
};
// remove greetings, self-introductions and transcript headers from the start of a sentence
IMP.strip = (s) => s.replace(/^.*?\btranscript\b[^:]*:\s*/i, "").replace(/^["'\s]+/, "")
  .replace(/^(?:hi|hello|hey|dear)\b[^,.!]*[,.!]\s*/i, "")
  .replace(/^(?:this is|my name is|it'?s|its)\s+[A-Za-z' -]+?[,.]\s*/i, "")
  .replace(/^i'?m (?:calling|writing|reaching out|contacting you|emailing)(?: because| about| to ask about)?\s*/i, "")
  .replace(/^(?:got your (?:number|name|details) from [^,.]+[,.]\s*)/i, "").trim();
IMP.first = (re, t, g = 1) => { const m = t.match(re); return m ? (m[g] || "").trim() : ""; };
IMP.cap1 = (s) => s ? s[0].toUpperCase() + s.slice(1) : s;
IMP.cap = (s) => s.replace(/\b([a-z])([a-z']*)/g, (_, a, b) => a.toUpperCase() + b);
IMP.clean = (s) => (s || "").replace(/^[\s,;:.-]+|[\s,;:-]+$/g, "").replace(/\s+/g, " ");

/* Text from a paper form (scanned/OCR'd PDF or photo, or a typed form): tidy it so the
   label rules below can read it. Splits "Name: ... Sex: ..." rows, joins answers that run
   onto the next lines, keeps only ticked checkboxes and turns Yes/No questions into plain
   statements (a "No" answer is dropped so "blood thinners? No" isn't flagged). */
IMP.LABEL_START = /^[A-Z][A-Za-z'/]*(?:[ -](?:[A-Za-z'/]+|\([^)]{1,14}\))){0,6}\s*:/;
IMP.looksLikeForm = (t) => (t.match(/^\s*[A-Z][A-Za-z' /()-]{1,45}:[ \t]/gm) || []).length >= 5 || /\[\s*[xX]\s*\]|☒|☑/.test(t);
IMP.CHECKED = /(?:\[\s*[xX×%✓✔]\s*[\]|1lI]?|☒|☑|\(\s*[xX]\s*\))/;
IMP.UNCHECKED = /(?:\[\s*(?:\]|[1lI|]\s*\]?)|\[\s{1,3}(?=[A-Za-z])|☐|\(\s{1,2}\))/;
IMP.formify = (text) => {
  const BOX = new RegExp(`(${IMP.CHECKED.source}|${IMP.UNCHECKED.source})`, "g");
  const junkTail = (s) => {                       // OCR specks: " 2", " :", " ) )", " ow 3"
    let t = s.trim().split(/\s+/);
    const REAL = /^(no|ok|mg|ml|mcg|am|pm|in|on|to|up|of|is|it|me|my|we|us|so|or|as|at|by|do|go|he|if|iv|ii|x|st|rd|dr|ln|ct|nd|th|mr|ms|jr|sr|md|dc|pa|np|nw|ne|sw|se)$/i;
    while (t.length) {
      const w = t[t.length - 1], prev = t[t.length - 2] || "";
      if (/^[^\w$%]{1,3}$/.test(w) || /^\d$/.test(w) && prev && !/[\d:]$/.test(prev) && !/^(type|stage|grade|level|vitamin|step|phase|no\.?)$/i.test(prev) || w.length <= 3 && /[.!?]$/.test(prev) && !/^\d/.test(w) ||
          /^[A-Za-z]{1,2}$/.test(w) && !REAL.test(w) && !(/^[A-Z]$/.test(w) && /^(vitamin|type|hepatitis|grade|stage|plan)$/i.test(prev))) t.pop();
      else break;
    }
    return t.join(" ");
  };
  const lines = [], ticked = [];
  let checklistQ = "";
  for (let ln of text.split("\n")) {
    ln = ln.replace(/(?<=\d)[Oo©](?=[\d\/])|(?<=^|[\s:(])[©Oo](?=\d[\d\/-])/g, "0")      // OCR: "©4/18/1983" -> "04/18/1983"
      .replace(/^\|\s/, "I ").replace(/ \| (?=[a-z])/g, " I ")          // OCR reads "I" as "|"
      .replace(/^[^\w\[(☐☒☑]{1,3}\s*(?=[A-Z\[])/, "").replace(/^[a-z]{1,2}\s+(?=[A-Z][a-z])/, "").replace(/\s+/g, " ").trim();   // leading specks: ’ ~ © "
    if (!ln) { lines.push(""); continue; }
    // OCR noise from form rules and specks: "—_—", "anil ah ER Ee", "- - REE Sha"
    const toks = ln.split(" ");
    if (!/[:\d@]/.test(ln) && !/\[|☐|☒|☑/.test(ln) && toks.length <= 5 && toks.every((w) => w.replace(/[^A-Za-z]/g, "").length <= 4) && !/[.!?]$/.test(ln)) { lines.push(""); continue; }
    if (!/[A-Za-z0-9]{2}/.test(ln)) { lines.push(""); continue; }
    if (BOX.test(ln)) {
      BOX.lastIndex = 0;
      const parts = ln.split(BOX).map((x) => x.trim());
      const q = parts[0].replace(/[\s.:-]+$/, "");
      const picks = [];
      for (let i = 1; i < parts.length; i += 2) if (IMP.CHECKED.test(parts[i]) && !IMP.UNCHECKED.test(parts[i])) picks.push(junkTail(parts[i + 1] || "").replace(/[^\w)]+$/, ""));
      const yn = picks.length === 1 && /^(yes|no)$/i.test(picks[0]) && q;
      if (yn) {
        if (/^yes$/i.test(picks[0])) lines.push(`${q} Yes.`);
        else lines.push(`${q} No.`);
        continue;
      }
      if (q && !picks.length) continue;
      ticked.push(...picks.filter(Boolean));
      continue;
    }
    if (/\b(?:mark|check|tick) all that apply\b|\bany of (?:these|the following)\b/i.test(ln)) { checklistQ = ln; continue; }
    if (/^[A-Z][A-Z &.,'/-]{6,}\b.*\bpage\s*\w+\s*\.?\s*(?:of|0f)/i.test(ln)) { lines.push(""); continue; }   // repeated page header
    if (ticked.length) { lines.push(`${IMP.checklistLabel(checklistQ)}: ${ticked.join(", ")}`); ticked.length = 0; }
    // split "Phone: x Email: y" into separate lines
    const segs = ln.split(/\s+(?=[A-Z][A-Za-z'/]*(?: [A-Za-z'/]+| \([^)]{1,14}\)){0,4}:\s)/);
    for (const seg of segs) {
      if (!IMP.LABEL_START.test(seg)) { lines.push(junkTail(seg)); continue; }
      lines.push(seg.replace(/^([^:]*):\s*(.*)$/, (_, lab, v) => {
        v = junkTail(v);
        if (/^\S{1,2}$/.test(v) && !/\d|level|energy|scale|rate|age|number|how many|sex|gender|score/i.test(lab)) v = "";   // a lone speck, not an answer
        return lab + ": " + v;
      }));
    }
  }
  if (ticked.length) lines.push(`${IMP.checklistLabel(checklistQ)}: ${ticked.join(", ")}`);
  // "Main concern:" with the answer on the following lines -> one line
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    let l = lines[i];
    if (/:\s*$/.test(l) && IMP.LABEL_START.test(l)) {
      const more = [];
      while (i + 1 < lines.length && lines[i + 1] && !IMP.LABEL_START.test(lines[i + 1]) && !/^[A-Z][A-Z &/-]{3,}$/.test(lines[i + 1]) && more.length < 6) more.push(lines[++i]);
      l = l.replace(/\s*$/, " ") + more.join(" ");
    }
    if (l.trim()) out.push(l.trim());
  }
  return out.join("\n");
};

// Paper-form checklists: name the ticked boxes after the question they answer
IMP.checklistLabel = (q) => /coverage/i.test(q) ? "Current coverage" : /product|scope|discuss/i.test(q) ? "Products to discuss" : /condition|history|illness/i.test(q) || !q ? "Conditions" : "Checked";

function decodeEml(raw) {
  // Minimal .eml handling: unfold headers, decode quoted-printable, strip HTML
  let t = raw.replace(/\r\n?/g, "\n");
  const split = t.indexOf("\n\n");
  let head = split > 0 ? t.slice(0, split) : "", body = split > 0 ? t.slice(split + 2) : t;
  // only a real email has headers like From:/Subject: before the first blank line
  if (!/^[A-Za-z-]+:\s/.test(head) || !/^(?:From|To|Subject|Received|Return-Path|MIME-Version|Message-ID|Delivered-To):/im.test(head)) { head = ""; body = t; }
  if (/quoted-printable/i.test(head + body.slice(0, 400))) {
    body = body.replace(/=\n/g, "").replace(/=([0-9A-F]{2})/gi, (_, x) => String.fromCharCode(parseInt(x, 16)));
  }
  if (/<html|<body|<p[ >]|<br/i.test(body)) {
    body = body.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|tr)>/gi, "\n").replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;/g, "'").replace(/&quot;/g, '"');
  }
  head = head.replace(/\n[ \t]+/g, " ");
  return { head, body };
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
function parseDate(s) {
  if (!s) return "";
  let m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = s.match(/(\d{1,2})[\/.](\d{1,2})[\/.](\d{2,4})/);        // US style M/D/Y
  if (m) { let y = +m[3]; if (y < 100) y += y > 30 ? 1900 : 2000; return `${y}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`; }
  m = s.match(/([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/);
  if (m && MONTHS[m[1].slice(0, 4).toLowerCase()] || m && MONTHS[m[1].slice(0, 3).toLowerCase()]) {
    const mo = MONTHS[m[1].slice(0, 4).toLowerCase()] || MONTHS[m[1].slice(0, 3).toLowerCase()];
    return `${m[3]}-${String(mo).padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  }
  m = s.match(/(\d{1,2})\s+([A-Za-z]{3,9})\.?\s+(\d{4})/);
  if (m && MONTHS[m[2].slice(0, 3).toLowerCase()]) return `${m[3]}-${String(MONTHS[m[2].slice(0, 3).toLowerCase()]).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return "";
}

/* ---------- Medicare vocabulary ---------- */
const CARRIERS = ["UnitedHealthcare", "AARP", "Humana", "Aetna", "Cigna", "Wellcare", "Anthem", "Blue Cross Blue Shield", "Blue Cross", "BCBS",
  "Florida Blue", "Highmark", "Kaiser Permanente", "Kaiser", "Mutual of Omaha", "Devoted", "Clover", "Molina", "Centene", "SCAN", "Alignment",
  "Elevance", "Priority Health", "HealthSpring", "Bright Health", "Zing", "Moda", "Regence", "Premera", "Excellus", "EmblemHealth", "Medica"];
const COMMON_MEDS = ["atorvastatin", "rosuvastatin", "simvastatin", "pravastatin", "levothyroxine", "synthroid", "metformin", "insulin", "lantus", "humalog",
  "novolog", "basaglar", "ozempic", "trulicity", "mounjaro", "jardiance", "farxiga", "januvia", "glipizide", "eliquis", "apixaban", "xarelto", "rivaroxaban",
  "warfarin", "clopidogrel", "plavix", "lisinopril", "losartan", "valsartan", "amlodipine", "metoprolol", "carvedilol", "hydrochlorothiazide", "furosemide",
  "spironolactone", "entresto", "omeprazole", "pantoprazole", "famotidine", "gabapentin", "pregabalin", "sertraline", "escitalopram", "citalopram",
  "trazodone", "bupropion", "duloxetine", "donepezil", "memantine", "tamsulosin", "finasteride", "albuterol", "symbicort", "breo", "trelegy", "spiriva",
  "montelukast", "prednisone", "alendronate", "allopurinol", "meloxicam", "tramadol", "oxycodone", "potassium chloride", "vitamin d", "aspirin"];
const PHARMACIES = /\b(CVS|Walgreens|Walmart|Publix|Kroger|Rite Aid|Costco|Sam'?s Club|H-?E-?B|Wegmans|Safeway|Albertsons|Meijer|Hy-?Vee|Express Scripts|Optum ?Rx|CenterWell|mail[- ]order)\b[^.,\n]{0,30}/i;

const lastDayOfMonth = (y, m) => `${y}-${String(m).padStart(2, "0")}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}`;
/* "end of March", "April 30", "04/30/2027", "in November" -> ISO date, choosing the next
   (or, for past events like a move, the most recent) occurrence of a bare month */
function monthDate(s, { past = false, end = true } = {}) {
  if (!s) return "";
  const full = parseDate(s);
  if (full) return full;
  const now = new Date();
  let m = s.match(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/);
  if (m && MONTHS[m[1].slice(0, 3).toLowerCase()]) {
    const mo = MONTHS[m[1].slice(0, 3).toLowerCase()];
    let y = now.getFullYear();
    const d = new Date(y, mo - 1, +m[2]);
    if (!past && d < now) y++; if (past && d > now) y--;
    return `${y}-${String(mo).padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  }
  m = s.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i);
  if (m) {
    const mo = MONTHS[m[1].toLowerCase()];
    let y = now.getFullYear();
    if (!past && mo - 1 < now.getMonth()) y++;
    if (past && mo - 1 > now.getMonth()) y--;
    return end ? lastDayOfMonth(y, mo) : `${y}-${String(mo).padStart(2, "0")}-01`;
  }
  if (/last month/i.test(s)) { const d = new Date(now.getFullYear(), now.getMonth() - 1, 1); return d.toISOString().slice(0, 10); }
  return "";
}

/* ---------- the parser ---------- */
function parseIntakeText(raw, forceKind) {
  let { head, body } = decodeEml(raw || "");
  const isForm = IMP.looksLikeForm(body);
  if (isForm) body = IMP.formify(body).replace(/\bPart\n([ABCD])\b/g, "Part $1");
  const all = IMP.norm(head + "\n" + body);
  const text = IMP.norm(body);
  const low = text.toLowerCase();
  const sents = IMP.sentences(text);
  const a = {}, found = new Set();
  const set = (k, v) => { v = typeof v === "string" ? v.split("\n").map(IMP.clean).filter(Boolean).join("\n") : v; if (v && !a[k]) { a[k] = v; found.add(k); } };
  const label = (names) => IMP.first(new RegExp(`^\\s*(?:${names})\\s*[:\\-]\\s*(.+)$`, "im"), text);
  const addCheck = (k, v) => { const cur = splitList(a[k]); if (!cur.includes(v)) { a[k] = [...cur, v].join(", "); found.add(k); } };

  // --- which form: referral letter, existing-client service request, or a new client
  const isReferral = /\b(i am referring|i'?m referring|referring (?:mr|mrs|ms|miss|dr|my|our|her|him|them)\b|referral for|on behalf of (?:my|our) (?:client|patient|resident|mother|father|mom|dad))/i.test(text)
    || /^\s*re:\s/im.test(text) && /\b(resident|patient|client)\b/i.test(text);
  const isService = /\b(id card|insurance card|new card|claim (?:was )?denied|got a bill|billed me|prior auth|premium (?:payment|draft|bill)|explanation of benefits|\bEOB\b|change (?:my|of) address|you (?:helped|enrolled|signed) me|my agent)\b/i.test(text)
    && !/\b(turning 65|new to medicare|switch|change (?:my )?plan|compare)\b/i.test(text);
  const kind = forceKind || (isReferral ? "referral" : isService ? "service" : "beneficiary");

  // --- contact details (same approach as MeridianDesk: prefer the person's own number)
  const fromHdr = IMP.first(/^From:\s*(.+)$/im, head);
  const fromName = IMP.first(/^"?([^"<@]+?)"?\s*</, fromHdr);
  const email = IMP.first(/([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/i, label("e-?mail") || text) || IMP.first(/([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/i, fromHdr);
  const phoneRe = /(\+?1[\s.-]?)?\(?\b(\d{3})\)?[\s.-]?(\d{3})[\s.-]?(\d{4})\b/;
  const fmtPhone = (m) => `(${m[2]}) ${m[3]}-${m[4]}`;
  const phoneLine = label("phone|tel|telephone|cell|mobile|number");
  const phones = [...text.matchAll(new RegExp(phoneRe.source, "g"))].map((m) => ({ m, ctx: text.slice(Math.max(0, m.index - 90), m.index).toLowerCase() }));
  const others = /daughter|son\b|husband|wife|partner|power of attorney|poa|office|fax|clinic|center/;
  const pick = phoneLine.match(phoneRe) ? { m: phoneLine.match(phoneRe) } : phones.find((p) => !others.test(p.ctx)) || phones[0];

  // name: explicit label > Re: line > "this is / my name is" > From header > signature
  let name = label("name|full ?name|client name|beneficiary name|patient name");
  const reName = IMP.first(/^\s*Re:\s*(?:patient|resident|client)?\s*[:\-]?\s*(?:mr\.?|mrs\.?|ms\.?|miss|dr\.?)?\s*([A-Z][a-z]+(?:\s+[A-Z][a-z'-]+)+)/m, text);
  if (!name) name = reName;
  const NOT_NAME = /^(calling|writing|reaching|looking|interested|having|just|not|so|also|a|an|the|on|in|from|here|back|sorry|hoping|trying|dealing|getting|still|really|very|due|retiring|turning|diabetic|new|moving|currently)\b/i;
  if (!name) { const n = IMP.first(/\b(?:[Tt]his is|[Mm]y name is|[Ii]t'?s|[Ii]ts)\s+([A-Za-z][a-z'-]+(?:\s+[A-Za-z][a-z'-]+)?)\b/, text); if (n && !NOT_NAME.test(n)) name = n; }
  if (!name) { const n = IMP.first(/\b(?:I am|I'm|Im)\s+([A-Z][a-z'-]+(?:\s+[A-Z][a-z'-]+)?)\b/, text); if (n && !NOT_NAME.test(n)) name = n; }
  if (!name && fromName) name = fromName;
  const sig = text.match(/\n\s*(?:thanks|thank you|many thanks|best|best wishes|regards|kind regards|warm regards|sincerely|cheers)[^\n]*,?\s*\n\s*([A-Z][a-z]+(?:\s+[A-Z][a-z'-]+)+)(?:,\s*([A-Z]{2,5}(?:,\s*[A-Z]{2,5})*))?\s*(?:\n|$)/i);
  if (!name && sig) name = sig[1];
  const cleanName = (n) => IMP.cap(n.replace(/\s+(DOB|Date|Phone).*$/i, ""));

  // date of birth, age, address
  const dobRaw = label("dob|d\\.o\\.b\\.?|date of birth|birth ?date|born") ||
    IMP.first(/\b(?:born(?: on)?|DOB:?|date of birth:?|birthday is)\s*([A-Za-z0-9 ,./-]{6,20})/i, all);
  set("dob", parseDate(dobRaw));
  const age = IMP.first(/\b(?:i'm|i am|aged?)\s*(\d{2})\b(?!\s*(?:weeks|%|mg))/i, text);
  if (age && !a.dob) a._age = age;
  const address = label("address|street address|addr") || IMP.first(/\n(\d{1,5}\s+[A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+)*\s+(?:St|Street|Ave|Avenue|Rd|Road|Lane|Ln|Dr|Drive|Blvd|Way|Ct|Court|Pl|Place)\b[^\n]*)/, "\n" + text);
  const isLetterhead = address && kind === "referral" && text.split("\n").slice(0, 4).join("\n").includes(address);
  if (!isLetterhead) set("address", address);
  set("zip", IMP.first(/^\d{5}/, label("zip(?: code)?|postal code")) || IMP.first(/\b[A-Z]{2}\s+(\d{5})(?:-\d{4})?\b/, text) || IMP.first(/\bzip(?: code)?(?: is)?\s*(\d{5})\b/i, text));
  set("county", label("county") || IMP.first(/\(([A-Z][a-z]+(?: [A-Z][a-z]+)?) County\)|\b([A-Z][a-z]+) County\b/, text) || IMP.first(/\b([A-Z][a-z]+) County\b/, text));

  // --- Medicare details
  const mbiL = label("medicare (?:number|id|#|card number)|mbi|medicare beneficiary identifier");
  const mbiAny = IMP.first(/\b([1-9][A-Z][A-Z0-9]\d-?[A-Z][A-Z0-9]\d-?[A-Z]{2}\d{2})\b/, text.toUpperCase());
  const mbi = (mbiL.match(/[0-9A-Z][0-9A-Z -]{9,14}/i) || [mbiAny])[0];
  if (mbi) set("mbi", MEDICARE.mbiFormat(mbi));
  set("part_a_date", parseDate(label("part a(?: effective| start)?(?: date)?")) || parseDate(IMP.first(/\bpart a (?:started|starts|effective|since|began)(?: on)?\s+([A-Za-z0-9 ,./-]{6,20})/i, text)));
  set("part_b_date", parseDate(label("part b(?: effective| start)?(?: date)?")) || parseDate(IMP.first(/\bpart b (?:started|starts|effective|since|began)(?: on)?\s+([A-Za-z0-9 ,./-]{6,20})/i, text)));
  if (a.part_b_date || /\b(?:have|got|on|with)\s+(?:medicare\s+)?(?:parts?\s+)?a\s+(?:and|&)\s+b\b/i.test(text)) set("medicare_status", "Part A and Part B");
  else if (/\b(?:only (?:took|have|got|signed up for) part a|never (?:signed up|enrolled) (?:for|in) (?:medicare )?part b|no part b)\b/i.test(text)) set("medicare_status", "Part A only");
  else if (/\b(?:haven'?t|have not|didn'?t|not yet) (?:signed up|enrolled|applied)(?: for medicare)?\b|turn(?:ing)? 65\b/i.test(text) && !/\b(medicare advantage|supplement|part d|medigap)\b.*\b(have|my)\b/i.test(text)) set("medicare_status", "Not yet enrolled");

  const COV = [
    [/\b(medicare advantage|advantage plan|\bMAPD\b|\bHMO\b|\bPPO\b|d-?snp|c-?snp)/i, "Medicare Advantage"],
    [/\b(medigap|medicare supplement|supplement plan|plan [gnf]\b)/i, "Medicare Supplement (Medigap)"],
    [/\b(part d|drug plan|\bPDP\b)/i, "Part D drug plan"],
    [/\b(employer (?:insurance|coverage|plan)|company'?s? (?:insurance|plan)|through (?:my|his|her) (?:job|work|employer)|union (?:plan|coverage)|employer coverage)/i, "Employer or union coverage"],
    [/\bretiree (?:plan|coverage|insurance)/i, "Retiree coverage"],
    [/\b(full medicaid|has medicaid|on medicaid|medicaid and medicare)\b/i, "Medicaid"],
    [/\b(tricare|\bVA\b (?:benefits|coverage|health))/i, "VA or TRICARE"],
    [/\b(marketplace|obamacare|aca plan|healthcare\.gov)\b/i, "Marketplace (ACA) plan"],
    [/\boriginal medicare\b/i, "Original Medicare only"],
  ];
  const covLabel = label("current coverage");
  for (const [re, v] of COV) if (re.test(covLabel || text)) addCheck("current_coverage", v);
  if (/stand-?alone drug plan/i.test(text) && /original medicare/i.test(text)) { a.current_coverage = a.current_coverage.replace("Original Medicare only", "").replace(/^,\s*|,\s*$/g, ""); addCheck("current_coverage", "Part D drug plan"); }
  const carriers = CARRIERS.filter((c) => new RegExp(`\\b${c.replace(/ /g, "\\s+")}\\b`, "i").test(text));
  set("current_carrier", label("insurance company|carrier|insurer") || carriers.join(", "));
  set("current_plan", label("current plan|plan name") || IMP.first(/\b((?:medicare supplement|medigap) plan [a-n]\b|plan [gnf]\b|[A-Z][a-z]+ (?:Gold|Silver|Premier|Value|Choice|Patriot|Complete)[^.,\n]{0,25}(?:HMO|PPO))/i, text));
  set("employer_coverage_end", parseDate(label("employer coverage ends?|coverage ends?")) ||
    monthDate(IMP.first(/\b(?:insurance|coverage|benefits|plan)\s+(?:ends?|stops?|runs out)\s+(?:on\s+)?((?:[A-Za-z]+\.? \d{1,2}(?:st|nd|rd|th)?)|(?:\d{1,2}\/\d{1,2}\/\d{2,4})|(?:the end of [A-Za-z]+))/i, text)) ||
    (/employer|company|work/i.test(text) ? monthDate(IMP.first(/\bretir\w*\s+(?:from [^,.]{3,40}\s+)?(?:at the end of|on|in)\s+([A-Za-z]+(?:\s+\d{1,2})?)/i, text)) : ""));

  if (/(?:medicaid|extra help)[^.\n]{0,25}\?\s*no\b/i.test(low)) set("medicaid", "No");
  else if (/\b(full medicaid|has medicaid|on medicaid|medicaid and medicare)\b/i.test(low)) set("medicaid", "Full Medicaid");
  else if (/\b(extra help|low[- ]income subsidy|\bLIS\b)/i.test(text) && !/no extra help/i.test(low)) set("medicaid", "Extra Help (LIS)");
  else if (/\b(qmb|slmb|\bQI\b|medicare savings program)\b/i.test(text)) set("medicaid", "Medicare Savings Program");

  // --- why they're getting in touch (most specific first)
  const R = [
    [/\bturn(?:ing|s)? 65\b|\bnew to medicare\b|haven'?t signed up for medicare|eligible for medicare (?:soon|next)/i, "Turning 65 / new to Medicare"],
    [/\bretir(?:e|ing|ement)\b|losing (?:my )?(?:employer|work|company)|leaving (?:my )?(?:job|work)/i, "Retiring or losing employer coverage"],
    [/\b(?:i |we |she |he )?(?:just |recently )?(?:moved|am moving|are moving|is moving|relocat\w+)\b/i, "Moved or moving"],
    [/\b(?:dropp(?:ed|ing)|leaving|left)\b[^.]{0,30}\b(?:doctor|cardiologist|specialist|pcp|network)|(?:doctor|drug|medication)s? (?:is |are |isn'?t |aren'?t )?(?:no longer |not )?(?:covered|in network)|out of network/i, "Doctor or drug not covered"],
    [/premium (?:went|is going|going) up|costs? (?:went|going) up|too expensive|can'?t afford/i, "Premium or costs went up"],
    [/\bmedigap\b|medicare supplement|supplement plan/i, "Looking for a Medicare Supplement (Medigap)"],
    [/\bswitch\b|change (?:my |her |his )?plan|compare plans/i, "Want to change plans"],
    [/\b(?:review\w*|look(?:ing)? over|check\w*)\b[^.]{0,30}\b(?:coverage|plan)\b/i, "Annual plan review"],
    [/\bdrug plan\b|\bpart d\b/i, "Drug plan help"],
  ];
  const reasonL = label("main reason|reason(?: for (?:call|contact|visit|referral))?");
  const reason = (R.find(([re]) => re.test(reasonL || text)) || [, reasonL ? "Other" : ""])[1];
  const medKeywords = /(medicare|65|retir|plan|coverage|doctor|drug|prescription|premium|supplement|medigap|advantage|part [abd]|moved|switch|penalty|insurance|enroll|sign up|help)/i;
  const msgStart = text.search(/^\s*(message|comments?|main reason)\s*:/im);
  const pool = msgStart >= 0 ? IMP.sentences(text.slice(msgStart).replace(/^\s*(message|comments?|main reason)\s*:\s*/i, "")) : sents;
  const detail = reasonL.length > 15 ? reasonL.replace(/\s[:;’'`~|]\s/g, " ") : pool.map(IMP.strip).filter((s) => medKeywords.test(s) && s.length > 15 &&
    !/^(re:|dear|thanks|thank you|from:|to:|subject:|date:|phone|email|name:|my number|i take|i'?m on|kind regards)/i.test(s) && !/@/.test(s) && !/^[A-Z0-9 &/,.:-]+$/.test(s)).slice(0, 3).join(" ").replace(/\s[:;’'`~|]\s/g, " ");

  // --- doctors, prescriptions, pharmacy
  const docs = [];
  for (const m of text.matchAll(/\b(?:my\s+)?(?:(cardiologist|heart doctor|primary care doctor|pcp|endocrinologist|oncologist|nephrologist|neurologist|specialist)[,\s]+)?Dr\.?\s+([A-Z][a-z]+(?:\s+[A-Z][a-z'-]+)?)(?:\s*\(([a-z ]{4,20})\)|,?\s+(?:my|our|the)\s+(cardiologist|primary care doctor|pcp|endocrinologist|oncologist))?/g)) {
    const spec = m[1] || m[3] || m[4] || "";
    if (kind === "referral" && sig && sig[1].includes(m[2])) continue;
    docs.push(`Dr. ${m[2]}${spec ? ` (${spec})` : ""}`);
  }
  if (!docs.length) { const d = IMP.first(/\bmy (cardiologist|heart doctor|primary care doctor|pcp|specialist)\b/i, text); if (d) docs.push(`Their ${d.toLowerCase()} (name not given)`); }
  set("doctors", label("doctors?|physicians?|providers?") || [...new Set(docs)].join("\n"));
  const rxLines = [];
  const rxLabel = label("prescriptions?|medications?|current medications?|meds");
  const rxSource = rxLabel ? text.slice(text.search(/^\s*(?:prescriptions?|medications?|current medications?|meds)\s*[:\-]/im)).split(/\n(?=[A-Z][A-Za-z ]{2,30}:)/)[0] : text;
  for (const med of COMMON_MEDS) {
    const m = rxSource.match(new RegExp(`\\b(${med.replace(/ /g, "\\s+")})\\b(\\s*\\d+(?:\\.\\d+)?\\s*(?:mg|mcg|units?|ml))?(\\s*(?:once|twice|three times)\\s+(?:a|per)\\s+day|\\s*daily|\\s*at night|\\s*every (?:morning|evening|night)|\\s*weekly|\\s*as needed)?`, "i"));
    if (m) rxLines.push(IMP.cap1(m[0].trim()));
  }
  set("prescriptions", rxLines.length ? rxLines.join("\n") : rxLabel);
  set("pharmacy", label("pharmacy") || IMP.first(new RegExp(`(${PHARMACIES.source})`, "i"), text).replace(/\s+(?:and|but|so)\b.*$/i, ""));

  // --- health (special needs plans)
  const C = [
    [/\b(diabet\w*|metformin|insulin|ozempic|jardiance|trulicity|mounjaro|farxiga|januvia)\b/i, "Diabetes"],
    [/\b(heart failure|chf|entresto)\b/i, "Chronic heart failure"],
    [/\b(heart disease|atrial fibrillation|afib|a-fib|coronary|heart attack|stent|bypass|cardiologist|heart doctor)\b/i, "Heart disease"],
    [/\b(copd|emphysema|chronic bronchitis|chronic lung)\b/i, "COPD or chronic lung disease"],
    [/\b(dialysis|esrd|end[- ]stage renal|kidney failure)\b/i, "End-stage renal disease (dialysis)"],
    [/\b(cancer|chemo\w*|oncolog\w*)\b/i, "Cancer"],
    [/\b(dementia|alzheimer'?s?|memory loss|donepezil|memantine)\b/i, "Dementia"],
    [/\b(nursing home|assisted living|skilled nursing|memory care|care center|long-term resident|long-term care facility)\b/i, "Lives in a nursing home or assisted living"],
  ];
  const condL = label("conditions");
  for (const [re, v] of C) if (re.test(condL || text) && !(v === "Heart disease" && /dropping my heart doctor|cardiologist,? dr/i.test(text) && !condL && !/heart disease|afib|atrial/i.test(text))) addCheck("conditions", v);
  const tob = IMP.first(/tobacco[^.\n]{0,20}\?\s*(yes|no)\b/i, text);
  if (tob) set("tobacco", IMP.cap1(tob.toLowerCase()));
  else if (/\b(?:i |she |he )?(?:smoke|smoker|use tobacco|cigarettes|vape)\b/i.test(low) && !/\b(?:don'?t|do not|never|quit|non-?)\s*smok/i.test(low)) set("tobacco", "Yes");
  else if (/\b(?:don'?t|do not|never|quit)\s+smoke|non-?smoker|tobacco\?? no\b/i.test(low)) set("tobacco", "No");

  // --- preferences
  const lang = label("preferred language|language") || IMP.first(/\b(?:primary|preferred) language is ([A-Z][a-z]+)/, text) || IMP.first(/\b(?:speaks?|prefers?) (?:only )?(Spanish|Korean|Chinese|Mandarin|Cantonese|Vietnamese|Russian|Tagalog|Arabic|Haitian Creole|Portuguese|Polish|French)\b/, text);
  set("language", lang);
  const rep = IMP.first(/\b((?:her|his|their|my) (?:daughter|son|wife|husband|niece|nephew|sister|brother),?\s+[A-Z][a-z]+ [A-Z][a-z]+)[^.]{0,40}\b(?:power of attorney|poa|health ?care proxy|guardian)/i, text);
  if (rep) {
    const rp = phones.find((p) => /daughter|son\b|wife|husband|niece|nephew|sister|brother|attorney|poa/.test(p.ctx));
    const [, rel, who] = rep.match(/^(?:her|his|their|my)\s+(\w+),?\s+(.+)$/i) || [, "", rep];
    set("authorized_rep", `${who} (${rel ? rel + ", " : ""}power of attorney)${rp ? `, ${fmtPhone(rp.m)}` : ""}`);
  }
  if (/\b(text me|text is best|prefer text)/i.test(low)) set("preferred_contact", "Text");
  else if (/\b(email me|prefer email|please email|by email)\b/i.test(low)) set("preferred_contact", "Email");
  else if (/\b(call me|call (?:me )?back|give me a call|call her)\b/i.test(low)) set("preferred_contact", "Phone");
  if (/\b(in person|meet in person|come to (?:my|our) (?:home|house)|stop by (?:your|the) office)\b/i.test(low)) set("meeting_preference", "In person");
  else if (/\b(zoom|video call|facetime|teams meeting)\b/i.test(low)) set("meeting_preference", "Video");
  set("best_time", label("best time[^:\n]*|preferred (?:time|appointment)") || IMP.first(/\b((?:weekday |weekend )?(?:mornings?|afternoons?|evenings?) (?:are|is|work) best|(?:after|before) \d{1,2}(?::\d\d)?\s*(?:am|pm))/i, text).replace(/\s+(?:are|is|work) best/i, ""));

  // --- interests and priorities
  if (/\badvantage\b/i.test(text) && /\b(compare|switch|want|interested|looking)\b/i.test(text)) addCheck("interested_in", "Medicare Advantage (Part C)");
  if (/\b(medigap|supplement)\b/i.test(text) && /\b(compare|want|interested|looking|need)\b/i.test(text)) addCheck("interested_in", "Medicare Supplement (Medigap)");
  if (/\b(dental|vision|hearing)\b/i.test(text)) { addCheck("interested_in", "Dental / vision / hearing"); addCheck("priorities", "Dental / vision / hearing extras"); }
  if (/\b(don'?t know where to start|explain|confus|overwhelm|not sure what)\b/i.test(low)) addCheck("interested_in", "Not sure - explain my options");
  if (/\bkeep (?:my|her|his|him)\b|keeps him|keeps her|dropping my (?:heart )?doctor/i.test(low)) addCheck("priorities", "Keep my doctors");
  if (/\b(low|lower|cheap\w*|afford\w*) (?:monthly )?premium|premium (?:went|is going) up\b/i.test(low)) addCheck("priorities", "Low monthly premium");
  if (/\b(travel|snowbird|winter in|spend (?:the )?winters?)\b/i.test(low)) addCheck("priorities", "Coverage when traveling");
  if (/\bpenalty\b/i.test(low)) a._penalty = "yes";

  const moveRaw = IMP.first(/\bmov(?:ed|ing)\b[^!?\n]{0,80}?\b(?:in|on|last)\s+((?:[A-Za-z]+\.? \d{1,2}(?:st|nd|rd|th)?)|(?:\d{1,2}\/\d{1,2}\/\d{2,4})|(?:[A-Z][a-z]+)|month)\b/, text);
  if (/\bmov(?:ed|ing)\b/i.test(text)) set("move_date", monthDate(moveRaw === "month" ? "last month" : moveRaw, { past: /\bmoved\b/i.test(text), end: false }));
  const lowNoEc = low.replace(/emergency contact/g, "");
  if (/\b(asap|as soon as (?:possible|you can)|urgent|right away|emergency)\b/i.test(lowNoEc)) set("urgency", "urgent");
  else if (/\b(this week|soon as|deadline|quickly|before the \d|by friday)\b/i.test(lowNoEc)) set("urgency", "high");
  else if (/\b(no rush|planning ahead|not urgent|next year sometime)\b/i.test(lowNoEc)) set("urgency", "low");

  // --- signed paper form: Scope of Appointment
  const productsL = label("products to discuss");
  if (productsL) {
    const map = [[/advantage|part c/i, SOA_PRODUCTS[0]], [/part d|drug/i, SOA_PRODUCTS[1]], [/medigap|supplement/i, SOA_PRODUCTS[2]], [/dental|vision|hearing/i, SOA_PRODUCTS[3]], [/indemnity/i, SOA_PRODUCTS[4]]];
    const picked = map.filter(([re]) => re.test(productsL)).map(([, v]) => v);
    if (picked.length) set("soa_products", picked.join(", "));
  }
  if (isForm && /^\s*signature\s*:/im.test(text)) {
    const sd = IMP.first(/^\s*(?:signature[^\n]*?)?date(?: signed)?\s*:\s*([0-9\/.-]{6,10}|[A-Za-z]+\.? \d{1,2},? \d{4})/im, text);
    a.paper_consent = (a.soa_products ? "Scope of Appointment signed on paper" : "Signed on paper") + (sd ? ` (dated ${sd})` : "");
    if (a.soa_products) a.soa_paper_date = parseDate(sd);
  }

  // --- assemble per form type
  if (kind === "referral") {
    const ben = reName || label("beneficiary|resident|patient") || IMP.first(/\breferring (?:mr\.?|mrs\.?|ms\.?|miss)?\s*([A-Z][a-z]+ [A-Z][a-z'-]+)/i, text) || name;
    set("beneficiary_name", ben ? cleanName(ben) : "");
    const referrer = sig ? sig[1] : fromName || "";
    set("name", referrer ? cleanName(referrer) : "");
    const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
    set("referrer_org", lines[0] && !/^(re:|dear|from:)/i.test(lines[0]) && lines[0].length < 60 ? lines[0] : "");
    set("referrer_relationship", /\b(social worker|lcsw|case manager|md|do|np|clinic|medical|hospital|care center|physician)\b/i.test(text) ? "Doctor's office or clinic" :
      /\b(financial|advisor|wealth)\b/i.test(text) ? "Financial advisor" : /\bmy (mother|father|mom|dad|aunt|uncle|grand\w+)\b/i.test(text) ? "Family member" : "");
    if (pick) set("beneficiary_phone", fmtPhone(pick.m));
    set("referral_reason", reason);
    set("referral_detail", detail);
    set("beneficiary_aware", /\b(agreed|asked|would like|is expecting|happy|okay|ok) (?:for )?(?:you |us )?(?:to )?(?:be )?(?:contact|call)|has asked that you call|asked (?:me )?to have you call|given (?:permission|consent)/i.test(text) ? "Yes, they asked us to call" : "No / not sure");
    if (email) set("email", email);
    return { kind, answers: a, found };
  }
  if (name) set("name", cleanName(name));
  set("email", email);
  if (pick) set("phone", fmtPhone(pick.m));
  if (kind === "service") {
    const T = [[/id card|insurance card|new card/i, "ID card"], [/premium|billing|draft/i, "Premium or billing question"], [/bill|claim|eob|explanation of benefits/i, "Bill or claim from a provider"],
      [/prior auth|denied|denial/i, "Prior authorization / coverage denied"], [/pharmacy|prescription|drug/i, "Pharmacy or drug coverage problem"], [/address|phone number changed/i, "Change of address or phone"],
      [/cancel|disenroll/i, "Cancel or change my plan"]];
    set("request_type", (T.find(([re]) => re.test(text)) || [, "Other"])[1]);
    set("request_detail", pool.map(IMP.strip).filter((s) => s.length > 12 && !/^(hi|hello|thanks|thank you)/i.test(s)).slice(0, 3).join(" "));
    return { kind, answers: a, found };
  }
  set("reason", reason);
  set("reason_detail", detail);
  return { kind, answers: a, found };
}

/* ---------- PDFs, scans and photos -> text (all on this computer) ----------
   Text-based PDFs are read directly with pdf.js. Scanned PDFs and photos of forms are
   read with Tesseract OCR (WebAssembly). Both libraries and the English language model
   are bundled in static/vendor, so nothing is downloaded or sent anywhere. */
const DOC_READER = {};
DOC_READER.script = (src) => new Promise((res, rej) => {
  if (document.querySelector(`script[src="${src}"]`)) return res();
  const el = document.createElement("script"); el.src = src; el.onload = res; el.onerror = () => rej(new Error("Could not load " + src));
  document.head.appendChild(el);
});
DOC_READER.pdfjs = async () => {
  if (!DOC_READER._pdf) {
    DOC_READER._pdf = await import("/vendor/pdfjs/pdf.min.mjs");
    DOC_READER._pdf.GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/pdf.worker.min.mjs";
  }
  return DOC_READER._pdf;
};
DOC_READER.ocr = async (progress) => {
  await DOC_READER.script("/vendor/tesseract/tesseract.min.js");
  const base = new URL("/vendor/tesseract/", location.href).href;
  return Tesseract.createWorker("eng", 1, {
    workerPath: base + "worker.min.js", corePath: base + "core", langPath: base + "lang",
    gzip: false, cacheMethod: "none", workerBlobURL: false,
    logger: (m) => m.status === "recognizing text" && progress && progress(m.progress),
  });
};
/* Returns { text, pages, ocrPages, kind: "pdf" | "image" } */
async function readDocument(file, onStatus = () => {}) {
  const isPdf = /pdf$/i.test(file.type) || /\.pdf$/i.test(file.name);
  if (!isPdf) {
    onStatus("Reading the image (text recognition)...", 0);
    const w = await DOC_READER.ocr((p) => onStatus("Reading the image (text recognition)...", p));
    try { const r = await w.recognize(file); return { text: r.data.text, pages: 1, ocrPages: 1, kind: "image" }; }
    finally { await w.terminate(); }
  }
  onStatus("Opening the PDF...", 0);
  const pdfjs = await DOC_READER.pdfjs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
  const n = Math.min(doc.numPages, 20);
  const out = []; let worker = null, ocrPages = 0;
  try {
    for (let i = 1; i <= n; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      const typed = tc.items.map((it) => it.str + (it.hasEOL ? "\n" : " ")).join("").replace(/[ \t]+\n/g, "\n");
      if (typed.replace(/\s/g, "").length > 40) { out.push(typed); continue; }        // has a real text layer
      // scanned page: render at ~300 dpi and run OCR
      ocrPages++;
      const vp0 = page.getViewport({ scale: 1 });
      const scale = Math.min(300 / 72, 3400 / Math.max(vp0.width, vp0.height));
      const vp = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
      const ctx = canvas.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      const label = `Reading page ${i} of ${n} (text recognition)...`;
      onStatus(label, 0);
      if (!worker) worker = await DOC_READER.ocr((p) => onStatus(label, p));
      out.push((await worker.recognize(canvas)).data.text);
      canvas.width = canvas.height = 0;
    }
  } finally { if (worker) await worker.terminate(); doc.destroy(); }
  return { text: out.join("\n\n"), pages: doc.numPages, ocrPages, kind: "pdf" };
}

/* ---------- import dialog ---------- */
const IMPORT_KINDS = [["beneficiary", "Client intake"], ["referral", "Referral"], ["service", "Service request"]];
function importFlagsHtml(kind, ans) {
  const fl = MEDICARE.flags(ans, { kind });
  const win = kind === "service" ? [] : MEDICARE.windows(ans).filter((w) => w.status === "open" || (w.status === "upcoming" && w.code !== "AEP"));
  if (!fl.length && !win.length) return "";
  return `<div class="flag-box">${fl.filter((f) => f.level === "warn").map((f) => `<div class="flag warn">${h(f.text)}</div>`).join("")}
    ${win.length ? `<div class="small"><b>Enrollment windows:</b> ${win.map((w) => `<span class="pill ${w.status === "open" ? "open" : "upcoming"}">${h(w.code)}${w.end ? ` · until ${fmtDate(w.end)}` : ""}</span>`).join(" ")}</div>` : ""}
    ${fl.filter((f) => f.level === "info").length ? `<details class="small"><summary>${fl.filter((f) => f.level === "info").length} notes for the agent</summary><ul>${fl.filter((f) => f.level === "info").map((f) => `<li>${h(f.text)}</li>`).join("")}</ul></details>` : ""}</div>`;
}

function openIntakeImport() {
  const bg = document.createElement("div");
  bg.className = "modal-bg";
  bg.innerHTML = `<div class="modal imp" style="width:min(1100px,100%)"><header><h2>Import an intake from an email, text, PDF or scan</h2><button class="btn ghost" data-x>✕</button></header>
    <div class="body" id="imp-body"></div><footer id="imp-foot"></footer></div>`;
  document.body.appendChild(bg);
  const close = () => bg.remove();
  bg.addEventListener("mousedown", (e) => { if (e.target === bg) close(); });
  $("[data-x]", bg).onclick = close;
  let source = "";
  const step1 = (prefill = "") => {
    $("#imp-body", bg).innerHTML = `
      <p class="small muted" style="margin-top:0">Paste an email, text message, voicemail transcript, referral letter or web-form notification, or drop in a file: <b>.txt</b>, <b>.eml</b>, a <b>PDF</b> (typed or scanned) or a <b>photo</b> of a paper form. Argent Intake reads it on this computer (nothing is sent anywhere) and fills in an intake for you to check.</p>
      <div class="imp-drop" id="imp-drop"><textarea id="imp-text" rows="14" placeholder="Paste the message here...">${h(prefill)}</textarea>
        <div class="imp-drop-hint">Drop a .txt, .eml, PDF or photo here</div>
        <div class="imp-busy" id="imp-busy" hidden><b id="imp-busy-t">Reading...</b><div class="bar"><i id="imp-busy-bar"></i></div><span class="small muted">Scanned pages take a few seconds each.</span></div></div>
      <div class="small muted" id="imp-docinfo" ${source ? "" : "hidden"}>${h(source || "")}</div>
      <div class="row" style="margin-top:10px"><label class="btn sm">Choose a file<input type="file" id="imp-file" accept=".txt,.eml,.pdf,text/plain,message/rfc822,application/pdf,image/png,image/jpeg,image/webp,image/bmp,image/tiff" hidden></label>
        <span class="muted small">Try a sample:</span>${IMPORT_SAMPLES.map((s, i) => `<button class="btn sm ghost" data-sample="${i}">${i + 1}. ${h(s.title)}</button>`).join("")}<button class="btn sm ghost" data-pdfsample>${IMPORT_SAMPLES.length + 1}. Scanned paper form (PDF)</button></div>`;
    $("#imp-foot", bg).innerHTML = `<button class="btn ghost" data-demo title="Adds the five sample messages to your inbox as marked demo intakes">Add all 5 samples to inbox</button><span class="grow"></span><button class="btn ghost" data-x2>Cancel</button><button class="btn primary" id="imp-go">Read message →</button>`;
    $("[data-x2]", bg).onclick = close;
    const ta = $("#imp-text", bg);
    $$("[data-sample]", bg).forEach((b) => b.onclick = () => { ta.value = IMPORT_SAMPLES[+b.dataset.sample].text; source = ""; $("#imp-docinfo", bg).hidden = true; ta.focus(); });
    const readFile = async (file) => {
      if (!file) return;
      const info = $("#imp-docinfo", bg);
      if (/\.(txt|eml|text)$/i.test(file.name) || /^text\/|rfc822/.test(file.type)) {
        const r = new FileReader(); r.onload = () => { ta.value = r.result; source = ""; info.hidden = true; }; r.readAsText(file); return;
      }
      if (!/pdf$|^image\//i.test(file.type) && !/\.(pdf|png|jpe?g|webp|bmp|tiff?)$/i.test(file.name)) return toast("Please choose a text, email, PDF or image file");
      if (file.size > 40e6) return toast("That file is too large (40 MB maximum)");
      const busy = $("#imp-busy", bg), go = $("#imp-go", bg);
      busy.hidden = false; go.disabled = true;
      try {
        const r = await readDocument(file, (t, p) => { $("#imp-busy-t", bg).textContent = t; $("#imp-busy-bar", bg).style.width = Math.round((p || 0) * 100) + "%"; });
        if (!r.text.trim()) { toast("No text could be read from that file"); return; }
        ta.value = r.text.trim();
        source = r.kind === "image" ? `Photo / scan: ${file.name}` : r.ocrPages ? `Scanned PDF: ${file.name}` : `PDF: ${file.name}`;
        info.innerHTML = `${h(file.name)}: ${r.kind === "image" ? "image read with text recognition" : `${r.pages} page${r.pages === 1 ? "" : "s"}${r.ocrPages ? `, ${r.ocrPages === r.pages ? "all" : r.ocrPages} scanned (read with text recognition)` : ", typed text"}`}${r.pages > 20 ? " · only the first 20 pages were read" : ""}. Check the text below for misread words, then click <b>Read message</b>.`;
        info.hidden = false;
      } catch (e) { console.error(e); toast("Could not read that file: " + e.message); }
      finally { busy.hidden = true; go.disabled = false; }
    };
    $("#imp-file", bg).onchange = (e) => readFile(e.target.files[0]);
    $("[data-pdfsample]", bg).onclick = async () => {
      const blob = await fetch("/samples/scanned-intake-form.pdf").then((r) => r.ok ? r.blob() : null).catch(() => null);
      if (!blob) return toast("Sample PDF not found");
      readFile(new File([blob], "6 - Scanned paper form - turning 65.pdf", { type: "application/pdf" }));
    };
    const drop = $("#imp-drop", bg);
    drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
    drop.ondragleave = () => drop.classList.remove("over");
    drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("over"); readFile(e.dataTransfer.files[0]); };
    $("#imp-go", bg).onclick = () => { if (!ta.value.trim()) return toast("Paste a message first"); step2(ta.value); };
    $("[data-demo]", bg).onclick = async (e) => {
      e.target.disabled = true;
      for (const s of IMPORT_SAMPLES) {
        const r = parseIntakeText(s.text);
        await fetch("/api/public/intake", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: r.kind, answers: finishImported(r.kind, { ...r.answers }, `Sample: ${s.title}`, s.text, true) }) });
      }
      close(); toast("5 sample intakes added"); IS.status = "new"; route();
    };
    setTimeout(() => ta.focus(), 30);
  };
  const step2 = (raw, forceKind) => {
    const r = parseIntakeText(raw, forceKind);
    const def = INTAKE_FORMS[r.kind];
    const sections = def.sections.filter((s) => s.title !== "Permission to contact");
    $("#imp-body", bg).innerHTML = `
      <div class="imp-grid">
        <div><div class="row" style="margin-bottom:8px"><b>Found ${r.found.size} detail${r.found.size === 1 ? "" : "s"}</b>
          <span class="muted small">Highlighted fields were filled from the message. Check everything before saving.</span><span class="grow"></span>
          <label class="small">Form <select id="imp-kind">${IMPORT_KINDS.map(([v, t]) => `<option value="${v}" ${v === r.kind ? "selected" : ""}>${t}</option>`).join("")}</select></label></div>
          ${r.answers._age ? `<div class="small muted" style="margin-bottom:6px">Age mentioned: ${h(r.answers._age)} (no birth date found)</div>` : ""}
          ${r.answers.paper_consent ? `<div class="small" style="margin-bottom:6px"><span class="pill planned">${h(r.answers.paper_consent)}</span> Check the signature on the paper form.</div>` : ""}
          <div id="imp-flags">${importFlagsHtml(r.kind, r.answers)}</div>
          <form id="imp-form">${sections.map((s) => `<fieldset><legend>${h(s.title)}</legend><div class="form">${s.fields.map((f) => renderIntakeField(f, {})).join("")}</div></fieldset>`).join("")}</form></div>
        <aside class="imp-src"><div class="small muted" style="margin-bottom:6px">Original message (saved with the intake)</div><pre>${highlightSource(raw, r.answers)}</pre></aside>
      </div>`;
    const form = $("#imp-form", bg);
    fillIntakeForm(form, def, r.answers);
    const readForm = () => collectIntake(form, { sections });
    form.addEventListener("input", () => { $("#imp-flags", bg).innerHTML = importFlagsHtml(r.kind, { ...readForm(), contact_basis: "imported" }); });
    form.dispatchEvent(new Event("input"));
    $("#imp-kind", bg).onchange = (e) => step2(raw, e.target.value);
    $("#imp-foot", bg).innerHTML = `<button class="btn ghost" id="imp-back">← Edit message</button><span class="grow"></span><button class="btn ghost" data-x2>Cancel</button><button class="btn primary" id="imp-save">Create intake</button>`;
    $("[data-x2]", bg).onclick = close;
    $("#imp-back", bg).onclick = () => step1(raw);
    $("#imp-save", bg).onclick = async () => {
      const kind = $("#imp-kind", bg).value;
      const answers = readForm();
      if (!answers.name) return toast("Please enter the person's name");
      if (kind === "referral" && !answers.beneficiary_name) return toast("Please enter the name of the person being referred");
      if (r.answers.paper_consent) answers.paper_consent = r.answers.paper_consent;
      if (r.answers.soa_paper_date) answers.soa_paper_date = r.answers.soa_paper_date;
      finishImported(kind, answers, source, raw, false);
      const res = await fetch("/api/public/intake", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, answers }) });
      const out = await res.json();
      if (!res.ok) return toast(out.error || "Could not save");
      close(); toast("Intake created"); location.hash = `#/intakes/${out.id}`;
    };
  };
  step1();
}

/* Add where the intake came from and on what basis the agency may contact the person */
function finishImported(kind, answers, source, raw, sample) {
  answers.import_source = sample ? source : source ? `Imported from ${source.replace(/^(\w)/, (c) => c.toLowerCase())}` : "Imported from email/text";
  if (kind !== "referral") answers.contact_basis = "The person contacted us - you may respond to their request. Get permission before marketing other products.";
  if (answers.soa_products && !answers.soa_signature && answers.paper_consent) {
    answers.soa_signature = "Signed on paper (see original)";
    if (answers.soa_paper_date) answers.soa_signed_on = answers.soa_paper_date + " 00:00";
  }
  if (sample) answers.sample = "yes";
  answers.original_text = (raw || "").slice(0, 20000);
  for (const k of Object.keys(answers)) if (k.startsWith("_")) delete answers[k];
  return answers;
}

function fillIntakeForm(form, def, ans) {
  for (const s of def.sections) for (const f of s.fields) {
    const v = ans[f.k]; if (!v) continue;
    const mark = (el) => el && (el.closest("label") || el).classList.add("auto");
    if (f.type === "checks") {
      splitList(v).forEach((x) => { const box = form.querySelector(`input[name="${f.k}"][value="${CSS.escape(x)}"]`); if (box) { box.checked = true; mark(box.closest(".opts")); } });
    } else if (f.type === "radio") {
      const r = form.querySelector(`input[name="${f.k}"][value="${CSS.escape(String(v))}"]`); if (r) { r.checked = true; mark(r.closest(".opts")); }
    } else if (form.elements[f.k]) {
      const el = form.elements[f.k];
      if (el.tagName === "SELECT" && ![...el.options].some((o) => o.value === v)) continue;
      el.value = v; mark(el);
    }
  }
}

function highlightSource(raw, ans) {
  let out = h(raw);
  const vals = Object.entries(ans).filter(([k, v]) => typeof v === "string" && !k.startsWith("_") && v.length >= 4 && v.length < 140 && !/^(Yes|No)$/.test(v))
    .flatMap(([, v]) => v.split("\n")).filter((v) => v.length >= 4).sort((x, y) => y.length - x.length);
  for (const v of vals) {
    const esc = h(v).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`(?<!<mark>[^<]*)${esc}`, "i"), (m) => `<mark>${m}</mark>`);
  }
  return out;
}
