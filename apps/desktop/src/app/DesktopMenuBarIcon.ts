import * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { DesktopWindow } from "../window/DesktopWindow.ts";
import { DesktopAssets } from "./DesktopAssets.ts";
import { DesktopEnvironment } from "./DesktopEnvironment.ts";

const trayId = "b5346846-2336-4b38-8cdf-5e81464cb9e8";
const positionKey = `NSStatusItem Preferred Position ${trayId}`;
let tray: Electron.Tray | undefined;

export const removeMenuBarIcon = Effect.sync(() => {
  if (!tray) return;
  // AppKit clears the saved position when Electron removes the status item.
  const position = Electron.systemPreferences.getUserDefault(positionKey, "double");
  tray.destroy();
  tray = undefined;
  if (position > 0) Electron.systemPreferences.setUserDefault(positionKey, "double", position);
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
  // Older builds used AppKit's anonymous name for the only status item.
  const preferences = Electron.systemPreferences;
  if (!preferences.getUserDefault(positionKey, "double")) {
    const previous = preferences.getUserDefault("NSStatusItem Preferred Position Item-0", "double");
    if (previous > 0) preferences.setUserDefault(positionKey, "double", previous);
  }
  tray = new Electron.Tray(image, trayId);
  tray.setToolTip(Electron.app.getName());
  tray.on("click", () => {
    runFork(window.activate.pipe(Effect.catchCause(Effect.logWarning)));
  });
}, Effect.catchCause(Effect.logWarning));
