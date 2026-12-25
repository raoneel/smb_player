import { makeMatcher } from "./matcher.js";
import { tiles, referenceRGB } from "./bank.js";
import { grade, smooth } from "./grade.js";
const NES_FPS = 60.0988;

// The loader can write 28 consecutive runs of five cells per vblank.
// As in build.py, spend the available writes where they reduce error most.
function updateTable(table, next, frames) {
  if (!table || frames > 8) return next;
  const { gains } = next;
  for (let run = 0; run < 28 * frames; run++) {
    let best = 0,
      start = 0;
    let sum = 0;
    for (let i = 0; i < 960; i++) {
      sum += gains[i];
      if (i >= 5) sum -= gains[i - 5];
      if (i >= 4 && sum > best) {
        best = sum;
        start = i - 4;
      }
    }
    if (best < 1) break;
    for (let i = start; i < start + 5; i++) {
      if (gains[i] > 0) table[i] = next[i];
      gains[i] = 0;
    }
  }
  return table;
}

// Detect cuts using a coarse color signature. Keeping the palette stable
// within each shot avoids flickering between similarly good color choices.
function signature(image) {
  const out = new Uint8Array(16 * 15 * 3);
  let n = 0;
  for (let y = 8; y < 240; y += 16)
    for (let x = 8; x < 256; x += 16) {
      const i = (y * 256 + x) * 4;
      out[n++] = image[i];
      out[n++] = image[i + 1];
      out[n++] = image[i + 2];
    }
  return out;
}
function distance(a, b) {
  let total = 0;
  for (let i = 0; i < a.length; i++) total += Math.abs(a[i] - b[i]);
  return total / a.length;
}

export function createEncoder(ready, onError) {
  const matcher = makeMatcher(tiles, referenceRGB);
  let worker,
    shotStart,
    shot,
    sequence = 0,
    previous,
    prior,
    table,
    last = -1000,
    lastSignature;
  const cache = [];
  const init = () => {
    worker = new Worker(new URL("./palette-worker.js", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }) => {
      if (data.id !== shot?.id) return;
      Object.assign(shot, data, { pending: false });
      cache.unshift(shot);
      if (cache.length > 64) cache.pop();
      table = null;
      ready();
    };
    worker.onerror = () => {
      worker.terminate();
      worker = null;
      if (shot) {
        shot.pending = false;
        shot.fixed = true;
      }
      onError();
    };
    worker.postMessage({ tiles, rgb: referenceRGB });
  };
  try {
    init();
  } catch {
    onError();
  }

  function changeShot(image, key) {
    table = prior = previous = null;
    shot = cache.find((s) => distance(s.key, key) < 14);
    if (shot) return;
    // The first pass uses a fixed four-palette set until the worker finishes.
    const palettes = Uint8Array.of(15, 0, 16, 48, 15, 23, 38, 55, 15, 2, 17, 33, 15, 20, 36, 37);
    const attributes = matcher.assign(image, palettes);
    shot = { palettes, attributes, key, id: ++sequence, pending: !!worker, fixed: !worker };
    worker?.postMessage({ id: shot.id, image });
  }

  function encode(input, time) {
    const frame = Math.floor(time * NES_FPS);
    const elapsed = frame - last;
    if (elapsed === 0 && table) return { ...shot, tileIds: table };
    const key = signature(input);
    const image = grade(input);
    const jumped = elapsed < 0 || elapsed > 12;
    const cut = shot && time - shotStart >= 0.5 && distance(key, lastSignature) > 38;
    if (!shot || cut || (jumped && distance(key, shot.key) > 21)) {
      shotStart = time;
      changeShot(image, key);
    } else if (jumped) {
      shotStart = time;
      table = prior = previous = null;
    }
    // For live playback use a one-sample delay for the centered 20/60/20 filter.
    const target = prior && previous ? smooth(prior, previous, image) : image;
    const ids = matcher.match(target, shot.palettes, shot.attributes, table);
    table = updateTable(table, ids, Math.max(1, elapsed));
    prior = previous;
    previous = image;
    last = frame;
    lastSignature = key;
    return { ...shot, tileIds: table };
  }
  function reset() {
    if (shot?.pending && worker) {
      worker.terminate();
      init();
    }
    cache.length = 0;
    last = -1000;
    shot = prior = previous = table = lastSignature = null;
  }
  return { encode, reset };
}
