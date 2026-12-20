import type { ComponentPropsWithoutRef } from "react";
import { LRUCache } from "~/lib/lruCache";
import { cn } from "~/lib/utils";

type Tone = "light" | "dark" | "mixed";
const tones = new LRUCache<Tone>(64, 512 * 1024);

function faviconTone(image: HTMLImageElement): Tone {
  // Inspect only local PNGs. Reading pixels of a remote favicon would require CORS.
  const canvas = image.ownerDocument.createElement("canvas");
  canvas.width = canvas.height = 16;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return "mixed";
  ctx.drawImage(image, 0, 0, 16, 16);
  const { data } = ctx.getImageData(0, 0, 16, 16);
  let transparent = false;
  let tone: Tone | undefined;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3]! < 32) {
      transparent = true;
      continue;
    }
    const min = Math.min(data[i]!, data[i + 1]!, data[i + 2]!);
    const max = Math.max(data[i]!, data[i + 1]!, data[i + 2]!);
    if (max - min > 24) return "mixed";
    const pixel = min >= 196 ? "light" : max <= 72 ? "dark" : "mixed";
    if (pixel === "mixed" || (tone && pixel !== tone)) return "mixed";
    tone = pixel;
  }
  return transparent && tone ? tone : "mixed";
}

export function FaviconBitmap({
  className,
  src,
  ...props
}: Omit<ComponentPropsWithoutRef<"img">, "onLoad">) {
  if (!src?.startsWith("data:image/png;base64,"))
    return <img {...props} className={className} src={src} />;
  return (
    <img
      {...props}
      key={src}
      src={src}
      className={cn(className, "light:data-[tone=light]:invert dark:data-[tone=dark]:invert")}
      onLoad={({ currentTarget }) => {
        let tone = tones.get(src);
        if (!tone) {
          try {
            tone = faviconTone(currentTarget);
          } catch {
            // Browsers can restrict canvas readback.
            tone = "mixed";
          }
          tones.set(src, tone, src.length * 2);
        }
        currentTarget.dataset.tone = tone;
      }}
    />
  );
}
