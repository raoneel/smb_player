"""Convert a video clip into a two-controller .r08 replay for play.lua."""

import argparse
import math
import subprocess
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter, gaussian_filter1d, maximum_filter1d
from scipy.signal import butter, sosfiltfilt

from player import (
    CYCLES_PER_SAMPLE,
    NAMETABLE_SIZE,
    RUN,
    RUNS,
    SAMPLES_PER_FRAME,
    VBLANK_SAMPLES,
    stream,
)

TAKEOVER = Path(__file__).with_name("takeover.r08")
VIDEO_FPS = 30
NES_FPS = 60.0988
CPU_HZ = 1_789_772.7
AUDIO_RATE = 48_000
LEAD_FRAMES = 24
TAIL_FRAMES = 30

# A nametable stores 32 x 30 tile indices followed by 64 palette attribute bytes.
# Each 2 x 2 group of tiles shares one palette.
TILES_PER_FRAME = 32 * 30
BLOCKS_PER_FRAME = 16 * 15
TILE_ROWS, TILE_COLS = np.divmod(np.arange(TILES_PER_FRAME), 32)
TILE_BLOCK = (TILE_ROWS // 2) * 16 + TILE_COLS // 2

# RGB triples in NES palette index order. Skip the last three columns of each
# row and the duplicate white at $20 when searching for foreground colours.
NES_RGB = (
    np.frombuffer(
        bytes.fromhex(
            "757575 24188e 0000aa 45009e 8e0075 aa0010 a60000 7d0800 "
            "412c00 004500 005100 003c14 183c5d 000000 000000 000000 "
            "bebebe 0071ef 2038ef 8200f3 be00be e70059 db2800 cb4d0c "
            "8a7100 009600 00aa00 009238 00828a 000000 000000 000000 "
            "ffffff 3cbeff 5d96ff cf8aff f779ff ff75b6 ff7561 ff9a38 "
            "f3be3c 82d310 4ddf49 59fb9a 00ebdb 797979 000000 000000 "
            "ffffff aae7ff c7d7ff d7cbff ffc7ff ffc7db ffbeb2 ffdbaa "
            "ffe7a2 e3ffa2 aaf3be b2ffcf 9efff3 c7c7c7 000000 000000"
        ),
        dtype=np.uint8,
    )
    .reshape(64, 3)
    .astype(np.float32)
)
COLOURS = [i for i in range(64) if i % 16 < 13 and i != 0x20]
RGB_TO_YCC = np.array(
    [[0.299, 0.587, 0.114], [-0.169, -0.331, 0.5], [0.5, -0.419, -0.081]],
    dtype=np.float32,
)


def load_tiles(rom):
    """Decode the 256 background tiles from the second CHR pattern table."""
    data = Path(rom).read_bytes()
    # Expect two PRG banks, one CHR bank and no trainer before the PRG data.
    if len(data) < 16 + 0xA000 or data[:6] != b"NES\x1a\x02\x01" or data[6] & 0x04:
        raise ValueError("expected an unmodified NTSC Super Mario Bros. iNES ROM")

    # Skip the iNES header, 32 KiB of program data and the first 4 KiB of CHR.
    pattern_table = np.frombuffer(data, np.uint8, count=0x1000, offset=16 + 0x9000)
    planes = np.unpackbits(pattern_table).reshape(256, 2, 8, 8)
    return planes[:, 0] + 2 * planes[:, 1]


def decode(path, start, length, *output_args):
    """Seek once per stream and return FFmpeg's raw output."""
    command = ["ffmpeg", "-v", "error", "-ss", str(start)]
    if length is not None:
        command.extend(["-t", str(length)])
    command.extend(["-i", path, *output_args, "-"])
    return subprocess.run(command, capture_output=True, check=True).stdout


def load_video(path, start, length, crop):
    """Apply the optional source crop before framing the image for a 4:3 TV."""
    filters = [
        "crop='min(iw,ih*4/3)':'min(ih,iw*3/4)'",
        "scale=256:240:flags=area",
        f"fps={VIDEO_FPS}",
    ]
    if crop:
        filters.insert(0, f"crop={crop}")
    raw = decode(
        path,
        start,
        length,
        "-an",
        "-vf",
        ",".join(filters),
        "-pix_fmt",
        "rgb24",
        "-f",
        "rawvideo",
    )
    if not raw:
        raise ValueError("no video frames decoded. Check --start and --length")
    return np.frombuffer(raw, np.uint8).reshape(-1, 240, 256, 3)


def find_scenes(video):
    """Return shot starts, merging cuts less than half a second apart."""
    sampled = video[:, ::8, ::8].astype(int)
    changes = np.abs(np.diff(sampled, axis=0)).mean(axis=(1, 2, 3))
    min_frames = VIDEO_FPS // 2
    cuts = [0]
    for frame in range(min_frames, len(video) - min_frames + 1):
        change = changes[frame - 1]
        if change <= 18 or frame - cuts[-1] < min_frames:
            continue
        # Compare this change with the three on either side of it.
        neighbours = np.delete(changes[frame - 4 : frame + 3], 3)
        if change > 3 * np.median(neighbours):
            cuts.append(frame)
    return cuts


def tile_features(pixels):
    """Weight broad shapes and brightness more heavily than fine colour detail."""
    features = []
    for size, weight in ((8, 1), (4, 0.9), (2, 0.55), (1, 0.08)):
        side = 8 // size
        blocks = pixels.reshape(-1, side, size, side, size, 3)
        averages = blocks.mean(axis=(2, 4))
        weights = np.array([1, 0.6, 0.6]) * np.sqrt(weight) / side
        features.append((averages * weights).reshape(len(pixels), -1))
    return np.concatenate(features, axis=1).astype(np.float32)


def grade(shot):
    """Adjust contrast across a shot and extract one feature vector per tile."""
    rgb = (shot.astype(np.float32) / 255) ** 0.8
    luma = rgb @ RGB_TO_YCC[0]
    low, high = np.percentile(luma, (2, 98))
    stretched = (luma - low) / max(0.25, high - low)
    brightness = luma + 0.6 * (stretched - luma)
    brightness += 0.6 * (luma - gaussian_filter(luma, (0, 5, 5)))
    chroma = rgb - luma[..., None]
    adjusted = np.clip(brightness, 0, 1)[..., None] + 1.2 * chroma
    pixels = (np.clip(adjusted, 0, 1) * 255) @ RGB_TO_YCC.T

    # Smooth only within the shot to reduce flicker without blurring a cut.
    pixels[1:-1] = 0.2 * pixels[:-2] + 0.6 * pixels[1:-1] + 0.2 * pixels[2:]
    grid = pixels.reshape(-1, 30, 8, 32, 8, 3).swapaxes(2, 3)
    tiles = grid.reshape(-1, 8, 8, 3).astype(np.float32)
    return tile_features(tiles).reshape(len(shot), TILES_PER_FRAME, -1)


def tile_errors(target, candidates):
    """Pairwise squared distances without allocating a 3D difference array."""
    target_norm = (target * target).sum(axis=1)[:, None]
    candidate_norm = (candidates * candidates).sum(axis=1)
    return np.maximum(target_norm + candidate_norm - (2 * target) @ candidates.T, 0)


def coloured_tiles(tiles, palette):
    colours = NES_RGB[palette] @ RGB_TO_YCC.T
    return tile_features(colours[tiles])


def block_errors(features, candidates, blocks):
    """Sum the best tile errors for each block that shares a palette."""
    errors = tile_errors(features, candidates).min(axis=1)
    return np.bincount(blocks, weights=errors)


def find_palettes(job):
    """Try small changes to four palettes, keeping the shared black fixed."""
    features, tiles, seed = job
    rng = np.random.default_rng(seed)
    frame_count = len(features) // TILES_PER_FRAME
    blocks = np.concatenate([TILE_BLOCK + i * BLOCKS_PER_FRAME for i in range(frame_count)])

    def score(palette):
        return block_errors(features, coloured_tiles(tiles, palette), blocks)

    palettes = [[0x0F, *map(int, rng.choice(COLOURS, 3))] for _ in range(4)]
    errors = np.stack([score(palette) for palette in palettes])
    best = errors.min(axis=0).sum()
    for _ in range(700):
        index = rng.integers(4)
        candidate = palettes[index].copy()
        for _ in range(rng.integers(1, 3)):
            candidate[rng.integers(1, 4)] = int(rng.choice(COLOURS))

        trial = errors.copy()
        trial[index] = score(candidate)
        total = trial.min(axis=0).sum()
        if total < best:
            palettes[index] = candidate
            errors = trial
            best = total
    return best, palettes


def pack_attributes(blocks):
    """Pack four two-bit palette indices into each NES attribute byte."""
    # The screen has 15 block rows. Duplicate the last for the offscreen row.
    grid = np.vstack([blocks.reshape(15, 16), blocks[-16:]])
    return (
        grid[::2, ::2] | grid[::2, 1::2] << 2 | grid[1::2, ::2] << 4 | grid[1::2, 1::2] << 6
    ).ravel()


@dataclass
class Shot:
    features: np.ndarray
    candidates: list[np.ndarray]
    palette_for_tile: np.ndarray
    attributes: np.ndarray
    palette: list[int]

    def errors(self, frame):
        """Compare each tile only against its block's assigned palette."""
        errors = np.empty((TILES_PER_FRAME, 256), np.float32)
        for index, candidates in enumerate(self.candidates):
            mask = self.palette_for_tile == index
            errors[mask] = tile_errors(self.features[frame, mask], candidates)
        return errors

    def first_nametable(self):
        tiles = self.errors(0).argmin(axis=1)
        return np.concatenate([tiles, self.attributes]).astype(np.uint8)


def prepare_shot(features, tiles, palettes):
    candidates = [coloured_tiles(tiles, palette) for palette in palettes]
    # Keep one palette assignment for the whole shot, sampling about 12 frames.
    errors = np.zeros((4, BLOCKS_PER_FRAME))
    for frame in features[:: max(1, len(features) // 12)]:
        for index, options in enumerate(candidates):
            errors[index] += block_errors(frame, options, TILE_BLOCK)
    blocks = errors.argmin(axis=0)
    colours = [colour for palette in palettes for colour in palette]
    # The loader fills all 32 palette bytes, including the unused sprite half.
    return Shot(features, candidates, blocks[TILE_BLOCK], pack_attributes(blocks), colours * 2)


def prepare_shots(video, tiles, cuts):
    """Run three seeded searches per shot on frames at 25%, 50% and 75%."""
    ends = cuts[1:] + [len(video)]
    features = [grade(video[start:end]) for start, end in zip(cuts, ends)]
    jobs = []
    attempts = 3
    for shot in features:
        indices = np.linspace(0, len(shot) - 1, 5).astype(int)[1:4]
        sample = shot[indices].reshape(-1, shot.shape[-1])
        jobs.extend((sample, tiles, seed) for seed in range(attempts))

    with ProcessPoolExecutor() as pool:
        results = list(pool.map(find_palettes, jobs))

    shots = []
    for index, shot in enumerate(features):
        offset = index * attempts
        choices = results[offset : offset + attempts]
        _, palettes = min(choices, key=lambda result: result[0])
        shots.append(prepare_shot(shot, tiles, palettes))
    return shots


def filter_audio(samples):
    """Limit the bandwidth, even out the volume and fade both ends of the clip."""

    def filtered(signal, order, cutoff, kind):
        sections = butter(order, cutoff, kind, fs=AUDIO_RATE, output="sos")
        return sosfiltfilt(sections, signal)

    samples = filtered(samples, 3, 90, "high")
    samples = filtered(samples, 6, 6300, "low")
    samples += 0.5 * filtered(samples, 1, 2200, "high")

    peaks = maximum_filter1d(np.abs(samples), AUDIO_RATE * 3 // 100)
    envelope = gaussian_filter1d(peaks, 0.015 * AUDIO_RATE)
    peak = envelope.max()
    gain = max(peak, 1e-9) / np.maximum(envelope, max(0.12 * peak, 1e-9))
    samples *= gain**0.55
    samples = np.tanh(1.25 * samples / max(np.abs(samples).max(), 1e-9))
    samples = samples / np.tanh(1.25) * 0.97

    index = np.arange(len(samples))
    fade_in = np.clip(index / (0.01 * AUDIO_RATE), 0, 1)
    fade_out = np.clip((len(samples) - index) / (0.1 * AUDIO_RATE), 0, 1)
    return samples * (fade_in * fade_out)


def load_audio(path, start, length, frames):
    """Resample mono audio at the player's actual DAC write times."""
    try:
        raw = decode(
            path, start, length, "-vn", "-ac", "1", "-ar", str(AUDIO_RATE), "-f", "f32le"
        )
    except subprocess.CalledProcessError as error:
        # FFmpeg also exits nonzero when the input has no audio track.
        if error.stdout:
            raise
        print("No audio decoded. Using silence.")
        raw = b""

    samples = np.frombuffer(raw, dtype="<f4").astype(float)
    if len(samples) < AUDIO_RATE // 10 or np.abs(samples).max() < 1e-4:
        samples = np.zeros(AUDIO_RATE)
    else:
        samples = filter_audio(samples)

    # Each new frame re-syncs to vblank, so a single uniform sample rate drifts.
    index = np.arange(frames * SAMPLES_PER_FRAME)
    frame, offset = np.divmod(index, SAMPLES_PER_FRAME)
    times = (frame - LEAD_FRAMES) / NES_FPS + offset * CYCLES_PER_SAMPLE / CPU_HZ
    signal = np.interp(times, np.arange(len(samples)) / AUDIO_RATE, samples, left=0, right=0)

    # Ramp up during the lead-in and invert the NES mixer's nonlinear DAC curve.
    level = (signal + 1) / 2 * 163.67 / (24329 / 127 + 100)
    level *= np.clip(index / (LEAD_FRAMES * 180), 0, 1)
    dac = np.round(24329 * level / (163.67 - 100 * level))
    return np.clip(dac, 0, 127).astype(int).reshape(frames, SAMPLES_PER_FRAME)


def select_runs(shot, frame, table, address, count):
    """Apply the most useful five-byte writes to a nametable and return them."""
    errors = shot.errors(frame)
    best = errors.argmin(axis=1)
    positions = np.arange(TILES_PER_FRAME)
    current = errors[positions, table[:TILES_PER_FRAME]]
    gain = current - errors[positions, best]

    # Suppress small changes to limit flicker. Prioritise attribute writes
    # because each byte can change the colours of up to 16 tiles.
    tile_gain = np.where(gain > 0.06 * current + 8, gain, 0)
    attribute_gain = (table[TILES_PER_FRAME:] != shot.attributes) * 1e6
    gain = np.concatenate([tile_gain, attribute_gain])
    target = np.concatenate([best, shot.attributes])

    writes = []
    window = np.ones(RUN)
    for _ in range(count):
        # Overlapping runs are legal. Only count each improvement once.
        start = int(np.convolve(gain, window, "valid").argmax())
        run = slice(start, start + RUN)
        table[run] = np.where(gain[run] > 0, target[run], table[run])
        gain[run] = 0
        destination = address + start
        writes.append([destination >> 8, destination & 0xFF, *table[run]])
    return writes


def make_packet(table_index, writes, samples):
    """Interleave the vblank samples with pairs of writes in kernel read order."""
    packet = [samples[0], 0x10 | table_index]  # First sample, then PPUCTRL
    for pair in range(RUNS // 2):
        packet.extend([samples[pair + 1], *writes[2 * pair], *writes[2 * pair + 1]])
    packet.append(samples[VBLANK_SAMPLES - 1])
    return packet


def encode(video, tiles, audio, frames, cuts):
    """Alternate nametables so the next shot can load while the current one plays."""
    print(f"Choosing colours for {len(video)} frames. Shots detected: {len(cuts)}")
    shots = prepare_shots(video, tiles, cuts)
    tables = [shot.first_nametable() for shot in shots[:2]]
    if len(tables) == 1:
        tables.append(np.zeros(NAMETABLE_SIZE, np.uint8))
    initial = [table.copy() for table in tables]

    def updates(shot_index, frame, count):
        index = shot_index % 2
        address = 0x2000 + NAMETABLE_SIZE * index
        return select_runs(shots[shot_index], frame, tables[index], address, count)

    packets = []
    expected = []  # Screen snapshots for callers comparing against an emulator.
    shown = 0
    # The player reads one packet ahead. The last read repeats the end of the clip.
    for packet_index in range(frames + 1):
        frame = min(packet_index, frames - 1)
        elapsed = max(frame - LEAD_FRAMES, 0) / NES_FPS
        source = min(int(elapsed * VIDEO_FPS + 1e-3), len(video) - 1)
        index = int(np.searchsorted(cuts, source, side="right")) - 1
        palette = shots[index].palette
        writes = []
        if index != shown:
            # Four five-byte writes cover the 16 background palette entries.
            writes = [
                [0x3F, offset, *palette[offset : offset + RUN]] for offset in range(0, 16, RUN)
            ]
            shown = index

        # Reserve half the write budget for the hidden table shortly before a cut.
        if index + 1 < len(shots) and cuts[index + 1] - source <= 9:
            writes.extend(updates(index + 1, 0, RUNS // 2))
        writes.extend(updates(index, source - cuts[index], RUNS - len(writes)))
        packets.append(make_packet(index % 2, writes, audio[frame]))
        expected.append((tables[index % 2].copy(), palette[:16]))

    return initial, shots[0].palette, packets, expected


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("rom", type=Path, help="original NTSC Super Mario Bros. ROM")
    parser.add_argument("video", type=Path, help="source video for FFmpeg")
    parser.add_argument("out", type=Path, help="destination .r08 replay")
    parser.add_argument(
        "--start",
        type=float,
        default=0,
        metavar="SEC",
        help="start time in seconds (default: 0)",
    )
    parser.add_argument(
        "--length",
        type=float,
        metavar="SEC",
        help="duration in seconds (default: rest of video)",
    )
    parser.add_argument("--crop", metavar="W:H:X:Y", help="source crop in pixels")
    args = parser.parse_args()
    if not math.isfinite(args.start) or args.start < 0:
        parser.error("--start must be a non-negative number of seconds")
    if args.length is not None and (not math.isfinite(args.length) or args.length <= 0):
        parser.error("--length must be a positive number of seconds")

    try:
        prefix = TAKEOVER.read_bytes()
        tiles = load_tiles(args.rom)
        video = load_video(args.video, args.start, args.length, args.crop)
        duration = len(video) / VIDEO_FPS
        frames = LEAD_FRAMES + round(duration * NES_FPS) + TAIL_FRAMES
        audio = load_audio(args.video, args.start, args.length, frames)
        cuts = find_scenes(video)
        tables, palette, packets, expected = encode(video, tiles, audio, frames, cuts)
        visible_samples = audio[:, VBLANK_SAMPLES:]
        data = prefix + stream(np.concatenate(tables), palette, packets, visible_samples)
        args.out.write_bytes(data)
    except subprocess.CalledProcessError as error:
        parser.error(error.stderr.decode(errors="replace").strip() or "FFmpeg failed")
    except (OSError, ValueError) as error:
        parser.error(str(error))

    print(f"{args.out}: {len(data):,} bytes, {duration:.1f} s of video")
    return expected


if __name__ == "__main__":
    main()
