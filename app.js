/* Harsh & Aayushi · wedding invitation
   1. the peacock doors, 2. the walk through the resort from one place to the next, 3. the scratch-to-reveal
   plaques.
   The walk: the story still scrolls the ordinary way, but the scenes stand in a world pinned to the screen
   (drawn by resort.js) and the scroll position is where the guest is on the garden path between them, so the
   walk goes as fast as the guest scrolls and stops wherever they stop. With reduced motion (or if resort.js
   never arrives) the story is the plain one-scene-per-swipe page instead. Without JS (or if this file never
   arrives) the doors stay open, the plaques show their text and the page scrolls normally; see styles.css
   and the inline fallback in index.html. */
(function () {
  "use strict";

  var doc = document;
  var root = doc.documentElement;
  if (!root.classList.contains("js")) return;   // the inline fallback already switched to the no-JS page

  var story = doc.getElementById("story");
  var scenes = [].slice.call(doc.querySelectorAll(".scene"));
  var railBtns = [].slice.call(doc.querySelectorAll(".rail button"));
  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  var query = location.search;

  // ?debug=1 outlines every line and fades the foils, ?debug=2 removes the foils, ?debug=3 does both
  var debug = /[?&]debug=(\d)/.exec(query);
  var level = debug ? +debug[1] : 0;
  if (level & 1) root.classList.add("debug");
  if (level & 2) root.classList.add("debug-text");

  // the foil hint is drawn in the ornate font, so wait for it (but never for long)
  var fontReady = new Promise(function (resolve) {
    setTimeout(resolve, 2500);
    if (doc.fonts && doc.fonts.load) doc.fonts.load('700 20px "HA Ornate"').then(resolve, resolve);
    else resolve();
  });

  var current = -1;      // the scene the guest is at (-1: out on the road between two)
  var opened = false;

  function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  function smooth(x) { x = clamp01(x); return x * x * (3 - 2 * x); }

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
    // lazy images only start once on screen, so start them while the scene is still far down the road
    [].forEach.call(s.querySelectorAll('img[loading="lazy"]'), function (img) { img.loading = "eager"; });
    var el = s.querySelector(".foil");
    if (el) foils[i] = new Foil(el);
  }

  // the scene the guest is at: its words rise in (-1: none, out on the road)
  function activate(i) {
    if (i === current) return;
    current = i;
    scenes.forEach(function (s, n) { s.classList.toggle("is-active", n === i); });
    // (on the walk, the hint first shows at the opened doors, and goes once the guest sets off)
    if (i !== 1 && !(walk && i === 0)) root.classList.remove("show-hint");
  }

  // the rail marks the nearest place
  var marked = -1;
  function mark(i) {
    if (i === marked) return;
    marked = i;
    railBtns.forEach(function (b, n) {
      if (n === i) b.setAttribute("aria-current", "true");
      else b.removeAttribute("aria-current");
    });
  }

  // fetch this scene and the next once the guest has arrived, not every scene a long walk passes
  var warmTimer;
  function settleWarm(i) {
    clearTimeout(warmTimer);
    warm(i);
    warmTimer = setTimeout(function () { if (opened) warm(i + 1); }, 300);
  }

  function sceneIndex(id) {
    for (var n = 0; n < scenes.length; n++) if (scenes[n].id === id) return n;
    return -1;
  }

  /* ---------- the walk ----------
     The story gets a tall empty track to scroll, and a world pinned to the screen in front of it: the sky and
     the path on a canvas behind the paintings, the gates and whatever is nearer on a canvas in front. Each
     painting stands in its own gate at the end of a stretch of road. The scroll position maps to a place on
     the road: a short stretch of scroll at each stop where the guest stands still (so they can stop there
     easily), and a walk between stops that sets off and arrives gently. */

  // the gate's name and the signpost's "this way to" line, for each place
  var PLACES = {
    doors:      ["Atharva Greens", "The Ganesha garden"],
    invitation: ["Welcome", "The welcome pavilion"],
    haldi:      ["Haldi", "The marigold courtyard"],
    carnival:   ["Carnival", "The lantern garden"],
    sangeet:    ["Sangeet", "The starlit stage"],
    vows:       ["Sacred Vows", "The sunset mandap"],
    baraat:     ["Baraat", "The grand gateway"],
    varmala:    ["Varmala", "The fireworks lawn"],
    pheras:     ["Pheras", "The sacred fire"],
    venue:      ["Blessings", "Atharva Greens Resort"]
  };

  function Walk() {
    var n = scenes.length;
    var back = doc.createElement("canvas");
    var front = doc.createElement("canvas");
    back.className = "world-back";
    front.className = "world-front";
    var lengths = [];               // metres of road after each place (the first walk, to the invitation, is shorter)
    for (var i = 0; i < n - 1; i++) lengths.push(i === 0 ? 34 : 54);
    var R = window.HAResort({
      back: back,
      front: front,
      lengths: lengths,
      venues: scenes.map(function (s) {
        var p = PLACES[s.id] || [s.getAttribute("aria-label") || "", ""];
        return { id: s.id, title: p[0], place: p[1] };
      })
    });

    // the world, pinned to the screen while the story scrolls the track behind it
    var world = doc.createElement("div");
    world.className = "world";
    world.setAttribute("aria-hidden", "false");
    var track = doc.createElement("div");
    track.className = "track";
    track.setAttribute("aria-hidden", "true");
    back.setAttribute("aria-hidden", "true");
    front.setAttribute("aria-hidden", "true");
    story.insertBefore(world, scenes[0]);
    world.appendChild(back);
    scenes.forEach(function (s) { world.appendChild(s); });
    world.appendChild(front);
    story.appendChild(track);
    root.classList.add("journey");
    var frames = scenes.map(function (s) { return s.querySelector(".frame"); });
    // the world never scrolls itself (focus or find-in-page could try)
    world.addEventListener("scroll", function () { world.scrollTop = 0; world.scrollLeft = 0; });

    var hint = doc.querySelector(".hint");
    if (hint) {
      var ht = hint.querySelector(".hint-touch"), hm = hint.querySelector(".hint-mouse");
      if (ht) ht.textContent = "Swipe up to walk";
      if (hm) hm.textContent = "Scroll to walk";
      // ...and a second line: how to look about
      [["hint-touch", "swipe sideways to look around"], ["hint-mouse", "drag to look around"]].forEach(function (l) {
        var el = doc.createElement("span");
        el.className = l[0] + " hint-look";
        el.textContent = l[1];
        hint.appendChild(el);
      });
    }

    var rail = doc.querySelector(".rail");
    var bead = doc.createElement("i");
    bead.className = "rail-bead";
    if (rail) rail.appendChild(bead);

    var M = null;           // the screen, and the track laid out on it
    var zArr = [];          // where the guest stands at each place (D0 in front of its gate)
    var cam = { z: 0, target: 0, p: 0, speed: 0 };
    var frozen = null;      // the screenshot hook holds one moment
    var raf = 0, idleTimer = 0, lastT = 0;
    var anim = null;        // a walk the page is taking on its own (the doors, the keyboard, the rail)
    var TOP_SPEED = 34;     // metres a second
    var here = -2, walking = false, settleTimer = 0, touching = false;
    // looking about: the guest turns their head by yaw (radians, to the right), easing to where they turned it
    var LOOK_MAX = Math.PI / 2, LOOK_GAIN = 1.5;
    var look = { yaw: 0, to: 0, held: false };
    var pendingFocus = -1;

    function layout() {
      var w = world.clientWidth || innerWidth, h = world.clientHeight || innerHeight;
      var f = frames[Math.min(1, n - 1)];
      var fw = f.offsetWidth, fh = f.offsetHeight;
      R.resize({ W: w, H: h, fw: fw, fh: fh, fx0: (w - fw) / 2, fy0: (h - fh) / 2 });
      var D0 = R.D0();
      zArr = R.zGate.map(function (z) { return z - D0; });
      // the length of the walk follows a turned phone, not the toolbar sliding in and out
      var unit = M && Math.abs(w - M.W) < 2 && Math.abs(h - M.unit) / M.unit < 0.2 ? M.unit : h;
      var ppm = unit / 15;          // px of scroll per metre of road: a flick of the thumb is some twenty paces
      var a = [], b = [], s = 0;
      for (var i = 0; i < n; i++) {
        a.push(s);
        s += unit * (i === 0 ? 0.2 : 0.55);
        b.push(s);
        if (i < n - 1) s += lengths[i] * ppm;
      }
      M = { W: w, H: h, fw: fw, fh: fh, fx0: (w - fw) / 2, fy0: (h - fh) / 2, unit: unit, a: a, b: b, total: s, D0: D0 };
      track.style.height = Math.round(s) + "px";
    }

    // the walk between two stops sets off slowly, strides out, and slows again on arrival
    function ease(t) { return t - 0.55 * Math.sin(6.2832 * t) / 6.2832; }

    // a scroll position as progress: 2 = at the haldi, 2.5 = half-way along the road on to the carnival
    function progress(s) {
      if (s <= M.b[0]) return 0;
      for (var i = 0; i < n - 1; i++) {
        if (s < M.a[i + 1]) return i + (s - M.b[i]) / (M.a[i + 1] - M.b[i]);
        if (s <= M.b[i + 1]) return i + 1;
      }
      return n - 1;
    }
    function zAt(p) {
      var i = Math.floor(p);
      if (i >= n - 1) return zArr[n - 1];
      return zArr[i] + lengths[i] * ease(p - i);
    }
    // and back: the scroll position for a progress (at a place: the middle of its stop; the doors: the top)
    function scrollFor(p) {
      var i = Math.floor(p + 1e-9), t = p - i;
      if (i >= n - 1) return (M.a[n - 1] + M.b[n - 1]) / 2;
      if (t < 1e-6) return i === 0 ? 0 : (M.a[i] + M.b[i]) / 2;
      return M.b[i] + t * (M.a[i + 1] - M.b[i]);
    }

    function wake() {
      clearTimeout(idleTimer);
      if (!raf) raf = requestAnimationFrame(frame);
    }

    function follow() {
      cam.p = progress(story.scrollTop);
      cam.target = zAt(cam.p);
    }

    function frame(now) {
      raf = 0;
      var dt = Math.min(0.05, Math.max(0.001, (now - (lastT || now - 16)) / 1000));
      lastT = now;
      if (anim) {
        var k = clamp01((now - anim.t0) / anim.dur);
        var e = k - 0.3 * Math.sin(6.2832 * k) / 6.2832;
        story.scrollTop = anim.s0 + (anim.s1 - anim.s0) * e;
        follow();
        if (k >= 1) {
          var done = anim.done;
          anim = null;
          if (done) done();
        }
      }
      var z0 = cam.z;
      var step = (cam.target - cam.z) * (1 - Math.exp(-dt / 0.075));
      // a hard fling of the thumb still walks (briskly): the camera keeps to a top speed and catches up
      // (when far behind after a long fling, it hurries, so it is never long in catching up)
      if (!anim) {
        var top = (TOP_SPEED + Math.abs(cam.target - cam.z) / 1.4) * dt;
        step = Math.max(-top, Math.min(top, step));
      }
      cam.z += step;
      if (Math.abs(cam.target - cam.z) < 0.002) cam.z = cam.target;
      var sp = Math.abs(cam.z - z0) / dt;
      cam.speed += (sp - cam.speed) * Math.min(1, dt * 6);
      // walking on, the guest's eyes go back to the path ahead (most of the way in a couple of metres)
      if (!look.held && look.to) {
        look.to *= Math.exp(-Math.abs(cam.z - z0) / 2);
        if (Math.abs(look.to) < 1e-3) look.to = 0;
      }
      look.yaw += (look.to - look.yaw) * (1 - Math.exp(-dt / 0.09));
      if (Math.abs(look.to - look.yaw) < 2e-4) look.yaw = look.to;
      var lively = render(now / 1000);
      if (anim || cam.z !== cam.target || look.yaw !== look.to) wake();
      else if (lively && !doc.hidden) idleTimer = setTimeout(wake, 34);   // standing still: a gentler frame rate
      else lastT = 0;
    }

    function render(t) {
      var z = cam.z;
      var k = 0;
      while (k < n - 1 && z >= zArr[k + 1] - 1e-4) k++;
      var atStop = Math.abs(z - zArr[k]) < 1e-3;
      var ahead = atStop ? k : Math.min(n - 1, k + 1);
      var pass = atStop ? -1 : k;
      var dist = Math.min(Math.abs(z - zArr[k]), k < n - 1 ? Math.abs(zArr[k + 1] - z) : 1e9);
      var out = smooth(dist / 2.2);                                   // 0 at a stop, 1 out on the road
      var stride = out * (1 - clamp01((cam.speed - 6) / 14));       // no bobbing on a long fast walk
      var v = R.view(z, stride, look.yaw);
      var lively = R.draw(v, t, ahead, pass, out);

      // the painting ahead stands in its gate; the one being walked through grows past and fades away
      var on = [];
      place(ahead, v, false, on);
      if (pass >= 0) place(pass, v, true, on);
      scenes.forEach(function (s, i) {
        var want = on.indexOf(i) >= 0;
        if (want === s.classList.contains("on")) return;
        s.classList.toggle("on", want);
        if (want) warm(i);
        else {
          frames[i].style.transform = "";
          s.style.opacity = "";
          s.classList.remove("passing");
        }
      });

      // arriving: the words rise in, the scene takes taps and scratches
      var at = Math.abs(z - zArr[k]) < 0.3 ? k : k < n - 1 && zArr[k + 1] - z < 0.3 ? k + 1 : -1;
      if (at !== here) {
        here = at;
        scenes.forEach(function (s, i) { s.classList.toggle("is-here", i === here); });
        activate(here);
        if (here >= 0) {
          settleWarm(here);
          if (pendingFocus === here) { pendingFocus = -1; scenes[here].focus({ preventScroll: true }); }
        }
      }
      var nowWalking = out > 0.04;
      if (nowWalking !== walking) { walking = nowWalking; root.classList.toggle("walking", walking); }
      // the rail: the nearest place, and a bead gliding between the dots
      var p = cam.p;
      mark(Math.max(0, Math.min(n - 1, Math.round(p))));
      var i0 = Math.max(0, Math.min(n - 1, Math.floor(p))), i1 = Math.min(n - 1, i0 + 1);
      var y0 = beadY(i0), y1 = beadY(i1);
      bead.style.transform = "translateY(" + (y0 + (y1 - y0) * (p - i0)).toFixed(1) + "px)";

      // keep drawing while standing still only if something there moves and can be seen
      if (atStop) {
        var open = M.W - M.fw > 40 || M.H - M.fh > 160;
        return lively && open;
      }
      return lively;
    }

    function place(i, v, passing, on) {
      var g = R.gateScreen(v, i);
      if (!g) return;
      var op;
      if (passing) {
        op = smooth((g.d / M.D0 - 0.4) / 0.55);
        if (op < 0.004) return;
      } else {
        op = 1 - 0.82 * R.fog(g.d);
      }
      var dx = g.x - M.W / 2, dy = g.y - (M.fy0 + M.fh);
      var still = Math.abs(g.s - 1) < 2e-4 && Math.abs(dx) < 0.05 && Math.abs(dy) < 0.05;
      frames[i].style.transform = still ? "" : "translate(" + dx.toFixed(2) + "px," + dy.toFixed(2) + "px) scale(" + g.s.toFixed(5) + ")";
      scenes[i].style.opacity = op > 0.998 ? "" : op.toFixed(3);
      scenes[i].classList.toggle("passing", passing);
      on.push(i);
    }

    function beadY(i) {
      var b = railBtns[i];
      return b ? b.offsetTop + b.offsetHeight / 2 : 0;
    }

    /* walks the page takes on its own: it scrolls the story, so the guest can take over at any moment */
    function glide(s1, dur, done) {
      s1 = Math.max(0, Math.min(M.total, s1));
      anim = { s0: story.scrollTop, s1: s1, t0: performance.now(), dur: Math.max(1, dur), done: done };
      wake();
    }
    function stopGlide() {
      if (anim) { anim = null; settle(); }
    }

    // walk to place j: through the stops in between, ending in the middle of j's stop
    function goTo(j, focus) {
      j = Math.max(0, Math.min(n - 1, j));
      var from = cam.p;
      if (Math.abs(from - j) < 1e-6 && !anim) return;
      var hops = Math.abs(j - from);
      var s = story.scrollTop;
      // standing at a stop, step straight to its edge (the camera is still all along the stop)
      var i = Math.round(from);
      if (Math.abs(from - i) < 1e-6) {
        if (j > i) s = Math.max(s, M.b[i]);
        else if (j < i) s = Math.min(s, M.a[i]);
        story.scrollTop = s;
      }
      var end = j > from ? M.a[j] + 1 : j === 0 ? 0 : M.b[j] - 1;
      warm(j);
      if (focus) pendingFocus = j;
      var dur = Math.min(3400 + 700 * (Math.ceil(hops - 1e-6) - 1), 7500) * Math.min(1, 0.35 + hops * 0.65);
      glide(end, dur, function () {
        anim = null;
        story.scrollTop = scrollFor(j);
        follow();
        wake();
      });
      anim.to = j;
    }

    function base(dir) {
      if (anim && anim.to != null) return anim.to;
      if (here >= 0) return here;
      return dir > 0 ? Math.floor(cam.p) : Math.ceil(cam.p);
    }

    // stopping just short of a gate: take the last few steps to it
    function settle() {
      clearTimeout(settleTimer);
      settleTimer = setTimeout(function () {
        if (anim || touching || frozen || !opened) return;
        var p = cam.p, i = Math.floor(p), t = p - i;
        if (i < n - 1 && t > 0.9) glide(M.a[i + 1] + 1, 900 * (1 - t) / 0.1, function () { follow(); });
      }, 260);
    }

    var setOff = false;     // the guest has walked on from the doors by themselves
    story.addEventListener("scroll", function () {
      if (frozen || !M) return;
      if (!anim) { follow(); settle(); if (opened && story.scrollTop > 2) setOff = true; }
      wake();
    }, { passive: true });

    // the guest taking over from a walk the page is taking
    // (not the fading tail of the very flick that set the walk off)
    story.addEventListener("wheel", function () {
      if (opened && anim && performance.now() - anim.t0 > 350) stopGlide();
    }, { passive: true });
    story.addEventListener("touchstart", function () { touching = true; if (opened && anim) stopGlide(); }, { passive: true });
    story.addEventListener("touchend", function () { touching = false; settle(); }, { passive: true });
    story.addEventListener("touchcancel", function () { touching = false; settle(); }, { passive: true });

    /* looking about: a sideways swipe (with a mouse, a drag) turns the guest's head, the scene following the
       finger; so do the arrow keys and a sideways scroll on a trackpad. A swipe up or down is the browser's,
       and walks (the story only lets it pan up and down, so the two never fight); a scratch on a foil stays
       a scratch */
    function turn(by) {
      look.to = Math.max(-LOOK_MAX, Math.min(LOOK_MAX, look.to + by));
      setOff = true;          // (looking about the garden at the doors, the guest is not led on up the path)
      wake();
    }
    var drag = null, dragEnd = 0;
    story.addEventListener("pointerdown", function (e) {
      if (drag || !opened || frozen || (e.pointerType === "mouse" && e.button !== 0)) return;
      if (e.target.closest && e.target.closest(".foil, .rail")) return;
      drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, on: false, mouse: e.pointerType === "mouse" };
    }, { passive: true });
    story.addEventListener("pointermove", function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      var dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
      if (!drag.on) {
        if (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx)) { drag = null; return; }   // a step, not a look
        if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
        drag.on = true;
        drag.x = e.clientX;
        look.held = true;
        root.classList.add("looking");
        if (drag.mouse) { try { story.setPointerCapture(e.pointerId); } catch (err) {} }
        return;
      }
      turn(-LOOK_GAIN * (e.clientX - drag.x) / R.focal());
      drag.x = e.clientX;
      if (drag.mouse && window.getSelection) { var sel = window.getSelection(); if (sel && sel.rangeCount) sel.removeAllRanges(); }
    }, { passive: true });
    function endDrag(e) {
      if (!drag || e.pointerId !== drag.id) return;
      if (drag.on) dragEnd = performance.now();
      drag = null;
      look.held = false;
      root.classList.remove("looking");
      wake();
    }
    story.addEventListener("pointerup", endDrag, { passive: true });
    story.addEventListener("pointercancel", endDrag, { passive: true });
    // (the end of a drag across a link or a button is not a tap on it)
    story.addEventListener("click", function (e) {
      if (performance.now() - dragEnd < 350) { e.preventDefault(); e.stopPropagation(); }
    }, true);
    world.addEventListener("dragstart", function (e) { e.preventDefault(); });
    story.addEventListener("wheel", function (e) {
      if (!opened || frozen || Math.abs(e.deltaX) < 0.5 * Math.abs(e.deltaY)) return;
      turn(e.deltaX * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1) / R.focal());
    }, { passive: true });

    doc.addEventListener("visibilitychange", function () { if (!doc.hidden) { lastT = 0; wake(); } });

    var resizeTimer;
    window.addEventListener("resize", function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        var p = cam.p;
        layout();
        var s = scrollFor(p);
        if (Math.abs(story.scrollTop - s) > 1 && Math.abs(progress(story.scrollTop) - p) > 1e-3) story.scrollTop = s;
        cam.p = p;
        cam.z = cam.target = zAt(p);
        foils.forEach(function (f) { f.resize(); });
        wake();
      }, 120);
    });

    // the signposts carry lettering, so they are drawn once the fonts are in
    var fontsIn = Promise.all(['400 20px "HA Script"', '700 20px "HA Ornate"', 'italic 600 20px "HA Serif"'].map(function (f) {
      return doc.fonts && doc.fonts.load ? doc.fonts.load(f).catch(function () {}) : 0;
    }));
    var signsDrawn = fontsIn.then(function () { R.makeSigns(); wake(); });
    setTimeout(function () { R.makeSigns(); wake(); }, 3000);

    layout();
    follow();
    cam.z = cam.target;
    wake();

    return {
      goTo: goTo,
      base: base,
      // stand at place i at once (a link straight to #venue)
      jump: function (i) {
        story.scrollTop = scrollFor(i);
        follow();
        cam.z = cam.target;
        wake();
      },
      // the doors stand open: the guest may walk on whenever they like
      unlock: function () {
        root.classList.remove("walk-lock");
      },
      // a while later, lead them up the path to the invitation, unless they have set off themselves
      enter: function (done) {
        root.classList.remove("walk-lock");
        if (setOff || anim || touching || story.scrollTop > 2 || here !== 0) return;
        warm(1);
        story.scrollTop = M.b[0];
        follow();
        glide(M.a[1] + 1, 5600, function () {
          story.scrollTop = scrollFor(1);
          follow();
          wake();
          if (done) done();
        });
        anim.to = 1;
      },
      // the arrow keys: a look to the left (-1) or right (1)
      look: function (dir) {
        if (opened) turn(dir * 0.32);
      },
      // the screenshot hook: hold the camera at progress p, at time t, looking yaw radians aside
      freeze: function (p, t, yaw) {
        frozen = { p: p, t: t };
        look.yaw = look.to = Math.max(-LOOK_MAX, Math.min(LOOK_MAX, yaw || 0));
        story.scrollTop = scrollFor(p);
        cam.p = p;
        cam.z = cam.target = zAt(p);
        cancelAnimationFrame(raf);
        raf = 0;
        render(t);
        return {
          scenes: scenes.filter(function (s) { return s.classList.contains("on"); }),
          ready: signsDrawn,
          redraw: function () { render(t); }
        };
      }
    };
  }

  var walk = null;
  if (!reduce && window.HAResort && !/[?&]plain\b/.test(query)) {
    try {
      walk = Walk();
    } catch (err) {
      walk = null;
      root.classList.remove("journey");
      if (window.console) console.error(err);
    }
  }

  /* ---------- the plain story: one full-screen scene per swipe (reduced motion) ---------- */

  function go(i, focus) {
    i = Math.max(0, Math.min(scenes.length - 1, i));
    if (walk) { walk.goTo(i, focus); return; }
    warm(i);    // a jump from the rail: fetch the destination first, not after the scenes passed on the way
    scenes[i].scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    if (focus) scenes[i].focus({ preventScroll: true });
  }

  if (!walk) {
    // the scene on screen is the one filling most of it, read from the scroll position once per frame
    var queued = false;
    var settlePlain = function () {
      queued = false;
      var h = story.clientHeight || 1;
      var i = Math.max(0, Math.min(scenes.length - 1, Math.round(story.scrollTop / h)));
      // behind closed doors the story only moves when something else scrolls it (a link to #venue,
      // find-in-page, a screen reader): open them, so the guest is not left on a locked page
      if (i > 0 && !opened) openDoors();
      activate(i);
      mark(i);
    };
    story.addEventListener("scroll", function () {
      if (!queued) {
        queued = true;
        requestAnimationFrame(settlePlain);
      }
    }, { passive: true });

    // after a resize or a turn of the phone, come back to the scene that was on screen (noted at the first
    // resize event, before the scroll position gets clamped to the new size)
    var resizeTimer;
    var keep = -1;
    window.addEventListener("resize", function () {
      if (keep < 0) keep = current;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        if (opened && keep >= 0) scenes[keep].scrollIntoView({ block: "start" });
        keep = -1;
        foils.forEach(function (f) { f.resize(); });
      }, 160);
    });
    settlePlain();
  }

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
    music.src = "audio/wedding-music.mp3?v=2"; // (bump when the track changes, so phones drop the cached one)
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
    // unlocks scrolling and starts the swing; the walk keeps the path closed until the doors stand open,
    // so the rest of the flick that opened them is not spent walking through them
    if (walk) root.classList.add("walk-lock");
    root.classList.add("is-open");
    warm(1);
    playMusic();
    if (walk) {
      // the doors swing open on the Ganesha garden, and the guest stays there a while: they can walk on
      // whenever they like (the hint says how); if they have not after some four seconds, the walk leads
      // them on up the path to the invitation
      setTimeout(function () {
        walk.unlock();
        if (current === 0) root.classList.add("show-hint");
      }, 2000);
      setTimeout(function () { doorScene.classList.add("is-opened"); }, 2600);   // drop the door layers
      setTimeout(function () {
        walk.enter(function () {
          setTimeout(function () { if (current === 1) root.classList.add("show-hint"); }, 700);
        });
      }, 6000);
      if (keyboard) pendingFocusOn(1);
      return;
    }
    setTimeout(function () {
      doorScene.classList.add("is-opened");
      if (current <= 0) go(1);                 // unless the guest already moved on
      if (keyboard) scenes[Math.max(1, current)].focus({ preventScroll: true });
    }, reduce ? 700 : 2600);
    setTimeout(function () {
      if (current === 1) root.classList.add("show-hint");
    }, reduce ? 1600 : 4600);
  }

  // focus the invitation once the walk has arrived there (keyboard guests)
  function pendingFocusOn(i) {
    var t0 = Date.now();
    (function wait() {
      if (current === i) scenes[i].focus({ preventScroll: true });
      else if (Date.now() - t0 < 16000) setTimeout(wait, 200);
    })();
  }

  initMusic();

  if (!doorScene) {
    opened = true;
    root.classList.add("is-open");
  } else {
    doorBtn.addEventListener("click", openDoors);
    // a swipe or a scroll on the closed doors opens them too
    var startY = null;
    story.addEventListener("touchstart", function (e) { startY = e.touches[0].clientY; }, { passive: true });
    story.addEventListener("touchmove", function (e) {
      if (!opened && startY !== null && startY - e.touches[0].clientY > 36) openDoors();
    }, { passive: true });
    story.addEventListener("wheel", function (e) {
      if (!opened && e.deltaY > 4) openDoors();
    }, { passive: true });
    // so does tabbing (or a screen reader) moving past them
    doc.addEventListener("focusin", function (e) {
      var t = e.target;
      if (!opened && t && t.nodeType === 1 && t !== doc.body && t !== musicBtn && !doorScene.contains(t)) openDoors();
    });
    // fetch the invitation once the first view has finished loading
    window.addEventListener("load", function () { setTimeout(function () { warm(1); }, 400); });
  }

  /* ---------- rail and keyboard ---------- */

  railBtns.forEach(function (b, i) {
    b.addEventListener("click", function () {
      if (!opened) { openNow(); }
      go(i);
    });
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
    var dir = 0, next;
    if (k === "ArrowDown" || k === "PageDown") dir = 1;
    else if (k === "ArrowUp" || k === "PageUp") dir = -1;
    else if (k === " " && !onControl) dir = e.shiftKey ? -1 : 1;
    else if (k === "Home") next = 0;
    else if (k === "End") next = scenes.length - 1;
    else if ((k === "ArrowLeft" || k === "ArrowRight") && walk && opened) {
      // look about, to the left or the right
      e.preventDefault();
      walk.look(k === "ArrowLeft" ? -1 : 1);
      return;
    }
    else return;
    e.preventDefault();
    if (!opened) {
      openDoors();
      return;
    }
    if (dir) next = (walk ? walk.base(dir) : current) + dir;
    next = Math.max(0, Math.min(scenes.length - 1, next));
    // focus travels with the scene, so Tab and Enter act on what is on screen, not on the scene left behind
    var a = doc.activeElement;
    go(next, a && story.contains(a) && !scenes[next].contains(a));
  });

  /* ---------- start ---------- */

  function openNow() {                      // doors open with no animation (a deep link, a screenshot)
    opened = true;
    root.classList.add("is-open");
    if (doorScene) doorScene.classList.add("is-opening", "is-opened");
  }

  // test hooks for the preview: ?at=haldi stands at a scene; ?cam=2.5&t=3 holds the walk half-way from the
  // haldi to the carnival, 3 s into the evening (fireworks, twinkling), for screenshots (&yaw=40: looking
  // 40 degrees to the right)
  var qAt = /[?&]at=([\w-]+)/.exec(query);
  var qCam = /[?&]cam=([\d.]+)/.exec(query);
  var qT = /[?&]t=([\d.]+)/.exec(query);
  var qYaw = /[?&]yaw=(-?[\d.]+)/.exec(query);
  var deep = location.hash ? sceneIndex(location.hash.slice(1)) : -1;
  if (qCam && walk) {
    root.classList.add("freeze");
    openNow();
    var hold = walk.freeze(Math.min(scenes.length - 1, +qCam[1]), qT ? +qT[1] : 2, qYaw ? +qYaw[1] * Math.PI / 180 : 0);
    var imgs = [];
    hold.scenes.forEach(function (s) { imgs = imgs.concat([].slice.call(s.querySelectorAll("img"))); });
    imgs.forEach(function (im) { im.decoding = "sync"; });   // a screenshot never catches a loaded but undrawn painting
    var loaded = Promise.all(imgs.map(function (im) {
      return new Promise(function (ok) {
        if (im.complete) ok();
        else { im.addEventListener("load", ok); im.addEventListener("error", ok); setTimeout(ok, 5000); }
      });
    }));
    // ...and the scratch covers drawn; until then a marker colour shows the frame is not ready
    var foilsDrawn = function () {
      return hold.scenes.every(function (s) { return !s.classList.contains("has-foil") || s.classList.contains("foil-ready"); });
    };
    Promise.all([loaded, doc.fonts ? doc.fonts.ready : 0, hold.ready])
      .then(function () {
        return new Promise(function (ok) {
          var t0 = Date.now();
          (function poll() { if (foilsDrawn() || Date.now() - t0 > 5000) ok(); else setTimeout(poll, 50); })();
        });
      })
      .then(function () { return new Promise(function (ok) { setTimeout(ok, 150); }); })
      .then(function () {
        hold.redraw();
        if (foilsDrawn() && imgs.every(function (im) { return im.complete && im.naturalWidth; })) root.classList.add("frozen");      });
  } else if (qAt || deep > 0) {
    // a link straight to a scene (#venue): open the doors at once and stand there
    var at = Math.max(0, qAt ? sceneIndex(qAt[1]) : deep);
    openNow();
    if (walk) walk.jump(at);
    else scenes[at].scrollIntoView({ block: "start" });
  }

  // reached only if setup ran without errors; otherwise the inline fallback shows the plain page on load
  window.haReady = true;
})();
