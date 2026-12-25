import { decode } from "./decode.js";

// Decode with the browser's video stack and transfer ownership of each
// thumbnail. The worker is also the lifetime of all temporary frame storage.
export async function convert(file, probe, signal, report) {
  signal.throwIfAborted();
  const worker = new Worker(new URL("./converter-worker.js", import.meta.url), { type: "module" });
  const { promise, resolve, reject } = deferred();
  const abort = () => reject(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  worker.onerror = (event) => reject(new Error(event.message));
  worker.onmessage = ({ data }) => {
    if (data.error) reject(new Error(data.error));
    else if (data.movie) resolve(data.movie);
    else report(data.stage, data.progress);
  };
  async function read() {
    let count = 0;
    for await (const { image, total } of decode(file, probe, signal)) {
      signal.throwIfAborted();
      worker.postMessage({ image }, [image.buffer]);
      count++;
      if (count % 4 === 0 || count === total) report("Reading video", count / total);
    }
    worker.postMessage({ finish: true });
  }
  try {
    read().catch(reject);
    return await promise;
  } finally {
    signal.removeEventListener("abort", abort);
    worker.terminate();
  }
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((success, failure) => {
    resolve = success;
    reject = failure;
  });
  return { promise, resolve, reject };
}
