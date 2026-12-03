#!/usr/bin/env python3
"""Builds index.html of the themed portfolio prototype from the Figma export.

Usage (from the repo root):
  python3 src/build_prototype.py "/mnt/project-files/portfolio prototype idk2.svg" [--images]

The design file is too big for GitHub, so it stays outside the repo; index.html is the built site.

--images  (re)extracts the pictures embedded in the SVG to img/imageN.jpg|png (needed after the
          design's pictures change). Screen backgrounds are pre-rendered separately by
          render_bgs.js into img/bg-<screen>.jpg.

Pages are found by where their frame sits in the design (SCREENS / FRAMES below), so a new work
needs one line there plus its entry in template.html (THEMES / PROJECTS).
"""
import re, sys, json, os, base64, io

SRCDIR = os.path.dirname(os.path.abspath(__file__))
HERE = os.path.dirname(SRCDIR)   # the site (repo root): img/, hearit/, index.html
SRC = sys.argv[1]
src = open(SRC, encoding="utf-8").read()
start = src.find(">", src.find("<svg")) + 1
dstart = src.find("<defs>")
body, defs = src[start:dstart], src[dstart:src.rfind("</defs>") + 7]

# frame position in the design -> page id
SCREENS = {(0, 7748): "start", (1505, 7748): "home", (3011, 1077): "mesto", (3011, 7748): "nostalgie",
           (3011, 11972): "internet", (3011, 16037): "ostatni"}
FRAMES = {(4517, 0): "scintillation", (4517, 1077): "argon", (4517, 3179): "onboard", (4517, 4597): "hearit",
          (4518, 6644): "vzpominky", (4517, 7748): "amalgam", (4518, 8852): "homeproj", (4517, 9956): "thismight",
          (4518, 11973): "ricepaper", (4518, 13075): "nighttime", (4518, 14177): "chart", (4518, 16038): "stul", (4518, 17140): "vsesmir",
          (4518, 18242): "keramika", (4518, 19344): "zmenarna"}
PREVIEW_X = 6000   # pictures right of this are work previews (pre-rendered by render_bgs.py to img/prev-<work>.jpg)

def pos_of(t):
    m = re.search(r'transform="translate\(([\d. ]+)\)"', t)
    if not m: return None
    x, y = (m.group(1).split() + ["0"])[:2]
    return float(x), float(y)

def lookup(table, p):
    for (x, y), v in table.items():
        if p and abs(p[0] - x) < 2 and abs(p[1] - y) < 2: return v
    return None

# ---------- pictures ----------
img_ext = {}
for m in re.finditer(r'<image id="image(\d+)_[\d_]+"[^>]*?xlink:href="data:image/(\w+);base64,([^"]*)"', defs):
    n, kind, data = m.group(1), m.group(2), m.group(3)
    ext = "jpg"
    if "--images" in sys.argv:
        from PIL import Image
        im = Image.open(io.BytesIO(base64.b64decode(data)))
        if im.mode in ("RGBA", "LA", "P") and im.convert("RGBA").getextrema()[3][0] < 250: ext = "png"
        if max(im.size) > 2400: im.thumbnail((2400, 2400))
        out = os.path.join(HERE, "img", f"image{n}.{ext}")
        if ext == "png": im.save(out, optimize=True)
        else: im.convert("RGB").save(out, quality=85, optimize=True)
    else:
        ext = "png" if os.path.exists(os.path.join(HERE, "img", f"image{n}.png")) else "jpg"
    img_ext[n] = ext
defs = re.sub(r'<image id="image(\d+)_([\d_]+)"([^>]*?)xlink:href="data:[^"]*"',
              lambda m: f'<image id="image{m.group(1)}_{m.group(2)}"{m.group(3)}xlink:href="img/image{m.group(1)}.{img_ext[m.group(1)]}"', defs)
# Patterns are 1 image per shape. With a tile exactly the size of the shape, browsers bleed the next tile's
# bottom row onto the top edge (a 1px line); a tile twice the size leaves nothing to bleed.
defs = re.sub(r'(<pattern [^>]*?)width="1" height="1"', r'\1width="2" height="2"', defs)
pattern_img = {m.group(1): m.group(2) for m in re.finditer(r'<pattern id="([^"]+)"[^>]*>\s*<use [^>]*href="#image(\d+)_', defs)}

