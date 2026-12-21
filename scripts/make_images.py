"""Generate the wallet card images.

Run:  python3 scripts/make_images.py scripts/assets/quick-runs-logo.png [GOAL] ["REWARD LABEL"]

- The source is the square Quick Runs logo on its dark background
  (scripts/assets/quick-runs-logo.png). The artwork is cut out of the
  background, so the bigger and sharper the file, the sharper the cards.
- GOAL is the number of stamps on a full card (default 8). Re-run this
  script if you change LOYALTY_GOAL.
- REWARD LABEL is printed in the last stamp (default "CI$6 OFF"; first word
  on top, the rest underneath). Re-run it if you change REWARD_TEXT.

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
WHITE = (255, 255, 255)
EMPTY_BG = (38, 38, 38)      # empty stamp
EMPTY_LINE = (72, 72, 72)
EMPTY_NUM = (125, 125, 125)
REWARD_BG = (58, 18, 21)     # dark red tint behind the reward stamp


def font(size, bold=True):
    names = ["/usr/share/fonts/opentype/inter/Inter-ExtraBold.otf" if bold
             else "/usr/share/fonts/opentype/inter/Inter-Medium.otf",
             "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"]
    for n in names:
        if os.path.exists(n):
            return ImageFont.truetype(n, size)
    return ImageFont.load_default()


def background_colour(img):
    """The most common colour in the corners = the logo's background."""
    from collections import Counter
    w, h = img.size
    px = img.load()
    corners = [px[x, y] for x in list(range(8)) + list(range(w - 8, w))
               for y in list(range(8)) + list(range(h - 8, h))]
    return Counter(corners).most_common(1)[0][0]


def cut_out(img, bg, noise=10):
    """Make the logo's background see-through, keeping soft edges.

    Each pixel is split into "logo colour" and "how much of it covers the
    background" (colour-to-alpha), so the logo looks the same on any dark card.
    """
    img = img.convert("RGB")
    out = Image.new("RGBA", img.size)
    src, dst = img.load(), out.load()
    for y in range(img.height):
        for x in range(img.width):
            c = src[x, y]
            if max(abs(c[i] - bg[i]) for i in range(3)) <= noise:
                dst[x, y] = (0, 0, 0, 0)
                continue
            a = 0.0
            for i in range(3):
                if c[i] > bg[i]:
                    a = max(a, (c[i] - bg[i]) / (255 - bg[i]))
                elif c[i] < bg[i]:
                    a = max(a, (bg[i] - c[i]) / bg[i])
            fg = tuple(max(0, min(255, round(bg[i] + (c[i] - bg[i]) / a))) for i in range(3))
            dst[x, y] = fg + (round(a * 255),)
    return out


def art_box(img, bg, noise=40):
    """Bounding box of the artwork (pixels clearly different from the background)."""
    px = img.load()
    xs, ys = [], []
    for y in range(img.height):
        for x in range(img.width):
            if max(abs(px[x, y][i] - bg[i]) for i in range(3)) > noise:
                xs.append(x)
                ys.append(y)
    return min(xs), min(ys), max(xs) + 1, max(ys) + 1


def square_around(img, box, pad):
    """A square crop centred on the artwork (for small icons)."""
    l, t, r, b = box
    side = max(r - l, b - t) + 2 * pad
    cx, cy = (l + r) / 2, (t + b) / 2
    half = side / 2
    return img.crop((round(cx - half), round(cy - half), round(cx + half), round(cy + half)))


