# Audio Visualiser

The audio visualiser renders frequency bars from a microphone or other audio input in real time.

## How It Works

The visualiser captures audio from one input device using the browser's Web Audio API. It needs:
1. The name of the audio device to listen to
2. Audio permission in the OBS Browser Source (`allowaudio=true` in the URL)

## Setup

### 1. Choose the Audio Device

Go to **Settings → Audio Visualiser** and pick your device from the **Audio Device** dropdown (for example "Stereo Mix", "CABLE Output", or your interface's output), then save.

This is saved as `device` in the shared Audio Visualiser settings in `config.js`:

```javascript
AudioVisualiser: {
    device: "Audience Mix (BEACN Mic)",  // Your audio capture device, exactly as the system names it
    ...
}
```

You can also choose the device in the OBS URL instead, with the `microphone` parameter. This is only used when no device is set in Settings:

```
http://127.0.0.1:31589?allowaudio=true&ENABLE_OBS_WEBSOCKET_DEBUG=1&microphone=Stereo%20Mix
```

> Set the device in **Settings**, not in the Properties panel. The Audio Device field in Properties only affects the editor preview.

<!-- SCREENSHOT: Settings Audio Visualiser tab showing device property -->
![Audio Device Selection](https://raw.githubusercontent.com/barkermn01/CanvasUI/main/docs/screenshots/audio-device-select.png)

### 2. OBS Browser Source

- Use the URL copied from the editor (click the server status in the toolbar, or **Settings → Server → 📋**). It already includes `allowaudio=true`, which grants audio access:
  ```
  http://127.0.0.1:31589?allowaudio=true&ENABLE_OBS_WEBSOCKET_DEBUG=1
  ```
- Width: 1920, Height: 1080 (or your resolution)
- The first time, you may need to grant audio access. Open the URL in a regular browser first and allow the microphone.

## Configuration

All of these are set in **Settings → Audio Visualiser** and shared by every visualiser on every scene. The Direction, Mirrored, Bar Width and Bar Spacing fields in the Properties panel only change the editor preview, not the overlay in OBS.

### Direction

```javascript
direction: "right-left"  // Bars fill from right to left
```

Options: `"left-right"`, `"right-left"`, `"top-down"`, `"bottom-up"`

### Mirrored

```javascript
mirrored: true  // Bars grow from center outward (both directions)
```

### Bar Sizing

```javascript
barWidth: 5,      // Width of each bar in pixels
barSpacing: 2     // Gap between bars in pixels
```

### Colors — Level Mode

Each bar is coloured based on its intensity:

```javascript
colors: {
    mode: "levels",
    level1: "#67136f",  // Low (0-25%)
    level2: "#5c3886",  // Medium-low (25-50%)
    level3: "#885ab4",  // Medium-high (50-75%)
    level4: "#885ab4"   // High (75-100%)
}
```

### Colors — Gradient Mode

Each bar gets a gradient fill along its length:

```javascript
colors: {
    mode: "gradient",
    gradient: {
        stops: [
            { position: 0, color: "#33ccff" },
            { position: 0.5, color: "#000030" },
            { position: 1, color: "#ff99cc" }
        ]
    }
}
```

Use the **Gradient Editor** in Settings → Audio Visualiser to design gradients visually.

<!-- SCREENSHOT: Gradient editor overlay with color stops and live preview bar -->
![Gradient Editor](https://raw.githubusercontent.com/barkermn01/CanvasUI/main/docs/screenshots/gradient-editor.png)

### Position and Size

Place and size the visualiser like any other module: drag it on the canvas, or type its X, Y, Width and Height in the Properties panel.

## Troubleshooting

### No bars showing
- Check the **Audio Device** in **Settings → Audio Visualiser** (or the `microphone` URL parameter) matches your audio device name exactly
- Make sure the OBS URL includes `allowaudio=true`
- Make sure microphone permission is granted
- Verify audio is actually playing through that device

### Bars not moving
- The selected audio device might not be receiving audio
- Try a different device (e.g. "Stereo Mix" or a virtual cable output)
- Check the browser console for `[AudioVisualiser]` log messages
