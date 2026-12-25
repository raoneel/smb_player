import { makeMatcher } from "./matcher.js";

let matcher;
self.onmessage = ({ data }) => {
  if (data.tiles) {
    matcher = makeMatcher(data.tiles, data.rgb);
    return;
  }
  const { palettes, attributes } = matcher.search(data.image);
  self.postMessage({ palettes, attributes, id: data.id }, [palettes.buffer, attributes.buffer]);
};
