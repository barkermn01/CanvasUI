# Modules

CanvasUI is built around a modular system. Each module handles a specific overlay feature.

## Available Modules

| Module | Icon | Description | Multiple Instances |
|--------|------|-------------|-------------------|
| `alert` | 🔔 | Animated alert popups for follows, subs, raids, and custom events | Yes |
| `audiovisualiser` | 🎵 | Audio frequency visualisation bars | Yes |
| `bitcollector` | 💎 | Glass that fills with bits/kicks and bursts at threshold | Yes |
| `chat` | 💬 | Displays Twitch/YouTube chat messages | No |
| `clock` | 🕐 | Displays current time, date, or stream uptime | Yes |
| `countdown` | ⏱️ | Configurable countdown timer with end state | Yes |
| `emote` | 😀 | Bouncing emotes from chat | No |
| `eventticker` | 📜 | Scrolling ticker of recent stream events | Yes |
| `gamepadbuttons` | 🔘 | Displays a single controller button with idle/active images | Yes |
| `gamepaddpad` | ✚ | Displays D-pad directional input from a controller | Yes |
| `goalbar` | 📊 | Progress bar toward a configurable target (subs, bits, donations) | Yes |
| `hypetrain` | 🚂 | Displays hype train level and progress | Yes |
| `image` | 🖼️ | Static image overlay | Yes |
| `pngtuber` | 🎭 | Audio-reactive PNG avatar that switches poses based on voice | Yes |
| `poll` | 📋 | Displays active poll with live-updating vote bars | Yes |
| `shoutout` | 📢 | Displays a user profile card for shoutouts | Yes |
| `spritesheet` | 🎞️ | Animated spritesheet player for borders, frames, and effects | Yes |
| `steeringwheel` | 🎮 | Displays a rotating steering wheel driven by a gamepad axis | Yes |
| `video` | 🎬 | Video playback overlay | Yes |
| `viewercount` | 👁️ | Combined viewer count across Twitch and Kick | Yes |
| `webcam` | 📷 | Live webcam feed with optional chroma key | Yes |
| `scene` | — | Scene switching and transitions (system) | — |

## Installing Custom Modules

Custom modules can be installed via the Module Manager in **Settings → Modules**:

- **📦 Install Module** — install a signed `.cumod` package (or a legacy `.zip`). Every file is checked against the package's hashes, and the signature is verified.
- **📂 Open Modules Folder** — manually drop module folders in
- **🔄 Refresh Modules** — re-discover modules without restarting
- **🔑 Generate Key & Signing Request** — create a developer key to sign your own modules

Each module shows its verification status: **✓ Developer Name** (signed and intact), **Unverified** (no signature), **⚠️ Tampered**, or **🚫 Revoked** (disabled). Modules can also be hidden from the palette without uninstalling them using the visibility checkbox.

Custom modules travel with your setup when you export a project (**Settings → Project**), as long as they were installed from a `.cumod`.

See the [[Developer Guide]] for creating and packaging your own modules.

## Module Directory Structure

Each module lives in its own directory under `www/modules/`:

```
www/modules/
├── modules.json              # Master manifest: module name -> info.json path
├── global.info.json          # Schema for top-level config fields
├── scene.js                  # Scene system (not in a subdirectory)
├── .packages/                # Signed .cumod packages (built-in and installed modules)
├── chat/
│   ├── info.json             # Module metadata, properties and schema
│   └── chat.js               # Module entrypoint
├── webcam/
│   ├── info.json
│   ├── chromakey.js          # Dependency script (listed in info.json "scripts")
│   └── webcam.js
└── ...                       # One folder per module
```

## Module Loading

The overlay loads modules via `modules.json`, which maps every bundled module name to its `info.json` file (abbreviated below — the full manifest lists every module in the table above):

```json
{
    "chat": "chat/info.json",
    "emote": "emote/info.json",
    "audiovisualiser": "audiovisualiser/info.json",
    "webcam": "webcam/info.json",
    "...": "...",
    "scene": "scene.js"
}
```

The loader fetches each `info.json`, reads the `entrypoint` field, and loads the script. Modules listed directly as `.js` files (like `scene`) are loaded directly.

Only modules listed in `Config.Modules` are loaded. New installs enable every built-in module, and `scene` must stay last:

