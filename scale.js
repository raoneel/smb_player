// Keep decoded YUV planes intact up to the same area filter that convert.py
// uses. Canvas normally converts to RGB and interpolates before we see pixels.
import LibAV from "./libav/libav-webcodecs-avf.mjs";

export async function createScaler(sample) {
  const { width, height } = sample.visibleRect;
  const format = sample.format;
  if (!["I420", "NV12"].includes(format) || width % 2 || height % 2 || sample.rotation) return null;
  const lib = await LibAV.LibAV({ noworker: true });
  const graph = lib.avfilter_graph_alloc_sync();
  const frame = lib.av_frame_alloc_sync();
  function close() {
    lib.av_frame_free_js_sync(frame);
    lib.avfilter_graph_free_js_sync(graph);
    lib.terminate();
  }
  function filter(name, options) {
    const type = lib.avfilter_get_by_name_sync(name);
    const handle = type && lib.avfilter_graph_create_filter_js_sync(type, name, options, 0, graph);
    if (!handle) throw new Error("Missing video filter " + name);
    return handle;
  }
  try {
    const matrix = sample.colorSpace?.matrix;
    const range = sample.colorSpace?.fullRange ? "full" : "limited";
    const coefficients = matrix === "bt709" ? "bt709" : matrix === "bt2020-ncl" ? "bt2020" : "bt601";
    const source = filter(
      "buffer",
      "time_base=1/30:frame_rate=30:pix_fmt=0:width=" + width + ":height=" + height,
    );
    const crop = filter("crop", "w=min(iw\\,ih*4/3):h=min(ih\\,iw*3/4)");
    const scale = filter(
      "scale",
      "256:240:flags=area:in_color_matrix=" + coefficients + ":in_range=" + range,
    );
    const sink = filter("buffersink", "pixel_formats=rgba");
    for (const [a, b] of [
      [source, crop],
      [crop, scale],
      [scale, sink],
    ]) {
      if (lib.avfilter_link_sync(a, 0, b, 0) < 0) throw new Error("Could not link video filters");
    }
    if (lib.avfilter_graph_config_sync(graph, 0) < 0) throw new Error("Unsupported video format");
    const size = width * height;
    const raw = new Uint8Array(sample.allocationSize());
    const planar = new Uint8Array(size * 1.5);
    const layout = [
      { offset: 0, stride: width },
      { offset: size, stride: width / 2 },
      { offset: size + size / 4, stride: width / 2 },
    ];
    let pts = 0;
    async function capture(next) {
      if (
        next.format !== format ||
        next.visibleRect.width !== width ||
        next.visibleRect.height !== height
      )
        throw new Error("Video format changed");
      if (format === "I420") {
        await next.copyTo(planar, { layout });
      } else {
        // Hardware decoders often interleave U and V. Split the two planes
        // before passing them to FFmpeg as the MP4's native YUV420P.
        const [y, uv] = await next.copyTo(raw);
        for (let row = 0; row < height; row++) {
          const start = y.offset + row * y.stride;
          planar.set(raw.subarray(start, start + width), row * width);
        }
        let u = size,
          v = size + size / 4;
        for (let row = 0; row < height / 2; row++) {
          const start = uv.offset + row * uv.stride;
          for (let p = start; p < start + width; p += 2) {
            planar[u++] = raw[p];
            planar[v++] = raw[p + 1];
          }
        }
      }
      const [result] = lib.ff_filter_multi_sync(
        source,
        sink,
        frame,
        [
          {
            format: 0,
            width,
            height,
            data: planar,
            layout,
            pts: pts++,
            time_base_num: 1,
            time_base_den: 30,
          },
        ],
        { copyoutFrame: "video_packed" },
      );
      if (result?.data.length !== 256 * 240 * 4) throw new Error("Invalid scaled video frame");
      return result.data;
    }
    return { capture, close };
  } catch (error) {
    close();
    throw error;
  }
}
