# You Can See Everything

Play a 12-second video with sound inside Super Mario Bros. on the NES, or turn your own clip into controller inputs.

**[Try the browser demo](https://raoneel.github.io/smb_player/)** to see your own MP4 rendered with Super Mario Bros. tiles. It runs locally without a ROM or emulator.

## Play the demo in Mesen

You'll need [Mesen 2.1.1](https://github.com/SourMesen/Mesen2/releases/tag/2.1.1) and an unmodified NTSC Super Mario Bros. ROM. On macOS and Linux, install SDL2 first.

1. Set `FILE` in `play.lua` to the full path to `you_can_see_everything.r08`. Use forward slashes on Windows.
2. Open the ROM in Mesen and choose **Debug → Script Window**.
3. In the script settings, enable **Allow access to I/O and OS functions** and keep auto-restart after power cycling enabled.
4. Run `play.lua`. When Mesen reports the number of bytes loaded, leave the script window open and choose **Power Cycle**.

Mario plays automatically for about 63 seconds before the clip starts. The last frame stays on screen.

## Convert a clip

Install Python 3.9+ and FFmpeg. Keep `convert.py`, `player.py`, and `takeover.r08` together. This example converts the first two seconds of your video.

```sh
python3 -m pip install numpy scipy
python3 convert.py super-mario-bros.nes video.mp4 clip.r08 --length 2
```

Set `FILE` in `play.lua` to the full path to `clip.r08` and repeat the playback steps.

- `--start SEC` skips ahead by the given number of seconds.
- `--length SEC` limits the clip duration. Omit it to convert the rest of the video.
- `--crop W:H:X:Y` selects a rectangle in source pixels before scaling.

High-contrast close-ups work best. For the exact hand-tuned demo, use `you_can_see_everything.r08`.

## How it works

`takeover.r08` contains the opening controller inputs that start the loader. `convert.py` matches video frames to the game's tiles and converts sound to 7-bit samples. `player.py` assembles the 6502 player and packs the replay. `play.lua` feeds Mesen one byte per controller each time the game latches the inputs.

Glitch inputs by ratnes, via [AIOvernight’s gist](https://gist.github.com/AIOvernight/9964cb93a5eba256cd2ca57074f64b8b).
