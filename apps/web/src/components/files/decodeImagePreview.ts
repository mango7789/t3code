import { getMessages, msg, type M } from "gt-react";

import type { PreviewFailure } from "./previewFailure";
import { previewFailureText } from "./previewFailureMessages";
import { readBoundedDocument } from "./readBoundedDocument";
import { BINARY_PREVIEW_MAX_BYTES } from "./binaryPreviewProtocol";
import { documentDownloadLimit } from "./previewSizeGuard";

export async function decodeImagePreview(
  src: string,
  heif: boolean,
  signal: AbortSignal,
  allowLargeFile = false,
  isLocalFile = false,
) {
  const worker = new Worker(new URL("./imageDecode.worker.ts", import.meta.url), {
    type: "module",
  });
  const controller = new AbortController();
  try {
    return await new Promise<Blob>((resolve, reject) => {
      // Resolved when it fails: the language can change while the image downloads and decodes.
      const fail = (message: (m: M) => string) =>
        void getMessages().then((m) => reject(new Error(message(m))), reject);
      const abort = () => fail((m) => m(msg("Image decoding cancelled.")));
      signal.addEventListener("abort", abort, { signal: controller.signal });
      if (signal.aborted) return abort();
      const startTimeout = () =>
        setTimeout(() => fail((m) => m(msg("This image took too long to decode."))), 30_000);
      const localOrLarge = allowLargeFile || isLocalFile;
      let timer = localOrLarge ? undefined : startTimeout();
      controller.signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
      worker.addEventListener("error", () =>
        fail((m) => m(msg("Could not load the image decoder."))),
      );
      worker.addEventListener(
        "message",
        (event: MessageEvent<{ blob?: Blob; failure?: PreviewFailure }>) => {
          if (event.data.blob) resolve(event.data.blob);
          else if (event.data.failure) {
            const failure = event.data.failure;
            fail((m) => previewFailureText(failure, m));
          } else fail((m) => m(msg("Could not decode this image.")));
        },
      );
      const downloadLimit = documentDownloadLimit(BINARY_PREVIEW_MAX_BYTES, {
        isLocalFile,
        loadAnyway: allowLargeFile,
      });
      void readBoundedDocument(src, controller.signal, downloadLimit).then((bytes) => {
        if (controller.signal.aborted) return;
        timer ??= startTimeout();
        worker.postMessage({ bytes, heif }, [bytes]);
      }, reject);
    });
  } finally {
    controller.abort();
    worker.terminate();
  }
}
