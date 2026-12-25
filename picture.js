import { tiles, screenColors } from "./bank.js";

// A palette is selected once per 2x2 block of cells. Every zero pixel uses
// the same universal background color, even when another palette is selected.
const colors = screenColors.map((hex) => parseInt(hex.slice(1), 16));
export function drawFrame(frame, pixels) {
  const { tileIds, attributes, palettes } = frame;
  for (let i = 0; i < 960; i++) {
    const x = i & 31,
      y = i >> 5;
    const offset = 4 * attributes[(y >> 1) * 16 + (x >> 1)];
    const pattern = tiles[tileIds[i]];
    let q = (y * 2048 + x * 8) * 4;
    for (let row = 0; row < 8; row++) {
      for (let column = 0; column < 8; column++) {
        const index = pattern[row * 8 + column];
        const color = colors[palettes[index === 0 ? 0 : offset + index]];
        pixels[q++] = color >> 16;
        pixels[q++] = (color >> 8) & 255;
        pixels[q++] = color & 255;
        pixels[q++] = 255;
      }
      q += (256 - 8) * 4;
    }
  }
}
