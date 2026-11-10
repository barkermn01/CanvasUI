# Requirements — Project Import / Export / Reset (`.cuproj`)

## Summary

CanvasUI needs a first-class way to move a complete overlay setup between machines and to
wipe a setup back to a blank slate. Today a designer assembles scenes, per-module settings,
media assets, and custom modules by hand, and there is no single artifact that captures all
of it; a streamer receiving a setup has to reproduce each piece manually (edit `config.js`,
copy `media/`, install each custom module `.cumod`).

This feature adds three operations, surfaced in a new **Project** section of the editor
Settings system:

- **Export** (designer): package the current setup into one signed, self-verifying
  `.cuproj` file.
- **Import** (streamer): take a `.cuproj`, verify it end to end, and *replace* the local
  setup with it — after an automatic backup and an explicit warning dialog.
- **Reset** (designer): return the app to a verified blank slate (default config, empty
  media, built-in modules only) — after an automatic backup and an explicit confirmation.

The feature reuses the existing Ed25519 `.cumod` signing chain (`editor/src/main/cumod.js`)
and the existing platform-aware path resolution in `editor/src/main/main.js`. It introduces
no new runtime dependencies beyond `adm-zip` and Node's built-in `crypto`, which are already
present.

A prerequisite sub-task is to **audit and update `www/config.example.js`** so that Reset
produces a correct, complete blank slate for the current config schema.

The locked decisions in the "Hard Requirements" section below are user-approved and are not
open for redesign. Items the design phase must still resolve are collected under "Open
Questions".

---

## User Stories

### Designer — Export
As a **designer**, I want to set up the whole app (scenes, module settings, media/asset
files, custom modules) and export it as a single shareable file, so that I can hand a
streamer an exact, working setup with no manual steps on their side.

### Designer — Reset
As a **designer**, I want to reset the app to a blank slate (default config, no media, no
custom modules) after exporting, so that I can start building a fresh setup without the
previous project's leftovers, without reinstalling the app.

### Streamer — Import
As a **streamer**, I want to import a designer's project file and have it become my active
setup automatically, so that I get the designer's exact scenes, settings, assets, and custom
modules without editing config or copying files by hand — and without silently losing my own
current setup.

---

## Hard Requirements (locked decisions — implement as stated)

These restate the user-approved decisions. They are requirements, not suggestions.

### HR-1 — Bundle format
- HR-1.1 The project bundle extension is **`.cuproj`**.
- HR-1.2 A `.cuproj` is a **zip archive** produced and read with `adm-zip` (already a
  dependency).
- HR-1.3 The zip contains exactly:
  - `config.js` — the current overlay config (same `const Config = {…}` text form the
    editor already writes).
  - the **full `media/` tree** (all user asset files and subdirectories).
  - for every **custom** (non-built-in) module in use: its **signed `.cumod`** file — not a
    loose module folder. The exporter packages/collects the `.cumod` form.
  - `manifest.json` (see HR-2).
- HR-1.4 **Built-in modules are never bundled.** Only custom (non-built-in) modules are
  included, and only as `.cumod`.

### HR-2 — Manifest
- HR-2.1 `manifest.json` MUST include, at minimum:
  - a **format/schema version** for the `.cuproj` format itself.
  - the **app semver** (from `editor/package.json` `version`) and **build number** (from
    `editor/buildnumber.json` `build`) captured at export time.
  - the **list of enabled modules** (the module set the exported config uses).
  - an **asset inventory** (the media files included).
  - a **SHA-256 checksum for every file in the bundle** (config.js, every media file, every
    bundled `.cumod`, and any other packaged file).
- HR-2.2 The whole `.cuproj` is **signed with the existing Ed25519 chain**, reusing
  `cumod.js` helpers, the same way `.cumod` files are signed (a signature over a hash of the
  packaged content, plus a certificate where available). The exact signed-content definition
  and the key/cert model are design decisions — see OQ-2.

### HR-3 — Import flow (verify, then replace, with backup + warning)
The import MUST perform these steps in order and abort on the first failure:
- HR-3.1 **Verify the bundle signature** using `cumod.js` verification helpers against the
  trust material defined by OQ-2.
- HR-3.2 **Verify every file's SHA-256** against the manifest. **Any** mismatch, missing
  file, or extra unlisted file is treated as tampering and **rejects the import** with a
  clear, specific error message naming the offending file.
