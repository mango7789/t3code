import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { act, render } from "../../test/render";
import { useCommandPaletteStore } from "../commandPaletteStore";
import { OwnerWindowContext } from "../lib/ownerWindow";
import { RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY } from "../rightPanelLayout";
import { useMediaQuery } from "./useMediaQuery";
import { useRightPanelSheetLayout } from "./useRightPanelSheetLayout";

function Layout() {
  return <output>{useRightPanelSheetLayout() ? "sheet" : "inline"}</output>;
}

it("follows the new window when moving between two initially narrow windows", async () => {
  const first = document.createElement("iframe");
  const second = document.createElement("iframe");
  document.body.append(first, second);
  using _frames = {
    [Symbol.dispose]() {
      first.remove();
      second.remove();
    },
  };
  function Width() {
    return <output>{useMediaQuery("max-sm") ? "narrow" : "wide"}</output>;
  }
  const ui = (frame: HTMLIFrameElement) => (
    <OwnerWindowContext value={frame.contentWindow}>
      <Width />
    </OwnerWindowContext>
  );
  await using screen = await render(ui(first));
  const output = screen.getByRole("status");
  await expect.element(output).toHaveTextContent("narrow");
  await screen.rerender(ui(second));
  second.style.width = "800px";
  await expect.element(output).toHaveTextContent("wide");
});

it("waits for the palette to close before mounting a modal sheet after a resize", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _restore = {
    [Symbol.asyncDispose]: async () => {
      useCommandPaletteStore.setState({ open: false });
      await page.viewport(viewport.width, viewport.height);
    },
  };
  await page.viewport(1200, 700);
  await using screen = await render(<Layout />);
  const output = screen.getByRole("status");
  await expect.element(output).toHaveTextContent("inline");
  await act(() => useCommandPaletteStore.setState({ open: true }));
  const query = window.matchMedia(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY);
  const changed = new Promise((resolve) =>
    query.addEventListener("change", resolve, { once: true }),
  );
  await page.viewport(800, 700);
  await act(() => changed);
  expect(output.element().textContent).toBe("inline");
  await act(() => useCommandPaletteStore.setState({ open: false }));
  await expect.element(output).toHaveTextContent("sheet");
});

it("keeps the sheet layout while an element is fullscreen and the viewport grows", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(900, 700);
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  let fullscreenElement: Element | null = null;
  Object.defineProperty(document, "fullscreenElement", {
    configurable: true,
    get: () => fullscreenElement,
  });
  using _fullscreen = {
    [Symbol.dispose]: () => {
      Reflect.deleteProperty(document, "fullscreenElement");
    },
  };
  await using screen = await render(<Layout />);
  const output = screen.getByRole("status");
  await expect.element(output).toHaveTextContent("sheet");

  await act(() => {
    fullscreenElement = document.body;
    document.dispatchEvent(new Event("fullscreenchange"));
  });
  const query = window.matchMedia(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY);
  const queryChanged = new Promise((resolve) =>
    query.addEventListener("change", resolve, { once: true }),
  );
  await page.viewport(1400, 900);
  await act(() => queryChanged);
  expect(output.element().textContent).toBe("sheet");

  await act(() => {
    fullscreenElement = null;
    document.dispatchEvent(new Event("fullscreenchange"));
  });
  await expect.element(output).toHaveTextContent("inline");
});
