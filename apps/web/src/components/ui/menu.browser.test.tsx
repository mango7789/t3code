import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render, stubGlobal } from "../../../test/render";
import { FolderMenu, FolderMenuEntry } from "../files/FolderMenu";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSearchInput,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "./menu";

it("dispatches a nested native action to the original menu item", async () => {
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  const select = vi.fn();
  const show = vi.fn().mockResolvedValue("2");
  using _bridge = stubGlobal("desktopBridge", { showContextMenu: show });
  await using screen = await render(
    <Menu>
      <MenuTrigger>Actions</MenuTrigger>
      <MenuPopup>
        <MenuItem disabled>Disabled</MenuItem>
        <MenuSub>
          <MenuSubTrigger>More</MenuSubTrigger>
          <MenuSubPopup>
            <MenuItem onClick={select}>Open</MenuItem>
          </MenuSubPopup>
        </MenuSub>
      </MenuPopup>
    </Menu>,
  );
  await page.getByText("Actions").click();
  await expect.poll(() => show.mock.calls.length).toBe(1);
  expect(show.mock.calls[0]?.[0]).toMatchObject([
    { disabled: true },
    { label: "More", children: [{ label: "Open" }] },
  ]);
  await expect.poll(() => select.mock.calls.length).toBe(1);
  await expect.element(screen.getByText("Actions")).toHaveAttribute("aria-expanded", "false");
});

it("keeps breadcrumb folders lazy and navigable on macOS", async () => {
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  const show = vi.fn();
  const onOpen = vi.fn();
  using _bridge = stubGlobal("desktopBridge", { showContextMenu: show });
  await using screen = await render(
    <FolderMenu label="Docs" path="doc">
      <FolderMenuEntry label="assets" path="doc/assets" theme="light" onOpen={onOpen}>
        <FolderMenuEntry
          label="photo.png"
          path="doc/assets/photo.png"
          theme="light"
          onOpen={onOpen}
        />
      </FolderMenuEntry>
    </FolderMenu>,
  );
  await screen.getByText("Docs").click();
  expect(page.getByText("photo.png").query()).toBeNull();
  await page.getByText("assets").hover();
  await page.getByText("photo.png").click();
  expect(onOpen).toHaveBeenCalledWith("doc/assets/photo.png");
  expect(show).not.toHaveBeenCalled();
});

it("leaves an editable search menu in the renderer", async () => {
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  const show = vi.fn();
  using _bridge = stubGlobal("desktopBridge", { showContextMenu: show });
  await using screen = await render(
    <Menu>
      <MenuTrigger>Filter</MenuTrigger>
      <MenuPopup>
        <MenuSearchInput aria-label="Search" />
        <MenuItem>First</MenuItem>
      </MenuPopup>
    </Menu>,
  );
  await screen.getByText("Filter").click();
  const field = page.getByRole("textbox", { name: "Search" });
  await field.fill("abc");
  await expect.element(field).toHaveValue("abc");
  expect(show).not.toHaveBeenCalled();
});
