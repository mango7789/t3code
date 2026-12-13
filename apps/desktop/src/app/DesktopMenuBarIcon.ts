import * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { DesktopWindow } from "../window/DesktopWindow.ts";
import { DesktopAssets } from "./DesktopAssets.ts";
import { DesktopEnvironment } from "./DesktopEnvironment.ts";

let tray: Electron.Tray | undefined;

export const removeMenuBarIcon = Effect.sync(() => {
  tray?.destroy();
  tray = undefined;
});

export const setMenuBarIcon = Effect.fn("desktop.menuBarIcon.set")(function* (enabled: boolean) {
  if (!enabled) return yield* removeMenuBarIcon;
  if (tray || (yield* DesktopEnvironment).platform !== "darwin") return;
  const assets = yield* DesktopAssets;
  const window = yield* DesktopWindow;
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  const path = yield* assets.resolveResourcePath("T3Template.png");
  if (Option.isNone(path)) return yield* Effect.logWarning("Missing T3 menu bar icon");
  const source = Electron.nativeImage.createFromPath(path.value);
  if (source.isEmpty() || tray) return;
  const image = Electron.nativeImage.createEmpty();
  for (const scaleFactor of source.getScaleFactors()) {
    const resized = Electron.nativeImage
      .createFromBuffer(source.toPNG({ scaleFactor }))
      .resize({ width: 18 * scaleFactor, height: 12 * scaleFactor, quality: "best" });
    image.addRepresentation({ scaleFactor, buffer: resized.toPNG() });
  }
  image.setTemplateImage(true);
  tray = new Electron.Tray(image);
  tray.setToolTip(Electron.app.getName());
  tray.on("click", () => {
    runFork(window.activate.pipe(Effect.catchCause(Effect.logWarning)));
  });
}, Effect.catchCause(Effect.logWarning));
