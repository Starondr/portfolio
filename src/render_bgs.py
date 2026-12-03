"""Pre-renders the screen backgrounds (pictures only, no text) to img/bg-<screen>.jpg.
Also renders the work previews (pictures placed right of the work frames, on the same row as the work)
to img/prev-<work>.jpg.
Usage: python3 render_bgs.py "/mnt/project-files/portfolio prototype idk2.svg"   (needs node + playwright)"""
import re, sys, os, subprocess, tempfile, json
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))   # the site (repo root)
src = open(sys.argv[1], encoding="utf-8").read()
start = src.find(">", src.find("<svg")) + 1; dstart = src.find("<defs>")
body, defs = src[start:dstart], src[dstart:src.rfind("</defs>") + 7]
SCREENS = {(0, 7748): "start", (1505, 7748): "home", (3011, 1077): "mesto", (3011, 7748): "nostalgie", (3011, 11972): "internet", (3011, 16037): "ostatni"}
WORK_ROWS = {0: "scintillation", 1077: "argon", 3179: "onboard", 4597: "hearit", 6644: "vzpominky", 7748: "amalgam", 8852: "homeproj",
             9956: "thismight", 11973: "ricepaper", 13075: "nighttime", 14177: "chart", 16038: "stul", 17140: "vsesmir", 18242: "keramika", 19344: "zmenarna"}
PREVIEW_X = 6000   # pictures right of this are work previews
pats = {m.group(1): m.group(0) for m in re.finditer(r'<pattern id="([^"]+)".*?</pattern>', defs, re.S)}
imgs = {m.group(1): m.group(0) for m in re.finditer(r'<image id="([^"]+)"[^>]*/>', defs, re.S)}
clips = {m.group(1): m.group(0) for m in re.finditer(r'<clipPath id="([^"]+)".*?</clipPath>', defs, re.S)}
jobs = []
tmp = tempfile.mkdtemp()
for g in re.findall(r'<g\b[^>]*>.*?</g>', body, re.S):
    m = re.search(r'translate\(([\d. ]+)\)', g); x, y = map(float, (m.group(1).split() + ["0"])[:2])
    name = next((v for (sx, sy), v in SCREENS.items() if abs(sx - x) < 2 and abs(sy - y) < 2), None)
    if not name: continue
    inner = re.sub(r'<path\b[^>]*/>', '', g)               # pictures only
    refs = set(re.findall(r'url\(#([^)]+)\)', inner)); d = []
    for r in refs:
        if r in pats: d.append(pats[r]); d += [imgs[i] for i in re.findall(r'href="#([^"]+)"', pats[r]) if i in imgs]
        if r in clips: d.append(clips[r])
    f = os.path.join(tmp, name + ".svg")
    open(f, "w").write(f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="{x} {y} 1466 1036" width="1466" height="1036">{inner}<defs>{"".join(d)}</defs></svg>')
    jobs.append([f, os.path.join(HERE, "img", f"bg-{name}.jpg")])
def deps(inner):
    refs = set(re.findall(r'url\(#([^)]+)\)', inner)); d = []
    for r in refs:
        if r in pats: d.append(pats[r]); d += [imgs[i] for i in re.findall(r'href="#([^"]+)"', pats[r]) if i in imgs]
        if r in clips: d.append(clips[r])
    return d
for r in re.findall(r'<rect\b[^>]*fill="url\(#[^)]+\)"[^>]*/>', body):
    g = lambda a: float((re.search(r'\s' + a + r'="([\d.]+)"', r) or [0, 0])[1])
    x, y, w, h = g("x"), g("y"), g("width"), g("height")
    if x < PREVIEW_X: continue
    name = WORK_ROWS.get(min(WORK_ROWS, key=lambda k: abs(k - y)))
    f = os.path.join(tmp, "prev-" + name + ".svg")
    open(f, "w").write(f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="{x} {y} 1466 1036" width="1466" height="1036">{r}<defs>{"".join(deps(r))}</defs></svg>')
    jobs.append([f, os.path.join(HERE, "img", f"prev-{name}.jpg")])
js = """const {chromium}=require('playwright');(async()=>{const b=await chromium.launch();
for (const [s,o] of %s){const p=await b.newPage({viewport:{width:1466,height:1036},deviceScaleFactor:1.6});
await p.goto('file://'+s);await p.waitForTimeout(1500);await p.screenshot({path:o,type:'jpeg',quality:85});await p.close();console.log('rendered',o)}
await b.close()})()""" % json.dumps(jobs)
open(os.path.join(tmp, "r.js"), "w").write(js)
subprocess.run(["node", os.path.join(tmp, "r.js")], check=True)
