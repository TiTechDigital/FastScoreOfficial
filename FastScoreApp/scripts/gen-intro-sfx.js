// Cuts the launch animation's two hits from one recording:
//
//   assets/source/kick.mp3 -> assets/sfx-strike.mp3  (boot meets ball)
//                          -> assets/sfx-net.mp3     (ball meets net)
//
// Source: "Ball kicked" by Joseph Sardin, BigSoundBank sound 1044 —
// https://bigsoundbank.com/ball-kicked-s1044.html — released royalty-free with
// no attribution required and no permission needed, commercial use included.
// Twelve seconds, five kicks, mono 48kHz. It is kept in assets/source/ so this
// script runs without the network, the way the video pipeline does.
//
// The licence is why this recording and not the obvious one: Wikimedia's
// Soccer_kick_effect.ogg is CC-BY-SA, whose share-alike clause has no business
// reaching into an app bundle over a 200ms sound effect.
//
// Both hits come from the same recording on purpose. A real net does not have
// its own noise so much as it muffles the ball's: the net cue is a second kick
// from the same session with everything above 1kHz taken off, a short triple
// slapback for the depth of a goalmouth, and a whisper of filtered noise for the
// rustle of the cords. Layering two unrelated libraries is what makes a
// two-sound cue sound like two sounds.
//
// Both are trimmed hard. The transients decay to nothing inside 90ms and the
// rest was dead air — 3.5kb and 5.9kb, against 460kb of source.
//
// Run: node scripts/gen-intro-sfx.js  (needs ffmpeg on PATH)

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'assets', 'source', 'kick.mp3');
const OUT = path.join(ROOT, 'assets');

// Onsets of the five kicks in the source, from ffmpeg's silencedetect. The two
// picked are the cleanest: no wind, no footstep before the contact.
const STRIKE_AT = 5.19;
const NET_AT = 7.93;

// Broadcast-ish loudness, peaks left 1.5dB clear. A splash cue that clips is
// worse than one nobody notices.
const NORM = 'loudnorm=I=-13:TP=-1.5:LRA=11';

const ff = (args) => execFileSync('ffmpeg', ['-y', '-v', 'error', ...args]);

if (!fs.existsSync(SRC)) throw new Error('missing source recording: ' + SRC);

// The strike: the contact as recorded, topped and tailed.
ff([
  '-ss', String(STRIKE_AT), '-t', '0.22', '-i', SRC,
  '-af', `afade=t=in:st=0:d=0.003,afade=t=out:st=0.15:d=0.07,${NORM}`,
  '-ac', '1', '-ar', '44100', '-b:a', '96k', path.join(OUT, 'sfx-strike.mp3'),
]);

// The net: the same kind of contact heard through a net and a goalmouth.
ff([
  '-ss', String(NET_AT), '-t', '0.34', '-i', SRC,
  '-f', 'lavfi', '-t', '0.34', '-i', 'anoisesrc=d=0.34:c=pink:a=0.5',
  '-filter_complex', [
    '[0:a]lowpass=f=1000,volume=2.2,afade=t=in:st=0:d=0.008,'
      + 'aecho=0.9:0.6:25|55|90:0.30|0.18|0.09[thud]',
    '[1:a]bandpass=f=2600:width_type=h:width=1800,'
      + 'afade=t=out:st=0.015:d=0.16,volume=0.30[rustle]',
    '[thud][rustle]amix=inputs=2:duration=first:normalize=0,'
      + `afade=t=out:st=0.22:d=0.12,${NORM}`,
  ].join(';'),
  '-ac', '1', '-ar', '44100', '-b:a', '96k', path.join(OUT, 'sfx-net.mp3'),
]);

for (const f of ['sfx-strike.mp3', 'sfx-net.mp3']) {
  console.log(f, (fs.statSync(path.join(OUT, f)).size / 1024).toFixed(1) + 'kb');
}
