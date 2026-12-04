# CanvasUI Stream Manager

A fully local stream overlay system — no cloud, no third-party dependencies. Design scenes in a desktop editor, serve them to OBS as a single browser source.

Uses Streamer.bot for real-time events (chat, emotes, scene switching). Renders everything to a single HTML5 canvas for minimal OBS memory usage.

![Editor Overview](docs/screenshots/editor-overview.png)

## Features

- **Visual Scene Editor** — Drag and drop modules, resize and position visually
- **Multi-Scene Support** — Different layouts for Gaming, Just Chatting, BRB, etc.
- **OBS Scene Switching** — Overlay layout changes when OBS switches scenes (via Streamer.bot)
- **Live Preview** — Simulate chat, emotes, audio visualiser, and webcam in the editor
- **Built-in Web Server** — Serves overlays directly to OBS, no separate setup
- **Live Reload** — Save in the editor, OBS updates instantly
- **Media Library** — Upload and manage images/videos, drag onto scenes
- **Modular Architecture** — Drop a folder into `www/modules/` to add custom modules
- **Canvas Rendering** — All modules render to a single canvas for consistent output
- **Per-Instance Settings** — Multiple webcams, images, videos, audio visualisers per scene
- **20+ Built-in Modules** — Chat, emotes, alerts, goal bar, hype train, polls, event ticker, timers, gamepad displays and more
- **Native Streamer.bot Events** — Modules react directly to Twitch and Kick events as well as custom actions
- **Project Import / Export** — Share a complete setup as one `.cuproj` file, checksum-verified on import
- **Signed Modules** — Install and distribute modules as signed `.cumod` packages
- **Rotate & Crop** — Rotate and crop any module on the canvas

## Quick Start

1. Download the latest installer from [Releases](../../releases)
2. Launch **CanvasUI Stream Manager**
3. In OBS, add a **Browser Source** and paste the URL copied from the editor toolbar (click the server status). Keep its `allowaudio=true&ENABLE_OBS_WEBSOCKET_DEBUG=1` parameters — OBS needs them for audio and WebSocket access
4. Design your scenes, hit Save — OBS updates live

## Sharing a Setup

Designers can build a complete overlay and hand it to a streamer as a single file:

1. **Settings → Project → Export Project** — saves config, media and custom modules as a `.cuproj`
2. The streamer opens **Settings → Project → Import Project** and picks the file
3. CanvasUI checks every file against the bundle's checksums, warns if the project is unsigned, and offers to back up the current setup before replacing it

**Reset to Blank** clears everything back to a fresh setup, so a designer can export one project and start the next. A backup is made automatically before every import and reset.

## Documentation

Full documentation is in the [Wiki](../../wiki):

- [Getting Started](../../wiki/Getting-Started)
- [Editor Guide](../../wiki/Editor-Guide)
- [Configuration](../../wiki/Configuration)
- [Modules](../../wiki/Modules)
- [Streamerbot Setup](../../wiki/Streamerbot-Setup)
- [Developer Guide](../../wiki/Developer-Guide)
- [Changelog](../../wiki/Changelog)

## For Developers

```bash
git clone https://github.com/barkermn01/CanvasUI.git
cd CanvasUI/editor
npm install
npm run dev
```

See the [Developer Guide](../../wiki/Developer-Guide) for module creation, schema system, and architecture details.

## Building the Installer

```bash
cd editor
npm run build
```

Output: `editor/dist/CanvasUI Setup x.x.x.xxx.exe`

## License

LGPL-3.0 — See [LICENSE](LICENSE) for details.

The core application is licensed under the GNU Lesser General Public License v3. Third-party modules that communicate through the public module API (`window.Modules`, `editorRegister`, `info.json` schema) are NOT considered derivative works and may use any license.