# ---------- split the design into pages ----------
tokens = re.findall(r'<g\b[^>]*>.*?</g>|<a\b[^>]*>.*?</a>|<foreignObject\b.*?</foreignObject>|<(?:rect|path|line)\b[^>]*/>', body, re.S)
pages, cur = {}, None
for t in tokens:
    if t.startswith("<g"):
        inner = re.findall(r'<foreignObject\b.*?</foreignObject>|<(?:rect|path)\b[^>]*/>', t, re.S)
        pid = lookup(SCREENS, pos_of(inner[0]))
        if not pid: raise SystemExit("unknown screen group at %s" % (pos_of(inner[0]),))
        cid = re.search(r'clip-path="url\(#([^)]+)\)"', t).group(1)
        w = float(re.search(r'width="([\d.]+)"', inner[0]).group(1)); h = float(re.search(r'height="([\d.]+)"', inner[0]).group(1))
        x, y = pos_of(inner[0])
        pages[pid] = {"frame": [x, y, w, h], "clip": cid,
                      "bg": [e for e in inner if not e.startswith("<path")], "fg": [e for e in inner if e.startswith("<path")]}
        cur = None
        continue
    if t.startswith("<rect") and float((re.search(r'\sx="([\d.]+)"', t) or [0, 0])[1]) >= PREVIEW_X:
        continue   # a work preview
    p = pos_of(t) if t.startswith("<rect") else None
    pid = lookup(FRAMES, p) if p else None
    if pid:
        w = float(re.search(r'width="([\d.]+)"', t).group(1)); h = float(re.search(r'height="([\d.]+)"', t).group(1))
        color = re.search(r'fill="(\w+)"', t).group(1)
        cur = pages[pid] = {"frame": [p[0], p[1], w, h], "color": color, "els": [t], "players": [], "links": [], "pics": []}
        continue
    if cur is None:
        raise SystemExit("element outside any page: " + t[:120])
    if 'fill="#0053D0"' in t:  # blue rectangles = audio players
        cur["players"].append([float(re.search(a + r'="([\d.]+)"', t).group(1)) for a in ("x", "y", "width", "height")])
        continue
    if t.startswith("<a"):    # a link: its box is relative to the text it belongs to (the last text drawn before it)
        href = re.search(r'href="([^"]+)"', t).group(1)
        r = re.search(r'<rect\b[^>]*/>', t).group(0)
        g = lambda a: float((re.search(r'\s' + a + r'="([-\d.]+)"', r) or [0, 0])[1])
        hosts = [i for i, e in enumerate(cur["els"]) if e.startswith("<path") and len(e) > 400][::-1]   # nearest first
        cur["links"].append({"href": href, "box": [g("x"), g("y"), g("width"), g("height")], "hosts": hosts})
        continue
    m = re.search(r'fill="url\(#([^)]+)\)"', t)
    if t.startswith("<rect") and m and m.group(1) in pattern_img:
        b = [float(re.search(r'\s' + a + r'="([\d.]+)"', t).group(1)) for a in ("x", "y", "width", "height")]
        if "rotate(90" in t: b = [b[0] - b[3], b[1], b[3], b[2]]
        n = pattern_img[m.group(1)]
        cur["pics"].append({"img": f"img/image{n}.{img_ext[n]}", "box": b})
    cur["els"].append(t)

# Links come as a box relative to their text, and the text's origin isn't in the file. Where links are
# underlined, the underlines (thin rectangles) give the origin: find the offset that puts the most link
# bottoms onto underlines. Links without a matching underline are placed by the script (see template).
UL_DROP = 14.0   # underline sits this far below the top of its 17-unit line
for pid, p in pages.items():
    if "links" not in p or not p["links"]: continue
    uls = []
    for e in p["els"]:
        if not e.startswith("<path"): continue
        for m in re.finditer(r'M([\d.]+) ([\d.]+)H([\d.]+)V([\d.]+)H[\d.]+V[\d.]+Z', e):
            x1, y1, x2, y2 = map(float, m.groups())
            if 0 < y2 - y1 < 0.8 and x2 - x1 > 0.5: uls.append((x1, y1, x2 - x1))
    if not uls: continue
    runs, run = [], []
    for l in p["links"]:     # links of one text sit next to each other in the file and share its hosts
        if run and l["hosts"] != run[-1]["hosts"]: runs.append(run); run = []
        run.append(l)
    runs.append(run)
    # underlines are split at spaces: a link starts where a segment starts and ends where one ends, on that line
    starts = lambda x, y: any(abs(ux - x) < 1.5 and abs(uy - y) < 1.5 for ux, uy, uw in uls)
    ends = lambda x, y: any(abs(ux + uw - x) < 4 and abs(uy - y) < 1.5 for ux, uy, uw in uls)
    for run in runs:
        best, score = None, 0
        for l in run:
            for ux, uy, uw in uls:
                ox, oy = ux - l["box"][0], uy - UL_DROP - l["box"][1]
                s = sum(starts(ox + k["box"][0], oy + k["box"][1] + UL_DROP) and ends(ox + k["box"][0] + k["box"][2], oy + k["box"][1] + UL_DROP) for k in run)
                if s > score: best, score = (ox, oy), s
        if best:
            for l in run: l["abs"] = [best[0] + l["box"][0], best[1] + l["box"][1], l["box"][2], l["box"][3]]

missing = (set(FRAMES.values()) | set(SCREENS.values())) - set(pages)
if missing: raise SystemExit("pages not found in the design: %s" % missing)

