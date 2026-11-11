# Implementation Plan — Project Import / Export / Reset (`.cuproj`)

This plan implements the USER-APPROVED design in `.agents/tasks/design.md` against the
worktree `d:\StreamStuff\Software\CanvasUI\.worktrees\project-import-export`. All paths are
relative to that worktree root. It sequences the work by dependency; every item leaves the
code buildable and runnable (`cd editor && npm run dev`). The signing trust model (DP-1),
bundled-module policy (DP-2), backup model (DP-3), authoritative built-in list (DP-4),
export scope (DP-5), blank-slate content (DP-6), and dialog copy (DP-7) are implemented
exactly as the design pins them.

## Key codebase facts this plan is grounded in (verified by reading source)

- `cumod.js` exports the reusable crypto/manifest helpers: `createCumod`, `parseCumod`,
  `verifyCumod`, `verifyManifestFiles` (reads `file.hash`, returns `{valid, mismatches}`,
  does NOT throw), `loadCaPublicKey`, `loadCrl`, `isRevoked`, `ed25519Sign`,
  `ed25519Verify`, `ed25519PublicKeyFromHex`, `buildCertPayload`, `MAGIC`, `HEADER_OFFSET`
  math (`5+1+4=10`). `.cuproj` reuses all crypto from here; it only owns its own envelope.
- `main.js` already has the path resolvers (`getWwwDir`, `getUserWwwDir`, `getModulesDir`,
  `getMediaDir`, `getConfigPath`, `getPackagesDir`, `getModulesManifestPath`), `getAllFiles`,
  `hashFile`, `APP_VERSION`, and `const AdmZip`/`crypto`/`cumod` requires.
- **`BUILT_IN_MODULES` ALREADY EXISTS** in `main.js` (`const BUILT_IN_MODULES =
  getBuiltInModules();`, ~line 226), derived from `modules.json` KEYS. It is consumed by
  `module-uninstall` and the `builtIn` flag in `module-list-installed`. The design's DP-4
  wants it derived from the shipped **folder set** instead. This is a **collision, not a new
  const**: resolve by REDEFINING the existing `BUILT_IN_MODULES` to the folder-set derivation
  (a superset-equivalent that is strictly safer), keeping `getBuiltInModules()` in place.
- The shipped `www/modules/` folder set on disk is exactly 21 directories (alert,
  audiovisualiser, bitcollector, chat, clock, countdown, emote, eventticker, gamepadbuttons,
  gamepaddpad, goalbar, hypetrain, image, pngtuber, poll, shoutout, spritesheet,
  steeringwheel, video, viewercount, webcam). There is **no** `testmod` folder and **no**
  `scene` folder (scene is the top-level `scene.js`). This matches the DP-6 example exactly.
- `www/modules/modules.json` still carries a stale `"testmod": "testmod/info.json"` key even
  though the folder is gone. The folder-set `BUILT_IN_MODULES` (DP-4) correctly ignores it.
  See Assumption A below.
- Config loader regex in `main.js` (`auto-load-config`, `import-config`):
  `/const\s+Config\s*=\s*(\{[\s\S]*\})\s*;?\s*$/` (end-anchored). Writer form used by
  `export-config`/`quick-save` is `const Config  = ${JSON.stringify(...,4)}` (two spaces).
- `settings.js`: `#buildTabs()` has the `systemTabs` literal ending with
  `{ id: 'module-manager', label: 'Modules' }`; `#renderTab()` is a `switch(this.#activeTab)`
  with a `default:` that renders per-module schema tabs; `#renderModuleManager(container)` is
  the pattern to mirror; `#reloadModuleRegistry()` re-discovers modules + rebuilds palette.
- `configio.js` / `EditorState` reload path: `const r = await window.api.autoLoadConfig();
  if (r) EditorState.loadConfig(r.config);`. `buildConfig` writes scene entries as
  `{ area, _type }`; `loadConfig` reads `_type` (fallback: key minus `_\d+$`).
- `preload.js` uses `contextBridge.exposeInMainWorld('api', { ... })`; module handlers end
  the file at the Window Controls section (`window-close`) — the natural append point.
- `tools/test-chain.js` is the style to mirror: plain `node` script, `require`s
  `../editor/src/main/cumod.js`, generates CA+dev keys at runtime, `console.log`s steps,
  throws on failure. It never reads `tools/ca.key`.
