#!/usr/bin/env python3
"""Draws the isometric pictures of COORDINATOR's view: the four figures' icons, the glow behind them, and the greeting's
scenes (four times of day, four kinds of weather), and writes the scenes' sky colors to ../skies.js.
All of it is drawn here, from no other source. Run it after a change; the pictures are never edited.

One look for everything: 30 degrees, light from above on the left (top lightest, then the left face,
the right one darkest), and the colors in PALETTE.
"""
import math
import random
from pathlib import Path

HERE = Path(__file__).resolve().parent
PALETTE = {"slate": "#8496b0", "blue": "#5b8def", "gold": "#e5a93c", "green": "#43b581", "coral": "#ea6a5a", "cream": "#e9e3d6"}
TOP, LEFT, RIGHT = 1.16, .92, .66

rgb = lambda c: [int(c[i:i + 2], 16) for i in (1, 3, 5)]
hexa = lambda v: "#" + "".join(f"{max(0, min(255, round(x))):02x}" for x in v)
mix = lambda a, b, k: hexa([x + (y - x) * k for x, y in zip(rgb(a), rgb(b))])


class Pen:
    def __init__(self, ox, oy, scale, tint=(1, 1, 1), grey=0):
        self.o, self.s, self.tint, self.grey, self.out = (ox, oy), scale, tint, grey, []

    def at(self, x, y, z=0):
        return self.o[0] + (x - y) * .866 * self.s, self.o[1] + ((x + y) * .5 - z) * self.s

    def light(self, color, k):
        v = [c * k for c in rgb(color)]
        v = [min(255, c) for c in v]
        m = sum(v) / 3
        return hexa([(c + (m - c) * self.grey) * t for c, t in zip(v, self.tint)])

    def poly(self, points, fill, more=""):
        self.out.append('<path d="M' + "L".join(f"{x:.2f} {y:.2f}" for x, y in points) + f'Z" fill="{fill}"{more}/>')

    def face(self, points, color, k, more=""):
        self.poly([self.at(*p) for p in points], self.light(color, k), more)

    def box(self, x, y, z, w, d, h, color, more=""):
        """w goes down to the right, d down to the left, h up."""
        self.face([(x, y + d, z), (x + w, y + d, z), (x + w, y + d, z + h), (x, y + d, z + h)], color, LEFT, more)
        self.face([(x + w, y, z), (x + w, y + d, z), (x + w, y + d, z + h), (x + w, y, z + h)], color, RIGHT, more)
        self.face([(x, y, z + h), (x + w, y, z + h), (x + w, y + d, z + h), (x, y + d, z + h)], color, TOP, more)

    def left(self, x, y, z, w, h, fill):
        """A piece on a left face, in its own color."""
        self.poly([self.at(x, y, z), self.at(x + w, y, z), self.at(x + w, y, z + h), self.at(x, y, z + h)], fill)

    def right(self, x, y, z, d, h, fill):
        self.poly([self.at(x, y, z), self.at(x, y + d, z), self.at(x, y + d, z + h), self.at(x, y, z + h)], fill)

    def disc(self, x, y, z, r, h, color):
        """A coin: its rim, then its top."""
        (cx, cy), rx, ry = self.at(x, y, z), r * 1.22 * self.s, r * .707 * self.s
        up = h * self.s
        rim = f"M{cx - rx:.2f} {cy - up:.2f}V{cy:.2f}A{rx:.2f} {ry:.2f} 0 0 0 {cx + rx:.2f} {cy:.2f}V{cy - up:.2f}Z"
        half = f"M{cx:.2f} {cy - up:.2f}V{cy + ry:.2f}A{rx:.2f} {ry:.2f} 0 0 0 {cx + rx:.2f} {cy:.2f}V{cy - up:.2f}Z"
        self.out += [f'<path d="{rim}" fill="{self.light(color, LEFT)}"/>', f'<path d="{half}" fill="{self.light(color, RIGHT)}"/>',
                     f'<ellipse cx="{cx:.2f}" cy="{cy - up:.2f}" rx="{rx:.2f}" ry="{ry:.2f}" fill="{self.light(color, TOP)}"/>']