```javascript
Modules: ["chat", "emote", "audiovisualiser", "webcam", "image", "video", /* ... */ "scene"]
```

## info.json Format

Each module's `info.json` defines its metadata and settings schema:

```json
{
    "name": "chat",
    "displayName": "Chat",
    "icon": "💬",
    "type": "canvas",
    "configKey": "chat",
    "entrypoint": "chat.js",
    "editorClass": "CanvasChat",
    "hasSettings": true,
    "allowMultiple": false,
    "description": "Displays Twitch/YouTube chat messages",
    "gradient": { "from": "rgba(59, 130, 246, 0.08)", "to": "rgba(59, 130, 246, 0.25)" },
    "properties": { ... },
    "schema": { ... },
    "version": "1.5.1",
    "builtForVersion": "1.5.1"
}
```

| Field | Description |
|-------|-------------|
| `name` | Internal identifier (matches config key names) |
| `displayName` | Shown in the editor palette |
| `icon` | Emoji shown in palette and layer list |
| `type` | `"canvas"` — all modules render to canvas |
| `configKey` | Key in Config where this module's global settings live |
| `entrypoint` | JS filename to load (relative to module directory) |
| `editorClass` | Window property exposing `{ _main, _simulator }` for editor |
| `hasSettings` | Whether the module has a global settings tab |
| `allowMultiple` | Whether multiple instances can exist in a scene |
| `scripts` | Dependency scripts to load before entrypoint |
| `properties` | Per-instance property definitions for the Properties panel |
| `gradient` | Editor highlight colours for the module |
| `schema` | Global settings schema for the Settings panel |
| `version` | The module's version |
| `builtForVersion` | The CanvasUI version the module was built for |

## Scene System

The scene module controls draw order and module visibility. It:

1. Suppresses individual module draw calls
2. Iterates the active scene's `modules` object in order (first entry is drawn at the back)
3. Applies each instance's rotation and crop, then calls the module's `draw(ctx, settings, area)` inside that clip region
4. Skips instances with `visible: false`, and fades between scenes using the scene's `transition`

Scene module entries use `_type` to identify which module renders them:

```json
"chat_frame": {
    "_type": "image",
    "area": { "x": 2012, "y": 412, "width": 548, "height": 1028, "rotation": 0 },
    "crop": { "top": 0, "right": 0, "bottom": 0, "left": 0 },
    "settings": { "src": "/media/Layout Parts/ChatArea.png", "opacity": 1, "objectFit": "contain" }
}
```

When OBS switches scenes, Streamer.bot sends a `SceneChange` message and the scene module switches to the scene whose `obsScene` matches. See [[Streamerbot Setup]].

## Chat Module Features

Canvas-based chat renderer with full styling support:

- Twitch, YouTube and Kick messages
- BTTV and FFZ emote rendering (inline with text)
- Badge display
- Message removal/timeout handling
- Auto-hide with fade/slide animations
- Configurable styles: font, colours, gradients, text-shadow, drop-shadow, borders, border-radius
- `fit-content` width and right-alignment support
- localStorage persistence across page reloads

Chat's settings are shared by every chat box and live in **Settings → Chat**; see [[Configuration]].

## Module Settings Reference

Every module's per-instance settings, as shown in the Properties panel when you select it. Values are saved in that instance's `settings` in the scene.

### 🔔 Alert (`alert`)

Animated alert popups for follows, subs, raids, and custom events

Multiple instances per scene.