- HR-3.3 **Verify each bundled `.cumod`'s own signature** via `cumod.js` (`parseCumod` +
  `verifyCumod`). The policy for `unverified`/`tampered`/`revoked` bundled modules is a
  design decision — see OQ-2 and OQ-7.
- HR-3.4 Only after HR-3.1–HR-3.3 pass, **create an automatic local backup** of the existing
  setup (config.js + media/ + custom modules) before any change is written. Backup format
  and location are a design decision — see OQ-4.
- HR-3.5 **Replace** the current setup with the bundle's contents — config.js, media/, and
  custom modules. This is a **replace, not a merge**: the resulting setup matches the bundle.
- HR-3.6 **Import confirmation dialog** shown before replacing MUST offer exactly three
  buttons: **Cancel**, **Continue**, **Export Current**.
  - **Cancel** aborts with no changes.
  - **Continue** proceeds with the backup + replace.
  - **Export Current** runs the Export flow on the *current* setup first, then proceeds with
    the import.
- HR-3.7 The dialog TEXT MUST tell the user that importing will **reset/replace their current
  setup** and that they **should export a backup first**. Exact copy is OQ-6.

### HR-4 — Reset (designer-side blank slate)
- HR-4.1 Reset returns the app to a blank slate:
  - `config.js` reset to the **`config.example.js` defaults**.
  - `media/` emptied.
  - **custom (non-built-in) modules removed**; built-in modules stay installed.
- HR-4.2 Reset MUST **auto-create a backup first** (same backup mechanism as HR-3.4).
- HR-4.3 Reset MUST be gated behind a **"please confirm" confirmation dialog** because it is
  destructive. Exact copy is OQ-6.
- HR-4.4 Prerequisite sub-task: **audit and bring `www/config.example.js` up to date** so
  that resetting to it yields a correct, complete blank slate for the **current** config
  schema. See the dedicated "config.example.js Audit" requirement (CA-*).

### HR-5 — UI & IPC wiring
- HR-5.1 Add a new **Project** section/tab in the editor Settings system. It hosts **Export**,
  **Import**, and **Reset**. The tab is added to the `systemTabs` list in
  `editor/src/renderer/components/settings.js` `#buildTabs()`, alongside General/Server/
  Streamer.bot/Bots/Modules.
- HR-5.2 All file/crypto/fs work runs in the **main process**. New IPC channels are added to
  `editor/src/main/main.js` via `ipcMain.handle(...)` and exposed on `window.api.*` through
  `editor/src/main/preload.js`, following the existing pattern (contextIsolation on,
  nodeIntegration off).
- HR-5.3 Config I/O integration (reloading the editor's in-memory config after an
  import/reset, saving, and triggering a live-reload broadcast) goes through the existing
  `configio.js` / `EditorState` / `server.broadcastReload()` paths rather than a parallel
  mechanism.

### HR-6 — Cross-platform path handling
- HR-6.1 Export, Import, and Reset MUST use the **existing path-resolution functions** in
  `main.js` (`getWwwDir`, `getUserWwwDir`, `getModulesDir`, `getMediaDir`, `getConfigPath`,
  `getPackagesDir`, `getModulesManifestPath`). They MUST NOT hardcode `www/`.
- HR-6.2 Behavior MUST be correct for all three layouts these functions already handle:
  Windows packaged (in-place `resources/www/`), macOS/Linux packaged
  (`app.getPath('userData')/www/`), and dev (repo `www/`).

### HR-7 — Signing / crypto reuse and secret safety
- HR-7.1 Signing and verification MUST reuse `cumod.js` (`createCumod`/`parseCumod`/
  `verifyCumod`/`verifyManifestFiles`/`ed25519*`/`buildCertPayload`/`loadCaPublicKey`/
  `loadCrl` and the resolution of bundled `ca.json`/`crl.json`). No parallel crypto
  implementation.
- HR-7.2 `tools/ca.key` (the CA private seed) MUST NEVER be read, printed, logged, bundled,
  or embedded by any code or test added for this feature. Reference it by name only. Built-in
  module packaging that needs the CA key stays in the existing `tools/` scripts.

