"""Make a realistic test file: a 2-page paper Medicare intake form, filled in,
printed, signed and run through an office scanner. The PDF holds only page IMAGES
(no text layer), like a real scan, so the importer has to read it with OCR.
Everything on the form is fictional (the Medicare number is CMS's published example).

    python tools/make_scan_sample.py   ->  samples/6 - Scanned paper form - turning 65.pdf
                                           (and a copy in static/samples for the import screen)
Needs Pillow.
"""
import os
import random
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "samples", "6 - Scanned paper form - turning 65.pdf")
OUT2 = os.path.join(ROOT, "static", "samples", "scanned-intake-form.pdf")
DPI, W, H = 200, 1700, 2200
FONTS = "/usr/share/fonts/truetype/liberation/"


def font(name, size):
    for path in (FONTS + name, "C:/Windows/Fonts/arial.ttf"):
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            pass
    return ImageFont.load_default()


SANS, BOLD, MONO = (font("LiberationSans-Regular.ttf", 27), font("LiberationSans-Bold.ttf", 28),
                    font("LiberationMono-Regular.ttf", 28))
TITLE, SMALL = font("LiberationSans-Bold.ttf", 44), font("LiberationSans-Regular.ttf", 22)
SERIF = font("LiberationSerif-Bold.ttf", 34)


class Page:
    def __init__(self, n):
        self.im = Image.new("L", (W, H), 255)
        self.d = ImageDraw.Draw(self.im)
        self.y = 150
        self.n = n
        self.d.text((140, 90), "HARBOR POINT MEDICARE ADVISORS", font=SERIF, fill=20)
        self.d.text((140, 132), "88 Lighthouse Road, Suite 2, Bayview  ·  (555) 610-4400", font=SMALL, fill=60)
        self.d.text((W - 360, 100), f"Page {n} of 2", font=SMALL, fill=60)
        self.d.line((140, 172, W - 140, 172), fill=40, width=3)
        self.y = 210

    def title(self, t):
        self.d.text((140, self.y), t, font=TITLE, fill=0)
        self.y += 80

    def section(self, t):
        self.y += 18
        self.d.rectangle((140, self.y, W - 140, self.y + 46), fill=225)
        self.d.text((156, self.y + 8), t.upper(), font=BOLD, fill=0)
        self.y += 72

    def field(self, label, value, x=140, width=None, newline=True):
        width = width or (W - 140 - x)
        self.d.text((x, self.y), label + ":", font=SANS, fill=0)
        lx = x + self.d.textlength(label + ":", font=SANS) + 14
        self.d.line((lx, self.y + 34, x + width, self.y + 34), fill=90, width=2)
        self.d.text((lx + 6, self.y - 2), value, font=MONO, fill=15)
        if newline:
            self.y += 58

    def pair(self, l1, v1, l2, v2):
        self.field(l1, v1, 140, 690, newline=False)
        self.field(l2, v2, 870)

    def para(self, label, lines):
        self.d.text((140, self.y), label + ":", font=SANS, fill=0)
        self.y += 44
        for ln in lines:
            self.d.line((160, self.y + 34, W - 140, self.y + 34), fill=150, width=1)
            self.d.text((166, self.y - 2), ln, font=MONO, fill=15)
            self.y += 48
        self.y += 10

    def boxes(self, label, items):
        """items: [(text, checked)] laid out in rows of three."""
        if label:
            self.d.text((140, self.y), label, font=SANS, fill=0)
            self.y += 48
        for i in range(0, len(items), 3):
            x = 160
            for text, on in items[i:i + 3]:
                self.d.text((x, self.y), "[X]" if on else "[ ]", font=MONO, fill=10)
                self.d.text((x + 64, self.y), text, font=SANS, fill=0)
                x += 470
            self.y += 50
        self.y += 6

    def yesno(self, q, yes):
        self.d.text((140, self.y), q, font=SANS, fill=0)
        x = W - 420
        self.d.text((x, self.y), "[X] Yes" if yes else "[ ] Yes", font=MONO, fill=10)
        self.d.text((x + 150, self.y), "[ ] No" if yes else "[X] No", font=MONO, fill=10)
        self.y += 54


def signature(d, x, y):
    """A pen signature: a few wobbly strokes (not text, so OCR ignores it)."""
    rnd = random.Random(7)
    pts = []
    for i in range(70):
        t = i / 69
        pts.append((x + t * 330 + rnd.uniform(-3, 3), y + 30 * __import__("math").sin(t * 14) * (1 - t * 0.6) + rnd.uniform(-2, 2)))
    d.line(pts, fill=30, width=4, joint="curve")
    d.line([(x + 40, y + 42), (x + 300, y + 30)], fill=40, width=3)


