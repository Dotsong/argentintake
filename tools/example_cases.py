"""Load (or remove) fictional example cases so you can see how Argent Intake works.

    python tools/example_cases.py            add the examples
    python tools/example_cases.py --remove   delete everything the examples added

Every example covers a different case type and stage: new to Medicare, plan change,
annual review, Medicare Supplement, Part D and service requests, with tasks, calls,
appointments, Scope of Appointment records, plans and intake forms. Dates are set
relative to today. All people are made up; the Medicare numbers follow the MBI
format but are not real. Example records are tagged "[example]" in their notes.
"""
import datetime as dt
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import server  # noqa: E402

TAG = "[example]"
TODAY = dt.date.today()
NOW = dt.datetime.now().replace(second=0, microsecond=0)


def day(n):
    return (TODAY + dt.timedelta(days=n)).isoformat()


def at(days, hour, minute=0):
    """A weekday date-time `days` from today (weekends move to the nearest weekday, away from today)."""
    d = TODAY + dt.timedelta(days=days)
    while d.weekday() >= 5:
        d += dt.timedelta(days=1 if days >= 0 else -1)
    return dt.datetime.combine(d, dt.time(hour, minute)).strftime("%Y-%m-%dT%H:%M")


def monday(weeks):
    """Monday of this week + `weeks` weeks."""
    return TODAY - dt.timedelta(days=TODAY.weekday()) + dt.timedelta(weeks=weeks)


def stamp(days, hour=10):
    return f"{day(days)} {hour:02d}:00:00"


