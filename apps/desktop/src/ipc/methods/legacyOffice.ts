import {
  DesktopLegacyOfficeInputSchema,
  DesktopLegacyOfficePreviewSchema,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as DesktopIpc from "../DesktopIpc.ts";
import * as IpcChannels from "../channels.ts";

// The renderer supplies already-authorized bytes, never a path or a URL for the desktop to open.
const render = Effect.fn("desktop.legacyOffice.render")(function* ({
  kind,
  data,
}: typeof DesktopLegacyOfficeInputSchema.Type) {
  if ((yield* HostProcess.Platform) !== "darwin" || data.length < 512) return null;
  const header = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (header.getUint32(0) !== 0xd0cf11e0 || header.getUint32(4) !== 0xa1b11ae1) return null;

  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-office-" });
  const root = yield* fs.realPath(directory);
  const source = path.join(root, "preview." + kind);
  yield* fs.writeFile(source, data, { mode: 0o600 });
  const status = yield* spawner.exitCode(
    ChildProcess.make("/usr/bin/qlmanage", ["-x", "-p", "-o", root, source], {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    }),
  );
  if (status !== 0) return null;

  const output = source + ".qlpreview";
  if ((yield* fs.realPath(output)) !== output) return null;
  const names = yield* fs.readDirectory(output);
  if (names.length > 1024) return null;
  const files: Record<string, string> = {};
  const vectors: string[] = [];
  let remaining = 32 * 1024 * 1024;
  for (const name of names) {
    if (
      name !== "Preview.html" &&
      !/^Attachment\d+\.(?:html|css|pdf|png|jpe?g|gif|webp)$/i.test(name)
    )
      continue;
    const file = path.join(output, name);
    if ((yield* fs.realPath(file)) !== file) return null;
    const info = yield* fs.stat(file);
    remaining -= Number(info.size);
    if (info.type !== "File" || remaining < 0) return null;
    if (name.endsWith(".pdf")) {
      vectors.push(file);
    } else if (/\.(?:css|html)$/i.test(name)) {
      files[name] = yield* fs.readFileString(file);
    } else {
      const format = path.extname(name).slice(1).toLowerCase().replace(/^jpg$/, "jpeg");
      const image = yield* fs.readFile(file);
      files[name] = "data:image/" + format + ";base64," + Buffer.from(image).toString("base64");
    }
  }
  // Quick Look uses PDF image sources for vector drawings, which Chromium can't display in img.
  if (vectors.length > 0 && vectors.length <= 32) {
    const images = path.join(root, "images");
    yield* fs.makeDirectory(images);
    yield* spawner
      .exitCode(
        ChildProcess.make(
          "/usr/bin/sips",
          ["-s", "format", "png", "-Z", "1024", ...vectors, "--out", images],
          { stdin: "ignore", stdout: "ignore", stderr: "ignore" },
        ),
      )
      .pipe(Effect.ignore);
    for (const file of vectors) {
      const name = path.basename(file);
      const image = path.join(images, name.slice(0, -4) + ".png");
      if (!(yield* fs.exists(image))) continue;
      remaining -= Number((yield* fs.stat(image)).size);
      if (remaining < 0) break;
      files[name] =
        "data:image/png;base64," + Buffer.from(yield* fs.readFile(image)).toString("base64");
    }
  }
  return files["Preview.html"] ? files : null;
});

export const previewLegacyOffice = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PREVIEW_LEGACY_OFFICE_CHANNEL,
  payload: DesktopLegacyOfficeInputSchema,
  result: Schema.NullOr(DesktopLegacyOfficePreviewSchema),
  handler: (input) =>
    render(input).pipe(
      Effect.scoped,
      Effect.timeout("20 seconds"),
      Effect.orElseSucceed(() => null),
    ),
});
