// A silent, seekable test clip. Only the moving layers need redrawing.
import { drawCar } from "./car.js";

function surface(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c.getContext("2d");
}

function random(seed) {
  return () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
}

function gradient(ctx, top, bottom, stops) {
  const fill = ctx.createLinearGradient(0, top, 0, bottom);
  for (const [where, color] of stops) fill.addColorStop(where, color);
  return fill;
}

function landscape() {
  const ctx = surface(960, 540);
  const rand = random(89);
  ctx.fillStyle = gradient(ctx, 0, 300, [
    [0, "#362075"],
    [0.21, "#9041ba"],
    [0.43, "#f1609e"],
    [0.65, "#ff8857"],
    [0.89, "#ffc555"],
    [1, "#ffcb85"],
  ]);
  ctx.fillRect(0, 0, 960, 300);
  const glow = ctx.createRadialGradient(621, 196, 90, 621, 196, 296);
  glow.addColorStop(0, "#ffc355bb");
  glow.addColorStop(0.55, "#ff895340");
  glow.addColorStop(1, "#ff6b3100");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 960, 300);
  for (let i = 0; i < 120; i++) {
    const x = rand() * 960,
      y = rand() * 103,
      size = rand() * 2 + 0.5;
    ctx.fillStyle = "#ffefd7c0";
    ctx.fillRect(x, y, size, size);
    if (i % 14 === 0) {
      ctx.fillRect(x - 3, y, 8, 1.5);
      ctx.fillRect(x, y - 4, 1.5, 10);
    }
  }

  // Long low clouds and a striped setting sun.
  for (let i = 0; i < 30; i++) {
    const x = rand() * 980,
      y = 65 + rand() * 167,
      w = 28 + rand() * 145;
    ctx.fillStyle = i % 2 ? "#ffb68774" : "#ed73acaa";
    ctx.beginPath();
    ctx.ellipse(x, y, w, 1 + rand() * 3, -0.01, 0, 2 * Math.PI);
    ctx.fill();
    ctx.fillRect(x - w / 2, y + 5, w * 0.8, 1);
  }
  ctx.save();
  ctx.beginPath();
  ctx.arc(615, 193, 111, 0, 2 * Math.PI);
  ctx.clip();
  ctx.fillStyle = gradient(ctx, 82, 300, [
    [0, "#fffeed"],
    [0.55, "#fff194"],
    [1, "#ffb048"],
  ]);
  ctx.fillRect(500, 80, 230, 109);
  for (let i = 0; i < 8; i++) ctx.fillRect(500, 191 + i * 15, 230, 13 - i);
  ctx.restore();

  const ridge = (points, color, roughness) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, 300);
    for (let i = 1; i < points.length; i++) {
      const [x, y] = points[i - 1],
        [x2, y2] = points[i];
      for (let p = 0; p < x2 - x; p += 4) {
        ctx.lineTo(x + p, y + ((y2 - y) * p) / (x2 - x) + rand() * roughness);
      }
    }
    ctx.lineTo(960, 300);
    ctx.fill();
  };
  ridge(
    [
      [0, 96],
      [120, 168],
      [213, 144],
      [265, 190],
      [355, 139],
      [403, 179],
      [430, 173],
      [501, 233],
      [537, 215],
      [604, 251],
      [725, 205],
      [764, 227],
      [882, 130],
      [960, 179],
    ],
    "#b15192",
    7,
  );
  ridge(
    [
      [0, 182],
      [62, 143],
      [141, 172],
      [221, 233],
      [286, 214],
      [349, 249],
      [420, 226],
      [497, 208],
      [570, 253],
      [629, 270],
      [721, 241],
      [758, 247],
      [840, 176],
      [887, 195],
      [960, 166],
    ],
    "#7a407e",
    6,
  );

  function city(start, end, color, scale) {
    for (let x = start; x < end; ) {
      const w = 8 + rand() * 23,
        h = (12 + rand() * 57) * scale,
        y = 301 - h;
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w, h);
      if (rand() > 0.38) ctx.fillRect(x + 3, y - 5, w * 0.45, 6);
      if (rand() > 0.7) ctx.fillRect(x + w * 0.6, y - 16, 2, 18);
      ctx.fillStyle = "#ffad75";
      for (let j = 4; j < h - 3; j += 7) {
        if (rand() > 0.42) ctx.fillRect(x + 3, y + j, 3 + rand() * w * 0.58, 2);
      }
      x += w + rand() * 4;
    }
  }
  city(0, 495, "#58326d", 1.1);
  city(450, 574, "#76406e", 0.43);
  city(691, 960, "#573371", 0.93);
  city(0, 363, "#32235a", 1.7);
  city(800, 960, "#372351", 1.64);
  ctx.fillStyle = gradient(ctx, 297, 408, [
    [0, "#ff9171"],
    [0.23, "#bc5abc"],
    [0.77, "#5f3c9e"],
    [1, "#362364"],
  ]);
  ctx.fillRect(0, 297, 960, 111);
  for (let i = 0; i < 370; i++) {
    const x = rand() * 960,
      y = 299 + rand() * 108;
    ctx.fillStyle = rand() > 0.48 ? "#77348c88" : "#ffa9a18c";
    ctx.fillRect(x, y, rand() * 65 + 4, rand() * 2 + 1);
  }
  ctx.fillStyle = "#16122e";
  ctx.fillRect(0, 398, 960, 142);
  ctx.fillStyle = gradient(ctx, 412, 540, [
    [0, "#432857"],
    [0.65, "#271937"],
    [1, "#18152e"],
  ]);
  ctx.fillRect(0, 412, 960, 128);
  ctx.fillStyle = "#ee799a";
  ctx.fillRect(0, 406, 960, 4);
  ctx.fillStyle = "#a15a89";
  ctx.fillRect(0, 500, 960, 3);

  // A hefty foreground palm, drawn once and reused at multiple depths.
  return ctx.canvas;
}

