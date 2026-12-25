import { icon } from "./icons.js";
import { createAudio } from "./audio.js";
import { createDrive } from "./drive.js";
import { openAtlas } from "./atlas.js";
import { createInspector } from "./inspector.js";
import { tiles, screenColors } from "./bank.js";
import { drawFrame } from "./picture.js";
import { NES_FPS } from "./schedule.js";
import { convert } from "./convert.js";
import { demoMovie } from "./demo.js";

const $ = (id) => document.getElementById(id);
const video = $("video"),
  audio = createAudio(video),
  drive = createDrive();
const input = $("original"),
  output = $("output"),
  stage = $("screen");
const picture = input.getContext("2d", { alpha: false });
const target = output.getContext("2d", { alpha: false });
// Both the demo and imported video use the same NES frame buffer.
const { width, height } = output;
const pixels = target.createImageData(width, height);
let retro = true,
  tileIds,
  lastPalette,
  movie = demoMovie,
  conversion = null;
function showPalette(palettes, shot) {
  const label =
    movie.shots.length === 1 ? "One shot" : "Shot " + (shot + 1) + " / " + movie.shots.length;
  if ($("status").textContent !== label) $("status").textContent = label;
  const key = palettes.join(",");
  if (lastPalette === key) return;
  lastPalette = key;
  $("colors").replaceChildren();
  for (let i = 0; i < 4; i++) {
    const strip = document.createElement("div");
    strip.className = "colorRow";
    for (let j = 0; j < 4; j++) {
      const index = palettes[i * 4 + j];
      const swatch = document.createElement("span");
      swatch.style.background = screenColors[index];
      swatch.title =
        "NES $" + index.toString(16).toUpperCase().padStart(2, "0") + " · " + screenColors[index];
      strip.append(swatch);
    }
    $("colors").append(strip);
  }
}
let fileURL = "",
  total = 12,
  position = 0,
  start = 0,
  playing = false;
let mode = "effect",
  looping = true,
  lastDraw = -1,
  volume = 0.8,
  muted = false;
let messageTimer,
  raf = 0,
  recording = null,
  exportURL = "",
  prepared = false;
