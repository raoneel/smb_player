import { roles } from "./roles.js";
import { scenesForTile, hex } from "./tile-info.js";

const clamp = (value, max) => Math.max(0, Math.min(value, max));

// Draw only the neighborhood of one verified 8 × 8 occurrence. At screen
// edges the crop moves inward, but the marker stays on the original pixels.
function drawCrop(ctx, image, [x, y]) {
  const left = clamp(x - 32, image.naturalWidth - 72);
  const top = clamp(y - 20, image.naturalHeight - 48);
  ctx.drawImage(image, left, top, 72, 48, 0, 0, 144, 96);
  const bx = (x - left) * 2,
    by = (y - top) * 2;
  ctx.strokeStyle = "#111215";
  ctx.lineWidth = 4;
  ctx.strokeRect(bx, by, 16, 16);
  ctx.strokeStyle = "#ffeb43";
  ctx.lineWidth = 2;
  ctx.strokeRect(bx, by, 16, 16);
}

export function createInspector(stage, output, readTile, explore) {
  const find = (id) => stage.querySelector("#" + id);
  const marker = find("tileOutline"),
    tip = find("tilePeek");
  const crop = find("peekCrop"),
    ctx = crop.getContext("2d");
  ctx.imageSmoothingEnabled = false;
  const images = new Map();
  const columns = output.width / 8,
    rows = output.height / 8;
  const center = Math.floor(rows / 2) * columns + Math.floor(columns / 2);
  let enabled = false,
    index = -1,
    lastId,
    currentImage;

  function hide() {
    index = -1;
    lastId = currentImage = undefined;
    marker.hidden = tip.hidden = true;
    output.setAttribute("aria-describedby", "tileHelp");
  }

  function enable(value) {
    enabled = value;
    hide();
    output.tabIndex = enabled ? 0 : -1;
  }

  function imageFor(scene) {
    if (!images.has(scene.src)) {
      const image = new Image();
      images.set(scene.src, image);
      // A previous request might finish after the pointer changed cells.
      image.onload = image.onerror = () => {
        if (image === currentImage) update(true);
      };
      image.src = scene.src;
    }
    return images.get(scene.src);
  }

  function place() {
    const bounds = stage.getBoundingClientRect();
    const rect = output.getBoundingClientRect();
    const w = rect.width / columns,
      h = rect.height / rows;
    const x = rect.left - bounds.left + (index % columns) * w;
    const y = rect.top - bounds.top + Math.floor(index / columns) * h;
    Object.assign(marker.style, {
      left: x + "px",
      top: y + "px",
      width: w + "px",
      height: h + "px",
    });
    const W = tip.offsetWidth,
      H = tip.offsetHeight;
    const right = x + w + 14;
    let tx = right + W <= bounds.width - 6 ? right : x - W - 14;
    let ty = y + h / 2 - H / 2;
    if (tx < 6) {
      // On narrow screens use the space above or below the selected cell.
      tx = x + w / 2 - W / 2;
      ty = y > bounds.height / 2 ? y - H - 10 : y + h + 10;
    }
    tip.style.left = Math.round(6 + clamp(tx - 6, bounds.width - W - 12)) + "px";
    tip.style.top = Math.round(6 + clamp(ty - 6, bounds.height - H - 12)) + "px";
  }

  // Called when a new frame is presented as well as when the pointer moves.
  // The same cell can contain different tiles as the video plays.
  function update(force = false) {
    if (index < 0) return;
    const id = readTile(index);
    if (id == null) return hide();
    if (!force && lastId === id && !tip.classList.contains("frameOnly")) return;
    const changed = id !== lastId || force;
    lastId = id;
    const scene = scenesForTile[id][0];
    currentImage = scene ? imageFor(scene) : undefined;
    const loaded = currentImage?.complete && currentImage.naturalWidth > 0;
    if (changed) {
      find("peekId").textContent = hex(id);
      find("peekRole").textContent = roles[id];
      find("peekSource").textContent = loaded
        ? scene.level === "Title"
          ? "Title screen"
          : "World " + scene.level
        : "Video tile";
      tip.classList.toggle("frameOnly", !loaded);
      marker.hidden = tip.hidden = false;
      output.setAttribute("aria-describedby", "tileHelp tilePeek");
      place();
    }
    if (loaded) drawCrop(ctx, currentImage, scene.positions[id]);
    else {
      // Some slots contain title data or have no confirmed in-game capture.
      ctx.clearRect(0, 0, crop.width, crop.height);
      ctx.drawImage(
        output,
        (index % columns) * 8,
        Math.floor(index / columns) * 8,
        8,
        8,
        24,
        0,
        96,
        96,
      );
    }
  }

  function hit(event) {
    // Use the actual scaled canvas, excluding the black bars on either side.
    const rect = output.getBoundingClientRect();
    const col = Math.floor(((event.clientX - rect.left) / rect.width) * columns);
    const row = Math.floor(((event.clientY - rect.top) / rect.height) * rows);
    return col >= 0 && col < columns && row >= 0 && row < rows ? row * columns + col : -1;
  }

  function select(next) {
    if (next === index) return;
    if (next < 0) return hide();
    index = next;
    update(true);
  }
  output.onpointermove = (e) => {
    if (enabled && e.pointerType !== "touch") select(hit(e));
  };
  output.onpointerleave = output.onpointercancel = output.onblur = hide;
  window.addEventListener("blur", hide);
  output.onclick = (e) => {
    if (!enabled) return;
    // Click events round fractional coordinates. Keep the exact hovered or
    // keyboard-selected cell, and hit-test only when there is no preview.
    const cell = index >= 0 ? index : e.detail === 0 ? center : hit(e);
    if (cell >= 0 && readTile(cell) != null) explore(readTile(cell));
  };
  output.onkeydown = (e) => {
    if (!enabled || e.altKey || e.metaKey || e.ctrlKey) return;
    if (e.key === "Escape" && index >= 0) {
      e.stopPropagation();
      hide();
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      explore(readTile(index < 0 ? center : index));
      return;
    }
    const steps = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (!Object.hasOwn(steps, e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    const [dx, dy] = steps[e.key];
    const cell = index < 0 ? center : index;
    select(
      clamp(Math.floor(cell / columns) + dy, rows - 1) * columns +
        clamp((cell % columns) + dx, columns - 1),
    );
  };
  return { enable, hide, update };
}
