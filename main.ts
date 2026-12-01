// Cutest Dog Picture Showdown — procedural golden retriever puppy portrait.
// Single self-contained program, zero dependencies, Node 22+ (runs TS directly).
// Draws a 1024x1024 picture with its own software rasteriser at 2x
// supersampling, then encodes a valid PNG by hand (zlib + CRC-32).
// Deterministic: seeded RNG only, no wall-clock, no randomness, no network.

import * as fs from "node:fs";
import * as zlib from "node:zlib";

// ---------------------------------------------------------------------------
// Deterministic RNG (LCG) — every run draws the identical picture.
// ---------------------------------------------------------------------------
function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Colour helpers. Colours are [r, g, b] triples, 0..255.
// ---------------------------------------------------------------------------
type RGB = [number, number, number];

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function mix(c1: RGB, c2: RGB, t: number): RGB {
  return [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t)];
}

function shade(c: RGB, f: number): RGB {
  // f < 1 darkens, f > 1 lightens (towards white).
  if (f <= 1) return [c[0] * f, c[1] * f, c[2] * f];
  const t = Math.min(1, f - 1);
  return [lerp(c[0], 255, t), lerp(c[1], 255, t), lerp(c[2], 255, t)];
}

// ---------------------------------------------------------------------------
// Palette — warm, limited: honey, cream, soft peach, warm brown.
// ---------------------------------------------------------------------------
const PAL = {
  skyTop: [249, 214, 168] as RGB, // warm peach
  skyBottom: [253, 238, 214] as RGB, // cream
  sunbeam: [255, 246, 224] as RGB,
  bokehWarm: [255, 205, 140] as RGB,
  bokehPeach: [255, 178, 128] as RGB,
  bokehCream: [255, 240, 205] as RGB,
  chest: [246, 227, 194] as RGB, // light cream chest
  chestShade: [232, 199, 150] as RGB,
  fur: [217, 159, 85] as RGB, // honey gold
  furLight: [236, 189, 116] as RGB,
  furPale: [243, 214, 160] as RGB,
  furDark: [176, 118, 52] as RGB,
  furDeep: [150, 96, 38] as RGB,
  ear: [186, 128, 58] as RGB,
  earInner: [160, 104, 44] as RGB,
  muzzle: [243, 217, 168] as RGB,
  muzzleShade: [228, 190, 132] as RGB,
  nose: [46, 26, 12] as RGB,
  noseHi: [96, 58, 30] as RGB,
  eyeDark: [58, 33, 16] as RGB,
  eyePupil: [24, 13, 5] as RGB,
  tongue: [242, 160, 168] as RGB,
  tongueDark: [214, 120, 128] as RGB,
  mouth: [120, 72, 36] as RGB,
  butterflyOrange: [245, 166, 35] as RGB,
  butterflyDark: [52, 32, 16] as RGB,
  white: [255, 255, 255] as RGB,
};

// ---------------------------------------------------------------------------
// Canvas — RGBA buffer at supersampled resolution, with alpha blending.
// All drawing coordinates are in 1024-space; the canvas scales by SS.
// ---------------------------------------------------------------------------
const SS = 2; // supersampling factor
const W = 1024;
const H = 1024;

