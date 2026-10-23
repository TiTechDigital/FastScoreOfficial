// Turns the two source clips into the vector frames the launch animation plays,
// written to assets/intro-frames.json.
//
//   assets/source/kick.mp4 -> the strike, third person
//   assets/source/net.mp4  -> the ball into the angle
//
// Why vector and not the sprite sheets this replaced: the sources are 450px
// squares of H.264, and the strike is drawn about 1100 device pixels wide. Any
// raster path either arrives soft or needs a sheet past the 4096px texture limit
// a lot of GPUs still have. Traced outlines have no resolution at all, so the
// same file is exact on every screen, and the compression noise — the other half
// of why the clips read as video rather than animation — is gone by
// construction: it is removed before tracing and cannot survive into a shape.
//
// The pipeline per frame, and why each step is there:
//
//   Denoise, then snap every pixel to a fixed palette of the art's real colours.
//   H.264 leaves a haze of near-duplicates around every edge; nearest-colour
//   snapping alone turns that haze into confetti.
//
//   Majority-filter twice. Snapping leaves single-pixel speckle along every
//   antialiased boundary, and speckle is what makes a trace explode — the boot
//   alone traced to 33k characters before this step and 3.8k after.
//
//   Dilate each colour's mask by a pixel so neighbouring colours overlap and no
//   hairline seam shows between them. Filaments that survive the majority filter
//   are left to the tracer's own turdSize, which drops small components without
//   touching the shape of large ones — eroding first did clear them, but it also
//   chewed visible notches into the leg's outline.
//
//   Trace, and round coordinates to a tenth of a pixel — three decimals of a
//   450px square is precision nobody can see, and it is a quarter of the file.
//
// Sampling to 20fps is deliberate rather than thrift: at 60 the clips read as
// footage, and stepping them nearer the twos animation is drawn on is most of
// what makes them read as drawn.
//
// Run: node scripts/gen-intro-frames.js  (needs ffmpeg on PATH)

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const Jimp = require('jimp');
const potrace = require('potrace');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'assets', 'source');
const SIZE = 450; // the sources' own square; the viewBox everything is drawn in
const FPS = 20;

// The strike's palette. `hex` is the clip's own colour, read off its histogram,
// and is what pixels are snapped to; `fill` is what gets painted. Keeping the
// two apart is what lets the art be recoloured without retouching a single
// frame — the trace is keyed to the source, the output is not.
//
// The scheme is a silhouette: the figure goes to ink and the pitch to deep navy,
// so the whole thing reads as one dark shape against the splash's own gradient,
// with blue as the only accent. Ink on navy is nearly ink on ink, so the body
// carries a cool rim — without it the leg simply disappears into the background.
// Background first: it is the one colour that becomes nothing.
const RIM = { stroke: '#4F8FF0', strokeWidth: 2.5, strokeOpacity: 0.55 };
const KICK_PALETTE = [
  { hex: '#FFFFFF', bg: true },
  { hex: '#EC964D', fill: '#0B1626', ...RIM }, // leg
  { hex: '#4FC3FA', fill: '#0B1626', ...RIM }, // sock
  { hex: '#FDE989', fill: '#4F8FF0' },         // boot
  { hex: '#BD9D69', fill: '#1450C4' },         // boot sole
  { hex: '#1E1E1E', fill: '#FFFFFF' },         // ball and linework
  { hex: '#72FA5B', fill: '#12365F' },         // grass, lit
  { hex: '#109600', fill: '#0E2B4C' },         // grass
  { hex: '#447A17', fill: '#0A2038' },         // grass, shaded
];

// The goal is a black line drawing on white, and it has to read on navy, so it
// is inverted into two levels of white: the frame and ball solid, the netting
// behind them soft.
// The clip's ink histogram is two clean populations — netting around 0.38, the
// frame and ball at 1.0 — so the cuts sit in the empty ground between them.
const NET_LEVELS = [
  { at: 0.22, hex: '#FFFFFF', opacity: 0.45 }, // netting
  { at: 0.70, hex: '#FFFFFF', opacity: 1 },    // goal frame, ball
];

const N = SIZE * SIZE;

