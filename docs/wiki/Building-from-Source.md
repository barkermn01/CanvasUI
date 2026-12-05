# Building from Source

## Prerequisites

- Node.js 22.12 or newer (recommended: 24 LTS, which the release builds use)
- npm
- Git
- Windows, macOS, or Linux

## Setup

```bash
git clone https://github.com/barkermn01/CanvasUI.git
cd CanvasUI/editor
npm install
```

All dependencies live in `editor/`. The repository root has no `package.json`.

`editor/.npmrc` sets `legacy-peer-deps=false` so installs match the release builds. If you have `legacy-peer-deps=true` in your user npm config, this keeps `package-lock.json` complete; otherwise `npm ci` on GitHub Actions fails with "package.json and package-lock.json are not in sync".

## Running in Dev Mode

```bash
cd editor
npm run dev
```

This:
- Opens the app with the window frame visible
- Opens DevTools (detached)
- Loads config from `../www/config.js`

`npm start` runs the app the way it ships (frameless, no DevTools).

## Building the Installer

```bash
cd editor
npm run build
```

This builds for the OS you're running on. To choose a target, run `node build.js --win`, `--mac` or `--linux`. macOS and Linux packages must be built on those systems (or by the release workflow below).

The build:
- Uses `BUILD_NUMBER` from the environment as the build number, or `0` if it isn't set (see Version Numbering)
- Converts `icon.png` to `.ico` (Windows only)
- Signs the built-in modules as `.cumod` packages with `tools/build-cumods.js` (needs `tools/ca.key`; without it the modules ship as Unverified)
- Copies `www/` (with an empty `media/`, and without `backups/`) and uses `config.example.js` as the shipped config, so no personal settings are included
- Packages with electron-builder (never publishes)
- Cleans up temporary build files

## Build Output

```
editor/dist/
├── CanvasUI Setup 1.5.1.0.exe                 # Windows NSIS installer
├── CanvasUI-1.5.1.0-mac-arm64.dmg             # macOS (Apple Silicon)
├── CanvasUI-1.5.1.0-mac-x64.dmg               # macOS (Intel)
├── CanvasUI-1.5.1.0-linux-<arch>.AppImage     # Linux
├── CanvasUI-1.5.1.0-linux-<arch>.deb          # Linux (Debian/Ubuntu)
└── win-unpacked/ (or mac-arm64/, linux-unpacked/) # Unpacked app, for testing without installing
```

You only get the files for the platform you built. Installers aren't code-signed; macOS builds are ad-hoc signed so they run on Apple Silicon.

## Release Builds (GitHub Actions)

`.github/workflows/release.yml` builds all three platforms on GitHub's Windows, macOS and Ubuntu runners.

- **Push a version tag** (e.g. `1.5.1`, `v1.5.1`, or `1.5.1-b2` for a pre-release) to build everything and create a **draft release** with all installers and `StreamerBot-Import.txt`. The tag must match `editor/package.json`'s version.
- The release title and notes come from that version's entry in `docs/wiki/Changelog.md` (`node tools/changelog-section.js 1.5.1` previews them). With no entry, the draft is created with empty notes.
- **Run it manually** from the Actions tab to just build and download the installers.
- The build number is the run number plus the `BUILD_NUMBER_OFFSET` repository variable, so the same tag rebuilt later gets a new build number.
- Built-in modules are signed with the CA key from the `CANVASUI_CA_KEY` repository secret. `tools/check-ca-key.js` stops the build if the key doesn't match `tools/ca.json`.

Review the draft release, then publish it.

## Version Numbering

Format: `MAJOR.MINOR.PATCH.BUILD`

- Major/Minor/Patch: Set in `editor/package.json`'s `version` field
- Build: set by the release workflow as its run number plus the `BUILD_NUMBER_OFFSET` repository variable (Settings → Secrets and variables → Actions → Variables). Every platform in a release gets the same number, and re-running a failed job keeps it.
- Local builds are build `0` unless you set one yourself, e.g. `BUILD_NUMBER=300 npm run build` (PowerShell: `$env:BUILD_NUMBER=300; npm run build`)

The build number is written into the packaged app's `package.json` as `buildNumber`, which is where the app reads it (for example, it's recorded in `.cuproj` exports).

## Admin Mode

The editor has an admin mode for editing the schema metadata that controls how the Settings tabs are generated.

1. Open Settings (⚙️)
2. Click **🔒 Admin** in the top-right
3. Each settings tab now shows JSON editors for its schema (`_type`, `_item_type`, `_labels`)

### Type Definitions

```javascript
_type: {
    propertyName: "string",           // Text input
    enabled: "bool",                  // Checkbox
    count: "number",                  // Number input
    color: "color",                   // Color picker
    device: "audioDevice",            // Audio device dropdown
    stops: "gradient",                // Gradient editor
    mode: { type: "select", options: ["a", "b"] }  // Dropdown
}
```

### Item Type Definitions

```javascript
_item_type: {
    subObject: "object",    // Renders sub-properties recursively
    styles: "css"           // CSS key-value pair editor
}
```

See the [[Developer Guide]] for the full schema reference.

## Tests

There's no unit-test framework. These scripts check the signing and project bundle code:

```bash
node tools/test-chain.js     # .cumod signing / certificate chain
node tools/test-cuproj.js    # .cuproj export/import/reset round trip and tamper checks
```

## Project Architecture

```
CanvasUI/
├── editor/
│   ├── src/
│   │   ├── main/
│   │   │   ├── main.js        # Electron main process, IPC handlers, path resolution
│   │   │   ├── preload.js     # Context bridge (API exposed to renderer)
│   │   │   ├── server.js      # Embedded HTTP + WebSocket server
│   │   │   ├── cumod.js       # .cumod module package format and Ed25519 signing
│   │   │   └── cuproj.js      # .cuproj project bundle format
│   │   └── renderer/
│   │       ├── index.html      # App shell
│   │       ├── styles/
│   │       │   └── editor.css  # All styles
│   │       └── components/
│   │           ├── app.js          # Bootstrap
│   │           ├── state.js        # Central state store
│   │           ├── prefs.js        # User preferences (localStorage)
│   │           ├── history.js      # Undo/redo
│   │           ├── simulator.js    # Module simulation/preview system
│   │           ├── canvas.js       # Canvas workspace: move, resize, rotate, crop
│   │           ├── sidebar.js      # Panel management
│   │           ├── layers.js       # Layer panel
│   │           ├── properties.js   # Properties panel (schema-driven)
│   │           ├── palette.js      # Module palette (drag source)
│   │           ├── mediapanel.js   # Media library
│   │           ├── scenes.js       # Scene tabs
│   │           ├── toolbar.js      # Canvas settings controls
│   │           ├── configio.js     # Open/Save/keyboard shortcuts
│   │           ├── settings.js     # Settings overlay, Module Manager, Project tab
│   │           ├── serverpanel.js  # Server controls
│   │           ├── colorpicker.js  # Custom color picker
│   │           ├── typerenderer.js # Auto-generated settings UI
│   │           └── help.js         # In-app help panel
│   ├── build.js                # Build script
│   ├── screenshot.js           # Automated screenshot capture
│   ├── electron-builder.json   # Packaging config (Win/Mac/Linux)
│   ├── .npmrc                  # Project npm settings
│   └── package.json
├── www/                        # The overlay served to OBS (modules, scene system, libs)
├── tools/                      # Module signing, CA tools, release helpers and tests
└── .github/workflows/          # Release builds and wiki sync
```