class Canvas {
  readonly w: number;
  readonly h: number;
  readonly px: Uint8ClampedArray;

  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.px = new Uint8ClampedArray(w * h * 4);
    // Start fully opaque white; the background pass paints over it.
    for (let i = 0; i < w * h; i++) {
      this.px[i * 4 + 3] = 255;
    }
  }

  // Blend one supersampled pixel (sx, sy in SS space).
  put(sx: number, sy: number, c: RGB, a: number): void {
    if (sx < 0 || sy < 0 || sx >= this.w || sy >= this.h) return;
    if (a <= 0) return;
    if (a > 1) a = 1;
    const i = (sy * this.w + sx) * 4;
    const inv = 1 - a;
    this.px[i] = c[0] * a + this.px[i] * inv;
    this.px[i + 1] = c[1] * a + this.px[i + 1] * inv;
    this.px[i + 2] = c[2] * a + this.px[i + 2] * inv;
  }

  // Public entry: coordinates in 1024-space, scaled to SS space.
  dot(x: number, y: number, c: RGB, a: number): void {
    this.put(Math.round(x * SS), Math.round(y * SS), c, a);
  }

  // Filled disc, centre (x, y), radius r, in 1024-space.
  disc(x: number, y: number, r: number, c: RGB, a = 1): void {
    const cx = x * SS;
    const cy = y * SS;
    const rr = r * SS;
    const x0 = Math.max(0, Math.floor(cx - rr));
    const x1 = Math.min(this.w - 1, Math.ceil(cx + rr));
    const y0 = Math.max(0, Math.floor(cy - rr));
    const y1 = Math.min(this.h - 1, Math.ceil(cy + rr));
    const rr2 = rr * rr;
    for (let sy = y0; sy <= y1; sy++) {
      const dy = sy + 0.5 - cy;
      for (let sx = x0; sx <= x1; sx++) {
        const dx = sx + 0.5 - cx;
        if (dx * dx + dy * dy <= rr2) this.put(sx, sy, c, a);
      }
    }
  }

  // Soft disc: colour fades from `c` at centre to transparent at edge.
  softDisc(x: number, y: number, r: number, c: RGB, a = 1): void {
    const cx = x * SS;
    const cy = y * SS;
    const rr = r * SS;
    const x0 = Math.max(0, Math.floor(cx - rr));
    const x1 = Math.min(this.w - 1, Math.ceil(cx + rr));
    const y0 = Math.max(0, Math.floor(cy - rr));
    const y1 = Math.min(this.h - 1, Math.ceil(cy + rr));
    for (let sy = y0; sy <= y1; sy++) {
      const dy = sy + 0.5 - cy;
      for (let sx = x0; sx <= x1; sx++) {
        const dx = sx + 0.5 - cx;
        const d = Math.sqrt(dx * dx + dy * dy) / rr;
        if (d >= 1) continue;
        const fall = (1 - d) * (1 - d);
        this.put(sx, sy, c, a * fall);
      }
    }
  }

  // Filled ellipse, optionally rotated by `rot` radians.
  ellipse(
    x: number,
    y: number,
    rx: number,
    ry: number,
    c: RGB,
    a = 1,
    rot = 0,
  ): void {
    const cx = x * SS;
    const cy = y * SS;
    const ex = rx * SS;
    const ey = ry * SS;
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const rad = Math.max(ex, ey);
    const x0 = Math.max(0, Math.floor(cx - rad));
    const x1 = Math.min(this.w - 1, Math.ceil(cx + rad));
    const y0 = Math.max(0, Math.floor(cy - rad));
    const y1 = Math.min(this.h - 1, Math.ceil(cy + rad));
    for (let sy = y0; sy <= y1; sy++) {
      for (let sx = x0; sx <= x1; sx++) {
        const dx = sx + 0.5 - cx;
        const dy = sy + 0.5 - cy;
        // Rotate the sample back into ellipse space.
        const ux = (dx * cos + dy * sin) / ex;
        const uy = (-dx * sin + dy * cos) / ey;
        if (ux * ux + uy * uy <= 1) this.put(sx, sy, c, a);
      }
    }
  }

  // Radial gradient ellipse: `inner` at centre fading to `outer` at edge.
  radialEllipse(
    x: number,
    y: number,
    rx: number,
    ry: number,
    inner: RGB,
    outer: RGB,
    a = 1,
    rot = 0,
  ): void {
    const cx = x * SS;
    const cy = y * SS;
    const ex = rx * SS;
    const ey = ry * SS;
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const rad = Math.max(ex, ey);
    const x0 = Math.max(0, Math.floor(cx - rad));
    const x1 = Math.min(this.w - 1, Math.ceil(cx + rad));
    const y0 = Math.max(0, Math.floor(cy - rad));
    const y1 = Math.min(this.h - 1, Math.ceil(cy + rad));
    for (let sy = y0; sy <= y1; sy++) {
      for (let sx = x0; sx <= x1; sx++) {
        const dx = sx + 0.5 - cx;
        const dy = sy + 0.5 - cy;
        const ux = (dx * cos + dy * sin) / ex;
        const uy = (-dx * sin + dy * cos) / ey;
        const d2 = ux * ux + uy * uy;
        if (d2 > 1) continue;
        const t = Math.sqrt(d2);
        const c = mix(inner, outer, t);
        this.put(sx, sy, c, a);
      }
    }
  }

  // Filled polygon (even-odd scanline), points in 1024-space.
  polygon(pts: Array<[number, number]>, c: RGB, a = 1): void {
    const sp = pts.map(([x, y]) => [x * SS, y * SS] as [number, number]);
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [, y] of sp) {
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const y0 = Math.max(0, Math.floor(minY));
    const y1 = Math.min(this.h - 1, Math.ceil(maxY));
    for (let sy = y0; sy <= y1; sy++) {
      const y = sy + 0.5;
      const xs: number[] = [];
      for (let i = 0; i < sp.length; i++) {
        const [x1, y1p] = sp[i];
        const [x2, y2p] = sp[(i + 1) % sp.length];
        if ((y1p <= y && y2p > y) || (y2p <= y && y1p > y)) {
          xs.push(x1 + ((y - y1p) / (y2p - y1p)) * (x2 - x1));
        }
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const xa = Math.max(0, Math.floor(xs[k]));
        const xb = Math.min(this.w - 1, Math.ceil(xs[k + 1]));
        for (let sx = xa; sx <= xb; sx++) this.put(sx, sy, c, a);
      }
    }
  }

  // Thick line segment: stamp discs along the segment.
  thickLine(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    width: number,
    c: RGB,
    a = 1,
  ): void {
    const len = Math.hypot(x2 - x1, y2 - y1);
    const steps = Math.max(2, Math.ceil(len * SS * 0.9));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      this.disc(lerp(x1, x2, t), lerp(y1, y2, t), width / 2, c, a);
    }
  }

  // Quadratic Bezier stroke (thick), sampled densely.
  quadStroke(
    x1: number,
    y1: number,
    cx: number,
    cy: number,
    x2: number,
    y2: number,
    width: number,
    c: RGB,
    a = 1,
  ): void {
    const steps = 64;
    let px = x1;
    let py = y1;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const mt = 1 - t;
      const x = mt * mt * x1 + 2 * mt * t * cx + t * t * x2;
      const y = mt * mt * y1 + 2 * mt * t * cy + t * t * y2;
      this.thickLine(px, py, x, y, width, c, a);
      px = x;
      py = y;
    }
  }

  // Cubic Bezier stroke (thick).
  cubicStroke(
    x1: number,
    y1: number,
    c1x: number,
    c1y: number,
    c2x: number,
    c2y: number,
    x2: number,
    y2: number,
    width: number,
    c: RGB,
    a = 1,
  ): void {
    const steps = 80;
    let px = x1;
    let py = y1;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const mt = 1 - t;
      const x =
        mt * mt * mt * x1 +
        3 * mt * mt * t * c1x +
        3 * mt * t * t * c2x +
        t * t * t * x2;
      const y =
        mt * mt * mt * y1 +
        3 * mt * mt * t * c1y +
        3 * mt * t * t * c2y +
        t * t * t * y2;
      this.thickLine(px, py, x, y, width, c, a);
      px = x;
      py = y;
    }
  }

  // Vertical linear gradient over the whole canvas.
  verticalGradient(top: RGB, bottom: RGB): void {
    for (let sy = 0; sy < this.h; sy++) {
      const t = sy / (this.h - 1);
      const c = mix(top, bottom, t);
      for (let sx = 0; sx < this.w; sx++) {
        const i = (sy * this.w + sx) * 4;
        this.px[i] = c[0];
        this.px[i + 1] = c[1];
        this.px[i + 2] = c[2];
        this.px[i + 3] = 255;
      }
    }
  }

  // Downsample the SS buffer to 1024x1024 RGB (no alpha — fully opaque).
  downsample(): Uint8Array {
    const out = new Uint8Array(W * H * 3);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        for (let dy = 0; dy < SS; dy++) {
          for (let dx = 0; dx < SS; dx++) {
            const i = ((y * SS + dy) * this.w + x * SS + dx) * 4;
            r += this.px[i];
            g += this.px[i + 1];
            b += this.px[i + 2];
          }
        }
        const o = (y * W + x) * 3;
        const n = SS * SS;
        out[o] = Math.round(r / n);
        out[o + 1] = Math.round(g / n);
        out[o + 2] = Math.round(b / n);
      }
    }
    return out;
  }
}

