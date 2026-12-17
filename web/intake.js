/* Intake form definitions + renderer. Also loaded by the main app for labels. */
const SOA_PRODUCTS = [
  "Medicare Advantage Plans (Part C) and Cost Plans",
  "Stand-alone Medicare Prescription Drug Plans (Part D)",
  "Medicare Supplement (Medigap) Products",
  "Dental / Vision / Hearing Products",
  "Hospital Indemnity Products",
];
const REASONS = ["", "Turning 65 / new to Medicare", "Retiring or losing employer coverage", "Want to change plans",
  "Moved or moving", "Looking for a Medicare Supplement (Medigap)", "Drug plan help", "Annual plan review",
  "Premium or costs went up", "Doctor or drug not covered", "Other"];
const URGENCY = [["normal", "In the next few weeks"], ["high", "This week"], ["urgent", "As soon as possible"], ["low", "No rush - just planning ahead"]];

const INTAKE_FORMS = {
  beneficiary: {
    title: "Medicare client intake",
    blurb: "Tell us a little about you and your Medicare coverage. A licensed agent will review it and contact you the way you prefer. This is a demo: please use made-up details, not your real Medicare number or health information.",
    sections: [
      { title: "About you", fields: [
        { k: "name", label: "Full name", type: "text", req: true },
        { k: "dob", label: "Date of birth", type: "date" },
        { k: "phone", label: "Phone", type: "tel" },
        { k: "email", label: "Email", type: "email" },
        { k: "address", label: "Street address", type: "text", full: true },
        { k: "zip", label: "ZIP code", type: "text", hint: "Plans depend on where you live" },
        { k: "county", label: "County", type: "text" },
        { k: "preferred_contact", label: "Best way to reach you", type: "radio", opts: ["Phone", "Text", "Email"] },
        { k: "best_time", label: "Best time to reach you", type: "text" },
        { k: "language", label: "Preferred language", type: "text", hint: "Tell us if you'd like an interpreter" },
        { k: "authorized_rep", label: "Someone who helps you with decisions", type: "text", full: true, hint: "Name, relationship and phone - e.g. power of attorney or caregiver" },
        { k: "how_heard", label: "How did you hear about us?", type: "select", opts: ["", "Seminar or event", "Friend or family", "Doctor's office", "Mailer or postcard", "Online search", "Social media", "TV, radio or newspaper", "I'm a current client", "Other"] },
      ]},
      { title: "Your Medicare today", fields: [
        { k: "medicare_status", label: "Do you have Medicare yet?", type: "radio", full: true, opts: ["Part A and Part B", "Part A only", "Not yet enrolled", "Not sure"] },
        { k: "part_a_date", label: "Part A start date", type: "date", hint: "On your red, white and blue card" },
        { k: "part_b_date", label: "Part B start date", type: "date" },
        { k: "mbi", label: "Medicare number (optional)", type: "text", hint: "11 characters, e.g. 1EG4-TE5-MK73" },
        { k: "medicaid", label: "Do you get Medicaid or Extra Help?", type: "select", opts: ["", "No", "Full Medicaid", "Medicare Savings Program", "Extra Help (LIS)", "Not sure"] },
        { k: "current_coverage", label: "What coverage do you have now?", type: "checks", full: true, opts: [
          "Original Medicare only", "Medicare Advantage", "Medicare Supplement (Medigap)", "Part D drug plan",
          "Employer or union coverage", "Retiree coverage", "Medicaid", "VA or TRICARE", "Marketplace (ACA) plan", "No coverage"] },
        { k: "current_carrier", label: "Current insurance company", type: "text" },
        { k: "current_plan", label: "Current plan name", type: "text" },
        { k: "employer_coverage_end", label: "If employer coverage is ending, when?", type: "date" },
      ]},
      { title: "What can we help with?", fields: [
        { k: "reason", label: "Main reason", type: "select", req: true, full: true, opts: REASONS },
        { k: "reason_detail", label: "Tell us more", type: "textarea", full: true },
        { k: "move_date", label: "If you moved, when?", type: "date" },
        { k: "urgency", label: "How soon do you need help?", type: "select", opts: URGENCY },
        { k: "interested_in", label: "What would you like to talk about?", type: "checks", full: true, opts: [
          "Medicare Advantage (Part C)", "Medicare Supplement (Medigap)", "Part D drug plan", "Dental / vision / hearing",
          "Hospital indemnity", "Not sure - explain my options"] },
        { k: "priorities", label: "What matters most to you?", type: "checks", full: true, opts: [
          "Keep my doctors", "Low monthly premium", "Low out-of-pocket costs", "Drug costs", "Dental / vision / hearing extras",
          "Coverage when traveling", "See any doctor without referrals"] },
      ]},
      { title: "Doctors and prescriptions", fields: [
        { k: "doctors", label: "Doctors you want to keep", type: "textarea", full: true, hint: "Name, specialty, city" },
        { k: "prescriptions", label: "Prescriptions", type: "textarea", full: true, hint: "Name, strength and how often, e.g. Atorvastatin 20 mg once a day" },
        { k: "pharmacy", label: "Pharmacy you use", type: "text", full: true },
      ]},
      { title: "Health (optional - helps us find special needs plans)", fields: [
        { k: "conditions", label: "Do any of these apply?", type: "checks", full: true, opts: [
          "Diabetes", "Chronic heart failure", "Heart disease", "COPD or chronic lung disease", "End-stage renal disease (dialysis)",
          "Cancer", "Dementia", "Lives in a nursing home or assisted living"] },
        { k: "tobacco", label: "Do you use tobacco?", type: "radio", opts: ["No", "Yes"] },
      ]},
      { title: "Meeting with an agent", fields: [
        { k: "meeting_preference", label: "How would you like to meet?", type: "radio", opts: ["Phone", "Video", "In person"] },
        { k: "preferred_dates", label: "Days and times that work", type: "text" },
      ]},
      { title: "Scope of Appointment (optional)", fields: [
        { k: "soa_info", type: "info", full: true, text: "Medicare requires a record of which products you want to discuss before a sales meeting. Tick the products you'd like to talk about and type your name to sign. By signing, you agree to a meeting with a sales agent to discuss the types of products you checked. The person who will discuss the products is either employed or contracted by a Medicare plan. They do not work directly for the Federal government. This individual may also be paid based on your enrollment in a plan. Signing does NOT obligate you to enroll in a plan, affect your current or future enrollment, or enroll you in a Medicare plan." },
        { k: "soa_products", label: "Products to discuss", type: "checks", full: true, opts: SOA_PRODUCTS },
        { k: "soa_signature", label: "Type your full name to sign", type: "text", full: true },
      ]},
      { title: "Permission to contact", fields: [
        { k: "permission_to_contact", label: "I agree that this agency and its licensed agents may contact me by phone, text or email about Medicare plan options. I can withdraw this at any time.", type: "checkbox", req: true, full: true },
        { k: "tpmo", type: "tpmo", full: true },
      ]},
    ],
  },
  referral: {
    title: "Refer someone",
    blurb: "Doctors' offices, family members, advisors and clients: tell us who could use help with Medicare.",
    sections: [
      { title: "You", fields: [
        { k: "name", label: "Your name", type: "text", req: true },
        { k: "referrer_org", label: "Office / organization", type: "text" },
        { k: "referrer_relationship", label: "Your relationship to them", type: "select", opts: ["", "Doctor's office or clinic", "Family member", "Friend", "Financial advisor", "Employer / HR", "Current client", "Another agent", "Other"] },
        { k: "phone", label: "Your phone", type: "tel" },
        { k: "email", label: "Your email", type: "email" },
      ]},
      { title: "The person you're referring", fields: [
        { k: "beneficiary_name", label: "Their name", type: "text", req: true },
        { k: "dob", label: "Date of birth", type: "date" },
        { k: "beneficiary_phone", label: "Their phone", type: "tel" },
        { k: "beneficiary_email", label: "Their email", type: "email" },
        { k: "zip", label: "ZIP code", type: "text" },
        { k: "referral_reason", label: "What do they need help with?", type: "select", full: true, opts: REASONS },
        { k: "referral_detail", label: "Details", type: "textarea", full: true },
        { k: "beneficiary_aware", label: "Have they agreed to be contacted by us?", type: "radio", full: true, opts: ["Yes, they asked us to call", "No / not sure"] },
      ]},
    ],
  },
  service: {
    title: "Existing client: service request",
    blurb: "Already a client? Tell us what you need - ID cards, bills, claims, coverage problems or changes.",
    sections: [
      { title: "You", fields: [
        { k: "name", label: "Full name", type: "text", req: true },
        { k: "dob", label: "Date of birth", type: "date" },
        { k: "phone", label: "Phone", type: "tel" },
        { k: "email", label: "Email", type: "email" },
        { k: "current_carrier", label: "Insurance company", type: "text" },
        { k: "current_plan", label: "Plan name", type: "text" },
      ]},
      { title: "Your request", fields: [
        { k: "request_type", label: "Type of request", type: "select", req: true, full: true, opts: ["", "ID card", "Premium or billing question", "Bill or claim from a provider", "Prior authorization / coverage denied", "Pharmacy or drug coverage problem", "Change of address or phone", "Add or check a doctor", "Cancel or change my plan", "Other"] },
        { k: "request_detail", label: "Describe what you need", type: "textarea", req: true, full: true },
        { k: "urgency", label: "How soon do you need help?", type: "select", opts: URGENCY },
        { k: "preferred_contact", label: "Best way to reach you", type: "radio", opts: ["Phone", "Text", "Email"] },
      ]},
    ],
  },
};

