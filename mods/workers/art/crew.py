#!/usr/bin/env python3
"""Draws the robot of the BURUH figure at work (five scenes) and at rest, and writes ../crew-art.js.

A scene is a few pictures of the same size on top of each other. What moves is a picture of its own, moved by
the app's own loops (`.loop`), so no script runs for it. A loop goes there and back: `v` below is 0, 1, 0 in one
period. A picture can slide with v, and be there only while v is in a range (poses of an arm).

  crew.py                 writes the pictures (crew-*.svg) and crew-art.js
  crew.py sheet FOLDER    also draws moments of every scene into FOLDER, to look at
Same look as make.py: its Pen and its palette.
"""
import json, math, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
src = (HERE / "make.py").read_text()
exec(compile(src[:src.index("# --- the figures' icons")], "make.py", "exec"))  # Pen, PALETTE and save, without drawing its pictures

W, H, S = 60, 56, 1.08
BLUE, DARK, SLATE, GOLD, GREEN, CORAL, CREAM = PALETTE["blue"], "#1c2740", PALETTE["slate"], PALETTE["gold"], PALETTE["green"], PALETTE["coral"], PALETTE["cream"]
WOOD, STEEL, SOIL = "#b9834f", "#c9d3e0", "#8a6248"
K = .74  # the robot's size here, out of the still one's


class P(Pen):
    def line(self, a, b, width, color, k=1.0, cap="round"):
        (x1, y1), (x2, y2) = self.at(*a), self.at(*b)
        self.out.append(f'<path d="M{x1:.2f} {y1:.2f}L{x2:.2f} {y2:.2f}" stroke="{self.light(color, k)}" stroke-width="{width}" stroke-linecap="{cap}" fill="none"/>')


def pen():
    return P(30, 37, S)


def slab(p, color=SLATE):
    p.box(-14, -14, -2.6, 28, 28, 2.6, color)


def robot(p, x, y, z=0, legs=True, rest=False):
    k = K
    if legs:
        p.box(x - 6 * k, y - 4.5 * k, z, 12 * k, 9 * k, 8 * k, BLUE)
    p.box(x - 7.5 * k, y - 6 * k, z + 9 * k, 15 * k, 12 * k, 11 * k, BLUE)
    f = y + 6 * k
    p.left(x - 5.5 * k, f, z + 11.5 * k, 11 * k, 6 * k, DARK)
    for e in (-3.8, 1.6):
        p.left(x + e * k, f, z + (14 if rest else 13) * k, 2.4 * k, (1.3 if rest else 3) * k, "#ffffff")
    p.box(x - k, y - k, z + 20 * k, 2 * k, 2 * k, 3.5 * k, SLATE)
    p.box(x - 1.8 * k, y - 1.8 * k, z + 23.5 * k, 3.6 * k, 3.6 * k, 3 * k, GOLD)


def arm(p, a, b, w=3.1):
    """From the shoulder to the hand: blue, with a light side, and a hand."""
    p.line(a, b, w, BLUE, .8)
    p.line(a, b, w * .45, BLUE, 1.2)
    x, y = p.at(*b)
    p.out.append(f'<circle cx="{x:.2f}" cy="{y:.2f}" r="{w * .58:.2f}" fill="{p.light(SLATE, 1.15)}"/>')


scenes = {}


def layer(draw, **move):
    p = pen()
    draw(p)
    return {"body": p.out, **move}


# --- digging with a hoe ---
RX, RY = -1, -6


def dig():
    def ground(p):
        slab(p, SOIL)
        for y in (3.4, 8.4, 12.2):
            p.box(-12.5, y - 1, 0, 12.5, 1.8, 1.1, "#74503a")
        for x, y in ((-11, 3.4), (-7, 3.4), (-3, 3.4), (-11, 8.4)):
            a = (x, y, 1)
            p.line(a, (x - 1.2, y, 4.2), 1.3, GREEN, 1.1)
            p.line(a, (x + 1.4, y, 4.4), 1.3, GREEN, .9)
        robot(p, RX, RY)

    def pose(deg):
        def draw(p):
            a, x = math.radians(deg), RX + 9.4
            y0, z0 = RY + 5.5, 7.4 + 7 * max(0, math.sin(a)) ** 1.5
            at = lambda r, side=0: (x, y0 + r * math.cos(a) + side * math.sin(a), z0 + r * math.sin(a) - side * math.cos(a))
            p.line(at(-3), at(14), 1.8, WOOD, 1.05)
            tip, low = at(14), at(13, 5.4)
            p.line((tip[0] - 1.9, *tip[1:]), (low[0] - 1.9, *low[1:]), 2.2, STEEL, .75, "butt")
            p.line((tip[0], *tip[1:]), (low[0], *low[1:]), 3.2, STEEL, 1.05, "butt")
            for r, dx in ((-1, 0), (3.5, 0)):
                arm(p, (RX + 6.2, RY + 1.5, 8.6), at(r))
        return draw

    def clods(p):
        for x, y, z, s in ((RX + 5, 11, 3.4, 1.6), (RX + 12, 9.5, 4.6, 1.3), (RX + 6, 13, 1.6, 1.3)):
            p.box(x, y, z, s, s, s, "#a87a58")
    poses = (100, 72, 42, 12, -20)
    n = len(poses)
    return 1500, [layer(ground), *[layer(pose(d), show=[i / n, (i + 1) / n]) for i, d in enumerate(poses)], layer(clods, show=[.82, 1])]


