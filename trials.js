// Reproduce convert.py's three NumPy default_rng seeds. The state and
// increment pairs are from default_rng(seed).bit_generator.state["state"].
// Only the candidate choices are predetermined. Video data scores every one.
const seeds = [
  [35399562948360463058890781895381311971n, 87136372517582989555478159403783844777n],
  [207833532711051698738587646355624148094n, 194290289479364712180083596243593368443n],
  [139756322654377766727085075210351969228n, 121863417007658695389390353187995180015n],
];
const colours = Array.from({ length: 64 }, (_, i) => i).filter((i) => i % 16 < 13 && i !== 0x20);

// NumPy's bounded integer draws consume the low 32 bits of each PCG64
// output first, then the high 32 bits. Each bound here is at most 51.
function numpyIntegers(seed) {
  let [state, increment] = seeds[seed];
  let high = null;
  function draw() {
    if (high !== null) {
      const next = high;
      high = null;
      return next;
    }
    state = BigInt.asUintN(128, state * 47026247687942121848144207491837523525n + increment);
    const bits = BigInt.asUintN(64, state ^ (state >> 64n));
    const rotate = state >> 122n;
    const value = BigInt.asUintN(64, (bits >> rotate) | (bits << (64n - rotate)));
    high = Number(value >> 32n);
    return Number(value & 0xffffffffn);
  }
  return (bound) => {
    const span = 0x100000000;
    let value;
    do {
      value = draw() * bound;
    } while (value % span < span % bound);
    return Math.floor(value / span);
  };
}

export function getTrials(seed) {
  const integer = numpyIntegers(seed);
  const pick = () => colours[integer(colours.length)];
  const initial = Uint8Array.from({ length: 16 }, (_, i) => (i % 4 ? pick() : 0x0f));
  // Each trial changes one palette. Unused second slots are zero.
  const steps = new Uint8Array(700 * 5);
  for (let i = 0; i < steps.length; i += 5) {
    steps[i] = integer(4);
    const count = 1 + integer(2);
    for (let j = 0; j < count; j++) {
      // In Python the right side of an assignment is evaluated first.
      steps[i + 2 + j * 2] = pick();
      steps[i + 1 + j * 2] = 1 + integer(3);
    }
  }
  return { initial, steps };
}