| Setting | Key | Type | Default |
|---------|-----|------|---------|
| Display Duration (s) | `duration` | slider 1–30 | `5` |
| Animation In | `animationIn` | one of: `fade`, `slide-down`, `slide-up`, `scale`, `none` | `scale` |
| Animation Out | `animationOut` | one of: `fade`, `slide-down`, `slide-up`, `scale`, `none` | `fade` |
| Animation Speed (s) | `animationSpeed` | slider 0.1–2 | `0.3` |
| Background Image | `backgroundImage` | image from Media |  |
| Alert Image | `defaultImage` | image from Media |  |
| Image X | `imageX` | number (min 0, max 2000) | `0` |
| Image Y | `imageY` | number (min 0, max 2000) | `12` |
| Image Max Height (%) | `imageMaxHeight` | slider 10–100 | `50` |
| Title X | `titleX` | number (min 0, max 2000) | `0` |
| Title Y | `titleY` | number (min 0, max 2000) | `0` |
| Title Align | `titleAlign` | one of: `left`, `center`, `right` | `center` |
| Title Font Size | `fontSize` | slider 12–72 | `24` |
| Font Family | `fontFamily` | text | `sans-serif` |
| Title Color | `textColor` | colour | `#ffffff` |
| Message X | `messageX` | number (min 0, max 2000) | `0` |
| Message Y | `messageY` | number (min 0, max 2000) | `0` |
| Message Align | `messageAlign` | one of: `left`, `center`, `right` | `center` |
| Message Font Size | `messageFontSize` | slider 10–48 | `18` |
| Message Color | `messageColor` | colour | `#cccccc` |
| Background Color | `backgroundColor` | colour | `#1a1a2e` |
| Border Color | `borderColor` | colour | `#f59e0b` |
| Border Width | `borderWidth` | slider 0–8 | `2` |
| Border Radius | `borderRadius` | slider 0–30 | `8` |

### 🎵 Audio Visualiser (`audiovisualiser`)

Audio frequency visualisation bars

Multiple instances per scene. Shared settings in **Settings → Audio Visualiser**. Those are the defaults; each visualiser can override the fields below (↺ resets a field to the Settings default).

| Setting | Key | Type | Default |
|---------|-----|------|---------|
| Audio Device | `device` | audio input device |  |
| Direction | `direction` | one of: `left-right`, `right-left`, `top-down`, `bottom-up` | `right-left` |
| Mirrored | `mirrored` | on/off | on |
| Bar Width | `barWidth` | number (min 1, max 50) | `5` |
| Bar Spacing | `barSpacing` | number (min 0, max 20) | `2` |

### 💎 Bit Collector (`bitcollector`)

Glass that fills with bits/kicks and bursts at threshold

Multiple instances per scene.

| Setting | Key | Type | Default |
|---------|-----|------|---------|
| Burst Threshold | `threshold` | number (min 1, max 100000) | `1000` |
| Fill Color | `fillColor` | colour | `#8b5cf6` |
| Glass Color | `glassColor` | colour | `#ffffff` |
| Burst Color | `burstColor` | colour | `#fbbf24` |
| Background Color | `backgroundColor` | colour | `#1f1f3a` |
| Show Amount | `showAmount` | on/off | on |
| Font Size | `fontSize` | slider 10–48 | `16` |
| Text Color | `textColor` | colour | `#ffffff` |
| Glass Thickness | `glassThickness` | slider 1–8 | `3` |
| Border Radius | `borderRadius` | slider 0–20 | `4` |

### 💬 Chat (`chat`)

Displays Twitch/YouTube chat messages

One per scene. Shared settings in **Settings → Chat**.

No per-instance settings; everything is in its Settings tab.

### 🕐 Clock (`clock`)

Displays current time, date, or stream uptime

Multiple instances per scene.

| Setting | Key | Type | Default |
|---------|-----|------|---------|
| Mode | `mode` | one of: `clock`, `date`, `datetime`, `uptime` | `clock` |
| 24-Hour Format | `format24h` | on/off | on |
| Show Seconds | `showSeconds` | on/off | on |
| Font Size | `fontSize` | slider 12–200 | `48` |
| Font Family | `fontFamily` | text | `monospace` |
| Color | `color` | colour | `#ffffff` |
| Alignment | `align` | one of: `left`, `center`, `right` | `center` |
| Stream Start (ISO) | `streamStartTime` | text |  |

### ⏱️ Countdown Timer (`countdown`)

Configurable countdown timer with end state

Multiple instances per scene.

| Setting | Key | Type | Default |
|---------|-----|------|---------|
| Minutes | `minutes` | number (min 0, max 999) | `5` |
| Seconds | `seconds` | number (min 0, max 59) | `0` |
| Auto Start | `autoStart` | on/off | off |
| End Text | `endText` | text | `LIVE!` |
| Font Size | `fontSize` | slider 12–200 | `64` |
| Font Family | `fontFamily` | text | `monospace` |
| Color | `color` | colour | `#ffffff` |
| End Color | `endColor` | colour | `#10b981` |
| Alignment | `align` | one of: `left`, `center`, `right` | `center` |

### 😀 Emotes (`emote`)