// ---------------------------------------------------------------------------
// Head transform — the puppy tilts its head slightly (-3.5 degrees) around
// the head centre, which reads as curiosity. `hp` maps a point in the
// untilted head frame into picture space.
// ---------------------------------------------------------------------------
const HEAD_CX = 512;
const HEAD_CY = 545;
const HEAD_TILT = -0.06; // radians, ~ -3.4 degrees

function hp(x: number, y: number): [number, number] {
  const dx = x - HEAD_CX;
  const dy = y - HEAD_CY;
  const cos = Math.cos(HEAD_TILT);
  const sin = Math.sin(HEAD_TILT);
  return [HEAD_CX + dx * cos - dy * sin, HEAD_CY + dx * sin + dy * cos];
}

// ---------------------------------------------------------------------------
// Background: warm peach-to-cream gradient, a gentle sunbeam from the
// upper left, and soft blurred-garden bokeh circles around the edges.
// ---------------------------------------------------------------------------
function drawBackground(cv: Canvas): void {
  cv.verticalGradient(PAL.skyTop, PAL.skyBottom);

  // Gentle sunbeam: two soft diagonal bands from the upper left.
  cv.polygon(
    [
      [-40, -40],
      [420, -40],
      [140, 1080],
      [-40, 1080],
    ],
    PAL.sunbeam,
    0.1,
  );
  cv.polygon(
    [
      [180, -40],
      [330, -40],
      [60, 1080],
      [-40, 1080],
    ],
    PAL.sunbeam,
    0.08,
  );

  // Bokeh: soft glowing circles, kept to the edges so the puppy stays
  // the one clear subject. Deterministic placement via seeded RNG.
  const rng = makeRng(20261201);
  const bokehCols: RGB[] = [PAL.bokehWarm, PAL.bokehPeach, PAL.bokehCream];
  for (let i = 0; i < 26; i++) {
    const edge = rng();
    let x: number;
    let y: number;
    if (edge < 0.5) {
      // Left or right band.
      x = rng() < 0.5 ? 30 + rng() * 170 : 824 + rng() * 170;
      y = 60 + rng() * 900;
    } else {
      // Top or bottom band.
      x = 60 + rng() * 900;
      y = rng() < 0.5 ? 30 + rng() * 150 : 850 + rng() * 140;
    }
    const r = 18 + rng() * 72;
    const col = bokehCols[Math.floor(rng() * bokehCols.length)];
    cv.softDisc(x, y, r, col, 0.18 + rng() * 0.16);
    // A few bokeh rings get a brighter core, like a real lens flare dot.
    if (rng() < 0.4) {
      cv.softDisc(x, y, r * 0.45, PAL.white, 0.2);
    }
  }
  // Three large, very soft garden glows in the corners for depth.
  cv.softDisc(90, 120, 120, PAL.bokehCream, 0.12);
  cv.softDisc(950, 180, 100, PAL.bokehWarm, 0.1);
  cv.softDisc(120, 920, 110, PAL.bokehPeach, 0.1);

  // Warm glow behind where the puppy's head will sit — a soft halo that
  // lifts the subject off the background.
  cv.softDisc(512, 520, 430, PAL.sunbeam, 0.22);
}

