# Keyboard focus

Navigate T3 Code's workspace, sidebar, and settings entirely from the keyboard on web and desktop. See [Keybindings](./keybindings.md) to customize shortcuts.

## Move between workspace areas

Press `F6` or `Shift+F6` to cycle between visible workspace areas—the Threads sidebar, conversation, composer, and open panels (or the section list and content pane in Settings). Each area remembers its last focused control, and hidden areas are skipped.

In a web browser, plain `F6` may focus the browser toolbar. Use `mod+F6` and `mod+Shift+F6` instead (`Cmd` on macOS, `Ctrl` elsewhere), or run **Focus Next / Previous Workspace Area** from the command palette.

## Browse threads and settings

- `Tab`: Moves through each thread row and its actions.
- `Up` / `Down`: Moves between threads (or Settings sections) without opening them.
- `Enter`: Opens the focused thread or toggles a group.
- `Right` / `Left`: Expands and collapses groups.
- `F2`: Renames the focused thread.
- `Shift+F10` (or Context Menu key): Opens the focused thread's menu (`Esc` closes it).

## Open files and jump to a location

Press `Cmd+P` on macOS or `Ctrl+P` on Windows and Linux outside the terminal. The picker lists open project files in this thread first. Use the arrow keys and `Enter` to switch files, or type a name to search the project.

Start with `>` to search commands. Remove it to go back to file results with the rest of your search intact. If you opened **Go to file** from the command palette, `Esc` returns to that search. In the standalone file picker, `Esc` closes it.

To open a file at a specific position, type `main.ts:42:8` or paste a location such as `main.ts#L42`. Use `:42:8` for the current file. You can add the position after highlighting a search result. Read-only previews jump to the line.

With focus in a source preview, press `Ctrl+G` on any platform. Enter `42` for a line or `-1` for the last line. Press `Enter` to jump or `Esc` to cancel.

In an editable file, `Ctrl+G` also accepts a line and display column, such as `42:8`. Display columns account for tabs and wide characters, so they can differ from the source columns in file links.

## Focus behavior

- Closing the command palette in chat returns you to the source editor if you opened it there, or to your draft otherwise. You can continue typing where you left off. Outside chat, focus returns to the previous control.
- While the command palette or model picker is open, number shortcuts select its entries instead of switching threads.
- If you resume typing in the composer while a terminal is starting, the composer keeps focus when the terminal finishes loading.