def dob_turning_65_in(months):
    """A birth date whose 65th birthday is `months` months from now (on the 15th)."""
    m = TODAY.month - 1 + months
    return dt.date(TODAY.year - 65 + m // 12, m % 12 + 1, 15).isoformat()


def dob_age(years, month, d):
    return dt.date(TODAY.year - years, month, d).isoformat()


def jan1():
    """Jan 1 when the latest AEP changes took effect (next Jan 1 once AEP has ended in December)."""
    return dt.date(TODAY.year + (1 if TODAY >= dt.date(TODAY.year, 12, 8) else 0), 1, 1).isoformat()


def first_of_next_month(k=1):
    m = TODAY.month - 1 + k
    return dt.date(TODAY.year + m // 12, m % 12 + 1, 1).isoformat()


SOA_ALL = ("Medicare Advantage Plans (Part C) and Cost Plans, "
           "Stand-alone Medicare Prescription Drug Plans (Part D), Medicare Supplement (Medigap) Products")
SOA_MAPD = "Medicare Advantage Plans (Part C) and Cost Plans, Stand-alone Medicare Prescription Drug Plans (Part D)"
SOA_PDP = "Stand-alone Medicare Prescription Drug Plans (Part D)"
SOA_GAP = "Medicare Supplement (Medigap) Products, Stand-alone Medicare Prescription Drug Plans (Part D)"


def examples():
    """Each example: client, optional intake, case, tasks [(title, done, due_offset)], activities, policies."""
    return [
        # ---------------- New to Medicare ----------------
        dict(
            client=dict(name="Gloria Mendes", kind="prospect", dob=dob_turning_65_in(2), phone="(555) 201-4410",
                        email="gloria.mendes@example.com", address="18 Harbor View Lane", zip="33704", county="Pinellas",
                        preferred_contact="Phone", ptc_date=day(-12)),
            intake=dict(kind="beneficiary", days=-12, answers=dict(
                medicare_status="Not yet enrolled", current_coverage="Employer or union coverage",
                current_carrier="Cigna", employer_coverage_end=day(75), reason="Turning 65 / new to Medicare",
                reason_detail="I turn 65 soon and retire this spring. I want to compare Medicare Advantage with a Medigap plan.",
                interested_in="Medicare Advantage (Part C), Medicare Supplement (Medigap)",
                priorities="Keep my doctors, Coverage when traveling", doctors="Dr. Alan Brooks (cardiology)",
                prescriptions="Atorvastatin 40 mg once a day", pharmacy="Walgreens on 4th Street",
                conditions="Heart disease", tobacco="No", meeting_preference="In person",
                soa_products=SOA_ALL, soa_signature="Gloria Mendes", permission_to_contact="yes")),
            case=dict(kind="new_to_medicare", status="appointment", priority="high", appointment_at=at(3, 10),
                      appointment_type="in_person", soa_signed_at=at(-12, 14), soa_products=SOA_ALL,
                      soa_method="Intake form (e-signature)", election_period="IEP (turning 65)",
                      goals="Keep my doctors, Coverage when traveling",
                      description="Retiring this spring; employer coverage ends. Wants MA vs. Medigap side by side. Spends 2 months a year in North Carolina."),
            tasks=[("Confirm Part A / Part B status and effective dates", True, -8), ("Collect drug list, pharmacy and doctors", True, -6),
                   ("Compare plans for the client's ZIP", False, 2), ("Meeting: review options, read TPMO disclaimer", False, 3),
                   ("Submit application", False, 10), ("Confirm enrollment and ID card", False, 40)],
            activities=[dict(kind="call", date=day(-10), direction="outbound", duration_min="18", recorded="yes", disclaimer_read="yes",
                             summary="First call. Applied for Part A and B through Social Security online last week.",
                             outcome="Booked an in-person meeting at the office", next_steps="Run MA and Medigap quotes before the meeting")],
        ),
        dict(
            client=dict(name="Walter Briggs", kind="prospect", dob=dob_age(66, 3, 9), phone="(555) 318-2290",
                        email="wbriggs@example.com", zip="30062", county="Cobb", part_a_date=dob_age(1, 4, 1),
                        preferred_contact="Email"),
            intake=dict(kind="beneficiary", days=-3, answers=dict(
                medicare_status="Part A only", current_coverage="Employer or union coverage", current_carrier="Aetna",
                employer_coverage_end=day(40), reason="Retiring or losing employer coverage",
                reason_detail="Retiring next month. I only took Part A at 65 because I was on my company plan. I want to avoid a Part B penalty.",
                prescriptions="Insulin glargine 20 units at night\nMetformin 1000 mg twice a day", conditions="Diabetes",
                urgency="high", import_source="Imported from email/text",
                contact_basis="The person contacted us - you may respond to their request. Get permission before marketing other products.")),
            case=dict(kind="new_to_medicare", status="contacted", priority="urgent", election_period="SEP - loss of employer coverage",
                      description="Needs Part B through the special enrollment period: employer must complete CMS-L564. Diabetic - look at C-SNPs too."),
            tasks=[("Send CMS-40B and CMS-L564 with instructions", True, -1), ("Get employer to sign CMS-L564", False, 5),
                   ("Get Scope of Appointment signed (48 h before a personal meeting)", False, 6), ("Collect drug list, pharmacy and doctors", False, 6),
                   ("Compare plans incl. C-SNPs", False, 12), ("Submit application", False, 20)],
            activities=[dict(kind="email", date=day(-2), summary="Replied with Part B SEP steps and the two forms.",
                             next_steps="Call Friday to check the employer has signed the L564")],
        ),
        # ---------------- Plan change ----------------
        dict(
            client=dict(name="Henry Castillo", kind="client", dob=dob_age(71, 6, 2), phone="(555) 301-8826", zip="33710",
                        county="Pinellas", mbi="2RM7-JK4-PT58", part_a_date=dob_age(6, 6, 1), part_b_date=dob_age(6, 6, 1),
                        preferred_contact="Phone", ptc_date=day(-30)),
            intake=None,
            case=dict(kind="plan_change", status="submitted", priority="high", election_period="MA-OEP",
                      appointment_at=at(-5, 14), appointment_type="phone", soa_signed_at=at(-9, 11), soa_products=SOA_MAPD,
                      soa_method="Phone (recorded)", effective_date=first_of_next_month(),
                      description="Current plan dropped his cardiologist. Moving to a PPO that keeps Dr. Ramos in network.",
                      goals="Keep my doctors"),
            tasks=[("Confirm election period (AEP / MA-OEP / SEP) and document the reason", True, -9), ("Update drug list and doctors", True, -7),
                   ("Compare current plan with alternatives", True, -6), ("Submit change", True, -5), ("Confirm new plan and ID card", False, 14)],
            activities=[dict(kind="call", date=day(-9), direction="inbound", duration_min="12", recorded="yes", disclaimer_read="yes",
                             summary="Client called: cardiologist leaving his HMO network. Recorded verbal SOA.", outcome="Phone appointment booked"),
                        dict(kind="call", date=day(-5), direction="outbound", duration_min="41", recorded="yes", disclaimer_read="yes",
                             summary="Reviewed 3 plans; chose the PPO that keeps Dr. Ramos and his Eliquis on tier 3.", outcome="Application submitted")],
            rec=dict(days=-5, needs="Keep Dr. Ramos (cardiology) in network.\nEliquis 5 mg twice daily, atorvastatin 40 mg.\nPharmacy: Walgreens on 4th St. Budget: $0 premium if possible.",
                     current_review="Humana Gold Plus (HMO): Dr. Ramos leaves the network on the 1st. Eliquis on tier 3.",
                     plans=[dict(carrier="Humana", plan="Gold Plus (HMO)", type="MAPD", premium="0", drug_cost="1140", moop="4900", doctors="Not in network", stars="4"),
                            dict(carrier="Aetna", plan="Medicare Value Plan (PPO)", type="MAPD", premium="0", drug_cost="1020", moop="5900", doctors="All in network", stars="4"),
                            dict(carrier="UnitedHealthcare", plan="AARP Medicare Advantage Choice (PPO)", type="MAPD", premium="18", drug_cost="960", moop="5400", doctors="All in network", stars="4.5")],
                     recommended="1", reason="Keeps Dr. Ramos in network at $0 premium. UHC is about $60 a year cheaper on drugs, but its $216 yearly premium makes the total higher. Eliquis stays on tier 3 at the same pharmacy.",
                     decision="recommended", decision_notes="Client agreed on the recorded call."),
            policies=[dict(carrier="Humana", plan_name="Gold Plus (HMO)", plan_type="MAPD", plan_id="H1036-201", effective_date=dob_age(2, 1, 1),
                           end_date="", status="active", premium="$0", comm=[("renewal", 0, 306, 306, "paid", -300, "Humana stmt Jan")]),
                      dict(carrier="Aetna", plan_name="Medicare Value Plan (PPO)", plan_type="MAPD", plan_id="H5521-118",
                           effective_date=first_of_next_month(), status="pending", confirmation="AET-77310492", premium="$0", case=True,
                           comm=[("initial", 1 if TODAY.month == 12 else 0, 611, 0, "expected", None, "")])],
        ),
        dict(
            client=dict(name="Ruth Abernathy", kind="client", dob=dob_age(76, 9, 23), phone="(555) 744-0193", zip="33707",
                        part_b_date=dob_age(11, 10, 1), ptc_date=day(-60)),
            intake=None,
            case=dict(kind="plan_change", status="lost", election_period="", completed_at=day(-37), lost_reason="Kept current plan - premium increase was smaller than expected after the review",
                      description="Premium letter worried her. Compared 4 plans; staying put saves more overall."),
            tasks=[("Confirm election period (AEP / MA-OEP / SEP) and document the reason", True, -40), ("Compare current plan with alternatives", True, -38)],
            activities=[dict(kind="meeting", date=day(-38), duration_min="35", recorded="yes", disclaimer_read="yes",
                             summary="Office meeting. Total yearly cost lower on current plan.", outcome="No change")],
            policies=[dict(carrier="Wellcare", plan_name="Value Script", plan_type="PDP", plan_id="S4802-087", effective_date=dob_age(3, 1, 1),
                           status="active", premium="$14.20", comm=[("renewal", 0, 50, 50, "paid", -280, "Wellcare stmt Feb")])],
        ),
        # ---------------- Annual review ----------------
        dict(
            client=dict(name="Evelyn Park", kind="prospect", dob=dob_age(82, 2, 11), phone="(555) 760-3381", zip="33702",
                        medicaid="Full Medicaid", language="Korean", part_b_date=dob_age(17, 2, 1),
                        authorized_rep="Grace Park (daughter, power of attorney), (555) 760-9120"),
            intake=dict(kind="referral", days=-1, name="Angela Brooks", email="abrooks@example.com", answers=dict(
                referrer_org="Maple Grove Care Center", referrer_relationship="Doctor's office or clinic",
                beneficiary_name="Evelyn Park", beneficiary_phone="(555) 760-3381", referral_reason="Annual plan review",
                referral_detail="Long-term resident with full Medicaid and Medicare, Original Medicare plus a drug plan. Daughter is POA and asked for a call.",
                beneficiary_aware="Yes, they asked us to call", medicaid="Full Medicaid",
                conditions="Chronic heart failure, Dementia, Lives in a nursing home or assisted living",
                authorized_rep="Grace Park (daughter, power of attorney), (555) 760-9120", language="Korean")),
            case=dict(kind="annual_review", status="new", priority="normal",
                      description="Referral from the care center social worker. Check I-SNP and D-SNP options; speak with the POA. Korean interpreter."),
            tasks=[("Call Grace Park (POA) and get a copy of the POA", False, 2), ("Review the Annual Notice of Change with the client", False, 7),
                   ("Re-run plan comparison", False, 9), ("Document decision (keep or change)", False, 14)],
            activities=[],
            policies=[dict(carrier="Wellcare", plan_name="Classic", plan_type="PDP", plan_id="S4802-102", effective_date=dob_age(1, 1, 1),
                           status="active", premium="$0 (Extra Help)")],
        ),
        dict(
            client=dict(name="Samuel Ortiz", kind="client", dob=dob_age(69, 11, 30), phone="(555) 412-9087", email="sam.ortiz@example.com",
                        zip="34698", part_b_date=dob_age(4, 12, 1), ptc_date=day(-70), mbi="5KT2-WE8-HN31"),
            intake=None,
            case=dict(kind="annual_review", status="enrolled", election_period="AEP", effective_date=jan1(), completed_at=day(-45),
                      outcome="Moved to UHC AARP Choice Plus (PPO) for Jan 1. Breo is tier 2 ($0 vs $35). Annual review next fall.",
                      description="AEP review: his plan added a $35 copay for his inhaler. Switched to a plan with Breo on tier 2."),
            tasks=[("Review the Annual Notice of Change with the client", True, -55), ("Update drug list and doctors", True, -55),
                   ("Re-run plan comparison", True, -54), ("Document decision (keep or change)", True, -50)],
            activities=[dict(kind="meeting", date=day(-54), duration_min="50", recorded="yes", disclaimer_read="yes",
                             summary="AEP review meeting with Samuel and his wife.", outcome="Switch to UHC Choice Plus"),
                        dict(kind="enrollment", date=day(-50), summary="Application submitted: UnitedHealthcare AARP Choice Plus (MAPD)",
                             outcome="Approved, effective Jan 1")],
            policies=[dict(carrier="UnitedHealthcare", plan_name="AARP Medicare Advantage Choice Plus (PPO)", plan_type="MAPD",
                           plan_id="H1045-062", effective_date=jan1(), status="active", case=True, confirmation="UHC-55120788", premium="$0",
                           comm=[("renewal", 1 if TODAY.month >= 10 else 0, 306, 0, "expected", None, "")])],
            rec=dict(days=-54, needs="Breo Ellipta inhaler, lisinopril, metformin.\nWants to keep Dr. Patel (PCP). Travels to see family in Georgia.",
                     current_review="Current plan moves Breo to tier 3 next year: $35 a month instead of $0.",
                     plans=[dict(carrier="Humana", plan="Choice (PPO)", type="MAPD", premium="0", drug_cost="520", moop="6700", doctors="All in network", stars="3.5"),
                            dict(carrier="UnitedHealthcare", plan="AARP Medicare Advantage Choice Plus (PPO)", type="MAPD", premium="0", drug_cost="96", moop="5900", doctors="All in network", stars="4.5")],
                     recommended="1", reason="Breo on tier 2 saves about $420 a year, Dr. Patel is in network, and the PPO covers his visits to Georgia.",
                     decision="recommended", decision_notes="Wife present for the meeting."),
        ),
        # ---------------- Medicare Supplement ----------------
        dict(
            client=dict(name="Patricia Nolan", kind="client", dob=dob_turning_65_in(-2), phone="(555) 680-2214",
                        email="pnolan@example.com", zip="33706", part_a_date=first_of_next_month(-2), part_b_date=first_of_next_month(-2),
                        ptc_date=day(-75), mbi="3QA9-UV2-MR46"),
            intake=None,
            case=dict(kind="medigap", status="enrolled", election_period="Medigap open enrollment", effective_date=first_of_next_month(-1), completed_at=day(-30),
                      outcome="Plan G (Mutual of Omaha) and Cigna Extra Rx, both active. 60-day check-in booked.",
                      soa_signed_at=at(-60, 9), soa_products=SOA_GAP, soa_method="Paper", appointment_at=at(-56, 13), appointment_type="in_person",
                      description="Travels a lot, wants any-doctor freedom. Plan G in her open enrollment (no health questions) plus a PDP."),
            tasks=[("Check Medigap open enrollment or guaranteed-issue rights", True, -58), ("Quote plans (e.g. G, N, High-deductible G)", True, -57),
                   ("Pair with a Part D plan if needed", True, -57), ("Submit application", True, -56), ("Confirm policy and effective date", True, -30)],
            activities=[dict(kind="meeting", date=day(-56), duration_min="45", recorded="yes", disclaimer_read="yes",
                             summary="Compared Plan G and Plan N; chose G.", outcome="Applications submitted for Plan G and a PDP")],
            policies=[dict(carrier="Mutual of Omaha", plan_name="Medicare Supplement Plan G", plan_type="Medigap", effective_date=first_of_next_month(-1),
                           status="active", confirmation="MOO-2281934", premium="$148.60", case=True,
                           comm=[("initial", 0, 356.64, 356.64, "paid", -12, "MOO stmt")]),
                      dict(carrier="Cigna", plan_name="Extra Rx", plan_type="PDP", plan_id="S5617-210", effective_date=first_of_next_month(-1),
                           status="active", premium="$9.80", case=True, comm=[("initial", 0, 100, 60, "partial", -10, "Cigna stmt")])],
            rec=dict(days=-56, needs="Travels 3 months a year; wants any doctor that takes Medicare, no networks.\nFew prescriptions: levothyroxine.",
                     current_review="New to Medicare; employer plan ended. In her Medigap open enrollment, no health questions.",
                     plans=[dict(carrier="Mutual of Omaha", plan="Medigap Plan G", type="Medigap", premium="148.60", drug_cost="0", moop="", doctors="Any Medicare doctor", stars=""),
                            dict(carrier="Mutual of Omaha", plan="Medigap Plan N", type="Medigap", premium="112.40", drug_cost="0", moop="", doctors="Any Medicare doctor", stars=""),
                            dict(carrier="Humana", plan="Choice (PPO)", type="MAPD", premium="0", drug_cost="60", moop="6700", doctors="Some in network", stars="3.5")],
                     recommended="0", reason="Travel and any-doctor freedom matter most. Plan G has the most predictable costs; Plan N saves $434 a year but has copays and excess charges. Paired with Cigna Extra Rx for levothyroxine.",
                     decision="recommended"),
        ),
        dict(
            client=dict(name="Martin Kessler", kind="client", dob=dob_age(73, 5, 17), phone="(555) 905-3377", email="m.kessler@example.com",
                        zip="33701", part_b_date=dob_age(8, 6, 1), ptc_date=day(-20)),
            intake=dict(kind="beneficiary", days=-20, answers=dict(
                medicare_status="Part A and Part B", current_coverage="Medicare Supplement (Medigap), Part D drug plan",
                current_carrier="Anthem", current_plan="Medicare Supplement Plan F", move_date=day(-35),
                reason="Moved or moving", reason_detail="Moved here from Ohio last month. Is my Plan F still good, and do I need a new drug plan?",
                prescriptions="Tamsulosin 0.4 mg daily\nOmeprazole 20 mg daily", permission_to_contact="yes")),
            case=dict(kind="medigap", status="appointment", appointment_at=at(1, 15), appointment_type="video",
                      soa_hours_before=30, soa_products=SOA_GAP, soa_method="Email / text link", election_period="SEP - moved",
                      description="Medigap Plan F moves with him (rates may change by state). Part D plan must change - new region. SOA came in late: note the exception or reschedule."),
            tasks=[("Check Medigap open enrollment or guaranteed-issue rights", True, -15), ("Compare Part D plans in the new region", False, 1),
                   ("Submit application", False, 5)],
            activities=[dict(kind="call", date=day(-15), direction="outbound", duration_min="9", recorded="no", disclaimer_read="yes",
                             summary="Returned his call; explained Plan F is portable.", next_steps="Video meeting for the drug plan")],
            policies=[dict(carrier="Anthem", plan_name="Medicare Supplement Plan F", plan_type="Medigap", effective_date=dob_age(8, 6, 1),
                           status="active", premium="$212.00", comm=[("renewal", 0, 254.40, 180, "partial", -40, "Anthem stmt")])],
        ),
        # ---------------- Part D ----------------
        dict(
            client=dict(name="Annie Liu", kind="client", dob=dob_age(68, 8, 4), phone="(555) 233-5821", zip="33713",
                        medicaid="Extra Help (LIS)", language="Mandarin", part_b_date=dob_age(3, 8, 1), ptc_date=day(-8)),
            intake=None,
            case=dict(kind="part_d", status="submitted", election_period="SEP - Medicaid / Extra Help",
                      appointment_at=at(-2, 11), appointment_type="phone", soa_signed_at=at(-6, 16), soa_products=SOA_PDP,
                      soa_method="Phone (recorded)", effective_date=first_of_next_month(),
                      description="Just approved for Extra Help. Moving to a benchmark PDP so the premium is $0."),
            tasks=[("Collect drug list and pharmacy", True, -5), ("Compare Part D plans", True, -3), ("Submit enrollment", True, -2), ("Confirm plan", False, 20)],
            activities=[dict(kind="call", date=day(-2), direction="outbound", duration_min="27", recorded="yes", disclaimer_read="yes",
                             summary="Enrollment call with a Mandarin interpreter.", outcome="Enrolled in benchmark PDP")],
            policies=[dict(carrier="Wellcare", plan_name="Value Script", plan_type="PDP", plan_id="S4802-087", effective_date=first_of_next_month(),
                           status="pending", confirmation="WC-9003127", premium="$0 (Extra Help)", case=True,
                           comm=[("initial", 1 if TODAY.month == 12 else 0, 100, 0, "expected", None, "")])],
            rec=dict(days=-2, needs="Atorvastatin, amlodipine, metformin. Pharmacy: CVS on 22nd Ave. Mandarin interpreter.",
                     current_review="Current PDP premium is $38/mo, above the Extra Help benchmark.",
                     plans=[dict(carrier="Wellcare", plan="Value Script", type="PDP", premium="0", drug_cost="54", moop="", doctors="", stars="3.5"),
                            dict(carrier="Humana", plan="Basic Rx", type="PDP", premium="0", drug_cost="66", moop="", doctors="", stars="3.5")],
                     recommended="0", reason="$0 premium with Extra Help, lowest yearly drug cost, and CVS is a preferred pharmacy.", decision="recommended"),
        ),
        dict(
            client=dict(name="Joseph Wright", kind="prospect", dob=dob_age(70, 12, 3), phone="(555) 377-1406", zip="33709",
                        part_b_date=dob_age(5, 12, 1), ptc_date=day(-1)),
            intake=None,
            case=dict(kind="part_d", status="appointment", appointment_at=at(1, 10), appointment_type="phone",
                      description="Original Medicare only, never had a drug plan - check for a late enrollment penalty and creditable coverage history."),
            tasks=[("Collect drug list and pharmacy", False, 0), ("Get Scope of Appointment signed", False, 0), ("Compare Part D plans", False, 1)],
            activities=[dict(kind="call", date=day(-1), direction="inbound", duration_min="6", recorded="yes", disclaimer_read="no",
                             summary="Asked about drug coverage after a pharmacy bill.", outcome="Phone appointment booked")],
        ),
        # ---------------- Service requests ----------------
        dict(
            client=dict(name="Carol Whitfield", kind="client", dob=dob_age(66, 8, 9), phone="(555) 222-1010", zip="33701",
                        part_b_date=dob_age(1, 8, 1), ptc_date=day(-200)),
            intake=dict(kind="service", days=-2, answers=dict(
                current_carrier="Devoted Health", current_plan="Core (HMO)", request_type="ID card",
                request_detail="I never got my new member card and my pharmacy is asking for it.", urgency="high", preferred_contact="Text")),
            case=dict(kind="service", status="contacted", priority="high",
                      description="Carrier re-issuing the card; temporary ID PDF sent by text."),
            tasks=[("Review the request", True, -2), ("Contact the carrier / Medicare if needed", True, -1), ("Update the client", False, 0),
                   ("Close out and note the outcome", False, 3)],
            activities=[dict(kind="call", date=day(-1), direction="outbound", duration_min="14", summary="Called Devoted member services; card mailed today.",
                             outcome="Reference DH-55419", next_steps="Text the client the temporary ID")],
            policies=[dict(carrier="Devoted Health", plan_name="Core (HMO)", plan_type="MAPD", plan_id="H1290-003", effective_date=dob_age(0, 1, 1) if TODAY.month > 1 else day(-10),
                           status="active", premium="$0")],
        ),
        dict(
            client=dict(name="Bernard Hayes", kind="client", dob=dob_age(78, 4, 14), phone="(555) 849-6620", zip="33714",
                        part_b_date=dob_age(13, 4, 1), authorized_rep="Lena Hayes (wife)", ptc_date=day(-400)),
            intake=None,
            case=dict(kind="service", status="new", priority="urgent",
                      description="Prior authorization denied for knee MRI. Help the client and his doctor's office file an appeal (reconsideration) with the plan."),
            tasks=[("Review the request", False, 0), ("Get the denial letter and doctor's notes", False, 1), ("Contact the carrier / Medicare if needed", False, 2),
                   ("Close out and note the outcome", False, 14)],
            activities=[],
            policies=[dict(carrier="Humana", plan_name="Choice (PPO)", plan_type="MAPD", plan_id="H5216-061", effective_date=dob_age(3, 1, 1),
                           status="active", premium="$29", comm=[("renewal", 0, 306, 306, "paid", -290, "Humana stmt Feb")])],
        ),
        dict(
            client=dict(name="Lorraine Dubois", kind="client", dob=dob_age(72, 10, 6), phone="(555) 468-2093", zip="33705",
                        part_b_date=dob_age(7, 10, 1), ptc_date=day(-150), mbi="6HD3-RT8-YK52"),
            intake=None,
            case=dict(kind="service", status="closed", priority="normal", completed_at=day(-40),
                      description="Her new HMO didn't include the dialysis center she uses. Help her return to her previous plan.",
                      outcome="Back on Humana Choice (PPO) with a special enrollment period (plan network error). Dialysis center confirmed in network."),
            tasks=[("Review the request", True, -48), ("Contact the carrier / Medicare if needed", True, -46), ("Update the client", True, -42),
                   ("Close out and note the outcome", True, -40)],
            activities=[dict(kind="call", date=day(-46), direction="outbound", duration_min="32", recorded="yes", disclaimer_read="yes",
                             summary="Called 1-800-MEDICARE with the client: SEP granted for the network error.", outcome="Re-enrolled in Humana Choice (PPO)")],
            policies=[dict(carrier="Devoted Health", plan_name="Core (HMO)", plan_type="MAPD", plan_id="H1290-003", effective_date=day(-100),
                           end_date=day(-45), status="terminated", premium="$0", comm=[("initial", 0, 611, 611, "paid", -70, "Devoted stmt")]),
                      dict(carrier="Humana", plan_name="Choice (PPO)", plan_type="MAPD", plan_id="H5216-061", effective_date=day(-44),
                           status="active", premium="$29")],
        ),
    ]


# Intakes left in the inbox (not yet turned into cases)
INBOX = [
    dict(kind="beneficiary", days=0, name="Dolores Vega", phone="(555) 610-7742", answers=dict(
        dob=dob_turning_65_in(5), zip="33711", medicare_status="Not yet enrolled", current_coverage="Marketplace (ACA) plan",
        reason="Turning 65 / new to Medicare", reason_detail="My Marketplace plan ends when I get Medicare. What do I do first?",
        interested_in="Not sure - explain my options", preferred_contact="Phone", permission_to_contact="yes")),
    dict(kind="referral", days=-1, name="Kevin Shah", email="kshah@example.com", answers=dict(
        referrer_org="Shah Financial Planning", referrer_relationship="Financial advisor", beneficiary_name="Thomas Greer",
        beneficiary_phone="(555) 330-1188", dob=dob_turning_65_in(3), referral_reason="Retiring or losing employer coverage",
        referral_detail="Client retiring in June with retiree coverage from his union. Needs Medicare guidance.",
        beneficiary_aware="No / not sure")),
    dict(kind="service", days=0, name="Henry Castillo", phone="(555) 301-8826", answers=dict(
        current_carrier="Aetna", current_plan="Medicare Value Plan (PPO)", request_type="Pharmacy or drug coverage problem",
        request_detail="Pharmacy says my Eliquis needs prior approval on the new plan.", urgency="urgent", preferred_contact="Phone")),
]

# Extra calendar entries per example client: (days from today, hour, minute, kind, status, minutes, where, notes).
# days=None puts the appointment on the "To schedule" list. The case's own appointment is added automatically.
APPTS = {
    "Gloria Mendes": [(-10, 11, 0, "follow_up", "completed", 15, "Phone", "First call")],
    "Walter Briggs": [(None, 0, 0, "consultation", "waiting", 60, "Office", "Book once the employer has signed the CMS-L564")],
    "Henry Castillo": [(6, 11, 30, "follow_up", "scheduled", 15, "Phone", "Check the new ID card arrived")],
    "Ruth Abernathy": [(-38, 10, 0, "plan_review", "completed", 45, "Office", "")],
    "Evelyn Park": [(None, 0, 0, "annual_review", "waiting", 45, "Client's home", "At Maple Grove with Grace (POA) and a Korean interpreter")],
    "Samuel Ortiz": [(-54, 14, 0, "annual_review", "completed", 50, "Office", "With his wife")],
    "Patricia Nolan": [(20, 10, 0, "follow_up", "scheduled", 15, "Phone", "60-day check-in")],
    "Annie Liu": [(-6, 16, 0, "follow_up", "completed", 15, "Phone", "Extra Help approval letter received")],
    "Joseph Wright": [(-6, 14, 0, "plan_review", "no_show", 45, "Phone", "No answer, voicemail left")],
    "Carol Whitfield": [(0, 15, 30, "service", "scheduled", 15, "Phone", "Text the temporary ID card, confirm the pharmacy has it")],
    "Bernard Hayes": [(2, 10, 30, "service", "confirmed", 30, "Phone", "Call with his doctor's office about the appeal")],
}
CASE_APPT = {"new_to_medicare": "consultation", "plan_change": "plan_review", "annual_review": "annual_review", "medigap": "consultation", "part_d": "plan_review"}
WHERE = {"phone": "Phone", "video": "Video", "in_person": "Office"}


def add_appt(con, start, kind, status, minutes, where, notes, client_id=None, case_id=None, title=None):
    end = ""
    if start:
        end = (dt.datetime.strptime(start, "%Y-%m-%dT%H:%M") + dt.timedelta(minutes=minutes)).strftime("%Y-%m-%dT%H:%M")
    con.execute('INSERT INTO appointments(client_id,case_id,title,kind,status,start,"end",duration,room,notes) VALUES (?,?,?,?,?,?,?,?,?,?)',
                (client_id, case_id, title, kind, status, start or "", end, minutes, where, notes))


def add(con):
    exists = con.execute("SELECT COUNT(*) FROM clients WHERE notes LIKE ?", (f"%{TAG}%",)).fetchone()[0]
    if exists:
        print("The example cases are already loaded. Run with --remove first to reload them.")
        return
    labels = server.Handler.CASE_LABEL
    n_cases = 0
    for ex in examples():
        c = ex["client"]
        c["notes"] = f"{TAG} Fictional example client."
        cols = list(c)
        cid = con.execute(f"INSERT INTO clients({','.join(cols)}, created_at) VALUES ({','.join('?' * len(cols))}, ?)",
                          [c[k] for k in cols] + [stamp(-90 + n_cases * 5)]).lastrowid
        k = ex["case"]
        k.update(title=f"{c['name']} - {labels[k['kind']]}", client_id=cid, agent=k.get("agent", "Jordan Lee"))
        k.setdefault("priority", "normal")
        before = k.pop("soa_hours_before", None)
        if before:
            k["soa_signed_at"] = (dt.datetime.strptime(k["appointment_at"], "%Y-%m-%dT%H:%M") - dt.timedelta(hours=before)).strftime("%Y-%m-%dT%H:%M")
        cols = list(k)
        # opened before its first task was due (closed cases started weeks ago)
        created = stamp(min(-1, (ex["intake"] or {}).get("days", -20), *[due - 2 for _, _, due in ex["tasks"]]))
        case_id = con.execute(f"INSERT INTO cases({','.join(cols)}, created_at, updated_at) VALUES ({','.join('?' * len(cols))}, ?, ?)",
                              [k[x] for x in cols] + [created, stamp(-1)]).lastrowid
        n_cases += 1
        # calendar: the case's own appointment, plus the extra entries above
        if k.get("appointment_at"):
            past = k["appointment_at"] < NOW.strftime("%Y-%m-%dT%H:%M")
            add_appt(con, k["appointment_at"], CASE_APPT.get(k["kind"], "consultation"),
                     "completed" if past else ("confirmed" if k.get("soa_signed_at") else "scheduled"),
                     {"consultation": 60, "plan_review": 45, "annual_review": 30}[CASE_APPT.get(k["kind"], "consultation")],
                     WHERE.get(k.get("appointment_type"), "Office"), "", cid, case_id)
        for days_, hh, mm, kind, st, mins, where, note in APPTS.get(c["name"], []):
            add_appt(con, None if days_ is None else at(days_, hh, mm), kind, st, mins, where, note, cid, case_id)
        for i, (title, done, due) in enumerate(ex["tasks"]):
            con.execute("INSERT INTO tasks(case_id,title,status,due_date,sort,assignee) VALUES (?,?,?,?,?,?)",
                        (case_id, title, "done" if done else "todo", day(due), i, "Jordan Lee"))
        for a in ex.get("activities", []):
            a = dict(a, case_id=case_id)
            cols = list(a)
            con.execute(f"INSERT INTO activities({','.join(cols)}) VALUES ({','.join('?' * len(cols))})", [a[x] for x in cols])
        for p in ex.get("policies", []):
            from_case = p.pop("case", False)          # the plan this case applied for (vs. one they already had)
            comm = p.pop("comm", [])
            p = dict(p, client_id=cid, case_id=case_id if from_case else None, notes=TAG)
            cols = list(p)
            pid = con.execute(f"INSERT INTO policies({','.join(cols)}) VALUES ({','.join('?' * len(cols))})", [p[x] for x in cols]).lastrowid
            # (kind, plan year offset, expected $, received $, status, received days ago, statement) - illustrative amounts only
            for kind, yoff, exp, rec_, st, rdays, stmt in comm:
                con.execute("INSERT INTO commissions(policy_id,client_id,carrier,plan_type,kind,year,expected_cents,received_cents,received_date,status,statement,agent,notes) "
                            "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                            (pid, cid, p["carrier"], p["plan_type"], kind, TODAY.year + yoff, round(exp * 100), round(rec_ * 100),
                             day(rdays) if rdays is not None else "", st, stmt, "Jordan Lee", TAG))
        rec = ex.get("rec")
        if rec:
            con.execute("INSERT INTO recommendations(case_id,date,agent,needs,current_review,plans,recommended,reason,decision,decision_notes) VALUES (?,?,?,?,?,?,?,?,?,?)",
                        (case_id, day(rec["days"]), "Jordan Lee", rec["needs"], rec.get("current_review", ""), json.dumps(rec["plans"]),
                         rec["recommended"], rec["reason"], rec.get("decision", ""), rec.get("decision_notes", "")))
        it = ex.get("intake")
        if it:
            ans = dict(name=it.get("name", c["name"]), phone=c.get("phone", ""), email=c.get("email", ""), dob=c.get("dob", ""),
                       zip=c.get("zip", ""), **it["answers"], sample="yes")
            con.execute("INSERT INTO intakes(kind,status,name,email,phone,summary,data,client_id,case_id,submitted_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                        (it["kind"], "accepted", ans["name"], ans.get("email", ""), ans.get("phone", ""),
                         (ans.get("reason_detail") or ans.get("referral_detail") or ans.get("request_detail") or "")[:300],
                         json.dumps(ans), cid, case_id, stamp(it["days"], 9)))
    # Agency events without a client (tagged so --remove finds them)
    for w in range(-4, 4):
        d = monday(w)
        start = f"{d.isoformat()}T09:00"
        add_appt(con, start, "meeting", "completed" if d < TODAY else "scheduled", 30, "Office", TAG, title="Team huddle")
    add_appt(con, at(-14, 14, 0), "seminar", "completed", 90, "Bayview Library", f"{TAG} 14 attendees, 5 asked for a call", title="Medicare 101 seminar")
    add_appt(con, at(7, 14, 0), "seminar", "scheduled", 90, "Bayview Library", f"{TAG} Bring sign-in sheets and the TPMO disclaimer slide", title="Medicare 101 seminar")
    add_appt(con, at(3, 12, 0), "blocked", "scheduled", 60, "", TAG, title="Carrier certification webinar")
    for it in INBOX:
        ans = dict(name=it["name"], phone=it.get("phone", ""), email=it.get("email", ""), **it["answers"], sample="yes")
        con.execute("INSERT INTO intakes(kind,status,name,email,phone,summary,data,submitted_at) VALUES (?,?,?,?,?,?,?,?)",
                    (it["kind"], "new", it["name"], ans["email"], ans["phone"],
                     (ans.get("reason_detail") or ans.get("referral_detail") or ans.get("request_detail") or "")[:300],
                     json.dumps(ans), stamp(it["days"], 11)))
    n_appts = con.execute("SELECT COUNT(*) FROM appointments").fetchone()[0]
    print(f"Added {n_cases} example cases (all 6 case types, open and closed), {len(INBOX)} new intakes in the inbox and the appointments that go with them ({n_appts} on the calendar).")


