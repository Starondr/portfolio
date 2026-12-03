/* =====================================================================================
   "can you hear it?" – the dynamic soundtrack page.
   The map (hearit/map.svg) shows inverted; the panel on the left drives the music.
   Sounds come from audio/hearit-sounds.js (made by make_hearit_sounds.py), loaded the
   first time the město screen or the page is visited.
   ===================================================================================== */
window.HEARIT = (function () {
  "use strict";
  // ------------------------------- settings -------------------------------
  const LAPSE = 5;                 // the dot moves 5x faster than walking pace
  const BPM = 120, BAR = 4 * 60 / BPM;   // all loops are 120 bpm and start on the beat
  const XFADE_BARS = 2;            // loops overlap and crossfade for this many bars
  const FEATHER_M = 70;            // crossfade band at zone borders, metres
  const POI_RADIUS_M = 40;
  const START_STAND = 12;          // real seconds the walk waits on the Špilberk point of interest first (1 min at 5x)
  const ZONE_PACE = { muni: 3 };   // the dot moves this much faster through these zones (shortens the loop)
  const MOVE_EQ = {                // movement only reshapes the frequencies (dB, low-pass Hz)
    stand: { low: +2, mid: -1, high: -3, lp: 9000 },
    walk:  { low: 0,  mid: +2, high: +1, lp: 16000 },
    tram:  { low: +3, mid: -4, high: -12, lp: 700 },
  };
  const WEATHER_EQ = {
    sucho: { low: 0, mid: 0, high: 0 },
    dest:  { low: +5, mid: 0, high: -8 },      // rain: lows up, highs down
    snih:  { low: -22, mid: -12, high: +2 },   // snow: most lows and mids gone
  };
  const SUN = { dawn: [390, 480], golden: [900, 965], dusk: [965, 1050] };   // Brno, late November
  const MODE_NAME = { stand: "stojí", walk: "jde", tram: "jede" };
  const PANEL = [15, 355, 465, 300], MAPBOX = [500, 169, 951, 727];       // design units inside the frame

  // ------------------------------- helpers -------------------------------
  const D = window.DS_DATA, PX = D.pxPerM, R = POI_RADIUS_M * PX, F = FEATHER_M * PX;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const slug = (n) => n.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, "-");
  const NS = "http://www.w3.org/2000/svg";
  function inside(x, y, p) { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i], [xj, yj] = p[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; }
  function edgeDist(x, y, p) { let m = 1e9; for (let i = 0; i < p.length - 1; i++) { const [ax, ay] = p[i], [bx, by] = p[i + 1];
    const dx = bx - ax, dy = by - ay, t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    m = Math.min(m, Math.hypot(x - ax - t * dx, y - ay - t * dy)); } return m; }
  function zoneWeights(x, y) {
    const w = D.zones.map((z) => { const d = edgeDist(x, y, z.pts); return smooth(-F, F, inside(x, y, z.pts) ? d : -d); });
    const s = w.reduce((a, b) => a + b, 0); if (s > 1) for (let i = 0; i < w.length; i++) w[i] /= s;
    return w;
  }
  function phase(m) { if (m < SUN.dawn[0] || m >= SUN.dusk[1]) return "noc"; if (m < SUN.dawn[1]) return "svítání"; if (m < SUN.golden[0]) return "den"; if (m < SUN.golden[1]) return "zlatá hodinka"; return "soumrak"; }
  function daylight(m) { return smooth(SUN.dawn[0], SUN.dawn[1] + 60, m) * (1 - smooth(SUN.golden[1] - 30, SUN.dusk[1], m)); }

  // ------------------------------- state -------------------------------
  const S = { tod: 720, wx: "sucho", override: "auto", mode: "walk", modeSince: 0, standTime: 0,
              dragging: false, manual: false, weights: [], poi: -1, poiDwell: 0, locked: true };
  let playEl = null, mapEl = null;
  let built = false, sec, svg, dot, halo, trailG, poiEls = [], glows = [], ui = {}, SHOW = [];
  let pos = D.start.pts.slice(), lastPos = pos.slice(), trail = null, trailMode = null, standRing = null;
  const legs = D.legs.map((l) => { const segs = []; let len = 0;
    for (let i = 0; i < l.pts.length - 1; i++) { const d = Math.hypot(l.pts[i + 1][0] - l.pts[i][0], l.pts[i + 1][1] - l.pts[i][1]); segs.push(d); len += d; }
    return { ...l, segs, len }; });
  const route = { leg: 0, along: 0, dwell: 0 };
  const SPEED = { walk: 1.4, tram: 8 };
  function pointAt(leg, a) { for (let i = 0; i < leg.segs.length; i++) { if (a <= leg.segs[i]) { const t = a / (leg.segs[i] || 1), p = leg.pts[i], q = leg.pts[i + 1]; return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]; } a -= leg.segs[i]; } return leg.pts[leg.pts.length - 1].slice(); }

  // ------------------------------- page -------------------------------
  function build() {
    built = true;
    sec = document.getElementById("p-hearit");
    const frameSvg = sec.querySelector(".frame > svg"), vb = frameSvg.viewBox.baseVal, over = sec.querySelector(".over"), playParts = [];
    // the panel and the map in the design are pictures of them: take them out, the live ones go on top
    Array.from(frameSvg.children).forEach((el, i) => {
      if (i === 0 || el.tagName === "defs") return;
      const b = el.getBBox(), x = b.x - vb.x, y = b.y - vb.y;
      const inPanel = x >= PANEL[0] - 6 && x + b.width <= PANEL[0] + PANEL[2] + 6 && y >= PANEL[1] - 6 && y + b.height <= PANEL[1] + PANEL[3] + 6;
      const isMap = el.tagName === "rect" && Math.abs(x - MAPBOX[0]) < 2 && Math.abs(y - MAPBOX[1]) < 2;
      const inMap = !isMap && x >= MAPBOX[0] && x + b.width <= MAPBOX[0] + MAPBOX[2] && y >= MAPBOX[1] && y + b.height <= MAPBOX[1] + MAPBOX[3];
      if (inMap) playParts.push(el);
      if (inPanel || isMap || inMap) el.remove();
    });
    const box = (el, b) => Object.assign(el.style, { left: b[0] / vb.width * 100 + "%", top: b[1] / vb.height * 100 + "%", width: b[2] / vb.width * 100 + "%", height: b[3] / vb.height * 100 + "%" });
    // ---- panel ----
    const panel = document.createElement("div");
    panel.className = "hi-panel"; box(panel, PANEL);
    panel.innerHTML = `
      <div class="hi-row" style="top:calc(7*var(--u))"><span>čas dne</span><span class="hi-tod">12:00</span></div>
      <div class="hi-slider" style="top:calc(26*var(--u))"><i class="hi-line"></i><i class="hi-tick"></i></div>
      <div class="hi-row" style="top:calc(76*var(--u))">
        <span class="hi-opts hi-wx"><a data-v="dest">déšť</a> / <a data-v="snih">sníh</a> / <a data-v="sucho">sucho</a></span>
        <span class="hi-opts hi-mv"><a data-v="auto">auto</a> / <a data-v="stand">stojí</a> / <a data-v="walk">jde</a> / <a data-v="tram">jede</a></span></div>
      <div class="hi-row" style="top:calc(127*var(--u))"><span>poměr zón</span></div>
      <div class="hi-row hi-z" style="top:calc(144*var(--u))"><span class="hi-zn"></span><span class="hi-zv"></span></div>
      <i class="hi-bar" style="top:calc(171*var(--u))"></i>
      <div class="hi-row hi-z" style="top:calc(178*var(--u))"><span class="hi-zn"></span><span class="hi-zv"></span></div>
      <i class="hi-bar" style="top:calc(206*var(--u))"></i>
      <div class="hi-row" style="top:calc(229*var(--u))"><span>body zájmu</span><span class="hi-poi">žádný</span></div>
      <div class="hi-row" style="top:calc(280*var(--u))"><span class="hi-mode">jde</span><span class="hi-time">0s</span></div>`;
    over.appendChild(panel);
    ui = { tod: panel.querySelector(".hi-tod"), slider: panel.querySelector(".hi-slider"), tick: panel.querySelector(".hi-tick"),
           wx: panel.querySelectorAll(".hi-wx a"), mv: panel.querySelectorAll(".hi-mv a"), zn: panel.querySelectorAll(".hi-zn"),
           zv: panel.querySelectorAll(".hi-zv"), bars: panel.querySelectorAll(".hi-bar"), poi: panel.querySelector(".hi-poi"),
           mode: panel.querySelector(".hi-mode"), time: panel.querySelector(".hi-time") };
    panel.querySelector(".hi-wx").addEventListener("click", (e) => { const v = e.target.dataset.v; if (v) { S.wx = v; showOpts(); } });
    panel.querySelector(".hi-mv").addEventListener("click", (e) => { const v = e.target.dataset.v; if (v) { S.override = v; showOpts(); } });
    const setTod = (e) => { const r = ui.slider.getBoundingClientRect(); S.tod = Math.round(clamp((e.clientX - r.left) / r.width, 0, 1) * 1439); showTod(); };
    ui.slider.addEventListener("pointerdown", (e) => { ui.slider.setPointerCapture(e.pointerId); setTod(e); ui.slider.onpointermove = setTod; });
    ui.slider.addEventListener("pointerup", () => { ui.slider.onpointermove = null; });
    showOpts(); showTod();

    // ---- map ----
    const mapBox = document.createElement("div");
    mapBox.className = "hi-map"; box(mapBox, MAPBOX);
    svg = document.querySelector("#hearit-src svg").cloneNode(true);
    svg.removeAttribute("width"); svg.removeAttribute("height");
    svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
    mapBox.appendChild(svg); over.appendChild(mapBox); mapEl = mapBox;
    // ---- "přehrát ukázku": the design's button over the blurred map; a click unblurs it and starts the demo ----
    playEl = document.createElement("div");
    playEl.className = "hi-play"; box(playEl, [0, 0, vb.width, vb.height]);
    const ps = document.createElementNS(NS, "svg");
    ps.setAttribute("viewBox", [vb.x, vb.y, vb.width, vb.height].join(" "));
    const hit = document.createElementNS(NS, "rect");
    Object.entries({ x: vb.x + MAPBOX[0], y: vb.y + MAPBOX[1], width: MAPBOX[2], height: MAPBOX[3], fill: "transparent", class: "hi-hit" }).forEach(([k, v]) => hit.setAttribute(k, v));
    ps.appendChild(hit);
    const label = document.createElementNS(NS, "g"); label.setAttribute("class", "hi-label");
    playParts.forEach((e) => label.appendChild(e)); ps.appendChild(label);
    playEl.appendChild(ps); over.appendChild(playEl);
    hit.addEventListener("click", play);
    SHOW = D.zones.map((z, i) => (SOUNDS()[slug(z.name) + "-day"] || SOUNDS()[slug(z.name) + "-night"]) ? i : -1).filter((i) => i >= 0);
    const pts = SHOW.flatMap((i) => D.zones[i].pts).concat(D.legs.flatMap((l) => l.pts));
    // the map spans all the zones (not only the ones with sound yet) and fades out along their outline,
    // so the edge of the map follows the city's zones instead of a circle
    const all = D.zones.flatMap((z) => z.pts).concat(pts);
    const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]), m = 30;
    const VB = [Math.min(...xs) - m, Math.min(...ys) - m, Math.max(...xs) - Math.min(...xs) + 2 * m, Math.max(...ys) - Math.min(...ys) + 2 * m];
    svg.setAttribute("viewBox", VB.join(" "));
    D.zones.forEach((z, i) => { if (!SHOW.includes(i)) { const e = svg.querySelector("#zone-" + i); if (e) e.setAttribute("opacity", 0.75); } });
    const sp = svg.querySelector("#pois"); if (sp) sp.setAttribute("display", "none");
    const el = (tag, attrs, parent) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); (parent || svg).appendChild(e); return e; };
    const glowG = el("g", { style: "mix-blend-mode:multiply", "pointer-events": "none" });
    svg.insertBefore(glowG, svg.querySelector("#zone-outlines"));
    glows = D.zones.map((z) => el("path", { d: "M" + z.pts.map((p) => p.join(" ")).join("L") + "Z", fill: "#e0663a", opacity: 0, filter: "url(#feather)" }, glowG));
    trailG = el("g", { fill: "none", stroke: "#e0663a", "stroke-linecap": "round", "pointer-events": "none" });
    const poiG = el("g", {});
    poiEls = D.pois.map((p, i) => { const g = el("g", {}, poiG), [x, y] = p.pts;
      if (!SOUNDS()["poi-" + (i + 1)]) g.setAttribute("display", "none");
      const t = el("text", { x: x + R + 2, y: y - R + 2, "font-size": 10, "font-family": "Inter, Helvetica, Arial, sans-serif", fill: "#e0663a", "pointer-events": "none" }, g); t.textContent = i + 1;
      return { ring: el("circle", { cx: x, cy: y, r: R, fill: "none", stroke: "#e0663a", "stroke-width": 1.2 }, g) }; });
    halo = el("circle", { r: 11, fill: "none", stroke: "#e0663a", "stroke-width": 1.5, opacity: 0, "pointer-events": "none" });
    dot = el("circle", { r: 5.5, fill: "#111", stroke: "#fff", "stroke-width": 2, style: "cursor:grab;touch-action:none" });
    // drag the dot: always walking while dragged, standing once dropped
    const svgPt = (e) => { const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY; return p.matrixTransform(svg.getScreenCTM().inverse()); };
    dot.addEventListener("pointerdown", (e) => { e.preventDefault(); S.dragging = true; S.manual = true; dot.setPointerCapture(e.pointerId); dot.style.cursor = "grabbing"; wake(); });
    dot.addEventListener("pointermove", (e) => { if (S.dragging) { const p = svgPt(e); pos = [p.x, p.y]; } });
    const drop = () => { S.dragging = false; dot.style.cursor = "grab"; };
    dot.addEventListener("pointerup", drop); dot.addEventListener("pointercancel", drop);
    sec.addEventListener("pointerdown", wake, true);
    // organic edge: a soft mask made of the zones themselves, a little grown, blurred
    const defs = svg.querySelector("defs") || svg.insertBefore(document.createElementNS(NS, "defs"), svg.firstChild);
    const mk = (tag, attrs, parent) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); parent.appendChild(e); return e; };
    const blur = mk("filter", { id: "hi-edge-blur", x: "-30%", y: "-30%", width: "160%", height: "160%" }, defs);
    mk("feGaussianBlur", { stdDeviation: 26 }, blur);
    const mask = mk("mask", { id: "hi-edge", maskUnits: "userSpaceOnUse", x: VB[0] - 200, y: VB[1] - 200, width: VB[2] + 400, height: VB[3] + 400 }, defs);
    const mg = mk("g", { fill: "#fff", stroke: "#fff", "stroke-width": 46, "stroke-linejoin": "round", filter: "url(#hi-edge-blur)" }, mask);
    D.zones.forEach((z) => mk("path", { d: "M" + z.pts.map((p) => p.join(" ")).join("L") + "Z" }, mg));
    const keep = [defs, trailG, poiG, halo, dot];
    const wrap = document.createElementNS(NS, "g"); wrap.setAttribute("mask", "url(#hi-edge)");
    Array.from(svg.children).filter((c) => !keep.includes(c)).forEach((c) => wrap.appendChild(c));
    svg.insertBefore(wrap, defs.nextSibling);
  }
  function showOpts() {
    ui.wx.forEach((a) => a.classList.toggle("on", a.dataset.v === S.wx));
    ui.mv.forEach((a) => a.classList.toggle("on", a.dataset.v === S.override));
  }
  function showTod() {
    const h = Math.floor(S.tod / 60), m = S.tod % 60;
    ui.tod.textContent = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
    ui.tick.style.left = (S.tod / 1439 * 100) + "%";
  }

  // ------------------------------- route + trail -------------------------------
  function restartRoute() {
    route.leg = 0; route.along = 0; route.dwell = 0;   // the dot sets off straight away S.manual = false; S.dragging = false;
    pos = D.start.pts.slice(); lastPos = pos.slice(); trail = null; trailMode = null; standRing = null;
    if (trailG) trailG.innerHTML = "";
  }
  function stepRoute(dt) {
    if (S.manual) return null;
    if (route.dwell > 0) { route.dwell -= dt; return "stand"; }
    let leg = legs[route.leg];
    if (route.along >= leg.len) {
      route.dwell = leg.dwell; route.leg++; route.along = 0;
      if (route.leg >= legs.length) {     // back at the start: the walk begins again, the old trail fades
        route.leg = 0; const old = trailG.querySelectorAll("*"); old.forEach((e) => { e.style.transition = "opacity 3s"; e.style.opacity = 0; });
        setTimeout(() => old.forEach((e) => e.remove()), 3200); trail = null; trailMode = null;
        route.dwell = START_STAND; return "stand";
      }
      if (route.dwell > 0) return "stand";
      leg = legs[route.leg];
    }
    const pace = 1 + D.zones.reduce((a, z, i) => a + ((ZONE_PACE[slug(z.name)] || 1) - 1) * (S.weights[i] || 0), 0);
    route.along = Math.min(leg.len, route.along + SPEED[leg.mode] * PX * LAPSE * pace * dt);
    pos = pointAt(leg, route.along); return leg.mode;
  }
  function drawTrail(mode) {
    const el = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); trailG.appendChild(e); return e; };
    if (mode === "stand") { if (!standRing) standRing = el("circle", { cx: pos[0], cy: pos[1], r: 1, "stroke-width": 0.7, opacity: 0.55 }); trailMode = null; return; }
    standRing = null;
    if (mode !== trailMode) { trail = el("polyline", { points: lastPos.join(","), "stroke-width": mode === "tram" ? 1.4 : 2.6, "stroke-dasharray": mode === "tram" ? "2 4" : "none", opacity: 0.85 }); trailMode = mode; }
    trail.setAttribute("points", trail.getAttribute("points") + " " + pos[0].toFixed(1) + "," + pos[1].toFixed(1));
  }

  // ------------------------------- audio -------------------------------
  const SOUNDS = () => window.DS_SOUNDS || {};
  let ctx = null, A = null, loading = null, running = false, raf = 0, last = 0, timer = 0;
  function preload() {
    if (loading) return loading;
    loading = new Promise((res) => {
      if (window.DS_SOUNDS) return res();
      const s = document.createElement("script"); s.src = "audio/hearit-sounds.js"; s.onload = res; s.onerror = res; document.head.appendChild(s);
    });
    return loading;
  }
  function wake() { if (ctx && ctx.state === "suspended" && running) ctx.resume(); }
  const set = (p, v, tau = 0.6) => p.setTargetAtTime(v, ctx.currentTime, tau);
  const gainNode = (v, dest) => { const g = ctx.createGain(); g.gain.value = v; if (dest) g.connect(dest); return g; };
  const filt = (type, f, q, dest) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; if (q != null) b.Q.value = q; if (dest) b.connect(dest); return b; };
  function impulse(sec) { const b = ctx.createBuffer(2, ctx.sampleRate * sec, ctx.sampleRate); for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3.2); } return b; }
  const CURVE_IN = new Float32Array(64).map((_, i) => Math.sin(i / 63 * Math.PI / 2));
  const CURVE_OUT = new Float32Array(64).map((_, i) => Math.cos(i / 63 * Math.PI / 2));

  // A loop that never jumps: shortly before the file ends, the next copy starts on a bar line of the
  // shared 120 bpm grid and the two crossfade (equal power) over XFADE_BARS bars.
  function Looper(buf, dest, rate = 1) {
    const bar = BAR / rate, xf = XFADE_BARS * bar, len = buf.duration / rate;
    const period = Math.max(bar, Math.floor((len - xf) / bar) * bar);
    let next = A.t0, prev = null;
    function spawn(at) {
      const s = ctx.createBufferSource(), g = ctx.createGain();
      s.buffer = buf; s.playbackRate.value = rate; s.connect(g); g.connect(dest);
      if (prev) { g.gain.value = 0; g.gain.setValueCurveAtTime(CURVE_IN, at, xf);
                  prev.g.gain.setValueCurveAtTime(CURVE_OUT, at, xf); prev.s.stop(at + xf + 0.05); }
      s.start(at); prev = { s, g };
    }
    return { tick(t) { while (next < t + 2) { spawn(next); next += period; } }, stop() { if (prev) try { prev.s.stop(); } catch (e) {} } };
  }

  async function startAudio() {
    await preload();
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    const names = []; D.zones.forEach((z) => names.push(slug(z.name) + "-day", slug(z.name) + "-night")); D.pois.forEach((p, i) => names.push("poi-" + (i + 1)));
    const bufs = {};
    await Promise.all(names.filter((n) => SOUNDS()[n]).map(async (n) => {
      try { const r = await fetch(SOUNDS()[n]); bufs[n] = await ctx.decodeAudioData(await r.arrayBuffer()); } catch (e) { console.warn("hearit: could not decode", n, e); }
    }));
    A = { t0: ctx.currentTime + 0.2, loops: [] };
    A.master = gainNode(0); const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -18; comp.ratio.value = 3;
    A.master.connect(comp); comp.connect(ctx.destination);
    A.lp = filt("lowpass", 16000, 0.5, A.master);
    A.hi = filt("highshelf", 4000, null, A.lp); A.mid = filt("peaking", 1000, 0.8, A.hi); A.low = filt("lowshelf", 200, null, A.mid);
    A.bus = gainNode(1, A.low); A.verbSend = gainNode(0.3); A.bus.connect(A.verbSend);
    const verb = ctx.createConvolver(); verb.buffer = impulse(5); A.verbSend.connect(verb); verb.connect(A.low);
    A.zones = D.zones.map((z) => {
      const out = gainNode(0, A.bus), day = gainNode(0, out), night = gainNode(0, out);
      const bd = bufs[slug(z.name) + "-day"], bn = bufs[slug(z.name) + "-night"];
      if (!bd && !bn) return null;
      A.loops.push(Looper(bd || bn, day));
      if (bn) A.loops.push(Looper(bn, night));
      else A.loops.push(Looper(bd, filt("lowpass", 1100, 0.5, night), 0.89));   // stand-in night: slower, darker
      return { out, day, night };
    });
    A.pois = D.pois.map((p, i) => { const b = bufs["poi-" + (i + 1)]; if (!b) return null; const g = gainNode(0, A.bus); A.loops.push(Looper(b, g)); return { g, near: 0 }; });
    A.loops.forEach((l) => l.tick(ctx.currentTime));
    timer = setInterval(schedule, 100);
  }
  function schedule() {
    if (!A || !running) return;
    const t = ctx.currentTime, light = daylight(S.tod), mv = MOVE_EQ[S.mode], we = WEATHER_EQ[S.wx];
    A.loops.forEach((l) => l.tick(t));
    const bloom = smooth(0, 20, S.standTime);
    set(A.master.gain, S.locked ? 0 : S.mode === "tram" ? 1.2 : 1.5, S.locked ? 0.3 : 1);
    set(A.low.gain, mv.low + we.low, 1.2); set(A.mid.gain, mv.mid + we.mid, 1.2);
    set(A.hi.gain, mv.high + we.high - 4 * (1 - light), 1.2); set(A.lp.frequency, mv.lp, 0.8);
    set(A.verbSend.gain, 0.3 + 0.25 * (1 - light) + (S.wx === "dest" ? 0.15 : 0) + (S.wx === "snih" ? 0.25 : 0) + 0.2 * bloom, 1.5);
    A.zones.forEach((Z, i) => { if (!Z) return; set(Z.out.gain, S.weights[i] || 0, 0.8); set(Z.day.gain, light, 2); set(Z.night.gain, 1 - light, 2); });
    A.pois.forEach((P, i) => { if (!P) return; set(P.g.gain, i === S.poi ? 0.25 + 0.75 * smooth(0, 8, S.poiDwell) : P.near * 0.2, i === S.poi ? 0.8 : 1.5); });
  }

  // ------------------------------- frame loop -------------------------------
  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    let m = S.locked ? "stand" : stepRoute(dt);
    if (S.locked) S.modeSince = now;
    else if (S.dragging) m = "walk"; else if (S.manual) m = "stand";
    if (S.override !== "auto") m = S.override;
    if (m !== S.mode) { S.mode = m; S.modeSince = now; }
    S.standTime = m === "stand" ? S.standTime + dt : 0;
    const w = zoneWeights(pos[0], pos[1]); S.weights = w;
    let best = -1, bd = 1e9;
    D.pois.forEach((p, i) => { if (!SOUNDS()["poi-" + (i + 1)]) return; const d = Math.hypot(p.pts[0] - pos[0], p.pts[1] - pos[1]);
      if (A && A.pois[i]) A.pois[i].near = smooth(R * 2.5, R, d); if (d < R && d < bd) { bd = d; best = i; } });
    if (best !== S.poi) { S.poi = best; S.poiDwell = 0; }
    if (best >= 0) S.poiDwell += dt * (m === "stand" ? 1 : 0.5);
    if (Math.hypot(pos[0] - lastPos[0], pos[1] - lastPos[1]) > 0.8 || m === "stand") { drawTrail(m); lastPos = pos.slice(); }
    if (standRing) standRing.setAttribute("r", (1.5 + Math.min(14, S.standTime * 0.8)).toFixed(1));
    dot.setAttribute("cx", pos[0]); dot.setAttribute("cy", pos[1]);
    halo.setAttribute("cx", pos[0]); halo.setAttribute("cy", pos[1]); halo.setAttribute("opacity", best >= 0 ? 0.9 : 0);
    glows.forEach((g, i) => g.setAttribute("opacity", SHOW.includes(i) ? (w[i] * 0.5).toFixed(3) : 0));
    // panel
    const top = SHOW.map((i) => [w[i], D.zones[i].name]).sort((a, b) => b[0] - a[0]).slice(0, 2);
    top.forEach(([v, n], k) => { ui.zn[k].textContent = n; ui.zv[k].textContent = Math.round(v * 100) + "%"; ui.bars[k].style.width = (v * 100).toFixed(1) + "%"; });
    ui.poi.textContent = best >= 0 ? D.zones[zoneAt(D.pois[best].pts)].name : "žádný";
    ui.mode.textContent = (A || S.locked) ? MODE_NAME[m] : "načítám zvuk…";
    ui.time.textContent = Math.floor((now - S.modeSince) / 1000) + "s";
  }
  const zoneAt = (p) => { const w = zoneWeights(p[0], p[1]); return w.indexOf(Math.max(...w)); };

  // ------------------------------- entering / leaving the page -------------------------------
  // entering shows the map blurred under "přehrát ukázku"; nothing moves or sounds until it is clicked
  async function enter() {
    if (!built) { await preload(); build(); }
    preload();
    restartRoute(); S.override = "auto"; showOpts(); lock(true);
    running = true; last = performance.now(); S.modeSince = last;
    cancelAnimationFrame(raf); raf = requestAnimationFrame(frame);
  }
  function lock(on) {
    S.locked = on;
    mapEl.classList.toggle("locked", on); playEl.classList.toggle("gone", !on);
  }
  async function play() {
    if (!S.locked) return;
    restartRoute(); lock(false); S.modeSince = performance.now();
    if (!A) await startAudio(); else if (ctx.state === "suspended") ctx.resume().catch(() => {});
    if (running) set(A.master.gain, 1.5, 0.8);
  }
  function leave() {
    if (!running) return;
    running = false; cancelAnimationFrame(raf);
    if (A) { set(A.master.gain, 0, 0.3); setTimeout(() => { if (!running) ctx.suspend(); }, 1500); }
  }
  return { enter, leave, preload };
})();
