import { roles } from "./roles.js";
import { scenes, scenesForTile, hex } from "./tile-info.js";
// A single 128 × 128 canvas holds the whole sheet. The grid over it provides
// individually named, keyboard-selectable cells without 256 canvas contexts.
const shades = ["#191c24", "#566183", "#a0c1e9", "#fffaf0"];
let dialog;

function createAtlas() {
  const panel = document.createElement("dialog");
  panel.id = "atlas";
  panel.setAttribute("aria-labelledby", "atlas-title");
  panel.innerHTML = `
    <div class="bar">
      <h2 id="atlas-title">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="2"/>
          <path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>
        </svg>
        Tile explorer
      </h2>
      <button type="button" aria-label="Close tile explorer">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
          <path d="M5 5l14 14M19 5L5 19"/>
        </svg>
      </button>
    </div>
    <div class="atlas-layout">
      <section class="atlas-library">
        <div class="atlas-heading">
          <h3 id="atlas-source"></h3>
          <span id="results">256 tiles</span>
        </div>
        <div class="filters">
          <input id="findTile" type="search" aria-label="Find a tile by name or ID" placeholder="Find by name or ID">
          <select id="world" aria-label="Filter by world"><option value="">All scenes</option></select>
        </div>
        <div class="atlas-sheet">
          <canvas width="128" height="128" aria-hidden="true"></canvas>
          <div role="grid" aria-label="Tile patterns" aria-describedby="atlas-hint"></div>
        </div>
        <p id="atlas-hint">Select a tile or use the arrow keys. IDs are hexadecimal.</p>
      </section>
      <section class="atlas-details" aria-label="Selected tile">
        <div class="atlas-selection">
          <canvas width="8" height="8" aria-hidden="true"></canvas>
          <div>
            <h3 id="atlas-id" aria-live="polite" aria-atomic="true"></h3>
            <p id="role"></p>
            <div class="atlas-step">
              <button type="button" aria-label="Previous tile">←</button>
              <button type="button" aria-label="Next tile">→</button>
            </div>
          </div>
        </div>
        <div class="segments" id="location" role="group" aria-label="Tile location">
          <button id="inGame" aria-pressed="true">In game</button>
          <button id="inVideo" aria-pressed="false">In frame <span id="atlas-count"></span></button>
        </div>
        <div id="gameDetail">
          <select id="sceneSelect" aria-label="Game screenshot"></select>
          <div id="gameImage">
            <img id="scene" width="256" height="240" alt="">
            <span class="pointer" aria-hidden="true"></span>
          </div>
          <p id="atlas-match"></p>
        </div>
        <div class="atlas-frame" hidden>
          <canvas role="img"></canvas>
          <p id="frameNote"></p>
        </div>
      </section>
    </div>`;

  const levels = [...new Set(scenes.map((scene) => scene.level))].sort();
  for (const level of levels)
    panel
      .querySelector("#world")
      .add(new Option(level === "Title" ? "Title screen" : "World " + level, level));
  const grid = panel.querySelector('[role="grid"]');
  for (let y = 0; y < 16; y++) {
    const row = document.createElement("div");
    row.setAttribute("role", "row");
    for (let x = 0; x < 16; x++) {
      const cell = document.createElement("div");
      cell.setAttribute("role", "gridcell");
      cell.dataset.id = y * 16 + x;
      row.append(cell);
    }
    grid.append(row);
  }
  panel.querySelector(".bar button").onclick = () => panel.close();
  panel.onclick = (event) => {
    if (event.target !== panel) return;
    const rect = panel.getBoundingClientRect();
    if (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    )
      panel.close();
  };
  document.body.append(panel);
  return panel;
}

function drawSheet(sheet, tiles) {
  const ctx = sheet.getContext("2d");
  tiles.forEach((tile, id) => {
    const x = (id % 16) * 8;
    const y = Math.floor(id / 16) * 8;
    tile.forEach((level, i) => {
      ctx.fillStyle = shades[level];
      ctx.fillRect(x + (i % 8), y + Math.floor(i / 8), 1, 1);
    });
  });
}