def remove(con):
    ids = [r[0] for r in con.execute("SELECT id FROM clients WHERE notes LIKE ?", (f"%{TAG}%",))]
    q = ",".join("?" * len(ids))
    cases = 0
    if ids:
        cases = con.execute(f"DELETE FROM cases WHERE client_id IN ({q})", ids).rowcount
        con.execute(f"DELETE FROM intakes WHERE client_id IN ({q})", ids)
        con.execute(f"DELETE FROM clients WHERE id IN ({q})", ids)   # plans and appointments are removed with the client
    con.execute("DELETE FROM appointments WHERE client_id IS NULL AND notes LIKE ?", (f"%{TAG}%",))
    con.execute("DELETE FROM commissions WHERE notes LIKE ?", (f"%{TAG}%",))
    names = [i["name"] for i in INBOX]
    inbox = con.execute(f"DELETE FROM intakes WHERE status='new' AND data LIKE ? AND name IN ({','.join('?' * len(names))})",
                        ['%"sample": "yes"%'] + names).rowcount
    print(f"Removed {len(ids)} example clients, {cases} cases and {inbox} inbox intakes.")


def main():
    server.init_db()
    con = server.connect()
    try:
        remove(con) if "--remove" in sys.argv else add(con)
        con.commit()
    finally:
        con.close()
    print("Refresh Argent Intake in your browser to see the changes.")


if __name__ == "__main__":
    main()