def fit(img, box_w, box_h):
    """Scale into a box keeping proportions, aligned left, transparent padding."""
    scale = min(box_w / img.width, box_h / img.height)
    resized = img.resize((max(1, round(img.width * scale)), max(1, round(img.height * scale))), Image.LANCZOS)
    canvas = Image.new("RGBA", (box_w, box_h), (0, 0, 0, 0))
    canvas.paste(resized, (0, (box_h - resized.height) // 2), resized)
    return canvas


def stamp_strip(width, height, filled, goal, reward_label="CI$6 OFF"):
    """Two rows of large stamps on the card's dark background.

    Filled stamps are red with a white tick. Empty ones are numbered so a
    client can count at a glance. The last one shows the reward.
    """
    s = height / 144  # designed at 1x = 375 x 144 points
    img = Image.new("RGB", (width, height), DARK)
    d = ImageDraw.Draw(img)
    per_row = math.ceil(goal / 2)
    r = 25 * s
    margin = 22 * s
    col_w = (width - 2 * margin) / per_row
    rows_y = [height * 0.30, height * 0.72]
    num_font = font(round(17 * s))
    top_word, _, rest = reward_label.partition(" ")
    for i in range(goal):
        row, col = divmod(i, per_row)
        cx = margin + col_w * (col + 0.5)
        cy = rows_y[row] if goal > 1 else height / 2
        box = (cx - r, cy - r, cx + r, cy + r)
        last = i == goal - 1
        if i < filled:
            d.ellipse(box, fill=RED)
            tick = [(cx - 10 * s, cy + 0.5 * s), (cx - 3 * s, cy + 8 * s), (cx + 11 * s, cy - 7 * s)]
            d.line(tick, fill=WHITE, width=max(2, round(5 * s)), joint="curve")
        elif last:
            d.ellipse(box, fill=REWARD_BG, outline=RED, width=max(2, round(3 * s)))
            if rest:
                d.text((cx, cy - 6 * s), top_word, font=font(round(13 * s)), fill=WHITE, anchor="mm")
                d.text((cx, cy + 8 * s), rest, font=font(round(10 * s)), fill=RED, anchor="mm")
            else:
                d.text((cx, cy), top_word, font=font(round(11 * s)), fill=WHITE, anchor="mm")
        else:
            d.ellipse(box, fill=EMPTY_BG, outline=EMPTY_LINE, width=max(1, round(2 * s)))
            d.text((cx, cy), str(i + 1), font=num_font, fill=EMPTY_NUM, anchor="mm")
    return img


def trimmed(img):
    """Cut transparent edges so the logo sits tight against the card's logo text."""
    box = img.getbbox()
    return img.crop(box) if box else img


def fit_height(img, max_w, max_h):
    """Scale down to the height (or width) limit, no padding. Never enlarges,
    so the largest size stays pixel-for-pixel sharp."""
    scale = min(1.0, max_w / img.width, max_h / img.height)
    return img.resize((max(1, round(img.width * scale)), max(1, round(img.height * scale))), Image.LANCZOS)


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    goal = int(sys.argv[2]) if len(sys.argv) > 2 else 8
    reward_label = sys.argv[3] if len(sys.argv) > 3 else "CI$6 OFF"
    src = Image.open(sys.argv[1]).convert("RGB")
    os.makedirs(PASS, exist_ok=True)
    os.makedirs(os.path.join(PUBLIC, "brand"), exist_ok=True)
    os.makedirs(os.path.join(PUBLIC, "strips"), exist_ok=True)

    bg = background_colour(src)
    box = art_box(src, bg)

    # Apple: icon (lock screen notifications) = logo on its dark square.
    icon = square_around(src, box, pad=round((box[2] - box[0]) * 0.06))
    for name, size in [("icon.png", 29), ("icon@2x.png", 58), ("icon@3x.png", 87)]:
        icon.resize((size, size), Image.LANCZOS).save(os.path.join(PASS, name))

    # Apple: logo (top-left of the card) = artwork only, transparent.
    # Apple's limit is 160 x 50 points; @3x is used on current iPhones.
    logo = trimmed(cut_out(src.crop(box), bg))
    logo3 = fit_height(logo, 480, 150)
    logo3.save(os.path.join(PASS, "logo@3x.png"))
    for name, scale in [("logo.png", 1), ("logo@2x.png", 2)]:
        size = (round(logo3.width * scale / 3), round(logo3.height * scale / 3))
        logo3.resize(size, Image.LANCZOS).save(os.path.join(PASS, name))

    # Website pages + Google Wallet program logo (Google shows it in a circle).
    fit(logo, 480, 150).save(os.path.join(PUBLIC, "brand", "logo.png"))
    side = min(src.size)
    src.crop((0, 0, side, side)).resize((660, 660), Image.LANCZOS).save(os.path.join(PUBLIC, "brand", "logo-square.png"))
    icon.resize((192, 192), Image.LANCZOS).save(os.path.join(PUBLIC, "brand", "icon-192.png"))

    # Stamp strips for every count 0..goal.
    for n in range(goal + 1):
        for suffix, scale in [("", 1), ("@2x", 2), ("@3x", 3)]:
            stamp_strip(375 * scale, 144 * scale, n, goal, reward_label).save(
                os.path.join(PASS, f"strip-{n}{suffix}.png"))
        # Google Wallet hero image (recommended 1032 x 336).
        hero = stamp_strip(1032, 336, n, goal, reward_label)
        hero.save(os.path.join(PUBLIC, "strips", f"google-{n}.png"))
    print(f"Images written for a {goal}-stamp card.")


if __name__ == "__main__":
    main()