Bouncing emotes from chat

One per scene. Shared settings in **Settings → Emotes**.

No per-instance settings; everything is in its Settings tab.

### 📜 Event Ticker (`eventticker`)

Scrolling ticker of recent stream events

Multiple instances per scene.

| Setting | Key | Type | Default |
|---------|-----|------|---------|
| Scroll Speed | `speed` | slider 20–200 | `60` |
| Max Events | `maxEvents` | number (min 1, max 50) | `20` |
| Separator | `separator` | text | ` ★ ` |
| Font Size | `fontSize` | slider 10–48 | `18` |
| Font Family | `fontFamily` | text | `sans-serif` |
| Text Color | `color` | colour | `#ffffff` |
| Background | `backgroundColor` | colour | `rgba(0,0,0,0.5)` |
| Padding | `padding` | slider 0–20 | `4` |
| Border Radius | `borderRadius` | slider 0–20 | `0` |

### 🔘 Gamepad Button (`gamepadbuttons`)

Displays a single controller button with idle/active images

Multiple instances per scene.

| Setting | Key | Type | Default |
|---------|-----|------|---------|
| Controller | `gamepadIndex` | gamepad |  |
| Button | `buttonIndex` | gamepad button |  |
| Idle Image | `idleImage` | image from Media |  |
| Active Image | `activeImage` | image from Media |  |
| Inactive Color | `inactiveColor` | colour | `#333333` |
| Active Color | `activeColor` | colour | `#ff4488` |
| Border Color | `borderColor` | colour | `#888888` |
| Show Button Number | `showLabel` | on/off | on |

### ✚ Gamepad D-Pad (`gamepaddpad`)

Displays D-pad directional input from a controller

Multiple instances per scene.

| Setting | Key | Type | Default |
|---------|-----|------|---------|
| Controller | `gamepadIndex` | gamepad |  |
| D-Pad Input Mode | `inputMode` | one of: `buttons`, `axes` | `buttons` |
| Up Button Index | `upButton` | number (min 0, max 31) | `12` |
| Down Button Index | `downButton` | number (min 0, max 31) | `13` |
| Left Button Index | `leftButton` | number (min 0, max 31) | `14` |
| Right Button Index | `rightButton` | number (min 0, max 31) | `15` |
| Horizontal Axis Index | `horizontalAxis` | number (min 0, max 15) | `6` |
| Vertical Axis Index | `verticalAxis` | number (min 0, max 15) | `7` |
| Axis Threshold | `axisThreshold` | slider 0.1–1 | `0.5` |
| Up Idle Image | `upImage` | image from Media |  |
| Up Active Image | `upActiveImage` | image from Media |  |
| Down Idle Image | `downImage` | image from Media |  |
| Down Active Image | `downActiveImage` | image from Media |  |
| Left Idle Image | `leftImage` | image from Media |  |
| Left Active Image | `leftActiveImage` | image from Media |  |
| Right Idle Image | `rightImage` | image from Media |  |
| Right Active Image | `rightActiveImage` | image from Media |  |
| Center Image | `centerImage` | image from Media |  |
| Inactive Color | `inactiveColor` | colour | `#444444` |
| Active Color | `activeColor` | colour | `#22d3ee` |
| Border Color | `borderColor` | colour | `#666666` |

### 📊 Goal Bar (`goalbar`)

Progress bar toward a configurable target (subs, bits, donations)

Multiple instances per scene.

| Setting | Key | Type | Default |
|---------|-----|------|---------|
| Title | `title` | text | `Sub Goal` |
| Target | `target` | number (min 1, max 100000) | `100` |
| Starting Value | `current` | number (min 0, max 100000) | `0` |
| Text Position | `textPosition` | one of: `top`, `center`, `bottom` | `center` |
| Show Numbers | `showNumbers` | on/off | on |
| Show Percentage | `showPercentage` | on/off | off |
| Bar Color | `barColor` | colour | `#10b981` |
| Background Color | `backgroundColor` | colour | `#1f2937` |
| Text Color | `textColor` | colour | `#ffffff` |
| Font Size | `fontSize` | slider 10–48 | `16` |
| Border Radius | `borderRadius` | slider 0–20 | `6` |

### 🚂 Hype Train (`hypetrain`)

Displays hype train level and progress