const isDemo = () => !fileURL;
const active = () => !!recording || prepared;
const time = (t) => Math.floor(t / 60) + ":" + String(Math.floor(t % 60)).padStart(2, "0");
function message(text, ms = 3300) {
  clearTimeout(messageTimer);
  $("message").textContent = text;
  $("message").hidden = !text;
  if (ms) messageTimer = setTimeout(() => ($("message").hidden = true), ms);
}
function setIcon(id, name, label) {
  $(id).innerHTML = icon(name);
  $(id).title = label;
  $(id).setAttribute("aria-label", label);
}
function fill(range) {
  range.style.setProperty("--fill", (100 * range.value) / range.max + "%");
}
function timeline() {
  $("seek").value = position;
  fill($("seek"));
  $("elapsed").textContent = time(position);
  if (recording) {
    $("progress").value = position / total;
    $("exportTitle").textContent = "Exporting · " + Math.floor((100 * position) / total) + "%";
  }
}
function sizeScreen() {
  inspector.hide();
  const f = Math.min(stage.clientWidth / width, stage.clientHeight / height);
  if (!f) return;
  for (const canvas of [input, output]) {
    canvas.style.width = Math.round(width * f) + "px";
    canvas.style.height = Math.round(height * f) + "px";
  }
  split();
}
function draw(force = false) {
  // Match convert.py's 4:3 center crop before sampling the 256 × 240 grid.
  if (mode !== "effect" && isDemo()) {
    picture.save();
    picture.scale(input.height / 540, input.height / 540);
    picture.translate(-120, 0);
    drive(picture, position);
    picture.restore();
  } else if (mode !== "effect") {
    if (video.readyState < 2) return;
    const { videoWidth: w, videoHeight: h } = video;
    const cw = Math.min(w, (h * 4) / 3);
    const ch = Math.min(h, (w * 3) / 4);
    picture.drawImage(video, (w - cw) / 2, (h - ch) / 2, cw, ch, 0, 0, input.width, input.height);
  }
  const index = Math.min(movie.count - 1, Math.floor(position * NES_FPS));
  const shot = movie.frameShot[index];
  const { palettes } = movie.shots[shot];
  showPalette(palettes, shot);
  if (mode !== "original" || active() || force) {
    const attributes = movie.attributes.subarray(index * 240, (index + 1) * 240);
    tileIds = movie.tiles.subarray(index * 960, (index + 1) * 960);
    drawFrame({ tileIds, attributes, palettes }, pixels.data);
    target.putImageData(pixels, 0, 0);
    inspector.update();
    recording?.paint();
  }
  lastDraw = position;
}
function tick(now) {
  if (!playing) return;
  position = isDemo() ? Math.max(0, (now - start) / 1000) : video.currentTime;
  if (position >= total || (!isDemo() && video.ended)) {
    finish();
    return;
  }
  if (Math.floor(position * NES_FPS) !== Math.floor(lastDraw * NES_FPS)) draw();
  timeline();
  raf = requestAnimationFrame(tick);
}
function pause() {
  playing = false;
  cancelAnimationFrame(raf);
  video.pause();
  setIcon("play", "play", "Play");
}
function finish() {
  position = total;
  timeline();
  pause();
  if (recording) {
    recording.recorder.stop();
    return;
  }
  if (looping) {
    seek(0);
    play();
  }
}
function seek(t) {
  position = Math.min(total, Math.max(0, t));
  if (isDemo()) {
    start = performance.now() - position * 1000;
    draw();
  } else if (video.readyState) video.currentTime = position;
  timeline();
}
async function play() {
  if (playing || conversion) return;
  if (position >= total - 0.002) seek(0);
  message("");
  playing = true;
  setIcon("play", "pause", "Pause");
  if (!isDemo()) {
    audio.ensure();
    try {
      await video.play();
    } catch (err) {
      if (err.name !== "AbortError") {
        pause();
        if (recording) abortExport("This video could not be recorded.");
        message("Playback failed. Try an MP4 with H.264 video and AAC audio.");
      }
      return;
    }
  }
  if (!playing) return;
  start = performance.now() - position * 1000;
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(tick);
}
function toggle() {
  if (!active() && !conversion) playing ? pause() : play();
}
function split() {
  const x = +$("compare").value;
  const pad = (stage.clientWidth - output.clientWidth) / 2;
  const fraction = (((x * stage.clientWidth) / 100 - pad) / (output.clientWidth || 1)) * 100;
  output.style.setProperty("--split", Math.min(100, Math.max(0, fraction)) + "%");
  stage.style.setProperty("--split", x + "%");
}
function changeMode(next) {
  mode = next;
  inspector.enable(mode === "effect");
  stage.dataset.mode = mode;
  $("divider").hidden = $("compare").hidden = mode !== "split";
  for (const button of $("view").children)
    button.setAttribute("aria-pressed", button.dataset.mode === mode);
  split();
  draw();
}
function volumeUI() {
  audio.setVolume(muted ? 0 : volume);
  $("level").value = muted ? 0 : volume * 100;
  fill($("level"));
  const silent = muted || !volume;
  setIcon("mute", silent ? "muted" : "sound", silent ? "Unmute" : "Mute");
}
function toggleMute() {
  muted = !muted;
  if (!volume) {
    volume = 0.8;
    muted = false;
  }
  volumeUI();
}
function showSource(name) {
  $("export").disabled = false;
  $("name").textContent = name;
  $("name").title = name;
  $("demo").hidden = !isDemo();
  $("restore").hidden = isDemo();
  $("dropHint").hidden = !isDemo();
  $("duration").textContent = time(total);
  $("seek").max = total;
  position = 0;
  lastDraw = -1;
  changeMode("effect");
  timeline();
  volumeUI();
}
function demo() {
  cancelConversion();
  movie = demoMovie;
  pause();
  if (fileURL) URL.revokeObjectURL(fileURL);
  fileURL = "";
  video.removeAttribute("src");
  video.load();
  total = 12;
  message("");
  showSource("Sunset Drive");
}
function setBusy(busy) {
  $("loading").hidden = !busy;
  for (const id of ["play", "export", "seek", "restore", "explore", "compare"]) $(id).disabled = busy;
  for (const button of $("view").children) button.disabled = busy;
  inspector.enable(!busy && mode === "effect");
}