function palm() {
  const ctx = surface(416, 510);
  const rand = random(311);
  ctx.translate(182, 112);
  ctx.fillStyle = "#1a122e";
  ctx.beginPath();
  ctx.moveTo(-4, 0);
  ctx.quadraticCurveTo(-20, 120, 21, 400);
  ctx.lineTo(52, 400);
  ctx.quadraticCurveTo(3, 122, 7, 0);
  ctx.fill();
  for (let i = 0; i < 16; i++) {
    ctx.save();
    if (i % 2) ctx.scale(-1, 1);
    ctx.rotate((i >> 1) * 0.31 - 0.95);
    const n = rand() * 71 + 105,
      bend = rand() * 52 + 52;
    const y = (x) => bend * (x / n) ** 2 - (38 * x) / n;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    for (let x = 0; x < n; x += 4) ctx.lineTo(x, y(x) - 10 * Math.sin((x / n) * Math.PI));
    for (let x = n; x > 0; x -= 5) {
      ctx.lineTo(x + 9, y(x) + (10 + rand() * 34) * Math.sin((x / n) * Math.PI));
      ctx.lineTo(x - 2, y(x) - rand() * 6);
    }
    ctx.fill();
    ctx.restore();
  }
  return ctx.canvas;
}

export function createDrive() {
  const sky = landscape(),
    tree = palm();
  const rand = random(93);
  const reflections = Array.from({ length: 78 }, () => [rand() * 2 - 1, rand() * 98, rand() * 75]);
  return (ctx, t) => {
    ctx.drawImage(sky, 0, 0);
    for (const [offset, y, w] of reflections) {
      const x = 615 + offset * (70 + y * 0.6) + 10 * Math.sin(2 * t + y);
      ctx.fillStyle = y < 27 ? "#fff2a6" : "#ffad6a";
      ctx.fillRect(x - w / 2, 299 + y, w, 2.8);
    }
    for (let i = 0; i < 5; i++) {
      const x = 280 + i * 33 + t * 7,
        y = 102 + Math.cos(i * 2) * 16 + i * 3;
      const flap = Math.sin(t * 4 + i) * 5;
      ctx.strokeStyle = "#48205c";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x - 11, y - flap);
      ctx.quadraticCurveTo(x - 3, y - 4, x, y + 3);
      ctx.quadraticCurveTo(x + 3, y - 4, x + 11, y - flap);
      ctx.stroke();
    }
    // One traversal of the 12-second loop moves distant and nearby scenery by whole periods.
    for (const [start, scale] of [
      [52, 0.96],
      [184, 0.64],
      [866, 0.87],
      [1073, 1.14],
    ]) {
      let x = ((start - t * 110 + 1620) % 1320) - 300;
      ctx.drawImage(tree, x - 182 * scale, 405 - 510 * scale, 416 * scale, 510 * scale);
    }
    ctx.fillStyle = "#241936";
    ctx.fillRect(0, 365, 960, 10);
    ctx.fillRect(0, 389, 960, 5);
    ctx.fillStyle = "#ffa184";
    ctx.fillRect(0, 364, 960, 3);
    for (let x = -((t * 330) % 120); x < 960; x += 120) {
      ctx.fillStyle = "#211934";
      ctx.fillRect(x, 366, 11, 37);
      ctx.fillStyle = "#fc969a";
      ctx.fillRect(x + 3, 368, 5, 4);
    }
    for (let x = -((t * 440) % 176); x < 960; x += 176) {
      ctx.fillStyle = "#fdaf76";
      ctx.fillRect(x, 480, 115, 6);
      ctx.fillStyle = "#49305b";
      ctx.fillRect(x + 19, 518, 152, 4);
    }
    drawCar(ctx, 445 + 32 * Math.sin((t * Math.PI) / 6), 454, 392, t);
  };
}