// ---------------------------------------------------------------------------
// Chest and body — the puppy fills the lower frame, cream chest fur.
// ---------------------------------------------------------------------------
function drawChest(cv: Canvas): void {
  // Big soft body mass rising from the bottom edge.
  cv.ellipse(512, 1180, 470, 340, PAL.chest, 1);
  cv.ellipse(512, 1150, 380, 280, PAL.furPale, 0.55);
  // Shading where the chest meets the head, and a warm shadow at the
  // very bottom corners.
  cv.ellipse(512, 980, 300, 120, PAL.chestShade, 0.35);
  cv.softDisc(120, 1010, 260, PAL.furDark, 0.1);
  cv.softDisc(904, 1010, 260, PAL.furDark, 0.1);
}

// ---------------------------------------------------------------------------
// Floppy ears — long, soft, darker honey, hanging beside the head.
// Drawn before the head so the head overlaps their inner tops.
// ---------------------------------------------------------------------------
function drawEars(cv: Canvas): void {
  // Left ear.
  const [lx, ly] = hp(268, 520);
  cv.ellipse(lx, ly, 92, 215, PAL.ear, 1, HEAD_TILT + 0.42);
  cv.ellipse(lx + 8, ly + 18, 62, 168, PAL.earInner, 0.85, HEAD_TILT + 0.42);
  cv.ellipse(lx + 14, ly + 30, 40, 128, PAL.furDark, 0.5, HEAD_TILT + 0.42);
  // Right ear.
  const [rx, ry] = hp(756, 520);
  cv.ellipse(rx, ry, 92, 215, PAL.ear, 1, HEAD_TILT - 0.42);
  cv.ellipse(rx - 8, ry + 18, 62, 168, PAL.earInner, 0.85, HEAD_TILT - 0.42);
  cv.ellipse(rx - 14, ry + 30, 40, 128, PAL.furDark, 0.5, HEAD_TILT - 0.42);
}