function cancelConversion() {
  if (!conversion) return;
  conversion.abort();
  conversion = null;
  setBusy(false);
}

function progress(label, fraction) {
  $("task").textContent = label;
  $("percent").textContent = Math.round(fraction * 100) + "%";
  $("loadingProgress").value = fraction;
}

function loadVideo(element, url, signal) {
  return new Promise((resolve, reject) => {
    function done() {
      element.removeEventListener("loadeddata", done);
      element.removeEventListener("error", done);
      signal.removeEventListener("abort", done);
      if (signal.aborted) reject(signal.reason);
      else if (
        element.error ||
        !element.videoWidth ||
        !Number.isFinite(element.duration) ||
        element.duration <= 0
      )
        reject(new Error("Invalid MP4"));
      else resolve();
    }
    signal.addEventListener("abort", done, { once: true });
    element.addEventListener("loadeddata", done, { once: true });
    element.addEventListener("error", done, { once: true });
    element.src = url;
  });
}

async function loadFile(file) {
  if (!file || active()) return;
  if (!/\.mp4$/i.test(file.name)) {
    message("Choose an MP4 video.");
    return;
  }
  pause();
  cancelConversion();
  audio.ensure();
  conversion = new AbortController();
  const { signal } = conversion;
  const url = URL.createObjectURL(file);
  const probe = document.createElement("video");
  probe.preload = "auto";
  probe.playsInline = true;
  probe.muted = true;
  message("");
  $("loadingName").textContent = file.name;
  progress("Opening video", 0);
  setBusy(true);
  // Keep the previous movie intact until every palette and frame is ready.
  try {
    await loadVideo(probe, url, signal);
    const result = await convert(file, probe, signal, progress);
    signal.throwIfAborted();
    // Switch the playback element only after analysis. If a new selection
    // interrupts the final load, put the previous source back in place.
    const restore = () => {
      if (fileURL) {
        video.src = fileURL;
        video.currentTime = position;
      } else {
        video.removeAttribute("src");
        video.load();
      }
    };
    signal.addEventListener("abort", restore, { once: true });
    await loadVideo(video, url, signal);
    signal.removeEventListener("abort", restore);
    if (fileURL) URL.revokeObjectURL(fileURL);
    movie = result;
    fileURL = url;
    total = video.duration;
    conversion = null;
    setBusy(false);
    showSource(file.name);
    play();
  } catch (error) {
    if (signal.aborted) return;
    console.warn("Could not convert video", error);
    cancelConversion();
    if (fileURL === url) demo();
    message("Cannot open that video. Try a shorter H.264 MP4.");
  } finally {
    probe.removeAttribute("src");
    probe.load();
    if (fileURL !== url) URL.revokeObjectURL(url);
  }
}
$("cancelLoad").onclick = cancelConversion;
$("loading").onclick = (event) => event.stopPropagation();
function pick() {
  $("file").click();
}
$("open").onclick = $("dropHint").onclick = pick;
$("file").onchange = (e) => {
  loadFile(e.target.files[0]);
  e.target.value = "";
};
$("restore").onclick = demo;
video.onseeked = () => draw();
video.onended = () => {
  if (playing) finish();
};
video.onerror = () => {
  if (fileURL && !conversion) {
    if (active()) abortExport("Could not decode the video.");
    demo();
    message("Video decoding failed. Try a different file.");
  }
};
$("seek").oninput = (e) => seek(+e.target.value);
$("play").onclick = toggle;
stage.onclick = (event) => {
  if (mode !== "split" && event.target !== output) toggle();
};
$("compare").oninput = split;
$("mute").onclick = toggleMute;
$("level").oninput = (e) => {
  volume = e.target.value / 100;
  muted = false;
  volumeUI();
};
$("loop").onclick = () => {
  looping = !looping;
  $("loop").setAttribute("aria-pressed", looping);
};
$("view").onclick = (e) => {
  const b = e.target.closest("button");
  if (b) changeMode(b.dataset.mode);
};
new ResizeObserver(sizeScreen).observe(stage);

