// Side elevation in a 400 × 125 design space. The contact line is y = 125.
const TIRE_RADIUS = 30;
const ROAD_SPEED = 440;
const INK = "#160d28";

function gradient(ctx, x0, y0, x1, y1, ...colors) {
  const ramp = ctx.createLinearGradient(x0, y0, x1, y1);
  colors.forEach((color, i) => ramp.addColorStop(i / (colors.length - 1), color));
  return ramp;
}

function shape(ctx, path, color, outline, weight = 1.5) {
  const p = new Path2D(path);
  if (color) {
    ctx.fillStyle = color;
    ctx.fill(p);
  }
  if (outline) {
    ctx.strokeStyle = outline;
    ctx.lineWidth = weight;
    ctx.stroke(p);
  }
}

function oval(ctx, x, y, rx, ry, fill) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function glow(ctx, x, y, radius, color) {
  const light = ctx.createRadialGradient(x, y, 0, x, y, radius);
  light.addColorStop(0, color);
  light.addColorStop(1, color.slice(0, 7) + "00");
  oval(ctx, x, y, radius, radius, light);
}

function wheel(ctx, x, angle) {
  ctx.save();
  ctx.translate(x, 125 - TIRE_RADIUS);
  const metal = gradient(ctx, 0, -21, 8, 21, "#fff5da", "#edab93", "#775b85", "#ffdba3");
  oval(ctx, 0, 0, TIRE_RADIUS, TIRE_RADIUS, "#0e0a20");
  oval(ctx, 0, 0, 26, 26, "#28203f");
  oval(ctx, 0, 0, 23, 23, INK);
  oval(ctx, 0, 0, 21, 21, metal);
  oval(ctx, 0, 0, 18, 18, "#211630");
  oval(ctx, 0, 0, 13, 13, "#514262");
  shape(ctx, "M8 -9 Q15 -9 14 4 L8 6Z", "#ff5943");

  // Leave the brake caliper fixed behind the spinning spokes.
  ctx.rotate(angle);
  for (let i = 0; i < 5; i++) {
    shape(ctx, "M-5 0 L-3 -11 L-6 -18 L3 -19 L5 -13 L3 1Z", "#ffc681");
    shape(ctx, "M-3 -11 L-6 -18 L-3 -18 L1 -12 L0 -5 L-3 -5Z", "#fff7da");
    shape(ctx, "M2 -18 L5 -13 L3 1 L1 -3 L2 -13Z", "#9b5d63");
    ctx.rotate((Math.PI * 2) / 5);
  }
  oval(ctx, 0, 0, 6, 6, "#714654");
  oval(ctx, 0, 0, 4, 4, "#ffedc0");
  oval(ctx, 0, 0, 2, 2, INK);
  ctx.restore();
}

function cabin(ctx) {
  // The rear sail panel and roof form a continuous warm rim around the glass.
  shape(
    ctx,
    "M58 40 L149 10 Q163 4 181 4 L221 4 Q236 4 248 12 L308 49Z",
    gradient(ctx, 0, 5, 0, 43, "#fff194", "#ff6734", "#c40838"),
    INK,
    2,
  );
  shape(ctx, "M71 36 L155 10 L138 24 L107 38Z", INK);
  shape(ctx, "M121 40 L157 12 Q165 8 184 8 L222 8 Q233 8 243 15 L296 48 L283 49Z", INK, "#fff090");
  shape(ctx, "M133 37 L160 16 Q164 13 174 13 L165 39Z", "#97526d");
  shape(ctx, "M140 34 L162 17 L171 15 L160 27Z", "#ffbc72");
  const glass = gradient(ctx, 206, 44, 213, 6, "#231536", "#593157", "#cd696a", "#ffda8b");
  shape(ctx, "M174 39 L183 12 L222 12 Q230 12 239 18 L278 44Z", glass);
  shape(ctx, "M219 12 L227 13 L212 41 L198 40Z M232 15 L235 16 L222 41 L218 41Z", "#ffda8966");
  shape(
    ctx,
    "M176 39 L181 26 Q182 22 189 23 L194 24 L192 33 L198 40Z M240 42 L249 35 L263 38 L276 44Z",
    INK,
  );
  shape(ctx, "M243 12 L302 47 L291 46Z", "#fff7bc");
}