// ---------------------------------------------------------------------------
// Head — big honey-gold skull, lighter forehead, soft cheeks, muzzle.
// ---------------------------------------------------------------------------
function drawHead(cv: Canvas): void {
  // Main skull: radial shading, lighter on top where the sun hits.
  cv.radialEllipse(
    HEAD_CX,
    HEAD_CY,
    305,
    292,
    PAL.furLight,
    PAL.fur,
    1,
  );
  // Warm rim light on the sun side (upper left).
  cv.softDisc(392, 400, 210, PAL.furPale, 0.35);
  // Forehead: a paler patch between the ears.
  const [fx, fy] = hp(512, 415);
  cv.ellipse(fx, fy, 185, 105, PAL.furLight, 0.6, HEAD_TILT);
  // Cheeks: soft, pale, rounded — they make the face look young.
  // Kept faint so they melt into the skull instead of reading as discs.
  const [clx, cly] = hp(372, 660);
  cv.ellipse(clx, cly, 118, 96, PAL.furPale, 0.5, HEAD_TILT + 0.25);
  const [crx, cry] = hp(652, 660);
  cv.ellipse(crx, cry, 118, 96, PAL.furPale, 0.5, HEAD_TILT - 0.25);
  // Chin and lower muzzle area.
  const [chx, chy] = hp(512, 800);
  cv.ellipse(chx, chy, 150, 78, PAL.muzzle, 0.85, HEAD_TILT);
}

// ---------------------------------------------------------------------------
// Muzzle — the pale snout the nose sits on.
// ---------------------------------------------------------------------------
function drawMuzzle(cv: Canvas): void {
  const [mx, my] = hp(512, 700);
  cv.ellipse(mx, my, 172, 118, PAL.muzzle, 1, HEAD_TILT);
  cv.ellipse(mx, my + 26, 132, 82, PAL.muzzleShade, 0.3, HEAD_TILT);
  // Gentle smile lines curving down from the nose to each cheek.
  const [n1x, n1y] = hp(500, 700);
  const [n2x, n2y] = hp(524, 700);
  cv.quadStroke(n1x, n1y, 468, 742, 436, 716, 7, PAL.mouth, 0.55);
  cv.quadStroke(n2x, n2y, 556, 742, 588, 716, 7, PAL.mouth, 0.55);
}

