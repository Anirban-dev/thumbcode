# Mobile guide

Everything in Thumbcode works as usual. This page covers what Thumbcode adds for touch screens.

## Notifications

Swipe a Thumbcode notification (an error or info pop-up, or a row in the notifications list) sideways to dismiss it. A short swipe springs back.

## Popups

Phones have no Esc key, and extensions' popups aren't made for touch. So whenever a popup is open, a round **✕** sits at its corner; tap it to close the popup, the same as pressing Esc. This works for the command palette, extension pickers and input boxes, context menus, suggestions, parameter hints and hovers. Dialogs, notifications, find and peek have their own ✕.

On phones, pickers and input boxes use the full screen width.

## Creating a folder to open

**File → Open Folder** has a **+ New Folder** button, on phones and PCs. Add the new name to the path, tap **+ New Folder**, then **OK** to open it. Missing folders in between are created too. To add a folder inside the project you have open, use the New Folder icon at the top of the Explorer.

With a mouse you can also **drag a folder from the Explorer onto the editor area** to open it. Hold **Shift** while dropping on a text file to insert the folder's path instead.

## Phone layout

Thumbcode adapts to the screen width, like a responsive website:

| Screen | You get |
|---|---|
| PC, laptop, wide tablet | The normal desktop Thumbcode, exactly as in code-server on a PC |
| Phone (portrait or landscape), narrow window | The **phone layout**, with every feature still there |

In the phone layout:

- **The editor is the home screen.** Thumbcode always starts there, even if a side bar or Chat was open last time.
- **☰ at the top left** (or a swipe from the left edge) opens and closes the **files drawer**: Thumbcode's side bar. It works even while you are typing in the terminal.
- **The three layout toggles at the top right** of the title bar work like on desktop: files drawer (left side bar), bottom panel (terminal, problems…), and **agents drawer** (right side bar: Chat and other agent views). A swipe from the right edge also opens the agents drawer.
- **Every tab has its ✕** to close it; on a PC it only appears on hover. Tabs that don't fit scroll sideways.
- **One editor at a time:** there's no side-by-side split on a phone. The split buttons are hidden, and anything that would open a file beside another (Ctrl+\\, "Open to the Side", Markdown preview, extensions) puts it in a tab instead. PCs and wider screens still split as normal.
- **The agents drawer's view tabs** (Chat and extension panels) sit in a spaced row at its top. All of them are there; the row scrolls sideways when they don't fit, and the selected one is a solid tile.
- Only one drawer is open at a time; opening one closes the other. The icon column on the left of the files drawer switches between Explorer, Search, Source Control, Run & Debug, Extensions and any extension views. All of them are in the column, which scrolls if they don't fit. The selected one is a solid tile in the accent colour.
- **Thumbcode's own menu** (File, Edit, Selection, View, Go, Run, Terminal, Help) is in the quick-actions sheet (☰ in the status bar) as **Menu Bar**.
- **Tapping a file** in the drawer opens it and closes the drawer.
- The editor and terminal use the full width.
- Phone-friendly Thumbcode defaults apply: no minimap, word wrap, larger scrollbars, autosave, smaller fonts, no glyph margin. Anything you set in `settings.json` still wins, and your PC keeps its own layout.
- Rotate the phone or resize the window and the drawer adapts at once. When you cross between phone and desktop size, a banner offers a reload to switch Thumbcode's defaults too.

To force one layout, use ☰ → Mobile Settings → **Layout**: Automatic, Always phone, or Always desktop.

## Markdown preview

A `.md` file has a **Preview** button (the preview icon) at the right of its tab bar, on phones and PCs.
- **Preview** shows the rendered page in the same tab. **Show Source**, in the same place, goes back to the text. There's no split and no second tab.
- **Ctrl+Shift+V** (Cmd+Shift+V on a Mac) does the same from the text. Inside the preview it doesn't work: Thumbcode's preview treats Ctrl+V-style keys as paste. Use the button there.
- It's Thumbcode's own preview, so links, images, scrolling and the preview's security settings work as usual.
- A file with unsaved changes keeps its text tab open next to the preview, so nothing is lost.

**Want the preview beside the file instead?** It's all still there:
- **Ctrl+K V**, or the Command Palette → *Markdown: Open Preview to the Side*, always works.
- To get Thumbcode's usual buttons back, turn off **Thumbcode › Markdown Preview In Same Tab** in Settings (`"thumbcode.markdownPreviewInSameTab": false`). The title bar then shows *Open Preview to the Side* again, and Ctrl+Shift+V opens the preview as its own tab.
- On a phone, a side-by-side preview becomes a tab, because phones keep one editor at a time.