# --- laying bricks ---
def brick(p, x, y, z, color=CORAL):
    p.box(x, y, z, 7, 4, 3, color)


def build():
    X, Y = -12.5, 7

    def ground(p):
        slab(p)
        robot(p, RX + 1.5, RY - .5)
        p.box(X - .2, Y - .1, 0, 21.8, 4.2, 9.2, CREAM)
        for row in range(3):
            z = row * 3.1
            for i in range(3 if row % 2 == 0 else 2):
                brick(p, X + i * 7.25 + (0 if row % 2 == 0 else 3.6), Y, z)
            if row % 2:
                p.box(X, Y, z, 3.3, 4, 3, CORAL)
                p.box(X + 18.1, Y, z, 3.3, 4, 3, CORAL)
        brick(p, X, Y, 9.3)

    def hands(p):
        for x in (X + 8.6, X + 13.4):
            arm(p, (RX + 1.5 + (6 if x > X + 10 else -4), RY + 3.5, 17), (x, Y + 1, 20.4))
    up = 7.2 * S
    return 1500, [layer(ground),
                  layer(lambda p: brick(p, X + 7.25, Y, 9.3), show=[.5, 1], times=2),
                  layer(lambda p: brick(p, X + 7.25, Y, 16.5), top=[0, up], show=[0, .5], times=2),
                  layer(hands, top=[0, up])]


# --- painting a wall ---
def paint():
    X, side = 3, -13

    def wall(p):
        slab(p)
        p.box(side - 1.6, -13.5, 0, 1.6, 27, 20, CREAM)
        p.right(side, -13.5, 0, 27, 20, p.light(CREAM, .86))
        for y, d, low in ((-13.5, 18, 0), (4.5, 4.6, 2.5)):
            p.right(side, y, low, d, 20 - low, p.light(GREEN, .98))
        p.right(side, 6.2, .9, 1, 1.8, p.light(GREEN, .98))
        robot(p, X, -4)
        p.disc(4, 11, 0, 3, 4.4, STEEL)
        p.disc(4, 11, 4.4, 2.2, .1, GREEN)

    def roller(p):
        z = 16.5
        p.line((side + 1.2, 3.8, z), (side + 1.2, 9.8, z), 4, GREEN, 1.3, "butt")
        p.line((side + 1.2, 9.8, z), (side + 1.2, 10.4, z), 4, SLATE, .8, "butt")
        p.line((side + 1.2, 6.8, z - 1.6), (side + 5, 6.8, z - 4.4), 1.3, STEEL)
        p.line((side + 4.6, 6.8, z - 4.2), (side + 7, 6.6, z - 6), 2.2, WOOD)
        arm(p, (X - 5.4, .8, 11.4 + 1), (side + 6.6, 6.6, z - 5.6))
    return 1700, [layer(wall), layer(roller, top=[0, 9.6 * S])]


# --- measuring a panel ---
def measure():
    A, B, Y = -12.5, 9, 9.8

    def ground(p):
        slab(p)
        p.box(-13, 1.5, 0, 24, 11.5, 1.2, CREAM)
        robot(p, -1.5, -6.5)
        for x in (-9, -5, -1, 3, 7):
            p.line((x, 2.4, 1.2), (x, 12.2, 1.2), .5, SLATE, 1.05)
        p.line((-12.5, 5.4, 1.2), (10.4, 5.4, 1.2), .5, SLATE, 1.05)

    def tape(p):
        z = 1.7
        p.face([(A, Y - 1.5, z), (B, Y - 1.5, z), (B, Y + 1.5, z), (A, Y + 1.5, z)], "#f2c230", 1.12)
        for i in range(10):
            x = A + 1.2 + i * 2.05
            p.line((x, Y + 1.5, z), (x, Y + (-.6 if i % 2 == 0 else .5), z), .8, DARK, 1, "butt")

    def case(p):
        p.box(B - 1, Y - 2.6, 1.2, 5, 4.6, 5.4, GOLD)
        p.left(B + .2, Y + 2, 2.6, 2.6, 2.6, DARK)
        arm(p, (4.4, -5, 8.4), (B + 1, Y - 2, 7.2))

    def finger(p):
        p.line((A, Y - 1.9, 1.7), (A, Y + 1.9, 1.7), 1.8, CORAL, 1.05)
    far = (B - A - 5) * S
    edge = W - pen().at(A, Y)[0] + .6
    return 2200, [layer(ground), layer(tape, clip=[round(edge - far * .866, 2), round(edge, 2)]),
                  layer(finger, left=[far * .866, 0], top=[far * .5, 0]), layer(case)]


