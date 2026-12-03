"""
Draws the ZV Steels logo SHARP (vector shapes, high resolution) and writes it into src/Logo.gs, so the logo is
part of the script forever: no Drive file, no outside link, nothing that can break or blur later.

    python tools/make-logo.py             -> writes tools/zv-logo.png (to look at) + src/Logo.gs (used by every email)
    python tools/make-logo.py <orig.png>  -> also writes tools/zv-logo-compare.png (original vs new, for checking)

Why redrawn: the original logo file is only 156x87 px, which looks blurry on phones/retina screens.
The shapes below were measured from that file (same blue Z, same dark V, same name under it) and are drawn
at 16x, then reduced to 4x with high-quality smoothing -> crisp edges. Emails show it at ~124 px wide,
so every screen (even 3x phones) gets more pixels than it needs = never blurry.

Coordinates are in the ORIGINAL file's pixels (156 x 87). Needs Python + Pillow and the Century Gothic Bold font
(Windows: C:/Windows/Fonts/GOTHICB.TTF).
"""
import base64, io, os, sys
from PIL import Image, ImageDraw, ImageFont, ImageChops

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
W0, H0 = 156, 87           # original size (all numbers below use these pixels)
OUT = 4                    # final image = 4x the original
SS = 16                    # drawn at 16x, then reduced -> smooth, sharp edges
FONT = 'C:/Windows/Fonts/GOTHICB.TTF'
NAME = 'ZV STEELS PVT. LTD.'

S = 0.645                  # italic slant of the Z and the V's right stroke (x moves left this much per row)
K = 0.386                  # slant of the V's thin left stroke (goes the other way)

def it(u, y):              # point on an italic line "u" at height y
    return ((u - S * y) * SS, y * SS)

# --- shapes (original-pixel units) ---------------------------------------------------------------
Z = [it(58.1, 4), it(103.7, 4), it(103.7, 54), it(139.4, 54), it(139.4, 65), it(84.8, 65), it(84.8, 15), it(58.1, 15)]
V_RIGHT = [it(106.9, 4), it(124.7, 4), it(124.7, 53), it(106.9, 53)]
V_LEFT = [((52.6 + K * 17) * SS, 17 * SS), ((63.7 + K * 17) * SS, 17 * SS), ((63.7 + K * 53) * SS, 53 * SS), ((52.6 + K * 53) * SS, 53 * SS)]

def lerp(a, b, t):
    t = max(0.0, min(1.0, t)); return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))

def blue_at(x, y):          # colours sampled from the original: bright blue, shaded where the V crosses
    if y < 15:  return lerp((46, 139, 196), (48, 130, 188), (x - 50) / 50)            # top bar
    if y >= 54: return lerp((46, 139, 197), (34, 68, 110), (x - 45) / 55)             # bottom bar: bright -> deep
    if y < 26:  return lerp((46, 118, 172), (40, 88, 132), (y - 15) / 11)             # stem, shade under the V
    return lerp((40, 88, 132), (47, 130, 184), (y - 26) / 16)

def dark_left_at(x, y):      # thin left stroke of the V (sits behind the main stroke)
    return lerp((66, 65, 63), (54, 54, 52), (y - 17) / 30)

def dark_at(x, y):           # main (right) stroke of the V
    return lerp((36, 35, 34), (52, 52, 50), (y - 4) / 49)

def fill(fn):               # smooth colour field (computed small, scaled up = soft gradient)
    g = Image.new('RGB', (W0 * 2, H0 * 2))
    px = g.load()
    for y in range(H0 * 2):
        for x in range(W0 * 2):
            px[x, y] = fn(x / 2 + 0.25, y / 2 + 0.25)
    return g.resize((W0 * SS, H0 * SS), Image.BICUBIC)

def mask(*polys):
    m = Image.new('L', (W0 * SS, H0 * SS), 0)
    d = ImageDraw.Draw(m)
    for p in polys: d.polygon(p, fill=255)
    return m

big = Image.new('RGB', (W0 * SS, H0 * SS), (255, 255, 255))
big.paste(fill(blue_at), (0, 0), mask(Z))
big.paste(fill(dark_left_at), (0, 0), mask(V_LEFT))
big.paste(fill(dark_at), (0, 0), mask(V_RIGHT))