const INTAKE_KIND_LABEL = { beneficiary: "Client intake", referral: "Referral", service: "Service request" };

function intakeLabel(kind, key) {
  for (const k of [kind, "beneficiary", "referral", "service"]) {
    const f = INTAKE_FORMS[k];
    if (f) for (const s of f.sections) for (const x of s.fields) if (x.k === key && x.label) return x.label;
  }
  const extra = { contact_basis: "Contact basis", import_source: "Source", paper_consent: "Paper form" };
  return extra[key] || key.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
}

function escHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/* CMS-required third-party marketing organization (TPMO) disclaimer, using the agency's numbers */
function tpmoText(info = {}) {
  const orgs = info.tpmo_orgs || "[number of]", plans = info.tpmo_plans || "[number of]";
  return `We do not offer every plan available in your area. Currently we represent ${orgs} organizations which offer ${plans} products in your area. Please contact Medicare.gov, 1-800-MEDICARE, or your local State Health Insurance Program (SHIP) to get information on all of your options.`;
}

function renderIntakeField(f, info) {
  const req = f.req ? " required" : "";
  const cls = f.full ? "full" : "";
  const hint = f.hint ? ` <span class="hint">${escHtml(f.hint)}</span>` : "";
  const lab = `${escHtml(f.label)}${f.req ? " *" : ""}${hint}`;
  const opt = (o) => (Array.isArray(o) ? o : [o, o || "Choose..."]);
  switch (f.type) {
    case "info":
      return `<div class="${cls} info-note">${escHtml(f.text)}</div>`;
    case "tpmo":
      return `<div class="${cls} info-note tpmo">${escHtml(tpmoText(info))}</div>`;
    case "textarea":
      return `<label class="${cls}">${lab}<textarea name="${f.k}"${req}></textarea></label>`;
    case "select":
      return `<label class="${cls}">${lab}<select name="${f.k}"${req}>${f.opts.map((o) => { const [v, t] = opt(o); return `<option value="${escHtml(v)}">${escHtml(t)}</option>`; }).join("")}</select></label>`;
    case "radio":
      return `<label class="${cls}">${lab}<div class="opts">${f.opts.map((o) => `<label><input type="radio" name="${f.k}" value="${escHtml(o)}"> ${escHtml(o)}</label>`).join("")}</div></label>`;
    case "checks":
      return `<label class="${cls}">${lab}<div class="opts">${f.opts.map((o) => `<label><input type="checkbox" name="${f.k}" value="${escHtml(o)}"> ${escHtml(o)}</label>`).join("")}</div></label>`;
    case "checkbox":
      return `<label class="${cls}" style="flex-direction:row;gap:10px;font-weight:400;color:var(--ink)"><input type="checkbox" name="${f.k}" value="yes"${req} style="margin-top:3px"> <span>${escHtml(f.label)}</span></label>`;
    default:
      return `<label class="${cls}">${lab}<input type="${f.type}" name="${f.k}"${req}></label>`;
  }
}