const player = $("player");
function updateExpand() {
  const full = document.fullscreenElement || player.classList.contains("enlarged");
  setIcon("expand", full ? "shrink" : "expand", full ? "Exit fullscreen" : "Fullscreen");
}
async function expand() {
  if (document.fullscreenElement) await document.exitFullscreen();
  else if (player.classList.contains("enlarged")) player.classList.remove("enlarged");
  else {
    try {
      await player.requestFullscreen();
    } catch {
      player.classList.add("enlarged");
    }
  }
  updateExpand();
}
$("expand").onclick = expand;
document.onfullscreenchange = updateExpand;
document.ondragover = (e) => {
  e.preventDefault();
  if (!active() && !document.querySelector("dialog[open]") && e.dataTransfer.types.includes("Files"))
    $("drop").hidden = false;
};
document.ondragleave = (e) => {
  if (!e.relatedTarget) $("drop").hidden = true;
};
document.ondrop = (e) => {
  e.preventDefault();
  $("drop").hidden = true;
  if (!document.querySelector("dialog[open]")) loadFile(e.dataTransfer.files[0]);
};

function explore(initialId) {
  inspector.hide();
  pause();
  // A tile click belongs to the frame already on screen. Re-encoding from
  // the video clock here could advance to the next frame and change the tile.
  if (mode === "original") draw(true);
  openAtlas({
    tiles,
    tileIds,
    initialId,
    width: output.width,
    height: output.height,
    canvas: output,
    sourceName: "SMB backgrounds",
  });
}
$("explore").onclick = () => explore();
$("retro").onclick = () => {
  retro = !retro;
  $("retro").setAttribute("aria-checked", retro);
  audio.setRetro(retro);
  if (isDemo()) message("The demo is silent. Open a video with sound to hear this effect.");
};
$("help").onclick = () => $("about").showModal();
document
  .querySelectorAll("[data-close]")
  .forEach((b) => (b.onclick = () => b.closest("dialog").close()));
document.querySelectorAll("dialog").forEach(
  (d) =>
    (d.onclick = (e) => {
      if (e.target === d) {
        const r = d.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
          d.close();
      }
    }),
);
document.addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector("dialog[open]")) return;
  if (conversion) {
    if (e.key === "Escape") cancelConversion();
    return;
  }
  if (e.key === "Escape" && player.classList.contains("enlarged")) expand();
  if (e.target instanceof HTMLInputElement) return;
  if (e.code === "Space" && e.target.tagName !== "BUTTON") {
    e.preventDefault();
    toggle();
  }
  if (e.code === "KeyM") toggleMute();
  if (e.code === "KeyF") expand();
  if (e.code === "ArrowLeft" || e.code === "ArrowRight") {
    e.preventDefault();
    seek(position + (e.code === "ArrowLeft" ? -5 : 5));
  }
});

// Record the filtered canvas at a whole-number scale to retain crisp pixel boundaries.
const save = $("save"),
  record = $("record"),
  download = $("download");
const format =
  window.MediaRecorder &&
  [
    "video/mp4;codecs=avc1.42E02A,mp4a.40.2",
    "video/mp4;codecs=avc1.42E028,mp4a.40.2",
    "video/mp4;codecs=avc1.42E01F,mp4a.40.2",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/mp4",
    "video/webm",
  ].find((t) => MediaRecorder.isTypeSupported(t));
const extension = format?.includes("mp4") ? "mp4" : "webm";
let previous = 0,
  wasPlaying = false,
  scale = 4,
  ticket = 0;
