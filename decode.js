// Mirror convert.py's centered 4:3 crop and 30 fps sampling. The NES raster
// is 256 × 240 even though the intended display aspect ratio is 4:3.
const fps = 30;
const width = 256;
const height = 240;

function checkAbort(signal) {
  if (signal?.aborted) throw signal.reason ?? new DOMException("Decoding canceled.", "AbortError");
}

function makeCapture() {
  const surface = document.createElement("canvas");
  surface.width = width;
  surface.height = height;
  const ctx = surface.getContext("2d", { alpha: false, willReadFrequently: true });
  ctx.imageSmoothingQuality = "high";

  return (source, w, h) => {
    // FFmpeg aligns both dimensions and offsets to chroma samples for 4:2:0.
    const cropWidth = Math.min(w, Math.max(2, Math.round(Math.min(w, (h * 4) / 3)) & ~1));
    const cropHeight = Math.min(h, Math.max(2, Math.round(Math.min(h, (w * 3) / 4)) & ~1));
    const left = Math.floor((w - cropWidth) / 2) & ~1;
    const top = Math.floor((h - cropHeight) / 2) & ~1;
    if (source.draw) {
      // VideoSample.draw also applies the MP4's rotation and flip metadata.
      source.draw(ctx, left, top, cropWidth, cropHeight, 0, 0, width, height);
    } else {
      ctx.drawImage(source, left, top, cropWidth, cropHeight, 0, 0, width, height);
    }
    return ctx.getImageData(0, 0, width, height).data;
  };
}

// Sample just before each midpoint so exact ties use the earlier input
// frame, as in FFmpeg's fps filter with its default timestamp rounding.
function timestamp(index) {
  return (index + 0.5) / fps - 1e-6;
}

function* timestamps(start, total) {
  for (let i = 0; i < total; i++) yield start + timestamp(i);
}

function seek(video, time, signal) {
  return new Promise((resolve, reject) => {
    function cleanup() {
      video.removeEventListener("seeked", ready);
      video.removeEventListener("error", failed);
      signal?.removeEventListener("abort", aborted);
    }
    function ready() {
      cleanup();
      resolve();
    }
    function failed() {
      cleanup();
      reject(new Error("The browser could not decode this MP4."));
    }
    function aborted() {
      cleanup();
      reject(signal.reason ?? new DOMException("Decoding canceled.", "AbortError"));
    }
    video.addEventListener("seeked", ready);
    video.addEventListener("error", failed);
    signal?.addEventListener("abort", aborted, { once: true });
    try {
      video.currentTime = time;
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

/** Yield independent, ungraded RGBA frames from a local MP4 in presentation order. */
export async function* decode(file, probe, signal) {
  checkAbort(signal);
  if (!Number.isFinite(probe.duration) || probe.duration <= 0) throw new Error("Invalid MP4 duration.");
  const capture = makeCapture();
  let start = 0;
  let total = Math.max(1, Math.round(probe.duration * fps));
  let delivered = 0;

  if (typeof VideoDecoder !== "undefined") {
    let input, scaler;
    const dispose = () => input?.dispose();
    try {
      // Load the demuxer only for local files on browsers with WebCodecs.
      const { Input, BlobSource, MP4, VideoSampleSink } = await import("./media.js");
      checkAbort(signal);
      input = new Input({ formats: [MP4], source: new BlobSource(file) });
      signal?.addEventListener("abort", dispose, { once: true });
      const track = await input.getPrimaryVideoTrack();
      if (track && (await track.canDecode())) {
        // The audio track can continue after the picture has ended.
        const first = Math.max(0, await track.getFirstTimestamp());
        const end = await track.computeDuration();
        if (Number.isFinite(end) && end > first) {
          start = first;
          total = Math.max(1, Math.round((end - start) * fps));
        }
        const sink = new VideoSampleSink(track);
        for await (const sample of sink.samplesAtTimestamps(timestamps(start, total))) {
          if (!sample) break;
          let image;
          try {
            checkAbort(signal);
            try {
              if (scaler === undefined) {
                const { createScaler } = await import("./scale.js");
                scaler = await createScaler(sample);
              }
              if (scaler) image = await scaler.capture(sample);
            } catch (error) {
              scaler?.close();
              scaler = null;
              console.warn("Using browser scaling for this clip", error);
            }
            image ??= capture(sample, sample.displayWidth, sample.displayHeight);
          } finally {
            sample.close();
          }
          delivered++;
          yield { image, total };
        }
      }
    } catch (error) {
      // A codec may pass the support check but fail on this particular file.
      // Resume at the first missing frame without repeating previous results.
      checkAbort(signal);
      if (error?.name === "AbortError") throw error;
    } finally {
      scaler?.close();
      signal?.removeEventListener("abort", dispose);
      dispose();
    }
  }

  for (; delivered < total; delivered++) {
    checkAbort(signal);
    const time = Math.min(start + timestamp(delivered), Math.max(0, probe.duration - 1e-6));
    await seek(probe, time, signal);
    checkAbort(signal);
    const image = capture(probe, probe.videoWidth, probe.videoHeight);
    yield { image, total };
  }
}
