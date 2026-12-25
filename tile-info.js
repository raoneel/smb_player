import { scenes } from "./scenes.js";

export { scenes };
export const hex = (id) => "0x" + id.toString(16).padStart(2, "0").toUpperCase();

// Prefer examples with recognizable surroundings in a small crop. For instance,
// a patch of empty sky makes more sense next to a wall than surrounded by blue.
const examples = {
  36: "8-3-wall",
  37: "2-3-crossing",
  38: "1-1-blocks",
  39: "1-1-flag",
  54: "2-3-crossing",
  55: "2-3-crossing",
  71: "8-3-wall",
  83: "1-1-blocks",
  171: "1-1-flag",
  180: "8-3-pipe",
  181: "8-3-pipe",
  182: "8-3-pipe",
  183: "8-3-pipe",
};

// Use the same first screenshot in the hover preview and in the explorer.
export const scenesForTile = Array.from({ length: 256 }, (_, id) => {
  const matches = scenes.filter((scene) => scene.positions[id]);
  const index = matches.findIndex((scene) => scene.src === "scenes/" + examples[id] + ".png");
  if (index > 0) matches.unshift(...matches.splice(index, 1));
  return matches;
});