def vb(f): return " ".join(str(v) for v in f)

html, layout = [], {}
for pid, p in pages.items():
    x, y, w, h = p["frame"]
    if "bg" in p:
        # Backgrounds are pre-rendered pictures (img/bg-<screen>.jpg, made by render_bgs.js from the SVG frame):
        # a picture blurs and fades smoothly, the vector version is slow to blur every frame.
        if os.path.exists(os.path.join(HERE, "img", f"bg-{pid}.jpg")):
            html.append(f'<div class="layer bg" id="bg-{pid}" style="background-image:url(img/bg-{pid}.jpg)"></div>')
        else:
            html.append(f'<div class="layer bg" id="bg-{pid}"><svg viewBox="{vb(p["frame"])}" preserveAspectRatio="xMidYMid slice">'
                        f'<g clip-path="url(#{p["clip"]})">{"".join(p["bg"])}</g></svg></div>')
        # The text is drawn twice from one copy: the left half pinned to the left edge of the window and
        # the right half (the links) pinned to the right edge, so a wide window keeps the design's margins.
        split = x + 700
        if pid == "start":   # the start notice stays whole, anchored to the centre of the window
            html.append(f'<div class="layer fg out" id="fg-{pid}"><svg viewBox="{vb(p["frame"])}" preserveAspectRatio="xMidYMid meet">'
                        f'<g id="text-{pid}" clip-path="url(#{p["clip"]})">{"".join(p["fg"])}</g><g class="hots"></g></svg></div>')
            layout[pid] = {"frame": p["frame"]}
            continue
        html.append(f'<div class="layer fg out" id="fg-{pid}">'
                    f'<svg viewBox="{vb(p["frame"])}" preserveAspectRatio="xMinYMid meet"><defs>'
                    f'<clipPath id="half-l-{pid}"><rect x="{x}" y="{y}" width="{split - x}" height="{h}"/></clipPath>'
                    f'<clipPath id="half-r-{pid}"><rect x="{split}" y="{y}" width="{x + w - split}" height="{h}"/></clipPath></defs>'
                    f'<g clip-path="url(#half-l-{pid})"><g id="text-{pid}" clip-path="url(#{p["clip"]})">{"".join(p["fg"])}</g></g></svg>'
                    f'<svg viewBox="{vb(p["frame"])}" preserveAspectRatio="xMaxYMid meet">'
                    f'<use href="#text-{pid}" clip-path="url(#half-r-{pid})"/><g class="hots"></g></svg></div>')
        layout[pid] = {"frame": p["frame"]}
    else:
        els = list(p["els"])
        for l in p["links"]:   # mark the texts a link may belong to (the script picks the one it fits in)
            for hi in l["hosts"]:
                if "data-lh" not in els[hi]:
                    els[hi] = els[hi].replace("<path ", f'<path data-lh="{hi}" ', 1)
        html.append(f'<section class="proj" id="p-{pid}" data-color="{p["color"]}"><div class="frame" style="aspect-ratio:{w}/{h}">'
                    f'<svg viewBox="{vb(p["frame"])}" preserveAspectRatio="xMidYMin meet">{"".join(els)}</svg>'
                    f'<div class="over"></div></div></section>')
        big = max(p["pics"], key=lambda q: q["box"][2] * q["box"][3])["img"] if p["pics"] else None
        if os.path.exists(os.path.join(HERE, "img", f"prev-{pid}.jpg")): big = f"img/prev-{pid}.jpg"
        layout[pid] = {"frame": p["frame"], "color": p["color"], "players": p["players"], "links": p["links"], "still": big,
                       "pics": [[q["img"]] + q["box"] for q in p["pics"]]}

tpl = open(os.path.join(SRCDIR, "template.html"), encoding="utf-8").read()
hearit = open(os.path.join(HERE, "hearit", "map.svg"), encoding="utf-8").read()
hearit_data = open(os.path.join(HERE, "hearit", "data.js"), encoding="utf-8").read()
out = (tpl.replace("<!--DEFS-->", f'<svg class="defs" width="0" height="0" aria-hidden="true" xmlns:xlink="http://www.w3.org/1999/xlink">{defs}</svg>')
          .replace("<!--PAGES-->", "\n".join(html))
          .replace("<!--HEARIT_MAP-->", re.sub(r"<\?xml[^>]*\?>", "", hearit))
          .replace("/*HEARIT_DATA*/", hearit_data)
          .replace("/*HEARIT_JS*/", open(os.path.join(HERE, "hearit", "hearit.js"), encoding="utf-8").read())
          .replace("/*LAYOUT*/", "const LAYOUT = " + json.dumps(layout) + ";"))
open(os.path.join(HERE, "index.html"), "w", encoding="utf-8").write(out)
for k, v in layout.items():
    print(k, v["frame"], "still=" + str(v.get("still")), "players=%d" % len(v.get("players", [])), "links=%d" % len(v.get("links", [])))