function release() {
  const current = recording;
  recording = null;
  prepared = false;
  if (current) {
    if (current.recorder.state !== "inactive") current.recorder.stop();
    current.stream.getTracks().forEach((track) => track.stop());
  }
  pause();
  seek(previous);
}
function abortExport(text) {
  ticket++;
  release();
  $("exportTitle").textContent = "Export stopped";
  $("exportText").textContent = text;
  $("progress").hidden = record.hidden = true;
}
$("export").onclick = () => {
  previous = position;
  wasPlaying = playing;
  pause();
  scale = Math.max(1, Math.floor(1280 / Math.max(output.width, output.height)));
  $("exportTitle").textContent = "Export video";
  $("spec").textContent =
    extension.toUpperCase() +
    "  ·  " +
    output.width * scale +
    " × " +
    output.height * scale +
    "  ·  " +
    time(total);
  const supported = !!format && !!output.captureStream;
  $("exportText").textContent = supported
    ? "Export plays the entire clip once. Keep this tab visible while it records." +
      (isDemo() ? " This demo has no audio." : " Preview volume does not affect the saved audio.")
    : "Recording is unavailable in this browser. Try a recent version of Chrome or Safari.";
  record.hidden = !supported;
  record.disabled = false;
  record.textContent = "Start export";
  download.hidden = $("progress").hidden = true;
  save.showModal();
};
save.onclose = () => {
  ticket++;
  if (active()) release();
  if (wasPlaying) play();
  if (exportURL) {
    const obsolete = exportURL;
    setTimeout(() => URL.revokeObjectURL(obsolete), 30000);
    exportURL = "";
  }
};
record.onclick = async () => {
  if (active()) {
    save.close();
    return;
  }
  const job = ++ticket;
  prepared = true;
  record.textContent = "Cancel export";
  $("progress").hidden = false;
  $("progress").value = 0;
  $("exportText").textContent = "Keep this tab visible until the recording finishes.";
  try {
    if (!isDemo()) {
      if (!(await audio.ensure())) throw Error("Audio unavailable");
      if (job !== ticket) return;
    }
    seek(0);
    if (!isDemo() && video.seeking)
      await new Promise((resolve) => video.addEventListener("seeked", resolve, { once: true }));
    if (job !== ticket) return;
    draw(true);
    const canvas = document.createElement("canvas");
    canvas.width = output.width * scale;
    canvas.height = output.height * scale;
    const c = canvas.getContext("2d", { alpha: false });
    c.imageSmoothingEnabled = false;
    const paint = () => c.drawImage(output, 0, 0, canvas.width, canvas.height);
    const stream = canvas.captureStream(60);
    if (!isDemo()) {
      const track = audio.getTrack();
      if (!track) throw Error("No recordable audio");
      stream.addTrack(track);
    }
    const recorder = new MediaRecorder(stream, { mimeType: format, videoBitsPerSecond: 6500000 });
    const chunks = [];
    recording = { stream, recorder, paint };
    recorder.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    recorder.onerror = () => {
      if (job === ticket)
        abortExport("This browser could not record the clip. Try a shorter video or another browser.");
    };
    recorder.onstop = () => {
      if (recording?.recorder !== recorder || job !== ticket) return;
      if (!chunks.length) {
        abortExport("The browser returned an empty recording. Try another video.");
        return;
      }
      release();
      exportURL = URL.createObjectURL(new Blob(chunks, { type: recorder.mimeType }));
      download.href = exportURL;
      download.download =
        (isDemo() ? "sunset-drive" : $("name").textContent.replace(/\.[^.]+$/, "")) +
        "-8bit." +
        extension;
      $("exportTitle").textContent = "Video ready";
      $("exportText").textContent = "Save the finished video to your device.";
      $("progress").hidden = record.hidden = true;
      download.hidden = false;
      download.focus();
    };
    recorder.start(1000);
    draw();
    play();
  } catch (error) {
    if (job === ticket) abortExport("The browser could not start recording. Try Chrome or Safari.");
  }
};
document.addEventListener("visibilitychange", () => {
  if (document.hidden && active()) {
    ticket++;
    abortExport("The tab was hidden. Please keep it visible and try the export again.");
  }
});
window.addEventListener("pagehide", (e) => {
  if (!e.persisted) audio.close();
});
const inspector = createInspector(stage, output, (index) => tileIds?.[index], explore);
sizeScreen();
showSource("Sunset Drive");
