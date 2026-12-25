const paths = {
  grid: "M3 3h18v18H3zM9 3v18M15 3v18M3 9h18M3 15h18",
  film: "M3 3h18v18H3zM8 3v18M16 3v18M3 8h5M3 16h5M16 8h5M16 16h5M8 12h8",
  help: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M9 9a3 3 0 1 1 5 2.2c-1 .8-2 1.1-2 2.4M12 17v.1",
  folder: "M2 18V6a2 2 0 0 1 2-2h5l3 3h7a2 2 0 0 1 2 2v2M2 19l3-8h17l-3 9H3z",
  split: "M12 2v20M8 5H3v14h5M16 5h5v14h-5",
  play: "M6 4l13 8-13 8z",
  pause: "M6 4h4v16H6zM14 4h4v16h-4z",
  sound: "M11 4L6 9H3v6h3l5 5zM15 8q4 4 0 8M18 5q7 7 0 14",
  muted: "M11 4L6 9H3v6h3l5 5zM16 10l5 5M21 10l-5 5",
  loop: "M17 2l3 3-3 3M20 5H7a4 4 0 0 0-4 4v3m4 10-3-3 3-3m-3 3h13a4 4 0 0 0 4-4v-3",
  expand: "M3 9V4h6M15 4h6v5M21 15v5h-6M9 20H3v-5",
  shrink: "M9 3v6H3m18 0h-6V3M3 15h6v6m6 0v-6h6",
  reset: "M4 4v6h6M4 10a8.5 8.5 0 1 1 1 7",
  wave: "M2 10v4M6 6v12M10 2v20M14 5v14M18 8v8M22 10v4",
  download: "M12 3v12m-5-5 5 5 5-5M3 15v5h18v-5",
  file: "M13 3H5v18h14V9zM13 3v6h6M9 14h6m-3-3v6",
  lock: "M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 15v2",
  x: "M5 5l14 14M19 5 5 19",
};
export function icon(key) {
  const solid = key === "play" || key === "pause";
  return (
    '<svg viewBox="0 0 24 24" aria-hidden="true" fill="' +
    (solid ? "currentColor" : "none") +
    '" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="' +
    paths[key] +
    '"/></svg>'
  );
}
document.querySelectorAll("[data-icon]").forEach((el) => (el.innerHTML = icon(el.dataset.icon)));
