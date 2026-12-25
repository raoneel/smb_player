import { getTrials } from "./trials.js";

// Screen cells are 8×8 pixels. Each 2×2 group of cells shares a palette.
const CELLS = 32 * 30;
const BLOCKS = 16 * 15;
const TILES = 256;
const SEARCH_FRAMES = 3;
const ITERATIONS = 700;
const region = Uint8Array.from({ length: CELLS }, (_, i) => (i >> 6) * 16 + ((i & 31) >> 1));
const quarter = Uint8Array.from({ length: 64 }, (_, i) => (i >> 5) * 2 + ((i >> 2) & 1));
const patch = Uint8Array.from({ length: 64 }, (_, i) => (i >> 4) * 4 + ((i >> 1) & 3));

// Applying the chroma weights here makes ordinary dot products give the
// same luminance/chroma balance as the Python feature vectors.
function ycc(r, g, b, out, pos) {
  out[pos] = 0.299 * r + 0.587 * g + 0.114 * b;
  out[pos + 1] = 0.6 * (-0.169 * r - 0.331 * g + 0.5 * b);
  out[pos + 2] = 0.6 * (0.5 * r - 0.419 * g - 0.081 * b);
}

// The weighted dot product of two multiscale feature vectors can be computed
// by spreading each block's mean back across its pixels on just one side.
// This preserves all four scales without building 255 values per candidate.
function makeProjector() {
  const halves = new Float64Array(4);
  const pairs = new Float64Array(16);
  return function project(input, output, stride, channel) {
    halves.fill(0);
    pairs.fill(0);
    let sum = 0;
    for (let i = 0; i < 64; i++) {
      const value = input[i * stride + channel];
      sum += value;
      halves[quarter[i]] += value;
      pairs[patch[i]] += value;
    }
    for (let i = 0; i < 64; i++) {
      const j = i * stride + channel;
      output[j] =
        (sum / 64 + (0.9 * halves[quarter[i]]) / 16 + (0.55 * pairs[patch[i]]) / 4 + 0.08 * input[j]) /
        64;
    }
  };
}

// Each tile is a linear combination of four binary masks, one per colour.
// Cache their 4×4 dot products so changing palettes never rebuilds the masks.
function compileTiles(tiles, project) {
  const gram = new Float64Array(TILES * 16);
  const positions = new Uint8Array(TILES * 64);
  const ends = new Uint16Array(TILES * 3);
  const triples = new Uint16Array(TILES * 22);
  const mask = new Float64Array(64);
  const projected = new Float64Array(64);
  let pos = 0;
  for (let id = 0; id < TILES; id++) {
    const tile = tiles[id];
    if (tile.length !== 64 || tile.some((index) => index > 3)) {
      throw new RangeError("Each tile must have 64 two-bit indices.");
    }
    // At playback time we can score three pixels at once. Pad the last
    // group with two zeroes to keep all 22 lookups identical.
    for (let i = 0; i < 22; i++) {
      const p = i * 3;
      triples[id * 22 + i] = i * 64 + tile[p] + 4 * (tile[p + 1] || 0) + 16 * (tile[p + 2] || 0);
    }
    for (let k = 0; k < 4; k++) {
      for (let i = 0; i < 64; i++) {
        mask[i] = tile[i] === k ? 1 : 0;
        if (k && tile[i] === k) positions[pos++] = i * 3;
      }
      if (k) ends[id * 3 + k - 1] = pos;
      project(mask, projected, 1, 0);
      for (let i = 0; i < 64; i++) gram[16 * id + 4 * k + tile[i]] += projected[i];
    }
  }
  return { gram, positions, ends, triples };
}

