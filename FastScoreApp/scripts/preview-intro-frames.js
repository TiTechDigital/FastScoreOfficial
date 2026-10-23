// Renders assets/intro-frames.json to contact sheets so the traced frames can
// actually be looked at:
//
//   scratch/intro-kick.png, scratch/intro-net.png  (path given as an argument)
//
// This exists because two real defects in the traced frames were invisible in
// every other kind of check. One was a solid black frame in the source that
// traced to a full-screen white rectangle — a flash on the splash, and a clean
// diff. The other was speckle: dozens of sub-9px shapes fizzing around the boot,
// including white ones. Both are unmissable in a contact sheet.
//
// Frames are drawn on the splash's own navy so contrast is judged against what
// ships, not against white. It also reports every suspiciously small shape,
// which is the speckle check in numbers.
//
// Run: node scripts/preview-intro-frames.js [outDir]   (needs ffmpeg on PATH)

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { Resvg } = require('@resvg/resvg-js');

const ROOT = path.join(__dirname, '..');
const OUT = process.argv[2] || path.join(ROOT, 'scratch');
const NAVY = '#0B2A55';
const CELL = 300;
// Below this, in the clip's own 450px square, a shape is speckle rather than art.
const SPECK = 9;

fs.mkdirSync(OUT, { recursive: true });
const intro = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'intro-frames.json'), 'utf8'));

for (const name of Object.keys(intro)) {
  const clip = intro[name];
  const dir = fs.mkdtempSync(path.join(OUT, name + '-'));

  clip.frames.forEach((frame, i) => {
    const paths = frame.map(([p, d]) => {
      const q = clip.paint[p];
      const rim = q.stroke
        ? ` stroke='${q.stroke}' stroke-width='${q.strokeWidth}' stroke-opacity='${q.strokeOpacity}'`
        : '';
      return `<path d='${d}' fill='${q.fill}' fill-opacity='${q.opacity}' fill-rule='evenodd'${rim}/>`;
    }).join('');

    const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${clip.size} ${clip.size}'`
      + ` width='${CELL}' height='${CELL}'><rect width='${clip.size}' height='${clip.size}'`
      + ` fill='${NAVY}'/>${paths}</svg>`;
    fs.writeFileSync(path.join(dir, String(i + 1).padStart(3, '0') + '.png'), new Resvg(svg).render().asPng());
  });

  const cols = Math.min(5, clip.frames.length);
  const rows = Math.ceil(clip.frames.length / cols);
  const sheet = path.join(OUT, 'intro-' + name + '.png');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', path.join(dir, '%03d.png'),
    '-vf', `tile=${cols}x${rows}`, '-frames:v', '1', sheet]);
  fs.rmSync(dir, { recursive: true, force: true });

  // Every shape small enough to be noise, so the fizz is countable and not just
  // a matter of opinion about a picture.
  let specks = 0;
  let total = 0;
  clip.frames.forEach((frame, i) => frame.forEach(([p, d]) => {
    for (const sub of d.split('M').slice(1)) {
      const pts = [...sub.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => [+m[1], +m[2]]);
      if (!pts.length) continue;
      total++;
      const xs = pts.map((v) => v[0]);
      const ys = pts.map((v) => v[1]);
      const w = Math.max(...xs) - Math.min(...xs);
      const h = Math.max(...ys) - Math.min(...ys);
      if (Math.max(w, h) < SPECK) {
        specks++;
        console.log(`  speck ${name} frame ${i} ${clip.paint[p].fill} ${w.toFixed(1)}x${h.toFixed(1)}`);
      }
    }
  }));
  console.log(`${sheet} — ${clip.frames.length} frames, ${total} shapes, ${specks} under ${SPECK}px`);
}