### HR-8 — Definition of "custom vs built-in" module
- HR-8.1 The custom-vs-built-in distinction MUST be **derived from existing code**, not
  invented. The authoritative source is the set of keys in the app-shipped
  `modules.json` (as already read by `getBuiltInModules()` in `main.js`, and as used by
  `installer.nsh` to decide what is a custom module to back up). Any module present on disk /
  in the config whose name is not in that built-in set is **custom**.
- HR-8.2 The design MUST reconcile the existing inconsistency where `main.js` also contains a
  **hardcoded** `builtInNames` array inside `getModulesDir()` separate from
  `getBuiltInModules()`. The feature must rely on a single authoritative definition and note
  which one. See OQ-3.

---

## config.example.js Audit (prerequisite sub-task)

- CA-1 Audit `www/config.example.js` against the **current** config schema and update it so a
  reset to it is a correct, complete blank slate. Compare against:
  - `www/modules/global.info.json` (top-level fields: `Name`, `ChannelName`, `TwitchID`,
    `DefaultScene`, `Modules`, `Bots`, `StreamerBot`).
  - each bundled module's `info.json` `schema` / `configKey` (per-module global blocks).
  - the shape `main.js` and `configio.js` / `EditorState.buildConfig()` expect (e.g. `Name`,
    `CanvasWidth`, `CanvasHeight`, `DefaultScene`, `Modules` with `scene` last, `Scenes` map,
    `Bots`, per-module global blocks).
- CA-2 The audit MUST identify fields/blocks the live editor produces or expects that are
  **missing** from the current example (observed gaps include top-level `Name`,
  `CanvasWidth`/`CanvasHeight`, and global blocks for bundled modules that exist beyond the
  few currently present). The design lists the exact set to add/change; this requirements doc
  does not prescribe values.
- CA-3 "Blank slate" semantics (what a fresh example should contain — e.g. a single empty
  Default scene vs the current Gaming/JustChatting/BRB examples, and which modules are enabled
  by default) is a design decision; see OQ-8.
- CA-4 Round-trip safety: after Reset, loading the resulting `config.js` through the editor's
  normal auto-load path (`auto-load-config` → `EditorState.loadConfig`) MUST succeed and
  produce a valid, editable state with no parse errors.

---

## Dialog Copy Requirements

- DC-1 **Import confirmation dialog** (HR-3.6/HR-3.7): three buttons labelled exactly
  **Cancel**, **Continue**, **Export Current**. Body text MUST state that continuing will
  **reset/replace the current setup** and that the user **should export a backup first**.
- DC-2 **Reset confirmation dialog** (HR-4.3): MUST require an explicit "please confirm"
  acknowledgement before proceeding, and MUST state that it removes all media and custom
  modules and resets config to defaults, and that a backup is taken automatically.
- DC-3 Exact wording of both dialogs is an Open Question (OQ-6); the design must supply final
  copy. The button labels in DC-1 are fixed and not open.

---

## Non-Functional Requirements

- NF-1 **Large media handling.** Bundles may contain large media (videos, image sets).
  Packaging and extraction must work within `adm-zip`'s constraints without exhausting
  memory on reasonably large projects. The streaming-vs-in-memory approach and any size
  limits are a design decision — see OQ-5.
- NF-2 **Atomicity / recoverability.** A failed or interrupted Import or Reset must not leave
  the setup in a half-replaced state that the editor cannot load. Because an automatic backup
  is taken first (HR-3.4/HR-4.2), the user's prior setup must be recoverable. The exact
  staging strategy (e.g. stage-then-swap vs in-place with backup) is a design decision.
- NF-3 **No new runtime dependencies.** Use only `adm-zip`, `ws` (already present), and Node
  built-ins. No new npm packages.
- NF-4 **Conventions.** Follow project conventions: vanilla JS, 4-space indent, `#private`
  fields in renderer classes, the `window.api.*` → `ipcMain.handle` IPC pattern, emoji UI
  markers consistent with existing Settings tabs.
- NF-5 **Error visibility.** Verification/packaging failures surface to the user as clear,
  specific messages (which step failed, which file), consistent with how `module-install`
  reports integrity failures today. Failures are logged in the main process.

---

## Acceptance Criteria

Export
1. Exporting a configured setup produces a single `.cuproj` file selected via a save dialog.
2. The `.cuproj` is a valid zip containing `config.js`, the full `media/` tree, a `.cumod`
   for each custom module in use, and `manifest.json` — and contains **no** built-in module
   folders or files.