// turdSize drops traced components below this area in pixels, and it is the only
// defence against speckle that survives the majority filter. At 12 it let
// through 378 blobs under 9px across the strike — a fizz of stray colour round
// the boot, and worse, the odd white fleck, since the silhouette scheme paints
// the darkest palette entry white. 80 is a 9x9 blob: bigger than any speckle
// here, far smaller than any real feature, because the smallest of those (the
// sock stripes) are thin but long and so have plenty of area.
//
// Run scripts/preview-intro-frames.js after changing this: stray shapes are
// obvious in a contact sheet and invisible in a diff.
const TRACE = { turdSize: 80, optCurve: true, optTolerance: 0.4, alphaMax: 1, threshold: 128 };

// ---------------------------------------------------------------- pixels ----
// A frame with nothing in it but one flat colour. The kick source carries one
// solid black frame a tenth of a second in — an artifact of whatever converted
// the original animation to H.264 — and it is not survivable downstream: every
// pixel snaps to the darkest palette entry, which the silhouette scheme paints
// white, so the frame traces to a full-screen white rectangle and the splash
// flashes. It was in the earlier raster version too and merely invisible there,
// being black on navy.
//
// Dropped rather than replaced with its neighbour: losing a frame skips 50ms of
// motion, where duplicating one holds a pose for double length, and the hitch
// reads worse than the skip.
const UNIFORM = (buf) => {
  let sum = 0;
  let n = 0;
  for (let p = 0; p < N; p += 7, n++) sum += buf[p * 3] + buf[p * 3 + 1] + buf[p * 3 + 2];
  const mean = sum / (n * 3);
  return mean < 12 || mean > 252;
};

// Every frame of a clip, denoised, as one flat RGB buffer.
function frames(file) {
  const buf = execFileSync('ffmpeg', [
    '-v', 'error', '-i', path.join(SRC, file),
    '-vf', `fps=${FPS},hqdn3d=6:6:8:8,scale=${SIZE}:${SIZE}`,
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
  ], { maxBuffer: 1 << 30 });
  const stride = SIZE * SIZE * 3;
  const out = [];
  let dropped = 0;
  for (let o = 0; o + stride <= buf.length; o += stride) {
    const frame = buf.subarray(o, o + stride);
    if (UNIFORM(frame)) { dropped++; continue; }
    out.push(frame);
  }
  if (dropped) console.log(`
  ${file}: dropped ${dropped} blank frame(s)`);
  return out;
}

// A pixel becomes whatever most of its 3x3 neighbourhood is: the speckle filter.
function majority(idx) {
  for (let pass = 0; pass < 2; pass++) {
    const src = Int32Array.from(idx);
    const count = new Map();
    for (let y = 1; y < SIZE - 1; y++) {
      for (let x = 1; x < SIZE - 1; x++) {
        const p = y * SIZE + x;
        count.clear();
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const k = src[p + dy * SIZE + dx];
            count.set(k, (count.get(k) || 0) + 1);
          }
        }
        let best = src[p];
        let most = 0;
        for (const [k, n] of count) if (n > most || (n === most && k === src[p])) { most = n; best = k; }
        idx[p] = best;
      }
    }
  }
  return idx;
}

const grow = (m, on) => {
  const o = Uint8Array.from(m);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const p = y * SIZE + x;
      if (m[p] === on) continue;
      const n = (x > 0 && m[p - 1] === on) || (x < SIZE - 1 && m[p + 1] === on)
        || (y > 0 && m[p - SIZE] === on) || (y < SIZE - 1 && m[p + SIZE] === on);
      if (n) o[p] = on;
    }
  }
  return o;
};
const dilate = (m) => grow(m, 1);

// ----------------------------------------------------------------- trace ----
const ROUND = (d) => d.replace(/-?\d+\.\d+/g, (n) => String(Math.round(Number(n) * 10) / 10));

async function trace(mask) {
  let live = 0;
  for (let p = 0; p < N; p++) if (mask[p]) live++;
  if (live < TRACE.turdSize) return null;

  const img = new Jimp(SIZE, SIZE, 0xffffffff);
  for (let p = 0; p < N; p++) if (mask[p]) img.bitmap.data.writeUInt32BE(0x000000ff, p * 4);

  const svg = await new Promise((res, rej) => potrace.trace(img, TRACE, (e, s) => (e ? rej(e) : res(s))));
  const d = (svg.match(/ d="([^"]+)"/g) || []).map((m) => m.slice(4, -1)).join(' ');
  return d ? ROUND(d) : null;
}

