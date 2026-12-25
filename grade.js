const width = 256;
const height = 240;
const luma = new Float32Array(width * height);
const intermediate = new Float32Array(luma.length);
const blurred = new Float32Array(luma.length);
const gamma = Float32Array.from({ length: 256 }, (_, i) => Math.fround(i / 255) ** Math.fround(0.8));
const red = Math.fround(0.299);
const green = Math.fround(0.587);
const blue = Math.fround(0.114);

function measureLuma(image) {
  if (image.length !== luma.length * 4) throw new RangeError("Expected a 256 × 240 RGBA frame.");
  for (let i = 0, p = 0; i < luma.length; i++, p += 4) {
    luma[i] = red * gamma[image[p]] + green * gamma[image[p + 1]] + blue * gamma[image[p + 2]];
  }
}

// Locate a zero-based rank and its offset within the matching histogram bin.
function locate(counts, rank) {
  let bin = 0;
  while (rank >= counts[bin]) rank -= counts[bin++];
  return [bin, rank];
}

/** Return the shot's 2nd and 98th luma percentiles with NumPy's linear interpolation. */
export function measureRange(images) {
  if (!images.length) throw new RangeError("At least one frame is needed to measure the shot.");

  // Nonnegative float32s sort in the same order as their unsigned bit patterns.
  // Count high words first, then refine only the bins containing our ranks.
  // This avoids retaining or sorting a full shot's worth of pixel values.
  const bits = new Uint32Array(luma.buffer);
  const counts = new Uint32Array(65536);
  for (const image of images) {
    measureLuma(image);
    for (let i = 0; i < bits.length; i++) counts[bits[i] >>> 16]++;
  }

  const last = images.length * bits.length - 1;
  const ranks = [0.02 * last, 0.98 * last];
  const bins = ranks.flatMap((rank) => [
    locate(counts, Math.floor(rank)),
    locate(counts, Math.ceil(rank)),
  ]);
  const detail = new Array(counts.length);
  for (const [high] of bins) detail[high] ??= new Uint32Array(65536);
  for (const image of images) {
    measureLuma(image);
    for (let i = 0; i < bits.length; i++) {
      const histogram = detail[bits[i] >>> 16];
      if (histogram) histogram[bits[i] & 65535]++;
    }
  }

  const values = bins.map(([high, offset]) => {
    const [low] = locate(detail[high], offset);
    bits[0] = (high << 16) | low;
    return luma[0];
  });
  return ranks.map((rank, i) => {
    const start = values[2 * i];
    return start + (rank % 1) * (values[2 * i + 1] - start);
  });
}

// scipy.ndimage.gaussian_filter uses a radius of 4σ and reflects the edges.
// Store only one half of the symmetric kernel, including its center weight.
const sigma = 5;
const radius = 4 * sigma;
const kernel = Float64Array.from({ length: radius + 1 }, (_, i) => Math.exp(-0.5 * (i / sigma) ** 2));
const weight = 2 * kernel.reduce((sum, w) => sum + w, 0) - kernel[0];
for (let i = 0; i <= radius; i++) kernel[i] /= weight;
const line = new Float32Array(Math.max(width, height) + 2 * radius);

function filterAxis(source, target, vertical) {
  const length = vertical ? height : width;
  const count = vertical ? width : height;
  const stride = vertical ? width : 1;
  const step = vertical ? 1 : width;
  for (let n = 0; n < count; n++) {
    const base = n * step;
    for (let i = 0; i < length; i++) line[radius + i] = source[base + i * stride];
    for (let i = 0; i < radius; i++) {
      line[radius - 1 - i] = line[radius + i];
      line[radius + length + i] = line[radius + length - 1 - i];
    }
    for (let i = 0; i < length; i++) {
      const center = radius + i;
      let total = kernel[0] * line[center];
      for (let j = 1; j <= radius; j++) {
        total += kernel[j] * (line[center - j] + line[center + j]);
      }
      target[base + i * stride] = total;
    }
  }
}

function clip(value) {
  return Math.max(0, Math.min(1, value));
}

/** Grade one frame using the shared shot range. Leave RGB unrounded for tile matching. */
export function grade(image, range = measureRange([image])) {
  const [low, high] = range;
  const span = Math.max(0.25, high - low);
  measureLuma(image);
  filterAxis(luma, intermediate, true);
  filterAxis(intermediate, blurred, false);

  const out = new Float32Array(image.length);
  for (let i = 0, p = 0; i < luma.length; i++, p += 4) {
    const light = luma[i];
    const stretched = (light - low) / span;
    const adjusted = clip(light + 0.6 * (stretched - light) + 0.6 * (light - blurred[i]));
    out[p] = 255 * clip(adjusted + 1.2 * (gamma[image[p]] - light));
    out[p + 1] = 255 * clip(adjusted + 1.2 * (gamma[image[p + 1]] - light));
    out[p + 2] = 255 * clip(adjusted + 1.2 * (gamma[image[p + 2]] - light));
    out[p + 3] = 255;
  }
  return out;
}

/** Blend only interior frames of a shot so cuts stay sharp. */
export function smooth(previous, image, next) {
  const out = new Float32Array(image.length);
  for (let i = 0; i < out.length; i++) {
    out[i] = 0.2 * previous[i] + 0.6 * image[i] + 0.2 * next[i];
  }
  return out;
}