def save(name, w, h, body, defs=""):
    (HERE / f"{name}.svg").write_text(f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}"><defs>{defs}</defs>{"".join(body)}</svg>\n')


# --- the figures' icons, on the same slab ---

def icon(name, draw):
    p = Pen(24, 33, 1)
    p.box(-11, -11, -3, 22, 22, 3, PALETTE["slate"])
    draw(p)
    save(name, 48, 48, p.out)


def robot(p):
    blue, dark = PALETTE["blue"], "#1c2740"
    p.box(-6, -4.5, 0, 12, 9, 8, blue)
    p.box(-7.5, -6, 9, 15, 12, 11, blue)
    p.left(-5.5, 6, 11.5, 11, 6, dark)
    for x in (-3.8, 1.6):
        p.left(x, 6, 13, 2.4, 3, "#ffffff")
    p.box(-1, -1, 20, 2, 2, 3.5, PALETTE["slate"])
    p.box(-1.8, -1.8, 23.5, 3.6, 3.6, 3, PALETTE["gold"])


def coins(p):
    gold = PALETTE["gold"]
    for i in range(3):
        p.disc(3.2, -4.2, i * 3.1, 4.7, 2.6, gold)
    for i in range(5):
        p.disc(-4.2, 1.2, i * 3.1, 4.7, 2.6, gold)
    for i in range(2):
        p.disc(3.8, 4.8, i * 3.1, 4.7, 2.6, gold)


def review(p):
    p.box(-8, -2, 0, 16, 3.2, 20, PALETTE["cream"])
    red, green, grey = PALETTE["coral"], PALETTE["green"], PALETTE["slate"]
    for z, w, c in ((15.6, 8, grey), (11.8, 11.5, red), (8, 9.6, green), (4.2, 12, green)):
        p.left(-6, 1.2, z, w, 2.2, c)
    p.box(3.8, 3.8, 0, 5.2, 5.2, 5.2, green)


def issue(p):
    p.box(-7.5, -7.5, 0, 15, 15, 15, PALETTE["coral"])
    p.left(-2, 7.5, 6, 4, 7, "#ffffff")
    p.left(-2, 7.5, 1.8, 4, 3, "#ffffff")


for name, draw in (("workers", robot), ("cost", coins), ("review", review), ("issue", issue)):
    icon(name, draw)

# The glow of each card's color behind its icon, thin enough for the text of either theme.
for name, color in (("workers", "blue"), ("cost", "gold"), ("issue", "coral"), ("review", "green")):
    save(f"glow-{name}", 220, 110, ['<rect width="220" height="110" fill="url(#g)"/>'],
         f'<radialGradient id="g" gradientUnits="userSpaceOnUse" cx="190" cy="34" r="200"><stop offset="0" stop-color="{PALETTE[color]}" stop-opacity=".34"/>'
         f'<stop offset=".45" stop-color="{PALETTE[color]}" stop-opacity=".13"/><stop offset="1" stop-color="{PALETTE[color]}" stop-opacity=".07"/></radialGradient>')

# --- the greeting's scenes: a small block of town in the right corner, nothing behind the text ---

W, H = 320, 84
TIMES = {  # sky above and below, the light on things, how many windows are lit
    "morning": ("#2f5f96", "#a05a55", (1.02, .92, .86), .3),
    "noon": ("#1b66ad", "#2676ac", (1, 1, 1), 0),
    "evening": ("#4a3777", "#a94e35", (1.0, .78, .68), .55),
    "night": ("#0c1330", "#27356a", (.44, .5, .76), .75),
}
WEATHER = {"clear": (0, 1, None), "cloudy": (.6, .9, "#4d5b6e"), "rain": (.78, .76, "#36465a"), "storm": (.86, .6, "#262c40")}
GREEN = "#5fa564"


def cloud(p, x, y, z, color, size=1.0):
    p.box(x, y, z, 15 * size, 8 * size, 4 * size, color)
    p.box(x + 3 * size, y + 1.5 * size, z + 4 * size, 8 * size, 5 * size, 3.5 * size, color)


