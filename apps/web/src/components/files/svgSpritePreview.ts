import { archiveImageUrl } from "./archiveImageUrl";
import { readBoundedDocument } from "./readBoundedDocument";

// A symbol library has no painted root. Keep the source isolated in an image,
// never insert the parsed elements into the application document.
export async function svgSpritePreview(src: string, signal: AbortSignal) {
  const bytes = await readBoundedDocument(src, signal, 4 * 1024 * 1024);
  const text = new TextDecoder().decode(bytes);
  if (!text.includes("<symbol") || text.includes("<!ENTITY")) return null;
  const root = new DOMParser().parseFromString(text, "image/svg+xml").documentElement;
  if (
    root.localName !== "svg" ||
    [...root.children].some(
      (child) =>
        !["symbol", "defs", "style", "title", "desc", "metadata"].includes(child.localName),
    )
  )
    return null;
  const symbols = root.querySelectorAll("symbol[id]");
  if (!symbols.length || symbols.length > 4096) return null;
  const columns = Math.ceil(Math.sqrt(symbols.length));
  const width = columns * 40;
  const height = Math.ceil(symbols.length / columns) * 40;
  root.setAttribute("width", String(width));
  root.setAttribute("height", String(height));
  root.setAttribute("viewBox", `0 0 ${width} ${height}`);
  root.removeAttribute("style");
  root.removeAttribute("display");
  symbols.forEach((symbol, index) => {
    const use = root.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "use");
    use.setAttribute("href", "#" + symbol.id);
    use.setAttribute("x", String((index % columns) * 40 + 4));
    use.setAttribute("y", String(Math.floor(index / columns) * 40 + 4));
    use.setAttribute("width", "32");
    use.setAttribute("height", "32");
    root.append(use);
  });
  const rendered = new XMLSerializer().serializeToString(root);
  return archiveImageUrl("preview.svg", new TextEncoder().encode(rendered)).url;
}