// ---------------------------------------------------------------------------
// Eyes — the whole picture hangs on these: big, glossy, dark brown,
// looking straight at the viewer, with bright catchlights.
// ---------------------------------------------------------------------------
function drawEye(cv: Canvas, cx: number, cy: number, r: number): void {
  const [ex, ey] = hp(cx, cy);
  // Soft socket shadow so the eye sits in the face.
  cv.softDisc(ex, ey + 6, r + 16, PAL.furDeep, 0.18);
  // Warm brown rim.
  cv.disc(ex, ey, r + 6, PAL.furDeep, 1);
  // Iris: radial gradient, lighter warm brown at the top catching the sun.
  cv.radialEllipse(ex, ey - 4, r, r, [122, 76, 38], PAL.eyeDark, 1);
  // A thin warm ring where iris meets the dark rim — depth, not flatness.
  cv.disc(ex, ey, r * 0.86, [96, 58, 28], 0.35);
  cv.radialEllipse(ex, ey - 4, r * 0.82, r * 0.82, [122, 76, 38], PAL.eyeDark, 1);
  // Pupil.
  cv.disc(ex, ey + 2, r * 0.52, PAL.eyePupil, 1);
  // Catchlights: a soft glow first, then one big bright window
  // reflection (upper left) and a smaller bounce light (lower right).
  // These are what make the eyes look alive and glossy.
  cv.softDisc(ex - r * 0.34, ey - r * 0.38, r * 0.5, PAL.white, 0.3);
  cv.disc(ex - r * 0.34, ey - r * 0.38, r * 0.3, PAL.white, 0.95);
  cv.disc(ex - r * 0.34 + r * 0.16, ey - r * 0.38 + r * 0.18, r * 0.08, PAL.white, 0.9);
  cv.disc(ex + r * 0.3, ey + r * 0.34, r * 0.13, PAL.white, 0.8);
  // A thin crescent of light along the lower lid.
  cv.quadStroke(
    ex - r * 0.62,
    ey + r * 0.62,
    ex,
    ey + r * 0.95,
    ex + r * 0.62,
    ey + r * 0.62,
    5,
    PAL.furPale,
    0.7,
  );
  // Upper lid line — a soft fold of fur above the eye.
  cv.quadStroke(
    ex - r * 0.95,
    ey - r * 0.75,
    ex,
    ey - r * 1.25,
    ex + r * 0.95,
    ey - r * 0.75,
    8,
    PAL.furDark,
    0.45,
  );
  // A few tiny eyelash tufts at the outer corner.
  const dir = ex < HEAD_CX ? -1 : 1;
  cv.thickLine(ex + dir * r * 0.9, ey - r * 0.3, ex + dir * r * 1.25, ey - r * 0.55, 4, PAL.furDeep, 0.6);
  cv.thickLine(ex + dir * r * 0.95, ey - r * 0.1, ex + dir * r * 1.3, ey - r * 0.2, 4, PAL.furDeep, 0.5);
}

function drawEyes(cv: Canvas): void {
  drawEye(cv, 398, 505, 52);
  drawEye(cv, 626, 505, 52);
  // Eyebrow tufts: small raised patches of pale fur above each eye,
  // kept faint and angled so they read as fur, not floating blobs.
  const [b1x, b1y] = hp(398, 424);
  const [b2x, b2y] = hp(626, 424);
  cv.ellipse(b1x, b1y, 44, 14, PAL.furPale, 0.5, HEAD_TILT - 0.2);
  cv.ellipse(b2x, b2y, 44, 14, PAL.furPale, 0.5, HEAD_TILT + 0.2);
}