# --- sawing a beam ---
def saw():
    X, Y, Z = -1.5, 6.5, 6.5

    def ground(p):
        slab(p)
        robot(p, 1.5, -7)
        for x in (-10, 7):
            for y in (Y, Y + 3.4):
                p.box(x, y, 0, 1.6, 1.4, Z, SLATE)
        p.box(-14, Y, Z, 26.5, 4.8, 4.2, WOOD)
        p.left(X - .4, Y + 4.8, Z + 1.4, .9, 2.8, "#5a3b22")
        p.right(12.5, Y + 1.2, Z + 1.1, 2.4, 2, "#8a5f38")

    def blade(p):
        z = Z + 4.4
        teeth = [(X, 19 - i * .85, z + (0 if i % 2 else -1.3)) for i in range(17)]
        p.poly([p.at(*q) for q in [(X, 5.4, z + 5.4), (X, 19, z + 2.4), *teeth, (X, 5.4, z)]], p.light(STEEL, 1.12))
        p.line((X, 5.4, z + 5.2), (X, 19, z + 2.3), .7, SLATE, .8)
        p.box(X - 1, 2.4, z - .4, 2, 3.4, 6, GOLD)
        arm(p, (6.6, -4.6, 9), (X + .9, 3.4, z + 2.8))

    def dust(p, more):
        for x, y, z, r in ((X - 1, 12.4, 4.4, .8), (X + .8, 13, 2.2, .7), (X - 2.2, 12.8, .8, .8)) if more else ((X + .6, 12.2, 5.6, .7), (X - 1.4, 13, 2.8, .8), (X + 1.8, 12.6, .8, .7)):
            a, b = p.at(x, y, z)
            p.out.append(f'<circle cx="{a:.2f}" cy="{b:.2f}" r="{r}" fill="#ecc893"/>')

    def pile(p):
        a, b = p.at(X, 13, 0)
        p.out.append(f'<ellipse cx="{a:.2f}" cy="{b:.2f}" rx="4" ry="1.7" fill="#d9ae74"/>')
    d = 6
    return 900, [layer(ground), layer(pile), layer(lambda p: dust(p, 0), show=[0, .5]), layer(lambda p: dust(p, 1), show=[.5, 1]),
                 layer(blade, left=[d * .5 * .866 * S, -d * .5 * .866 * S], top=[-d * .25 * S, d * .25 * S])]


# --- a break: a cigarette, and iced tea in a tied plastic bag ---
SMOKE = [(14.6, 23.4, 1.3), (13.2, 19.8, 1.7), (14.8, 16, 2.1), (12.6, 11.8, 2.5), (14.4, 7.6, 2.9), (12, 3.8, 3.2)]