Multiple instances per scene.

| Setting | Key | Type | Default |
|---------|-----|------|---------|
| Font Size | `fontSize` | slider 12–72 | `28` |
| Bar Color | `barColor` | colour | `#f43f5e` |
| Background | `backgroundColor` | colour | `#1f2937` |
| Text Color | `textColor` | colour | `#ffffff` |
| Hide When Inactive | `hideWhenInactive` | on/off | on |

### 🖼️ Image (`image`)

Static image overlay

Multiple instances per scene.

| Setting | Key | Type | Default |
|---------|-----|------|---------|
| Source | `src` | image from Media |  |
| Opacity | `opacity` | slider 0–1 | `1` |
| Fit Mode | `objectFit` | one of: `contain`, `cover`, `fill`, `none` | `contain` |

### 🎭 PNGTuber (`pngtuber`)

Audio-reactive PNG avatar that switches poses based on voice

Multiple instances per scene.

| Setting | Key | Type | Default |
|---------|-----|------|---------|
| Audio Device | `device` | audio input device |  |
| Volume Threshold | `threshold` | slider 0–255 | `30` |
| Hold Time (ms) | `holdTime` | number (min 0, max 2000) | `200` |
| Freq Min (Hz) | `frequencyMin` | number (min 20, max 2000) | `85` |
| Freq Max (Hz) | `frequencyMax` | number (min 20, max 2000) | `300` |
| Idle Image | `idleImage` | image from Media |  |
| Idle Blink Image | `idleBlinkImage` | image from Media |  |
| Active Image | `talkingImage` | image from Media |  |
| Active Blink Image | `talkingBlinkImage` | image from Media |  |
| Blink Interval (s) | `blinkInterval` | number (min 0, max 30) | `4` |
| Blink Duration (ms) | `blinkDuration` | number (min 50, max 1000) | `150` |
| Bounce on Talk | `bounce` | on/off | on |
| Bounce Pixels | `bounceAmount` | number (min 1, max 50) | `5` |

### 📋 Poll Display (`poll`)

Displays active poll with live-updating vote bars

Multiple instances per scene.

| Setting | Key | Type | Default |
|---------|-----|------|---------|
| Font Size | `fontSize` | slider 10–36 | `16` |
| Background Image | `backgroundImage` | image from Media |  |
| Bar Color | `barColor` | colour | `#06b6d4` |
| Background | `backgroundColor` | colour | `#1f2937` |
| Text Color | `textColor` | colour | `#ffffff` |
| Hide When No Poll | `hideWhenInactive` | on/off | on |
| Show Percentage | `showPercentage` | on/off | on |

### 📢 Shoutout Card (`shoutout`)

Displays a user profile card for shoutouts

Multiple instances per scene.

| Setting | Key | Type | Default |
|---------|-----|------|---------|
| Display Duration (s) | `duration` | slider 2–30 | `8` |
| Background Image | `backgroundImage` | image from Media |  |
| Background Color | `backgroundColor` | colour | `#1a1a2e` |
| Border Color | `borderColor` | colour | `#f97316` |
| Border Width | `borderWidth` | slider 0–8 | `3` |
| Border Radius | `borderRadius` | slider 0–30 | `10` |
| Avatar X | `avatarX` | number (min 0, max 2000) | `12` |
| Avatar Y | `avatarY` | number (min 0, max 2000) | `12` |
| Avatar Size | `avatarSize` | slider 20–300 | `80` |
| Round Avatar | `avatarRound` | on/off | on |
| Default Avatar | `defaultAvatar` | image from Media |  |
| Name X | `nameX` | number (min 0, max 2000) | `100` |
| Name Y | `nameY` | number (min 0, max 2000) | `30` |
| Name Font Size | `nameFontSize` | slider 10–72 | `24` |
| Name Color | `nameColor` | colour | `#f97316` |
| Game X | `gameX` | number (min 0, max 2000) | `100` |
| Game Y | `gameY` | number (min 0, max 2000) | `60` |
| Game Font Size | `gameFontSize` | slider 8–48 | `16` |
| Game Color | `gameColor` | colour | `#ffffff` |
| Game Prefix | `gamePrefix` | text | `Was last playing: ` |

### 🎞️ Spritesheet (`spritesheet`)

Animated spritesheet player for borders, frames, and effects