function markFrame(frame, snapshot, positions) {
  const ctx = frame.getContext("2d");
  ctx.drawImage(snapshot, 0, 0);
  if (!positions.length) return;
  ctx.fillStyle = "rgba(16, 11, 39, 0.56)";
  ctx.fillRect(0, 0, frame.width, frame.height);
  ctx.strokeStyle = "#ffed57";
  const columns = frame.width / 8;
  for (const index of positions) {
    const x = (index % columns) * 8;
    const y = Math.floor(index / columns) * 8;
    ctx.drawImage(snapshot, x, y, 8, 8, x, y, 8, 8);
    ctx.strokeRect(x + 0.5, y + 0.5, 7, 7);
  }
}

export function openAtlas({ tiles, tileIds, width, height, canvas, sourceName, initialId = 198 }) {
  dialog ??= createAtlas();
  const find = (selector) => dialog.querySelector(selector);
  const sheet = find(".atlas-sheet canvas");
  const grid = find('[role="grid"]');
  const cells = grid.querySelectorAll('[role="gridcell"]');
  const zoom = find(".atlas-selection canvas").getContext("2d");
  const frame = find(".atlas-frame canvas");
  find("#atlas-source").textContent = sourceName;
  drawSheet(sheet, tiles);

  // The renderer reuses both the frame and the tile ID buffer on every draw.
  // Freeze them together so the highlighted positions always match the image.
  const snapshot = document.createElement("canvas");
  snapshot.width = frame.width = width;
  snapshot.height = frame.height = height;
  snapshot.getContext("2d").drawImage(canvas, 0, 0, width, height);
  const matches = Array.from({ length: 256 }, () => []);
  tileIds.forEach((id, index) => matches[id].push(index));

  const world = find("#world"),
    query = find("#findTile"),
    selectScene = find("#sceneSelect");
  const game = find("#inGame"),
    video = find("#inVideo");
  let selected = initialId,
    visible = [],
    locations = [];
  world.value = query.value = "";
  function tab(isGame) {
    game.setAttribute("aria-pressed", isGame);
    video.setAttribute("aria-pressed", !isGame);
    find("#gameDetail").hidden = !isGame;
    find(".atlas-frame").hidden = isGame;
  }
  game.onclick = () => tab(true);
  video.onclick = () => tab(false);
  tab(true);

  function showScene() {
    const scene = locations[Number(selectScene.value)];
    find("#gameImage").hidden = selectScene.hidden = !scene;
    if (!scene) {
      find("#atlas-match").textContent =
        selected >= 236
          ? "This slot stores instructions for drawing the title screen. Its bytes can still be used as a tile in your video."
          : "No verified screenshot for this tile yet.";
      return;
    }
    const [x, y] = scene.positions[selected];
    const pic = find("#scene");
    pic.src = scene.src;
    pic.alt = scene.label + " · Tile " + hex(selected) + " at (" + x + ", " + y + ")";
    const box = find(".pointer");
    box.style.left = (x / 256) * 100 + "%";
    box.style.top = (y / 240) * 100 + "%";
    box.classList.toggle("below", y < 28);
    const count = locations.length;
    find("#atlas-match").textContent =
      count === 1 ? "One verified screenshot." : count + " verified screenshots. Choose a scene above.";
  }
  selectScene.onchange = showScene;
  function filter() {
    const q = query.value.toLowerCase().trim();
    const idQuery = /^(0x|\$)?[0-9a-f]{2}$/i.test(q) && (!/^[a-f]{2}$/i.test(q) || q === "ff");
    const lookup = q.replace(/^(0x|\$)/, "");
    visible = [];
    const scenesHere = scenes.filter((s) => s.level === world.value);
    cells.forEach((cell, id) => {
      const found =
        (!world.value || scenesHere.some((scene) => scene.positions[id])) &&
        (!q ||
          (idQuery
            ? hex(id).slice(2).toLowerCase() === lookup
            : roles[id].toLowerCase().includes(q) || hex(id).toLowerCase() === q || String(id) === q));
      cell.classList.toggle("dim", !found);
      cell.setAttribute("aria-disabled", !found);
      if (found) visible.push(id);
    });
    const n = visible.length;
    find("#results").textContent = n + (n === 1 ? " tile" : " tiles");
    find(".atlas-details").hidden = !n;
    find("#atlas-hint").textContent = n
      ? "Select a tile or use the arrow keys. IDs are hexadecimal."
      : "No matching tiles. Try a different name or scene.";
    if (n) select(visible.includes(selected) ? selected : visible[0], false);
    else {
      cells[selected].setAttribute("aria-selected", "false");
      cells[selected].tabIndex = -1;
    }
  }
  world.onchange = query.oninput = filter;
  cells.forEach((cell, id) => {
    cell.title = hex(id) + " · " + roles[id];
    cell.setAttribute("aria-label", cell.title + ", " + matches[id].length + " in this frame");
    cell.setAttribute("aria-selected", "false");
    cell.tabIndex = -1;
  });

  function select(id, focusGrid) {
    cells[selected].tabIndex = -1;
    cells[selected].setAttribute("aria-selected", "false");
    selected = id;
    cells[id].tabIndex = 0;
    cells[id].setAttribute("aria-selected", "true");
    if (focusGrid) cells[id].focus();

    zoom.drawImage(sheet, (id % 16) * 8, Math.floor(id / 16) * 8, 8, 8, 0, 0, 8, 8);
    find("#atlas-id").textContent = "Tile " + hex(id);
    find("#role").textContent = roles[id];
    locations = scenesForTile[id].filter((s) => !world.value || world.value === s.level);
    selectScene.replaceChildren();
    locations.forEach((s, i) =>
      selectScene.add(
        new Option((s.level === "Title" ? "" : "World " + s.level + " · ") + s.label, String(i)),
      ),
    );
    showScene();
    const count = matches[id].length;
    find("#atlas-count").textContent = "(" + count + ")";
    find("#frameNote").textContent = count
      ? count + (count === 1 ? " use" : " uses") + " in the current frame."
      : "This tile is absent from the current frame.";
    frame.setAttribute(
      "aria-label",
      count
        ? count +
            (count === 1 ? " highlighted location" : " highlighted locations") +
            " of tile " +
            hex(id)
        : "Tile " + hex(id) + " is absent from this frame",
    );
    markFrame(frame, snapshot, matches[id]);
  }

  grid.onclick = (event) => {
    if (visible.includes(Number(event.target.dataset.id)))
      select(Number(event.target.dataset.id), true);
  };
  grid.onkeydown = (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -16, ArrowDown: 16 };
    if (!Object.hasOwn(step, event.key) && !["Home", "End"].includes(event.key)) return;
    event.preventDefault();
    if (!visible.length) return;
    let index = visible.indexOf(selected);
    if (event.key === "Home") index = 0;
    else if (event.key === "End") index = visible.length - 1;
    else {
      const move = step[event.key],
        target = selected + move;
      const next =
        move < 0
          ? visible.findLastIndex((id) => id <= target)
          : visible.findIndex((id) => id >= target);
      index = next < 0 ? index + Math.sign(move) : next;
    }
    select(visible[Math.max(0, Math.min(visible.length - 1, index))], true);
  };
  const [prev, next] = dialog.querySelectorAll(".atlas-step button");
  prev.onclick = () =>
    select(visible[(visible.indexOf(selected) + visible.length - 1) % visible.length], false);
  next.onclick = () => select(visible[(visible.indexOf(selected) + 1) % visible.length], false);
  filter();
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  cells[selected].focus({ preventScroll: true });
  return dialog;
}
