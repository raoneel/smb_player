// Match convert.py's packet timing, omitting the lead-in and final hold.
export const NES_FPS = 60.0988;
const VIDEO_FPS = 30;
const TILES = 960;
const TABLE_BYTES = TILES + 64;
const RUNS = 28;
const RUN_LENGTH = 5;

export function sourceFrame(nesFrame, totalVideoFrames) {
  const elapsed = nesFrame / NES_FPS;
  return Math.min(Math.floor(elapsed * VIDEO_FPS + 0.001), totalVideoFrames - 1);
}

export function outputCount(totalVideoFrames) {
  const length = (totalVideoFrames / VIDEO_FPS) * NES_FPS;
  // Python's round() resolves an exact half to the even integer.
  return length % 1 === 0.5 ? Math.round(length / 2) * 2 : Math.round(length);
}

// A write can cross the tile/attribute boundary, so keep the real nametable
// layout. Each attribute byte stores four 16×16 palette choices.
function packAttributes(table, blocks) {
  for (let i = 0; i < 64; i++) {
    const top = (i >> 3) * 32 + (i & 7) * 2;
    const bottom = i < 56 ? top + 16 : top; // Duplicate the last block row.
    table[TILES + i] =
      blocks[top] | (blocks[top + 1] << 2) | (blocks[bottom] << 4) | (blocks[bottom + 1] << 6);
  }
}

function unpackAttributes(table) {
  const blocks = new Uint8Array(240);
  for (let i = 0; i < blocks.length; i++) {
    const byte = table[TILES + (i >> 5) * 8 + ((i & 15) >> 1)];
    const shift = ((i >> 4) & 1) * 4 + (i & 1) * 2;
    blocks[i] = (byte >> shift) & 3;
  }
  return blocks;
}

function loadTable(shot, match) {
  const bytes = new Uint8Array(TABLE_BYTES);
  bytes.set(match(shot.start, null));
  packAttributes(bytes, shot.attributes);
  return {
    bytes,
    source: shot.start,
    target: new Uint8Array(TABLE_BYTES),
    gains: new Float64Array(TABLE_BYTES),
  };
}

function update(table, shot, source, runs, match) {
  const { bytes, target, gains } = table;
  // A source frame usually spans two vblanks. Only written cells change
  // error, so the remaining gains also apply on the next vblank.
  if (table.source !== source) {
    const ids = match(source, bytes.subarray(0, TILES));
    target.set(ids);
    gains.set(ids.gains);
    packAttributes(target, shot.attributes);
    for (let i = TILES; i < TABLE_BYTES; i++) {
      gains[i] = bytes[i] === target[i] ? 0 : 1e6;
    }
    table.source = source;
  }

  for (let run = 0; run < runs; run++) {
    let best = 0;
    let start = 0;
    for (let i = 0; i <= TABLE_BYTES - RUN_LENGTH; i++) {
      // Sum each window independently to keep NumPy's first-on-tie choice.
      const score = gains[i] + gains[i + 1] + gains[i + 2] + gains[i + 3] + gains[i + 4];
      if (score > best) {
        start = i;
        best = score;
      }
    }
    if (best === 0) break;
    for (let i = start; i < start + RUN_LENGTH; i++) {
      if (gains[i] > 0) bytes[i] = target[i];
      gains[i] = 0;
    }
  }
}

// match(source, priorTileIds) returns the matcher's IDs and thresholded gains.
// Only two tables are live. The first two shots start fully loaded.
export function* schedule(shots, match, totalVideoFrames) {
  const length = outputCount(totalVideoFrames);
  if (length === 0) return;
  const tables = shots.slice(0, 2).map((shot) => loadTable(shot, match));
  let index = 0;
  for (let frame = 0; frame < length; frame++) {
    const source = sourceFrame(frame, totalVideoFrames);
    let remaining = RUNS;
    if (shots[index + 1]?.start === source) {
      index++;
      remaining -= 4; // Four writes switch the background palette.
    }

    const next = shots[index + 1];
    if (next && next.start - source <= 9) {
      update(tables[(index + 1) % 2], next, next.start, RUNS / 2, match);
      remaining -= RUNS / 2;
    }
    const shot = shots[index];
    const table = tables[index % 2];
    update(table, shot, source, remaining, match);
    yield {
      tileIds: table.bytes.slice(0, TILES),
      attributes: unpackAttributes(table.bytes),
      palettes: new Uint8Array(shot.palettes),
    };
  }
}
