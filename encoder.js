import { makeMatcher } from "./matcher.js";
import { tiles, referenceRGB } from "./bank.js";
import { measureRange, grade, smooth } from "./grade.js";
import { schedule, sourceFrame, outputCount } from "./schedule.js";

// convert.py samples the top-left pixel of every 8×8 tile before grading.
export function difference(a, b) {
  let sum = 0;
  for (let y = 0; y < 240; y += 8) {
    for (let p = y * 256 * 4; p < (y + 1) * 256 * 4; p += 8 * 4) {
      sum += Math.abs(a[p] - b[p]) + Math.abs(a[p + 1] - b[p + 1]) + Math.abs(a[p + 2] - b[p + 2]);
    }
  }
  return sum / (960 * 3);
}

// changes[f-1] is the transition into source frame f, sampled at 30 fps.
// A pan can change many pixels. A cut also stands out from nearby motion.
export function findScenes(changes) {
  const cuts = [0];
  const length = changes.length + 1;
  for (let f = 15; f <= length - 15; f++) {
    const change = changes[f - 1];
    if (change <= 18 || f - cuts.at(-1) < 15) continue;
    const neighbours = changes.slice(f - 4, f + 3);
    neighbours.splice(3, 1);
    neighbours.sort((a, b) => a - b);
    if (change > 3 * ((neighbours[2] + neighbours[3]) / 2)) cuts.push(f);
  }
  return cuts;
}

function sampleChanges(frames) {
  let previous = frames.get(0);
  const changes = [];
  for (let i = 1; i < frames.length; i++) {
    const image = frames.get(i);
    changes.push(difference(previous, image));
    previous = image;
  }
  return changes;
}

// Keep a small rolling window so smoothing can look ahead without holding
// an entire shot as floating-point pixels. A table preload can jump ahead.
function gradedFrames(frames, shots, owner) {
  const cache = new Map();
  function get(i) {
    if (!cache.has(i)) {
      if (cache.size >= 5) cache.delete(cache.keys().next().value);
      cache.set(i, grade(frames.get(i), shots[owner[i]].range));
    }
    return cache.get(i);
  }
  return (i) => {
    if (owner[i - 1] !== owner[i] || owner[i] !== owner[i + 1]) return get(i);
    return smooth(get(i - 1), get(i), get(i + 1));
  };
}

export async function encodeMovie(frames, searchSeed, report = () => {}) {
  if (!frames.length) throw new Error("The video has no frames.");
  const cuts = findScenes(frames.changes ?? sampleChanges(frames));
  const owner = new Uint32Array(frames.length);
  const shots = cuts.map((start, index) => {
    const end = cuts[index + 1] ?? frames.length;
    owner.fill(index, start, end);
    return { start, end };
  });
  const matcher = makeMatcher(tiles, referenceRGB);
  const image = gradedFrames(frames, shots, owner);
  for (const [index, shot] of shots.entries()) {
    const { start, end } = shot;
    const length = end - start;
    const progress = (fraction) =>
      report(
        "Choosing colors · Shot " + (index + 1) + " of " + shots.length,
        (index + fraction) / shots.length,
      );
    progress(0);
    shot.range = measureRange({
      length,
      *[Symbol.iterator]() {
        for (let i = start; i < end; i++) yield frames.get(i);
      },
    });
    // np.linspace(0, length - 1, 5).astype(int)[1:4]
    const examples = [1, 2, 3].map((n) => image(start + Math.floor(((length - 1) * n) / 4)));
    const fractions = [0, 0, 0];
    const search = searchSeed ?? ((images, seed, update) => matcher.search(images, seed, update));
    const results = await Promise.all(
      [0, 1, 2].map((seed) =>
        search(examples, seed, (value) => {
          fractions[seed] = value;
          progress(0.05 + 0.28 * (fractions[0] + fractions[1] + fractions[2]));
        }),
      ),
    );
    // Keep seed order on ties, even when workers finish in a different order.
    shot.palettes = results.reduce((a, b) => (b.best < a.best ? b : a)).palettes;
    function* samples() {
      const stride = Math.max(1, Math.floor(length / 12));
      for (let i = start; i < end; i += stride) yield image(i);
    }
    shot.attributes = matcher.assignFrames(samples(), shot.palettes);
    progress(1);
  }

  function match(i, prior) {
    const shot = shots[owner[i]];
    return matcher.match(image(i), shot.palettes, shot.attributes, prior);
  }

  // Store what actually made it into each visible table. Preview, seeking
  // and recording then read identical frames regardless of display refresh.
  const count = outputCount(frames.length);
  const movie = {
    shots: shots.map(({ start, palettes, attributes }) => ({ start, palettes, attributes })),
    count,
    frameShot: new Uint32Array(count),
    tiles: new Uint8Array(count * 960),
    attributes: new Uint8Array(count * 240),
  };
  let i = 0;
  report("Matching tiles", 0);
  for (const frame of schedule(shots, match, frames.length)) {
    movie.tiles.set(frame.tileIds, i * 960);
    movie.attributes.set(frame.attributes, i * 240);
    movie.frameShot[i] = owner[sourceFrame(i, frames.length)];
    i++;
    if (i % 8 === 0 || i === count) report("Matching tiles", i / count);
  }
  return movie;
}