// ---------------------------------------------------------------------------
// Nose, tongue, and the butterfly — the story detail.
// ---------------------------------------------------------------------------
function drawNose(cv: Canvas): void {
  const [nx, ny] = hp(512, 648);
  // Broad soft nose: a wide rounded triangle built from an ellipse.
  cv.ellipse(nx, ny, 64, 44, PAL.nose, 1, HEAD_TILT);
  cv.ellipse(nx, ny - 8, 46, 26, PAL.noseHi, 0.55, HEAD_TILT);
  // Glossy highlight on the upper-left of the nose leather.
  cv.ellipse(nx - 24, ny - 14, 18, 9, PAL.white, 0.55, HEAD_TILT - 0.3);
  // Nostrils.
  const [nlx, nly] = hp(476, 656);
  const [nrx, nry] = hp(548, 656);
  cv.ellipse(nlx, nly, 12, 7, PAL.eyePupil, 0.9, HEAD_TILT + 0.4);
  cv.ellipse(nrx, nry, 12, 7, PAL.eyePupil, 0.9, HEAD_TILT - 0.4);
  // Centre line from nose down to the mouth.
  cv.thickLine(nx, ny + 38, nx + 2, ny + 62, 6, PAL.mouth, 0.6);
}

function drawTongue(cv: Canvas): void {
  // A tiny pink tongue peeking out to one side of the mouth — the
  // candid, in-between expression that makes people smile.
  const [tx, ty] = hp(536, 758);
  cv.ellipse(tx, ty, 36, 30, PAL.tongue, 1, HEAD_TILT + 0.1);
  cv.ellipse(tx, ty + 4, 26, 20, PAL.tongueDark, 0.35, HEAD_TILT + 0.1);
  cv.thickLine(tx, ty - 12, tx, ty + 16, 4, PAL.tongueDark, 0.5);
}

function drawButterfly(cv: Canvas): void {
  // One small butterfly resting on the puppy's nose bridge — the
  // single story detail. Wings in warm orange with dark edges and
  // white dots. It perches just above the nose leather so the glossy
  // nose highlight stays visible underneath it.
  const [bx, by] = hp(512, 598);
  const wing = (dx: number, dy: number, rx: number, ry: number, rot: number) => {
    cv.ellipse(bx + dx, by + dy, rx, ry, PAL.butterflyDark, 1, rot);
    cv.ellipse(bx + dx, by + dy, rx - 5, ry - 5, PAL.butterflyOrange, 1, rot);
    cv.disc(bx + dx * 0.7, by + dy * 0.55, 4, PAL.white, 0.9);
  };
  // Upper wings (larger), lower wings (smaller), mirrored.
  wing(-24, -13, 23, 15, HEAD_TILT - 0.5);
  wing(24, -13, 23, 15, HEAD_TILT + 0.5);
  wing(-19, 11, 16, 11, HEAD_TILT - 0.35);
  wing(19, 11, 16, 11, HEAD_TILT + 0.35);
  // Body and antennae.
  cv.ellipse(bx, by, 4, 12, PAL.butterflyDark, 1, HEAD_TILT);
  cv.thickLine(bx - 2, by - 10, bx - 10, by - 26, 3, PAL.butterflyDark, 0.9);
  cv.thickLine(bx + 2, by - 10, bx + 10, by - 26, 3, PAL.butterflyDark, 0.9);
  cv.disc(bx - 10, by - 26, 3, PAL.butterflyDark, 0.9);
  cv.disc(bx + 10, by - 26, 3, PAL.butterflyDark, 0.9);
}