def rest():
    x, y = 0, -5

    def all_(p):
        slab(p)
        p.box(x - 8.5, y - 5, 0, 17, 9.5, 5, WOOD)
        k = K
        # Seated: the legs go forward over the edge of the crate.
        for a in (-5.4, .8):
            p.box(x + a, y + 1, 5, 4.6, 8, 3, BLUE)
            p.box(x + a, y + 6.4, 0, 4.6, 2.8, 5.2, BLUE)
        robot(p, x, y, 1.4, legs=False, rest=True)
        f = y + 6 * k
        mouth, tip = (x - 2.6, f + .2, 8.9), (x - 4.2, f + 9, 8.6)
        p.line(mouth, tip, 1.9, "#ffffff", 1)
        p.line(mouth, (x - 3, f + 2.4, 8.8), 1.9, "#e0a05a", 1)
        a, b = p.at(*tip)
        p.out.append(f'<circle cx="{a:.2f}" cy="{b:.2f}" r="1.35" fill="#ff5a36"/>')
        arm(p, (x - 7.4, y + 2, 7.6), (x - 4.4, f + 4.4, 7.2), 2.7)
        arm(p, (x + 6.6, y + 1, 9), (x + 10.4, y + 8.4, 10.4))
        tea(p, x + 9.6, y + 9.2, 8.6)

    def tea(p, x, y, z):
        a, b = p.at(x, y, z)
        out = p.out
        out.append(f'<path d="M{a + .4:.2f} {b - .5:.2f}L{a + 4:.2f} {b - 9.5:.2f}L{a + 7:.2f} {b - 10.4:.2f}" stroke="#ff7d9c" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>')
        out.append(f'<path d="M{a - 1.5:.2f} {b:.2f}C{a - 6.5:.2f} {b + 4:.2f} {a - 6.2:.2f} {b + 12.6:.2f} {a - 3.6:.2f} {b + 13:.2f}H{a + 3.6:.2f}C{a + 6.2:.2f} {b + 12.6:.2f} {a + 6.5:.2f} {b + 4:.2f} {a + 1.5:.2f} {b:.2f}Z" fill="#dcecff" opacity=".92"/>')
        out.append(f'<path d="M{a - 4.7:.2f} {b + 4.6:.2f}C{a - 5.6:.2f} {b + 9:.2f} {a - 5:.2f} {b + 12:.2f} {a - 3.4:.2f} {b + 12.1:.2f}H{a + 3.4:.2f}C{a + 5:.2f} {b + 12:.2f} {a + 5.6:.2f} {b + 9:.2f} {a + 4.7:.2f} {b + 4.6:.2f}Z" fill="#c4691f"/>')
        for dx, dy in ((-3.2, 5.4), (.6, 6.4), (-1.6, 8.6)):
            out.append(f'<rect x="{a + dx:.2f}" y="{b + dy:.2f}" width="2.5" height="2.5" rx=".5" fill="#f6cf9a"/>')
        out.append(f'<path d="M{a - 1.9:.2f} {b + .2:.2f}H{a + 1.9:.2f}" stroke="{CORAL}" stroke-width="1.7" stroke-linecap="round"/>')
    return 0, [layer(all_)]


scenes = {"dig": dig(), "build": build(), "paint": paint(), "measure": measure(), "saw": saw(), "rest": rest()}

names, table = {}, {}
for name, (period, layers) in scenes.items():
    table[name] = {"period": period, "layers": []}
    for i, l in enumerate(layers):
        save(f"crew-{name}-{i}", W, H, l["body"])
        table[name]["layers"].append({k: [round(x, 3) for x in v] if isinstance(v, list) else v for k, v in l.items() if k != "body"})
(HERE.parent / "crew-art.js").write_text(
    "// What moves in each scene of the robot, and how; art/crew.py writes this, with its pictures. See busy.js.\n"
    f"export const SIZE = {json.dumps([W, H])};\nexport const SMOKE = {json.dumps(SMOKE)};\nexport const SCENES = {{\n"
    + "".join(f"  {json.dumps(k)}: {json.dumps(v)},\n" for k, v in table.items()) + "};\n")

if sys.argv[1:2] == ["sheet"]:
    out, n = [], 6
    for r, (name, (period, layers)) in enumerate(scenes.items()):
        for c in range(n):
            t = (c + .02) / n * .5 + (c == n - 1) * .3  # of two periods, for what shows every other time
            v, v2 = ((1 - math.cos(2 * math.pi * q)) / 2 for q in (2 * t % 1, t))
            g = []
            for i, l in enumerate(layers):
                w = v2 if l.get("times") == 2 else v
                if "show" in l and not (l["show"][0] <= w < l["show"][1] + (l["show"][1] == 1)):
                    continue
                at = lambda k: l[k][0] + (l[k][1] - l[k][0]) * v if k in l else 0
                body = "".join(l["body"])
                if "clip" in l:
                    cw = at("clip")
                    g.append(f'<clipPath id="c{r}{c}{i}"><rect x="{W - cw:.2f}" y="0" width="{cw:.2f}" height="{H}"/></clipPath><g clip-path="url(#c{r}{c}{i})">{body}</g>')
                else:
                    g.append(f'<g transform="translate({at("left"):.2f} {at("top"):.2f})">{body}</g>')
            if name == "rest":
                g += [f'<circle cx="{x}" cy="{y}" r="{q}" fill="#cfd8e6" opacity="{.75 - k * .1:.2f}"/>' for k, (x, y, q) in enumerate(SMOKE) if k % 3 == c % 3]
            out.append(f'<g transform="translate({c * (W + 6) + 4} {r * (H + 6) + 4})">{"".join(g)}</g>')
    ww, hh = n * (W + 6) + 4, len(scenes) * (H + 6) + 4
    Path(sys.argv[2], "sheet.svg").write_text(f'<svg xmlns="http://www.w3.org/2000/svg" width="{ww}" height="{hh}" viewBox="0 0 {ww} {hh}"><rect width="{ww}" height="{hh}" fill="#1f2c48"/>{"".join(out)}</svg>')