3. `manifest.json` contains the format version, app semver + build number, enabled-module
   list, asset inventory, and a SHA-256 for every file in the bundle.
4. The `.cuproj` is signed via `cumod.js` such that a matching importer can verify it.
5. Export reads all source paths through the existing `main.js` path-resolution functions and
   works in dev mode (and, by construction, in both packaged layouts).

Import
6. Importing a valid `.cuproj` first shows the three-button dialog (Cancel / Continue /
   Export Current) whose text warns that the current setup will be reset/replaced and that
   the user should export a backup first.
7. Choosing **Cancel** makes no changes to config.js, media/, or modules.
8. Choosing **Export Current** runs Export on the current setup, then proceeds with import.
9. Choosing **Continue** creates an automatic backup, then replaces config.js, media/, and
   custom modules so the active setup matches the bundle (replace, not merge).
10. Import rejects the bundle with a clear error if the bundle signature is invalid.
11. Import rejects the bundle with a clear error naming the file if **any** file's SHA-256
    does not match the manifest (tamper detection), and makes no changes to the live setup.
12. Import verifies each bundled `.cumod` via `cumod.js` and applies the agreed policy
    (OQ-7) for unverified/tampered/revoked modules.
13. After a successful import, the editor's in-memory config reflects the imported config
    (via the existing load path), and connected overlay clients receive a reload broadcast.

Reset
14. Reset shows a "please confirm" dialog and does nothing if the user declines.
15. On confirm, Reset creates an automatic backup, then sets config.js to the (audited)
    `config.example.js` defaults, empties `media/`, and removes all custom modules while
    leaving built-in modules installed and present in `modules.json`.
16. After reset, auto-loading the resulting config succeeds with no parse error and yields a
    valid editable editor state (CA-4).

Cross-cutting
17. No code or test added for this feature reads, prints, logs, or bundles `tools/ca.key`.
18. No new npm dependency is introduced.
19. A Project tab appears in Settings containing Export, Import, and Reset controls, wired
    through new `window.api.*` methods backed by `ipcMain.handle` channels.

Verification (see Verification Requirements for detail)
20. A runnable Node round-trip script (style of `tools/test-chain.js`) builds a `.cuproj`,
    verifies it, mutates a byte, and confirms verification/tamper detection — and passes.
21. The editor launches (`npm run dev`) with the new code present and the Project tab renders
    without console errors.
22. A `config.example.js` round-trip check confirms the reset-target config parses and loads.

---

## Verification Requirements

- VR-1 **Node round-trip script**, standalone and runnable with `node` (no test framework;
  mirror `tools/test-chain.js` structure — prints results, throws on failure). It MUST:
  - build a `.cuproj` from a synthetic setup (config + a media file + at least one signed
    `.cumod`),
  - verify the bundle signature and every manifest SHA-256 via `cumod.js`,
  - verify a bundled `.cumod` via `parseCumod`/`verifyCumod`,
  - include **negative cases**: a tampered file (byte flipped) and a tampered/absent bundle
    signature, asserting the importer logic rejects them,
  - exercise temp CA/dev keys generated at runtime (it MUST NOT read `tools/ca.key`).
- VR-2 **Editor-launch check:** confirm `npm run dev` starts and the Project tab renders
  Export/Import/Reset with no console errors (AC-21).
- VR-3 **config.example.js round-trip check:** confirm the audited `config.example.js` parses
  via the same `const Config = {…}` extraction `main.js` uses and loads through
  `EditorState.loadConfig` without error (AC-16/AC-22).
- VR-4 All `cumod.js` helpers are reused rather than reimplemented (AC-4, AC-11, AC-12).
- VR-5 A grep/review confirms no reference to `ca.key` anywhere in the feature's code or
  tests (AC-17).

---

## Open Questions (the design phase MUST resolve)

- OQ-1 **Exact manifest schema.** Concrete JSON shape and field names/types for
  `manifest.json`: the format-version field name and starting value; how app semver + build
  number are represented; the exact shape of the enabled-module list and asset inventory; and
  the exact structure of the per-file checksum list (path normalization, whether `.cumod`
  files and `manifest.json` itself are included in or excluded from the checksum set, and the
  canonical ordering used for signing).
