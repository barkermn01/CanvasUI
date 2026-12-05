# Configuration

Your setup is stored in `config.js` in your CanvasUI data folder (`www/config.js` when running from source). You can edit almost everything visually in the editor, and the file is plain JavaScript if you'd rather edit it by hand.

There are two kinds of settings:

- **Global settings** live in `config.js` and are edited in **Settings** (⚙️). They apply to the whole overlay, or to every instance of a module (for example, all chat boxes share one style).
- **Per-instance settings** belong to one module on one scene, such as a webcam's device or an image's source. They're edited in the **Properties** panel and saved inside that scene's entry in `Scenes`.

When a module has both, the Settings value is the **default** and an instance can **override** it. In the Properties panel, overridden fields show a **↺** button that resets them to the Settings default; fields without ↺ follow Settings. Only overrides are saved in the instance's `settings`.

A new install (and **Settings → Project → Reset to Blank**) starts from `config.example.js`: one empty `Default` scene with every built-in module enabled.

## Config Structure

```javascript
const Config = {
    Name: "My Stream",              // Project name (shown in the editor, default export filename)
    CanvasWidth: 1920,              // Overlay resolution
    CanvasHeight: 1080,
    StreamerBot: { ... },           // WebSocket connection
    ChannelName: "YourChannel",     // Twitch channel name
    TwitchID: "123456",             // Twitch user ID
    Modules: [...],                 // Which modules to load ("scene" must stay last)
    DefaultScene: "Default",        // Scene to show on startup
    Scenes: { ... },                // Scene definitions
    Bots: [...],                    // Bot usernames to hide from chat
    AudioVisualiser: { ... },       // Audio visualiser shared settings
    emote: { ... },                 // Emote animation settings
    chat: { ... }                   // Chat display settings
}
```

## StreamerBot

```javascript
StreamerBot: {
    host: "127.0.0.1",     // Streamer.bot WebSocket host
    port: 24585,           // Streamer.bot WebSocket port
    endpoint: "/"          // WebSocket endpoint
}
```

## Modules

Lists the modules the overlay loads. New installs enable every built-in module; adding a module to a scene in the editor also adds it here. `"scene"` must always be last.

```javascript
Modules: ["chat", "emote", "audiovisualiser", "webcam", "image", /* ... */ "scene"]
```

## Scenes

Each scene maps to an OBS scene and lists the module instances placed on it, in draw order (first is drawn at the back):

```javascript
Scenes: {
    "Gaming": {
        obsScene: "Gaming",                         // OBS scene name that switches to this layout
        transition: { type: "fade", duration: 0.5 },
        modules: {
            chat: {
                _type: "chat",
                area: { x: 0, y: 648, width: 576, height: 432 }
            },
            webcam_1: {
                _type: "webcam",
                area: { x: 1440, y: 700, width: 480, height: 360, rotation: 0 },
                crop: { top: 0, right: 0, bottom: 0, left: 0 },
                visible: true,
                settings: { device: "OBS Virtual Camera", mirror: true, mask: "rounded" }
            }
        }
    }
}
```

| Field | Description |
|-------|-------------|
| `_type` | Which module renders this instance |
| `area` | Position and size in pixels; `rotation` is in degrees |
| `crop` | Optional; pixels trimmed from each edge |
| `visible` | Optional; `false` keeps the instance in the config without drawing it |
| `settings` | The instance's per-instance settings (the fields shown in the Properties panel) |

See [[Modules]] for every module's per-instance settings.

## Audio Visualiser

Default settings for every audio visualiser, edited in **Settings → Audio Visualiser**. Each visualiser can override `device`, `direction`, `mirrored`, `barWidth` and `barSpacing` in the Properties panel; overrides are saved in that instance's `settings`, and anything it doesn't override comes from here.

```javascript
AudioVisualiser: {
    device: "Stereo Mix",          // Default audio input device (Settings → Audio Visualiser → Audio Device)
    direction: "right-left",       // "left-right", "right-left", "top-down", "bottom-up"
    mirrored: true,                // Bars grow from center outward
    barWidth: 5,                   // Pixel width of each bar
    barHeight: 5,                  // Used for vertical modes
    barSpacing: 2,                 // Gap between bars
    backgroundColor: "transparent",
    colors: {
        mode: "levels",            // "levels" or "gradient"
        // Level mode:
        level1: "#67136f",         // Low intensity
        level2: "#5c3886",
        level3: "#885ab4",
        level4: "#885ab4",         // High intensity
        // Gradient mode:
        gradient: {
            stops: [
                { position: 0, color: "#33ccff" },
                { position: 1, color: "#ff99cc" }
            ]
        }
    }
}
```

See the [[Audio Visualiser]] page for setup.

## Chat

```javascript
chat: {
    hideMessageStartingWith: ["!"],   // Hide messages starting with these (e.g. bot commands)
    ExtendedEmotesServices: {
        BTTV: true,                // BetterTTV emotes
        FFZ: true                  // FrankerFaceZ emotes
    },
    AutoHide: {
        enabled: false,            // Auto-hide messages after time
        time: 60,                  // Seconds before hiding
        animation: "slide",        // "slide" or "fade"
        direction: "left"          // Slide direction
    },
    ChatBoxes: {
        ShowBadges: true,
        BadgeSettings: { width: 24, height: 24 },
        UserColon: true,           // Show ":" after username
        NameOnNewLine: false,      // Username on separate line from message
        hideBots: true,            // Hide messages from names in Bots
        allowClipping: true,       // false = drop messages that don't fully fit
        NewMessages: "below",      // "below" or "above"
        position: "bottom",        // "top" or "bottom"
        animationType: "fade",     // How new messages appear
        messageStyle: {            // CSS for message text
            "overflow-wrap": "break-word"
        },
        style: {                   // CSS for message container
            "border-radius": "3px",
            "padding": "8px",
            "color": "white",
            "font-family": "Arial, sans-serif"
        }
    },
    RemovedMessage: {
        hideMessage: false,        // true = remove entirely, false = show text
        Text: "Message was removed",
        color: "#FFFFFF",
        italics: true,
        bold: true
    }
}
```

## Emotes

```javascript
emote: {
    AnimationTime: { Min: 10, Max: 20 },  // Seconds on screen
    Speed: { Min: 100, Max: 300 },         // Pixels per second
    RandomDirectionsFromStart: true         // Random initial direction
}
```

## Webcam, PNGTuber and Other Modules

Webcam, PNGTuber, image, video, alerts, timers, gamepad displays and the other modules are configured **per instance** in the Properties panel, so each instance can have its own device, images and style. Their settings are saved in that instance's `settings` inside `Scenes`, for example:

```javascript
webcam_1: {
    _type: "webcam",
    area: { x: 1440, y: 700, width: 480, height: 360 },
    settings: {
        device: "OBS Virtual Camera",  // Camera device name (blank = default)
        mirror: false,
        mask: "rounded",               // "none", "circle", "rounded"
        borderRadius: "16px",
        chromaKey: true,
        chromaKeyColor: "#00ff00",
        chromaKeySimilarity: 0.4,
        chromaKeySmoothness: 0.08,
        chromaKeySpill: 0.1
    }
}
```

See [[Modules]] for every module's settings.

## Type System

Module settings schemas are defined in each module's `info.json`: `properties` for per-instance settings and `schema` for global settings. The editor reads these to build the Properties panel and Settings tabs. The config file itself contains only values, no metadata.

See the [[Developer Guide]] for the `info.json` format.