## Typing in a side panel

When you open a side panel (Files, Chat, Claude Code…), the typing moves there, on phones and PCs alike:

- If the panel has a text box, the cursor goes into it, so you can type right away.
- If it has none (Explorer), the cursor leaves the file, so nothing is typed there by accident. Click or tap the file to type in it again.
- On a PC, closing the panel puts the cursor back where it was.
- On a phone, the keyboard doesn't pop up by itself: if it is closed, tap the text box or ⌨. If you locked it open, opening the Files drawer keeps you typing in the file.

## The key bar

On a touch device, a slim one-row key bar appears **while the phone keyboard is open**. It sits right on top of the keyboard, and Thumbcode shrinks so the cursor is never hidden. When the keyboard closes, the bar goes away and the full screen is yours again.

The small round **⌨ button is always on screen** (bottom center by default):
- When the keyboard is closed, it brings up the keyboard **on any screen**, and the key bar comes with it. It types into the field you were last in, otherwise an open file, a terminal, or another text box on screen (Chat, Search, …). If there's nothing to type into, the keyboard still opens; tap a field and it stays up. It also works when you swiped the keyboard away but the cursor is still there.
- With a drawer open, it types into the drawer's text box (a chat, Search…), never into the file behind it.
- When the keyboard is open, it turns blue and sits just above the key bar; tap it to hide the keyboard.
- **It stays where it is** whether the keyboard is open or not. Only if the keyboard or key bar would cover it does it move up, just far enough to sit above them. It never covers other buttons (☰, the status bar, notifications); if it would, it moves up out of the way.
- **Drag it** anywhere on the screen. The spot is remembered on that device; ☰ → Mobile Settings → Reset puts it back.
- **Phones and tablets only:** the button doesn't appear on a PC (one with a mouse or touchpad), even if it has a touch screen.
- The lock also covers text boxes inside extension panels, such as Claude Code's chat box.
- **Double-tap it to lock the keyboard** the way it is right now. A single tap waits a moment (300 ms) to see whether a second tap follows, so a double-tap never opens or closes the keyboard first:
  - *locked closed* (keyboard struck out, blue ring, padlock): tapping into files, the terminal or text boxes won't bring the keyboard up. You keep the cursor, and a hardware keyboard still types.
  - *locked open* (blue, padlock): the keyboard stays up. Opening the Files drawer, tapping files, tabs or the status bar keeps you typing where you were, so the keyboard never drops. Tapping into another text box (Find, the Command Palette, a chat box) moves the typing there without closing it. Menus and dialogs still work as usual.
  - A single tap unlocks it and opens or closes the keyboard. The lock is remembered after a reload.

The **☰** at the right end of the status bar, at the bottom of the screen, opens the quick-actions menu. It is in the same place on phones and on PCs with a touch screen, whether the keyboard is open or not.

The bar never shows while the keyboard is closed.

```
┌───────────────────────────────────────────────┐
│ Esc ⇥ Ctrl Alt ⇧ ↶ Home ← ↓ ↑ → End           │
└───────────────────────────────────────────────┘
```

It holds only keys a phone keyboard like Gboard doesn't have, in one row that fits the screen: nothing to scroll. Symbols, Backspace and Enter come from the phone keyboard itself.

- **Hold** an arrow, ⇥ or ↶ to repeat it.
- **Ctrl, Alt, ⇧** combine with the phone keyboard's keys and with the arrows (⇧ + arrows selects).

| Key | Does |
|---|---|
| Esc, ⇥ | Escape, Tab. Tab accepts suggestions and indents. |
| Ctrl Alt ⇧ (⌘ on iPad) | Sticky modifiers, see below |
| ↶ | Undo. ⇧ first, then ↶: redo |
| Home, End | Start and end of the line. ⇧ first selects up to there; Ctrl first goes to the start or end of the file |
| ← ↓ ↑ → | Arrow keys |

