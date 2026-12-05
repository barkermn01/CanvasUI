# Editor Guide

## Layout Overview

<!-- SCREENSHOT: Full editor window with labels pointing to: toolbar, scene tabs, layers panel, canvas, modules panel, properties panel, media panel -->
![Editor Layout](https://raw.githubusercontent.com/barkermn01/CanvasUI/main/docs/screenshots/editor-overview.png)

The editor has these main areas:

- **Toolbar** (top) — 📂 Open, 💾 Save, ⚙️ Settings, ❓ Help, the project name, server controls and the **Canvas Settings** dropdown
- **Scene Tabs** (below toolbar) — Switch between scenes, add new ones
- **Left Sidebar** — Layers panel and Media library
- **Canvas** (center) — Visual workspace where you position modules
- **Right Sidebar** — Modules palette and Properties panel
- **Play/Stop Controls** (above canvas) — Preview animations

Panels can be pinned (📌) or hidden, and resized by dragging their edges. Click the project name in the toolbar to rename the project.

### Canvas Settings

The **Canvas Settings** dropdown in the toolbar sets:
- **Width / Height** — the overlay resolution (default 1920 × 1080)
- **Lock to Canvas** — keep modules inside the canvas while dragging and resizing
- **Show Labels** — show or hide module name labels on the canvas

## Working with Scenes

### Creating a Scene
Click the **+** button on the left of the scene tabs bar.

### Switching Scenes
Click a scene tab to switch to it. Each scene has its own module layout. Double-click a tab to rename it, or drag tabs to reorder them.

### Scene Settings
Click the canvas background (deselect all modules) to see Scene Settings in the Properties panel:
- **OBS Scene** — The OBS scene name that triggers this layout
- **Transition** — Fade or None
- **Duration** — Transition time in seconds

### Deleting a Scene
Click the **✕** on a scene tab (can't delete the default scene).

### Duplicating a Scene
Click the **⧉** button on the active scene tab to create a full copy of the scene with all its modules.

## Adding Modules

### From the Palette
Drag a module from the **Modules** panel (right sidebar) onto the canvas.

### From Media Library
Drag an image or video from the **Media** panel directly onto the canvas. It automatically creates the right module type and sets the source.

### From Your Computer
Drag image/video files from your file manager directly onto the canvas. They get uploaded to the media library and added as modules.

## Editing Modules

### Moving
Click and drag a module on the canvas to reposition it.

**Keyboard movement** (select a module first):
- **Arrow keys** — move 5px
- **Shift + Arrow** — move 20px
- **Alt + Arrow** — move 1px
- **Delete** — remove the selected module

### Resizing
Select a module, then drag the handles on its edges/corners.

### Rotating
Select a module and drag its rotate handle. Rotation snaps to 15° steps; hold **Shift** while dragging to rotate freely.

### Cropping
Right-click a module and choose **✂️ Crop Mode**, then drag the crop handles to trim its edges. Right-click again and choose **✂️ Exit Crop Mode** when you're done, or **↩️ Reset Crop** to remove the crop.

### Properties
Select a module to see its properties in the right sidebar:
- **ID** — Editable name for identifying the module
- **Position & Size** — X, Y, Width, Height (also editable by typing)
- **Module-specific settings** — Source file, opacity, fit mode, device, colours, etc.

### Module Settings
Modules with shared settings (chat, emotes, audio visualiser) also have a **⚙️ [Type] Settings** button in Properties. It opens that module's tab in Settings, where options apply to every instance of that module.

### Defaults and Overrides
When a field in Properties also exists in the module's Settings tab (for example the audio visualiser's device and bar options), Settings provides the **default**. A field using the default is shown in italics and follows Settings. Change it to **override** it for this instance only; a **↺** button appears next to the field, and pressing it goes back to the Settings default. Device dropdowns have a **Settings default** option that does the same.

## Layer Order

The **Layers** panel (left sidebar) shows all modules in the current scene:
- Top of list = rendered on top (highest z-index)
- Bottom of list = rendered behind

### Reordering
- **Drag and drop** layers to reorder
- Use **▲ ▼** buttons on hover
- **👁** button to toggle visibility (hidden modules stay in config but don't render)
- **🗑** button to delete

## Previewing

### Individual Modules
Select a module and click the **▶** play button (top-right of the module) to start its simulation.

### All at Once
Click **▶ Play All** above the canvas to start all simulations simultaneously. Click **⏹ Stop All** to reset.

### Chat Preview
The chat module simulates live messages when you click the **▶** play button. Test messages are auto-generated during simulation.

### WebSocket Admin
Click the **📡** button in the toolbar to open the WebSocket Admin panel. Send raw messages to connected overlay clients for testing chat, emotes, and scene changes.

<!-- SCREENSHOT: Editor with Play All active showing chat messages flowing, emotes bouncing, and visualiser animating -->
![Preview Mode](https://raw.githubusercontent.com/barkermn01/CanvasUI/main/docs/screenshots/preview-mode.png)

## Media Library

The **Media** panel (left sidebar) manages your uploaded files:

- **📁 Upload** — Browse for files to add
- **📂 New Folder** — Create subdirectories for organisation
- **Drag & Drop** — Drop files from your computer onto the panel
- **Click** a file to select it (when a module needs a source)
- **🗑** on hover to delete

Files are stored in the `media/` folder of your CanvasUI data and referenced as `/media/filename.ext` in the config.

## Settings

Click ⚙️ **Settings** in the toolbar. The tabs are:

- **General** — project name, channel name, Twitch ID and other top-level options
- **Server** — host, port, web root and auto-start for the built-in server, plus the OBS URL with a 📋 copy button
- **Streamer.bot** — WebSocket host, port and endpoint
- **Bots** — bot usernames to hide from chat
- **Modules** — the Module Manager: install, export, refresh and sign modules (see [[Developer Guide]])
- **Project** — export, import, back up and reset your whole setup (see below)
- One tab per module with shared settings (e.g. Chat, Emotes, Audio Visualiser)

## Projects: Import, Export and Reset

The **Project** tab in Settings lets you move a complete setup between machines, or hand it to someone else.

- **📤 Export Project** — saves your config, all media and your custom modules into one `.cuproj` file. Custom modules are included as their signed `.cumod` packages. Built-in modules aren't included, because every copy of CanvasUI already has them. Tick **Sign with my developer key** and pick your key and certificate if you want the project to show as verified.
- **📥 Import Project** — replaces your current setup with a `.cuproj` file. Before anything changes, CanvasUI checks every file against the project's checksums and rejects it if anything has been modified or added. If the project is unsigned you'll be asked to confirm. You'll then be prompted to **Export Current** (save a backup first), **Continue**, or **Cancel**.
- **💾 Backup Now** — saves a backup of your current setup straight away.
- **♻️ Reset to Blank** — after you confirm, removes all media and custom modules and restores a blank config: one empty Default scene, with every built-in module still available.

A `.cuproj` backup is also made automatically before every import and reset. The last 10 are kept in the `backups/` folder of your CanvasUI data, and they're never served to OBS.

## Saving

- **💾 Save** — Save to the current config file
- **Ctrl+S** — Keyboard shortcut for save
- When the server is running, saving automatically reloads all connected OBS browser sources

## Undo/Redo

- **Ctrl+Z** — Undo
- **Ctrl+Y** or **Ctrl+Shift+Z** — Redo
- Works for module moves, resizes, additions, deletions, and setting changes

## Other Shortcuts

- **F1** — Open the Help panel