// One frame: mask per palette entry, cleaned, traced, largest area first so the
// small details land on top.
async function traceFrame(masks) {
  const out = [];
  for (const { i, mask, area } of masks.sort((a, b) => b.area - a.area)) {
    if (!area) continue;
    const d = await trace(dilate(mask));
    if (d) out.push([i, d]);
  }
  return out;
}

// ------------------------------------------------------------------ clips ----
async function buildKick() {
  const pal = KICK_PALETTE.map((c) => [
    parseInt(c.hex.slice(1, 3), 16), parseInt(c.hex.slice(3, 5), 16), parseInt(c.hex.slice(5, 7), 16),
  ]);

  const out = [];
  for (const buf of frames('kick.mp4')) {
    const idx = new Int32Array(N);
    for (let p = 0; p < N; p++) {
      const r = buf[p * 3];
      const g = buf[p * 3 + 1];
      const b = buf[p * 3 + 2];
      let best = 0;
      let bd = Infinity;
      for (let c = 0; c < pal.length; c++) {
        const d = (r - pal[c][0]) ** 2 + (g - pal[c][1]) ** 2 + (b - pal[c][2]) ** 2;
        if (d < bd) { bd = d; best = c; }
      }
      idx[p] = best;
    }
    majority(idx);

    const masks = KICK_PALETTE.map((c, i) => {
      if (c.bg) return { i, mask: null, area: 0 };
      const mask = new Uint8Array(N);
      let area = 0;
      for (let p = 0; p < N; p++) if (idx[p] === i) { mask[p] = 1; area++; }
      return { i, mask, area };
    });
    out.push(await traceFrame(masks));
    process.stdout.write('.');
  }
  return {
    size: SIZE,
    fps: FPS,
    paint: KICK_PALETTE.map((c) => ({
      fill: c.fill || c.hex,
      opacity: 1,
      ...(c.stroke ? { stroke: c.stroke, strokeWidth: c.strokeWidth, strokeOpacity: c.strokeOpacity } : {}),
    })),
    frames: out,
  };
}

async function buildNet() {
  const out = [];
  for (const buf of frames('net.mp4')) {
    // Luminance inverted: how much ink is at this pixel.
    const ink = new Float32Array(N);
    for (let p = 0; p < N; p++) ink[p] = 1 - (buf[p * 3] + buf[p * 3 + 1] + buf[p * 3 + 2]) / 765;

    // The solid level first: the goal frame and the ball.
    const solid = new Uint8Array(N);
    for (let p = 0; p < N; p++) if (ink[p] >= NET_LEVELS[1].at) solid[p] = 1;

    // Every thick black line in the source is drawn antialiased, so it is ringed
    // by pixels part way between ink and paper — exactly the range the netting
    // occupies. On the source's white background that halo is invisible. On navy
    // it became a pale outline hugging the outside of the goal frame, which is
    // the white edge showing to the right of the angle where there is nothing at
    // all in the clip.
    //
    // So the netting is everything in its range that is not within reach of
    // solid ink. The real net lines are nowhere near the frame's outside edge;
    // the halo is nothing but.
    let near = solid;
    for (let k = 0; k < 3; k++) near = dilate(near);

    const masks = NET_LEVELS.map((lv, i) => {
      const mask = new Uint8Array(N);
      let area = 0;
      for (let p = 0; p < N; p++) {
        if (ink[p] < lv.at) continue;
        if (i === 0 && near[p]) continue;
        mask[p] = 1;
        area++;
      }
      return { i, mask, area };
    });
    // Levels nest, so the darker one has to paint last however big it is.
    const traced = [];
    for (const m of masks) {
      if (!m.area) continue;
      const d = await trace(dilate(m.mask));
      if (d) traced.push([m.i, d]);
    }
    out.push(traced);
    process.stdout.write('.');
  }
  return { size: SIZE, fps: FPS, paint: NET_LEVELS.map((lv) => ({ fill: lv.hex, opacity: lv.opacity })), frames: out };
}

// ------------------------------------------------------------------ write ----
(async () => {
  const kick = await buildKick();
  const net = await buildNet();
  const out = path.join(ROOT, 'assets', 'intro-frames.json');
  fs.writeFileSync(out, JSON.stringify({ kick, net }));
  const kb = (fs.statSync(out).size / 1024).toFixed(0);
  console.log(`\nwrote assets/intro-frames.json ${kb}kb — kick ${kick.frames.length}, net ${net.frames.length} frames`);
})();
