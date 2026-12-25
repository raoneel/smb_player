import { difference, encodeMovie } from "./encoder.js";
import { makeMatcher } from "./matcher.js";
import { tiles, referenceRGB } from "./bank.js";

// Decoded pixels cost about 7 MiB/s. Group frames into browser-backed Blobs
// so long clips can spill out of the JS heap. Only the current group is read.
const groupSize = 16;
const stride = 256 * 240 * 4;
class FrameStore {
  length = 0;
  changes = [];
  groups = [];
  tail = [];
  previous = null;
  cachedGroup = -1;
  append(image) {
    if (this.previous) this.changes.push(difference(this.previous, image));
    this.previous = image;
    this.tail.push(image);
    this.length++;
    if (this.tail.length === groupSize) {
      this.groups.push(typeof FileReaderSync === "function" ? new Blob(this.tail) : this.tail);
      this.tail = [];
    }
  }
  get(index) {
    const group = Math.floor(index / groupSize);
    const slot = index % groupSize;
    if (group === this.groups.length) return this.tail[slot];
    if (Array.isArray(this.groups[group])) return this.groups[group][slot];
    if (group !== this.cachedGroup) {
      this.cache = new FileReaderSync().readAsArrayBuffer(this.groups[group]);
      this.cachedGroup = group;
    }
    return new Uint8Array(this.cache, slot * stride, stride);
  }
}

// Each search scores the same frames with one of convert.py's three seeds.
// Use independent workers when possible. On browsers without nested workers
// the same three searches run serially in this worker.
const pool = [];
let local;
function searchSeed(images, seed, update) {
  const fallback = () => {
    local ??= makeMatcher(tiles, referenceRGB);
    return local.search(images, seed, update);
  };
  if (typeof Worker !== "function") return fallback();
  return new Promise((resolve, reject) => {
    const worker = (pool[seed] ??= new Worker(new URL("./palette-worker.js", import.meta.url), {
      type: "module",
    }));
    worker.onmessage = ({ data }) => {
      if (data.result) resolve(data.result);
      else update(data.progress);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      worker.terminate();
      pool[seed] = null;
      reject(new Error("Palette worker unavailable"));
    };
    worker.postMessage({ images, seed });
  }).catch(fallback);
}

const frames = new FrameStore();
self.onmessage = async ({ data }) => {
  try {
    if (data.image) {
      frames.append(data.image);
      return;
    }
    const movie = await encodeMovie(frames, searchSeed, (stage, progress) =>
      self.postMessage({ stage, progress }),
    );
    self.postMessage({ movie }, [movie.tiles.buffer, movie.attributes.buffer, movie.frameShot.buffer]);
  } catch (error) {
    self.postMessage({ error: error.message });
  } finally {
    if (!data.image) for (const worker of pool) worker?.terminate();
  }
};