- OQ-2 **Trust / signing model for designer self-exports.** What key signs a `.cuproj`, and
  what the importer verifies against. Options to decide between: (a) signing with a
  developer key + CA-issued developer cert (verifies against the bundled CA public key, like
  `.cumod`); (b) a bundled app/first-party key; (c) a self-signed designer key with a
  defined trust outcome. Critically: the **fallback when a designer has no developer
  certificate** — most designers won't. Likely outcome: unsigned/self-signed exports verify
  as `unverified` (integrity checked via SHA-256 but authorship not proven) and are still
  importable with a warning, mirroring `.cumod` `unverified` handling — but the design must
  state the chosen model explicitly, including what "verify the bundle signature" (HR-3.1)
  means for an unsigned export (integrity-only vs hard reject).
- OQ-3 **Authoritative built-in list.** Which single source defines built-in modules:
  reconcile `getBuiltInModules()` (reads shipped `modules.json`, authoritative) against the
  hardcoded `builtInNames` array in `getModulesDir()`. Decide whether to collapse to one
  source and how to handle a custom module whose name collides with a built-in.
- OQ-4 **Backup format and location.** Zip vs directory copy; where it is written
  (under userData? a `backups/` dir? timestamped?); retention/pruning policy; and whether the
  "Export Current" path and the automatic backup are the same artifact or distinct.
- OQ-5 **Large-media handling.** Streaming vs in-memory packaging/extraction given `adm-zip`'s
  API (it is largely buffer-based); any practical size cap; and behavior when media is very
  large (progress feedback, failure mode).
- OQ-6 **Exact dialog copy.** Final wording for the Import three-button dialog body (button
  labels are fixed by DC-1) and for the Reset "please confirm" dialog (DC-2), including any
  type-to-confirm requirement.
- OQ-7 **Bundled-module verification policy on import.** What happens when a bundled `.cumod`
  verifies as `unverified`, `tampered`, or `revoked`: hard reject the whole import, skip that
  module, or install with a warning — and how this interacts with the existing
  `module-install` behavior (which currently allows installing `tampered`/`unverified` after
  a warning).
- OQ-8 **Blank-slate definition for Reset / config.example.js content.** What the fresh
  example should actually contain (empty Default scene vs sample scenes; default enabled
  module set; default `CanvasWidth`/`CanvasHeight`; whether `Name` is blank or a placeholder)
  — i.e., the concrete values behind the CA-* audit.

---

## Out of Scope

- OS-1 Merging an imported project into an existing setup (import is replace-only by HR-3.5).
- OS-2 Changes to the `.cumod` binary format, the certificate payload/order, or the CA trust
  chain itself. The feature consumes `cumod.js` as-is; it may add a new signed-container
  pathway but must not alter the existing `.cumod` format or `buildCertPayload` contract.
- OS-3 A CA-signing workflow for designers (issuing designer certificates) beyond reusing the
  existing developer keygen/CSR/sign flow already in `tools/` and the Module Manager.
- OS-4 Partial/selective export or import (e.g., "just the scenes" or "just media").
- OS-5 Cloud sync, remote storage, or any network transport of `.cuproj` files.
- OS-6 Versioned migration of imported configs across incompatible app schema versions
  (manifest records the versions per HR-2.1, but automatic migration is not built here).
- OS-7 Modifying `installer.nsh`; its backup/restore behavior is referenced only as the
  authoritative notion of "user data" and "custom vs built-in", not changed.

---

## Assumptions

- A-1 "The full media tree" means everything under the resolved media dir (`getMediaDir()`),
  preserving subdirectory structure, excluding `.gitkeep` is not required (harmless to
  include).
- A-2 "Custom modules in use" for export means custom modules referenced by the exported
  config's module/scene set; if ambiguity exists (installed-but-unused custom modules), the
  design resolves whether to include all installed custom modules or only referenced ones —
  flagged under OQ-1's enabled-module list.
- A-3 The editor is the only surface for these operations; the overlay runtime (`www/`) and
  `tools/` CLI are not given new Import/Export/Reset entry points.
- A-4 Most designers will not hold a CA-issued certificate, so the common export is unsigned
  or self-signed; the integrity guarantee (SHA-256 manifest + bundle hash) is the baseline,
  and CA-verified authorship is a bonus path (confirmed under OQ-2).