function body(ctx) {
  const paint = gradient(ctx, 190, 34, 187, 106, "#ff9348", "#ff4425", "#fc1236", "#bc0739", "#650e34");
  shape(
    ctx,
    `M7 36 L67 33 L166 38 L289 45 Q350 50 392 69 L399 79 L396 98 L387 106
    L354 108 L353 95 A34 34 0 0 0 285 95 L284 109 L115 109 L113 95
    A34 34 0 0 0 45 95 L44 105 L10 97 L2 84 L2 63Z`,
    paint,
    INK,
    2.5,
  );

  // Sunlit shoulder, belt moulding and the dark recessed rocker panel.
  shape(ctx, "M7 37 L67 34 L291 46 Q351 51 391 70 L289 55 L7 46Z", "#ff6837");
  shape(ctx, "M7 36 L66 33 L296 46 Q351 52 391 69 L337 56 L281 49 L64 37Z", "#ffe08a");
  shape(ctx, "M8 47 L275 56 L107 54 L9 51Z M346 60 L386 69 L355 67Z", "#ffae60");
  shape(
    ctx,
    "M3 70 L45 70 L43 77 L2 77Z M116 71 L282 76 L280 80 L117 77Z M354 78 L398 79 L398 86 L355 84Z",
    INK,
  );
  shape(
    ctx,
    "M114 94 L279 92 L282 108 L116 108Z M354 94 L395 93 L387 105 L354 106Z M5 84 L42 87 L42 103 L11 96Z",
    "#600c36",
  );
  shape(ctx, "M117 101 L281 94 L281 101 L118 105Z M355 101 L392 97 L387 102 L355 104Z", "#ff3b36");
  shape(ctx, "M114 107 L285 104 L285 111 L113 111Z M353 105 L399 102 L393 109 L353 110Z", INK);

  // Door seam, recessed handle, side scoop and its three horizontal vanes.
  shape(ctx, "M166 43 L158 59 L174 96 L258 95 L270 81 L273 51", null, "#730f32");
  shape(ctx, "M180 55 L200 56 L196 61 L179 60Z", INK);
  shape(ctx, "M182 55 L198 56", null, "#ffd293");
  shape(ctx, "M122 58 L158 60 L171 95 L128 97Z", INK, "#ff674c");
  shape(ctx, "M128 61 L151 63 L137 94Z", "#46203f");
  for (let i = 0; i < 3; i++) {
    ctx.save();
    ctx.translate(3 * i, 9 * i);
    shape(ctx, "M123 66 L160 68 L162 71 L124 70Z", "#fa293b");
    ctx.restore();
  }
  shape(ctx, "M261 48 L255 36 L269 34 Q277 34 277 41 L268 44 L270 49Z", INK);
  shape(ctx, "M256 36 L268 33 Q275 33 277 39 L258 40Z", "#ff6037", "#ffce7a", 1);
}

function lampsAndTrim(ctx) {
  // Rear wing and wraparound tail lamp.
  shape(ctx, "M10 37 L17 28 L32 29 L27 36Z M43 34 L46 29 L55 29 L54 35Z", INK);
  shape(ctx, "M1 23 L66 26 L70 31 L5 30Z", "#ed1336", INK, 2);
  shape(ctx, "M2 23 L60 26", null, "#ffbf73", 2);
  shape(ctx, "M4 48 L34 49 L29 65 L2 65Z", INK);
  shape(ctx, "M5 51 L29 52 L26 61 L4 61Z", "#ff1138");
  shape(ctx, "M5 52 L21 53 L19 57 L5 57Z", "#ffe390");
  glow(ctx, 6, 55, 23, "#ff2036a8");

  // Raised lamp pod and small amber indicator below it.
  shape(ctx, "M342 58 L359 44 L372 46 L376 63Z", "#f5292d", INK, 2);
  shape(ctx, "M345 56 L359 44 L371 46", null, "#ffdb83", 2);
  shape(ctx, "M365 46 L375 47 L378 62 L366 60Z", INK);
  shape(ctx, "M369 48 L374 49 L376 60 L370 58Z", "#ffffd7");
  shape(ctx, "M374 70 L391 72 L394 78 L374 77Z", "#ffb433", INK);
  shape(ctx, "M357 88 L381 88 L378 94 L357 94Z", INK);
  glow(ctx, 375, 54, 24, "#fff492bc");
}

export function drawCar(ctx, x, y, width, time) {
  const scale = width / 400;
  const angle = (ROAD_SPEED * time) / (TIRE_RADIUS * scale);
  ctx.save();
  ctx.translate(x - width / 2, y - 125 * scale);
  ctx.scale(scale, scale);
  ctx.lineJoin = "round";
  oval(ctx, 190, 121, 207, 10, "#100b2788");
  oval(ctx, 190, 122, 168, 5, "#0b0821ce");
  shape(
    ctx,
    "M373 50 L596 61 L616 126 L376 57Z",
    gradient(ctx, 373, 0, 592, 0, "#fff4b16b", "#ffdc8200"),
  );

  // The suspension moves independently of the tires.
  ctx.save();
  ctx.translate(0, Math.sin(time * 10) * 0.65 + Math.sin(time * 19) * 0.35);
  shape(ctx, "M33 82 L59 53 L338 55 L369 85 L356 108 L39 107Z", "#180e25");
  cabin(ctx);
  body(ctx);
  lampsAndTrim(ctx);
  ctx.restore();
  wheel(ctx, 79, angle);
  wheel(ctx, 319, angle);
  ctx.restore();
}