export function makeMatcher(tiles, rgb) {
  if (tiles.length !== TILES || rgb.length !== 64) throw new RangeError("Invalid tile or RGB table.");
  const project = makeProjector();
  const { gram, positions, ends, triples } = compileTiles(tiles, project);
  const colors = new Float64Array(64 * 3);
  for (let i = 0; i < 64; i++) ycc(rgb[i][0], rgb[i][1], rgb[i][2], colors, i * 3);

  const pixels = new Float64Array(64 * 3);
  const projected = new Float64Array(64 * 3);
  const sums = new Float64Array(SEARCH_FRAMES * CELLS * 3);
  const norms = new Float64Array(SEARCH_FRAMES * CELLS);
  const expanded = new Float32Array(CELLS * 66 * 3);
  let products;

  function prepare(image, playback = false, frame = 0) {
    if (!playback) products ??= new Float32Array(CELLS * TILES * 9);
    if (image.length !== 256 * 240 * 4) throw new RangeError("Expected a 256×240 RGBA image.");
    for (let cell = 0; cell < CELLS; cell++) {
      const start = (cell >> 5) * 2048 + (cell & 31) * 8;
      for (let i = 0; i < 64; i++) {
        const p = (start + (i >> 3) * 256 + (i & 7)) * 4;
        ycc(image[p], image[p + 1], image[p + 2], pixels, i * 3);
      }
      for (let c = 0; c < 3; c++) project(pixels, projected, 3, c);
      let norm = 0;
      const sample = frame * CELLS + cell;
      sums.fill(0, sample * 3, sample * 3 + 3);
      for (let i = 0; i < pixels.length; i++) {
        norm += pixels[i] * projected[i];
        sums[sample * 3 + (i % 3)] += projected[i];
      }
      norms[sample] = norm;
      if (playback) {
        expanded.set(projected, cell * 66 * 3);
        continue;
      }

      // Index 0 covers the whole tile before adding colour differences at
      // masks 1, 2 and 3. Their correlations are reused across palette trials.
      let pos = 0;
      let out = sample * TILES * 9;
      for (let k = 0; k < ends.length; k++) {
        const end = ends[k];
        let y = 0,
          cb = 0,
          cr = 0;
        for (; pos < end; pos++) {
          const i = positions[pos];
          y += projected[i];
          cb += projected[i + 1];
          cr += projected[i + 2];
        }
        products[out++] = y;
        products[out++] = cb;
        products[out++] = cr;
      }
    }
  }

  const colorDots = new Float64Array(16);
  const tileNorms = new Float64Array(TILES);
  const coeff = new Float64Array(12);

  function setPalette(palettes, index) {
    for (let a = 0; a < 4; a++) {
      const p = palettes[index * 4 + a] * 3;
      for (let c = 0; c < 3; c++) {
        coeff[a * 3 + c] = -2 * colors[p + c] - (a ? coeff[c] : 0);
      }
      for (let b = 0; b < 4; b++) {
        const q = palettes[index * 4 + b] * 3;
        colorDots[a * 4 + b] =
          colors[p] * colors[q] + colors[p + 1] * colors[q + 1] + colors[p + 2] * colors[q + 2];
      }
    }
    for (let id = 0; id < TILES; id++) {
      let norm = 0;
      for (let i = 0; i < 16; i++) norm += gram[id * 16 + i] * colorDots[i];
      tileNorms[id] = norm;
    }
  }

  function baseError(cell) {
    const offset = cell * 3;
    return (
      norms[cell] + sums[offset] * coeff[0] + sums[offset + 1] * coeff[1] + sums[offset + 2] * coeff[2]
    );
  }

  // Evaluate ||target||² + ||tile||² - 2 target·tile for many palette
  // candidates on a fixed frame. Only a changed palette needs rescoring.
  function score(palettes, index, errors) {
    setPalette(palettes, index);
    errors.fill(0);
    const samples = errors.length * 4;
    let pos = 0;
    for (let cell = 0; cell < samples; cell++) {
      const base = baseError(cell);
      let best = Infinity;
      for (let id = 0; id < TILES; id++, pos += 9) {
        const error =
          base +
          tileNorms[id] +
          products[pos] * coeff[3] +
          products[pos + 1] * coeff[4] +
          products[pos + 2] * coeff[5] +
          products[pos + 3] * coeff[6] +
          products[pos + 4] * coeff[7] +
          products[pos + 5] * coeff[8] +
          products[pos + 6] * coeff[9] +
          products[pos + 7] * coeff[10] +
          products[pos + 8] * coeff[11];
        if (error < best) best = error;
      }
      errors[Math.floor(cell / CELLS) * BLOCKS + region[cell % CELLS]] += Math.max(0, best);
    }
  }

  // For one assigned palette per cell it is cheaper to cache the same dot
  // products in groups of three pixels. Four colours give 4³ possibilities.
  const costs = new Float64Array(22 * 64);
  function prepareCosts(cell) {
    let pos = cell * 66 * 3;
    for (let start = 0; start < costs.length; start += 64) {
      for (let stride = 1; stride <= 16; stride *= 4) {
        const y = expanded[pos++],
          cb = expanded[pos++],
          cr = expanded[pos++];
        const a = y * coeff[3] + cb * coeff[4] + cr * coeff[5];
        const b = y * coeff[6] + cb * coeff[7] + cr * coeff[8];
        const c = y * coeff[9] + cb * coeff[10] + cr * coeff[11];
        for (let i = start; i < start + stride; i++) {
          costs[i + stride] = costs[i] + a;
          costs[i + 2 * stride] = costs[i] + b;
          costs[i + 3 * stride] = costs[i] + c;
        }
      }
    }
  }

  function match(image, palettes, attributes, priorTileIds = null) {
    prepare(image, true);
    const ids = new Uint8Array(CELLS);
    ids.gains = new Float32Array(CELLS);
    for (let index = 0; index < 4; index++) {
      setPalette(palettes, index);
      for (let cell = 0; cell < CELLS; cell++) {
        if (attributes[region[cell]] !== index) continue;
        const base = baseError(cell);
        const prior = priorTileIds ? priorTileIds[cell] : -1;
        prepareCosts(cell);
        let best = Infinity,
          current = 0,
          winner = 0;
        let pos = 0;
        for (let id = 0; id < TILES; id++) {
          let error = base + tileNorms[id];
          for (let k = 0; k < 22; k += 2) {
            error += costs[triples[pos]] + costs[triples[pos + 1]];
            pos += 2;
          }
          error = Math.max(0, error);
          if (id === prior) current = error;
          // Repeated palette entries can make two different tile masks
          // identical. Keep the first index, like NumPy argmin, even if
          // the rearranged dot products differ in their last few bits.
          if (error < best - 1e-7) {
            winner = id;
            best = error;
          }
        }
        ids[cell] = winner;
        const gain = current - best;
        if (gain > 0.06 * current + 8) ids.gains[cell] = gain;
      }
    }
    return ids;
  }

  // prepare_shot uses one assignment for the shot. Add each sampled
  // frame's errors before selecting the best palette for each 16×16 block.
  function assignFrames(images, palettes) {
    const totals = Array.from({ length: 4 }, () => new Float64Array(BLOCKS));
    const errors = new Float64Array(BLOCKS);
    for (const image of images) {
      prepare(image);
      for (let k = 0; k < 4; k++) {
        score(palettes, k, errors);
        for (let i = 0; i < BLOCKS; i++) totals[k][i] += errors[i];
      }
    }
    const attributes = new Uint8Array(BLOCKS);
    for (let i = 0; i < BLOCKS; i++) {
      for (let k = 1; k < 4; k++) {
        if (totals[k][i] < totals[attributes[i]][i]) attributes[i] = k;
      }
    }
    return attributes;
  }

  // In find_palettes each sampled frame has independent blocks, so take
  // the per-block minima BEFORE summing over the three frames.
  function search(images, seed, report) {
    if (images.length !== SEARCH_FRAMES) throw new RangeError("Expected three palette search frames.");
    const { initial, steps } = getTrials(seed);
    const palettes = initial.slice();
    report?.(0);
    const length = SEARCH_FRAMES * CELLS * TILES * 9;
    if (products?.length !== length) products = new Float32Array(length);
    for (let i = 0; i < SEARCH_FRAMES; i++) prepare(images[i], false, i);

    const errors = Array.from({ length: 4 }, () => new Float64Array(SEARCH_FRAMES * BLOCKS));
    for (let i = 0; i < 4; i++) score(palettes, i, errors[i]);
    let best = totalError(errors);
    let candidate = new Float64Array(SEARCH_FRAMES * BLOCKS);

    // trials.js supplies NumPy's seeded choices from convert.py's COLOURS.
    // Slots 1–3 can change. Slot 0 stays black ($0F) in all four palettes.
    for (let i = 0; i < ITERATIONS; i++) {
      const pos = i * 5;
      const index = steps[pos];
      const start = index * 4;
      const first = start + steps[pos + 1];
      const second = start + steps[pos + 3];
      const oldFirst = palettes[first],
        oldSecond = palettes[second];
      palettes[first] = steps[pos + 2];
      if (steps[pos + 3]) palettes[second] = steps[pos + 4];

      const previous = errors[index];
      score(palettes, index, candidate);
      errors[index] = candidate;
      const loss = totalError(errors);
      if (loss < best) {
        best = loss;
        candidate = previous;
      } else {
        errors[index] = previous;
        palettes[first] = oldFirst;
        palettes[second] = oldSecond;
      }
      if ((i + 1) % 20 === 0) report?.((i + 1) / ITERATIONS);
    }
    return { palettes, best };
  }

  return { assignFrames, match, search };
}

function totalError(errors) {
  let total = 0;
  for (let i = 0; i < errors[0].length; i++) {
    total += Math.min(errors[0][i], errors[1][i], errors[2][i], errors[3][i]);
  }
  return total;
}