function collectIntake(form, def) {
  const out = {};
  for (const s of def.sections) for (const f of s.fields) {
    if (f.type === "info" || f.type === "tpmo") continue;
    if (f.type === "checks") {
      out[f.k] = [...form.querySelectorAll(`input[name="${f.k}"]:checked`)].map((i) => i.value).join(", ");
    } else if (f.type === "radio") {
      const c = form.querySelector(`input[name="${f.k}"]:checked`);
      out[f.k] = c ? c.value : "";
    } else if (f.type === "checkbox") {
      out[f.k] = form.querySelector(`input[name="${f.k}"]`).checked ? "yes" : "";
    } else {
      out[f.k] = form.elements[f.k].value.trim();
    }
  }
  return out;
}

async function bootIntakePage() {
  const root = document.getElementById("intake-root");
  if (!root) return;
  let info = {};
  try { info = await (await fetch("/api/public/info")).json(); } catch (e) {}
  const agency = info.agency_name || "";
  const kind = new URLSearchParams(location.search).get("kind");
  const head = `<div class="masthead"><div class="seal"><img src="/icon.svg" alt=""></div><h1>${escHtml(agency || "Medicare intake")}</h1>`;
  if (!INTAKE_FORMS[kind]) {
    root.innerHTML = `${head}<p class="muted">Choose the form that fits.</p></div>
      <div class="intake-choices">
        <a href="?kind=beneficiary"><b>Get help with Medicare</b><div class="muted">New to Medicare, changing plans, Medigap or drug plans.</div></a>
        <a href="?kind=service"><b>I'm already a client</b><div class="muted">ID cards, bills, claims, coverage problems or changes.</div></a>
        <a href="?kind=referral"><b>Refer someone</b><div class="muted">For doctors' offices, family members and advisors.</div></a>
      </div>
      <p class="small muted" style="margin-top:22px;text-align:center">${escHtml(tpmoText(info))}</p>`;
    return;
  }
  const def = INTAKE_FORMS[kind];
  root.innerHTML = `${head}<h2 style="font-weight:500">${escHtml(def.title)}</h2><p class="muted">${escHtml(def.blurb)}</p></div>
    <form id="f">${def.sections.map((s) => `<fieldset><legend>${escHtml(s.title)}</legend><div class="form">${s.fields.map((f) => renderIntakeField(f, info)).join("")}</div></fieldset>`).join("")}
    <div class="row"><a class="btn ghost" href="?">Back</a><span class="grow"></span><button class="btn primary" type="submit">Submit</button></div></form>`;
  const form = document.getElementById("f");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const answers = collectIntake(form, def);
    // A Scope of Appointment needs both the products and a signature
    if ((answers.soa_products && !answers.soa_signature) || (!answers.soa_products && answers.soa_signature)) {
      alert("To sign the Scope of Appointment, tick at least one product AND type your name. Or leave both empty to skip it.");
      return;
    }
    if (answers.soa_signature) answers.soa_signed_on = new Date().toISOString().slice(0, 16).replace("T", " ");
    const btn = form.querySelector("button[type=submit]");
    btn.disabled = true; btn.textContent = "Sending...";
    const r = await fetch("/api/public/intake", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, answers }) });
    if (r.ok) {
      root.innerHTML = `${head}<h2 style="font-weight:500">Thank you, ${escHtml(answers.name.split(" ")[0])}.</h2>
        <p class="muted">Your form was received. A licensed agent will be in touch${answers.preferred_contact ? ` by ${escHtml(answers.preferred_contact.toLowerCase())}` : ""}.</p><p><a class="btn" href="?">Fill in another form</a></p></div>`;
      window.scrollTo(0, 0);
    } else {
      const err = await r.json().catch(() => ({}));
      alert(err.error || "Something went wrong. Please try again.");
      btn.disabled = false; btn.textContent = "Submit";
    }
  });
}
demoReady(bootIntakePage);
