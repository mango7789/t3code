import "~/index.css";

import { useState } from "react";
import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, render } from "../../test/render";
import { CommandPaletteContent } from "./CommandPaletteContent";
import { CommandDialog, CommandDialogPopup, CommandItem, CommandList } from "./ui/command";
import { Dialog, DialogPopup } from "./ui/dialog";

function SubmenuPalette() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      <CommandDialog open={open} onOpenChange={setOpen}>
        <CommandDialogPopup aria-label="Command palette">
          <CommandPaletteContent
            items={["Project A", "Project B"]}
            inputProps={{
              placeholder: "Search projects",
              startAddon: (
                <button type="button" aria-label="Back">
                  Back
                </button>
              ),
            }}
          >
            <CommandList>
              {(item: string) => <CommandItem value={item}>{item}</CommandItem>}
            </CommandList>
          </CommandPaletteContent>
        </CommandDialogPopup>
      </CommandDialog>
    </>
  );
}

function DisabledPalette(props: { readonly disabled: boolean; readonly footerAction?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      <CommandDialog open={open} onOpenChange={setOpen}>
        <CommandDialogPopup aria-label="Command palette">
          <CommandPaletteContent
            items={["Project A"]}
            footerTrailing={
              props.footerAction ? <button type="button">Footer action</button> : null
            }
            inputProps={{ disabled: props.disabled, placeholder: "Search projects" }}
          >
            <CommandList>
              {(item: string) => <CommandItem value={item}>{item}</CommandItem>}
            </CommandList>
          </CommandPaletteContent>
        </CommandDialogPopup>
      </CommandDialog>
    </>
  );
}

describe("CommandPaletteContent", () => {
  it("leaves candidate navigation, confirmation and dismissal to the IME", async () => {
    await using _screen = await render(<SubmenuPalette />);
    await page.getByRole("button", { name: "Open" }).click();
    const input = page.getByPlaceholder("Search projects");
    await expect.element(input).toHaveFocus();
    const first = page.getByRole("option", { name: "Project A" });
    await expect.element(first).toHaveAttribute("data-highlighted");

    for (const signal of [{ isComposing: true }, { keyCode: 229 }]) {
      for (const key of ["ArrowDown", "Enter", "Escape"]) {
        const event = new KeyboardEvent("keydown", {
          key,
          ...signal,
          bubbles: true,
          cancelable: true,
        });
        await act(() => input.element().dispatchEvent(event));
        expect(event.defaultPrevented).toBe(false);
        await expect.element(input).toHaveFocus();
        await expect.element(first).toHaveAttribute("data-highlighted");
      }
    }
    await userEvent.keyboard("{ArrowDown}");
    await expect
      .element(page.getByRole("option", { name: "Project B" }))
      .toHaveAttribute("data-highlighted");
    await userEvent.keyboard("{Escape}");
    await expect.element(input).not.toBeInTheDocument();
  });

  it("dismisses only the nested picker when clicking outside it in Settings", async () => {
    await using _screen = await render(
      <Dialog open>
        <DialogPopup aria-label="Settings">
          <SubmenuPalette />
        </DialogPopup>
      </Dialog>,
    );
    const open = page.getByRole("button", { name: "Open" });
    await userEvent.click(open);
    await expect.element(page.getByPlaceholder("Search projects")).toHaveFocus();

    // Hit the topmost surface outside the picker, as a real click on the Settings layer would.
    const outside = page.elementLocator(document.elementFromPoint(8, 8)!);
    await userEvent.click(outside, { position: { x: 8, y: 8 } });
    await expect.element(open).toHaveFocus();
  });

  it("focuses the search input, not the Back button, when it opens into a submenu", async () => {
    await using _screen = await render(<SubmenuPalette />);

    await userEvent.click(page.getByRole("button", { name: "Open" }));

    await expect.element(page.getByPlaceholder("Search projects")).toHaveFocus();
  });

  it("follows the search input as it is enabled and disabled, but leaves other focus alone", async () => {
    await using screen = await render(<DisabledPalette disabled />);

    await userEvent.click(page.getByRole("button", { name: "Open" }));
    const dialog = page.getByRole("dialog", { name: "Command palette" });
    const input = page.getByPlaceholder("Search projects");
    await expect.element(dialog).toHaveFocus();

    await screen.rerender(<DisabledPalette disabled={false} />);
    await expect.element(input).toHaveFocus();

    await screen.rerender(<DisabledPalette disabled />);
    await expect.element(dialog).toHaveFocus();

    await screen.rerender(<DisabledPalette disabled footerAction />);
    const footerAction = page.getByRole("button", { name: "Footer action" });
    await userEvent.click(footerAction);
    await screen.rerender(<DisabledPalette disabled={false} footerAction />);
    await expect.element(footerAction).toHaveFocus();
  });
});