def scan(im, angle, seed):
    """Make a clean page look scanned: tilt, soft focus, toner noise, dust, grey paper, JPEG."""
    rnd = random.Random(seed)
    im = im.rotate(angle, resample=Image.BICUBIC, expand=False, fillcolor=255)
    im = im.filter(ImageFilter.GaussianBlur(0.7))
    noise = Image.effect_noise((W, H), 18).point(lambda v: 255 - max(0, v - 128) // 3)
    im = Image.composite(im, Image.new("L", (W, H), 0), noise.point(lambda v: 255 if v > 200 else v))
    im = im.point(lambda v: int(30 + v * 0.86))          # grey paper, faded toner
    d = ImageDraw.Draw(im)
    for _ in range(140):                                  # dust specks
        x, y, r = rnd.randrange(W), rnd.randrange(H), rnd.choice([1, 1, 1, 2, 3])
        d.ellipse((x, y, x + r, y + r), fill=rnd.randrange(40, 140))
    for i in range(26):                                   # scanner-lid shadow on the left edge
        d.line((i, 0, i, H), fill=int(60 + i * 6))
    return im


def build():
    p1 = Page(1)
    p1.title("Medicare Client Intake Form")
    p1.d.text((140, p1.y - 24), "Please print clearly. Your information is kept confidential.", font=SMALL, fill=60)
    p1.y += 20
    p1.section("About you")
    p1.field("Full name", "Margaret Ellison")
    p1.pair("Date of birth", "05/22/1962", "ZIP code", "33704")
    p1.pair("Phone", "(555) 417-2286", "Email", "m.ellison62@example.com")
    p1.field("Address", "1407 Palm Shore Avenue, Bayview")
    p1.field("Preferred language", "English")
    p1.section("Your Medicare")
    p1.field("Medicare number", "1EG4-TE5-MK73")
    p1.pair("Part A effective date", "05/01/2027", "Part B effective date", "05/01/2027")
    p1.boxes("Current coverage  (mark all that apply)", [
        ("Employer coverage", True), ("Medicare Advantage", False), ("Medigap", False),
        ("Part D plan", False), ("Medicaid", False), ("No coverage", False)])
    p1.field("Insurance company", "Cigna (through my employer)")
    p1.field("Employer coverage ends", "04/30/2027")
    p1.para("Main reason", ["I turn 65 in May and retire at the end of April. I want to",
                            "keep my cardiologist and compare Advantage plans with a",
                            "Medicare Supplement."])

    p2 = Page(2)
    p2.section("Doctors and prescriptions")
    p2.para("Doctors", ["Dr. Alan Brooks (cardiology), Dr. Mei Tanaka (primary care)"])
    p2.para("Prescriptions", ["Eliquis 5 mg twice a day", "Metoprolol 25 mg once a day",
                              "Atorvastatin 40 mg at night"])
    p2.field("Pharmacy", "Walgreens on 4th Street")
    p2.boxes("Do you have any of these conditions?  (mark all that apply)", [
        ("Diabetes", False), ("Heart disease", True), ("COPD", False),
        ("Heart failure", False), ("Dialysis", False), ("Cancer", False)])
    p2.yesno("Do you get Medicaid or Extra Help?", False)
    p2.yesno("Do you use tobacco?", False)
    p2.section("Scope of Appointment")
    p2.boxes("Products to discuss  (mark all that apply)", [
        ("Medicare Advantage", True), ("Part D drug plans", True), ("Medigap", True),
        ("Dental/vision/hearing", False), ("Hospital indemnity", False)])
    lines = ["I agree to meet with a licensed agent about the products checked",
             "above. This does not obligate me to enroll in a plan."]
    for ln in lines:
        p2.d.text((140, p2.y), ln, font=SANS, fill=0)
        p2.y += 40
    p2.y += 50
    p2.d.text((140, p2.y), "Signature:", font=SANS, fill=0)
    p2.d.line((290, p2.y + 34, 900, p2.y + 34), fill=90, width=2)
    signature(p2.d, 320, p2.y)
    p2.d.text((960, p2.y), "Date:", font=SANS, fill=0)
    p2.d.line((1040, p2.y + 34, W - 140, p2.y + 34), fill=90, width=2)
    p2.d.text((1050, p2.y - 2), "12/08/2026", font=MONO, fill=15)

    pages = [scan(p1.im, 0.6, 1), scan(p2.im, -0.45, 2)]
    for out in (OUT, OUT2):
        os.makedirs(os.path.dirname(out), exist_ok=True)
        pages[0].save(out, "PDF", resolution=DPI, save_all=True, append_images=pages[1:], quality=72)
        print("Wrote", out, os.path.getsize(out) // 1024, "KB")
    return pages


if __name__ == "__main__":
    build()
