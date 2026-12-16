/* Harsh & Aayushi · the resort walk
   The garden path between the venues, drawn on two canvases that sandwich the venue paintings: the back
   canvas has the sky, the floor and everything beyond the next gate, the front canvas the gate itself and
   everything nearer. app.js moves the camera and the paintings; this file only draws.
   World units are metres. The camera looks along +z, x is to the right, y is up. The floor is drawn one
   screen row at a time from a texture (each row is one distance away), whatever stands on it is a sprite
   drawn once at start-up, and the gates are drawn as vectors so they stay sharp up close. */
(function () {
  "use strict";

  var doc = document;

  function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  function smooth(x) { x = clamp01(x); return x * x * (3 - 2 * x); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function hex(h) { var n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
  function mix(a, b, t) { return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]; }
  function rgba(c, a) { return "rgba(" + (c[0] | 0) + "," + (c[1] | 0) + "," + (c[2] | 0) + "," + (a == null ? 1 : +a.toFixed(3)) + ")"; }
  function rng(seed) { return function () { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }; }
  function canvasOf(w, h) { var c = doc.createElement("canvas"); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; }

  var CAM_H = 1.6;                        // eye height
  var HORIZON = 0.42;                     // the horizon crosses a painting 42% of the way down
  var FRAME_H = CAM_H / (1 - HORIZON);    // so a painting stands 2.76 m tall in the world...
  var FRAME_W = FRAME_H / 1.791667;       // ...and 1.54 m wide (the frame's own proportions)
  var NEAR = 0.3;
  var FAR = 240;                          // the floor fades into the haze by here
  var SPRITE_FAR = 110;
  var SPRITE_BEHIND = 24;                 // looking to the side, things this far back can still be in view
  var LAMP_X = 1.62;                      // lamp posts stand in the flower beds either side of the path
  var LAMP_EVERY = 6;
  var CLEAR_BEFORE = 4.4;                 // nothing stands between a guest at a gate and the gate itself
  var CLEAR_AFTER = 2.4;
  var GATE_SIDE = 0.34;                   // the gate's opening is this much wider than the painting each side,
  var GATE_TOP = 0.36;                    // and this much taller
  var BEYOND = 70;                        // road drawn past the last gate

  /* ---------- the light of each place: sky colours at the zenith, mid-sky and the horizon ----------
     night darkens and blues the world and lights the lamps; warm is the glow of a low sun */
  var PALETTES = {
    doors:      { top: "#5b95d0", mid: "#a6cff0", hor: "#f7e9cf", night: 0, warm: 0, stars: 0, fireworks: 0 },
    invitation: { top: "#64a2dc", mid: "#b0d6f2", hor: "#fbeed6", night: 0, warm: 0.05, stars: 0, fireworks: 0 },
    haldi:      { top: "#5aa2e2", mid: "#b5dcf5", hor: "#fff0c6", night: 0, warm: 0.12, stars: 0, fireworks: 0 },
    carnival:   { top: "#7b6db7", mid: "#f09da0", hor: "#ffd49a", night: 0.2, warm: 0.6, stars: 0, fireworks: 0 },
    sangeet:    { top: "#0b0e30", mid: "#2a2060", hor: "#b0709a", night: 0.9, warm: 0, stars: 1, fireworks: 0 },
    vows:       { top: "#6b62ad", mid: "#ee9a98", hor: "#ffd098", night: 0.22, warm: 0.6, stars: 0, fireworks: 0 },
    baraat:     { top: "#090f32", mid: "#1d2862", hor: "#9a6a98", night: 0.95, warm: 0, stars: 1, fireworks: 1 },
    varmala:    { top: "#080c2c", mid: "#1b215a", hor: "#946896", night: 1, warm: 0, stars: 1, fireworks: 1 },
    pheras:     { top: "#2f3b7c", mid: "#c2869e", hor: "#ffbd92", night: 0.48, warm: 0.45, stars: 0.4, fireworks: 0 },
    venue:      { top: "#7d9dd5", mid: "#f1b3ab", hor: "#ffdeb2", night: 0.1, warm: 0.4, stars: 0, fireworks: 0 }
  };
  var NIGHT = [12, 14, 50];
  var WARM = [255, 136, 84];

  function palette(id) {
    var p = PALETTES[id] || PALETTES.invitation;
    return { top: hex(p.top), mid: hex(p.mid), hor: hex(p.hor), night: p.night, warm: p.warm, stars: p.stars, fireworks: p.fireworks };
  }
  function blend(a, b, t) {
    return {
      top: mix(a.top, b.top, t), mid: mix(a.mid, b.mid, t), hor: mix(a.hor, b.hor, t),
      night: lerp(a.night, b.night, t), warm: lerp(a.warm, b.warm, t),
      stars: lerp(a.stars, b.stars, t), fireworks: lerp(a.fireworks, b.fireworks, t)
    };
  }
  // what a colour of the world looks like once the light of the place falls on it (see tint())
  function lit(c, p) { return mix(mix(c, WARM, 0.14 * p.warm), NIGHT, 0.64 * p.night); }

  /* ---------- the floor: one texture across the path, repeating every 6 m ----------
     a red runner with gold edges, sandstone tiles strewn with petals, a marble kerb, marigold beds, lawn */
  var TEX_PPM = 96, TEX_X = 14, TEX_Z = 6;
  var TS = TEX_PPM / 48;                  // the sizes below were drawn at 48 px per metre
  var FLOOR_LX = 5, FLOOR_LY = 8;         // how many times the floor is halved across and along, for far rows
  var FLOOR_BLUR_FROM = 4, FLOOR_BLUR = 1.5;   // the far path starts going soft here (m), and how fast

  function makeFloor(plain) {
    var W = TEX_X * 2 * TEX_PPM, H = TEX_Z * TEX_PPM;
    var c = canvasOf(W, H), g = c.getContext("2d");
    var r = rng(4242);
    function X(m) { return (m + TEX_X) * TEX_PPM; }
    function dot(x, y, rad, col) {
      g.fillStyle = col;
      for (var k = -1; k <= 1; k++) {      // copies above and below, so the texture repeats seamlessly
        var yy = y + k * H;
        if (yy < -rad || yy > H + rad) continue;
        g.beginPath(); g.arc(x, yy, rad, 0, 6.2832); g.fill();
      }
    }

    // lawn, mown in 3 m bands, with a little grain
    g.fillStyle = "#6a9845"; g.fillRect(0, 0, W, H);
    g.fillStyle = "rgba(225,245,170,.11)"; g.fillRect(0, 0, W, H / 2);
    for (var k = 0; k < 16000 * TS * TS; k++) {
      g.fillStyle = r() < 0.5 ? "rgba(36,78,28,.24)" : "rgba(196,226,128,.17)";
      g.fillRect(r() * W, r() * H, 1.4 * TS, 2.6 * TS);
    }

    // the paved path
    g.fillStyle = "#e7d2ab"; g.fillRect(X(-1.2), 0, 2.4 * TEX_PPM, H);
    for (var row = 0; row < 8; row++) {
      [-1, 1].forEach(function (sd) {
        var x0 = sd > 0 ? X(0.56) : X(-1.2), w = 0.64 * TEX_PPM, y0 = row * 0.75 * TEX_PPM, h = 0.75 * TEX_PPM;
        var v = r();
        g.fillStyle = v < 0.5 ? "rgba(255,250,236," + (0.1 + r() * 0.25).toFixed(2) + ")" : "rgba(150,110,60," + (0.04 + r() * 0.1).toFixed(2) + ")";
        g.fillRect(x0, y0, w, h);
        g.fillStyle = "rgba(140,104,62,.5)";
        g.fillRect(x0, y0, w, 1.3 * TS);
        g.fillRect(sd > 0 ? x0 + w - 1.3 * TS : x0, y0, 1.3 * TS, h);
      });
    }
    if (plain) {
      // no runner before the resort's gate: the sandstone is laid right across, with a few petals fallen on it
      for (var row2 = 0; row2 < 8; row2++) {
        [-0.56, 0].forEach(function (tx) {
          var x0 = X(tx), w = 0.56 * TEX_PPM, y0 = row2 * 0.75 * TEX_PPM, h = 0.75 * TEX_PPM;
          var v = r();
          g.fillStyle = v < 0.5 ? "rgba(255,250,236," + (0.1 + r() * 0.25).toFixed(2) + ")" : "rgba(150,110,60," + (0.04 + r() * 0.1).toFixed(2) + ")";
          g.fillRect(x0, y0, w, h);
          g.fillStyle = "rgba(140,104,62,.5)";
          g.fillRect(x0, y0, w, 1.3 * TS);
          g.fillRect(x0, y0, 1.3 * TS, h);
        });
      }
      var pcols2 = ["#e8546f", "#f58aa0", "#ffffff", "#f6a21c", "#ffd0da"];
      for (var p2 = 0; p2 < 70; p2++) {
        var qx = (r() + r() - 1) * 1.1 * TEX_PPM + X(0), qy = r() * (H - 8 * TS) + 4 * TS;
        g.save(); g.translate(qx, qy); g.rotate(r() * 3.14);
        g.fillStyle = pcols2[(r() * pcols2.length) | 0];
        g.beginPath(); g.ellipse(0, 0, (1.1 + r() * 0.7) * TS, (0.6 + r() * 0.35) * TS, 0, 0, 6.2832); g.fill();
        g.restore();
      }
    } else {
    // the runner
    g.fillStyle = "#7c1a2c"; g.fillRect(X(-0.5), 0, TEX_PPM, H);
    // a soft pile rather than stripes (fine stripes beat against the rows of the floor and band)
    for (var k2 = 0; k2 < 9000; k2++) {
      g.fillStyle = r() < 0.5 ? "rgba(40,0,12,.10)" : "rgba(255,190,200,.05)";
      g.fillRect(X(-0.5) + r() * TEX_PPM, r() * H, 1.2 * TS, 1.2 * TS);
    }
    g.fillStyle = "rgba(40,0,10,.25)"; g.fillRect(X(-0.5), 0, 0.08 * TEX_PPM, H); g.fillRect(X(0.42), 0, 0.08 * TEX_PPM, H);
    // gold medallions down the middle, every 1.5 m
    for (var m = 0; m < 4; m++) {
      var cy = (m + 0.5) * 1.5 * TEX_PPM, cxm = X(0);
      g.strokeStyle = "rgba(222,176,82,.85)"; g.lineWidth = 1.6 * TS;
      g.beginPath(); g.moveTo(cxm, cy - 0.3 * TEX_PPM); g.lineTo(cxm + 0.2 * TEX_PPM, cy); g.lineTo(cxm, cy + 0.3 * TEX_PPM); g.lineTo(cxm - 0.2 * TEX_PPM, cy); g.closePath(); g.stroke();
      g.fillStyle = "rgba(232,190,96,.9)";
      g.beginPath(); g.arc(cxm, cy, 0.05 * TEX_PPM, 0, 6.2832); g.fill();
    }
    // gold edges
    [-1, 1].forEach(function (sd) {
      var x0 = sd > 0 ? X(0.5) : X(-0.56);
      g.fillStyle = "#c9a14b"; g.fillRect(x0, 0, 0.06 * TEX_PPM, H);
      g.fillStyle = "rgba(110,70,20,.5)"; g.fillRect(sd > 0 ? x0 : x0 + 0.06 * TEX_PPM - TS, 0, TS, H);
    });
    // rose and marigold petals strewn on the path, most of them on the runner
    var pcols = ["#e8546f", "#f58aa0", "#ffffff", "#f6a21c", "#c81f45", "#ffd0da"];
    for (var p = 0; p < 420; p++) {
      var px = (r() + r() + r() - 1.5) * 0.9 * TEX_PPM + X(0), py = r() * (H - 8 * TS) + 4 * TS;
      g.save(); g.translate(px, py); g.rotate(r() * 3.14);
      g.fillStyle = pcols[(r() * pcols.length) | 0];
      g.globalAlpha = 0.8 + r() * 0.2;
      var pa = (1.1 + r() * 0.7) * TS, pb = (0.6 + r() * 0.35) * TS;
      g.beginPath(); g.ellipse(0, 0, pa, pb, 0, 0, 6.2832); g.fill();
      g.globalAlpha = 0.25; g.fillStyle = "#5a0d1e";          // a hint of shadow on the far edge
      g.beginPath(); g.ellipse(0, pb * 0.45, pa * 0.9, pb * 0.4, 0, 0, 6.2832); g.fill();
      g.restore();
    }

    }

    // marble kerbs and the flower beds
    [-1, 1].forEach(function (sd) {
      var a = sd > 0 ? X(1.3) : X(-2.05), w = 0.75 * TEX_PPM;
      g.fillStyle = "#33561f"; g.fillRect(a, 0, w, H);
      for (var k = 0; k < 2200; k++) {
        g.fillStyle = r() < 0.5 ? "rgba(20,50,14,.6)" : "rgba(110,160,70,.55)";
        g.beginPath(); g.ellipse(a + r() * w, r() * H, 2.2 * TS, 1.3 * TS, r() * 3, 0, 6.2832); g.fill();
      }
      // each flower a shaded head, darker underneath and lit on top, among leaves
      for (var f = 0; f < 3000; f++) {
        var fx = r(), x = a + fx * w, fy = r() * H, fr = (1.5 + r() * 1.2) * TS;
        var near = sd > 0 ? fx : 1 - fx;          // 0 by the kerb, 1 at the lawn
        var col;
        if (near < 0.55) col = r() < 0.6 ? [243, 154, 30] : [255, 201, 58];
        else col = r() < 0.55 ? [232, 96, 126] : r() < 0.5 ? [255, 241, 224] : [195, 58, 107];
        var dim = 0.85 + 0.2 * r();
        dot(x, fy + fr * 0.25, fr * 1.08, rgba(mix(col, [30, 40, 16], 0.55)));
        dot(x, fy, fr * 0.86, rgba(col.map(function (v) { return Math.min(255, v * dim); })));
        dot(x - fr * 0.25, fy - fr * 0.3, fr * 0.34, rgba(mix(col, [255, 250, 225], 0.55), 0.85));
      }
      var kx = sd > 0 ? X(1.2) : X(-1.3);
      g.fillStyle = "#f3ede1"; g.fillRect(kx, 0, 0.1 * TEX_PPM, H);
      g.fillStyle = "rgba(110,90,60,.45)"; g.fillRect(sd > 0 ? kx + 0.1 * TEX_PPM - 1.6 * TS : kx, 0, 1.6 * TS, H);
      for (var j = 0; j < 4; j++) { g.fillStyle = "rgba(150,130,100,.5)"; g.fillRect(kx, j * 1.5 * TEX_PPM, 0.1 * TEX_PPM, TS); }
      // a darker hem where the bed meets the lawn
      g.fillStyle = "rgba(20,46,12,.45)"; g.fillRect(sd > 0 ? a + w - 2 * TS : a, 0, 2 * TS, H);
    });

    // smaller copies for distant rows (no shimmer), halved along the path and across it separately: a far row
    // spans metres of path but only centimetres across, so it is averaged along the path without being
    // smeared across it. rip[ly][lx] is halved ly times along and lx times across (here lx <= ly, at most
    // FLOOR_LX; the copies halved more across than along, which only a guest looking sideways needs, are made
    // when first wanted)
    var rip = [[{ img: c, px: TEX_PPM, py: TEX_PPM }]];
    for (var ly = 0; ly <= FLOOR_LY; ly++) {
      rip[ly] = rip[ly] || [];
      for (var lx = ly ? 0 : 1; lx <= Math.min(ly, FLOOR_LX); lx++) {
        var fi = (lx < ly ? rip[ly - 1][lx] : rip[ly][lx - 1]).img;
        rip[ly][lx] = lx < ly ? floorCopy(fi, fi.width, Math.max(2, Math.round(fi.height / 2))) : floorCopy(fi, fi.width / 2, fi.height);
      }
    }
    // the lawn's colour, seen from afar: the ground past the edges of the texture is painted with it
    rip.lawn = "#77a052";
    try {
      var sm = rip[FLOOR_LY][FLOOR_LX].img, lw = Math.floor(sm.width * 0.25);
      var px = sm.getContext("2d").getImageData(0, 0, lw, sm.height).data, sum = [0, 0, 0];
      for (var q = 0; q < px.length; q += 4) for (var ch = 0; ch < 3; ch++) sum[ch] += px[q + ch];
      rip.lawn = rgba(sum.map(function (s) { return s / (px.length / 4); }));
    } catch (e) {}
    return rip;
  }

  function floorCopy(img, w, h) {
    var m2 = canvasOf(w, h), g2 = m2.getContext("2d");
    g2.imageSmoothingQuality = "high";
    g2.drawImage(img, 0, 0, m2.width, m2.height);
    return { img: m2, px: m2.width / (2 * TEX_X), py: m2.height / TEX_Z };
  }

  /* ---------- sprites: drawn once in metres, origin at the foot, y going up as negative ---------- */

  function sheet(wm, hm, ppm, draw) {
    var c = canvasOf(wm * ppm, hm * ppm), g = c.getContext("2d");
    g.translate(c.width / 2, c.height);
    g.scale(ppm, ppm);
    draw(g);
    return { img: c, w: c.width / ppm, h: c.height / ppm };
  }

  function grad(g, x0, x1, stops) {
    var gr = g.createLinearGradient(x0, 0, x1, 0);
    stops.forEach(function (s) { gr.addColorStop(s[0], s[1]); });
    return gr;
  }

  function makeLamp() {
    return sheet(0.5, 3.4, 170, function (g) {
      var bronze = grad(g, -0.2, 0.2, [[0, "#2a1d12"], [0.6, "#6e5434"], [1, "#22170d"]]);
      g.fillStyle = bronze;
      g.beginPath(); g.moveTo(-0.17, 0); g.lineTo(0.17, 0); g.lineTo(0.13, -0.1); g.lineTo(0.08, -0.32); g.lineTo(-0.08, -0.32); g.lineTo(-0.13, -0.1); g.closePath(); g.fill();
      g.fillStyle = "#c9a14a"; g.fillRect(-0.1, -0.35, 0.2, 0.035); g.fillRect(-0.15, -0.105, 0.3, 0.02);
      g.fillStyle = grad(g, -0.04, 0.04, [[0, "#191410"], [0.55, "#544a40"], [1, "#120e0b"]]);
      g.beginPath(); g.moveTo(-0.038, -0.35); g.lineTo(0.038, -0.35); g.lineTo(0.026, -2.72); g.lineTo(-0.026, -2.72); g.closePath(); g.fill();
      g.fillStyle = "#c9a14a";
      [-1.25, -2.05].forEach(function (y) { g.beginPath(); g.ellipse(0, y, 0.045, 0.018, 0, 0, 6.2832); g.fill(); });
      // the cup that holds the lantern
      g.fillStyle = bronze;
      g.beginPath(); g.moveTo(-0.03, -2.72); g.lineTo(0.03, -2.72); g.lineTo(0.08, -2.82); g.lineTo(-0.08, -2.82); g.closePath(); g.fill();
      // the lantern: glass, bars, an onion roof and a finial
      var glass = g.createRadialGradient(0, -2.97, 0.01, 0, -2.97, 0.16);
      glass.addColorStop(0, "#fff7d6"); glass.addColorStop(0.5, "#ffd477"); glass.addColorStop(1, "#e3912f");
      g.fillStyle = glass;
      g.beginPath(); g.moveTo(-0.085, -2.84); g.lineTo(0.085, -2.84); g.lineTo(0.11, -3.08); g.lineTo(-0.11, -3.08); g.closePath(); g.fill();
      g.strokeStyle = "#2a1d12"; g.lineWidth = 0.014;
      g.beginPath(); g.moveTo(-0.085, -2.84); g.lineTo(-0.11, -3.08); g.moveTo(0.085, -2.84); g.lineTo(0.11, -3.08); g.moveTo(0, -2.84); g.lineTo(0, -3.08); g.stroke();
      g.fillStyle = bronze; g.fillRect(-0.1, -2.86, 0.2, 0.03); g.fillRect(-0.125, -3.1, 0.25, 0.03);
      g.beginPath(); g.moveTo(-0.12, -3.1); g.bezierCurveTo(-0.13, -3.2, -0.02, -3.22, 0, -3.3); g.bezierCurveTo(0.02, -3.22, 0.13, -3.2, 0.12, -3.1); g.closePath(); g.fill();
      g.fillStyle = "#d8b05a"; g.beginPath(); g.arc(0, -3.31, 0.022, 0, 6.2832); g.fill();
      g.fillRect(-0.006, -3.39, 0.012, 0.08);
    });
  }

  /* the greenery. Each tree is built the way a painter builds one: a trunk forking into limbs, and a crown of
     many clumps of leaves. Every leaf is shaded by where it faces (the sun stands to the right of the road,
     a little in front) on its clump and on the crown as a whole, darker deep inside the crown and on its
     underside, so the crown reads as a rounded mass of foliage rather than a flat shape. Leaves are drawn
     in batches of one shade, darkest first, so a few thousand of them cost only a few hundred fills. */

  var SUN = (function () { var x = 0.6, y = 0.62, z = 0.5, l = Math.sqrt(x * x + y * y + z * z); return [x / l, y / l, z / l]; })();
  var NB = 16;              // shades per batch

  // a colour ramp through some stops, as NB flat colours
  function ramp(stops) {
    var out = [];
    for (var i = 0; i < NB; i++) {
      var t = i / (NB - 1) * (stops.length - 1), j = Math.min(stops.length - 2, Math.floor(t));
      out.push(rgba(mix(stops[j], stops[j + 1], t - j)));
    }
    return out;
  }

  function bins() { var b = []; for (var i = 0; i < NB; i++) b.push([]); return b; }
  function binOf(s) { return Math.max(0, Math.min(NB - 1, Math.round(s * (NB - 1)))); }

  // fill batches of small leaves (stored as x, y, angle, length, width), darkest batch first
  function drawLeaves(g, b, cols) {
    for (var i = 0; i < NB; i++) {
      var L = b[i];
      if (!L.length) continue;
      g.fillStyle = cols[i];
      g.beginPath();
      for (var j = 0; j < L.length; j += 5) {
        var x = L[j], y = L[j + 1], c = Math.cos(L[j + 2]), s = Math.sin(L[j + 2]), h = L[j + 3] / 2, w = L[j + 4];
        g.moveTo(x - c * h, y - s * h);
        g.lineTo(x - s * w, y + c * w);
        g.lineTo(x + c * h, y + s * h);
        g.lineTo(x + s * w, y - c * w);
        g.closePath();
      }
      g.fill();
    }
  }

  function dot(nx, ny, nz) {
    var l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    return (nx * SUN[0] + ny * SUN[1] + nz * SUN[2]) / l;
  }

  // a limb of bark between two points (y up), lit on whichever side faces the sun
  var BARK = ["#2b211a", "#5a4a3c", "#8d7a64", "#a8957c"];
  function limb(g, x0, y0, x1, y1, w0, w1) {
    var dx = x1 - x0, dy = y1 - y0, l = Math.sqrt(dx * dx + dy * dy) || 1;
    var px = -dy / l, py = dx / l, flip = px > 0;
    if (flip) { px = -px; py = -py; }              // (px, py) points to the shaded side
    var gr = g.createLinearGradient(x0 + px * w0 / 2, -(y0 + py * w0 / 2), x0 - px * w0 / 2, -(y0 - py * w0 / 2));
    gr.addColorStop(0, BARK[0]); gr.addColorStop(0.45, BARK[1]); gr.addColorStop(0.8, BARK[2]); gr.addColorStop(1, BARK[1]);
    g.fillStyle = gr;
    g.beginPath();
    g.moveTo(x0 + px * w0 / 2, -(y0 + py * w0 / 2));
    g.lineTo(x1 + px * w1 / 2, -(y1 + py * w1 / 2));
    g.arc(x1, -y1, w1 / 2, Math.atan2(-py, px), Math.atan2(py, -px), flip);    // round over the far end
    g.lineTo(x0 - px * w0 / 2, -(y0 - py * w0 / 2));
    g.closePath();
    g.fill();
  }

  /* the clumps of a crown: lumps of foliage on the surfaces of a few big rounded lobes, which together fill
     an ellipsoid (rx, ry, rz) around (0, cy), flatter underneath */
  function crown(r, o) {
    var lobes = [{ x: 0, y: o.cy + 0.08 * o.ry, z: 0.1 * o.rz, r: Math.min(o.rx, o.ry) * 0.74 }];
    for (var i = 0; i < o.lobes; i++) {
      var a = (i + 0.2 + r() * 0.6) / o.lobes * 6.2832;
      var lr = o.lobeR * (0.78 + 0.44 * r());
      var sy = Math.sin(a);
      if (sy < 0) sy *= o.flat;
      lobes.push({
        x: Math.cos(a) * Math.max(0.1, o.rx - lr) * (0.82 + 0.18 * r()),
        y: o.cy + sy * Math.max(0.1, o.ry - lr) * (0.82 + 0.18 * r()),
        z: (r() - 0.35) * o.rz * 0.7,
        r: lr
      });
    }
    var list = [];
    lobes.forEach(function (L) {
      var m = Math.round(6.2832 * L.r * L.r * o.cdens);
      for (var k = 0; k < m; k++) {
        var u = r() * 2 - 1, ph = r() * 6.2832, s = Math.sqrt(1 - u * u);
        var dx = s * Math.cos(ph), dy = u, dz = s * Math.sin(ph);
        if (dz < -0.25 && r() < 0.7) continue;                   // the far side is mostly hidden anyway
        var rr = L.r * (0.7 + 0.25 * r());
        var x = L.x + dx * rr, y = L.y + dy * rr, z = L.z + dz * rr;
        var buried = false;
        for (var q = 0; q < lobes.length && !buried; q++) {
          var M2 = lobes[q];
          if (M2 === L) continue;
          var ex = x - M2.x, ey = y - M2.y, ez = z - M2.z;
          buried = ex * ex + ey * ey + ez * ez < M2.r * M2.r * 0.6;
        }
        if (buried) continue;
        // the crown's own roundness and the lobe's, together
        var cx = x / (o.rx * o.rx), cy = (y - o.cy) / (o.ry * o.ry), cz = z / (o.rz * o.rz);
        var cl = Math.sqrt(cx * cx + cy * cy + cz * cz) || 1;
        var nx = 0.65 * cx / cl + 0.35 * dx, ny = 0.65 * cy / cl + 0.35 * dy, nz = 0.65 * cz / cl + 0.35 * dz;
        var out = Math.sqrt(x * x / (o.rx * o.rx) + (y - o.cy) * (y - o.cy) / (o.ry * o.ry) + z * z / (o.rz * o.rz));
        var ao = (0.42 + 0.58 * Math.pow(clamp01((out - 0.4) / 0.6), 0.8)) *
          (0.62 + 0.38 * clamp01((y - (o.cy - o.ry)) / (1.3 * o.ry))) * (z < 0 ? 0.86 : 1);
        list.push({
          x: x, y: y, z: z, r: o.clump * (0.7 + 0.6 * r()), nx: nx, ny: ny, nz: nz, ao: ao,
          fl: o.flowers ? o.flowers * smooth((ny + 0.15) / 0.8) * (r() < 0.75 ? 1 : 0.2) : 0
        });
      }
    });
    list.sort(function (a, b) { return a.z - b.z; });
    list.lobes = lobes;
    return list;
  }

  // draw clumps: a shadowed heart, then leaves (and flowers) shaded leaf by leaf
  function foliage(g, r, list, o) {
    list.forEach(function (c) {
      var lb = bins(), fb = o.fcols ? bins() : null;
      var p1 = r() * 6.28, p2 = r() * 6.28;
      g.fillStyle = o.cols[binOf(c.ao * (0.12 + 0.3 * Math.max(0, dot(c.nx, c.ny, c.nz))))];
      g.beginPath();
      g.arc(c.x, -c.y, c.r * 0.56, 0, 6.2832);
      g.moveTo(c.x + c.r * 0.6, -c.y - c.r * 0.12);
      g.arc(c.x + c.r * 0.2, -c.y - c.r * 0.12, c.r * 0.4, 0, 6.2832);
      g.fill();
      var count = Math.round(c.r * c.r * o.density);
      for (var k = 0; k < count; k++) {
        var a = r() * 6.2832;
        var edge = 1 + 0.2 * Math.sin(3 * a + p1) + 0.12 * Math.sin(5 * a + p2);   // a ragged clump, not a ball
        var d = Math.sqrt(r()) * edge;
        var sx = Math.cos(a) * d, sy = Math.sin(a) * d, sz = Math.sqrt(Math.max(0, 1 - d * d));
        var dif = Math.max(0, dot(0.4 * sx + 0.6 * c.nx, 0.4 * sy + 0.6 * c.ny, 0.4 * sz + 0.6 * c.nz));
        var sky = 0.5 + 0.5 * (0.4 * sy + 0.6 * c.ny);
        var s = c.ao * (0.06 + 0.92 * dif + 0.16 * sky) * (0.82 + 0.18 * sz) + (r() - 0.5) * 0.16;
        // flowers gather on the sunny top of a clump
        var flower = fb && sy > -0.35 && r() < c.fl * (0.35 + 0.65 * dif);
        var len = (flower ? o.leaf * 1.05 : o.leaf) * (0.7 + 0.6 * r());
        // leaves point outwards from the clump, more or less (a feathery edge)
        var ang = -a + (r() - 0.5) * 1.4;
        (flower ? fb : lb)[binOf(s)].push(c.x + sx * c.r, -(c.y + sy * c.r), ang, len, len * (flower ? 0.42 : 0.22));
      }
      drawLeaves(g, lb, o.cols);
      if (fb) drawLeaves(g, fb, o.fcols);
    });
  }

  // the shade deep inside a crown, so a gap between clumps shows leaves in shadow, not the sky
  function masses(g, list, o) {
    list.lobes.slice().sort(function (p, q) { return p.z - q.z; }).forEach(function (L) {
      g.fillStyle = o.cols[binOf((o.mass || 0.1) + 0.12 * clamp01((L.y - o.cy + o.ry) / (2 * o.ry)))];
      g.beginPath(); g.arc(L.x, -L.y, L.r * 0.8, 0, 6.2832); g.fill();
    });
  }

  var TREES = [
    { // a mango tree: dense, dark and round
      seed: 3, trunk: 2.0, tw: 0.36, lean: 0.12, limbs: 4, reach: 2.2,
      cy: 4.35, rx: 2.75, ry: 2.35, rz: 2.4, lobes: 8, lobeR: 1.25, flat: 0.55, clump: 0.5, cdens: 2.6,
      leaf: 0.17, density: 210,
      cols: ramp([[12, 28, 18], [26, 52, 30], [48, 86, 40], [88, 124, 52], [142, 162, 80], [196, 198, 122]])
    },
    { // a neem: taller, lighter and finer leaved
      seed: 11, trunk: 2.4, tw: 0.3, lean: -0.1, limbs: 3, reach: 2.6,
      cy: 5.0, rx: 2.25, ry: 2.6, rz: 2.0, lobes: 8, lobeR: 1.1, flat: 0.7, clump: 0.44, cdens: 3.0,
      leaf: 0.12, density: 320,
      cols: ramp([[16, 34, 16], [34, 64, 26], [64, 100, 38], [112, 146, 56], [170, 186, 92], [214, 212, 140]])
    },
    { // a gulmohar in flower: a wide umbrella, flame-red over fine green
      seed: 23, trunk: 2.3, tw: 0.32, lean: 0.06, limbs: 5, reach: 2.6,
      cy: 4.75, rx: 3.5, ry: 1.65, rz: 2.8, lobes: 10, lobeR: 1.0, flat: 0.4, clump: 0.46, cdens: 2.8,
      leaf: 0.11, density: 300, flowers: 0.85,
      cols: ramp([[18, 34, 16], [40, 70, 28], [76, 110, 40], [124, 154, 60], [178, 190, 98], [220, 218, 150]]),
      fcols: ramp([[86, 12, 10], [146, 26, 16], [200, 52, 24], [234, 96, 38], [250, 146, 66], [255, 200, 124]])
    }
  ];

  // the sheet a crown needs (clumps reach past their lobes by up to a third of their size)
  function bounds(list) {
    var w = 0, h = 0;
    list.forEach(function (c) { w = Math.max(w, Math.abs(c.x) + c.r * 1.36); h = Math.max(h, c.y + c.r * 1.36); });
    return { w: 2 * w + 0.1, h: h + 0.1 };
  }

  function makeTree(o) {
    var r = rng(o.seed);
    var list = crown(r, o), b = bounds(list);
    return sheet(b.w, b.h, 84, function (g) {
      masses(g, list, o);
      var back = list.filter(function (c) { return c.z < 0; }), fore = list.filter(function (c) { return c.z >= 0; });
      foliage(g, r, back, o);
      // the trunk, with a flare at its roots, forking into limbs that reach up into the crown
      var tx = o.lean, ty = o.trunk;
      limb(g, 0, 0, tx, ty, o.tw, o.tw * 0.72);
      g.fillStyle = BARK[0];
      g.beginPath(); g.moveTo(-o.tw * 0.95, 0); g.quadraticCurveTo(-o.tw * 0.45, -0.1, -o.tw * 0.4, -0.45);
      g.lineTo(o.tw * 0.4, -0.45); g.quadraticCurveTo(o.tw * 0.45, -0.1, o.tw * 0.95, 0); g.closePath(); g.fill();
      limb(g, 0, 0, tx * 0.2, 0.5, o.tw * 1.25, o.tw * 0.95);
      for (var i = 0; i < o.limbs; i++) {
        var u = (i + 0.5) / o.limbs * 2 - 1;
        // each limb ends well inside the crown, so no bare wood shows past the leaves
        var ex = u * o.rx * 0.62 + (r() - 0.5) * 0.3, ey = o.cy - o.ry * 0.15 + (1 - Math.abs(u)) * o.ry * 0.45;
        var mx = lerp(tx, ex, 0.45) + u * 0.25, my = lerp(ty, ey, 0.35);
        limb(g, tx, ty, mx, my, o.tw * 0.52, o.tw * 0.34);
        limb(g, mx, my, ex, ey, o.tw * 0.34, o.tw * 0.12);
        for (var t = 0; t < 2; t++) {
          var bx = lerp(mx, ex, 0.35 + 0.3 * r()), by = lerp(my, ey, 0.35 + 0.3 * r());
          var a3 = Math.atan2(ex - mx, ey - my) + (t ? 0.6 : -0.6), l3 = 0.5 + 0.4 * r();
          limb(g, bx, by, bx + Math.sin(a3) * l3, by + Math.cos(a3) * l3, o.tw * 0.14, o.tw * 0.05);
        }
      }
      foliage(g, r, fore, o);
    });
  }

  // an Italian cypress, as along a Mughal garden walk: a tall dark flame of tufted foliage
  function makeCypress() {
    var Ht = 6.2, RMAX = 0.54;
    var cols = ramp([[8, 22, 16], [18, 40, 26], [34, 64, 36], [62, 96, 46], [108, 134, 64], [160, 170, 96]]);
    return sheet(1.5, 6.5, 150, function (g) {
      var r = rng(77);
      function R(y) {
        var t = clamp01((y - 0.2) / (Ht - 0.2));
        var b = t < 0.2 ? 0.6 + 0.4 * smooth(t / 0.2) : Math.pow(Math.max(0, 1 - Math.pow((t - 0.2) / 0.8, 1.8)), 0.8);
        return RMAX * b * (1 + 0.07 * Math.sin(y * 4.1 + 1.3) + 0.05 * Math.sin(y * 9.7 + 0.4));
      }
      limb(g, 0, 0, 0, 0.7, 0.16, 0.12);
      // the dark heart of the tree
      g.fillStyle = cols[1];
      g.beginPath();
      g.moveTo(0, -0.22);
      var y;
      for (y = 0.22; y <= Ht; y += 0.05) g.lineTo(R(y) * 0.92, -y);
      for (y = Ht; y >= 0.22; y -= 0.05) g.lineTo(-R(y) * 0.92, -y);
      g.closePath();
      g.fill();
      var b = bins();
      for (var k = 0; k < 1500; k++) {
        y = 0.24 + r() * (Ht - 0.24);
        var ry = R(y);
        if (r() > ry / RMAX + 0.08) continue;                 // as many tufts as the girth there needs
        var th = (r() * 2 - 1) * 1.62;
        var nx = Math.sin(th), nz = Math.cos(th);
        var slope = (R(y + 0.05) - R(y - 0.05)) / 0.1;
        var ny = 0.15 - slope * 0.8;
        var x = nx * ry + (r() - 0.5) * 0.05;
        var deep = Math.pow(r(), 0.6);                         // some tufts sit back in the crevices
        var ao = (0.5 + 0.5 * deep) * (0.82 + 0.18 * clamp01(y / Ht)) * (0.75 + 0.25 * Math.max(0, nz));
        for (var s = 0; s < 4; s++) {
          var ox = (r() - 0.5) * 0.14, oy = (r() - 0.5) * 0.16;
          var dif = Math.max(0, dot(nx + ox * 3, ny + oy * 3, nz));
          var sh = ao * (0.08 + 0.78 * dif + 0.14 * (0.5 + 0.5 * ny)) + (r() - 0.5) * 0.14;
          var len = 0.13 + r() * 0.09;
          b[binOf(sh)].push(x + ox, -(y + oy), -Math.PI / 2 + (r() - 0.5) * 0.9 + nx * 0.25, len, len * 0.2);
        }
      }
      drawLeaves(g, b, cols);
    });
  }

  // a coconut palm: a ringed, leaning trunk and a crown of arching fronds whose leaflets hang down in a V
  function makePalm() {
    var cols = ramp([[14, 34, 16], [30, 64, 24], [58, 98, 36], [104, 138, 50], [158, 172, 78], [206, 206, 122]]);
    var dead = ramp([[52, 40, 22], [96, 74, 40], [150, 122, 70], [196, 170, 108]]);
    return sheet(7.6, 8.8, 78, function (g) {
      var r = rng(19);
      var tx = 0.62, ty = 6.8;
      // the trunk: a gentle curve, tapering, banded with old leaf scars
      var prev = null;
      for (var t = 0; t <= 1.0001; t += 0.04) {
        var x = 2 * (1 - t) * t * 0.02 + t * t * tx, y = t * ty;
        if (prev) limb(g, prev[0], prev[1], x, y, lerp(0.34, 0.22, t - 0.04), lerp(0.34, 0.22, t));
        prev = [x, y];
      }
      g.lineCap = "round";
      for (t = 0.03; t < 0.97; t += 0.017) {
        var x2 = 2 * (1 - t) * t * 0.02 + t * t * tx, y2 = t * ty, w2 = lerp(0.34, 0.22, t) / 2;
        g.strokeStyle = "rgba(40,30,20," + (0.3 + 0.25 * r()).toFixed(2) + ")";
        g.lineWidth = 0.014 + r() * 0.01;
        g.beginPath(); g.ellipse(x2, -y2, w2 * 0.98, 0.035, 0, 0.15, 3.0); g.stroke();
      }
      // fronds, the far ones first: young ones arching up, older ones drooping, the oldest hanging brown
      var fronds = [];
      for (var f = 0; f < 24; f++) {
        var age = r();
        fronds.push({
          phi: f / 24 * 6.2832 + (r() - 0.5) * 0.3,
          elev: lerp(1.05, -0.45, age), len: 2.0 + r() * 0.7, droop: lerp(0.2, 0.85, age), age: age, cols: cols
        });
      }
      [0.4, 2.5, 4.3].forEach(function (phi) {
        fronds.push({ phi: phi, elev: -1.0, len: 1.7 + r() * 0.3, droop: 0.35, age: 1, cols: dead });
      });
      fronds.sort(function (a, b) { return Math.sin(a.phi) - Math.sin(b.phi) || (a.cols === dead ? -1 : 1); });
      fronds.forEach(function (fr) {
        var cp = Math.cos(fr.phi), sp = Math.sin(fr.phi);
        var ao = (0.55 + 0.45 * (0.5 + 0.5 * sp)) * (fr.age > 0.8 ? 0.82 : 1);
        var lb = bins(), spine = [];
        for (var s = 0; s <= 1.0001; s += 0.025) {
          var h = fr.len * s * Math.cos(fr.elev), up = fr.len * s * Math.sin(fr.elev) - fr.droop * fr.len * s * s;
          var X = tx + h * cp, Y = ty + up;
          spine.push(X, Y);
          if (s < 0.06) continue;
          // the frond's direction here, and its sideways
          var dh = fr.len * Math.cos(fr.elev), du = fr.len * Math.sin(fr.elev) - 2 * fr.droop * fr.len * s;
          var Tx = dh * cp, Ty = du, Tz = dh * sp, Tl = Math.sqrt(Tx * Tx + Ty * Ty + Tz * Tz) || 1;
          Tx /= Tl; Ty /= Tl; Tz /= Tl;
          var ll = (0.78 * Math.pow(Math.sin(Math.PI * Math.min(1, s * 1.04)), 0.7) + 0.06) * fr.len / 2.8;
          var hang = fr.cols === dead ? 1.25 : 0.75 + 0.35 * fr.age;
          for (var sd = -1; sd <= 1; sd += 2) {
            var Dx = sd * -sp * Math.cos(hang) + Tx * 0.45, Dy = -Math.sin(hang) + Ty * 0.45, Dz = sd * cp * Math.cos(hang) + Tz * 0.45;
            var Dl = Math.sqrt(Dx * Dx + Dy * Dy + Dz * Dz) || 1;
            Dx /= Dl; Dy /= Dl; Dz /= Dl;
            // the leaflet's face: across the frond and the leaflet
            var Nx = Ty * Dz - Tz * Dy, Ny = Tz * Dx - Tx * Dz, Nz = Tx * Dy - Ty * Dx;
            if (Ny < 0) { Nx = -Nx; Ny = -Ny; Nz = -Nz; }
            var dif = dot(Nx, Ny, Nz);
            var sh = ao * (0.12 + 0.72 * Math.abs(dif) * (dif > 0 ? 1 : 0.65) + 0.16 * Ny) * (0.7 + 0.3 * smooth(s / 0.35)) + (r() - 0.5) * 0.12;
            var len = ll * (0.85 + 0.3 * r());
            var ex = Dx * len, ey = Dy * len;
            var sl = Math.sqrt(ex * ex + ey * ey);
            if (sl < 0.02) continue;
            lb[binOf(sh)].push(X + ex / 2, -(Y + ey / 2), Math.atan2(-ey, ex), sl, 0.022 + 0.012 * (1 - s));
          }
        }
        // the midrib
        g.strokeStyle = fr.cols === dead ? "#6e5634" : rgba(mix([60, 76, 30], [150, 156, 80], ao * 0.8));
        g.lineWidth = 0.035;
        g.beginPath();
        for (var j = 0; j < spine.length; j += 2) { if (j) g.lineTo(spine[j], -spine[j + 1]); else g.moveTo(spine[j], -spine[j + 1]); }
        g.stroke();
        drawLeaves(g, lb, fr.cols);
      });
      // a cluster of coconuts under the crown
      for (var cn = 0; cn < 6; cn++) {
        var cx = tx + (cn - 2.5) * 0.11 + (r() - 0.5) * 0.04, cy = ty - 0.12 - (cn % 2) * 0.1 - r() * 0.05;
        var nut = g.createRadialGradient(cx + 0.035, -cy - 0.04, 0.01, cx, -cy, 0.12);
        nut.addColorStop(0, "#c9b04a"); nut.addColorStop(0.5, "#7d7a2a"); nut.addColorStop(1, "#38361a");
        g.fillStyle = nut;
        g.beginPath(); g.arc(cx, -cy, 0.11, 0, 6.2832); g.fill();
      }
    });
  }

  // a flowering shrub: a low dome of small leaves, bougainvillea flowers on its sunny side
  function makeBush() {
    var o = {
      cy: 0.44, rx: 0.8, ry: 0.5, rz: 0.62, lobes: 10, lobeR: 0.33, flat: 0.55, clump: 0.17, cdens: 14,
      leaf: 0.07, density: 2600, flowers: 0.7, mass: 0.26,
      cols: ramp([[10, 26, 14], [24, 52, 24], [46, 84, 34], [84, 120, 48], [134, 160, 76], [180, 194, 116]]),
      fcols: ramp([[78, 8, 38], [136, 18, 74], [192, 36, 108], [224, 78, 148], [244, 136, 188], [255, 192, 222]])
    };
    var r = rng(31);
    var list = crown(r, o), b = bounds(list);
    return sheet(b.w, b.h, 150, function (g) { masses(g, list, o); foliage(g, r, list, o); });
  }

  // a flower head: a darker body, a lit cap to the upper left, a fleck of light
  function bloom(g, x, y, rad, c, dim) {
    g.fillStyle = rgba([c[0] * 0.62 * dim, c[1] * 0.62 * dim, c[2] * 0.62 * dim]);
    g.beginPath(); g.arc(x, y, rad, 0, 6.2832); g.fill();
    g.fillStyle = rgba([Math.min(255, c[0] * dim), Math.min(255, c[1] * dim), Math.min(255, c[2] * dim)]);
    g.beginPath(); g.arc(x - rad * 0.16, y - rad * 0.18, rad * 0.8, 0, 6.2832); g.fill();
    g.fillStyle = rgba(mix(c, [255, 246, 200], 0.5).map(function (v) { return Math.min(255, v * dim); }), 0.8);
    g.beginPath(); g.arc(x - rad * 0.38, y - rad * 0.42, rad * 0.3, 0, 6.2832); g.fill();
  }

  // the strings of marigolds (ladis) hung in every gate: long down both sides, short across the top, the
  // corners rounded as if the curtain were drawn back, so the painting is seen through flowers with its
  // edges tucked behind them, and a heap of flowers on the threshold hides where it meets the ground
  function makeCurtain() {
    var hw = FRAME_W / 2 + GATE_SIDE, H = FRAME_H + GATE_TOP, fw = FRAME_W / 2;
    var r = rng(41);
    var MARI = [[226, 108, 10], [244, 140, 18], [252, 172, 30], [255, 198, 48]];
    var ROSE = [[176, 22, 52], [214, 52, 92], [236, 236, 222]];        // a red rose, a pink one, jasmine
    var LEAF = [[46, 98, 40], [70, 128, 52]];
    var inner = fw - 0.05, corner = 0.22, SP = 0.05, STEP = 0.038;
    function shade(c, k) { return rgba([c[0] * k, c[1] * k, c[2] * k]); }
    return sheet(2 * hw + 0.06, H + 0.04, 160, function (g) {
      function flower(x, y, rad, c, dim) { bloom(g, x, y, rad, c, dim); }
      function leaves(x, y, dim) {
        [-1, 1].forEach(function (sd) {
          g.save(); g.translate(x, y); g.rotate(sd * 0.75);
          g.fillStyle = shade(LEAF[sd < 0 ? 0 : 1], dim);
          g.beginPath(); g.ellipse(0, 0.034, 0.014, 0.036, 0, 0, 6.2832); g.fill();
          g.restore();
        });
      }
      function bell(x, y, dim) {
        g.fillStyle = shade([150, 104, 30], dim);
        g.beginPath(); g.moveTo(x - 0.012, y); g.lineTo(x + 0.012, y); g.lineTo(x + 0.02, y + 0.034); g.lineTo(x - 0.02, y + 0.034); g.closePath(); g.fill();
        g.fillStyle = shade([226, 184, 84], dim); g.fillRect(x - 0.011, y + 0.002, 0.008, 0.028);
      }
      // where a string ends, measured up from the ground
      function endOf(x, top) {
        var ax = Math.abs(x);
        if (ax >= inner) return 0.1;
        var d = ax - (inner - corner);
        return d > 0 ? top - corner + Math.sqrt(corner * corner - d * d) : top;
      }
      // strings of one colour hang side by side, orange and yellow by turns, now and then one of the two
      // in blocks; darker in the shade of the pillars and towards the ground
      var col = 0;
      function string(x, dim, back) {
        var top = FRAME_H - (back ? 0.0 : 0.012 + 0.03 * r());
        var end = endOf(x, top), ph = r() * 6.28, blk = 3 + (r() * 4 | 0);
        var kind = r() < 0.22 ? 2 : (col++ % 2), off = r() * STEP, leafAt = 6 + (r() * 10 | 0);
        var shadeX = 0.72 + 0.28 * smooth((hw - Math.abs(x)) / 0.16);
        var n = 0;
        for (var y = H - 0.012 - off; y > end; y -= STEP, n++) {
          var sx = x + 0.005 * Math.sin(y * 3.3 + ph);
          var c, rad = 0.025 + 0.004 * r(), d = dim * shadeX * (0.8 + 0.2 * y / H) * (0.9 + 0.1 * r());
          if (n === leafAt || (n > leafAt && (n - leafAt) % 21 === 0 && r() < 0.6)) { leaves(sx, -y, d); continue; }
          if (r() < 0.04) c = ROSE[r() * 3 | 0];
          else if (kind === 2) c = MARI[((n / blk) | 0) % 2 ? 2 + (r() < 0.5 ? 1 : 0) : (r() < 0.6 ? 0 : 1)];
          else c = MARI[kind ? 2 + (r() < 0.35 ? 1 : 0) : (r() < 0.55 ? 0 : 1)];
          flower(sx, -y, rad, c, d);
        }
        if (end > 0.5) bell(x + 0.005 * Math.sin(end * 3.3 + ph), -end - 0.01, dim);
      }
      var x;
      // behind the strings, the shade they throw on the painting just inside the opening
      var top0 = FRAME_H - 0.025;
      g.save();
      g.shadowColor = "rgba(40,20,4,0.6)"; g.shadowBlur = 0.1 * 160; g.shadowOffsetY = 0.03 * 160;
      g.fillStyle = "rgb(70,34,8)";
      g.beginPath();
      g.rect(-hw, -H, 2 * hw, H);
      g.moveTo(-inner, 0);
      g.lineTo(-inner, -(top0 - corner));
      g.arc(-inner + corner, -(top0 - corner), corner, Math.PI, 1.5 * Math.PI);
      g.lineTo(inner - corner, -top0);
      g.arc(inner - corner, -(top0 - corner), corner, 1.5 * Math.PI, 0);
      g.lineTo(inner, 0);
      g.closePath();
      g.fill("evenodd");
      g.restore();
      // a row further back, darker, fills the gaps between the strings in front
      for (x = -hw + 0.03 + SP / 2; x < hw - 0.03; x += SP) string(x + (r() - 0.5) * 0.008, 0.6, true);
      for (x = -hw + 0.03; x <= hw - 0.03; x += SP) string(x + (r() - 0.5) * 0.008, 1, false);
      // mango leaves along the lintel, as on a toran
      for (x = -hw + 0.04; x < hw - 0.02; x += 0.07) {
        g.save(); g.translate(x, -H + 0.004); g.rotate((r() - 0.5) * 0.3);
        g.fillStyle = shade(LEAF[r() < 0.5 ? 0 : 1], 0.9 + 0.15 * r());
        g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(0.03, 0.06, 0, 0.13); g.quadraticCurveTo(-0.03, 0.06, 0, 0); g.fill();
        g.restore();
      }
      // the threshold: a marble sill heaped with flowers and petals
      g.fillStyle = "#e7dcc6"; g.fillRect(-hw, -0.035, 2 * hw, 0.035);
      g.fillStyle = "#c9b994"; g.fillRect(-hw, -0.004, 2 * hw, 0.004);
      for (var row = 0; row < 3; row++) {
        for (x = -hw + 0.02 + row * 0.012; x < hw - 0.01; x += 0.034 + 0.01 * r()) {
          var c2 = r() < 0.16 ? ROSE[r() * 3 | 0] : MARI[r() * 4 | 0];
          flower(x, -(0.03 + row * 0.022 + 0.008 * r()), 0.02 + 0.006 * r(), c2, 0.72 + 0.12 * row + 0.1 * r());
        }
      }
    });
  }

  // a sprite at its own size and halved again and again, so a tree far down the road is drawn from a small,
  // smooth copy instead of shimmering as its leaves are squeezed into a few pixels
  function mipmap(s) {
    var m = [s.img], c = s.img;
    while (c.width > 32 && c.height > 32) {
      var h = canvasOf(Math.round(c.width / 2), Math.round(c.height / 2)), hg = h.getContext("2d");
      hg.imageSmoothingQuality = "high";
      hg.drawImage(c, 0, 0, h.width, h.height);
      m.push(h);
      c = h;
    }
    s.mips = m;
    return s;
  }

  // the soft shadow on the ground under a tree, a shrub or an urn
  function makeShade() {
    var c = canvasOf(128, 64), g = c.getContext("2d");
    g.setTransform(2, 0, 0, 1, 0, 0);
    var gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, "rgba(14,24,8,.62)");
    gr.addColorStop(0.45, "rgba(14,24,8,.42)");
    gr.addColorStop(1, "rgba(14,24,8,0)");
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
    return c;
  }

  function makeUrn() {
    return sheet(0.8, 1.2, 200, function (g) {
      var r = rng(5);
      var marble = grad(g, -0.25, 0.25, [[0, "#cdbfa6"], [0.55, "#f6efe2"], [1, "#d8ccb6"]]);
      g.fillStyle = marble;
      g.fillRect(-0.18, -0.3, 0.36, 0.3);
      g.fillStyle = "#c9a14a"; g.fillRect(-0.2, -0.32, 0.4, 0.025);
      g.fillStyle = marble;
      g.beginPath();
      g.moveTo(-0.07, -0.33); g.lineTo(0.07, -0.33); g.lineTo(0.05, -0.42);
      g.bezierCurveTo(0.3, -0.46, 0.3, -0.66, 0.27, -0.7); g.lineTo(-0.27, -0.7);
      g.bezierCurveTo(-0.3, -0.66, -0.3, -0.46, -0.05, -0.42); g.closePath(); g.fill();
      g.fillStyle = "#c9a14a"; g.fillRect(-0.28, -0.72, 0.56, 0.035);
      var LV = [[30, 66, 26], [46, 92, 36], [70, 122, 48]];
      var FL = [[240, 130, 16], [244, 150, 24], [255, 196, 50], [228, 92, 124], [244, 150, 176], [190, 30, 60], [250, 244, 230]];
      function leaf(x, y, ang, len, c) {
        g.save(); g.translate(x, y); g.rotate(ang);
        g.fillStyle = rgba(c);
        g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(len * 0.45, -len * 0.42, len, 0); g.quadraticCurveTo(len * 0.45, len * 0.42, 0, 0); g.fill();
        g.restore();
      }
      // trailing greenery over the rim
      for (var t = 0; t < 26; t++) {
        var tx = (r() * 2 - 1) * 0.27, tl = 0.05 + r() * 0.07;
        for (var tk = 0; tk < 3; tk++) leaf(tx + (r() - 0.5) * 0.03, -0.72 + tk * tl * 0.5, 1.2 + (r() - 0.5) * 1.2, 0.06, LV[r() * 2 | 0]);
      }
      g.fillStyle = "#1f3d18";
      g.beginPath(); g.ellipse(0, -0.73, 0.33, 0.21, 0, Math.PI, 0); g.fill();
      // the dome: points over a half-ellipsoid, far ones first, lit from the upper left and in front
      var pts = [];
      for (var k = 0; k < 520; k++) {
        var u = r(), ph = r() * 6.2832, sq = Math.sqrt(1 - u * u);
        var dx = sq * Math.cos(ph), dy = u, dz = sq * Math.sin(ph);
        if (dz < -0.3) continue;
        pts.push([dx, dy, dz, r()]);
      }
      pts.sort(function (p, q) { return p[2] - q[2]; });
      pts.forEach(function (p) {
        var x = p[0] * 0.31, y = -0.73 - p[1] * 0.2 - 0.012;
        var lgt = 0.62 + 0.5 * Math.max(0, -0.45 * p[0] + 0.7 * p[1] + 0.55 * p[2]);
        lgt *= 0.75 + 0.25 * (p[2] + 1) / 2;
        if (p[3] < 0.3) leaf(x, y, r() * 6.28, 0.05 + r() * 0.025, LV[r() * 3 | 0].map(function (v) { return v * lgt; }));
        else bloom(g, x, y, 0.024 + r() * 0.014, FL[r() < 0.5 ? (r() * 3 | 0) : 3 + (r() * 4 | 0)], lgt);
      });
    });
  }

  // a marble chhatri: a domed pavilion on four slender columns
  function makeChhatri() {
    return sheet(4.4, 6.6, 56, function (g) {
      var marble = grad(g, -2.2, 2.2, [[0, "#cfc0a6"], [0.6, "#f7f0e4"], [1, "#d3c6ae"]]);
      g.fillStyle = marble;
      g.fillRect(-2.1, -0.35, 4.2, 0.35); g.fillRect(-1.95, -0.6, 3.9, 0.25);
      g.fillStyle = "rgba(90,60,40,.45)"; g.fillRect(-1.75, -3.45, 3.5, 2.85);
      g.fillStyle = marble;
      [-1.6, -0.55, 0.55, 1.6].forEach(function (x) {
        g.fillRect(x - 0.1, -3.45, 0.2, 2.85);
        g.fillRect(x - 0.16, -3.55, 0.32, 0.12); g.fillRect(x - 0.15, -0.72, 0.3, 0.12);
      });
      g.beginPath(); g.moveTo(-2.25, -3.5); g.lineTo(2.25, -3.5); g.lineTo(1.95, -3.78); g.lineTo(-1.95, -3.78); g.closePath(); g.fill();
      g.fillRect(-1.35, -4.05, 2.7, 0.28);
      g.beginPath();
      g.moveTo(-1.3, -4.05);
      g.bezierCurveTo(-1.55, -4.9, -0.55, -5.35, 0, -5.95);
      g.bezierCurveTo(0.55, -5.35, 1.55, -4.9, 1.3, -4.05);
      g.closePath(); g.fill();
      g.fillStyle = "#c9a14a";
      g.fillRect(-2.25, -3.53, 4.5, 0.05);
      g.beginPath(); g.arc(0, -6.0, 0.08, 0, 6.2832); g.fill();
      g.fillRect(-0.02, -6.5, 0.04, 0.5);
    });
  }

  // the signpost half-way along each walk: "this way to" the next place
  function makeSign(title, place) {
    return sheet(1.3, 2.05, 240, function (g) {
      g.fillStyle = grad(g, -0.05, 0.05, [[0, "#3a2414"], [0.6, "#7a5332"], [1, "#30200f"]]);
      g.fillRect(-0.04, -1.62, 0.08, 1.62);
      g.fillStyle = "#c9a14a"; g.beginPath(); g.arc(0, -1.98, 0.035, 0, 6.2832); g.fill();
      var w = 1.16, h = 0.6, x0 = -w / 2, y0 = -1.95;
      g.fillStyle = "#6a1e2e";
      round(g, x0, y0, w, h, 0.06); g.fill();
      g.fillStyle = "#fbf3e2";
      round(g, x0 + 0.03, y0 + 0.03, w - 0.06, h - 0.06, 0.045); g.fill();
      g.strokeStyle = "#c39a48"; g.lineWidth = 0.008;
      round(g, x0 + 0.055, y0 + 0.055, w - 0.11, h - 0.11, 0.03); g.stroke();
      g.textAlign = "center"; g.textBaseline = "alphabetic";
      g.fillStyle = "#86561f";
      g.font = '700 0.062px "HA Ornate", Georgia, serif';
      g.fillText("THIS WAY TO", 0, y0 + 0.16);
      g.fillStyle = "#6a1e2e";
      fitText(g, title, '400 {s}px "HA Script", "Snell Roundhand", cursive', 0.2, w - 0.2);
      g.fillText(title, 0, y0 + 0.4);
      g.fillStyle = "#7a4a2a";
      fitText(g, place, 'italic 600 {s}px "HA Serif", Georgia, serif', 0.075, w - 0.22);
      g.fillText(place, 0, y0 + 0.52);
    });
  }

  /* the resort's own entrance, across the path half-way to the invitation: a heritage-style main gate of warm
     sandstone, two stout pillars carrying brass lanterns under stepped caps, a deep fascia with the resort's
     name on a wine board, a low parapet with the couple's plaque, boundary walls running off both sides and
     the two leaves of an iron gate thrown open. It is one flat picture of the front (and a plainer one of the
     back, so no lettering is ever seen reversed), drawn in metres from the foot of the gate's middle: RG.half
     is the opening's half-width, RG.pw a pillar's width, RG.beam the height the fascia starts at and RG.fas
     how deep it is */
  var RG = { half: 4.0, pw: 1.3, beam: 3.85, fas: 1.8, wall: 7.4, w: 25.6, h: 7.8 };
  RG.top = RG.beam + RG.fas;
  RG.lantern = RG.top + 1.15;             // height of the middle of a pillar's lantern
  // where the strings of fairy lights hang on it, and the lanterns glow: [x, height] from the ground
  var RG_BULBS = (function () {
    var b = [], x;
    for (x = -RG.half - RG.pw; x <= RG.half + RG.pw + 0.01; x += 0.46) b.push([x, RG.top + 0.2]);
    [-1, 1].forEach(function (sd) {
      var lx = sd * (RG.half + RG.pw / 2);
      b.push([lx, RG.lantern], [lx, RG.lantern], [lx, RG.lantern]);
    });
    return b;
  })();

  function makeResortGate(front) {
    var STONE = "#d8b88a", STONE_D = "#b08a58", STONE_L = "#ecd5ab", SH = "#b99565";
    var GOLD = "#c99a3e", WINE = "#6a1e2e", IRON = "#1d1a1c";
    var HW = RG.half, PW = RG.pw, BB = RG.beam, FT = RG.top, OUT = HW + PW;
    var sd0 = 7;
    function rnd() { sd0 = (sd0 * 16807) % 2147483647; return sd0 / 2147483647; }
    return sheet(RG.w, RG.h, front ? 100 : 40, function (g) {
      function dot(x, y, r, c) { g.fillStyle = c; g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.fill(); }
      // a block of dressed sandstone: shaded across, in courses with staggered joints
      function stone(x, y, w, h) {   // y is the top, going up as negative; h is the height
        g.fillStyle = grad(g, x, x + w, [[0, SH], [0.3, STONE], [0.72, STONE_L], [1, SH]]);
        g.fillRect(x, y, w, h);
        g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
        var row = 0;
        for (var yy = y + h; yy > y; yy -= 0.3, row++) {
          g.fillStyle = "rgba(90,60,30,.3)"; g.fillRect(x, yy - 0.006, w, 0.013);
          for (var jx = x + (row % 2 ? 0.25 : 0.7); jx < x + w; jx += 0.9) { g.fillRect(jx, yy - 0.3, 0.012, 0.3); }
          if (rnd() < 0.5) { g.fillStyle = "rgba(255,240,210," + (0.05 + rnd() * 0.1).toFixed(2) + ")"; g.fillRect(x + rnd() * w * 0.6, yy - 0.3, w * 0.4, 0.3); }
        }
        g.restore();
      }

      // the boundary wall running off to either side: stone, a coping, recessed panels, an end pier
      var WL = OUT + RG.wall, WH = 2.3;
      [-1, 1].forEach(function (sd) {
        var x0 = sd < 0 ? -WL : OUT, ww = WL - OUT;
        stone(x0, -WH, ww, WH);
        g.fillStyle = STONE_D; g.fillRect(x0, -0.5, ww, 0.5);
        g.fillStyle = GOLD; g.fillRect(x0, -0.53, ww, 0.03);
        g.fillStyle = STONE_L; g.fillRect(x0 - 0.05, -(WH + 0.18), ww + 0.1, 0.18);
        g.fillStyle = GOLD; g.fillRect(x0 - 0.05, -(WH + 0.18), ww + 0.1, 0.025);
        var nn = Math.floor((ww - 0.8) / 1.7), sp = (ww - 0.8) / nn;
        for (var k = 0; k < nn; k++) {
          var nx = x0 + 0.4 + k * sp + sp / 2 - 0.55;
          g.fillStyle = "rgba(100,68,40,.25)"; g.fillRect(nx, -1.9, 1.1, 1.2);
          g.strokeStyle = GOLD; g.lineWidth = 0.025; g.strokeRect(nx + 0.05, -1.85, 1.0, 1.1);
          g.save(); g.translate(nx + 0.55, -1.3); g.rotate(Math.PI / 4); g.fillStyle = GOLD; g.fillRect(-0.09, -0.09, 0.18, 0.18); g.restore();
          g.fillStyle = STONE_L; g.fillRect(x0 + 0.4 + k * sp + sp - 0.07, -(WH - 0.05), 0.14, WH - 0.55);
        }
        var ex = sd < 0 ? x0 : x0 + ww - 0.55;
        stone(ex, -(WH + 0.55), 0.55, WH + 0.55);
        g.fillStyle = STONE_L; g.fillRect(ex - 0.06, -(WH + 0.7), 0.67, 0.16);
        g.fillStyle = GOLD; g.fillRect(ex - 0.06, -(WH + 0.7), 0.67, 0.025);
        g.fillStyle = STONE; g.beginPath(); g.moveTo(ex + 0.04, -(WH + 0.7)); g.lineTo(ex + 0.275, -(WH + 1.05)); g.lineTo(ex + 0.51, -(WH + 0.7)); g.closePath(); g.fill();
        dot(ex + 0.275, -(WH + 1.1), 0.05, GOLD);
      });

      // the two leaves of the iron gate, thrown open against the inside of the pillars
      [-1, 1].forEach(function (sd) {
        var lw = 1.7, lx = sd < 0 ? -HW : HW - lw, LH = 3.1;
        g.fillStyle = IRON;
        g.fillRect(lx, -LH, 0.07, LH - 0.12); g.fillRect(lx + lw - 0.07, -LH, 0.07, LH - 0.12);
        [0.2, 1.1, 2.0, LH - 0.1].forEach(function (yy) { g.fillRect(lx, -yy - 0.04, lw, 0.07); });
        for (var bx = lx + 0.16; bx < lx + lw - 0.1; bx += 0.14) {
          g.fillStyle = IRON; g.fillRect(bx, -LH, 0.035, LH - 0.12);
          g.fillStyle = GOLD; g.beginPath(); g.moveTo(bx - 0.03, -LH); g.lineTo(bx + 0.0175, -LH - 0.17); g.lineTo(bx + 0.065, -LH); g.closePath(); g.fill();
        }
        g.strokeStyle = GOLD; g.lineWidth = 0.035;
        g.beginPath(); g.arc(lx + lw / 2, -1.55, 0.42, 0, 6.2832); g.stroke();
        g.beginPath(); g.arc(lx + lw / 2, -1.55, 0.2, 0, 6.2832); g.stroke();
        dot(lx + lw / 2, -1.55, 0.06, GOLD);
      });

      // the pillars: sandstone courses, a plinth, a framed panel, a cornice, a stepped cap and a brass lantern
      [-1, 1].forEach(function (sd) {
        var l = sd < 0 ? -OUT : HW, cc = l + PW / 2;
        stone(l, -FT, PW, FT);
        g.fillStyle = STONE_D; g.fillRect(l - 0.12, -0.7, PW + 0.24, 0.7);
        g.fillStyle = STONE_L; g.fillRect(l - 0.18, -0.78, PW + 0.36, 0.1);
        g.fillStyle = GOLD; g.fillRect(l - 0.12, -0.7, PW + 0.24, 0.025);
        // the framed panel with gold diamonds
        g.fillStyle = "rgba(100,68,40,.22)"; g.fillRect(l + 0.18, -(FT - 0.45), PW - 0.36, FT - 1.6);
        g.strokeStyle = GOLD; g.lineWidth = 0.028; g.strokeRect(l + 0.23, -(FT - 0.5), PW - 0.46, FT - 1.7);
        for (var yy = 1.35; yy < FT - 0.8; yy += 0.5) {
          g.save(); g.translate(cc, -yy); g.rotate(Math.PI / 4);
          g.fillStyle = GOLD; g.fillRect(-0.07, -0.07, 0.14, 0.14);
          g.fillStyle = "#b8324a"; g.fillRect(-0.035, -0.035, 0.07, 0.07);
          g.restore();
        }
        // cornice and stepped cap
        g.fillStyle = STONE_L; g.fillRect(l - 0.2, -(FT + 0.24), PW + 0.4, 0.24);
        g.fillStyle = GOLD; g.fillRect(l - 0.2, -(FT + 0.24), PW + 0.4, 0.03); g.fillRect(l - 0.2, -(FT + 0.04), PW + 0.4, 0.025);
        g.fillStyle = stoneGrad(g, l, PW);
        g.fillRect(l - 0.04, -(FT + 0.42), PW + 0.08, 0.18);
        g.beginPath(); g.moveTo(l + 0.08, -(FT + 0.42)); g.lineTo(cc - 0.22, -(FT + 0.78)); g.lineTo(cc + 0.22, -(FT + 0.78)); g.lineTo(l + PW - 0.08, -(FT + 0.42)); g.closePath(); g.fill();
        // the lantern: a brass frame round warm glass, a little roof
        var ly = FT + 0.78;
        g.fillStyle = GOLD; g.fillRect(cc - 0.2, -(ly + 0.05), 0.4, 0.05);
        g.fillStyle = grad(g, cc - 0.16, cc + 0.16, [[0, "#f6c970"], [0.5, "#fff0c0"], [1, "#f1bd62"]]);
        g.fillRect(cc - 0.16, -(ly + 0.45), 0.32, 0.4);
        g.fillStyle = GOLD;
        g.fillRect(cc - 0.18, -(ly + 0.46), 0.03, 0.42); g.fillRect(cc + 0.15, -(ly + 0.46), 0.03, 0.42); g.fillRect(cc - 0.01, -(ly + 0.46), 0.02, 0.42);
        g.fillStyle = IRON; g.beginPath(); g.moveTo(cc - 0.24, -(ly + 0.45)); g.lineTo(cc, -(ly + 0.68)); g.lineTo(cc + 0.24, -(ly + 0.45)); g.closePath(); g.fill();
        dot(cc, -(ly + 0.72), 0.04, GOLD);
        // a strand of marigolds down the pillar's inner edge
        for (var b = 0, by = FT - 0.25; by > 0.95; b++, by -= 0.07) dot(sd * HW - sd * 0.045, -by, 0.034, b % 2 ? "#f39a1e" : "#ffc33a");
      });

      // the fascia across the top of the opening: stone, a gold edge, and the wine board with the name
      var FL = OUT + 0.14;
      stone(-FL, -FT, 2 * FL, RG.fas);
      g.fillStyle = GOLD; g.fillRect(-FL, -FT, 2 * FL, 0.05); g.fillRect(-FL, -BB - 0.05, 2 * FL, 0.05);
      g.fillStyle = "rgba(60,36,16,.3)"; g.fillRect(-HW, -BB, 2 * HW, 0.08);      // shadow under the beam
      var px = -(HW - 0.1), pw = 2 * (HW - 0.1), py = -(FT - 0.25), ph = RG.fas - 0.36;
      g.fillStyle = WINE; round(g, px, py, pw, ph, 0.07); g.fill();
      g.strokeStyle = GOLD; g.lineWidth = 0.02; round(g, px + 0.07, py + 0.07, pw - 0.14, ph - 0.14, 0.05); g.stroke();
      [[px + 0.2, py + 0.2], [px + pw - 0.2, py + 0.2], [px + 0.2, py + ph - 0.2], [px + pw - 0.2, py + ph - 0.2]].forEach(function (c) { dot(c[0], c[1], 0.035, GOLD); });
      if (front) {
        g.textAlign = "center"; g.textBaseline = "alphabetic";
        function spaced(s) { return s.split("").join(" "); }
        g.fillStyle = "#e9c874";
        g.font = '700 0.125px "HA Ornate", Georgia, serif';
        g.fillText(spaced("WELCOME TO"), 0, py + 0.3);
        fitText(g, "Atharva Greens Resort", '400 {s}px "HA Names", "HA Script", "Snell Roundhand", cursive', 0.78, pw - 1.0);
        g.fillStyle = "rgba(24,4,10,.55)"; g.fillText("Atharva Greens Resort", 0.014, py + 0.83 + 0.016);
        g.fillStyle = "#fbe9b4"; g.fillText("Atharva Greens Resort", 0, py + 0.83);
        g.fillStyle = "#e9c874";
        g.font = '700 0.14px "HA Ornate", Georgia, serif';
        g.fillText(spaced("REWA"), 0, py + ph - 0.17);
        [-1, 1].forEach(function (sd) {
          var dx = sd * 0.62, dy = py + ph - 0.2;
          g.beginPath(); g.moveTo(dx, dy - 0.05); g.lineTo(dx + 0.05, dy); g.lineTo(dx, dy + 0.05); g.lineTo(dx - 0.05, dy); g.closePath(); g.fill();
          g.fillRect(Math.min(dx + sd * 0.1, dx + sd * 0.7), dy - 0.006, 0.6, 0.012);
        });
      }
      // marigolds draped under the fascia, strands hanging from them
      for (var sb = 0; sb <= 80; sb++) {
        var u = sb / 80;
        dot(lerp(-HW, HW, u), -(BB - 0.04 - 0.3 * 4 * u * (1 - u)), 0.045, sb % 2 ? "#f39a1e" : "#ffc33a");
      }
      for (var hs = -HW + 0.2; hs < HW - 0.1; hs += 0.26) {
        var uu = (hs + HW) / (2 * HW), top = BB - 0.04 - 0.3 * 4 * uu * (1 - uu), len = 0.25 + 0.3 * Math.abs(Math.sin(hs * 7));
        for (var q = 0, yq = top - 0.07; yq > top - len; q++, yq -= 0.065) dot(hs, -yq, 0.028, q % 2 ? "#f39a1e" : "#ffc33a");
      }

      // the parapet along the top, with a raised block in the middle carrying the couple's plaque
      g.fillStyle = STONE_L; g.fillRect(-FL - 0.08, -(FT + 0.16), 2 * FL + 0.16, 0.16);
      g.fillStyle = GOLD; g.fillRect(-FL - 0.08, -(FT + 0.16), 2 * FL + 0.16, 0.025);
      stone(-1.7, -(FT + 1.0), 3.4, 0.86);
      g.fillStyle = STONE_L; g.fillRect(-1.85, -(FT + 1.14), 3.7, 0.14);
      g.fillStyle = GOLD; g.fillRect(-1.85, -(FT + 1.14), 3.7, 0.025);
      dot(-1.78, -(FT + 1.2), 0.06, GOLD); dot(1.78, -(FT + 1.2), 0.06, GOLD);
      g.fillStyle = WINE; round(g, -0.95, -(FT + 0.9), 1.9, 0.66, 0.06); g.fill();
      g.strokeStyle = GOLD; g.lineWidth = 0.02; round(g, -0.9, -(FT + 0.85), 1.8, 0.56, 0.04); g.stroke();
      if (front) {
        g.textAlign = "center"; g.textBaseline = "alphabetic"; g.fillStyle = "#fbe9b4";
        fitText(g, "H & A", '400 {s}px "HA Names", "HA Script", "Snell Roundhand", cursive', 0.4, 1.5);
        g.fillText("H & A", 0, -(FT + 0.9) + 0.45);
      } else dot(0, -(FT + 0.57), 0.07, GOLD);
    });
  }

  // the sandstone shading across a block, as a fill style (for the cap, which has no courses)
  function stoneGrad(g, l, w) {
    return grad(g, l, l + w, [[0, "#b99565"], [0.3, "#d8b88a"], [0.72, "#ecd5ab"], [1, "#b99565"]]);
  }

  function round(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
    g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r);
    g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y); g.closePath();
  }

  // set the largest font (up to size) at which text fits in width; font has "{s}" for the size
  function fitText(g, text, font, size, width) {
    g.font = font.replace("{s}", size.toFixed(4));
    var w = g.measureText(text).width;
    if (w > width) g.font = font.replace("{s}", (size * width / w).toFixed(4));
  }

  function makeGlow(inner, outer) {
    var c = canvasOf(128, 128), g = c.getContext("2d");
    var rg = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    rg.addColorStop(0, inner); rg.addColorStop(0.25, outer.replace("A", "0.55")); rg.addColorStop(0.6, outer.replace("A", "0.14")); rg.addColorStop(1, outer.replace("A", "0"));
    g.fillStyle = rg; g.fillRect(0, 0, 128, 128);
    return c;
  }

  function makePetal(col) {
    var c = canvasOf(64, 40), g = c.getContext("2d");
    g.fillStyle = col;
    g.beginPath(); g.moveTo(3, 21); g.bezierCurveTo(12, 2, 44, -2, 61, 13); g.bezierCurveTo(58, 31, 27, 41, 3, 21); g.fill();
    g.globalCompositeOperation = "source-atop";
    var hl = g.createLinearGradient(0, 0, 0, 40);
    hl.addColorStop(0, "rgba(255,255,255,.5)"); hl.addColorStop(0.55, "rgba(255,255,255,0)"); hl.addColorStop(1, "rgba(90,20,10,.22)");
    g.fillStyle = hl; g.fillRect(0, 0, 64, 40);
    return c;
  }

  /* ---------- the skyline: far hills, a palace and a fort, at the horizon ----------
     Points are directions: [the angle round from straight down the path, the height above the horizon as a
     slope]. The hills and the tree line go all the way round, for a guest turning to look about them; the
     palaces were drawn on the flat picture straight ahead (x and height in units of the focal length) and
     are turned into directions here */

  // a direction in the sky: an angle round from straight down the path, a height as a slope, and the angle's
  // sine and cosine (kept, so placing it on screen needs no trig)
  function skyDir(th, up) { return [th, up, Math.sin(th), Math.cos(th)]; }
  // ... from the flat picture ahead: x across and h up, per metre forward
  function flatDir(x, h) { var th = Math.atan(x); return skyDir(th, h * Math.cos(th)); }

  function makeSkyline() {
    var r = rng(2027);
    var layers = [[], []];
    var dir = flatDir;
    // far hills
    var hills = [];
    for (var a = -Math.PI; a <= Math.PI + 1e-9; a += 0.02) hills.push(skyDir(a, 0.012 + 0.018 * (0.5 + 0.5 * Math.sin(a * 3 + 1)) + 0.01 * Math.sin(a * 10)));
    layers[0].push({ ground: hills });
    // palaces: blocks, domes and minarets
    function rect(x, y, w, h) { return { pts: [dir(x, y), dir(x, y + h), dir(x + w, y + h), dir(x + w, y)] }; }
    function dome(x, y, w, h) {
      // (the outline of the old bezier dome, sampled)
      var c = [[x - w, y], [x - w * 1.2, y + h * 0.7], [x - w * 0.3, y + h * 0.8], [x, y + h],
               [x + w * 0.3, y + h * 0.8], [x + w * 1.2, y + h * 0.7], [x + w, y]];
      var pts = [];
      for (var half = 0; half < 2; half++) {
        var o = half * 3;
        for (var j = half ? 1 : 0; j <= 8; j++) {
          var t = j / 8, u = 1 - t;
          var bx = u * u * u * c[o][0] + 3 * u * u * t * c[o + 1][0] + 3 * u * t * t * c[o + 2][0] + t * t * t * c[o + 3][0];
          var by = u * u * u * c[o][1] + 3 * u * u * t * c[o + 1][1] + 3 * u * t * t * c[o + 2][1] + t * t * t * c[o + 3][1];
          pts.push(dir(bx, by));
        }
      }
      return { pts: pts };
    }
    function palace(c, s) {
      var shapes = [];
      shapes.push(rect(c - 0.16 * s, 0, 0.32 * s, 0.038 * s));
      shapes.push(rect(c - 0.09 * s, 0, 0.18 * s, 0.056 * s));
      shapes.push(dome(c, 0.056 * s, 0.045 * s, 0.06 * s));
      [-1, 1].forEach(function (sd) {
        shapes.push(dome(c + sd * 0.12 * s, 0.038 * s, 0.022 * s, 0.03 * s));
        shapes.push(rect(c + sd * 0.175 * s - 0.004 * s, 0, 0.008 * s, 0.1 * s));
        shapes.push(dome(c + sd * 0.175 * s, 0.1 * s, 0.008 * s, 0.012 * s));
      });
      return shapes;
    }
    layers[0] = layers[0].concat(palace(-0.62, 1)).concat(palace(1.15, 0.7));
    // the near tree line, with cypress spires
    var trees = [];
    for (a = -Math.PI; a <= Math.PI + 1e-9; a += 0.012) {
      var h = 0.008 + 0.012 * r();
      if (r() < 0.12) h += 0.03 + 0.03 * r();
      trees.push(skyDir(a, h));
    }
    layers[1].push({ ground: trees });
    layers[1] = layers[1].concat(palace(0.42, 0.45));
    return layers;
  }

  /* ---------- the world ---------- */

  window.HAResort = function (opts) {
    var back = opts.back, front = opts.front;
    var bg = back.getContext("2d"), fg = front.getContext("2d");
    var venues = opts.venues;
    var n = venues.length;
    var zGate = [0], len = opts.lengths;
    for (var i = 0; i < n - 1; i++) zGate.push(zGate[i] + len[i]);
    // the resort's entrance stands half-way along the first walk, where the road is at its widest swing and
    // runs dead straight, so the gate stands square across it
    var zResort = zGate[0] + len[0] * 0.5, rgate = null, rgateFonts = false;
    var pals = venues.map(function (v) { return palette(v.id); });

    var floor = makeFloor(), floorB = makeFloor(true);
    var S = {
      lamp: mipmap(makeLamp()), cypress: mipmap(makeCypress()), palm: mipmap(makePalm()), urn: mipmap(makeUrn()),
      bush: mipmap(makeBush()), chhatri: mipmap(makeChhatri()), curtain: mipmap(makeCurtain()),
      trees: TREES.map(function (o) { return mipmap(makeTree(o)); })
    };
    var shade = makeShade();
    var glowWarm = makeGlow("rgba(255,246,214,1)", "rgba(255,196,110,A)");
    var glowBulb = makeGlow("rgba(255,252,236,1)", "rgba(255,214,140,A)");
    var glowStar = makeGlow("rgba(255,255,255,1)", "rgba(200,210,255,A)");
    var petals = ["#f7b9c6", "#f2a24f", "#e5728b", "#ffd27a", "#fff1d6"].map(makePetal);
    var skyline = makeSkyline();
    var signs = [];            // drawn once the fonts are in

    // the road bends gently between the gates and runs dead straight for the last few metres to each one
    // (and the first few out of it), so a guest standing at a gate sees its painting square on
    var STRAIGHT = 0.12;
    function bend(z, slope) {    // the lateral offset of the road at z (or its slope)
      var i = segAt(z);
      if (i < 0) return 0;
      var u = (z - zGate[i]) / len[i];
      if (u <= STRAIGHT || u >= 1 - STRAIGHT) return 0;
      var w = (u - STRAIGHT) / (1 - 2 * STRAIGHT);
      var a = (i % 2 ? -1 : 1) * 2.1 * (len[i] / 52);
      return slope ? a * Math.PI * Math.sin(6.2832 * w) / ((1 - 2 * STRAIGHT) * len[i]) : a * (1 - Math.cos(6.2832 * w)) / 2;
    }
    function roadX(z) { return bend(z, false); }
    function roadDX(z) { return bend(z, true); }
    function segAt(z) {
      if (z < 0 || z >= zGate[n - 1]) return -1;
      var lo = 0, hi = n - 2;
      while (lo < hi) { var m = (lo + hi + 1) >> 1; if (zGate[m] <= z) lo = m; else hi = m - 1; }
      return lo;
    }

    /* everything standing along the road, sorted by distance */
    var things = [];
    (function () {
      var r = rng(99);
      function clear(z) {
        for (var g = 0; g < n; g++) if (z > zGate[g] - CLEAR_BEFORE && z < zGate[g] + CLEAR_AFTER) return false;
        return z < zGate[n - 1] + BEYOND;
      }
      function atResort(z) { return Math.abs(z - zResort) < 4.2; }
      // the approach to the main gate is kept bare: no lamps, urns, garlands or spires crowding in front of it
      function gateZone(z) { return z > zResort - 9 && z < zResort + 6; }
      var end = zGate[n - 1] + BEYOND;
      for (var z = 3; z < end; z += LAMP_EVERY) {
        if (clear(z) && !gateZone(z)) {
          things.push({ k: "lamp", x: -LAMP_X, z: z }, { k: "lamp", x: LAMP_X, z: z });
          things.push({ k: "lights", z: z + 0.01 });
        }
        if (clear(z + 3) && !gateZone(z + 3)) things.push({ k: "urn", x: -LAMP_X, z: z + 3 }, { k: "urn", x: LAMP_X, z: z + 3 });
        if (clear(z) && clear(z + LAMP_EVERY) && !gateZone(z) && !gateZone(z + LAMP_EVERY)) things.push({ k: "garland", z: z + LAMP_EVERY / 2, z0: z, z1: z + LAMP_EVERY });
        // one cypress spire behind each urn, so the avenue reads as a rhythm rather than a hedge
        if (clear(z + 3) && !gateZone(z + 3.4)) things.push({ k: "cypress", x: -2.55, z: z + 3.4 }, { k: "cypress", x: 2.55, z: z + 3.4 });
      }
      for (z = 6; z < end; z += 12) {
        if (clear(z) && !atResort(z)) things.push({ k: "palm", x: -4.6 - r() * 0.8, z: z });
        if (clear(z + 6) && !atResort(z + 6)) things.push({ k: "palm", x: 4.6 + r() * 0.8, z: z + 6 });
      }
      for (z = 4; z < end; z += 9) {
        var sd = r() < 0.5 ? -1 : 1;
        if (clear(z) && !atResort(z)) things.push({ k: "bush", x: sd * (3.3 + r() * 0.4), z: z });
      }
      for (z = 2; z < end; z += 3.2 + r() * 3) {
        var tt = (r() * 3) | 0, tx = (r() < 0.5 ? -1 : 1) * (7.5 + r() * 9);
        if (!(Math.abs(z - zResort) < 3 && Math.abs(tx) < 14)) things.push({ k: "tree", t: tt, x: tx, z: z });
      }
      for (z = 20; z < end; z += 44) {
        things.push({ k: "chhatri", x: ((z / 44) | 0) % 2 ? -11.5 : 12, z: z });
      }
      for (var s = 0; s < n - 1; s++) {
        var zs = zGate[s] + Math.round(len[s] * 0.5 / LAMP_EVERY) * LAMP_EVERY + 3 + 0.8;
        if (s === 0) zs = zResort + 11.3;     // (the first signpost stands beyond the gate)
        things.push({ k: "sign", x: 2.02, z: zs, to: s + 1 });
      }
      for (var gi = 0; gi < n; gi++) {
        var ux = FRAME_W / 2 + GATE_SIDE + 0.78;
        things.push({ k: "gateurn", x: -ux, z: zGate[gi] - 0.35, gate: gi }, { k: "gateurn", x: ux, z: zGate[gi] - 0.35, gate: gi });
      }
      if (n > 1) things.push({ k: "resortgate", x: 0, z: zResort });
      things.sort(function (a, b) { return a.z - b.z; });
    })();

    function firstAt(z) {          // index of the first thing at or beyond z
      var lo = 0, hi = things.length;
      while (lo < hi) { var m = (lo + hi) >> 1; if (things[m].z < z) lo = m + 1; else hi = m; }
      return lo;
    }

    /* ---------- screen ---------- */
    var M = { W: 1, H: 1, dpr: 1, F: 1, hy: 0, cx: 0, D0: 2.6 };

    function resize(m) {
      var dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      var w = Math.round(m.W * dpr), h = Math.round(m.H * dpr);
      [back, front].forEach(function (c) { if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } });
      // the camera's focal length follows the painting, so a painting at distance D0 fills its frame exactly;
      // phones held upright get a wider lens, so the sides of the path are not all cut off
      var f = m.fh * (m.W / m.H < 0.75 ? 0.8 : 0.95);
      M = {
        W: w, H: h, dpr: dpr, F: f * dpr, cx: w / 2,
        hy: (m.fy0 + m.fh * HORIZON) * dpr,
        D0: CAM_H * f / (m.fh * (1 - HORIZON)),
        css: m
      };
    }

    // yaw: how far the guest has turned their head to look about them (radians, to the right)
    function view(z, amp, yaw) {
      // a small step in the camera while walking (amp 0 standing still)
      var st = z / 0.72;
      yaw = yaw || 0;
      return {
        z: z,
        x: roadX(z) + 0.028 * amp * Math.sin(Math.PI * st),
        hd: 0.62 * roadDX(z),
        y: CAM_H + 0.02 * amp * (Math.cos(2 * Math.PI * st) - 1) / 2,
        yaw: yaw, cs: Math.cos(yaw), sn: yaw ? Math.sin(yaw) : 0
      };
    }

    // screen position (canvas px) of a world point; null behind the camera. (The camera faces down the
    // road, leaning with its bends, hd, and then turns by the guest's yaw; d is the depth along the view)
    var P = { x: 0, y: 0, k: 0, d: 0 };
    function proj(v, X, Y, Z) {
      var b = Z - v.z, a = X - v.x - v.hd * b;
      var d = a * v.sn + b * v.cs;
      if (d < NEAR) return null;
      var k = M.F / d;
      P.x = M.cx + (a * v.cs - b * v.sn) * k;
      P.y = M.hy + (v.y - Y) * k;
      P.k = k; P.d = d;
      return P;
    }

    // where a direction in the sky (a skyDir: the skyline, the sun and moon, stars, fireworks) is on screen, into
    // SK. It leans with the path's bend as the ground does (by f of it: the far hills a little less), then turns
    // with the head. false if it is behind or far out to the side
    var SK = { x: 0, y: 0 };
    function skyAt(q, v, f) {
      var c = q[3], a = q[2] - v.hd * f * c;
      var d = a * v.sn + c * v.cs;
      if (d < 0.08 * Math.sqrt(a * a + c * c)) return false;
      SK.x = M.cx + M.F * (a * v.cs - c * v.sn) / d;
      SK.y = M.hy - M.F * q[1] / d;
      return true;
    }

    function fog(d) { return 1 - Math.exp(-Math.pow(d / 95, 1.4)); }

    // the painting of venue i: where the foot of its frame is (CSS px) and how much it is scaled
    function gateScreen(v, i) {
      var p = proj(v, roadX(zGate[i]), 0, zGate[i]);
      if (!p) return null;
      return { x: p.x / M.dpr, y: p.y / M.dpr, s: M.D0 / p.d, d: p.d };
    }

    /* ---------- drawing ---------- */

    var glows = [];   // collected while drawing, drawn after the tint so the lights stay bright

    function palAt(z) {
      var i = segAt(z);
      if (z < 0) return pals[0];
      if (i < 0) return pals[n - 1];
      var u = (z - zGate[i]) / len[i];
      return blend(pals[i], pals[i + 1], smooth((u - 0.12) / 0.78));
    }

    function drawSkyline(g, v, p) {
      var F = M.F, base = M.hy + 1;
      var cols = [lit(mix(p.hor, [90, 100, 110], 0.28), { night: 0, warm: 0 }), mix(p.hor, [52, 70, 58], 0.5)];
      // (the long outlines round the horizon are cut off just past the screen's edges)
      var off = base - M.hy, pad = 0.05 * F;
      for (var L = 0; L < 2; L++) {
        g.fillStyle = rgba(cols[L]);
        var f = L ? 1 : 0.85;
        skyline[L].forEach(function (s) {
          g.beginPath();
          var j, q;
          if (s.ground) {
            var x = 0, any = false;
            for (j = 0; j < s.ground.length; j++) {
              if (!skyAt(s.ground[j], v, f) || SK.x < -pad || SK.x > M.W + pad) continue;
              x = SK.x;
              if (!any) { g.moveTo(x, base); any = true; }
              g.lineTo(x, SK.y + off);
            }
            if (!any) return;
            g.lineTo(x, base);
          } else {
            for (j = 0; j < s.pts.length; j++) {
              if (!skyAt(s.pts[j], v, f)) return;
              if (j) g.lineTo(SK.x, SK.y + off); else g.moveTo(SK.x, SK.y + off);
            }
            g.closePath();
          }
          g.fill();
        });
      }
    }

    /* The floor, two px rows at a time. Each row is a straight line across the ground, d ahead along the
       view; the texture (metres U across from its left edge, W along the path) is laid along it as a pattern
       under the matching transform. The road bends, so on a row cutting across it at a slant (a guest
       looking to the side) the bend is taken as straight from where the row crosses the road: the path is
       exact there, and the error goes to the lawn, where nobody can see it. Looking straight ahead each row
       is one distance and the floor is exact */
    function drawFloor(g, v) {
      var F = M.F, hy = M.hy, H = M.H, W = M.W, cx = M.cx;
      var cs = v.cs, sn = v.sn, hd = v.hd, rh = 2;
      g.fillStyle = floor.lawn;
      g.fillRect(0, hy, W, H - hy);
      for (var y = Math.max(0, Math.ceil(hy + 1)); y < H; y += rh) {
        var yc = y + rh / 2, dy = yc - hy;
        var d = v.y * F / dy;
        if (d > FAR) continue;
        // the row's middle is d ahead; along the row each px is ex metres, sideways to the view
        var ex = d / F, b0 = d * cs, Z0 = v.z + b0, X0 = v.x + d * sn + hd * b0;
        var zx = -ex * sn, xx = ex * cs + hd * zx;           // metres along the path and across, per px
        var t = 0;
        if (zx) for (var it = 0; it < 3; it++) {            // where the row crosses the road (px from the middle)
          var Zt = Z0 + t * zx, f1 = xx - roadDX(Zt) * zx;
          if (Math.abs(f1) < 1e-9) break;
          t = Math.max(-cx, Math.min(W - cx, t - (X0 + t * xx - roadX(Zt)) / f1));
        }
        var Zs = Z0 + t * zx, rs = roadX(Zs), ss = roadDX(Zs);
        var U0 = X0 - rs - ss * (Z0 - Zs) + TEX_X;
        var Ux = xx - ss * zx, Wx = zx;                      // per px along the row
        var e = d / dy;                                      // (metres nearer per px down the screen)
        var Uy = -e * (sn + (hd - ss) * cs), Wy = -e * cs;   // per px down
        // only the part of the row the texture covers (beyond it the ground is plain lawn)
        var x0 = 0, x1 = W;
        if (Math.abs(Ux) > 1e-9) {
          var xa = cx - U0 / Ux, xb = cx + (2 * TEX_X - U0) / Ux, mg = Math.abs(Uy * rh / Ux) + 1;
          x0 = Math.max(0, Math.floor(Math.min(xa, xb) - mg)); x1 = Math.min(W, Math.ceil(Math.max(xa, xb) + mg));
        } else if (U0 < 0 || U0 > 2 * TEX_X) continue;
        if (x1 <= x0) continue;
        var det = Ux * Wy - Uy * Wx;
        if (Math.abs(det) < 1e-12) continue;
        // which copy: across and along the path, each as fine as the screen samples it (along a row, or from
        // row to row: looking ahead the first is across and the second along, looking sideways the other way
        // round). Past FLOOR_BLUR_FROM metres both are made coarser by a blur that grows with the distance (a
        // level more for every doubling, times FLOOR_BLUR), so the far path goes soft gradually. The levels
        // are not whole numbers: each row is a mix of the four copies around them, so there is no step anywhere
        var blur = d > FLOOR_BLUR_FROM ? FLOOR_BLUR * Math.log(d / FLOOR_BLUR_FROM) / Math.LN2 : 0;
        var su = Math.max(Math.abs(Ux), Math.abs(Uy) * rh * 0.643), sw = Math.max(Math.abs(Wx), Math.abs(Wy) * rh * 0.643);
        var fx = Math.max(0, Math.min(FLOOR_LX, Math.log(TEX_PPM * su) / Math.LN2 + blur));
        var fy = Math.max(0, Math.min(FLOOR_LY, Math.log(TEX_PPM * sw) / Math.LN2 + blur));
        var lx = Math.floor(fx), ax = lx < FLOOR_LX ? fx - lx : 0;
        var ly = Math.floor(fy), ay = ly < FLOOR_LY ? fy - ly : 0;
        // the texture on the screen: screen px per metre of U (A, B) and of W (C, D), and where U = W = 0 is
        var w0 = ((Z0 % TEX_Z) + TEX_Z) % TEX_Z;
        var A = Wy / det, B = -Wx / det, C = -Uy / det, D = Ux / det;
        var E = cx - A * U0 - C * w0, G = yc - B * U0 - D * w0;
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.beginPath();
        g.rect(x0, y, x1 - x0, rh);
        // (laid one over another with these opacities they add up to the bilinear mix)
        var fl = Zs >= zGate[0] && Zs < zResort ? floorB : floor;      // bare sandstone up to the gate, the runner after it
        floorFill(g, floorTex(fl, ly, lx), 1, A, B, C, D, E, G);
        if (ax > 0.004) floorFill(g, floorTex(fl, ly, lx + 1), ax, A, B, C, D, E, G);
        if (ay > 0.004) {
          floorFill(g, floorTex(fl, ly + 1, lx), (1 - ax) * ay / (1 - ax * ay), A, B, C, D, E, G);
          if (ax > 0.004) floorFill(g, floorTex(fl, ly + 1, lx + 1), ax * ay, A, B, C, D, E, G);
        }
      }
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = 1;
    }

    // (the row's rectangle is already the path, in screen px: the transform set here only places the pattern)
    function floorFill(g, tex, alpha, A, B, C, D, E, G) {
      g.setTransform(A / tex.px, B / tex.px, C / tex.py, D / tex.py, E, G);
      g.globalAlpha = alpha;
      g.fillStyle = tex.pat;
      g.fill();
    }

    // a copy of the floor, halved ly times along and lx across, as a pattern repeating along the path
    function floorTex(fl, ly, lx) {
      var row = fl[ly], t = row[lx];
      if (!t) {
        var fi = floorTex(fl, ly, lx - 1).img;
        t = row[lx] = floorCopy(fi, fi.width / 2, fi.height);
      }
      if (!t.pat) t.pat = bg.createPattern(t.img, "repeat-y");
      return t;
    }

    function floorHaze(g, v, p) {
      var F = M.F, hy = M.hy, H = M.H;
      var gr = g.createLinearGradient(0, hy, 0, H);
      var hz = p.hor;
      [FAR, 150, 100, 70, 45, 28, 16, 9].forEach(function (d) {
        var y = hy + v.y * F / d;
        var t = clamp01((y - hy) / (H - hy));
        gr.addColorStop(t, rgba(hz, fog(d)));
      });
      gr.addColorStop(0, rgba(hz, 1));
      g.fillStyle = gr;
      g.fillRect(0, hy - 1, M.W, H - hy + 1);
    }

    function sprite(g, s, v, X, Z, scale, alpha) {
      var p = proj(v, X, 0, Z);
      if (!p) return null;
      var w = s.w * p.k * (scale || 1), h = s.h * p.k * (scale || 1);
      if (p.x + w / 2 < 0 || p.x - w / 2 > M.W || p.y - h > M.H || p.y < 0) return p;
      g.globalAlpha = alpha;
      var img = s.img;
      if (s.mips) for (var l = 1; l < s.mips.length && s.mips[l].height >= h; l++) img = s.mips[l];
      g.drawImage(img, p.x - w / 2, p.y - h, w, h);
      return p;
    }

    // a soft shadow on the ground, rw by rd metres across (falling a little to the left, away from the sun)
    function shadow(g, v, X, Z, rw, rd, alpha) {
      var p = proj(v, X - rw * 0.12, 0, Z);
      if (!p) return;
      var w = 2 * rw * p.k, h = 2 * rd * p.k * v.y / p.d;
      if (w < 2 || p.x + w / 2 < 0 || p.x - w / 2 > M.W || p.y - h / 2 > M.H) return;
      g.globalAlpha = alpha;
      g.drawImage(shade, p.x - w / 2, p.y - h / 2, w, h);
    }

    function addGlow(img, x, y, size, a) {
      if (a > 0.01 && size > 0.4) glows.push(img, x, y, size, a);
    }

    // a catenary of lights (and the wire) between two world points
    function lightString(g, v, x0, y0, z0, x1, y1, z1, sag, nb, light, fogA) {
      // (a guest looking to the side can have one end behind them: the wire breaks off there)
      var pts = [], k0 = 0;
      for (var j = 0; j <= nb; j++) {
        var u = j / nb;
        var X = lerp(x0, x1, u), Y = lerp(y0, y1, u) - sag * 4 * u * (1 - u), Z = lerp(z0, z1, u);
        var q = proj(v, X, Y, Z);
        if (q) { pts.push(q.x, q.y, q.k); if (!k0) k0 = q.k; } else pts.push(0, 0, 0);
      }
      if (!k0) return;
      g.globalAlpha = fogA * 0.7;
      g.strokeStyle = "#2a2018";
      g.lineWidth = Math.max(0.6, k0 * 0.008);
      g.beginPath();
      for (j = 0; j < pts.length; j += 3) {
        if (!pts[j + 2]) continue;
        if (j && pts[j - 1]) g.lineTo(pts[j], pts[j + 1]); else g.moveTo(pts[j], pts[j + 1]);
      }
      g.stroke();
      for (j = 3; j < pts.length - 3; j += 3) {
        var kk = pts[j + 2];
        if (!kk) continue;
        g.globalAlpha = fogA;
        g.fillStyle = "#fff2c8";
        g.fillRect(pts[j] - kk * 0.012, pts[j + 1] - kk * 0.012, kk * 0.024 + 0.5, kk * 0.024 + 0.5);
        addGlow(glowBulb, pts[j], pts[j + 1], kk * (0.16 + 0.12 * light), light * (0.55 + 0.45 * fogA));
      }
    }

    // a marigold garland draped between two points
    function garland(g, v, x0, y0, z0, x1, y1, z1, sag, fogA) {
      var nb = 14, last = null;
      g.globalAlpha = fogA;
      for (var j = 0; j <= nb; j++) {
        var u = j / nb;
        var q = proj(v, lerp(x0, x1, u), lerp(y0, y1, u) - sag * 4 * u * (1 - u), lerp(z0, z1, u));
        if (!q) { last = null; continue; }
        var rad = Math.max(0.5, q.k * 0.032);
        if (last) {
          g.strokeStyle = j % 2 ? "#f39a1e" : "#ffc33a";
          g.lineWidth = rad * 2;
          g.lineCap = "round";
          g.beginPath(); g.moveTo(last[0], last[1]); g.lineTo(q.x, q.y); g.stroke();
        }
        last = [q.x, q.y];
      }
    }

    function drawThing(g, t, v, p, light) {
      var rx = roadX(t.z);
      var d = t.z - v.z;
      if (v.sn) d = Math.max(0, (rx + (t.x || 0) - v.x - v.hd * d) * v.sn + d * v.cs);   // (looking aside)
      var fa = 1 - 0.95 * fog(d);
      if (fa < 0.02) return;
      var q;
      switch (t.k) {
        case "lamp":
          shadow(g, v, rx + t.x, t.z, 0.22, 0.16, fa * 0.5);
          q = sprite(g, S.lamp, v, rx + t.x, t.z, 1, fa);
          if (q) {
            var ly = q.y - 2.97 * q.k;
            addGlow(glowWarm, q.x, ly, q.k * (0.9 + 0.9 * light), (0.25 + 0.75 * light) * (0.6 + 0.4 * fa));
            // a pool of light on the ground below
            if (light > 0.15 && d < 60) glows.push("pool", q.x, q.y, q.k, light * 0.55 * fa);
          }
          break;
        case "lights":
          lightString(g, v, rx - LAMP_X, 3.02, t.z, rx + LAMP_X, 3.02, t.z, 0.42, 12, light, fa);
          break;
        case "garland":
          var r0 = roadX(t.z0), r1 = roadX(t.z1);
          [-1, 1].forEach(function (sd) {
            garland(g, v, r0 + sd * LAMP_X, 2.62, t.z0, r1 + sd * LAMP_X, 2.62, t.z1, 0.55, fa);
            lightString(g, v, r0 + sd * LAMP_X, 3.0, t.z0, r1 + sd * LAMP_X, 3.0, t.z1, 0.5, 10, light, fa);
          });
          break;
        case "urn":
          shadow(g, v, rx + t.x, t.z, 0.3, 0.22, fa * 0.6);
          sprite(g, S.urn, v, rx + t.x, t.z, 1, fa);
          break;
        case "gateurn":
          shadow(g, v, rx + t.x, t.z, 0.38, 0.28, fa * 0.6);
          sprite(g, S.urn, v, rx + t.x, t.z, 1.25, fa);
          break;
        case "cypress":
          shadow(g, v, rx + t.x, t.z, 0.62, 0.5, fa * 0.8);
          sprite(g, S.cypress, v, rx + t.x, t.z, 1, fa);
          break;
        case "palm":
          shadow(g, v, rx + t.x + 0.5, t.z, 1.5, 1.1, fa * 0.45);
          sprite(g, S.palm, v, rx + t.x, t.z, 1, fa);
          break;
        case "bush":
          shadow(g, v, rx + t.x, t.z, 0.85, 0.55, fa * 0.8);
          sprite(g, S.bush, v, rx + t.x, t.z, 1, fa);
          break;
        case "tree":
          var tr = S.trees[t.t];
          shadow(g, v, rx + t.x, t.z, tr.w * 0.36, tr.w * 0.26, fa * 0.7);
          sprite(g, tr, v, rx + t.x, t.z, 1, fa);
          break;
        case "chhatri":
          q = sprite(g, S.chhatri, v, rx + t.x, t.z, 1, fa);
          break;
        case "sign":
          var sg = signs[t.to];
          if (sg) sprite(g, sg, v, rx + t.x, t.z, 1, fa);
          break;
        case "resortgate":
          if (rgate) {
            facade(g, v, t.z >= v.z ? rgate.front : rgate.back, rx, t.z, fa);
            for (var bi = 0; bi < RG_BULBS.length; bi++) {
              q = proj(v, rx + RG_BULBS[bi][0], RG_BULBS[bi][1], t.z);
              if (q) addGlow(glowBulb, q.x, q.y, q.k * (0.1 + 0.14 * light), (0.25 + 0.75 * light) * fa);
            }
          }
          break;
      }
    }

    /* a flat picture standing upright across the road at Z, centred on X with its foot on the ground (the
       resort's gate). Looking straight down the road it is one drawImage; with the head turned it is drawn in
       thin vertical strips, each as wide and tall as that bit of the picture is on screen (a vertical picture
       stays vertical, so a strip needs nothing more) */
    function facade(g, v, tex, X, Z, alpha) {
      var wm = tex.w, hm = tex.h, b = Z - v.z, img, l, h, q;
      g.globalAlpha = alpha;
      if (!v.sn) {
        q = proj(v, X, 0, Z);
        if (!q) return;
        var w = wm * q.k;
        h = hm * q.k;
        if (q.x + w / 2 < 0 || q.x - w / 2 > M.W || q.y - h > M.H || q.y < 0) return;
        img = tex.img;
        for (l = 1; l < tex.mips.length && tex.mips[l].height >= h; l++) img = tex.mips[l];
        g.drawImage(img, q.x - w / 2, q.y - h, w, h);
        return;
      }
      // the depth along the view of the picture's left edge, and how it grows across it
      var a0 = X - wm / 2 - v.x - v.hd * b, d0 = a0 * v.sn + b * v.cs, dd = wm * v.sn, lim = NEAR * 2, u0 = 0, u1 = 1;
      if (dd > 0) u0 = Math.max(0, (lim - d0) / dd);
      else if (dd < 0) u1 = Math.min(1, (lim - d0) / dd);
      else if (d0 < lim) return;
      if (u1 - u0 < 1e-4) return;
      function sx(u) { return M.cx + ((a0 + u * wm) * v.cs - b * v.sn) * M.F / (d0 + u * dd); }
      var xa = sx(u0), xb = sx(u1);
      if (Math.max(xa, xb) < 0 || Math.min(xa, xb) > M.W) return;
      var N = Math.max(12, Math.min(320, Math.ceil(Math.abs(xb - xa) / 3))), prev = xa, ua = u0;
      for (var j = 1; j <= N; j++) {
        var ub = u0 + (u1 - u0) * j / N, xe = sx(ub), lo = Math.min(prev, xe), hi = Math.max(prev, xe);
        if (hi >= 0 && lo <= M.W) {
          var k = M.F / (d0 + (ua + ub) / 2 * dd);
          h = hm * k;
          img = tex.img;
          for (l = 1; l < tex.mips.length && tex.mips[l].height >= h; l++) img = tex.mips[l];
          g.drawImage(img, ua * img.width, 0, (ub - ua) * img.width, img.height, lo, M.hy + v.y * k - h, hi - lo + 0.6, h);
        }
        prev = xe; ua = ub;
      }
    }

    /* the gate in front of each painting: marble pillars topped with chhatris, a lintel hung with marigolds
       and a crown with the name of the place */
    var IV = "#f5eddf", IV_SH = "#d6c8ae", GOLD = "#c99a3e", GOLD_D = "#8f6420", WINE = "#6a1e2e";

    function drawGate(g, v, gi, alpha, light) {
      var z = zGate[gi];
      var q = proj(v, roadX(z), 0, z);
      if (!q) return;
      var k = q.k, x0 = q.x, y0 = q.y;
      // the opening is wider and taller than the painting, the gap hung with marigolds (on a phone standing
      // at the gate, the pillars and lintel are just off the screen)
      var hw = FRAME_W / 2 + GATE_SIDE, H = FRAME_H + GATE_TOP;
      var halfW = (hw + 0.62) * k;
      if (x0 + halfW < 0 || x0 - halfW > M.W || y0 - (H + 1.5) * k > M.H) return;
      g.save();
      g.globalAlpha = alpha;
      g.setTransform(k, 0, 0, k, x0, y0);
      var marble = g.createLinearGradient(-hw - 0.6, 0, hw + 0.6, 0);
      marble.addColorStop(0, IV_SH); marble.addColorStop(0.45, IV); marble.addColorStop(0.7, "#fffaf0"); marble.addColorStop(1, IV_SH);

      // the marigold curtain in the opening, its tops behind the lintel and its sides behind the pillars
      var cu = S.curtain, ci = cu.img, ch = cu.h * k;
      for (var l = 1; l < cu.mips.length && cu.mips[l].height >= ch; l++) ci = cu.mips[l];
      g.drawImage(ci, -cu.w / 2, -cu.h, cu.w, cu.h);

      // pillars
      [-1, 1].forEach(function (sd) {
        var xi = sd * hw, xo = sd * (hw + 0.42);
        var l = Math.min(xi, xo), w = 0.42;
        g.fillStyle = marble;
        g.fillRect(l, -(H + 0.1), w, H + 0.1);
        g.fillRect(l - 0.04, -0.34, w + 0.08, 0.34);                   // plinth
        g.fillStyle = "rgba(120,90,50,.25)"; g.fillRect(l - 0.04, -0.36, w + 0.08, 0.02);
        g.fillStyle = sd < 0 ? "rgba(90,70,40,.18)" : "rgba(255,255,255,.25)";
        g.fillRect(sd < 0 ? l : l + w - 0.05, -(H + 0.1), 0.05, H - 0.24);
        // inlaid panel with a vine of flowers
        var px = l + 0.08, pw = w - 0.16;
        g.strokeStyle = GOLD; g.lineWidth = 0.014;
        g.strokeRect(px, -(H - 0.14), pw, H - 0.6);
        for (var yy = 0.6; yy < H - 0.2; yy += 0.15) {
          var cxp = px + pw / 2 + Math.sin(yy * 9) * pw * 0.22;
          g.fillStyle = (Math.round(yy / 0.15) % 2) ? "#b8324a" : "#3f7a3a";
          g.beginPath(); g.arc(cxp, -yy, 0.022, 0, 6.2832); g.fill();
        }
        // capital
        g.fillStyle = marble; g.fillRect(l - 0.05, -(H + 0.28), w + 0.1, 0.18);
        g.fillStyle = GOLD; g.fillRect(l - 0.05, -(H + 0.12), w + 0.1, 0.022); g.fillRect(l - 0.05, -(H + 0.28), w + 0.1, 0.022);
        // a little chhatri on top
        var cc = (xi + xo) / 2, cb = -(H + 0.28);
        g.fillStyle = marble; g.fillRect(cc - 0.26, cb - 0.05, 0.52, 0.05);
        g.fillStyle = "rgba(90,60,40,.35)"; g.fillRect(cc - 0.16, cb - 0.36, 0.32, 0.31);
        g.fillStyle = marble;
        g.fillRect(cc - 0.2, cb - 0.36, 0.045, 0.31); g.fillRect(cc + 0.155, cb - 0.36, 0.045, 0.31);
        g.beginPath(); g.moveTo(cc - 0.3, cb - 0.36); g.lineTo(cc + 0.3, cb - 0.36); g.lineTo(cc + 0.24, cb - 0.42); g.lineTo(cc - 0.24, cb - 0.42); g.closePath(); g.fill();
        g.beginPath(); g.moveTo(cc - 0.2, cb - 0.42);
        g.bezierCurveTo(cc - 0.25, cb - 0.6, cc - 0.06, cb - 0.66, cc, cb - 0.76);
        g.bezierCurveTo(cc + 0.06, cb - 0.66, cc + 0.25, cb - 0.6, cc + 0.2, cb - 0.42); g.closePath(); g.fill();
        g.fillStyle = GOLD; g.fillRect(cc - 0.008, cb - 0.88, 0.016, 0.12);
        g.beginPath(); g.arc(cc, cb - 0.79, 0.025, 0, 6.2832); g.fill();
        // marigold strands down the inner edge of the pillar
        for (var b = 0; b < 46; b++) {
          var by = H + 0.05 - b * 0.05;
          if (by < 0.9) break;
          g.fillStyle = b % 2 ? "#f39a1e" : "#ffc33a";
          g.beginPath(); g.arc(xi + sd * 0.035, -by, 0.026, 0, 6.2832); g.fill();
        }
        g.fillStyle = "#3f7a3a";
        g.beginPath(); g.ellipse(xi + sd * 0.035, -0.86, 0.02, 0.05, 0, 0, 6.2832); g.fill();
      });

      // lintel
      var L = hw + 0.47;
      g.fillStyle = marble; g.fillRect(-L, -(H + 0.28), 2 * L, 0.28);
      g.fillStyle = GOLD; g.fillRect(-L, -(H + 0.03), 2 * L, 0.03); g.fillRect(-L, -(H + 0.28), 2 * L, 0.025);
      for (var ro = -L + 0.16; ro < L - 0.1; ro += 0.2) {
        g.fillStyle = GOLD; g.beginPath(); g.arc(ro, -(H + 0.155), 0.04, 0, 6.2832); g.fill();
        g.fillStyle = "#b8324a"; g.beginPath(); g.arc(ro, -(H + 0.155), 0.018, 0, 6.2832); g.fill();
      }
      // a marigold swag along the lintel
      for (var sb = 0; sb <= 40; sb++) {
        var u = sb / 40, sx = lerp(-hw - 0.05, hw + 0.05, u);
        var sy = -(H + 0.24) + 0.17 * 4 * u * (1 - u);
        g.fillStyle = sb % 2 ? "#f39a1e" : "#ffc33a";
        g.beginPath(); g.arc(sx, sy, 0.03, 0, 6.2832); g.fill();
      }

      // the crown: an ogee arch with the name of the place
      var cb2 = -(H + 0.28), cw = 1.0;
      g.fillStyle = marble;
      g.beginPath();
      g.moveTo(-cw, cb2);
      g.bezierCurveTo(-cw, cb2 - 0.5, -0.34, cb2 - 0.52, -0.12, cb2 - 0.8);
      g.quadraticCurveTo(0, cb2 - 0.9, 0, cb2 - 1.0);
      g.quadraticCurveTo(0, cb2 - 0.9, 0.12, cb2 - 0.8);
      g.bezierCurveTo(0.34, cb2 - 0.52, cw, cb2 - 0.5, cw, cb2);
      g.closePath(); g.fill();
      g.strokeStyle = GOLD; g.lineWidth = 0.03; g.stroke();
      g.fillStyle = GOLD;
      g.beginPath(); g.arc(0, cb2 - 1.06, 0.06, 0, 6.2832); g.fill();
      g.fillRect(-0.012, cb2 - 1.3, 0.024, 0.24);
      g.beginPath(); g.ellipse(0, cb2 - 1.0, 0.09, 0.025, 0, 0, 6.2832); g.fill();
      // plaque
      var pw2 = 1.12, ph = 0.38, pxl = -pw2 / 2, pyt = cb2 - 0.46;
      g.fillStyle = WINE; round(g, pxl, pyt, pw2, ph, 0.05); g.fill();
      g.fillStyle = "#fff8e9"; round(g, pxl + 0.025, pyt + 0.025, pw2 - 0.05, ph - 0.05, 0.035); g.fill();
      g.strokeStyle = GOLD; g.lineWidth = 0.008; round(g, pxl + 0.05, pyt + 0.05, pw2 - 0.1, ph - 0.1, 0.025); g.stroke();
      g.fillStyle = WINE; g.textAlign = "center"; g.textBaseline = "alphabetic";
      var title = venues[gi].title;
      fitText(g, title, '400 {s}px "HA Script", "Snell Roundhand", cursive', 0.25, pw2 - 0.2);
      g.fillText(title, 0, pyt + ph * 0.72);
      g.restore();

      // fairy lights along the crown and the lintel
      var pts = [];
      for (var f = 0; f <= 16; f++) {
        var t = f / 16, bx, byy;
        // walk the crown's outline: up the left curve to the tip, down the right
        var side = t < 0.5 ? -1 : 1, s2 = t < 0.5 ? t * 2 : (1 - t) * 2;
        bx = side * cw * (1 - s2 * 0.88); byy = cb2 - 0.04 - (1 - Math.pow(1 - s2, 1.6)) * 0.86;
        pts.push(bx, byy);
      }
      for (f = 0; f <= 12; f++) pts.push(-L + 2 * L * f / 12, -(H + 0.3));
      for (var j = 0; j < pts.length; j += 2) {
        var gx = x0 + pts[j] * k, gy = y0 + pts[j + 1] * k;
        addGlow(glowBulb, gx, gy, k * (0.1 + 0.14 * light), (0.25 + 0.75 * light) * alpha);
      }
    }

    function tint(g, p) {
      g.globalCompositeOperation = "source-atop";
      g.globalAlpha = 1;
      if (p.warm > 0.01) { g.fillStyle = rgba(WARM, 0.14 * p.warm); g.fillRect(0, 0, M.W, M.H); }
      if (p.night > 0.01) { g.fillStyle = rgba(NIGHT, 0.64 * p.night); g.fillRect(0, 0, M.W, M.H); }
      g.globalCompositeOperation = "source-over";
    }

    function flushGlows(g) {
      g.globalCompositeOperation = "lighter";
      for (var j = 0; j < glows.length; j += 5) {
        var img = glows[j], x = glows[j + 1], y = glows[j + 2], s = glows[j + 3], a = glows[j + 4];
        g.globalAlpha = Math.min(1, a);
        if (img === "pool") {
          var w = s * 3.2, h = w * Math.min(0.5, 1.6 / (M.F / s));
          g.drawImage(glowWarm, x - w / 2, y - h / 2, w, h);
        } else {
          g.drawImage(img, x - s / 2, y - s / 2, s, s);
        }
      }
      glows.length = 0;
      g.globalCompositeOperation = "source-over";
      g.globalAlpha = 1;
    }

    // stars all the way round (an angle round the horizon, a height as a slope), as many to the eye as before
    var stars = [];
    (function () { var r = rng(8); for (var s = 0; s < 280; s++) { var st = skyDir(r() * 6.2832 - 3.1416, 0.03 + Math.pow(r(), 0.8) * 1.05); stars.push(st.concat([r() * 6.28, 0.6 + r() * 1.8, 0.5 + r()])); } })();
    var MOON = flatDir(-0.42, 0.62);

    function drawSky(g, v, p, t) {
      var F = M.F, hy = M.hy, dir;
      g.globalCompositeOperation = "destination-over";
      // fireworks (baraat, varmala)
      if (p.fireworks > 0.02) {
        var cols = [[255, 90, 110], [255, 214, 110], [255, 160, 220], [190, 160, 255], [255, 250, 230]];
        for (var b = Math.floor(t / 0.8) - 3; b <= Math.floor(t / 0.8); b++) {
          var r = rng(1000 + (b & 1023) * 7 + 3), age = t - b * 0.8 - r() * 0.3;
          if (age < 0 || age > 2.4) continue;
          dir = flatDir((r() * 2.4 - 1.2) * 0.5, (0.28 + r() * 0.55) * 0.6);
          if (!skyAt(dir, v, 1)) continue;
          var bx = SK.x, by = SK.y;
          var col = cols[(r() * cols.length) | 0], rad = (0.1 + r() * 0.08) * F;
          var spread = 1 - Math.exp(-age * 2.6), fade = Math.pow(1 - age / 2.4, 1.6) * p.fireworks;
          for (var q = 0; q < 34; q++) {
            var ang = q / 34 * 6.2832 + r() * 0.1;
            var px = bx + Math.cos(ang) * rad * spread, py = by + Math.sin(ang) * rad * spread + age * age * 0.03 * F;
            g.globalAlpha = fade;
            var s = Math.max(2, F * 0.012);
            g.drawImage(glowStar, px - s / 2, py - s / 2, s, s);
            g.fillStyle = rgba(col, fade);
            g.fillRect(px - 1, py - 1, 2.2, 2.2);
          }
        }
      }
      // moon and stars at night, the sun by day
      var night = clamp01(p.night * 1.3 - 0.2);
      if (night > 0.02) {
        var mx = -1e4, my = 0;
        if (skyAt(MOON, v, 1)) { mx = SK.x; my = SK.y; }
        g.globalAlpha = night;
        g.fillStyle = "#fff6dc";
        g.beginPath(); g.arc(mx, my, 0.035 * F, 0, 6.2832); g.fill();
        var mg = 0.4 * F;
        g.drawImage(glowStar, mx - mg / 2, my - mg / 2, mg, mg);
      }
      if (p.stars > 0.02) {
        for (var s2 = 0; s2 < stars.length; s2++) {
          var st = stars[s2];
          if (!skyAt(st, v, 1)) continue;
          var sx = SK.x, sy = SK.y;
          if (sx < -4 || sx > M.W + 4 || sy < -4) continue;
          var tw = 0.55 + 0.45 * Math.sin(t * st[5] + st[4]);
          g.globalAlpha = p.stars * tw * 0.9;
          var sz = st[6] * M.dpr;
          g.fillStyle = "#fff";
          g.fillRect(sx, sy, sz, sz);
        }
      }
      var day = 1 - clamp01(p.night * 1.6);
      if (day > 0.02) {
        var sunH = lerp(0.5, 0.1, clamp01(p.warm * 1.4)), sx2 = -1e4, sy2 = 0;
        dir = flatDir(0.45, sunH);
        if (skyAt(dir, v, 1)) { sx2 = SK.x; sy2 = SK.y; }
        g.globalAlpha = day;
        var sg = 1.1 * F;
        g.drawImage(glowWarm, sx2 - sg / 2, sy2 - sg / 2, sg, sg);
        g.fillStyle = p.warm > 0.4 ? "#fff0c8" : "#fffdf3";
        g.beginPath(); g.arc(sx2, sy2, 0.04 * F, 0, 6.2832); g.fill();
      }
      // the sky itself
      g.globalAlpha = 1;
      var gr = g.createLinearGradient(0, 0, 0, hy + 2);
      gr.addColorStop(0, rgba(p.top));
      gr.addColorStop(0.55, rgba(p.mid));
      gr.addColorStop(1, rgba(lit(p.hor, p)));
      g.fillStyle = gr;
      g.fillRect(0, 0, M.W, M.H);
      g.globalCompositeOperation = "source-over";
    }

    // petals drifting in the air by day, fireflies by night: a field that travels with the camera
    var motes = [];
    (function () { var r = rng(321); for (var m = 0; m < 70; m++) motes.push([r() * 7 - 3.5, 0.3 + r() * 3.2, r() * 26, r() * 6.28, 0.4 + r() * 0.8, (r() * 5) | 0, r() * 6.28]); })();

    function drawMotes(g, v, p, t, a) {
      if (a < 0.02) return false;
      var fire = clamp01(p.night * 1.4 - 0.3);
      for (var m = 0; m < motes.length; m++) {
        var o = motes[m];
        var dz = ((o[2] - v.z * 0.999) % 26 + 26) % 26 + 0.6;
        var y = o[1] - ((t * 0.22 * o[4]) % 3.4);
        if (y < 0.1) y += 3.4;
        // (the field turns with the guest's eyes: dz ahead of them, l to the side)
        var l = o[0] + Math.sin(t * 0.7 + o[3]) * 0.3;
        var mb = dz * v.cs - l * v.sn, ma = dz * v.sn + l * v.cs;
        var q = proj(v, v.x + ma + v.hd * mb, y, v.z + mb);
        if (!q) continue;
        var edge = Math.min(1, dz / 2.2) * Math.min(1, (26.6 - dz) / 6);
        if (fire > 0.05 && m % 2) {
          var blink = 0.5 + 0.5 * Math.sin(t * 2.2 + o[6]);
          addGlow(glowBulb, q.x, q.y, q.k * 0.12, fire * blink * edge * a);
          continue;
        }
        if (fire > 0.6) continue;
        var img = petals[o[5]], sz = q.k * 0.07;
        if (sz < 1) continue;
        var ang = o[6] + t * (0.6 + o[4]);
        var flip = 0.35 + 0.65 * Math.abs(Math.cos(t * 1.3 * o[4] + o[3]));
        g.globalAlpha = edge * a * (1 - fire) * 0.95;
        g.setTransform(Math.cos(ang) * sz / 64, Math.sin(ang) * sz / 64, -Math.sin(ang) * sz * flip / 64, Math.cos(ang) * sz * flip / 64, q.x, q.y);
        g.drawImage(img, -32, -20);
      }
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = 1;
      return true;
    }

    // things[lo..hi), the farthest first. Looking down the path that is their order along it; looking to the
    // side it is their depth along the view (a tree off to the side can be nearer than a lamp further up)
    var order = [];
    function drawThings(g, v, p, light, lo, hi) {
      var k;
      if (!v.sn) {
        for (k = hi - 1; k >= lo; k--) drawThing(g, things[k], v, p, light);
        return;
      }
      order.length = 0;
      for (k = lo; k < hi; k++) {
        var t = things[k], b = t.z - v.z;
        t.dv = (roadX(t.z) + (t.x || 0) - v.x - v.hd * b) * v.sn + b * v.cs;
        order.push(t);
      }
      order.sort(function (a, b) { return b.dv - a.dv; });
      for (k = 0; k < order.length; k++) drawThing(g, order[k], v, p, light);
    }

    /* one frame. ahead: the gate the camera walks towards; passing: a gate the camera is walking through
       (or -1); walk: 0 standing at a gate, 1 out on the road */
    function draw(v, t, ahead, passing, walk) {
      var p = palAt(v.z);
      var light = clamp01(p.night * 1.15 + p.warm * 0.35);
      var zSplit = ahead >= 0 ? zGate[ahead] : Infinity;
      var g = bg;

      // back: skyline, floor, everything beyond the gate ahead, then the light, then the sky behind it all
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = 1;
      g.globalCompositeOperation = "source-over";
      g.clearRect(0, 0, M.W, M.H);
      drawSkyline(g, v, p);
      drawFloor(g, v);
      floorHaze(g, v, p);
      // (a guest looking to the side also sees what stands beside them, and a little behind)
      var i0 = firstAt(v.z + (v.sn ? -SPRITE_BEHIND : NEAR)), i1 = firstAt(v.z + SPRITE_FAR), iS = firstAt(zSplit);
      drawThings(g, v, p, light, Math.max(i0, iS), i1);
      g.globalAlpha = 1;
      tint(g, p);
      flushGlows(g);
      drawSky(g, v, p, t);

      // front: the gate ahead, whatever stands nearer, the gate being walked through, petals, the vignette
      g = fg;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = 1;
      g.clearRect(0, 0, M.W, M.H);
      if (ahead >= 0) drawGate(g, v, ahead, 1 - 0.9 * fog(zGate[ahead] - v.z), light);
      drawThings(g, v, p, light, i0, Math.min(iS, i1));
      if (passing >= 0 && passing !== ahead) drawGate(g, v, passing, 1, light);
      g.globalAlpha = 1;
      tint(g, p);
      flushGlows(g);
      var lively = drawMotes(g, v, p, t, walk) || p.stars > 0.02 || p.fireworks > 0.02;
      if (walk > 0.01) {
        var vg = g.createRadialGradient(M.cx, M.H * 0.48, Math.min(M.W, M.H) * 0.3, M.cx, M.H * 0.48, Math.hypot(M.W, M.H) * 0.62);
        vg.addColorStop(0, "rgba(20,10,6,0)");
        vg.addColorStop(1, "rgba(20,10,6," + (0.42 * walk).toFixed(3) + ")");
        g.globalAlpha = 1;
        g.fillStyle = vg;
        g.fillRect(0, 0, M.W, M.H);
      }
      return lively;
    }

    function makeSigns() {
      for (var s = 1; s < n; s++) signs[s] = makeSign(venues[s].title, venues[s].place);
      // (the gate has lettering too: drawn once the fonts are in, and again if they were not yet)
      var inFont = !doc.fonts || !doc.fonts.check || (doc.fonts.check('400 20px "HA Names"') && doc.fonts.check('400 20px "HA Script"'));
      if (!rgate || (inFont && !rgateFonts)) {
        rgate = { front: mipmap(makeResortGate(true)), back: mipmap(makeResortGate(false)) };
        rgateFonts = inFont;
      }
    }

    return {
      resize: resize,
      view: view,
      draw: draw,
      gateScreen: gateScreen,
      makeSigns: makeSigns,
      zGate: zGate,
      zResort: zResort,
      D0: function () { return M.D0; },
      focal: function () { return M.F / M.dpr; },     // (CSS px: a drag of this many turns the view a radian)
      fog: fog,
      roadX: roadX,
      sprites: S            // (for the preview's sprite sheet)
    };
  };
})();
