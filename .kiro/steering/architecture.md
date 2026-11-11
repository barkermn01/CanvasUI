---
inclusion: auto
name: CanvasUI Architecture
description: Load when reasoning about how the editor, built-in server, overlay runtime, and OBS/Streamer.bot fit together, or when tracing config/scene/event data flow at design time or run time.
---

# Architecture

CanvasUI has three cooperating pieces: the **editor** (Electron), the **built-in server**
(inside the editor's main process), and the **overlay runtime** (`www/`, loaded by OBS).
Streamer.bot is an external process the overlay connects to directly.

## Processes and boundaries

```
┌────────────────────────── Electron editor ──────────────────────────┐
│  Main process (Node)                 Renderer (browser, isolated)    │
│  editor/src/main/                    editor/src/renderer/            │
│   main.js   ── ipcMain.handle ──►  window.api.* (preload.js)         │
│   server.js (http + ws)            components/*.js (UI + preview)    │
│   cumod.js  (sign/verify)                                            │
│   cuproj.js (project bundles)                                        │
│        │ serves www/ + ws                                            │
└────────┼─────────────────────────────────────────────────────────────┘
         │ http://127.0.0.1:31589
         ▼
┌──────────────── OBS Browser Source ───────────────┐      ┌───────────────┐
│  www/index.html → config.js → modules.js          │      │  Streamer.bot │
│   modules render to one <canvas>                  │◄────►│  WebSocket    │
│   lib/wsclient.js  ── Streamer.bot WS ────────────┼──────┤  :24585       │
│   lib/livereload.js ── editor WS (same port) ─────┤      └───────────────┘
└───────────────────────────────────────────────────┘
         ▲ ws config-reload / module-message / raw
         └── editor server.js broadcasts on save
```

Two distinct WebSockets reach the overlay:
- **Editor server WS** (`server.js`, same port as the HTTP server, default 31589): the
  editor pushes `config-reload`, `module-message`, and `raw` frames. `lib/livereload.js`
  consumes these (reload the page on save, or inject test messages for the WebSocket Admin
  panel).
- **Streamer.bot WS** (default 24585): `lib/wsclient.js` connects out to Streamer.bot for
  live chat/events. Unrelated to the editor server.

## Built-in server (`editor/src/main/server.js`)

- Static HTTP file server over the configured `webroot` (`./www` in dev, `resources/www`
  when packaged). MIME table covers html/js/css/json/images/video/fonts. Directory
  traversal is blocked by verifying the resolved path stays under the webroot.
- A `ws` `WebSocketServer` shares the same HTTP server. Tracks connected clients in a Set.
- `broadcastReload()` sends `{type:"config-reload"}`; `broadcastRaw(data)` sends arbitrary
  frames. Started/stopped via IPC (`server-start`/`server-stop`), auto-started by the
  renderer's `ServerPanel` on launch (pref `serverAutoStart`, default true).
- OBS URL shown/copied by the editor includes `?allowaudio=true`.

## Design-time data flow

1. On launch, `app.js` calls `window.api.autoLoadConfig()`. `main.js` reads the user's
   `www/config.js`, extracts the `const Config = {...}` object via regex + `new Function`,
   and returns it. `EditorState.loadConfig()` normalizes it into `scenes` + `globalConfig`.
2. The user edits scenes/modules in the renderer. All mutations go through `EditorState`,
   which notifies listeners (`canvas`, `layers`, `properties`, `history`, …).
3. Module previews/simulations run **in the renderer** by loading the same module
   entrypoint from the server and calling `editorRegister()` (see `editor-internals.md`
   and `module-system.md`).
4. On save (`quick-save` / `export-config`), `EditorState.buildConfig()` serializes back to
   `const Config = <json>` and writes the file; if the server is running, it broadcasts a
   reload so OBS refreshes.

### Config shape produced by the editor

`EditorState.buildConfig()` writes: `Name`, `CanvasWidth`, `CanvasHeight`, `StreamerBot`,
`ChannelName`, `TwitchID`, `Modules` (array; every used module type is auto-added and
`scene` is forced last), `Bots`, `DefaultScene`, per-module global blocks
(`AudioVisualiser`, `emote`, `chat`, `webcam`, …), and `Scenes`. Each scene has `obsScene`,
`transition {type,duration}`, and `modules{}` where every entry is
`{ _type, area{x,y,width,height[,rotation]}, [crop], [visible], [settings] }`.

## Project Import / Export / Reset data flow

The **Project** tab (`settings.js` `#renderProject`, a system tab after Modules) is the
renderer surface for bundling and restoring a whole overlay setup as a signed `.cuproj`
(format details in `project-bundles.md`). It is pure UI: buttons invoke `window.api.project*`
and render the returned result + `onProjectProgress` phase text; it shows **no** dialogs
itself.

```
Project tab (settings.js)
   │  window.api.projectExport / projectImport / projectReset / projectBackupNow
   ▼
preload.js  ── ipcRenderer.invoke('project-*') ──►  main.js handlers
   │                                                 cuproj.js (envelope + manifest + verify)
   │                                                 cumod.js  (all crypto, per-module verify)
   │   dialog.showMessageBox / showSaveDialog / showOpenDialog  (main process owns every dialog)
   │   backupCurrentProject → getBackupsDir()/backup-<ts>.cuproj (keep last 10)
   │   applyProject (staged swap: modules → media → config.js last) / resetToBlank
   ▼
on success: server.broadcastReload()  ── ws config-reload ──►  OBS overlay refreshes
            handler returns { success:true, reload:true }
   ▼
renderer reload: window.api.autoLoadConfig() → EditorState.loadConfig() + refresh palette
```

- All filesystem/crypto work and **all** confirm/replace/acknowledgement dialogs run in the
  **single** `project-import` / `project-reset` main-process handler (verify strictly precedes
  any mutation; the staging temp dir is removed in a `finally` on every exit path). This
  follows the existing `module-install` main-process dialog precedent.
- Paths resolve through the same platform-aware resolvers as everything else (`getConfigPath`,
  `getMediaDir`, `getModulesDir`, `getPackagesDir`, plus the new
  `getBackupsDir() = getUserWwwDir()/backups`). Built-in modules are never bundled or removed.
- After Import/Reset the renderer re-runs the **existing** `autoLoadConfig → loadConfig` load
  path and refreshes the module palette — no parallel reload mechanism is added — and the
  server broadcast refreshes any connected OBS overlay.

## Run-time data flow (overlay)

1. OBS loads `www/index.html`, which pulls the Streamer.bot client (CDN), then `config.js`
   (defines global `Config`), then `modules.js` (deferred).
2. `modules.js` → `ModuleManager.initialize()` fetches `/modules/modules.json`, then for
   each name in `Config.Modules` loads its `info.json`, loads any `scripts[]` deps, then
   loads the `entrypoint`. Each loaded module pushes an entry onto `window.Modules`.
   (`window.enabledModules` can narrow the set; default `'all'`.)
3. After all modules load, `window.initWebSocket()` (wsclient) connects to Streamer.bot.
4. A `requestAnimationFrame` loop clears the canvas and calls `updateAll(dt)` then
   `drawAll(ctx)` across `window.Modules` every frame.
5. `scene.js` wraps every other module: it **suppresses** their individual `draw()` and
   instead iterates the active scene's `modules` in object order (= z-order), applies
   rotation + crop clipping per entry, and calls each module's original
   `draw(ctx, settings, area)`. It also gates `update()` to modules present in the scene.

## Scene switching

- `scene.js` `SceneManager` reads `Config.Scenes` and `Config.DefaultScene`, restores the
  last active scene from `localStorage('activeScene')`.
- On a Streamer.bot custom message `{Type:"SceneChange", Scene, Transition}` it maps the
  OBS scene name to a CanvasUI scene (matching `scene.obsScene`, falling back to the scene
  key, then default) and runs the transition (fade overlay or none).
- Unknown scenes fall back to the default scene.

## Error handling & resilience

- `lib/showerror.js` renders a red on-screen error box; module message handlers are wrapped
  so one module's error does not break others.
- The Streamer.bot client reconnects (5 attempts, 5s interval). Live-reload reconnects
  every 3s. Missing modules in the manifest log a warning and are skipped.
