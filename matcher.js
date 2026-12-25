// Screen cells are 8×8 pixels. Each 2×2 group of cells shares a palette.
const CELLS = 32 * 30;
const BLOCKS = 16 * 15;
const TILES = 256;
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

const excluded = new Set([0x0d, 0x0e, 0x1d, 0x1e, 0x1f, 0x2e, 0x2f, 0x3e, 0x3f, 0x20]);
const choices = Array.from({ length: 64 }, (_, i) => i).filter((i) => !excluded.has(i));
const backgrounds = [0x0f, 0x0f, 0x2d, 0x07, 0x08, 0x17, 0x00, 0x10];

// Keep repeated searches of the same frame deterministic.
function seededRandom(seed) {
  let state = seed;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

export function makeMatcher(tiles, rgb) {
  if (tiles.length !== TILES || rgb.length !== 64) throw new RangeError("Invalid tile or RGB table.");
  const project = makeProjector();
  const { gram, positions, ends, triples } = compileTiles(tiles, project);
  const colors = new Float64Array(64 * 3);
  for (let i = 0; i < 64; i++) ycc(rgb[i][0], rgb[i][1], rgb[i][2], colors, i * 3);

  const pixels = new Float64Array(64 * 3);
  const projected = new Float64Array(64 * 3);
  const sums = new Float64Array(CELLS * 3);
  const norms = new Float64Array(CELLS);
  const expanded = new Float32Array(CELLS * 66 * 3);
  let products;

  function prepare(image, playback = false) {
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
      sums.fill(0, cell * 3, cell * 3 + 3);
      for (let i = 0; i < pixels.length; i++) {
        norm += pixels[i] * projected[i];
        sums[cell * 3 + (i % 3)] += projected[i];
      }
      norms[cell] = norm;
      if (playback) {
        expanded.set(projected, cell * 66 * 3);
        continue;
      }

      // Index 0 covers the whole tile before adding colour differences at
      // masks 1, 2 and 3. Their correlations are reused across palette trials.
      let pos = 0;
      let out = cell * TILES * 9;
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
    for (let cell = 0; cell < CELLS; cell++) {
      const base = baseError(cell);
      let pos = cell * TILES * 9;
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
      errors[region[cell]] += Math.max(0, best);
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
          if (error < best) {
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

  function evaluate(palettes) {
    return Array.from({ length: 4 }, (_, i) => {
      const errors = new Float64Array(BLOCKS);
      score(palettes, i, errors);
      return errors;
    });
  }

  function choose(errors) {
    const attributes = new Uint8Array(BLOCKS);
    for (let i = 0; i < BLOCKS; i++) {
      for (let k = 1; k < 4; k++) {
        if (errors[k][i] < errors[attributes[i]][i]) attributes[i] = k;
      }
    }
    return attributes;
  }

  function assign(image, palettes) {
    prepare(image);
    return choose(evaluate(palettes));
  }

  function climb(seed) {
    const random = seededRandom(seed);
    const pick = (values) => values[Math.floor(random() * values.length)];
    let palettes = Uint8Array.from({ length: 16 }, (_, i) => (i % 4 ? pick(choices) : 0x0f));
    let errors = evaluate(palettes);
    let best = totalError(errors);

    for (let iteration = 0; iteration < 96; iteration++) {
      const trial = palettes.slice();
      let next;
      if (random() < 0.04) {
        const color = pick(backgrounds);
        if (color === palettes[0]) continue;
        for (let i = 0; i < 16; i += 4) trial[i] = color;
        next = evaluate(trial);
      } else {
        const index = Math.floor(random() * 4);
        const changes = random() < 0.5 ? 1 : 2;
        for (let i = 0; i < changes; i++) {
          trial[index * 4 + 1 + Math.floor(random() * 3)] = pick(choices);
        }
        next = errors.slice();
        next[index] = new Float64Array(BLOCKS);
        score(trial, index, next[index]);
      }
      const loss = totalError(next);
      if (loss < best) {
        best = loss;
        palettes = trial;
        errors = next;
      }
    }
    return { palettes, errors, best };
  }

  function search(image) {
    prepare(image);
    const first = climb(0x215af5f1);
    const second = climb(0x728ae622);
    const { palettes, errors } = first.best <= second.best ? first : second;
    return { palettes, attributes: choose(errors) };
  }

  return { assign, match, search };
}

function totalError(errors) {
  let total = 0;
  for (let i = 0; i < BLOCKS; i++) {
    total += Math.min(errors[0][i], errors[1][i], errors[2][i], errors[3][i]);
  }
  return total;
}
