// Reuse one MediaElementAudioSourceNode as the video element changes clips.
export function createAudio(video) {
  let context, mix, dry, wet, preview, recorder, ready;
  let retro = true;
  let volume = 1;
  let closed = false;

  function setVolume(value) {
    volume = Math.max(0, Math.min(1, value));
    if (preview) {
      preview.gain.setTargetAtTime(volume, context.currentTime, 0.005);
    } else {
      video.volume = volume;
      video.muted = volume === 0;
    }
  }

  function setRetro(enabled) {
    retro = enabled;
    if (!wet) return;
    // A short crossfade avoids a click when switching during playback.
    const now = context.currentTime;
    dry.gain.setTargetAtTime(retro ? 0 : 1, now, 0.005);
    wet.gain.setTargetAtTime(retro ? 1 : 0, now, 0.005);
  }

  async function connectFilter(input) {
    let processor;
    try {
      await context.audioWorklet.addModule(new URL("./pcm-worklet.js", import.meta.url));
      if (closed) return;
      processor = new AudioWorkletNode(context, "smbplayer-dac", {
        channelCount: 1,
        channelCountMode: "explicit",
        outputChannelCount: [1],
      });
    } catch {
      if (closed) return;
      // Keep the mono bandwidth and bit depth if worklets are unavailable.
      processor = context.createWaveShaper();
      processor.curve = Float32Array.from(
        { length: 4097 },
        (_, i) => Math.round(63 * Math.tanh(1.25 * (i / 2048 - 1))) / 64,
      );
    }
    wet = context.createGain();
    wet.gain.value = 0;
    input.connect(processor).connect(wet).connect(mix);
    setRetro(retro);
  }

  function connect() {
    mix = context.createGain();
    dry = context.createGain();
    dry.connect(mix);
    preview = context.createGain();
    preview.gain.value = volume;
    mix.connect(preview).connect(context.destination);

    // Record the selected mix before the user's preview volume and mute.
    if (context.createMediaStreamDestination) {
      recorder = context.createMediaStreamDestination();
      mix.connect(recorder);
    }

    const high = context.createBiquadFilter();
    high.type = "highpass";
    high.frequency.value = 90;
    high.channelCountMode = "explicit";
    high.channelCount = 1;
    const low = context.createBiquadFilter();
    low.type = "lowpass";
    low.frequency.value = 6300;
    high.Q.value = low.Q.value = -3;

    const source = context.createMediaElementSource(video);
    source.connect(dry);
    source.connect(high).connect(low);
    video.muted = false;
    video.volume = 1;
    return connectFilter(low);
  }

  // Call on a user gesture. Resume immediately, before loading the worklet.
  async function ensure() {
    if (closed) return false;
    try {
      context ??= new (window.AudioContext || window.webkitAudioContext)();
      const resumed = context.resume();
      ready ??= connect();
      await Promise.all([resumed, ready]);
      return context.state === "running";
    } catch {
      return false;
    }
  }

  function getTrack() {
    // Stopping a recording must not end the next export's audio.
    if (closed || context?.state !== "running") return null;
    return recorder?.stream.getAudioTracks()[0]?.clone() ?? null;
  }

  function close() {
    if (closed) return;
    closed = true;
    recorder?.stream.getTracks().forEach((track) => track.stop());
    return context?.close();
  }

  return { ensure, setRetro, setVolume, getTrack, close };
}
