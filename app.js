/* Harsh & Aayushi · wedding invitation
   1. the peacock doors, 2. one-scene-per-swipe navigation, 3. the scratch-to-reveal plaques.
   Without JS (or if this file never arrives) the doors stay open, the plaques show their text and the
   page scrolls normally; see styles.css and the inline fallback in index.html. */
(function () {
  "use strict";

  var doc = document;
  var root = doc.documentElement;
  if (!root.classList.contains("js")) return;   // the inline fallback already switched to the no-JS page

  var story = doc.getElementById("story");
  var scenes = [].slice.call(doc.querySelectorAll(".scene"));
  var railBtns = [].slice.call(doc.querySelectorAll(".rail button"));
  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ?debug=1 outlines every line and fades the foils, ?debug=2 removes the foils, ?debug=3 does both
  var debug = /[?&]debug=(\d)/.exec(location.search);
  var level = debug ? +debug[1] : 0;
  if (level & 1) root.classList.add("debug");
  if (level & 2) root.classList.add("debug-text");

  // the foil hint is drawn in the ornate font, so wait for it (but never for long)
  var fontReady = new Promise(function (resolve) {
    setTimeout(resolve, 2500);
    if (doc.fonts && doc.fonts.load) doc.fonts.load('700 20px "HA Ornate"').then(resolve, resolve);
    else resolve();
  });

  var current = -1;
  var opened = false;
  root.classList.add("journey");     // scenes stack up; the camera walks from one to the next (see journey.css)

  function go(i) { travel(i); }

  /* ---------- scratch-to-reveal foils ---------- */

  var foils = [];         // by scene index
  var GRID = 48;          // progress is sampled on a grid 48 cells wide
  var CLEAR_AT = 0.55;    // share of the card that must be scratched away

  function Foil(el) {
    var self = this;
    this.el = el;
    this.scene = el.closest(".scene");
    this.canvas = el.querySelector("canvas");
    this.ctx = this.canvas.getContext("2d");
    this.state = "loading";
    this.touched = false;
    this.moves = 0;

    this.revealBtn = this.scene.querySelector(".reveal");

    this.img = new Image();
    this.img.onload = function () {
      fontReady.then(function () {
        if (self.state !== "loading") return;    // already revealed with the button
        self.paint();
        self.mask = self.alphaGrid(self.img);
        self.state = "ready";
        el.classList.add("is-ready");
        self.scene.classList.add("foil-ready");
        self.bind();
      });
    };
    this.img.onerror = function () { self.finish(false); };   // no foil: just show the details
    this.img.src = el.dataset.src;
  }

  Foil.prototype.size = function () {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    return {
      w: Math.max(2, Math.round(this.el.offsetWidth * dpr)),
      h: Math.max(2, Math.round(this.el.offsetHeight * dpr))
    };
  };

  // the cover art, engraved with "scratch to reveal" between two small diamonds
  Foil.prototype.paint = function () {
    var c = this.canvas;
    var ctx = this.ctx;
    var s = this.size();
    var txt = "scratch to reveal";
    var light = this.el.dataset.ink === "light";
    var y = s.h * parseFloat(this.el.dataset.hint);
    c.width = s.w;
    c.height = s.h;
    ctx.drawImage(this.img, 0, 0, s.w, s.h);

    ctx.save();
    ctx.globalCompositeOperation = "source-atop";       // stay inside the plaque shape
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = '700 100px "HA Ornate", Georgia, serif';
    var unit = ctx.measureText(txt).width / 100;        // text width per px of font size
    var fs = Math.min(s.h * 0.15, (s.w * 0.7) / (unit + 1.8));
    ctx.font = "700 " + fs.toFixed(1) + 'px "HA Ornate", Georgia, serif';
    // a soft halo first, so the words stay readable on busy patterns
    ctx.lineJoin = "round";
    ctx.lineWidth = fs * 0.32;
    ctx.strokeStyle = light ? "rgba(48,8,14,.38)" : "rgba(255,244,214,.55)";
    ctx.shadowColor = ctx.strokeStyle;
    ctx.shadowBlur = fs * 0.35;
    ctx.strokeText(txt, s.w / 2, y);
    ctx.fillStyle = light ? "rgba(255,248,230,.86)" : "rgba(66,34,10,.74)";
    ctx.shadowColor = light ? "rgba(40,6,10,.55)" : "rgba(255,246,220,.7)";
    ctx.shadowOffsetY = Math.max(1, fs * 0.06);
    ctx.shadowBlur = fs * 0.08;
    ctx.fillText(txt, s.w / 2, y);
    var half = (unit * fs) / 2;
    var d = fs * 0.22;
    [-1, 1].forEach(function (side) {
      var cx = s.w / 2 + side * (half + fs * 0.62);
      ctx.beginPath();
      ctx.moveTo(cx, y - d);
      ctx.lineTo(cx + d * 0.75, y);
      ctx.lineTo(cx, y + d);
      ctx.lineTo(cx - d * 0.75, y);
      ctx.closePath();
      ctx.fill();
    });
    ctx.restore();
  };

  // follow size changes until the guest starts scratching (after that CSS scales the canvas)
  Foil.prototype.resize = function () {
    if (this.state !== "ready" || this.touched) return;
    if (Math.abs(this.size().w - this.canvas.width) > 8) this.paint();
  };

  Foil.prototype.alphaGrid = function (src) {
    var gw = GRID;
    // fixed on first use, so every later sample lines up cell for cell with the starting mask
    var gh = this.gh || (this.gh = Math.max(8, Math.round(gw * this.el.offsetHeight / Math.max(1, this.el.offsetWidth))));
    var t = this.grid || (this.grid = doc.createElement("canvas"));
    t.width = gw;
    t.height = gh;
    var g = this.gctx || (this.gctx = t.getContext("2d", { willReadFrequently: true }));
    g.clearRect(0, 0, gw, gh);
    g.drawImage(src, 0, 0, gw, gh);
    var px = g.getImageData(0, 0, gw, gh).data;
    var a = new Uint8Array(gw * gh);
    for (var i = 0; i < a.length; i++) a[i] = px[i * 4 + 3];
    return a;
  };

  // share of the originally opaque cells that are now mostly clear
  Foil.prototype.progress = function () {
    var now = this.alphaGrid(this.canvas);
    var total = 0;
    var clear = 0;
    for (var i = 0; i < now.length && i < this.mask.length; i++) {
      if (this.mask[i] < 128) continue;
      total++;
      if (now[i] < 110) clear++;
    }
    return total ? clear / total : 1;
  };

  Foil.prototype.bind = function () {
    var self = this;
    var c = this.canvas;
    var drawing = false;
    var pid = null;         // the finger doing the scratching
    var last = null;
    var pending = false;
    var r = 0;

    function at(e) {
      var b = c.getBoundingClientRect();
      return { x: (e.clientX - b.left) / b.width * c.width, y: (e.clientY - b.top) / b.height * c.height };
    }

    function stroke(a, b) {
      var ctx = self.ctx;
      ctx.save();
      ctx.globalCompositeOperation = "destination-out";
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.lineWidth = r * 2;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x + 0.01, b.y);
      ctx.stroke();
      ctx.restore();
    }

    function check() {
      if (pending || self.state !== "ready") return;
      pending = true;
      requestAnimationFrame(function () {
        pending = false;
        if (self.state === "ready" && self.progress() >= CLEAR_AT) self.finish(true);
      });
    }

    function down(e) {
      if (self.state !== "ready" || (e.button != null && e.button > 0)) return;
      // a second finger is ignored while the first is still down (it holds the pointer capture);
      // without that check a lost pointerup could leave the card refusing every later touch
      if (drawing && e.pointerId !== pid && c.hasPointerCapture && c.hasPointerCapture(pid)) return;
      drawing = true;
      pid = e.pointerId;
      if (!self.touched) {
        self.touched = true;
        self.el.classList.add("is-touched");
      }
      // a fingertip-sized brush: 9% of the painting's width, in canvas pixels
      var card = c.getBoundingClientRect();
      var frame = self.el.parentNode.getBoundingClientRect();
      r = frame.width * 0.045 * (c.width / Math.max(1, card.width));
      last = at(e);
      stroke(last, last);
      if (e.pointerId != null && c.setPointerCapture) {
        try { c.setPointerCapture(e.pointerId); } catch (err) { /* not capturable */ }
      }
      if (e.preventDefault) e.preventDefault();
    }

    function move(e) {
      if (!drawing || e.pointerId !== pid) return;
      var list = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
      if (!list.length) list = [e];
      for (var i = 0; i < list.length; i++) {
        var p = at(list[i]);
        stroke(last, p);
        last = p;
      }
      if (++self.moves % 5 === 0) check();
      if (e.preventDefault) e.preventDefault();
    }

    function up(e) {
      if (!drawing || (e && e.pointerId !== pid)) return;
      drawing = false;
      check();
    }

    if (window.PointerEvent) {
      c.addEventListener("pointerdown", down);
      c.addEventListener("pointermove", move);
      c.addEventListener("pointerup", up);
      c.addEventListener("pointercancel", up);
      // touch-action: none already keeps the page still; this backs it up on older iOS
      c.addEventListener("touchmove", function (e) {
        if (self.state === "ready" && e.cancelable) e.preventDefault();
      }, { passive: false });
    } else {
      c.addEventListener("mousedown", down);
      window.addEventListener("mousemove", move);
      window.addEventListener("mouseup", up);
      c.addEventListener("touchstart", function (e) { e.preventDefault(); down(e.touches[0]); }, { passive: false });
      c.addEventListener("touchmove", function (e) { e.preventDefault(); move(e.touches[0]); }, { passive: false });
      c.addEventListener("touchend", up);
    }
  };

  Foil.prototype.finish = function (celebrate) {
    if (this.state === "done") return;
    this.state = "done";
    var el = this.el;
    el.classList.add("is-cleared");
    this.scene.classList.add("foil-done");
    if (this.revealBtn) {
      if (doc.activeElement === this.revealBtn) this.scene.focus({ preventScroll: true });
      this.revealBtn.hidden = true;
    }
    if (celebrate && !reduce) petals(el);
    setTimeout(function () { el.hidden = true; }, 1000);
  };

  // a small burst of rose and marigold petals from the cleared card
  function petals(foil) {
    if (!foil.animate) return;
    var colors = ["#f7b9c6", "#f2a24f", "#e5728b", "#ffd27a", "#d84e6b", "#fff1d6"];
    var stage = foil.parentNode;
    var fw = stage.offsetWidth;
    var left = parseFloat(foil.style.left);
    var width = parseFloat(foil.style.width);
    var cy = parseFloat(foil.style.top) + parseFloat(foil.style.height) * 0.55;
    for (var i = 0; i < 18; i++) {
      var p = doc.createElement("i");
      p.className = "petal";
      p.style.left = left + width * (0.15 + Math.random() * 0.7) + "%";
      p.style.top = cy + "%";
      p.style.background = colors[i % colors.length];
      stage.appendChild(p);
      var ang = Math.random() * Math.PI * 2;
      var dist = (0.06 + Math.random() * 0.14) * fw;
      var dx = Math.cos(ang) * dist;
      var dy = Math.sin(ang) * dist * 0.5 + fw * (0.14 + Math.random() * 0.16);
      var spin = Math.random() * 600 - 300;
      var anim = p.animate([
        { transform: "translate(0,0) rotate(0deg) scale(.5)", opacity: 0 },
        { transform: "translate(" + (dx * 0.4).toFixed(1) + "px," + (-fw * 0.05).toFixed(1) + "px) rotate(" + (spin * 0.3).toFixed(0) + "deg) scale(1)", opacity: 1, offset: 0.22 },
        { transform: "translate(" + dx.toFixed(1) + "px," + dy.toFixed(1) + "px) rotate(" + spin.toFixed(0) + "deg) scale(.85)", opacity: 0 }
      ], {
        duration: 1400 + Math.random() * 700,
        delay: Math.random() * 140,
        easing: "cubic-bezier(.25,.6,.35,1)",
        fill: "both"
      });
      anim.onfinish = (function (node) { return function () { node.remove(); }; })(p);
    }
  }

  /* ---------- scene activation, rail, pre-warming the next scene ---------- */

  function warm(i) {
    var s = scenes[i];
    if (!s || s.dataset.warm) return;
    s.dataset.warm = "1";
    // lazy images in a scroll container only start once visible, so start them a scene early
    [].forEach.call(s.querySelectorAll('img[loading="lazy"]'), function (img) { img.loading = "eager"; });
    var el = s.querySelector(".foil");
    if (el) foils[i] = new Foil(el);
  }

  var warmTimer;
  function activate(i) {
    if (i === current || i < 0) return;
    current = i;
    scenes.forEach(function (s, n) { s.classList.toggle("is-active", n === i); });
    railBtns.forEach(function (b, n) {
      if (n === i) b.setAttribute("aria-current", "true");
      else b.removeAttribute("aria-current");
    });
    if (i !== 1) root.classList.remove("show-hint");
  }

  // fetch this scene and the next once the walk has arrived, not for every scene a long jump flies past
  function settleWarm(i) {
    clearTimeout(warmTimer);
    warm(i);
    warmTimer = setTimeout(function () { if (opened) warm(i + 1); }, 300);
  }

  /* ---------- the journey: each swipe walks the camera on to the next spot in the resort ----------
     The scenes are stacked. A walk between scenes a < b is one function of progress p (0 = at a,
     1 = at b), so walking back is the same film run backwards and a finger can scrub it:
       a zooms in towards its vanishing point v and fades, b grows into place from its own v,
       the light of the destination blooms where they meet, and petals stream past the camera. */

  // v: the point of the painting the camera walks towards (share of its width, height);
  // glow: the light of the place (r g b); fx: petal colours; place: the signpost on the way there
  var SPOTS = {
    doors:      { v: [0.68, 0.15], glow: "255 226 160", fx: ["#f2a24f", "#ffd27a", "#fff1d6", "#e5728b"], place: "The Ganesha garden" },
    invitation: { v: [0.513, 0.5], glow: "255 240 214", fx: ["#f7b9c6", "#f2a24f", "#fff1d6", "#ffd27a"], place: "The welcome pavilion" },
    haldi:      { v: [0.45, 0.43], glow: "255 214 96",  fx: ["#ffc93c", "#f59e1b", "#ffe48a", "#fff3c4"], place: "The marigold courtyard" },
    carnival:   { v: [0.5, 0.45],  glow: "255 178 150", fx: ["#f7b9c6", "#ffd27a", "#f4a6a0", "#fff1d6"], place: "The lantern garden" },
    sangeet:    { v: [0.52, 0.45], glow: "196 160 255", fx: ["#c58cff", "#ff7fc8", "#ffd86b", "#8fd3ff"], place: "The starlit stage" },
    vows:       { v: [0.5, 0.44],  glow: "255 196 160", fx: ["#f7b9c6", "#ffcf9e", "#ffd27a", "#fff1d6"], place: "The sunset mandap" },
    baraat:     { v: [0.5, 0.36],  glow: "255 204 120", fx: ["#ffd27a", "#ff9f43", "#ff5e7a", "#fff1d6"], place: "The grand gateway" },
    varmala:    { v: [0.5, 0.33],  glow: "255 222 170", fx: ["#d7263d", "#ff4d6d", "#fff1d6", "#ffd27a"], place: "The fireworks lawn" },
    pheras:     { v: [0.5, 0.45],  glow: "255 164 92",  fx: ["#ff7b39", "#ffb347", "#d84e3b", "#ffe1a8"], place: "The sacred fire" },
    venue:      { v: [0.5, 0.45],  glow: "255 206 190", fx: ["#f7b9c6", "#ffd9c7", "#ffd27a", "#fff1d6"], place: "Atharva Greens" }
  };
  var spots = scenes.map(function (s) {
    return SPOTS[s.id] || { v: [0.5, 0.45], glow: "255 236 200", fx: ["#f7b9c6", "#ffd27a"], place: "" };
  });
  var tune = /[?&]walk=(\d+)/.exec(location.search);
  var WALK = reduce ? 520 : tune ? +tune[1] : 1750;     // ms for one walk
  var T = null;                        // the walk in progress
  var queuedTo = null;                 // where to walk next, asked for during a walk

  function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  function smooth(x) { x = clamp01(x); return x * x * (3 - 2 * x); }
  function easeInOut(x) { return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; }
  function easeOut(x) { return 1 - Math.pow(1 - x, 3); }
  function bell(x, c, w) { var d = (x - c) / w; return Math.exp(-d * d); }
  function frameOf(i) { return scenes[i].querySelector(".frame"); }
  function base() { return T ? T.to : current; }

  // the overlay: one canvas for the light and the petals, and the signpost
  var fx = doc.createElement("div");
  fx.className = "travel";
  fx.setAttribute("aria-hidden", "true");
  fx.innerHTML = '<canvas></canvas><p class="travel-sign"><span class="ts-eye"></span><span class="ts-place"></span></p>';
  doc.body.appendChild(fx);
  var canvas = fx.firstChild;
  var cx = canvas.getContext("2d");
  var sign = fx.lastChild;
  var rail = doc.querySelector(".rail");
  var bead = doc.createElement("i");
  bead.className = "rail-bead";
  if (rail) rail.appendChild(bead);
  var fxScale = 1;

  // the petals: fixed at start-up, so every frame of a walk is the same whichever way it is played
  var parts = [];
  (function () {
    var seed = 20270122;
    function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
    for (var k = 0; k < 96; k++) {
      var spark = rnd() < 0.24;
      parts.push({
        th: rnd() * Math.PI * 2,         // direction from the vanishing point
        r0: 0.02 + rnd() * 0.2,          // distance from it, far away
        b: 0.03 + rnd() * 0.68,          // when it appears (progress)
        len: 0.2 + rnd() * 0.2,          // how long it takes to fly past the camera
        size: spark ? 0.006 + rnd() * 0.006 : 0.007 + rnd() * 0.01,
        kind: spark ? "spark" : "petal",
        col: Math.floor(rnd() * 4),
        tilt: rnd() * Math.PI * 2,
        spin: (rnd() - 0.5) * 9,
        flip: 0.6 + rnd() * 1.6,
        fall: spark ? -(0.3 + rnd()) : 0.4 + rnd()
      });
    }
  })();

  var sprites = {};
  function rgba(hex, a) {
    var n = parseInt(hex.slice(1), 16);
    return "rgba(" + (n >> 16) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + a + ")";
  }
  function sprite(kind, col) {
    var key = kind + col;
    if (sprites[key]) return sprites[key];
    var c = doc.createElement("canvas");
    var g = c.getContext("2d");
    if (kind === "petal") {
      // a rose petal: rounded at one end, pointed at the other, lit from above
      c.width = 64; c.height = 40;
      g.fillStyle = col;
      g.beginPath();
      g.moveTo(3, 21);
      g.bezierCurveTo(12, 2, 44, -2, 61, 13);
      g.bezierCurveTo(58, 31, 27, 41, 3, 21);
      g.fill();
      g.globalCompositeOperation = "source-atop";
      var hl = g.createLinearGradient(0, 0, 0, 40);
      hl.addColorStop(0, "rgba(255,255,255,.5)");
      hl.addColorStop(0.55, "rgba(255,255,255,0)");
      hl.addColorStop(1, "rgba(90,20,10,.22)");
      g.fillStyle = hl;
      g.fillRect(0, 0, 64, 40);
      g.globalCompositeOperation = "source-over";
      g.strokeStyle = "rgba(110,40,20,.2)";
      g.lineWidth = 1.2;
      g.beginPath();
      g.moveTo(6, 21);
      g.quadraticCurveTo(30, 19, 57, 15);
      g.stroke();
    } else {
      // a spark: a soft glow with a four-point glint
      c.width = c.height = 64;
      var rg = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      rg.addColorStop(0, "rgba(255,255,246,1)");
      rg.addColorStop(0.16, rgba(col, 0.95));
      rg.addColorStop(0.42, rgba(col, 0.3));
      rg.addColorStop(1, rgba(col, 0));
      g.fillStyle = rg;
      g.fillRect(0, 0, 64, 64);
      g.fillStyle = "rgba(255,255,240,.9)";
      g.beginPath();
      g.moveTo(32, 5); g.lineTo(34, 30); g.lineTo(59, 32); g.lineTo(34, 34);
      g.lineTo(32, 59); g.lineTo(30, 34); g.lineTo(5, 32); g.lineTo(30, 30);
      g.closePath();
      g.fill();
    }
    return (sprites[key] = c);
  }

  function sizeFx() {
    fxScale = Math.min(window.devicePixelRatio || 1, 1.5);
    var w = Math.round(innerWidth * fxScale), h = Math.round(innerHeight * fxScale);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  }

  function drawFx(p, ox, oy) {
    var w = canvas.width, h = canvas.height;
    cx.setTransform(1, 0, 0, 1, 0, 0);
    cx.globalAlpha = 1;
    cx.clearRect(0, 0, w, h);
    if (reduce || !T || p <= 0 || p >= 1) return;
    var x0 = ox * fxScale, y0 = oy * fxScale, D = Math.sqrt(w * w + h * h);
    // the walk narrows the view a little: darker edges, strongest mid-way
    var rv = cx.createRadialGradient(x0, y0, D * 0.12, x0, y0, D * 0.62);
    rv.addColorStop(0, "rgba(20,8,4,0)");
    rv.addColorStop(1, "rgba(20,8,4,1)");
    cx.globalAlpha = bell(p, 0.45, 0.28) * 0.5;
    cx.fillStyle = rv;
    cx.fillRect(0, 0, w, h);
    // the light of the destination, blooming where the two vanishing points meet
    var rad = D * (0.18 + 0.55 * smooth(p));
    var rg = cx.createRadialGradient(x0, y0, 0, x0, y0, rad);
    var c = T.glow;
    rg.addColorStop(0, "rgba(255,252,242,1)");
    rg.addColorStop(0.16, "rgba(" + c + ",.92)");
    rg.addColorStop(0.42, "rgba(" + c + ",.42)");
    rg.addColorStop(0.7, "rgba(" + c + ",.1)");
    rg.addColorStop(1, "rgba(" + c + ",0)");
    cx.globalAlpha = bell(p, 0.46, 0.13) * 0.95;
    cx.fillStyle = rg;
    cx.fillRect(0, 0, w, h);
    // petals and sparks, flying out of the distance and past the camera
    for (var k = 0; k < parts.length; k++) {
      var q = parts[k];
      var u = (p - q.b) / q.len;
      if (u <= 0 || u >= 1) continue;
      var z = 1 - 0.94 * u;                    // 1 far away, 0.06 at the camera
      var r = q.r0 * D * 0.3 / z;
      var x = x0 + Math.cos(q.th) * r;
      var y = y0 + Math.sin(q.th) * r * 0.86 + q.fall * u * u * D * 0.05;
      var s = q.size * D * 0.3 / z;
      if (x < -s || x > w + s || y < -s || y > h + s) continue;
      var pal = q.b < 0.42 ? T.palA : T.palB;
      var img = sprite(q.kind, pal[q.col % pal.length]);
      var ang = q.tilt + q.spin * u;
      var sx = s / 32;
      var sy = q.kind === "petal" ? sx * (0.3 + 0.7 * Math.abs(Math.cos(q.flip * u * 6.283))) : sx;
      cx.globalAlpha = Math.min(1, u / 0.12) * Math.min(1, (1 - u) / 0.22);
      cx.setTransform(Math.cos(ang) * sx, Math.sin(ang) * sx, -Math.sin(ang) * sy, Math.cos(ang) * sy, x, y);
      cx.drawImage(img, -img.width / 2, -img.height / 2);
    }
    cx.setTransform(1, 0, 0, 1, 0, 0);
    cx.globalAlpha = 1;
  }

  // where scene i's vanishing point sits on the screen, with its painting at rest
  function vpoint(i) {
    var f = frameOf(i);
    return { x: f.offsetLeft + spots[i].v[0] * f.offsetWidth, y: f.offsetTop + spots[i].v[1] * f.offsetHeight };
  }

  function beadY(i) {
    var b = railBtns[i];
    return b ? b.offsetTop + b.offsetHeight / 2 : 0;
  }

  function begin(from, to) {
    var a = Math.min(from, to), b = Math.max(from, to);
    warm(to);
    T = {
      a: a, b: b, to: to, fwd: to > from, p: to > from ? 0 : 1,
      sa: scenes[a], sb: scenes[b], fa: frameOf(a), fb: frameOf(b),
      va: vpoint(a), vb: vpoint(b),
      palA: spots[a].fx, palB: spots[b].fx,
      glow: spots[to].glow.split(" ").join(","),
      raf: 0
    };
    T.fa.style.transformOrigin = spots[a].v[0] * 100 + "% " + spots[a].v[1] * 100 + "%";
    T.fb.style.transformOrigin = spots[b].v[0] * 100 + "% " + spots[b].v[1] * 100 + "%";
    T.sa.classList.add("on", "t-a");
    T.sb.classList.add("on", "t-b");
    root.classList.add("travelling");
    sign.firstChild.textContent = T.fwd ? "onward to" : "back to";
    sign.lastChild.textContent = spots[to].place;
    sizeFx();
    setProgress(T.p);
  }

  function setProgress(p) {
    T.p = p;
    var k = smooth((p - 0.18) / 0.64);         // the camera turns from a's vanishing point to b's
    var dx = T.vb.x - T.va.x, dy = T.vb.y - T.va.y;
    var ox = T.va.x + dx * k, oy = T.va.y + dy * k;
    var sA = 1, sB = 1, oA, oB = 1;
    if (reduce) {
      oA = 1 - smooth(p);
      dx = dy = 0;
    } else {
      sA = 1 + 1.75 * Math.pow(clamp01(p / 0.8), 2.1);      // a: the camera walks in, faster and faster
      oA = 1 - smooth((p - 0.3) / 0.26);                    // gone inside the burst of light
      sB = 0.7 + 0.3 * easeOut(clamp01((p - 0.22) / 0.78)); // b: grows out of the distance and settles
      oB = smooth((p - 0.3) / 0.28);
    }
    T.fa.style.transform = "translate(" + (-dx * k).toFixed(1) + "px," + (-dy * k).toFixed(1) + "px) scale(" + sA.toFixed(4) + ")";
    T.fb.style.transform = "translate(" + (dx * (1 - k)).toFixed(1) + "px," + (dy * (1 - k)).toFixed(1) + "px) scale(" + sB.toFixed(4) + ")";
    T.sa.style.opacity = oA.toFixed(3);
    T.sb.style.opacity = oB.toFixed(3);
    drawFx(p, ox, oy);
    sign.style.opacity = (reduce ? 0 : bell(p, 0.5, 0.17)).toFixed(3);
    sign.style.transform = "translate(-50%," + (oy + innerHeight * 0.1 + (0.5 - p) * 40).toFixed(1) + "px)";
    var ya = beadY(T.a), yb = beadY(T.b);
    bead.style.transform = "translateY(" + (ya + (yb - ya) * smooth(p)).toFixed(1) + "px)";
    var dom = p >= 0.5 ? T.b : T.a;
    if (dom !== current) activate(dom);
  }

  function run(target, dur, ease) {
    T.from = T.p;
    T.target = target;
    T.t0 = performance.now();
    T.dur = Math.max(1, dur);
    T.ease = ease;
    if (!T.raf) T.raf = requestAnimationFrame(tick);
  }

  function tick() {
    T.raf = 0;
    var k = clamp01((performance.now() - T.t0) / T.dur);
    setProgress(T.from + (T.target - T.from) * T.ease(k));
    if (k < 1) T.raf = requestAnimationFrame(tick);
    else end();
  }

  function end() {
    var dest = T.p >= 0.5 ? T.b : T.a;
    [T.fa, T.fb].forEach(function (f) { f.style.transform = ""; f.style.transformOrigin = ""; });
    [T.sa, T.sb].forEach(function (s) {
      s.style.opacity = "";
      s.classList.remove("t-a", "t-b");
      if (s !== scenes[dest]) s.classList.remove("on");
    });
    root.classList.remove("travelling");
    sign.style.opacity = 0;
    T = null;
    drawFx(0, 0, 0);
    activate(dest);
    bead.style.transform = "translateY(" + beadY(dest).toFixed(1) + "px)";
    settleWarm(dest);
    if (queuedTo !== null) {
      var q = queuedTo;
      queuedTo = null;
      travel(q);
    }
  }

  // hurry the walk in progress (another swipe arrived): finish it quickly, then take the next one
  function hurry() {
    if (T && !T.scrub) run(T.target, Math.abs(T.target - T.p) * WALK * 0.45, easeOut);
  }

  function travel(to) {
    to = Math.max(0, Math.min(scenes.length - 1, to));
    if (T) {
      if (to !== T.to) { queuedTo = to; hurry(); }
      return;
    }
    if (to === current) return;
    begin(current, to);
    run(T.fwd ? 1 : 0, WALK, easeInOut);
  }

  // show scene i at once (a link straight to #venue, the screenshot tools)
  function jump(i) {
    scenes.forEach(function (s, n) { s.classList.toggle("on", n === i); });
    activate(i);
    bead.style.transform = "translateY(" + beadY(i).toFixed(1) + "px)";
    settleWarm(i);
  }

  /* touch: the finger walks the camera (up to 72% of the way); letting go finishes or undoes the step */
  var touch = null;
  function onFoil(t) {
    var f = t && t.closest && t.closest(".foil");
    return f && f.classList.contains("is-ready") && !f.classList.contains("is-cleared");
  }
  story.addEventListener("touchstart", function (e) {
    if (e.touches.length !== 1 || onFoil(e.target)) { touch = null; return; }
    var t = e.touches[0];
    touch = { x: t.clientX, y: t.clientY, ly: t.clientY, lt: e.timeStamp, v: 0, k: 0, dir: 0, mode: "" };
  }, { passive: true });

  story.addEventListener("touchmove", function (e) {
    if (!touch) return;
    if (e.touches.length !== 1) { release(); return; }   // a pinch: leave it to the browser
    var t = e.touches[0];
    var dy = touch.y - t.clientY, dx = touch.x - t.clientX;
    var dt = Math.max(1, e.timeStamp - touch.lt);
    touch.v = 0.7 * ((touch.ly - t.clientY) / dt) + 0.3 * touch.v;
    touch.ly = t.clientY;
    touch.lt = e.timeStamp;
    if (!touch.mode) {
      if (Math.abs(dy) < 10 || Math.abs(dy) < Math.abs(dx) * 1.2) return;
      touch.dir = dy > 0 ? 1 : -1;
      if (!opened) { if (dy > 0) openDoors(); touch.mode = "done"; }
      else if (T) touch.mode = "queue";
      else {
        var to = current + touch.dir;
        if (to < 0 || to > scenes.length - 1) touch.mode = "edge";
        else { touch.mode = "scrub"; begin(current, to); T.scrub = true; }
      }
    }
    if (touch.mode === "scrub" && T) {
      touch.k = clamp01((Math.abs(dy) - 10) / (innerHeight * 0.6)) * 0.72;
      setProgress(T.fwd ? touch.k : 1 - touch.k);
    }
    if (e.cancelable) e.preventDefault();
  }, { passive: false });

  function release() {
    var tc = touch;
    touch = null;
    if (!tc) return;
    if (tc.mode === "scrub" && T) {
      T.scrub = false;
      var v = tc.v * tc.dir;                 // px per ms, in the direction of the walk
      var commit = tc.k > 0.14 || v > 0.3;
      var target = commit === T.fwd ? 1 : 0;
      run(target, Math.abs(target - T.p) * WALK * (commit ? 0.9 : 0.55), easeOut);
    } else if (tc.mode === "queue") {
      travel(base() + tc.dir);
    }
  }
  story.addEventListener("touchend", release, { passive: true });
  story.addEventListener("touchcancel", release, { passive: true });

  /* wheel and trackpad: one step per flick. A flick is a run of wheel events with no pause over 160 ms:
     it speeds up to a peak and its inertia tail fades out, and all of it counts once. A new flick is a
     pause, or the events picking up again after they had faded well below the peak. */
  var wheel = { last: -1e9, acc: 0, peak: 0, low: 0, fired: false };
  story.addEventListener("wheel", function (e) {
    var now = e.timeStamp;
    var dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1);
    var mag = Math.abs(dy);
    var fresh = now - wheel.last > 160 ||
      (wheel.fired && wheel.low < wheel.peak * 0.45 && mag > wheel.low * 2 + 10);
    wheel.last = now;
    if (fresh) {
      wheel.acc = 0; wheel.peak = wheel.low = mag; wheel.fired = false;
    } else if (mag > wheel.peak) {
      wheel.peak = wheel.low = mag;
    } else if (mag < wheel.low) {
      wheel.low = mag;
    }
    if (wheel.fired) return;
    if (!opened) {
      if (dy > 4) { wheel.fired = true; openDoors(); }   // the rest of this flick is spent on the doors
      return;
    }
    wheel.acc += dy;
    if (Math.abs(wheel.acc) >= 28) {
      wheel.fired = true;
      travel(base() + (wheel.acc > 0 ? 1 : -1));   // during a walk: queued, and the walk hurries
    }
  }, { passive: true });

  /* ---------- background music ---------- */
  // Browsers only allow sound after a tap, so it starts when the doors open. The button appears only if
  // the file loads (audio/wedding-music.mp3), so the page is unchanged until the music is added.
  var music = null, musicBtn = null, musicOn = false, musicWanted = true, fadeTimer = 0;
  var MUSIC_VOL = 0.55;

  function fadeTo(v, ms, done) {
    clearInterval(fadeTimer);
    var from = music.volume, t0 = Date.now();
    fadeTimer = setInterval(function () {
      var k = Math.min(1, (Date.now() - t0) / ms);
      music.volume = from + (v - from) * k;
      if (k >= 1) { clearInterval(fadeTimer); if (done) done(); }
    }, 40);
  }

  function setMusicUi() {
    if (!musicBtn) return;
    musicBtn.setAttribute("aria-pressed", musicOn ? "true" : "false");
    musicBtn.classList.toggle("is-off", !musicOn);
    musicBtn.setAttribute("aria-label", musicOn ? "Mute the music" : "Play the music");
  }

  function playMusic() {
    if (!music || !musicWanted || musicOn) return;
    music.volume = 0;
    var p = music.play();
    var ok = function () { musicOn = true; setMusicUi(); fadeTo(MUSIC_VOL, 2500); };
    if (p && p.then) p.then(ok, function () {
      // not allowed yet (swipe is not a tap): try again on the next real tap or key press
      var again = function () {
        doc.removeEventListener("pointerup", again); doc.removeEventListener("keydown", again);
        playMusic();
      };
      doc.addEventListener("pointerup", again); doc.addEventListener("keydown", again);
    }); else ok();
  }

  function initMusic() {
    music = new Audio();
    music.loop = true;
    music.preload = "none";
    music.src = "audio/wedding-music.mp3";
    music.addEventListener("error", function () { music = null; });
    musicBtn = doc.createElement("button");
    musicBtn.type = "button";
    musicBtn.className = "music-btn is-off";
    musicBtn.hidden = true;
    musicBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 18V6l10-2v12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="6.5" cy="18" r="2.5" fill="currentColor"/><circle cx="16.5" cy="16" r="2.5" fill="currentColor"/><path class="slash" d="M3 3l18 18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
    setMusicUi();
    musicBtn.addEventListener("click", function () {
      if (!music) return;
      if (musicOn) { musicWanted = false; musicOn = false; setMusicUi(); fadeTo(0, 400, function () { music.pause(); }); }
      else { musicWanted = true; playMusic(); }
    });
    doc.body.appendChild(musicBtn);
    // show the button only if the file is really there
    if (window.fetch) fetch(music.src, { method: "HEAD" }).then(function (r) {
      if (r.ok) musicBtn.hidden = false; else music = null;
    }, function () { music = null; });
  }

  doc.addEventListener("visibilitychange", function () {
    if (!music || !musicOn) return;
    if (doc.hidden) music.pause(); else music.play().catch(function () {});
  });

  /* ---------- the peacock doors ---------- */

  var doorScene = doc.querySelector(".s-doors");
  var doorBtn = doorScene && doorScene.querySelector(".door-btn");

  function openDoors() {
    if (opened) return;
    opened = true;
    var keyboard = doc.activeElement === doorBtn;
    doorScene.classList.add("is-opening");
    root.classList.add("is-open");            // unlocks scrolling and starts the swing
    warm(1);
    playMusic();
    setTimeout(function () {
      // the doors have swung open on the Ganesha garden: walk on in to the invitation
      if (current <= 0 && !T) travel(1);      // unless the guest already moved on
      if (keyboard) scenes[Math.max(1, base())].focus({ preventScroll: true });
    }, reduce ? 700 : 1900);
    setTimeout(function () {
      doorScene.classList.add("is-opened");    // drop the door layers
    }, reduce ? 700 : 2600);
    setTimeout(function () {
      if (current === 1) root.classList.add("show-hint");
    }, reduce ? 1600 : 4600);
  }

  initMusic();

  if (!doorScene) {
    opened = true;
    root.classList.add("is-open");
  } else {
    doorBtn.addEventListener("click", openDoors);
    // (a swipe or a scroll on the closed doors opens them too: see the journey's touch and wheel handlers)
    // so does tabbing (or a screen reader) moving past them, which scrolls the story behind them
    doc.addEventListener("focusin", function (e) {
      var t = e.target;
      if (!opened && t && t.nodeType === 1 && t !== doc.body && t !== musicBtn && !doorScene.contains(t)) openDoors();
    });
    // fetch the invitation once the first view has finished loading
    window.addEventListener("load", function () { setTimeout(function () { warm(1); }, 400); });
  }

  /* ---------- rail and keyboard ---------- */

  railBtns.forEach(function (b, i) {
    b.addEventListener("click", function () { go(i); });
  });

  // the keyboard / screen-reader way past a foil; it works even before the scene has been visited
  scenes.forEach(function (s, i) {
    var btn = s.querySelector(".reveal");
    if (btn) btn.addEventListener("click", function () {
      warm(i);
      if (foils[i]) foils[i].finish(false);
    });
  });

  doc.addEventListener("keydown", function (e) {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    var k = e.key;
    var onControl = e.target.closest && e.target.closest("a, button");
    var next, at = base();
    if (k === "ArrowDown" || k === "PageDown") next = at + 1;
    else if (k === "ArrowUp" || k === "PageUp") next = at - 1;
    else if (k === " " && !onControl) next = e.shiftKey ? at - 1 : at + 1;
    else if (k === "Home") next = 0;
    else if (k === "End") next = scenes.length - 1;
    else return;
    e.preventDefault();
    if (!opened) {
      openDoors();
      return;
    }
    next = Math.max(0, Math.min(scenes.length - 1, next));
    go(next);
    // focus travels with the scene, so Tab and Enter act on what is on screen, not on the scene left behind
    var a = doc.activeElement;
    if (a && story.contains(a) && !scenes[next].contains(a)) scenes[next].focus({ preventScroll: true });
  });

  // (the scenes are stacked, so a resize keeps the scene on screen by itself; only the foils redraw)
  var resizeTimer;
  window.addEventListener("resize", function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      foils.forEach(function (f) { f.resize(); });
    }, 160);
  });

  /* ---------- start ---------- */

  // the story no longer scrolls; keep anything else (find-in-page, an anchor) from shifting it
  story.addEventListener("scroll", function () { story.scrollTop = 0; story.scrollLeft = 0; });
  story.scrollTop = 0;
  scenes[0].classList.add("on");
  activate(0);
  bead.style.transform = "translateY(" + beadY(0).toFixed(1) + "px)";

  function openNow() {                      // doors open with no animation (a deep link, a screenshot)
    opened = true;
    root.classList.add("is-open");
    if (doorScene) doorScene.classList.add("is-opening", "is-opened");
  }
  function sceneIndex(id) {
    for (var n = 0; n < scenes.length; n++) if (scenes[n].id === id) return n;
    return -1;
  }

  // test hooks for the preview: ?at=haldi shows a scene; ?freeze=haldi,sangeet,0.4 holds one frame of a walk
  var qAt = /[?&]at=([\w-]+)/.exec(location.search);
  var qFreeze = /[?&]freeze=([\w-]+),([\w-]+),([\d.]+)/.exec(location.search);
  var deep = location.hash ? sceneIndex(location.hash.slice(1)) : -1;
  if (qFreeze) {
    var fa = sceneIndex(qFreeze[1]), fb = sceneIndex(qFreeze[2]), fp = +qFreeze[3];
    root.classList.add("freeze");
    openNow();
    jump(fa);
    warm(fb);
    var imgs = [].slice.call(scenes[fa].querySelectorAll("img")).concat([].slice.call(scenes[fb].querySelectorAll("img")));
    imgs.forEach(function (im) { im.decoding = "sync"; });   // a screenshot never catches a loaded but undrawn painting
    var loaded = Promise.all(imgs.map(function (im) {
      return new Promise(function (ok) {
        if (im.complete) ok();
        else { im.addEventListener("load", ok); im.addEventListener("error", ok); setTimeout(ok, 5000); }
      });
    }));
    begin(fa, fb);                          // both scenes on, so their images are wanted now
    setProgress(fa < fb ? fp : 1 - fp);
    // ...and the scratch covers drawn (scene.foil-ready); until then a marker colour shows the frame is not ready
    function foilsDrawn() {
      return [scenes[fa], scenes[fb]].every(function (s) { return !s.classList.contains("has-foil") || s.classList.contains("foil-ready"); });
    }
    Promise.all([loaded, doc.fonts ? doc.fonts.ready : 0])
      .then(function () {
        return new Promise(function (ok) {
          var t0 = Date.now();
          (function poll() { if (foilsDrawn() || Date.now() - t0 > 5000) ok(); else setTimeout(poll, 50); })();
        });
      })
      .then(function () { return new Promise(function (ok) { setTimeout(ok, 150); }); })
      .then(function () {
        setProgress(fa < fb ? fp : 1 - fp);
        if (foilsDrawn() && imgs.every(function (im) { return im.complete && im.naturalWidth; })) root.classList.add("frozen");
      });
  } else if (qAt || deep > 0) {
    // a link straight to a scene (#venue): open the doors at once and show it
    openNow();
    jump(Math.max(0, qAt ? sceneIndex(qAt[1]) : deep));
  }

  // reached only if setup ran without errors; otherwise the inline fallback shows the plain page on load
  window.haReady = true;
})();
