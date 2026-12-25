// Fixed-size scratch buffers shared across frames of the 256 × 240 encoder.
const width = 256;
const height = 240;
const luma = new Float32Array(width * height);
const blurred = new Float32Array(width * height);
const scratch = new Float32Array(width * height);
const curve = new Float32Array(256);
let lastGamma;

// Sliding row means with reflected edges, as in scipy.ndimage. Transpose
// each result so the next pass can filter columns using the same loop.
function blurRows(source, target, cols, rows, radius) {
  const scale = 1 / (2 * radius + 1);
  for (let y = 0; y < rows; y++) {
    const base = y * cols;
    let sum = source[base + radius];
    for (let x = 0; x < radius; x++) sum += 2 * source[base + x];

    for (let x = 0; x < cols; x++) {
      target[x * rows + y] = sum * scale;
      const left = x - radius;
      const right = x + radius + 1;
      sum -= source[base + (left < 0 ? -left - 1 : left)];
      sum += source[base + (right >= cols ? 2 * cols - right - 1 : right)];
    }
  }
}

/** Grade a 256 × 240 RGBA frame in place, leaving alpha untouched. */
export function grade(image, gamma = 0.8) {
  if (image.length !== luma.length * 4) throw new RangeError("Expected a 256 × 240 RGBA frame.");
  if (gamma !== lastGamma) {
    for (let i = 0; i < 256; i++) curve[i] = 255 * (i / 255) ** gamma;
    lastGamma = gamma;
  }

  for (let i = 0, p = 0; i < luma.length; i++, p += 4) {
    luma[i] = 0.299 * curve[image[p]] + 0.587 * curve[image[p + 1]] + 0.114 * curve[image[p + 2]];
  }

  // Box widths 5, 9, 9 and 11 approximate a Gaussian with sigma 5.
  // Each pair of passes restores the original image orientation.
  let source = luma;
  for (const radius of [2, 4, 4, 5]) {
    blurRows(source, scratch, width, height, radius);
    blurRows(scratch, blurred, height, width, radius);
    source = blurred;
  }

  const out = image instanceof Uint8ClampedArray ? image : new Uint8ClampedArray(image.length);
  for (let i = 0, p = 0; i < luma.length; i++, p += 4) {
    const light = luma[i];
    const sharp = light + 0.7 * (light - blurred[i]);
    const adjusted = Math.min(255, Math.max(0, (sharp - 127.5) * 1.18 + 132.6));
    out[p] = adjusted + (curve[image[p]] - light) * 1.15;
    out[p + 1] = adjusted + (curve[image[p + 1]] - light) * 1.15;
    out[p + 2] = adjusted + (curve[image[p + 2]] - light) * 1.15;
    out[p + 3] = image[p + 3];
  }
  return out;
}

/** Blend adjacent frames from the same shot without changing the inputs. */
export function smooth(prev, image, next) {
  const out = new Uint8ClampedArray(image.length);
  for (let i = 0; i < out.length; i++) {
    out[i] = (prev[i] + 3 * image[i] + next[i]) / 5;
  }
  return out;
}