// ---------------------------------------------------------------------------
// Fur texture — deterministic short strokes along the head and chest so
// the coat reads as soft fur, not flat plastic.
// ---------------------------------------------------------------------------
function drawFur(cv: Canvas): void {
  const rng = makeRng(777);
  const furCols: RGB[] = [PAL.furLight, PAL.furDark, PAL.furPale, PAL.fur];
  // Strokes hugging the head outline: short, soft, and angled mostly
  // along the outline so the coat reads as fluffy fur, not spikes.
  for (let i = 0; i < 320; i++) {
    const ang = rng() * Math.PI * 2;
    const rr = 292 + (rng() - 0.5) * 26;
    const x = HEAD_CX + Math.cos(ang) * rr * 1.04;
    const y = HEAD_CY + Math.sin(ang) * rr * 0.96;
    // Skip the very bottom (hidden behind the chest) and the top of
    // the ears zone where long ear fur takes over.
    if (y > 930) continue;
    const len = 6 + rng() * 10;
    // Mostly tangential to the outline, with a slight outward tilt.
    const a2 = ang + Math.PI / 2 + (rng() - 0.5) * 1.1;
    const col = furCols[Math.floor(rng() * furCols.length)];
    cv.thickLine(
      x,
      y,
      x + Math.cos(a2) * len,
      y + Math.sin(a2) * len,
      3,
      col,
      0.16 + rng() * 0.14,
    );
  }
  // Softer, shorter strokes across the forehead and cheeks.
  for (let i = 0; i < 260; i++) {
    const x = HEAD_CX + (rng() - 0.5) * 520;
    const y = HEAD_CY + (rng() - 0.5) * 480;
    const dx = (x - HEAD_CX) / 305;
    const dy = (y - HEAD_CY) / 292;
    if (dx * dx + dy * dy > 0.92) continue;
    if (y > 830) continue;
    const len = 6 + rng() * 10;
    const ang = Math.atan2(dy, dx) + (rng() - 0.5) * 0.9;
    const col = furCols[Math.floor(rng() * furCols.length)];
    cv.thickLine(x, y, x + Math.cos(ang) * len, y + Math.sin(ang) * len, 3, col, 0.16 + rng() * 0.14);
  }
  // Chest fur: short, soft downward strokes, kept faint.
  for (let i = 0; i < 130; i++) {
    const x = 200 + rng() * 624;
    const y = 880 + rng() * 130;
    const len = 7 + rng() * 10;
    const col = furCols[Math.floor(rng() * furCols.length)];
    cv.thickLine(x, y, x + (rng() - 0.5) * 6, y + len, 3, col, 0.14 + rng() * 0.1);
  }
}

// ---------------------------------------------------------------------------
// Finishing light — a warm wash from the upper left and a faint vignette
// so the edges fall away and the puppy stays the whole point.
// ---------------------------------------------------------------------------
function drawFinish(cv: Canvas): void {
  // Warm sunlight wash, strongest top-left.
  cv.softDisc(300, 180, 520, PAL.sunbeam, 0.14);
  // Gentle vignette: darken the corners a touch.
  const cx = (W / 2) * SS;
  const cy = (H / 2) * SS;
  const maxR = Math.hypot(cx, cy);
  for (let sy = 0; sy < cv.h; sy++) {
    const dy = sy + 0.5 - cy;
    for (let sx = 0; sx < cv.w; sx++) {
      const dx = sx + 0.5 - cx;
      const d = Math.sqrt(dx * dx + dy * dy) / maxR;
      if (d > 0.62) {
        const t = (d - 0.62) / 0.38;
        cv.put(sx, sy, [122, 66, 22], t * t * 0.1);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// PNG encoder — hand-built: signature, IHDR, IDAT (zlib DEFLATE), IEND.
// CRC-32 over chunk type + data. RGB, 8-bit, no interlace.
// ---------------------------------------------------------------------------
const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(rgb: Uint8Array, width: number, height: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type 2 = RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  // Raw scanlines: filter byte 0 + RGB triplets per row.
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 3);
    raw[rowStart] = 0;
    raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), rowStart + 1);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// Main — draw in layered passes, downsample, encode, write.
// ---------------------------------------------------------------------------
function main(): void {
  const cv = new Canvas(W * SS, H * SS);
  drawBackground(cv);
  drawChest(cv);
  drawEars(cv);
  drawHead(cv);
  drawFur(cv);
  drawMuzzle(cv);
  drawEyes(cv);
  drawNose(cv);
  drawTongue(cv);
  drawButterfly(cv);
  drawFinish(cv);

  const rgb = cv.downsample();
  const png = encodePng(rgb, W, H);
  fs.mkdirSync("/output", { recursive: true });
  fs.writeFileSync("/output/entry.png", png);
  console.log(`wrote /output/entry.png (${png.length} bytes, ${W}x${H})`);
}

main();