# --- company name under the mark: Century Gothic Bold caps, letter-spaced to the original width ------
CAP_TOP, CAP_BOT, X0, X1 = 73.0, 83.0, 18.0, 138.0
probe = ImageFont.truetype(FONT, 1000)
cap = probe.getbbox('H')[3] - probe.getbbox('H')[1]
size = round((CAP_BOT - CAP_TOP) * SS * 1000 / cap)
font = ImageFont.truetype(FONT, size)
widths = [font.getlength(ch) for ch in NAME]
first_l = font.getbbox(NAME[0])[0]; last_r = font.getbbox(NAME[-1])[2]
ink = sum(widths[:-1]) - first_l + last_r
gap = ((X1 - X0) * SS - ink) / (len(NAME) - 1)
d = ImageDraw.Draw(big)
x = X0 * SS - first_l
top = CAP_TOP * SS - font.getbbox('H')[1]
for ch, w in zip(NAME, widths):
    d.text((x, top), ch, font=font, fill=(84, 85, 84))
    x += w + gap

# --- reduce to the final size, trim, write ---------------------------------------------------------
img = big.resize((W0 * OUT, H0 * OUT), Image.LANCZOS)
bg = Image.new('RGB', img.size, (255, 255, 255))
box = ImageChops.difference(img, bg).point(lambda v: 255 if v > 6 else 0).convert('L').getbbox()
pad = 3 * OUT
img = img.crop((max(0, box[0] - pad), max(0, box[1] - pad), min(img.width, box[2] + pad), min(img.height, box[3] + pad)))

png = os.path.join(ROOT, 'tools', 'zv-logo.png')
img.save(png, optimize=True)
buf = io.BytesIO(); img.save(buf, 'PNG', optimize=True)
b64 = base64.b64encode(buf.getvalue()).decode()
lines = [b64[i:i + 100] for i in range(0, len(b64), 100)]
gs = ("/**\n * Company logo for every email (ZV Steels Pvt. Ltd.) — sharp PNG, " + str(img.width) + "x" + str(img.height) + " px,\n"
      " * shown at ~124 px wide (so phones/retina screens get extra pixels = crisp, never blurry).\n"
      " * Generated by tools/make-logo.py — do not edit by hand. It is sent INSIDE each email (inline image, cid:zvlogo),\n"
      " * so it always shows: no Drive file, no outside link, nothing that can break or be deleted later.\n */\n"
      "const LOGO_W = " + str(img.width) + ", LOGO_H = " + str(img.height) + ";\n"
      "const LOGO_PNG_B64 =\n  '" + "' +\n  '".join(lines) + "';\n\n"
      "/** The logo as a blob for MailApp inlineImages (cached per run). */\n"
      "let LOGO_BLOB_ = null;\n"
      "function logoBlob_() {\n"
      "  if (!LOGO_BLOB_) LOGO_BLOB_ = Utilities.newBlob(Utilities.base64Decode(LOGO_PNG_B64), 'image/png', 'zv-logo.png');\n"
      "  return LOGO_BLOB_;\n"
      "}\n")
open(os.path.join(ROOT, 'src', 'Logo.gs'), 'w', encoding='utf-8').write(gs)
print('logo', img.size, len(buf.getvalue()), 'bytes ->', png, '+ src/Logo.gs')

if len(sys.argv) > 1:       # side-by-side check against the original file
    orig = Image.open(sys.argv[1]).convert('RGB')
    small = big.resize((W0, H0), Image.LANCZOS)
    diff = ImageChops.difference(orig, small).convert('L')
    hist = diff.histogram(); n = sum(hist)
    print('mean difference vs original (0-255):', round(sum(i * c for i, c in enumerate(hist)) / n, 2))
    full = big.resize((W0 * OUT, H0 * OUT), Image.LANCZOS)
    cmp_ = Image.new('RGB', (W0 * OUT * 2 + 20, H0 * OUT), (255, 255, 255))
    cmp_.paste(orig.resize((W0 * OUT, H0 * OUT), Image.BICUBIC), (0, 0)); cmp_.paste(full, (W0 * OUT + 20, 0))
    cmp_.save(os.path.join(ROOT, 'tools', 'zv-logo-compare.png'))
    ov = Image.blend(orig.resize((W0 * OUT, H0 * OUT), Image.NEAREST), full, 0.5)
    ov.save(os.path.join(ROOT, 'tools', 'zv-logo-overlay.png'))