Want other keys (copy, paste, save, ☰, the ✥ trackpad, symbols, PgUp, F-keys…)? Add them in ☰ → Mobile Settings → Key rows; see [Key tokens](#key-tokens). Keys share the row's width, so a row with fewer keys gets wider keys; use a second line for a second row. Key height is set there too (default 32 px). Turning on *Arrow-key cluster* adds the old PgUp/arrows block on the right.

## Sticky modifiers

Tap **Ctrl** and it lights up. The *next* key you press, on the bar or on your phone keyboard, gets Ctrl added:

| You tap | Result |
|---|---|
| Ctrl → `s` | Save |
| Ctrl → `c` (in terminal) | Stop the running program |
| Ctrl → `/` | Toggle comment |
| Ctrl → `p` | Go to file |
| Ctrl → ⇧ → `p` | Command palette |
| ⇧ → ← ← ← | Select text to the left |

- Tap **once**: it applies to one key.
- Tap **twice**: it locks (underlined) until you tap it again.
- Tap **three times**: off.

Tip: if your phone keyboard is Gboard (or another keyboard with word suggestions), Ctrl + letter works best in the phone layout, which turns off `editor.editContext`.

## Trackpad key ✥

Put your finger on ✥ and drag:
- left/right moves the cursor by characters
- up/down moves it by lines

Tap ⇧ first to **select** while you drag.

## Selecting, copying and pasting

In a file or the terminal:

1. **Long-press a word** to select it (in a file, double-tap works too). It's selected while your finger is still down, with the bar right there.
2. **Drag the two handles** to change the selection. In a file, dragging past the edge scrolls.
3. Tap a button in the small bar: **Copy**, **Cut**, **Paste**, **All** (the whole file) or **⋯** (Thumbcode's right-click menu, with everything else). The terminal has Copy, Paste and ⋯. Long-press an empty spot to only paste.

- The keyboard stays as it was: open or closed.
- In the terminal this also works in programs that use the mouse themselves, such as vim. Copy gives the text you selected, even if the program has changed the screen since.
- Ctrl on the key bar, then C, X or V does the same. You can also add `copy`, `cut` and `paste` keys to your [key rows](#key-tokens). In the terminal, Ctrl then C copies if text is selected; otherwise it stops the running program, as usual.
- If the browser doesn't let Thumbcode read the clipboard, Paste opens a small box: long-press in it and choose your phone's own Paste. See [Paste opens a box](troubleshooting.md#paste-opens-a-box-instead-of-pasting).
- Text boxes (Search, Chat…) use your phone's own selection.

## Quick-actions menu ☰

Big buttons, grouped like this:

- **Go:** Commands, Go to File, Symbol, Line, Explorer, Search, Source Control, Run & Debug, Extensions
- **Edit:** Save, Save All, Format, Comment, Rename, Quick Fix, Definition, References, Word Wrap
- **View:** Sidebar, Terminal, New Terminal, Panel, Split, Close Editor, Zen Mode, Zoom In/Out, Reset Zoom, Fullscreen
- **Tools:** Settings, Keyboard Shortcuts, Profiles, Theme, Run Task, Reload
- **Thumbcode:** show/hide the key bar, Mobile Settings, Scroll Speed, Show Keyboard, Editor Zoom (on/off), Import…, Updates…

Most items close the menu. Those you tap repeatedly or toggle while watching the result keep it open: **Zoom In**, **Zoom Out**, **Reset Zoom** (a note shows the size, e.g. *Editor text 120%*), **Word Wrap**, **Key Bar** and **Editor Zoom**.

If you hide the key bar, the ☰ in the status bar is still there, so you can bring it back. If you use Zen Mode or hide the status bar, add the `menu` key to your [key rows](#key-tokens) to keep the menu at hand.

## DevTools for forwarded websites

Phone browsers have no DevTools. Websites you run and forward through Thumbcode (a dev server on port 3000, for example) get a small 🐞 button (on a PC too). Drag it anywhere; it remembers the spot. Tap it to open [Eruda](https://github.com/liriliri/eruda): a console, element inspector, network log, storage viewer and sources, made for touch. Its own gear button then takes the 🐞's place to show or hide the panel.

- Console messages and errors from the moment the page loaded are kept, so they show up even if you open DevTools later.
- Eruda itself (about 500 KB) only downloads when you tap the button.
- Don't want it on a website? DevTools' **Thumbcode** tab → *Hide the DevTools button on this website*. Bring it back by opening `<website>/__thumbcode_devtools/on`.
- The editor never gets any of it. A page shown inside a frame (a preview in the editor, for example) gets it too; a website's own inner frames don't get a second one.

To add the button, Thumbcode puts one script tag in the website's HTML pages; nothing else changes. Those pages arrive in one piece, not streamed.

## Scrolling

The editor, the lists (Explorer, Search…) and the terminal scroll at a speed you choose, with a fast and a precise mode:

| | Finger | Mouse wheel or touchpad |
|---|---|---|
| **Normal** | drag with one finger (1.5× the finger's movement) | scroll (1×) |
| **Fast**, 5× normal | drag with **two fingers** | hold **Alt** |
| **Precise**, ¼ of normal | **hold still** for a moment (0.4 s), then drag (holding also [selects the word](#selecting-copying-and-pasting)) | hold **Ctrl+Alt** |

- A flick keeps rolling after you lift the finger. Tap to stop it; that tap doesn't move the cursor or open anything.
- Two fingers moving together scroll; moving apart or closer they [zoom](#zooming-the-editor).
- Change every speed, and how far a flick rolls, in ☰ → **Scroll Speed** (part of Mobile Settings). On a PC without ☰, press **Ctrl+Alt+Shift+7**. The values are saved in this browser, so each device has its own.
- Pages inside the editor (Markdown preview, agent panels) scroll at your browser's normal speed.

## Top bar

On phones the top of the screen shows only what you use most:
- **Title bar:** ☰ (files drawer) and the three layout toggles.
- **Beside the file's tab:** Preview (Markdown, HTML), Run or Debug, and "…". Diffs, notebooks and extensions' own pages keep all their buttons.

The rest is off by default: Chat, Accounts, Manage (the gear), the folder and file name, and other file buttons, such as an extension's or Open Changes. To put one on the bar, or take one off, tick or untick it in ☰ → Mobile Settings → **Top bar buttons**. A file button is listed there once you have opened a file that has it. The choice is saved in this browser. PCs keep the normal top bar.

## Zooming the editor

Pinch the editor with two fingers to make its text bigger or smaller. Only the editor zooms; the rest of the screen stays as it is, and a pinch anywhere else does nothing. The same works on a PC:
- **Touchpad:** pinch over the editor.
- **Mouse:** Ctrl + scroll wheel over the editor, one step per notch. Plain scrolling still scrolls.

Each step is 10% of the font size, for all open editors. The size is remembered in this browser and comes back when you reload or reopen Thumbcode. To go back to the normal size, use ☰ → **Reset Zoom** or press Ctrl+Alt+Shift+0. ☰ → **Zoom In** / **Zoom Out** work too.

Don't want it? Turn it off with ☰ → **Editor Zoom** (it toggles), or untick *Zoom the editor* in Mobile Settings. The setting is per device.

## Gestures

| Gesture | Action |
|---|---|
| Swipe in from the **left edge** | Phone: files drawer. Wider screens: toggle the sidebar |
| Swipe in from the **right edge** | Phone: agents drawer. Wider screens: toggle the terminal |

Turn them off in Mobile Settings if they clash with your browser's back gesture.

## Mobile Settings (☰ → Mobile Settings)

These are saved per device, in the browser:

- **Show key bar:** only while the keyboard is open (default), always (for desktops with a touch screen), or hidden
- **Key rows:** one row per line, with keys separated by spaces (tokens below)
- **Key height**, **arrow cluster**, **hold-to-repeat**, **vibration**, **edge swipes**
- **Scrolling:** normal, fast and precise speed, and how far a flick rolls ([more](#scrolling))
- **Top bar buttons** (phones): what the top bar shows ([more](#top-bar))
- **Layout:** automatic by screen width (default), always phone, or always desktop
- **Updates:** the Thumbcode editor version, Check now, **Update**, **Update Thumbcode** (the newest push to GitHub), going back to the installed version, and a switch to update automatically when Thumbcode starts (also in the menu as **Updates…**)
- **Import:** bring settings and extensions over from code-server, VS Code, Cursor and others on the same machine (also in the menu as **Import…**)
- **About & uninstall:** versions and paths. On an installed copy, the button that removes Thumbcode is here (and only here, so it isn't tapped by accident)

### Key tokens

Any single character types itself (`{`, `$`, `=`…). Named keys:

| Group | Tokens |
|---|---|
| Keys | `esc tab enter bksp del space home end pgup pgdn up down left right f1`…`f12` |
| Modifiers | `ctrl alt shift cmd` |
| Editing | `undo redo copy cut paste selall selline selword indent outdent lineup linedown dupline comment format` |
| Navigation | `find replace palette files def rename fix suggest` |
| Panels | `term side save ctrlc` |
| Thumbcode | `menu kbd pad` |

Example layout for heavy coding:

```
esc tab ctrl shift save files palette comment format fix menu
kbd pad { } ( ) [ ] ; = < > / " ' _ - + * & | ! bksp enter
```

## Tips

- **Rotate to landscape** for a wide editor. The bar adapts.
- **Pinch-zoom is disabled** so taps aren't misread. Use ☰ → Font +/− for the editor, or Settings → `window.zoomLevel` for the whole UI.
- **Long-press** in the editor selects a word; **⋯** in the bar opens Thumbcode's context menu.
- **Add to Home Screen** hides the browser bar and gives you more room.
