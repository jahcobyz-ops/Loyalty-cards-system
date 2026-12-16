"""Generate the wallet card images.

Run:  python3 scripts/make_images.py path/to/logo-on-black.png [GOAL]

- The source is the round Quick Runs logo (logo on black inside a red ring),
  the same file the website uses as favicon.png. Replace it with the original
  high-resolution logo file for sharper cards.
- GOAL is the number of stamps on a full card (default 10). Re-run this
  script if you change LOYALTY_GOAL.

Needs Pillow (pip install pillow) and the Inter font (falls back to DejaVu).
"""
import math
import os
import sys

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PASS = os.path.join(ROOT, "pass-assets")
PUBLIC = os.path.join(ROOT, "public")

RED = (204, 34, 41)        # Quick Red  #CC2229
DARK = (26, 26, 26)        # Near Black #1A1A1A
GREY = (90, 90, 90)
WHITE = (255, 255, 255)


def font(size, bold=True):
    names = ["/usr/share/fonts/opentype/inter/Inter-ExtraBold.otf" if bold
             else "/usr/share/fonts/opentype/inter/Inter-Medium.otf",
             "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"]
    for n in names:
        if os.path.exists(n):
            return ImageFont.truetype(n, size)
    return ImageFont.load_default()


def unmultiply_black(img):
    """Turn a logo drawn on black into a transparent PNG (black becomes see-through)."""
    img = img.convert("RGB")
    out = Image.new("RGBA", img.size)
    src, dst = img.load(), out.load()
    for y in range(img.height):
        for x in range(img.width):
            r, g, b = src[x, y]
            a = max(r, g, b)
            if a < 40:  # background noise
                dst[x, y] = (0, 0, 0, 0)
                continue
            dst[x, y] = (min(255, r * 255 // a), min(255, g * 255 // a), min(255, b * 255 // a), a)
    return out


def logo_crop(src):
    """Find the logo artwork inside the round badge and crop it."""
    img = src.convert("RGB")
    w, h = img.size
    cx, cy, radius = w / 2, h / 2, w * 0.42
    px = img.load()
    xs, ys = [], []
    for y in range(h):
        for x in range(w):
            if math.hypot(x - cx, y - cy) < radius and max(px[x, y]) > 60:
                xs.append(x)
                ys.append(y)
    pad = 6
    return img.crop((min(xs) - pad, min(ys) - pad, max(xs) + pad, max(ys) + pad))


def fit(img, box_w, box_h):
    """Scale into a box keeping proportions, aligned left, transparent padding."""
    scale = min(box_w / img.width, box_h / img.height)
    resized = img.resize((max(1, round(img.width * scale)), max(1, round(img.height * scale))), Image.LANCZOS)
    canvas = Image.new("RGBA", (box_w, box_h), (0, 0, 0, 0))
    canvas.paste(resized, (0, (box_h - resized.height) // 2), resized)
    return canvas


def stamp_strip(width, height, filled, goal):
    """Two rows of circles; filled ones are red with a white tick."""
    s = height / 144  # design at 1x = 375 x 144
    img = Image.new("RGB", (width, height), DARK)
    d = ImageDraw.Draw(img)
    per_row = math.ceil(goal / 2)
    r = 22 * s
    gap_x = (width - 2 * 24 * s) / per_row
    rows_y = [height * 0.31, height * 0.73]
    for i in range(goal):
        row, col = divmod(i, per_row)
        cx = 24 * s + gap_x * (col + 0.5)
        cy = rows_y[row] if goal > 1 else height / 2
        box = (cx - r, cy - r, cx + r, cy + r)
        last = i == goal - 1
        if i < filled:
            d.ellipse(box, fill=RED)
            tick = [(cx - 9 * s, cy + 0.5 * s), (cx - 2.5 * s, cy + 7 * s), (cx + 10 * s, cy - 6.5 * s)]
            d.line(tick, fill=WHITE, width=max(2, round(4 * s)), joint="curve")
        else:
            d.ellipse(box, outline=RED if last else GREY, width=max(1, round(2.5 * s)))
        if last and i >= filled:
            f = font(round(7.5 * s))
            d.text((cx, cy), "REWARD", font=f, fill=RED, anchor="mm")
    return img


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    goal = int(sys.argv[2]) if len(sys.argv) > 2 else 10
    src = Image.open(sys.argv[1]).convert("RGBA")
    os.makedirs(PASS, exist_ok=True)
    os.makedirs(os.path.join(PUBLIC, "brand"), exist_ok=True)
    os.makedirs(os.path.join(PUBLIC, "strips"), exist_ok=True)

    # Apple: icon (shown in notifications) = round badge.
    for name, size in [("icon.png", 29), ("icon@2x.png", 58), ("icon@3x.png", 87)]:
        src.resize((size, size), Image.LANCZOS).save(os.path.join(PASS, name))

    # Apple: logo (top-left of the card) = artwork without the ring, transparent.
    logo = unmultiply_black(logo_crop(src))
    for name, (w, h) in [("logo.png", (160, 50)), ("logo@2x.png", (320, 100)), ("logo@3x.png", (480, 150))]:
        fit(logo, w, h).save(os.path.join(PASS, name))

    # Website pages + Google Wallet program logo.
    fit(logo, 480, 150).save(os.path.join(PUBLIC, "brand", "logo.png"))
    src.resize((660, 660), Image.LANCZOS).save(os.path.join(PUBLIC, "brand", "logo-square.png"))
    src.resize((192, 192), Image.LANCZOS).save(os.path.join(PUBLIC, "brand", "icon-192.png"))

    # Stamp strips for every count 0..goal.
    for n in range(goal + 1):
        for suffix, scale in [("", 1), ("@2x", 2), ("@3x", 3)]:
            stamp_strip(375 * scale, 144 * scale, n, goal).save(
                os.path.join(PASS, f"strip-{n}{suffix}.png"))
        # Google Wallet hero image (recommended 1032 x 336).
        hero = stamp_strip(1032, 336, n, goal)
        hero.save(os.path.join(PUBLIC, "strips", f"google-{n}.png"))
    print(f"Images written for a {goal}-stamp card.")


if __name__ == "__main__":
    main()
