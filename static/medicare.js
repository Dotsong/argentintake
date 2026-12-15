/* Medicare rules engine: enrollment windows, compliance flags, Scope of Appointment timing
   and Medicare number (MBI) checks. Plain functions, no dependencies, so the same file runs
   in the browser and in Node for tests.

   Decision support only. Rules follow CMS guidance as of 2026; always confirm a client's
   election period with the carrier or CMS before submitting an application. */
const MEDICARE = (() => {
  const pad = (n) => String(n).padStart(2, "0");
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ""); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
  const firstOf = (d) => new Date(d.getFullYear(), d.getMonth(), 1);
  const addMonths = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, 1);
  const endOfMonth = (d, plus = 0) => new Date(d.getFullYear(), d.getMonth() + plus + 1, 0);
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const today0 = (t) => { const d = t ? new Date(t) : new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
  const list = (s) => (s || "").split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean);
  const has = (s, re) => re.test(s || "");

  function age(dob, on) {
    const b = parse(dob); if (!b) return null;
    const t = today0(on);
    let a = t.getFullYear() - b.getFullYear();
    if (t.getMonth() < b.getMonth() || (t.getMonth() === b.getMonth() && t.getDate() < b.getDate())) a--;
    return a;
  }

  /* Medicare treats you as reaching 65 the day BEFORE your birthday, so someone born on
     the 1st of a month is eligible from the first of the previous month. */
  function eligibilityMonth(dob) {
    const b = parse(dob); if (!b) return null;
    const d = new Date(b.getFullYear() + 65, b.getMonth(), 1);
    return b.getDate() === 1 ? addMonths(d, -1) : d;
  }

  /* MBI: 11 characters. Letters S, L, O, I, B, Z are never used.
     Positions: 1 = 1-9, 2/5/8/9 = letter, 4/7/10/11 = digit, 3/6 = letter or digit. */
  const L = "[AC-HJKMNP-RT-Y]", AN = "[AC-HJKMNP-RT-Y0-9]";
  const MBI_RE = new RegExp(`^[1-9]${L}${AN}\\d${L}${AN}\\d${L}${L}\\d\\d$`);
  const mbiClean = (s) => (s || "").toUpperCase().replace(/[\s-]/g, "");
  const mbiValid = (s) => MBI_RE.test(mbiClean(s));
  const mbiFormat = (s) => { const c = mbiClean(s); return c.length === 11 ? `${c.slice(0, 4)}-${c.slice(4, 7)}-${c.slice(7)}` : c; };
  const mbiMask = (s) => { const c = mbiClean(s); return c ? `••••-•••-•${c.slice(-3)}` : ""; };

  /* ---------- enrollment windows ----------
     Input: a flat object with any of: dob, part_a_date, part_b_date, medicare_status,
     current_coverage, employer_coverage_end, move_date, medicaid, conditions, reason.
     Output: windows sorted open first, each {code, name, start, end, status, effective, note}. */
  function windows(a, on) {
    const t = today0(on), out = [];
    const st = (s, e) => (e && t > e ? "closed" : s && t < s ? "upcoming" : "open");
    const push = (w) => out.push({ ...w, status: w.status || st(w.start, w.end), start: w.start ? iso(w.start) : "", end: w.end ? iso(w.end) : "" });
    const coverage = (a.current_coverage || "") + " " + (a.current_plan || "");
    const partB = parse(a.part_b_date);
    const hasB = !!partB || /Part A and Part B/i.test(a.medicare_status || "");
    const inMA = has(coverage, /Medicare Advantage|\bMAPD\b|\bHMO\b|\bPPO\b|D-?SNP|C-?SNP/i);
    // Already has Medicare if they hold any Medicare product (a Medigap or MA plan needs Part B)
    const onMedicare = hasB || has(coverage, /Medicare Advantage|Medigap|Supplement|Part D|Original Medicare/i);
    const elig = eligibilityMonth(a.dob);
    const ageNow = age(a.dob, t);

    // Initial Enrollment Period: 3 months before the 65th-birthday month, that month, 3 after
    if (elig && !partB) {
      const s = addMonths(elig, -3), e = endOfMonth(elig, 3);
      if (t <= e && !onMedicare) push({ code: "IEP", name: "Initial Enrollment Period (turning 65)", start: s, end: e,
        effective: t < elig ? iso(elig) : iso(addMonths(firstOf(t), 1)),
        note: `Eligible from ${iso(elig)}. Sign up before ${iso(elig)} and Part B starts that month; sign up in or after it and coverage starts the month after. Medicare Advantage / Part D can be chosen in the same window.` });
      // General Enrollment Period, if the IEP has passed with no Part B and no employer coverage
      if (t > e && !onMedicare && !has(coverage, /employer|union|retiree/i)) {
        let y = t.getFullYear(); if (t > new Date(y, 2, 31)) y++;
        push({ code: "GEP", name: "General Enrollment Period (Part A / B)", start: new Date(y, 0, 1), end: new Date(y, 2, 31),
          note: "Part B starts the month after signing up. A late enrollment penalty may apply (10% for each full 12 months without Part B or creditable coverage). After Part B is added there is a window to join Medicare Advantage / Part D - confirm its dates with CMS or the carrier." });
      }
    }

    // Medigap Open Enrollment: 6 months from the first month with Part B AND age 65+
    if (partB && elig) {
      const s = firstOf(partB) > elig ? firstOf(partB) : elig;
      const e = endOfMonth(s, 5);
      if (t <= addDays(e, 365)) push({ code: "MEDIGAP-OE", name: "Medigap open enrollment", start: s, end: e,
        note: "Guaranteed issue: any Medigap plan sold in the state, no health questions. After this, most states allow underwriting unless a guaranteed-issue right applies." });
    } else if (partB && ageNow !== null && ageNow < 65) {
      push({ code: "MEDIGAP-U65", name: "Medigap under 65", status: "info", note: "Under-65 Medigap access depends on the state. A full Medigap open enrollment starts when they turn 65." });
    }

    // Annual Enrollment Period: Oct 15 - Dec 7, changes start Jan 1
    let y = t.getFullYear(); if (t > new Date(y, 11, 7)) y++;
    push({ code: "AEP", name: "Annual Enrollment Period", start: new Date(y, 9, 15), end: new Date(y, 11, 7), effective: `${y + 1}-01-01`,
      note: "Anyone with Medicare can join, switch or drop a Medicare Advantage or Part D plan." });

    // Medicare Advantage Open Enrollment Period: Jan 1 - Mar 31, MA members only
    if (inMA) {
      let y2 = t.getFullYear(); if (t > new Date(y2, 2, 31)) y2++;
      push({ code: "MA-OEP", name: "Medicare Advantage Open Enrollment", start: new Date(y2, 0, 1), end: new Date(y2, 2, 31),
        note: "One change: to another MA plan, or back to Original Medicare (+ a Part D plan). Changes start the 1st of the next month. New MA members also get this for their first 3 months of Medicare." });
    }

    // Special Enrollment Periods
    const empEnd = parse(a.employer_coverage_end);
    if (empEnd || has(a.reason, /employer|retir/i)) {
      if (empEnd) {
        push({ code: "SEP-EGHP", name: "SEP: losing employer coverage (MA / Part D)", start: addMonths(firstOf(empEnd), -1), end: endOfMonth(empEnd, 2),
          note: "Medicare Advantage or Part D: up to 2 full months after the month employer coverage ends." });
        push({ code: "SEP-B", name: "Part B special enrollment (after employment ends)", start: addMonths(firstOf(empEnd), -1), end: endOfMonth(empEnd, 8),
          note: "8 months after the employment or the coverage ends, whichever comes first - no Part B late penalty. Needs CMS-L564 completed by the employer (and CMS-40B). COBRA and retiree coverage do NOT count as current employment." });
      } else {
        push({ code: "SEP-EGHP", name: "SEP: losing employer coverage", status: "info", note: "Ask when employer coverage ends - that date starts a 2-month MA/Part D window and an 8-month Part B window." });
      }
    }
    const moved = parse(a.move_date);
    if (moved || has(a.reason, /\bmov(ed|ing|e)\b/i)) {
      if (moved) push({ code: "SEP-MOVE", name: "SEP: permanent move", start: t < moved ? addMonths(firstOf(moved), -1) : firstOf(moved), end: endOfMonth(moved, 2),
        note: "Moving out of the plan's service area or to a new area with new plan options. If told before moving, starts the month before; otherwise the month of the move plus 2 full months. A Medigap policy moves with them." });
      else push({ code: "SEP-MOVE", name: "SEP: permanent move", status: "info", note: "Get the move date: the window is the month of the move plus 2 full months." });
    }
    if (has(a.medicaid, /medicaid|extra help|LIS|savings/i)) {
      push({ code: "SEP-DUAL", name: "SEP: Medicaid / Extra Help", status: "open", note: "Can change once per month: into Original Medicare with a stand-alone Part D plan, or into an integrated D-SNP where available. Check D-SNP options for full-benefit duals." });
    }
    if (has(a.conditions, /nursing home|assisted living/i)) {
      push({ code: "SEP-INST", name: "SEP: lives in an institution", status: "open", note: "Can change MA / Part D any month while living in a qualifying facility, and for 2 months after leaving. I-SNPs may be available." });
    }
    if (has(a.conditions, /diabetes|heart failure|heart disease|COPD|lung|end-stage|dialysis|dementia|cancer/i)) {
      push({ code: "SEP-CSNP", name: "SEP: chronic condition (C-SNP)", status: "open", note: "People with a qualifying chronic condition can join a C-SNP for that condition outside other windows (once eligible; the window ends on joining). The condition must be verified by the plan." });
    }
    push({ code: "SEP-5STAR", name: "SEP: 5-star plan", status: "info", note: "Once between Dec 8 and Nov 30, can switch into a plan with a 5-star overall rating, if one is available in their area." });

    const rank = { open: 0, upcoming: 1, info: 2, closed: 3 };
    return out.sort((x, y) => rank[x.status] - rank[y.status] || (x.end || "9").localeCompare(y.end || "9"));
  }

  /* ---------- compliance and attention flags ----------
     Each flag: {level: "warn" | "info", text}. "warn" items need action before selling. */
  function flags(a, opts = {}) {
    const out = [];
    const W = (text) => out.push({ level: "warn", text }), I = (text) => out.push({ level: "info", text });
    const kind = opts.kind || "beneficiary";
    if (kind === "referral") {
      if (!/^yes/i.test(a.beneficiary_aware || "")) W("Referral without the person's permission to contact: don't call them. You may mail information, or ask the referrer to have them contact you.");
      else I("Referrer says the person asked to be contacted. Confirm permission and record it on the first call.");
    } else if (kind === "beneficiary" && !a.permission_to_contact && !a.contact_basis) {
      W("No permission to contact recorded. Only respond to what the person asked for, and get permission before marketing.");
    }
    if (a.mbi && !mbiValid(a.mbi)) W(`Medicare number "${a.mbi}" isn't a valid MBI format. Check it against the card.`);
    if (kind !== "service" && !a.soa_signature) I("No Scope of Appointment yet. Get it at least 48 hours before a scheduled sales meeting (exceptions: meetings the client starts unscheduled, and appointments in the last 4 days of an enrollment period).");
    if (a.soa_signature && a.soa_products) I(`Scope of Appointment recorded for: ${a.soa_products}. Don't discuss other products without a new one, and check your carriers accept this format.`);
    const ag = age(a.dob, opts.on);
    const started = (d) => !d || parse(d) <= today0(opts.on);
    const elig = eligibilityMonth(a.dob);
    if (ag !== null && ag < 65 && /Part A/i.test(a.medicare_status || "") && started(a.part_a_date) && elig && (elig - today0(opts.on)) / 864e5 > 120) I(`Age ${ag} with Medicare: entitled through disability or ESRD. Medigap under 65 depends on the state.`);
    if (has(a.medicaid, /medicaid|savings program|extra help|LIS/i)) I(`${a.medicaid}: check D-SNPs, Extra Help on Part D, and the monthly dual/LIS SEP. Verify Medicaid level before quoting.`);
    if (has(a.medicaid, /not sure/i)) I("Unsure about Medicaid / Extra Help: screen for eligibility (income and assets) before quoting.");
    if (has(a.conditions, /end-stage|dialysis/i)) I("ESRD: can join Medicare Advantage (since 2021). Medigap under 65 with ESRD depends on the state.");
    if (has(a.conditions, /dementia/i)) W("Dementia noted: involve the authorized representative and confirm the client understands what they're enrolling in.");
    if (has(a.conditions, /nursing home|assisted living/i)) I("Lives in a facility: check I-SNPs and the institutional SEP.");
    if (a.authorized_rep) I(`Authorized representative: ${a.authorized_rep}. Get a copy of the POA or authorization before they sign for the client.`);
    if (a.language && !/^english$/i.test(a.language.trim())) I(`Preferred language: ${a.language}. Offer an interpreter and in-language materials.`);
    if (has(a.current_coverage, /employer|union|retiree/i)) I("Has employer / union / retiree coverage: get the creditable coverage notice, and check how it works with Medicare before dropping anything. Dropping retiree coverage can be permanent.");
    if (has(a.current_coverage, /\bVA\b|TRICARE/)) I("VA / TRICARE: TRICARE For Life requires Part B. VA drug coverage is creditable.");
    if (has(a.current_coverage, /Marketplace/i)) I("Marketplace plan: stop it when Medicare starts (premium tax credits stop once they are eligible for premium-free Part A).");
    if (/^yes/i.test(a.tobacco || "")) I("Tobacco use: Medigap rates may be higher.");
    if (has(a.medicare_status, /not yet|not sure/i) && ag !== null && ag >= 65) W(`Age ${ag} and not (sure they're) enrolled in Medicare: check for creditable coverage and late penalties.`);
    const empEnd = a.employer_coverage_end;
    if (empEnd) {
      const days = Math.round((parse(empEnd) - today0(opts.on)) / 864e5);
      if (days >= -60 && days <= 90) W(`Employer coverage ends ${empEnd} (${days >= 0 ? `in ${days} days` : `${-days} days ago`}): set up Part B and a plan so there's no gap.`);
    }
    return out;
  }

  /* ---------- Scope of Appointment 48-hour check ----------
     appointment_at / soa_signed_at as "YYYY-MM-DDTHH:MM" (or with a space). */
  function soaCheck(c, on) {
    const when = (s) => (s ? new Date(s.replace(" ", "T")) : null);
    const appt = when(c.appointment_at), soa = when(c.soa_signed_at);
    if (["service", "annual_review"].includes(c.kind) && !appt) return { status: "na", text: "" };
    if (!appt) return soa ? { status: "ok", text: `Scope of Appointment signed ${c.soa_signed_at.replace("T", " ")}.` } : { status: "na", text: "No appointment set." };
    const now = on ? new Date(on) : new Date();
    if (!soa) {
      const left = (appt - now) / 36e5;
      return { status: "missing", text: left > 48 ? `No Scope of Appointment. Get it signed by ${fmt(new Date(appt - 48 * 36e5))} to keep the 48-hour rule.`
        : "No Scope of Appointment, and the appointment is less than 48 hours away. Reschedule unless an exception applies (client-initiated unscheduled meeting, or the last 4 days of an enrollment period)." };
    }
    const gap = (appt - soa) / 36e5;
    if (gap < 0) return { status: "late", text: "Scope of Appointment is dated after the appointment." };
    if (gap < 48) return { status: "late", text: `Scope of Appointment signed only ${Math.round(gap)} hours before the appointment. 48 hours are required unless an exception applies - note the exception in the log.` };
    return { status: "ok", text: `Scope of Appointment signed ${Math.round(gap / 24)} days before the appointment. Products: ${c.soa_products || "not recorded"}.` };
  }
  const fmt = (d) => `${iso(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

  return { age, eligibilityMonth, windows, flags, soaCheck, mbiValid, mbiFormat, mbiMask, mbiClean, iso, parse, list };
})();
if (typeof module !== "undefined") module.exports = MEDICARE;
