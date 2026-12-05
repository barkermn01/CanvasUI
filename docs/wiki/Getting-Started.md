# Getting Started

## Installation

1. Download the latest release from the [Releases page](https://github.com/barkermn01/CanvasUI/releases)
   - **Windows**: `CanvasUI Setup <version>.exe`
   - **macOS**: `CanvasUI-<version>-mac-arm64.dmg` (Apple Silicon) or `CanvasUI-<version>-mac-x64.dmg` (Intel)
   - **Linux**: `CanvasUI-<version>-linux-<arch>.AppImage` or `.deb`
2. Install and launch **CanvasUI Stream Manager**

> **macOS:** the app isn't notarised yet, so the first time you open it, right-click the app and choose **Open**, or allow it in **System Settings → Privacy & Security → Open Anyway**.

## First Launch

When you first open the app:

<!-- SCREENSHOT: Fresh install showing the editor with default empty scene and server running -->
![First Launch](https://raw.githubusercontent.com/barkermn01/CanvasUI/main/docs/screenshots/first-launch.png)

1. The web server starts automatically (green dot in the toolbar)
2. You start with a single empty **Default** scene, with every built-in module available in the **Modules** panel
3. The app is ready to serve overlays to OBS

## Adding to OBS

1. Click the server status in the toolbar (the green dot and address) to copy the overlay URL. It's also shown, with a 📋 copy button, in **Settings → Server**.
2. In OBS, add a new **Browser Source**
3. Paste the URL. It looks like this:
   ```
   http://127.0.0.1:31589?allowaudio=true&ENABLE_OBS_WEBSOCKET_DEBUG=1
   ```
   Keep both parameters: `allowaudio=true` lets the audio visualiser and PNGTuber use audio, and `ENABLE_OBS_WEBSOCKET_DEBUG=1` lets the overlay's WebSocket connections through OBS.
4. Set width to `1920` and height to `1080` (or your stream resolution)
5. Check "Control audio via OBS" if using the audio visualiser

### Audio Visualiser Setup

The audio visualiser listens to one audio input device. See [[Audio Visualiser]] for how to choose it and set it up.

<!-- SCREENSHOT: Settings Audio Visualiser tab showing device property -->
![Audio Visualiser Settings](https://raw.githubusercontent.com/barkermn01/CanvasUI/main/docs/screenshots/audio-device-select.png)

## Setting Up Your Channel

1. Click ⚙️ **Settings** in the toolbar
2. Go to the **General** tab
3. Enter your **Channel Name** and **Twitch ID**
4. Go to the **Streamer.bot** tab and set your WebSocket port (default: 24585)
5. Go to the **Bots** tab and add any bot usernames you want hidden from chat

## Using a Setup Someone Else Made

If a designer sent you a `.cuproj` project file, open **Settings → Project → Import Project** and pick the file. CanvasUI checks every file in it, warns you if the project is unsigned, and offers to export a backup of your current setup before replacing it. See "Projects: Import, Export and Reset" in the [[Editor Guide]].

## Next Steps

- [[Editor Guide]] — Learn how to design scenes
- [[Streamerbot Setup]] — Connect chat, emotes and scene switching
- [[Audio Visualiser]] — Configure the visualiser