def town(p, lit, seed):
    """The block, in what is behind the road and what is in front of it (a car drives in between), and some
    windows that go on and off."""
    pick, front, blink = random.Random(seed), Pen(*p.o, p.s, p.tint, p.grey), Pen(*p.o, p.s, p.tint, p.grey)
    p.box(-30, -30, -5, 60, 60, 5, "#8d7b68")
    p.face([(-30, -30, 0), (30, -30, 0), (30, 30, 0), (-30, 30, 0)], GREEN, 1.0)
    p.face([(-30, 2, 0), (30, 2, 0), (30, 8, 0), (-30, 8, 0)], "#7d8794", 1.0)
    p.face([(2, -30, 0), (8, -30, 0), (8, 30, 0), (2, 30, 0)], "#7d8794", 1.0)

    def house(x, y, w, d, h, color, p=p):
        p.box(x, y, 0, w, d, h, color)
        glass = p.light("#33506e", .9)
        for z in range(4, int(h) - 3, 6):
            for i in range(int((w - 2) // 5)):
                on = pick.random() < lit
                p.left(x + 2 + i * 5, y + d, z, 2.8, 3.2, "#ffd77a" if on else glass)
                if lit and not on and p is not front and len(blink.out) < 5:
                    blink.left(x + 2 + i * 5, y + d, z, 2.8, 3.2, "#ffd77a")
            for i in range(int((d - 2) // 5)):
                p.right(x + w, y + 2 + i * 5, z, 2.8, 3.2, "#f3bd5c" if pick.random() < lit else glass)

    def tree(x, y, p=p):
        p.box(x, y, 0, 1.6, 1.6, 3, "#7a5a3c")
        p.box(x - 2, y - 2, 3, 5.6, 5.6, 7, "#3f8f58")

    house(-27, -27, 14, 13, 30, PALETTE["blue"])
    house(-11, -26, 12, 12, 20, PALETTE["cream"])
    house(12, -27, 14, 14, 37, PALETTE["slate"])
    house(-27, -11, 12, 12, 17, PALETTE["gold"])
    tree(-8, -8)
    house(12, -10, 13, 11, 14, PALETTE["coral"])
    tree(-24, 14, front)
    house(-15, 11, 14, 14, 11, PALETTE["cream"], front)
    tree(13, 13, front)
    tree(21, 20, front)
    return front.out, blink.out


def car(p):
    p.box(-30, 3.4, .6, 5.4, 2.8, 1.8, PALETTE["coral"])
    p.box(-28.8, 3.7, 2.4, 3, 2.2, 1.5, PALETTE["cream"])


def scene(time, weather):
    top, low, tint, lit = TIMES[time]
    share, dim, grey = WEATHER[weather]
    if grey:
        top, low = mix(top, grey, share), mix(low, mix(grey, "#0c1330", .35) if time == "night" else grey, share)
        lit = max(lit, .35 if weather == "cloudy" else .6)
    out, glow, seed = [], [], random.Random(f"{time}{weather}")
    # The card is `top` all over; the glow over the horizon starts right of the text's edge, so that the
    # card's left corners stay clean however narrow it is.
    out.append(f'<rect width="{W}" height="{H}" fill="url(#s)" mask="url(#m)"/>')
    defs = (f'<linearGradient id="s" x2="0" y2="1"><stop offset="0" stop-color="{low}" stop-opacity="0"/><stop offset="1" stop-color="{low}"/></linearGradient>'
            '<linearGradient id="f"><stop offset=".22" stop-color="#000"/><stop offset=".75" stop-color="#fff"/></linearGradient>'
            f'<mask id="m" maskUnits="userSpaceOnUse" x="0" y="0" width="{W}" height="{H}"><rect width="{W}" height="{H}" fill="url(#f)"/></mask>'
            '<radialGradient id="g"><stop offset="0" stop-color="#fff" stop-opacity=".5"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>')
    if time == "night" and weather in ("clear", "cloudy"):
        for i in range(26 if weather == "clear" else 8):
            x, y = seed.uniform(60, 316), seed.uniform(4, 46)
            (glow if i % 3 == 0 else out).append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{seed.uniform(.4, .95):.2f}" fill="#fff" opacity="{(x - 40) / 330:.2f}"/>')
    if weather in ("clear", "cloudy"):
        x, y, r, color = {"morning": (226, 42, 9, "#ffd9a0"), "noon": (226, 16, 8.5, "#fff0b0"), "evening": (227, 50, 9.5, "#ffb46b"), "night": (226, 17, 7.5, "#eef2ff")}[time]
        glow.append(f'<circle cx="{x}" cy="{y}" r="{r * 2.9}" fill="url(#g)" opacity="{.9 if weather == "clear" else .5}"/>')
        out.append(f'<circle cx="{x}" cy="{y}" r="{r}" fill="{color}" opacity="{1 if weather == "clear" else .75}"/>')
        if time == "night":
            out.append(f'<circle cx="{x + 3.4}" cy="{y - 2.2}" r="{r - 1}" fill="{mix(top, low, .2)}"/>')
    p = Pen(267, 53, .82, [c * dim for c in tint], share * .45)
    front, blink = town(p, lit, time)
    out += p.out
    ride = Pen(*p.o, p.s, p.tint, p.grey)
    car(ride)
    sky = Pen(0, 0, 1, [1, 1, 1] if time != "night" else [.6, .65, .85], .2)
    color = {"clear": "#eef3fa", "cloudy": "#d5dce6", "rain": "#93a0b2", "storm": "#5d6679"}[weather]
    places = {"clear": [(252, 16, .55)], "cloudy": [(232, 27, 1.0), (262, 15, .8), (297, 30, .95)], "rain": [(230, 21, 1.0), (258, 14, 1.05), (288, 20, 1.1)], "storm": [(228, 20, 1.15), (256, 14, 1.2), (286, 19, 1.25)]}[weather]
    for x, y, size in places:
        sky.o = (x, y)
        cloud(sky, -7 * size, -4 * size, 0, color, size)
    for part, body in (("back", out), ("glow", glow), ("blink", blink), ("car", ride.out), ("front", front), ("clouds", sky.out)):
        if body:
            save(f"{time}-{weather}-{part}", W, H, body, defs if part in ("back", "glow") else "")
    return [top, low]


# Rain falls because a big ring of drops turns slowly around a point far left above the picture: what passes by
# falls, a little to the left. One color, so the app can tint and turn it (`.spin`). Thinner towards the text.
RING, HUB = 800, (-71, -60)


def rain(name, drops):
    pick, groups = random.Random(name), {}
    for _ in range(drops):
        r, a, size = math.sqrt(pick.uniform(232 ** 2, 398 ** 2)), pick.uniform(0, 2 * math.pi), pick.uniform(3.5, 6.5)
        x, y = RING / 2 + r * math.cos(a), RING / 2 + r * math.sin(a)
        groups.setdefault(min(6, max(1, int((r - 232) / 13))), []).append(f"M{x:.1f} {y:.1f}l{-math.sin(a) * size:.1f} {math.cos(a) * size:.1f}")
    save(name, RING, RING, [f'<path d="{"".join(d)}" stroke="#000" stroke-width="1" stroke-linecap="round" fill="none" opacity="{g * .065:.2f}"/>' for g, d in sorted(groups.items())])


rain("rain", 800)
rain("storm", 1300)
save("bolt", W, H, ['<rect width="320" height="84" fill="#dfe8ff" opacity=".08"/><path d="M232 22L223 42H230L225 60L241 36H233L239 22Z" fill="#ffe27a"/>'])


def contrast(color):
    f = lambda c: c / 12.92 if c <= .03928 else ((c + .055) / 1.055) ** 2.4
    return 1.05 / (sum(k * f(c / 255) for k, c in zip((.2126, .7152, .0722), rgb(color))) + .05)


skies = {f"{t}-{w}": scene(t, w) for t in TIMES for w in WEATHER}
for name, pair in skies.items():
    assert min(map(contrast, pair)) >= 4.5, f"{name}: white text is hard to read on {pair}"
(HERE.parent / "skies.js").write_text("// The sky behind the text of each scene; art/make.py writes this. White text is readable on all of them.\nexport const SKIES = {\n" + "".join(f'  "{k}": "{a}",\n' for k, (a, _) in skies.items()) + "};\n")
print("lowest contrast of white text:", round(min(contrast(c) for p in skies.values() for c in p), 2))