- `editor/buildnumber.json` = `{ "build": 269 }`; `editor/package.json` `version` is read as
  `APP_VERSION` in `main.js`.

## Assumptions (gaps resolved, non-blocking)

- **A — stale `testmod` key in `modules.json`.** OS-7 keeps the sync/installer logic out of
  scope and the design does not ask to clean the key. The folder-set `BUILT_IN_MODULES`
  already ignores it, so it does not affect export/reset. This plan does NOT touch
  `modules.json`'s `testmod` key. Flagged, not fixed.
- **B — `.kiro` steering lives only in the main workspace**, not in this branch's tree (the
  worktree has no `.kiro`). The doc-update item writes the steering docs into the worktree at
  `.kiro/steering/` (new dir) so they are part of the feature branch diff; the equivalent
  files in the main workspace (`D:\StreamStuff\Software\CanvasUI\.kiro\steering\`) are the
  authoritative live copies and should be kept consistent when the branch merges.
- **C — "Sign with my developer key" toggle** in the Project tab is optional (DP-1 common
  path is unsigned). It reuses the existing `module-browse-key`/`module-browse-cert`
  handlers; default off → unsigned export. Implemented as a minimal toggle, not a new surface.

---

- [ ] 1. Create the `.cuproj` envelope + manifest + verify core as a pure, `require`-able
      module `editor/src/main/cuproj.js` that reuses `cumod.js` for every crypto step.
      Export: `createCuproj({ zipPath|zipBuffer, outPath, appVersion, buildNumber,
      signingOpts }) -> Promise<{path}>` (streamed prefix+pipe assembly for `zipPath`; a
      test-only `zipBuffer` path for small fixtures — explicitly NOT `cumod.createCumod`'s
      `Buffer.alloc` concat); `parseCuproj(buf) -> {header, zipBuffer}` (magic `CUPRJ`,
      version `1`, header-length bounds, same shape as `parseCumod`); `verifyCuproj(header,
      zipBuffer, caPublicKeyHex) -> {status:'verified'|'unverified'|'tampered'|'revoked'|
      'invalid', developer?, reason?}` (delegates all crypto to `cumod`: recompute zipHash →
      `tampered` on mismatch; no sig → `unverified`; no CA key but sig present → `unverified`
      "No CA public key available"; cert/sig checks via `buildCertPayload`/`ed25519Verify`/
      `ed25519PublicKeyFromHex`; CRL via `loadCrl`/`isRevoked` → `revoked`);
      `buildManifest({files, enabledModules, requiredModules, customModules, media, project,
      appVersion, buildNumber})` producing the exact schema in the design (field `hash`, not
      `sha256`; `files` sorted lexicographically by path; excludes `manifest.json` itself);
      `assertNoExtraFiles(extractDir, manifest) -> {valid, extras}` walking the extracted tree
      (forward-slash-normalized, zip-relative) and asserting the on-disk set equals
      `manifest.files[].path` ∪ `{manifest.json}`. `signingOpts` is optional (`null` ⇒
      unsigned) and accepts the identical `{mode:'key',privateKey,certificate}` /
      `{mode:'external',...}` shape `module-export` uses; it signs only `zipHash` via
      `cumod.ed25519Sign`. No Electron imports (so `tools/test-cuproj.js` can `require` it).
      Files: `editor/src/main/cuproj.js`
      Verify: `node -e "require('./editor/src/main/cuproj.js')"` from the worktree root loads
      without throwing; the full crypto round-trip is proven by item 7's script.

- [ ] 2. In `main.js`, resolve the `BUILT_IN_MODULES` collision and add `getBackupsDir()`.
      Redefine the existing `const BUILT_IN_MODULES` so it is derived from the shipped folder
      set under `getWwwDir()/modules` (`fs.readdirSync(..,{withFileTypes:true})`, directories
      only, excluding `.packages` and `scene`), NOT from `modules.json` keys; add a one-line
      comment pointing at `getBuiltInModules()` (left in place for the `builtIn` flag) and the
      stale `builtInNames` array in `getModulesDir()`, stating the shipped folder set is
      authoritative for this feature. Ensure it is computed where `getWwwDir()/modules` is
      populated (module require block runs after first-run sync in practice; if evaluation
      order is a risk, wrap it in a function and call at point of use in the project handlers).
      Add `getBackupsDir()` = `path.join(getUserWwwDir(), 'backups')`, created on demand.
      Files: `editor/src/main/main.js`
      Verify: `cd editor && npm run dev` launches with no main-process console error; the
      Modules settings tab still lists built-ins with correct `builtIn` flags and
      `module-uninstall` still refuses built-ins (regression check of the redefined const).

- [ ] 3. In `main.js`, add the Export core `packProject({destPath, signingOpts}) ->
      {success, path, warnings}`. Read `getConfigPath()`; parse config via the same loader
      regex; derive `requiredModules` as the de-duplicated union of every scene-referenced
      `_type` across `config.Scenes[*].modules[*]` (fallback: instance key minus `_\d+$`) and
      every `config.Modules` entry, each tagged `builtin`/`custom` against `BUILT_IN_MODULES`,
      with `"scene"` guaranteed present; walk `getMediaDir()` (full tree via `getAllFiles`);
      enumerate installed custom modules (dirs under `getModulesDir()` excluding `.packages`,
      not in `BUILT_IN_MODULES`, with a valid `info.json`) and collect each
      `getPackagesDir()/<name>.cumod` into the zip under `modules/<name>.cumod` — a custom
      module with no `.packages/*.cumod` is a BLOCKING error naming it (DP-5); a name that
      collides with a built-in is treated as built-in and adds a non-fatal warning (DP-4);
      build the manifest (`enabledModules`, `requiredModules`, `customModules`, `media`,
      `files` = hash of config.js + each media file + each `.cumod`); zip to an `os.tmpdir()`
      temp file; call `createCuproj` (streamed) with `appVersion`=`APP_VERSION`,
      `buildNumber` read from `editor/buildnumber.json`, and `signingOpts`; delete the temp
      zip in a `finally`. Emit phase `project-progress` events via `mainWindow.webContents.send`.
      Files: `editor/src/main/main.js`
      Verify: covered end-to-end by item 7 (`node tools/test-cuproj.js`) which exercises the
      pack path against a synthetic setup and asserts a valid, verifiable `.cuproj`.

- [ ] 4. In `main.js`, add `backupCurrentProject()`, `applyProject(stagingDir, manifest)`, and
      `resetToBlank()`. `backupCurrentProject()` calls `packProject` to
      `getBackupsDir()/backup-<YYYYMMDD-HHMMSS>.cuproj` and prunes to the newest 10
      (best-effort). `applyProject` implements the pinned staged-swap order (NF-2): install
      bundled custom `.cumod`s first (copy to `getPackagesDir()`, extract folder into
      `getModulesDir()/<name>`, rewrite `modules.json` once via tmp+rename), move live
      `media/` aside to `media.old-<ts>/` and move staged media in, remove now-orphaned custom
      module folders (+`.packages` entry +`modules.json` key), swap `config.js` LAST via
      tmp+rename; on failure attempt to restore `media.old-*` and return an error whose
      message prints the auto-backup `.cuproj` path; delete `media.old-*` on success; never
      touch built-ins. `resetToBlank()` copies `getWwwDir()/config.example.js` VERBATIM
      (`fs.copyFileSync`) to `getConfigPath()`, empties `getMediaDir()` (remove + recreate),
      removes every module dir not in `BUILT_IN_MODULES` (+`.packages/<name>.cumod`
      +`modules.json` key, rewrite once via tmp+rename, never remove a built-in or `scene`),
      and leaves `scene.js`/`config-validator.js`/`global.info.json` untouched.
      Files: `editor/src/main/main.js`
      Verify: covered by item 7 (reset blank-slate assertions) plus item 8's launch check for
      the live wiring; `cd editor && npm run dev` still launches cleanly.

- [ ] 5. In `main.js`, add the four `ipcMain.handle` channels. `project-export`: save dialog
      (`defaultPath` from project name or `project`, `.cuproj` extension enforced) →
      `packProject`. `project-import`: open dialog (filter `cuproj`) → read + `parseCuproj` +
      `verifyCuproj` against `cumod.loadCaPublicKey()` (`tampered`/`revoked` → return error,
      NO dialog, NO changes) → extract to `os.tmpdir()` staging → run BOTH
      `cumod.verifyManifestFiles` (inspect `.valid`, name mismatches) and `assertNoExtraFiles`
      → verify each bundled `.cumod` (`parseCumod`+`verifyCumod`; `tampered`/`revoked` → hard
      reject naming the module, DP-2) → dependency check of `manifest.requiredModules`
      (every `custom` present in `customModules[]`; every `builtin` incl. `scene` present in
      the importing app's `BUILT_IN_MODULES`; any missing built-in → hard reject before any
      mutation, naming the module + exporting/local versions) → if `unverified`, show the
      Step-1 authenticity-acknowledgement dialog, then the 3-button replace dialog (Cancel /
      Continue / Export Current); on Continue `backupCurrentProject()` (abort if it fails) then
      `applyProject`; on Export Current run `packProject` to a user-chosen path then proceed;
      `server.broadcastReload()`; return `{success, reload}` / `{cancelled}` / `{error}`;
      delete the staging temp dir in a `finally` on every exit path. `project-reset`: confirm
      dialog → on confirm `backupCurrentProject()` (abort reset if it fails) + `resetToBlank()`
      + `server.broadcastReload()`. `project-backup-now`: `backupCurrentProject()`. All dialogs
      use `dialog.showMessageBox(mainWindow, ...)` with the EXACT copy from item 6.
      Files: `editor/src/main/main.js`
      Verify: `cd editor && npm run dev` launches; invoking the handlers is exercised via the
      Project tab in item 8 (VR-2). No main-process errors on startup.

- [ ] 6. Add the five `window.api.project*` methods to `preload.js`: `projectExport`,
      `projectImport`, `projectReset`, `projectBackupNow` (all `ipcRenderer.invoke`) and
      `onProjectProgress` (`ipcRenderer.on('project-progress', cb)`), appended to the existing
      `exposeInMainWorld('api', {...})` object following the current pattern.
      Files: `editor/src/main/preload.js`
      Verify: `cd editor && npm run dev`; in DevTools console `typeof window.api.projectImport
      === 'function'` for all five.

- [ ] 7. Add the renderer Project tab in `settings.js`. Append
      `{ id: 'project', label: 'Project' }` to the `systemTabs` literal in `#buildTabs()`
      (after `module-manager`, before the `_divider`); add a `case 'project':` branch to
      `#renderTab()` (before `default:`) that calls a new `#renderProject(content)` private
      method mirroring `#renderModuleManager`. `#renderProject` sets `content.innerHTML` with
      four emoji-marked buttons (`📤 Export Project…`, `📥 Import Project…`, `💾 Backup Now`,
      `♻️ Reset to Blank…`), an optional "Sign with my developer key" toggle reusing
      `window.api.moduleBrowseKey`/`moduleBrowseCert` (default off → unsigned), and a status
      `<pre>` bound to `window.api.onProjectProgress`. Import handler inspects the result:
      `result.reload` → run the shared reload (`const r = await window.api.autoLoadConfig();
      if (r) EditorState.loadConfig(r.config);` then `#reloadModuleRegistry()`);
      `result.cancelled` → no-op; `result.error` → show in the status area. Reset and
      Backup Now likewise reload/refresh on success.
      Files: `editor/src/renderer/components/settings.js`
      Verify: `cd editor && npm run dev` → Settings → Project tab renders all four buttons and
      the status area with no console errors (VR-2 / AC-21).

- [ ] 8. Audit and rewrite `www/config.example.js` to the DP-6 blank slate: `Name:""`,
      `CanvasWidth:1920`, `CanvasHeight:1080`, `StreamerBot`/`ChannelName`/`TwitchID` kept,
      `Modules` = the full 21 built-in ids (lowercase folder names) + `"scene"` last,
      `DefaultScene:"Default"`, `Scenes` = a single empty `Default`
      (`{obsScene:"", transition:{type:"fade",duration:0.5}, modules:{}}`), `Bots` kept, keep
      `AudioVisualiser`/`emote`/`chat` global blocks verbatim, REMOVE the `webcam` and
      `pngtuber` global blocks. The file MUST end with `};` as the last non-whitespace content
      (no trailing statements) so the end-anchored loader regex matches.
      Files: `www/config.example.js`
      Verify: `node -e "const fs=require('fs');const c=fs.readFileSync('www/config.example.js','utf8');const m=c.match(/const\s+Config\s*=\s*(\{[\s\S]*\})\s*;?\s*$/);const o=new Function('return '+m[1])();if(!o.Scenes.Default||Object.keys(o.Scenes.Default.modules).length!==0)throw new Error('Default scene not empty');if(!o.Modules.includes('scene'))throw new Error('no scene');console.log('ok',o.Modules.length)"`
      from the worktree root prints `ok 22`.

- [ ] 9. Write the standalone round-trip verification script `tools/test-cuproj.js`
      (mirroring `tools/test-chain.js`: plain `node`, `console.log` steps, throw on failure,
      runtime temp CA+dev keys, NEVER reads `tools/ca.key`). It MUST: (1) build a fixture
      setup (temp `config.js`, temp `media/` with one small file, one signed `.cumod` via
      `cumod.createCumod` with a runtime temp cert); (2) pack to a `.cuproj` via `cuproj`'s
      pack path (signed with the temp dev key); (3) `parseCuproj`+`verifyCuproj` vs the temp
      CA pub → assert `verified`; (4) `cumod.verifyManifestFiles` over the extracted tree →
      assert valid; (5) `parseCumod`+`verifyCumod` the bundled module → assert `verified`;
      (6) flip one byte in an extracted media file → assert `verifyManifestFiles` reports that
      file and `.valid===false`; (7) add an unlisted extra file → assert `assertNoExtraFiles`
      rejects and names it; (8) flip one byte in the zip region of the `.cuproj` → assert
      `verifyCuproj` returns `tampered`; (9) strip the signature → assert `unverified`;
      (10) keep the signature but pass `caPublicKeyHex=null` → assert `unverified` with the
      "No CA public key" reason; (11) load the audited `config.example.js` via the exact
      loader regex + `new Function`, assert it parses, has a single empty `Default` scene, and
      `Modules` includes `scene`; (12) compute `[...BUILT_IN_MODULES,"scene"]` from the
      shipped `www/modules` folder set and assert it equals the example's `Modules`
      (order-insensitive except `"scene"` last); (13) build a fixture config referencing a
      builtin (`image`) and a custom (`mycoolwidget`), assert `requiredModules` is the correct
      tagged union and each `custom` has a bundled `.cumod`, then run the dependency check with
      a `BUILT_IN_MODULES` set that contains `image` (passes) and one missing it (rejects,
      naming `image` + version).
      Files: `tools/test-cuproj.js`
      Verify: `node tools/test-cuproj.js` from the worktree root exits 0 and prints all steps
      passing; it must throw (non-zero exit) if any assertion fails.

- [ ] 10. Confirm no feature file references the CA private seed. `tools/ca.key` must never be
      read, printed, logged, or bundled by any new/changed file.
      Files: (review only) `editor/src/main/cuproj.js`, `editor/src/main/main.js`,
      `editor/src/main/preload.js`, `editor/src/renderer/components/settings.js`,
      `tools/test-cuproj.js`
      Verify: `rg -n "ca\.key" editor/src tools/test-cuproj.js` (or
      `Select-String`) returns no matches (VR-5 / AC-17).

- [ ] 11. Update the `.kiro` steering docs to document the `.cuproj` format and the
      Project operations. Add a new steering doc describing the `.cuproj` bundle (envelope,
      manifest schema, two-tier integrity, Export/Import/Reset flows, backup model) and extend
      the signing-trust doc to note the `.cuproj` reuse of the Ed25519 chain and the
      unsigned-import `unverified` outcome; update the architecture doc's data-flow to mention
      the Project tab → main-process `project-*` handlers → config reload broadcast. Write
      these under the worktree `.kiro/steering/` (new dir — see Assumption B): a new
      `project-bundles.md`, and edits to `cumod-signing.md` and `architecture.md`.
      Files: `.kiro/steering/project-bundles.md` (new), `.kiro/steering/cumod-signing.md`,
      `.kiro/steering/architecture.md`
      Verify: the three docs exist in the worktree and describe the `.cuproj` envelope,
      manifest `hash` field, the two complementary file checks
      (`verifyManifestFiles`+`assertNoExtraFiles`), and the unsigned/`unverified` import
      outcome; no code claim contradicts the implemented `cuproj.js`/`main.js`.

## Final verification (whole feature)

- `node tools/test-cuproj.js` passes (items 1, 3, 4, 8, 9).
- `cd editor && npm run dev` launches; Settings → Project renders Export / Import / Reset /
  Backup with no console errors (items 2, 5, 6, 7).
- `config.example.js` parses and loads to a valid blank slate (items 8, 9 step 11).
- No reference to `ca.key` in any feature file (item 10).
