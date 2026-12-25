import { makeMatcher } from "./matcher.js";
import { tiles, referenceRGB } from "./bank.js";

const matcher = makeMatcher(tiles, referenceRGB);
self.onmessage = ({ data: { images, seed } }) => {
  const result = matcher.search(images, seed, (progress) => self.postMessage({ progress }));
  self.postMessage({ result });
};