Multiple instances per scene.

| Setting | Key | Type | Default |
|---------|-----|------|---------|
| Spritesheet Image | `src` | image from Media |  |
| Frame Width (px) | `frameWidth` | number (min 1, max 4096) | `128` |
| Frame Height (px) | `frameHeight` | number (min 1, max 4096) | `128` |
| Frame Count | `frameCount` | number (min 1, max 1000) | `8` |
| FPS | `fps` | slider 1–60 | `12` |
| Loop | `loop` | on/off | on |
| Columns | `columns` | number (min 1, max 100) | `8` |
| Offset X (px) | `offsetX` | number (min 0, max 500) | `0` |
| Offset Y (px) | `offsetY` | number (min 0, max 500) | `0` |

### 🎮 Steering Wheel (`steeringwheel`)

Displays a rotating steering wheel driven by a gamepad axis

Multiple instances per scene.

| Setting | Key | Type | Default |
|---------|-----|------|---------|
| Controller | `gamepadIndex` | gamepad |  |
| Axis Index | `axisIndex` | number (min 0, max 15) | `0` |
| Max Rotation (°) | `maxRotation` | slider 45–900 | `450` |
| Rotation Offset (°) | `rotationOffset` | slider -180–180 | `0` |
| Invert Axis | `invertAxis` | on/off | off |
| Deadzone | `deadzone` | slider 0–0.5 | `0.02` |
| Wheel Image | `wheelImage` | image from Media |  |
| Wheel Color | `wheelColor` | colour | `#ffffff` |
| Wheel Thickness | `wheelThickness` | slider 2–20 | `6` |
| Show Axis Values | `showAxisDebug` | on/off | off |

### 🎬 Video (`video`)

Video playback overlay

Multiple instances per scene.

| Setting | Key | Type | Default |
|---------|-----|------|---------|
| Source | `src` | video from Media |  |
| Loop | `loop` | on/off | on |
| Muted | `muted` | on/off | on |
| Opacity | `opacity` | slider 0–1 | `1` |
| Fit Mode | `objectFit` | one of: `contain`, `cover`, `fill`, `none` | `contain` |

### 👁️ Viewer Count (`viewercount`)

Combined viewer count across Twitch and Kick

Multiple instances per scene.

| Setting | Key | Type | Default |
|---------|-----|------|---------|
| Display | `displayMode` | one of: `combined`, `separate`, `twitch-only`, `kick-only` | `combined` |
| Prefix Text | `prefix` | text | `👁️ ` |
| Font Size | `fontSize` | slider 12–120 | `32` |
| Font Family | `fontFamily` | text | `sans-serif` |
| Color | `color` | colour | `#ffffff` |
| Alignment | `align` | one of: `left`, `center`, `right` | `center` |

### 📷 Webcam (`webcam`)

Live webcam feed with optional chroma key

Multiple instances per scene.

| Setting | Key | Type | Default |
|---------|-----|------|---------|
| Camera Device | `device` | camera device |  |
| Mirror | `mirror` | on/off | off |
| Mask Shape | `mask` | one of: `none`, `circle`, `rounded` | `none` |
| Border Radius | `borderRadius` | text | `0` |
| Chroma Key | `chromaKey` | on/off | off |
| Key Color | `chromaKeyColor` | colour | `#00ff00` |
| Similarity | `chromaKeySimilarity` | slider 0–1 | `0.4` |
| Smoothness | `chromaKeySmoothness` | slider 0–1 | `0.08` |
| Spill Reduction | `chromaKeySpill` | slider 0–1 | `0.1` |

## Creating Custom Modules

See the [[Developer Guide]] for the full module creation walkthrough, including:
- The `{ _main, _simulator }` class pattern
- `editorRegister()` for editor preview and simulation
- The `properties` schema for per-instance settings
- Module packaging, signing and distribution

Quick start:

1. Create a directory: `www/modules/mymodule/`
2. Create `info.json` with metadata, properties, and schema
3. Create your JS entrypoint with the `window.MyModule = { _main, _simulator }` pattern
4. Add to `modules.json`: `"mymodule": "mymodule/info.json"`
5. Add `"mymodule"` to `Config.Modules`

Or install a packaged module with **Settings → Modules → 📦 Install Module**, which handles steps 4-5 automatically.
