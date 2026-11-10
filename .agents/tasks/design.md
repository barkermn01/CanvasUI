# Design — Project Import / Export / Reset (`.cuproj`)

## Overview

This feature adds a self-contained **project bundle** format, `.cuproj`, plus Export /
Import / Reset operations surfaced in a new **Project** tab of the editor Settings overlay.
A `.cuproj` captures a complete overlay setup — `config.js`, the full `media/` tree, and the
signed `.cumod` of every custom module in use — wrapped in a signed binary container that
reuses the exact Ed25519 trust chain and container shape already implemented for `.cumod` in
`editor/src/main/cumod.js`.

The design follows the project's established patterns rather than inventing new ones:

- The `.cuproj` binary container is produced by a new `createCuproj`/`parseCuproj`/
  `verifyCuproj` module (`editor/src/main/cuproj.js`) that is a thin, format-specific sibling
  of `cumod.js` and **reuses `cumod.js`'s Ed25519 primitives directly**
  (`ed25519Sign`, `ed25519Verify`, `buildCertPayload`, `loadCaPublicKey`, `loadCrl`,
  `isRevoked`). No crypto is reimplemented.
- All filesystem/crypto work lives in the main process behind `ipcMain.handle` channels,
  exposed on `window.api.*` through `preload.js`, exactly like the existing module-manager
  handlers.
- Every source/destination path is resolved through the existing platform-aware resolvers in
  `main.js` (`getWwwDir`, `getUserWwwDir`, `getModulesDir`, `getMediaDir`, `getConfigPath`,
  `getPackagesDir`, `getModulesManifestPath`). Nothing hardcodes `www/`.
- Config reload after Import/Reset goes through the existing `auto-load-config` →
  `EditorState.loadConfig` path and `server.broadcastReload()`.

The locked technology stack is: **Electron main-process Node**, **`adm-zip ^0.5.17`** for the
inner zip, **Node built-in `crypto`** (Ed25519) for signing, **vanilla JS** for the renderer
tab. No new runtime dependency is introduced. This stack is locked once this design is
approved.

---

## DECISION POINTS (require user confirmation before implementation)

These are the choices that change behavior the user cares about. Each has a **recommended
default** already baked into the rest of this document; confirming the defaults is enough.

### DP-1 — Signing trust model for designer self-exports *(most important)*

A `.cumod` is signed by a **developer key** whose public key sits in a **certificate signed
by the CA** (`tools/ca.key`), and the importer verifies the cert against the bundled CA
public key in `tools/ca.json`. A designer exporting a `.cuproj` almost never holds a
CA-issued developer certificate (per Assumption A-4), and the CA private key is never
available to the app (HR-7.2).

**Recommended model (baked into this design):** a `.cuproj` is signed with **whatever
signing material the designer already has in the Module Manager**, reusing the identical
`{mode:'key', privateKey, certificate}` / `{mode:'external', ...}` shape that
`module-export` already accepts, and the importer runs `cumod.verifyCuproj` which returns the
same four-state result as `.cumod`:

| Designer has… | Signature stored | Importer verdict | Import allowed? |
|---|---|---|---|
| CA-issued dev cert + key | Ed25519 sig over manifest hash + embedded cert | `verified` (shows developer name) | yes, silently |
| No cert (the common case) | **no signature** — manifest is still present and every file is SHA-256 checked | `unverified` (integrity proven, authorship not) | yes, after a one-line "unsigned project" note in the import dialog |
| Tampered bundle / bad cert | — | `tampered` | **no — hard reject** |
| Revoked dev key | — | `revoked` | **no — hard reject** |

This mirrors `.cumod` `unverified` handling exactly: **integrity is always enforced via
SHA-256; authorship is a bonus.** "Verify the bundle signature" (HR-3.1) therefore means
*"if a signature is present it must validate; if absent, integrity-only is acceptable and the
user is told the project is unsigned."* A present-but-cryptographically-invalid signature
(bad cert, bad sig over `zipHash`) is a **hard reject** (`tampered`).

**One deliberate edge, matching `verifyCumod` exactly (resolves review finding 5):** a
`.cuproj` that *does* carry a signature+certificate but is verified on a machine where
`cumod.loadCaPublicKey()` returns `null` (no `ca.json` found — possible in a stripped dev
checkout or a damaged install) is **not** hard-rejected. `verifyCumod` returns
`{ status: 'unverified', reason: 'No CA public key available for verification' }` in this
case, and `verifyCuproj` returns the same. The importer treats this as `unverified` (import
**allowed**) but surfaces a **distinct** warning line — *"This project is signed, but the CA
key is unavailable, so its author could not be verified"* — rather than the plain
"unsigned project" line. This is intentional and is **not** a fork of the trust model: it is
the identical behavior `.cumod` already has, so the two formats never diverge. The hard-reject
path applies only when a CA key **is** available and the signature/cert fails against it
(`tampered`/`revoked`).

- **What key signs a `.cuproj`:** the designer's developer Ed25519 key when they have one;
  otherwise nothing (unsigned, integrity-only).
- **What the importer checks against:** the bundled CA public key from `tools/ca.json` via
  `cumod.loadCaPublicKey()` — identical to `.cumod`. No new bundled app key is introduced.

**Rejected alternatives:**
- *(b) A bundled first-party app key that signs every export.* Rejected: it would require
  shipping a private key inside the app, which is trivially extractable and would make every
  export falsely appear "verified." It also forks the trust model away from `.cumod`.
- *(c) A self-signed designer key (self-issued cert).* Rejected: it produces a cert the CA
  never signed, so `verifyCumod` returns `tampered` ("Certificate not signed by trusted CA")
  — we would have to special-case it, diverging from the `.cumod` contract. Plain unsigned +
  SHA-256 integrity gives the same practical guarantee (no tamper) without faking a cert.

> **Confirm:** unsigned exports are importable as `unverified` (integrity-checked), signed
> exports verify against the bundled CA exactly like `.cumod`, and `tampered`/`revoked`
> bundle-level signatures hard-reject.

### DP-2 — Bundled-module verification policy on import (OQ-7)

Each bundled `.cumod` is independently verified with `parseCumod` + `verifyCumod`. The
**bundle-level** signature (DP-1) governs the whole archive; this is the **per-module** policy
once the archive is accepted:

**Recommended policy (stricter than today's Module Manager, intentionally):**

| Per-module `.cumod` verdict | Import behavior |
|---|---|
| `verified` / `unverified` | install the module normally |
| `tampered` | **hard-reject the entire import** — a tampered module is a corrupted bundle, name it in the error |
| `revoked` | **hard-reject the entire import** and name the module |

Rationale: the interactive Module Manager lets a human click "Install Anyway" for a single
`tampered`/`unverified` module (`module-install` in `main.js`). An import is a bulk, replace
operation where the user has already been warned once; silently installing a tampered or
revoked module into a fresh setup is worse than refusing. Because the SHA-256 manifest check
(HR-3.2) already guarantees the bundled `.cumod` bytes match what was packaged, a `tampered`
verdict here means the `.cumod` was already bad **at export time or was swapped before
re-zip** — a hard stop is correct.

> **Confirm:** `tampered`/`revoked` bundled modules abort the whole import (vs. skip-module).
> `unverified` custom modules import silently (they are the norm).

### DP-3 — Backup format & location (OQ-4)

**Recommended:** the automatic backup is a **`.cuproj` produced by the very same exporter**
(so backups are themselves valid, re-importable projects), written to a dedicated backups
directory resolved by a new helper:

```
getBackupsDir() === path.join(getUserWwwDir(), 'backups')      // on every platform
→  <resolved-www>/backups/backup-<YYYYMMDD-HHMMSS>.cuproj
```

`getBackupsDir()` is `path.join(getUserWwwDir(), 'backups')` on **all three layouts** (it
rides the same `getUserWwwDir()` base, so it always lands in the OS-writable location:
`resources/www/backups` on Windows packaged, `userData/www/backups` on macOS/Linux packaged,
and `www/backups` in dev). The directory is created on demand. It is a **sibling** of
`media/` and `modules/` inside the resolved `www`, not inside `media/`, so the media walk
(`getMediaDir()`) never sweeps backups into an export.

- **Retention:** keep the newest **10** auto-backups; prune older ones after each successful
  backup. (Pruning is best-effort; failure to prune never blocks the operation.)
- **"Export Current" vs the auto-backup are DISTINCT artifacts.** "Export Current" uses the
  normal save dialog (user picks location/name, it is theirs to keep). The auto-backup is
  silent, timestamped, and lives in `backups/`. Both call the same `packProject()` core.

> **Confirm:** backups are `.cuproj` files in `<www>/backups/`, timestamped, keep-last-10.

### DP-4 — Authoritative built-in list (OQ-3 / HR-8)

`main.js` has two definitions of "built-in": the authoritative `getBuiltInModules()` (reads
the app-shipped `www/modules/modules.json`, matching what `installer.nsh` uses) and a stale
hardcoded `builtInNames` array inside `getModulesDir()`.

**Recommended (revised per review finding 10):** built-in modules are derived from the **real
directories that exist under the app-shipped `getWwwDir()/modules`** on disk — not merely from
keys in a `modules.json`, which on the Windows in-place layout is a user-writable file and
could be polluted. Concretely:

```
BUILT_IN_MODULES = fs.readdirSync(path.join(getWwwDir(), 'modules'), { withFileTypes: true })
    .filter(e => e.isDirectory() && e.name !== '.packages')
    .map(e => e.name)
    .filter(n => n !== 'scene');     // scene is the system module, handled separately
```

This is the same information `getBuiltInModules()` intends to expose but sourced from the
shipped **folder set** rather than a JSON key list a user can edit. A module present under
`getModulesDir()` whose name is **not** in `BUILT_IN_MODULES` is **custom** and exportable.

**Identifier-collision note (NIT):** `BUILT_IN_MODULES` is a **new module-scoped `const` in
`main.js`**, not a reused name. Before adding it, implementation must confirm no existing
identifier named `BUILT_IN_MODULES` (or a clashing destructure) is already in `main.js`'s
scope — a `grep` in the file is sufficient. The existing authoritative function
`getBuiltInModules()` is a **different identifier** and is left in place (it still backs the
`builtIn` flag in `module-list-installed`); `BUILT_IN_MODULES` does not shadow or replace it.
To avoid a future contributor conflating the two, the `const` carries a one-line comment
pointing at `getBuiltInModules()` and the stale `builtInNames` array in `getModulesDir()`,
stating the shipped-folder set is authoritative for this feature. Because `BUILT_IN_MODULES`
is computed once from disk at the point of use (export/reset), it must be derived **after** the
first-run module sync has populated `getWwwDir()/modules`, so it reads the real shipped set.

**Windows in-place caveat (stated explicitly):** on Windows packaged, `getWwwDir()` ===
`getUserWwwDir()`, so the shipped modules folder and the user modules folder are the *same*
directory. A genuine custom module there is still correctly classified as custom because it is
not among the folders that shipped with the app — but the only way to tell "shipped" from
"user-added" on that single folder is the known built-in name set. The disk-folder rule above
still improves on the JSON-key rule because it cannot be fooled by a user editing
`modules.json` to add a fake key without a real folder. We also leave the authoritative
`getBuiltInModules()` in place for the `builtIn` flag in `module-list-installed` and add a
one-line comment on the stale `builtInNames` array in `getModulesDir()` noting the shipped
folder set is authoritative, to stop a future contributor "fixing" the wrong definition. We do
**not** refactor `getModulesDir()`'s array (out of scope).

**Name-collision rule (never silently drop a custom module):** if a module name appears both
as a shipped built-in folder and is wired into the user's config in a way that implies it is
custom, the exporter does **not** silently skip it. It treats the name as built-in (so it is
not bundled) **and emits a non-fatal warning** in the export result naming the module
("'X' matches a built-in module name and was not bundled; verify this is intentional"). This
prevents the "exact working setup" guarantee from being violated without the user knowing.

> **Confirm:** built-ins are the shipped folder set under `getWwwDir()/modules`; a name that
> collides with a built-in is treated as built-in **and surfaces a warning** rather than being
> silently dropped.

### DP-5 — "Modules in use" scope for export (OQ-1 / A-2)

**Recommended:** export **all installed custom modules** (every non-built-in module present
in the resolved modules dir that has a stored `.cumod` in `.packages/`), not only those
referenced by the current scenes. Rationale: a designer frequently installs a custom module,
removes it from the active scene while iterating, then re-adds it; "referenced only" would
silently drop it. The manifest's `enabledModules` list records the config's `Modules` array
separately, so a streamer still sees which are wired up. A custom module with **no** stored
`.cumod` in `.packages/` (e.g. hand-copied folder, legacy `.zip` install) **cannot be
exported losslessly** and triggers a blocking error naming the module (see Error Handling).

> **Confirm:** export includes all installed custom modules that have a `.packages/*.cumod`.

### DP-6 — Blank-slate content for Reset / `config.example.js` (OQ-8) — *user-revised*

**Revised blank slate (per user correction):** a single empty **`Default`** scene with **no
module instances placed on the canvas**, but with **every built-in module ENABLED** in the
config's `Modules` array (so the designer starts with the full palette available), plus the
system `scene` entry. `CanvasWidth/Height` = 1920/1080, `Name` = `""` (shows as "Unnamed"),
and global blocks **only** for the modules that actually have a global settings schema
(`chat`, `emote`, `AudioVisualiser`) plus `StreamerBot`/`Bots`. Enabling a module in `Modules`
does **not** require a global settings block — most built-ins have none. The current sample
scenes (Gaming/JustChatting/BRB) are **removed** — a reset gives a genuinely empty canvas, not
a demo.

**`Modules` is the full built-in set + `"scene"`, enumerated in the example.** The list is
**every built-in module name** (the shipped folder set under `getWwwDir()/modules`, matching
`BUILT_IN_MODULES` from DP-4) **plus `"scene"`** appended last. It uses the **module id ===
`modules.json` key === folder name** casing (lowercase, e.g. `audiovisualiser`, `chat`), which
is what `EditorState.loadConfig`/`buildConfig` and the palette expect.

**How this stays consistent (no runtime re-serialization):** `config.example.js` remains the
single source of truth and is **copied verbatim** on reset (finding 4 unchanged). The full
built-in `Modules` list is written **into the example file itself** as part of this feature's
config.example.js audit, so the verbatim copy already enables every built-in. Keeping that list
in step with the shipped folder set is a maintenance concern on the example — the same as any
other default it carries — and is guarded by a test rather than a runtime derivation: the
round-trip script asserts the example's `Modules` array equals `[...BUILT_IN_MODULES, "scene"]`
computed from the shipped folders at test time, so adding or removing a built-in without
updating the example fails the test (see Testability, VR/AC). This keeps the loader-safety
guarantee of a byte-for-byte copy while catching drift at build/test time, not at reset time.

> **Confirmed (user-revised):** reset target is one **empty** `Default` scene (no placed
> modules) with **all built-in modules enabled** in `Modules` (the full shipped folder set,
> enumerated in `config.example.js`) **+ `scene`**, 1920×1080, no demo scenes.

### DP-7 — Dialog copy (OQ-6)

Final copy is in the **Dialog Copy** section. The Reset dialog uses a **plain two-button
confirm** ("Cancel" / "Reset Everything") rather than a type-to-confirm text box, because the
operation is already backed up automatically and type-to-confirm is not used anywhere else in
this app. 

> **Confirm:** Reset is a two-button destructive confirm (no type-to-confirm), copy as shown.

---

## The `.cuproj` container format

A `.cuproj` reuses the `.cumod` binary envelope *shape* so the same reasoning and helpers
apply, with a distinct magic so the two can never be confused.

```
Magic:          "CUPRJ" (5 bytes, ascii)
Version:        1 (uint8)
Header length:  uint32LE (4 bytes)
Header JSON:    variable
Zip data:       rest of file  (adm-zip archive: config.js, media/**, modules/*.cumod, manifest.json)
```

Header JSON (mirrors `.cumod` header, same signing fields):

```json
{
  "format": "cuproj",
  "formatVersion": 1,
  "appVersion": "1.5.0",
  "buildNumber": 269,
  "zipHash": "<sha256 hex of the zip data>",
  "signature": "<hex Ed25519 sig over zipHash, optional>",
  "certificate": { /* developer cert JSON, optional — identical shape to .cumod */ }
}
```

**Why this exactly matches `.cumod` (confirmed against `cumod.js`):** in `cumod.js`,
`createCumod` signs `zipHash` (the SHA-256 of the zip) with `ed25519Sign`, and `verifyCumod`
(1) recomputes `zipHash` and compares, (2) if a signature+cert exist, verifies the cert
against the CA and the signature against `zipHash`, (3) checks the CRL. The `.cuproj` does the
same: **the signature attests the `zipHash`; the `zipHash` attests the whole zip; and the zip
contains `manifest.json` whose per-file SHA-256 list attests each extracted file.** This is
the identical two-tier integrity model (`header.zipHash` → zip; `manifest.files[].hash` →
individual files) that `verifyInstalledModule` already relies on. The manifest is therefore
*inside* the signed zip, so tampering with any manifest entry changes `zipHash` and is caught
at tier one; tampering with a file after extraction is caught at tier two.

`parseCuproj` validates magic, version, and header-length bounds exactly like `parseCumod`.
`verifyCuproj(header, zipBuffer, caPublicKeyHex)` returns
`{status:'verified'|'unverified'|'tampered'|'revoked'|'invalid', developer?, reason?}` using
`cumod`'s primitives — it is literally `verifyCumod`'s logic minus the module-specific header
fields. To avoid divergence, `cuproj.js` calls into `cumod.js` for every crypto step and only
owns the envelope read/write.

### manifest.json schema (resolves OQ-1)

Stored as `manifest.json` at the **root of the inner zip** (not at the `.cuproj` top level).

```json
{
  "format": "cuproj",
  "formatVersion": 1,
  "createdAt": "2026-05-20T01:24:54.174Z",
  "app": {
    "name": "CanvasUI Stream Manager",
    "version": "1.5.0",
    "buildNumber": 269
  },
  "project": {
    "name": "My Overlay",
    "defaultScene": "Default"
  },
  "enabledModules": ["chat", "emote", "audiovisualiser", "scene"],
  "requiredModules": [
    { "name": "chat",         "kind": "builtin" },
    { "name": "emote",        "kind": "builtin" },
    { "name": "mycoolwidget", "kind": "custom", "file": "modules/mycoolwidget.cumod" }
  ],
  "customModules": [
    { "name": "mycoolwidget", "version": "1.2.0", "file": "modules/mycoolwidget.cumod" }
  ],
  "media": [
    { "path": "media/logo.png", "bytes": 20481 },
    { "path": "media/intro.mp4", "bytes": 48213004 }
  ],
  "files": [
    { "path": "config.js",                   "hash": "<64-char lowercase hex sha256>" },
    { "path": "media/logo.png",              "hash": "<...>" },
    { "path": "media/intro.mp4",             "hash": "<...>" },
    { "path": "modules/mycoolwidget.cumod",  "hash": "<...>" }
  ]
}
```

The per-file checksum field is **`hash`** (64-char lowercase hex SHA-256) — the single,
canonical field name, chosen so `cumod.verifyManifestFiles(dir, manifest)` can be reused
**unchanged** (it reads `file.hash`, confirmed in `cumod.js`: `if (hash !== file.hash)`).
There is no `sha256` field anywhere in the schema.

Field decisions:

- **`format` / `formatVersion`** — the `.cuproj` schema version; starts at `1`. A future
  breaking change bumps it; the importer rejects an unknown `formatVersion` with a clear
  message (forward-incompatible, per OS-6 no auto-migration).
- **`app.version`** is `require('../../package.json').version` (already captured as
  `APP_VERSION` in `main.js`). **`app.buildNumber`** is read from
  `editor/buildnumber.json` `.build` at export time via a new tiny read in `cuproj.js`.
- **`enabledModules`** is the exported config's `Modules` array verbatim (includes `"scene"`).
- **`requiredModules`** is the **complete set of module types the project actually uses**, so
  the importer can fail fast on a missing dependency rather than import a config that points at
  a module the importing app does not have (the cross-version concern). It is the **union** of:
  (a) every module type **referenced by a scene** — i.e. the distinct module-type ids across
  all `Scenes[*].modules[*]` entries (derived from each entry's `_type`, matching how
  `EditorState.buildConfig`/`loadConfig` key module instances by type — see "Deriving used
  modules" below); plus (b) every entry in the config's top-level `Modules` (`enabledModules`).
  Each element is `{ name, kind }` where `name` is the module id (lowercase join key) and
  `kind` is `"builtin"` or `"custom"`. A `custom` entry also carries `file` (its zip path),
  mirroring `customModules`. `"scene"` is included with `kind:"builtin"`. This is the list the
  importer's **dependency check** (see Import flow) validates against what will exist after
  install: every `custom` required module must be present in `customModules[]` (and thus
  bundled), and every `builtin` required module must exist in the **importing app's**
  `BUILT_IN_MODULES`. If any `builtin` required module is absent in the importing app (e.g. a
  newer export using a built-in that an older install lacks), the import is **rejected before
  any mutation** with a message naming the missing module(s) and the exporting app version.
- **`customModules`** lists each bundled `.cumod`, its version (from its own header), and its
  path inside the zip. This is the authoritative "what custom modules to install" list. It is
  a subset of `requiredModules` (the `kind:"custom"` ones) that additionally records the
  packaged `version`; the two are built together and must agree on names.
- **`media`** is the asset inventory (path + byte size) for display/progress; it is a subset
  view of `files`, not a second source of truth.
- **`files`** is the **checksum set and the one authority for per-file tamper detection.**
  Each entry is `{ "path": <zip-relative>, "hash": <64-char lowercase hex sha256> }`. It
  includes **every file in the zip except `manifest.json` itself** — `config.js`, every media
  file, and every bundled `.cumod`. `manifest.json` cannot hash itself (chicken-and-egg); its
  own integrity is guaranteed by `header.zipHash` (tier one). Paths are **zip-relative,
  forward-slash normalized, no leading slash** (e.g. `media/sub/logo.png`), matching how
  `getAllFiles` already emits `base ? \`${base}/${entry.name}\`` with `/`.

- **Module id / join-key casing (resolves review finding 11):** `enabledModules[]` and
  `customModules[].name` always use the **module id === the module's `modules.json` key ===
  the on-disk folder name**, which in this project is **lowercase** (e.g. `audiovisualiser`,
  `chat`, `mycoolwidget`). This is the single join key the importer uses to (a) place the
  `.cumod` at `getPackagesDir()/<name>.cumod`, and (b) write the `modules.json` key
  `<name>: "<name>/info.json"`. It is distinct from the per-module **global config block**
  keys in `config.js` (e.g. `AudioVisualiser` — capitalized), which keep their own schema
  casing and are **not** module ids; they are never used as a join key.
- **Canonical ordering for signing:** `files` is sorted **lexicographically by `path`** before
  the manifest is serialized and zipped. Because the signature covers `zipHash` (bytes of the
  whole zip) and not the manifest JSON directly, ordering does not affect signature validity,
  but a stable order keeps bundles reproducible and diffs clean. (This matches the
  deterministic intent of `buildCertPayload`.)

### Inner zip layout

```
config.js
manifest.json
media/**                     (full tree from getMediaDir(), structure preserved)
modules/<name>.cumod         (one per installed custom module, copied from getPackagesDir())
```

Built-in modules, `.packages/` for built-ins, `scene.js`, `config-validator.js`,
`global.info.json`, and `modules.json` are **never** bundled (HR-1.4).

---

## Definition of custom vs built-in (resolves DP-4 / HR-8)

- **Built-in set** = the real directories under the **app-shipped** `getWwwDir()/modules`
  folder (excluding `.packages` and the system `scene`), enumerated from disk rather than from
  a user-editable `modules.json` key list (DP-4, review finding 10). This is the folder set
  `installer.nsh` treats as "shipped." Captured once as `BUILT_IN_MODULES` in `main.js`.
- **Custom module** = any directory under `getModulesDir()` (excluding `.packages`) whose name
  is not in `BUILT_IN_MODULES` and that has a valid `info.json`.
**Deriving the used-module set (for `requiredModules`):** the exporter reads the **config being
exported** (the same object `buildConfig` produces / `loadConfig` consumes) and collects module
types from two places:
1. **Scene references:** for every scene in `config.Scenes`, iterate `scene.modules` (an object
   keyed by instance id) and read each entry's **`_type`** field — this is the module **type
   id**, distinct from the instance id (e.g. instance `image_2` has `_type: "image"`).
   `buildConfig` writes exactly this `{area, _type, …}` shape, confirmed in editor-internals.
   Collect the distinct `_type` values. (If a legacy entry lacks `_type`, fall back to the
   instance id with any trailing `_<n>` suffix stripped, matching `loadConfig`'s legacy
   tolerance; this keeps old configs exportable.)
2. **Enabled list:** every name in `config.Modules` (`enabledModules`).
The union, de-duplicated, with `"scene"` guaranteed present, is `requiredModules`. Each name is
classified `custom` vs `builtin` using the **exporting** app's `BUILT_IN_MODULES` (a scene can
only reference modules installed on the exporting machine, so classification is unambiguous at
export time). The importer re-checks `builtin` names against **its own** `BUILT_IN_MODULES`.

- **Exportable custom module** = a custom module that also has `getPackagesDir()/<name>.cumod`
  (DP-5).

> Observed caveat: the app-shipped modules folder currently still contains `testmod` and the
> system `scene`. `scene` is excluded explicitly. `testmod` is a shipped folder, so it counts
> as built-in and is never bundled — harmless for this feature — until the separate cleanup
> the user already requested removes it.

---

## Cross-platform path handling (HR-6)

Every path comes from the existing resolvers. No new assumptions about layout:

| Need | Resolver |
|---|---|
| config.js source/target | `getConfigPath()` |
| media tree root | `getMediaDir()` |
| modules dir | `getModulesDir()` |
| stored `.cumod`s | `getPackagesDir()` |
| modules.json | `getModulesManifestPath()` |
| app-shipped built-ins | real folder set under `getWwwDir()/modules` (DP-4) |
| backups | **new** `getBackupsDir()` = `path.join(getUserWwwDir(), 'backups')` |

Because these already encode the three layouts (Windows packaged in-place `resources/www`,
macOS/Linux packaged `userData/www`, dev repo `www`), the feature is correct on all three by
construction (HR-6.2). `getBackupsDir()` follows the same `getUserWwwDir()` base, so backups
land in the writable location on every OS.

---

## Large-media handling (resolves OQ-5 / NF-1)

`adm-zip` is buffer-based: `zip.toBuffer()` builds the whole archive in memory, and
`zip.addLocalFile` reads each file fully. A single large video (hundreds of MB) therefore
risks a large transient allocation. The existing `module-export` already uses
`zip.addLocalFile` + `zip.toBuffer()`, so this is the established, accepted approach.

**Decision:** keep `adm-zip` (NF-3 forbids new deps — no `archiver`/streaming lib), and pin a
single, concrete assembly mechanism that does **not** reuse `createCumod`'s in-memory path
(resolves review finding 8):

- **`createCuproj` takes a `zipPath` (a file on disk), never a whole-archive buffer.** It
  explicitly does **not** reuse `createCumod`'s `Buffer.alloc(HEADER_OFFSET + header + zip)`
  concat path, which would materialize the entire archive in memory and defeat the purpose for
  a multi-hundred-MB project. The exact flow:
  1. `zip.writeZip(tmpZipPath)` — adm-zip writes the inner archive to a temp file.
  2. **Stream-hash** `tmpZipPath` with `crypto.createHash('sha256')` fed by a
     `fs.createReadStream` (constant memory) → this yields `header.zipHash`.
  3. Build the small header JSON (now that `zipHash` is known), compute `headerLen`.
  4. Open the output `.cuproj` as a `fs.createWriteStream`. `write` the fixed prefix
     `MAGIC + version(uint8) + uint32LE(headerLen) + header`, then **pipe**
     `fs.createReadStream(tmpZipPath)` into the same output stream (append the zip bytes).
     Resolve on the output stream's `finish` event.
  5. Delete `tmpZipPath` in a `finally`.
  This keeps peak memory at roughly one media file (adm-zip's per-entry compression), never
  the whole archive plus envelope.
- A `zipBuffer` option exists **only** for the round-trip test fixture (small inputs); production `packProject` always passes `zipPath`. `parseCuproj`/`verifyCuproj` read the file
  back fully for verification, which is acceptable for the test's small fixtures; the
  production importer streams where it can (see extraction below).
- **Extraction on import** uses `zip.extractAllTo(tempDir, true)` into an OS temp dir (same as
  `module-install`), then hashes each extracted file by streaming. adm-zip extraction writes
  files to disk directly, so extraction memory stays bounded per entry.
- **Practical cap:** a soft warning at **1 GB** total project size (sum of media bytes +
  modules). Above it, the export dialog warns "This project is large (X GB) and may take a
  while" but proceeds. No hard cap — a hard cap would silently block legitimate large video
  overlays.
- **Progress feedback:** export and import send `project-progress` events
  (`mainWindow.webContents.send`) at phase boundaries (packing media, signing, verifying,
  extracting, installing) so the Project tab can show a status line. Phase-level, not
  per-byte, to stay simple.

> Trade-off accepted: `adm-zip` is not a true streaming zip, so a pathologically huge single
> file (multi-GB) could still strain memory during that one entry's compression. This matches
> the existing `module-export` limitation and is acceptable given NF-3; the 1 GB warning sets
> expectations.

---

## Component / IPC architecture (HR-5)

### New main-process module: `editor/src/main/cuproj.js`

Owns the `.cuproj` envelope and the pack/unpack/verify core. Pure, no Electron dialog code
(so the verification round-trip script can `require` it directly, like `test-chain.js` does
with `cumod.js`). Exports:

- `createCuproj({ zipPath, outPath, appVersion, buildNumber, signingOpts }) → Promise<{ path }>`
  — stream-hashes `zipPath`, writes the envelope to `outPath` via the streamed prefix+pipe
  flow pinned in "Large-media handling"; signs `zipHash` reusing `cumod.ed25519Sign` when
  `signingOpts` is present. It explicitly does **not** use `createCumod`'s buffer-concat
  assembly. (A `zipBuffer` option is **test-only**, for small fixtures.)

  **`signingOpts` shape (clarification):** `signingOpts` is **optional**. When omitted or
  `null`, the export is **unsigned** (no `signature`/`certificate` in the header — the DP-1
  common path). When present, it is the **identical** discriminated shape that the existing
  `module-export` handler already accepts, so no new signing surface is invented:
  - `{ mode: 'key', privateKey: <hex|path>, certificate: <cert JSON> }` — sign in-process with
    the designer's Ed25519 private key; embed `certificate` in the header.
  - `{ mode: 'external', ... }` — the external-signer variant `module-export` already supports,
    passed through unchanged.
  `createCuproj` signs only the 32-byte `zipHash` (never file contents directly) via
  `cumod.ed25519Sign`, and copies `certificate` verbatim into the header. It performs **no**
  validation of the cert against the CA at sign time (that is the importer's job via
  `verifyCuproj`); it only requires that a `mode:'key'` opts object carry both `privateKey` and
  `certificate`, throwing a fatal "incomplete signing options" error otherwise.
- `parseCuproj(buf) → { header, zipBuffer }` — magic/version/header-length bounds checks,
  identical shape to `parseCumod`. Reads the file fully (acceptable for verification; the
  bundle has already been written to disk).
- `verifyCuproj(header, zipBuffer, caPublicKeyHex) → VerifyResult` — delegates all crypto to
  `cumod` (`buildCertPayload`, `ed25519Verify`, `ed25519PublicKeyFromHex`, `loadCrl`,
  `isRevoked`).
  **`VerifyResult` typedef (complete — closes the `'revoked'` gap):**
  `{ status: 'verified' | 'unverified' | 'tampered' | 'revoked' | 'invalid', developer?: string, reason?: string }`
  — the **same five-state** union `verifyCumod` returns, enumerated here in full so no status
  is implied-but-unlisted. `'revoked'` is produced when the signer's public key is found in the
  CRL (`cumod.isRevoked`) and, like `'tampered'`, is a **hard reject** at the bundle level.
  `developer` is set only on `'verified'`; `reason` is set on the non-`verified` states.
- `buildManifest({ files, enabledModules, requiredModules, customModules, media, project, appVersion, buildNumber })`
  — assembles the manifest object (including `requiredModules`, the used-module dependency set).
- `assertNoExtraFiles(extractDir, manifest)` — the **new** check that `cumod.js` does not
  provide (see below). Walks the extracted tree, collects every file path (zip-relative,
  forward-slash normalized), and asserts the set equals `manifest.files[].path` ∪
  `{manifest.json}`. Any file present on disk but absent from that set is an **extra unlisted
  file** → throws/returns a reject naming the offending path. Any manifest-listed path missing
  on disk is already caught by `verifyManifestFiles`. This closes HR-3.2 / AC-11's
  "extra unlisted file is tampering" requirement.

**Checksum verification reuses `cumod.verifyManifestFiles(dir, manifest)` verbatim** — it
iterates `manifest.files`, checks each exists, and compares SHA-256 against `file.hash`
(the field name the schema pins). It returns `{ valid, mismatches }` (it does **not** throw),
so the import orchestration must inspect `result.valid` and surface `result.mismatches`.

> **Two complementary checks, both required (resolves review findings 1 & 2):**
> `cumod.verifyManifestFiles` detects a *missing* or *modified* listed file but, by design,
> only iterates `manifest.files` — it **cannot** detect an *extra* file that was added to the
> zip and not listed in the manifest. `assertNoExtraFiles` is the second check that catches
> the extra-file case. Import runs **both**: first `verifyManifestFiles` (missing/modified),
> then `assertNoExtraFiles` (extra). Only if both pass does the bundle count as untampered.

### New main-process orchestration (in `main.js`, near the module handlers)

A small set of helpers plus IPC handlers:

- `packProject({ destPath, signingOpts }) → { success, path, warnings }` — the Export core.
  Collects config.js, walks `getMediaDir()`, collects exportable custom `.cumod`s, builds the
  manifest, zips, signs, writes. Used by Export, "Export Current," and the auto-backup.
- `backupCurrentProject() → { success, path }` — calls `packProject` with an auto path from
  `getBackupsDir()` and the timestamp name; prunes to last 10.
- `applyProject(stagingDir, manifest) → { success }` — the Import replace core, called from
  within `project-import` after verification and the Continue choice: install new custom
  modules + rewrite `modules.json`, remove orphaned custom module folders, swap media, then
  swap `config.js` last (see Atomicity for the exact order and invariants).
- `resetToBlank() → { success }` — backup, write `config.example.js` body to
  `getConfigPath()`, empty `getMediaDir()`, remove custom modules + their `.packages` entries
  + `modules.json` keys, leave built-ins.

New `ipcMain.handle` channels:

| Channel | Does |
|---|---|
| `project-export` | save dialog → `packProject` |
| `project-import` | open dialog → parse + verify (no mutation yet) → show the 3-button dialog → on Continue run backup + `applyProject`; on Export Current export then apply; on Cancel abort. **One round-trip; all in the main process.** |
| `project-reset` | show the confirm dialog → on confirm `backupCurrentProject` + `resetToBlank` |
| `project-backup-now` | optional manual "Backup now" button → `backupCurrentProject` |

**Dialog ownership — single-round-trip, main-process (resolves review finding 9):** the whole
import — open dialog, parse, verify, 3-button confirm, backup, apply — runs inside the
**single** `project-import` handler in the main process. The 3-button dialog and the reset
confirm dialog are shown with `dialog.showMessageBox(mainWindow, …)`, which returns an
authoritative button index. Because verification and application happen in the same handler
invocation, there is **no cross-call state to hold**: the earlier design's token `Map` and the
`project-import-apply` channel are **removed**. This eliminates the TTL/leak concern entirely —
there is never a parsed bundle sitting in a map waiting for a second call.

> **Precedent (corrected):** the existing `module-install` handler **does** show a warning
> dialog in the main process — verified in `main.js` (~line 381): when a `.cumod` verifies as
> `tampered` it calls `dialog.showMessageBox({ type:'warning', title:'Module Verification
> Failed', buttons:['Cancel','Install Anyway'], … })` and aborts on `response === 0`. So the
> main-process dialog here **matches an established pattern** in the same file. (The earlier
> revision of this design claimed `module-install` showed no main-process dialog and drove the
> interaction from the renderer; that claim was wrong and is retracted.) The justification is
> therefore twofold: it follows the existing `module-install` precedent, and independently,
> `dialog.showSaveDialog`/`showOpenDialog` are already used in `main.js`,
> `dialog.showMessageBox` gives an authoritative, modal button index for a fixed-label 3-button
> choice (Cancel / Continue / Export Current), and keeping verify+apply in one handler
> guarantees "integrity strictly before mutation" structurally. The Project **tab** (buttons,
> status text, progress line) remains renderer HTML; it just invokes `project-import` /
> `project-reset` and renders the returned result.

**Temp-dir lifecycle (every exit path):** `project-import` extracts the bundle to an
`os.tmpdir()`-based staging dir. That dir is deleted in a `finally` that runs on **every**
exit — bundle-reject, Cancel, verification failure, apply success, or apply error. No temp dir
survives the handler call, on any branch.

### `preload.js` additions

```js
projectExport: () => ipcRenderer.invoke('project-export'),
projectImport: () => ipcRenderer.invoke('project-import'),
projectReset: () => ipcRenderer.invoke('project-reset'),
projectBackupNow: () => ipcRenderer.invoke('project-backup-now'),
onProjectProgress: (cb) => ipcRenderer.on('project-progress', cb),
```

### Renderer: new **Project** tab in `settings.js`

- Append `{ id: 'project', label: 'Project' }` to the `systemTabs` literal in `#buildTabs()`.
  The current last system tab is `{ id: 'module-manager', label: 'Modules' }`; appending
  `project` places it after `module-manager` and, because `_divider` is inserted only between
  `systemTabs` and the dynamic `moduleTabs`, before the divider. The tab **id string is
  `project`** (verified against `settings.js`).
- Add a `case 'project':` branch to the `#renderTab()` switch (which currently has a
  `default:` that renders per-module schema tabs). **This `case` is required** — without it,
  `project` would fall through to `default:` and be rendered as a schema tab. The case calls a
  new `#renderProject(content)` private method (follows the `#renderModuleManager(content)`
  pattern: sets `content.innerHTML`, then binds buttons).
- Buttons (emoji markers consistent with existing tabs):
  - `📤 Export Project…` → `window.api.projectExport()`
  - `📥 Import Project…` → `window.api.projectImport()`. The single handler shows the open
    dialog, verifies, shows the 3-button dialog, and (on Continue/Export Current) backs up,
    applies, and broadcasts a reload — all before returning. The renderer then inspects the
    result: if `result.reload` is set it runs the shared post-import reload below; if
    `result.cancelled` it does nothing; if `result.error` it shows the message in the status
    area.
  - `💾 Backup Now` → `window.api.projectBackupNow()`
  - `♻️ Reset to Blank…` → `window.api.projectReset()`
- A status/`<pre>` area bound to `onProjectProgress` shows phase text and the final
  verified/unverified/error result.

### Post-import / post-reset config reload (HR-5.3)

After `project-import-apply` or `project-reset` succeeds in the main process, it calls
`server.broadcastReload()` (overlay clients refresh) and returns `{ success:true,
reload:true }`. The renderer then re-runs the **existing** load path:
`const r = await window.api.autoLoadConfig(); if (r) EditorState.loadConfig(r.config);`
and refreshes the module palette (`window.ModuleRegistry` re-discovery, same as the Module
Manager's "Refresh Modules"). No parallel reload mechanism is added.

---

## Flows

### Export

1. `project-export` → save dialog (`defaultPath: '<ProjectName or project>.cuproj'`, filter
   `CanvasUI Project [cuproj]`).
2. `packProject`: read `getConfigPath()`; parse the config and **derive `requiredModules`** —
   the union of every scene-referenced `_type` and every `config.Modules` entry, each
   classified `builtin`/`custom` via the exporting app's `BUILT_IN_MODULES` (see "Deriving the
   used-module set"); walk `getMediaDir()` (full tree); enumerate custom modules (DP-4/DP-5) and
   copy each `getPackagesDir()/<name>.cumod` into the zip under `modules/`; build manifest
   (`enabledModules`, `requiredModules`, `customModules`, `media`, and `files` — hash config.js +
   each media file + each `.cumod`); zip to temp; stream-hash; build signed/unsigned envelope
   using the designer's Module-Manager signing material if available (reuse
   `module-browse-key`/`module-browse-cert` results — the Project tab offers an optional "Sign
   with my developer key" toggle that reuses the exact keygen/browse handlers; default off →
   unsigned). **Consistency guard:** every `kind:"custom"` entry in `requiredModules` must have
   a bundled `.cumod` (DP-5); a scene that references a custom module with no stored
   `.packages/*.cumod` is the same blocking error DP-5 already defines, now also caught here so
   the exported `requiredModules` can never list a custom module the bundle does not carry.
3. Write `.cuproj`, return `{ success, path, warnings }`.

### Import  (one `project-import` handler, all in the main process)

1. Open dialog (filter `cuproj`). Read file, `parseCuproj`, `verifyCuproj` against
   `cumod.loadCaPublicKey()`.
   - `tampered`/`revoked` **bundle** verdict → return error, **no dialog, no changes**
     (AC-10).
   - A present signature but `loadCaPublicKey()===null` → `unverified` with the distinct
     "CA key unavailable" warning (DP-1 / finding 5), import still allowed.
2. Extract to a staging temp dir. Run **both** file checks:
   - `cumod.verifyManifestFiles(tempDir, manifest)` → inspect `.valid`; any missing/modified →
     error naming the file from `.mismatches`, discard temp (AC-11).
   - `assertNoExtraFiles(tempDir, manifest)` → any extra unlisted file → error naming it.
3. Verify each bundled `.cumod` (DP-2) → `tampered`/`revoked` → error naming the module,
   discard temp.
3a. **Dependency check (resolves the cross-version concern).** Validate `manifest.requiredModules`
   against what will exist after install, **before any dialog or mutation**:
   - every `kind:"custom"` required module must appear in `manifest.customModules[]` (and thus
     be bundled); a `custom` required module with no bundled `.cumod` → **reject** naming it
     ("project references custom module 'X' but it is not included in the bundle");
   - every `kind:"builtin"` required module (including `"scene"`) must exist in the **importing
     app's** `BUILT_IN_MODULES`. Any missing built-in → **reject before any mutation** with a
     message that names the missing module(s) and includes `manifest.app.version` and the local
     app version, e.g. *"This project was created with CanvasUI 1.6.0 and uses the built-in
     module 'newwidget', which this version (1.5.0) does not have. Update CanvasUI to import
     it."* Discard temp, no changes.
   This is a **hard reject, not a warning**: importing a config that references a module the app
   lacks would produce a scene pointing at a missing type. The check uses the module-id join key
   (lowercase) and runs after integrity/`.cumod` verification but before the user-facing dialogs
   so the user is never asked to confirm an import that cannot succeed.
4. **If the bundle is `unverified`** (unsigned, or signed-but-no-CA-key): show the **Step 1
   unverified-acknowledgement dialog** first (see Dialog copy). Cancel → discard temp, return
   `{ cancelled:true }`. Only the explicit "I understand — continue anyway" button advances to
   the replace confirmation. (A `verified` bundle skips Step 1.)
   Then show the **3-button replace dialog** (Cancel / Continue / Export Current) via
   `dialog.showMessageBox`.
   - **Cancel** → `finally` discards temp, return `{ cancelled:true }` (AC-7).
   - **Export Current** → run `packProject` to a user-chosen location (save dialog), then fall
     through to Continue (AC-8).
   - **Continue** → `backupCurrentProject()` (abort if it fails), then `applyProject(stagingDir,
     manifest)` with the staged swap below (AC-9).
5. `server.broadcastReload()`, return `{ success:true, reload:true }`; the `finally` discards
   the staging temp dir; renderer reloads config (AC-13).

### Reset

1. `project-reset` → **confirm dialog** (DP-7). Decline → `{ cancelled:true }` (AC-14).
2. `backupCurrentProject()`. If the backup fails, **abort the reset** — nothing is removed.
3. **Reset config (pinned exact bytes, resolves finding 4):** copy the **entire shipped
   `config.example.js` file verbatim** (whole-file `fs.copyFileSync` from
   `getWwwDir()/config.example.js` to `getConfigPath()`) — not a re-emit. The shipped example
   is the single source of truth for the blank slate, and copying it verbatim guarantees the
   written file is byte-identical to the file the audit (CA-*) validates. Per the DP-6
   correction, the example's `Modules` array is maintained to list **all built-in modules +
   `"scene"`** (the full shipped folder set), so a verbatim copy already enables every built-in
   on reset — no runtime derivation or re-serialization is needed. Keeping the built-in list
   current in the example is an ordinary maintenance task on that file (the same as any other
   default it carries), stamped alongside the existing `build-cumods`/version steps; the
   round-trip test (VR-3) and the new built-in-list assertion (see Testability) guard against
   drift. The audit's hard constraint (see config.example.js Audit) is that the example **ends
   with `};` as the last non-whitespace content** so the end-anchored loader regex
   `/const\s+Config\s*=\s*(\{[\s\S]*\})\s*;?\s*$/` matches. Because Reset copies that file
   byte-for-byte, if the example loads, the reset config loads. (The `const Config  = `
   double-space writer form used by `export-config`/`quick-save` is irrelevant here — Reset
   never re-serializes; it copies the maintained example.)
4. **Empty media:** remove every entry under `getMediaDir()` and recreate the empty dir.
5. **Remove custom modules (pinned, resolves finding 7):** enumerate directory entries under
   `getModulesDir()` (excluding `.packages`). For each whose name is **not** in
   `BUILT_IN_MODULES` (DP-4): `fs.rmSync` the folder, delete `getPackagesDir()/<name>.cumod`
   if present, and delete the `<name>` key from the in-memory `modules.json`. **Never**
   `fs.rmSync` a name in `BUILT_IN_MODULES`, and never delete a built-in key — built-in keys
   are preserved verbatim. After the loop, rewrite `modules.json` **once** via tmp+rename. This
   deliberately does not call the `module-uninstall` handler (which would be one IPC round-trip
   per module); it re-implements the same built-in guard inline by only ever removing names
   absent from `BUILT_IN_MODULES`. `scene` and the other top-level module files
   (`scene.js`, `config-validator.js`, `global.info.json`) are left untouched.
6. `server.broadcastReload()`, renderer reloads (AC-15/16).

---

## Atomicity & recoverability (NF-2)

Chosen strategy: **backup-first + staged swap, with a pinned step order and a stated
loadability invariant (resolves review finding 6).**

**Invariant:** at *every* intermediate point of an import, the editor must still be able to
`autoLoadConfig` into a self-consistent state — i.e. `config.js` must never reference a module
that is not yet installed. This dictates the order: **config.js is swapped last.**

The auto-backup (`.cuproj` in `backups/`) is written and flushed **before any mutation**; if
anything later fails, it is the guaranteed recovery path. Then `applyProject` runs in this
exact order:

1. **Stage + verify** everything in the temp dir (already done in Import steps 2–3 before this
   point). Nothing live has changed yet.
2. **Install new custom modules first:** for each `modules/<name>.cumod` in the bundle, copy
   it to `getPackagesDir()/<name>.cumod` and extract its folder into `getModulesDir()/<name>`
   (overwriting if present), then **rewrite `modules.json`** (tmp+rename, once) so every
   bundled custom module has its `<name>: "<name>/info.json"` key. Built-in keys are preserved
   verbatim.
3. **Swap media:** move the live `media/` aside to `media.old-<ts>/`, move the staged media
   tree into place. (Single-directory renames on the same volume; the staged tree was built in
   the same `www` parent so the rename stays intra-volume.)
4. **Remove now-orphaned custom module folders:** any custom module (per DP-4) that exists on
   disk but is **not** in the bundle's `customModules[]` is removed (folder + `.packages/<name>.cumod` + `modules.json` key). This happens *after* step 2 so the live set is
   never missing a module the new config will reference.
5. **Swap `config.js` last:** write `config.js.tmp` in the same dir, `fs.renameSync` over
   `config.js` (atomic on the same volume). Only now does the editor's next load see the new
   config, and by construction every module it names is already installed.
6. On success, delete `media.old-<ts>/`.

**Failure/recovery:** if any step throws, the handler attempts to restore `media.old-<ts>/`
(move it back) and returns a specific error whose message **prints the auto-backup `.cuproj`
path** so the user can re-import it to fully restore. Built-in modules are **never** touched at
any step. Because `config.js` is swapped atomically and last, a crash before step 5 leaves the
*old* config live (consistent with whatever module state exists, recoverable via the backup);
a crash after step 5 leaves the *new* config live with its modules already installed.

Temp/staging dirs use `os.tmpdir()` + a timestamped name (same convention as `module-install`)
and are deleted in a `finally` on every exit path.

---

## config.example.js Audit (CA-* / DP-6)

**Current gaps (verified against `global.info.json`, the three `hasSettings:true` module
schemas, and `EditorState.loadConfig`/`buildConfig`):**

| Field/block | Current example | Live editor expects | Action |
|---|---|---|---|
| `Name` | missing | `loadConfig` reads `config.Name`; shown in title bar | **add** `Name: ""` |
| `CanvasWidth` / `CanvasHeight` | missing | `loadConfig`/`buildConfig` read & write both | **add** `1920` / `1080` |
| `DefaultScene` | `"Gaming"` | should point at a real scene in a blank slate | **change** to `"Default"` |
| `Scenes` | Gaming/JustChatting/BRB demo | blank slate = one empty scene | **replace** with a single empty `Default` |
| `Modules` | `["emote","chat","audiovisualiser","scene"]` | **all built-ins enabled** (DP-6, user-revised) | **change** to the full shipped built-in set + `"scene"` (enumerated below); maintained in the example and verified against the shipped folder set by the round-trip test |
| `AudioVisualiser` block | present | `hasSettings:true` schema exists | **keep** (valid global block) |
| `emote` block | present | `hasSettings:true` schema exists | **keep** |
| `chat` block | present | `hasSettings:true` schema exists | **keep** |
| `webcam` block | present | **no** global schema (`hasSettings` absent); only per-instance props | **remove** from example (it is dead global config; webcam settings live per-instance) |
| `pngtuber` block | present | same as webcam — no global schema | **remove** |
| `Bots` | present (long list) | `loadConfig` reads `config.Bots` | **keep** (sensible default filter list) |
| `StreamerBot` | present | `global.info.json` schema | **keep** |

Rationale for removing `webcam`/`pngtuber` global blocks: only `chat`, `emote`, and
`audiovisualiser` declare `hasSettings:true` with a global `schema`, and `EditorState.
globalConfig` only materializes `AudioVisualiser/emote/chat/webcam` (and ignores `pngtuber`).
`webcam`/`pngtuber` module settings are **per-instance** (`properties`), stored in the scene
entry's `settings`, not in a top-level block. Leaving them in the example implies a global
config surface that does not exist. (If the user prefers to keep them as harmless defaults,
that is a one-line revert — flagged, not blocking.)

**Resulting blank-slate `config.example.js`** (the exact file to write; also the literal Reset
target, satisfying CA-1..CA-4):

```js
const Config = {
    Name: "",
    CanvasWidth: 1920,
    CanvasHeight: 1080,

    StreamerBot: { host: "127.0.0.1", port: 24585, endpoint: "/" },

    ChannelName: "YourChannelName",
    TwitchID: "YourTwitchID",

    // All built-in modules enabled (full shipped folder set) + system "scene" last.
    // This is the single source of truth, copied verbatim on Reset. The round-trip test
    // asserts it equals [...BUILT_IN_MODULES, "scene"] from the shipped folders (21 + scene).
    Modules: ["chat", "emote", "audiovisualiser", "webcam", "image", "video", "pngtuber",
              "steeringwheel", "gamepaddpad", "gamepadbuttons", "clock", "spritesheet",
              "viewercount", "alert", "goalbar", "countdown", "bitcollector", "eventticker",
              "hypetrain", "poll", "shoutout", "scene"],

    DefaultScene: "Default",
    Scenes: {
        "Default": {
            obsScene: "",
            transition: { type: "fade", duration: 0.5 },
            modules: {}
        }
    },

    Bots: ["Nightbot","StreamElements","Moobot","StreamLabs","Botisimo",
           "PhantomBot","WizeBot","CommanderRoot","AutomodBot","RaidShield",
           "StreamerBot","Fossabot","MEE6"],

    AudioVisualiser: { /* unchanged valid defaults from current example */ },
    emote:           { /* unchanged valid defaults */ },
    chat:            { /* unchanged valid defaults */ }
};
```

**Loader constraint (hard requirement, resolves finding 4):** the blank-slate
`config.example.js` MUST end with `};` as the **last non-whitespace content** — no trailing
comments, `export`, `module.exports`, or any statement after the object literal. The loader in
`main.js` (both `auto-load-config` and `import-config`) matches
`/const\s+Config\s*=\s*(\{[\s\S]*\})\s*;?\s*$/`, whose `$` anchor requires the object to be the
final content (after an optional `;`). The inline `/* … */` comments *inside* the object (e.g.
in the `AudioVisualiser` block) are fine — `new Function("return {…/* comment */…}")` tolerates
them — but any content *after* the closing `};` breaks the anchored match and would produce an
unloadable config. The round-trip check (VR-3) asserts the shipped example parses via this exact
regex.

Round-trip safety (CA-4): the Reset flow reads the shipped `config.example.js`, **injects the
freshly-derived `Modules` list** (`[...BUILT_IN_MODULES, "scene"]`), and re-serializes through
the editor's own `quick-save` writer path to `config.js` (DP-6 / Reset flow step 3); the
renderer then runs `autoLoadConfig` → `loadConfig`. The example includes
`CanvasWidth`/`CanvasHeight` explicitly; `loadConfig` would also default them to 1920/1080 if
they were absent, but they are present here. `loadConfig` reads each block defensively and
ensures a `Default` scene, so it parses and loads with no error. The derived `Modules` array
is the full built-in set plus `scene`, so every built-in appears in the palette after reset
while the `Default` scene stays empty.

> The shipped `config.example.js` is the human-readable blank-slate template and ships the full
> built-in `Modules` list enumerated (correct as of this version) so it loads cleanly if read
> verbatim. Reset, however, re-derives `Modules` from the **actual** shipped folder set at
> reset time and writes through the editor's known-loadable serializer — so the enabled-module
> set can never drift from the real built-ins even if this static example falls behind. All
> other blank-slate fields come from the example unchanged.

---

## Validation rules for external inputs

| Input | Rules | On failure |
|---|---|---|
| Imported `.cuproj` file | must exist, ≥ `HEADER_OFFSET` bytes, magic `CUPRJ`, `version===1`, header JSON parses, `formatVersion` known | reject with specific message; no changes |
| `header.zipHash` | recompute over zip bytes, must equal | `tampered`; reject |
| `header.signature`+`certificate` | if present and a CA key is available, cert must validate against CA and sig against `zipHash`; CRL not listed | present-but-cryptographically-invalid → `tampered`/`revoked` → **hard reject**; present but no CA key available → `unverified` with "CA key unavailable" warning → **allowed**; absent → `unverified` "unsigned" → allowed with warning |
| `manifest.json` | present at zip root, `files[]` array present, every listed entry exists + hashes (`verifyManifestFiles`), and no extra unlisted file on disk (`assertNoExtraFiles`) | reject naming offending file |
| each bundled `.cumod` | `parseCumod` + `verifyCumod` | `tampered`/`revoked` → hard reject naming module |
| `manifest.requiredModules` | every `custom` entry present in `customModules[]` (bundled); every `builtin` entry (incl. `scene`) present in the **importing** app's `BUILT_IN_MODULES` | any missing → **hard reject before any mutation**, naming the missing module(s) + exporting/local app versions (cross-version guard) |
| save path (export) | from dialog; `.cuproj` extension enforced (append if missing) | n/a |
| project size | sum media+modules; > 1 GB → warn, proceed | warning only |

Required vs optional: `config.js`, `manifest.json`, `manifest.files`, and
`manifest.requiredModules` are **required**; `media/` and `modules/` may be empty;
`signature`/`certificate` are **optional** (unsigned is valid). Types: `buildNumber` integer,
`appVersion` semver string, `files[].hash` 64-char hex, `requiredModules[].kind` ∈
`{"builtin","custom"}`. A `.cuproj` whose manifest lacks `requiredModules` (e.g. a
hand-crafted or pre-release bundle) is treated conservatively: the importer **reconstructs**
the used-module set from the extracted `config.js` the same way the exporter would, so the
dependency guard still runs. (`formatVersion` 1 always writes it; this only covers malformed
inputs.)

---

## Error handling (per operation)

- **Export — media walk fails (I/O):** fatal for the export; return `{success:false, error}`;
  log in main; no partial `.cuproj` left (write to temp then rename). Recoverable (user
  retries).
- **Export — custom module missing `.packages/*.cumod` (DP-5):** fatal; return error naming
  the module ("Custom module 'X' has no signed package and cannot be exported; reinstall it
  from its `.cumod`"). Not recoverable without user action.
- **Export — zip/sign failure:** fatal; temp cleaned; error surfaced + logged.
- **Import — parse/magic/version error:** fatal for import; message "Not a valid CanvasUI
  project (.cuproj)"; no changes.
- **Import — bundle `tampered`/`revoked`:** fatal; message names reason; no changes (AC-10).
- **Import — manifest hash mismatch / missing / extra file:** fatal; message names the file
  (AC-11); temp discarded; **no live change** (verification precedes any mutation).
- **Import — bundled `.cumod` tampered/revoked:** fatal; names module (DP-2); no change.
- **Import — missing module dependency (cross-version):** fatal; message names the missing
  module(s) and the exporting vs local app version; **no dialog, no change** (the check runs
  before the user-facing dialogs). Not recoverable without updating the app or editing the
  project. Logged in main.
- **Import — mid-swap I/O failure:** attempt rollback of `media.old-*`; return error stating
  the auto-backup path for manual recovery (NF-2); log. Partially recoverable via backup.
- **Reset — backup fails:** **abort the reset** (do not destroy without a backup); return
  error; nothing removed.
- **Reset — media/module removal I/O failure:** return error naming the path; whatever was
  removed is recoverable from the just-made backup; log.
- **Backup prune failure:** non-fatal; logged; operation still succeeds.

All handlers return the project's standard `{ success, error }` / `{ cancelled }` shape (as
`module-*` handlers do) so the renderer surfaces messages uniformly (NF-5). Every fatal error
is `console.error`-logged in the main process.

### Invariant ownership

- **"Built-in modules are never bundled / never removed"** — owned by `packProject` and
  `resetToBlank` in the **main process**, using `BUILT_IN_MODULES` (DP-4). The renderer never
  decides this.
- **"Integrity before mutation"** — owned by the single `project-import` handler, which runs
  all verification (bundle signature, `verifyManifestFiles`, `assertNoExtraFiles`, per-module
  `.cumod` verify) *before* it ever calls `applyProject`; enforced structurally by keeping
  verify and apply in one handler with no mutation reachable until every check has passed.
- **"A backup exists before any destructive write"** — owned by `applyProject`/`resetToBlank`,
  which call `backupCurrentProject()` first and abort if it fails.
- **`ca.key` is never touched** — structurally guaranteed: no feature code path references it;
  signing uses only the designer's own key material and verification uses only the public
  `ca.json` via `cumod.loadCaPublicKey()` (HR-7.2 / AC-17).

---

## Testability & verification (VR-* / AC-20..22)

- **`cuproj.js` is pure and `require`-able** (no Electron), so it is unit/integration testable
  exactly like `cumod.js` is by `tools/test-chain.js`.
- **`tools/test-cuproj.js`** — a standalone Node script mirroring `tools/test-chain.js`
  (prints steps, throws on failure, exit code reflects pass/fail). It MUST, using **temp CA
  and dev keys generated at runtime** (never `tools/ca.key`):
  1. Build a fixture setup: a temp `config.js`, a temp `media/` with one small file, and one
     signed `.cumod` built via `cumod.createCumod` with a runtime temp dev cert signed by a
     runtime temp CA.
  2. `packProject`-equivalent: zip + manifest + `createCuproj` (signed with the temp dev key).
  3. `parseCuproj` + `verifyCuproj` against the temp CA public key → assert `verified`.
  4. `cumod.verifyManifestFiles` over the extracted tree → assert valid.
  5. `parseCumod` + `verifyCumod` the bundled module → assert `verified`.
  6. **Negative (modified file):** flip one byte in an extracted media file → assert
     `verifyManifestFiles` reports that exact file in `.mismatches` and `.valid===false`, and
     the import logic rejects.
  7. **Negative (extra file):** add an unlisted file to the extracted tree → assert
     `assertNoExtraFiles` rejects and names it (covers HR-3.2's extra-file case that
     `verifyManifestFiles` cannot catch).
  8. **Negative (tampered zip):** flip one byte in the zip region of the `.cuproj` → assert
     `verifyCuproj` returns `tampered`.
  9. **Negative (unsigned):** strip the signature from the header → assert `verifyCuproj`
     returns `unverified` (integrity-only), proving unsigned import is allowed but flagged.
  10. **Negative (signed, no CA key):** keep the signature but pass `caPublicKeyHex = null` →
     assert `verifyCuproj` returns `unverified` with the "No CA public key" reason (matches
     `verifyCumod`; import still allowed) — covers finding 5.
  11. **Reset blank-slate:** load the audited `config.example.js` body through the same
     `/const\s+Config\s*=\s*(\{[\s\S]*\})\s*;?\s*$/` regex + `new Function` extraction
     `main.js` uses, assert it matches (proving it ends with `};` and the anchor holds), parses
     to an object with a single empty `Default` scene (no placed modules), and has `Modules`
     that includes `scene`.
  12. **Blank-slate built-in-list drift guard (DP-6):** compute
     `[...BUILT_IN_MODULES, "scene"]` from the shipped `getWwwDir()/modules` folder set at test
     time and assert it **equals** the example's parsed `Modules` array (order-insensitive
     except that `"scene"` is last). This fails if a built-in module folder is added or removed
     without updating `config.example.js`, enforcing "all built-ins enabled on reset" without a
     runtime derivation.
  13. **requiredModules derivation + dependency guard (cross-version):** build a fixture config
     with a scene referencing a built-in (`image`) and a custom module (`mycoolwidget`), plus a
     `Modules` list. Assert the derived `requiredModules` is the correct union with correct
     `kind` tags and that each `custom` entry has a bundled `.cumod`. Then run the import
     dependency check twice: (a) with a `BUILT_IN_MODULES` set that **contains** `image` →
     passes; (b) with a set **missing** `image` (simulating an older app) → the check **rejects**
     and the error names `image` and the version — proving a newer-export/older-app import is
     blocked before any mutation.
- **VR-2 (editor launch):** `npm run dev`, open Settings → Project, confirm the tab renders
  Export/Import/Reset/Backup with no console errors.
- **VR-5 (secret safety):** `grep -r "ca.key"` over the feature's new files must return
  nothing.

The signing/verify path is fully integration-testable headless (VR-1); only the dialog wiring
and tab rendering need the running editor (VR-2), which is the minimal irreducible manual
surface.

---

## Files touched

**New:**
- `editor/src/main/cuproj.js` — `.cuproj` envelope + manifest + verify core (reuses `cumod`).
- `tools/test-cuproj.js` — standalone round-trip + tamper + reset verification script.

**Modified:**
- `editor/src/main/main.js` — `getBackupsDir()`; a disk-folder-based `BUILT_IN_MODULES`
  derivation (DP-4 / finding 10); `packProject`/`backupCurrentProject`/`applyProject`/
  `resetToBlank` + `assertNoExtraFiles`; the **4** `project-*` IPC handlers (`project-export`,
  `project-import` [single round-trip, owns both import dialogs], `project-reset`,
  `project-backup-now`); a clarifying comment on `getModulesDir`'s stale `builtInNames` (DP-4).
- `editor/src/main/preload.js` — the 5 `window.api.project*` additions (`projectExport`,
  `projectImport`, `projectReset`, `projectBackupNow`, `onProjectProgress`).
- `editor/src/renderer/components/settings.js` — Project tab in `#buildTabs()`,
  `#renderProject()`, `project` case in `#renderTab()`, progress wiring.
- `www/config.example.js` — audited blank-slate rewrite (DP-6 / CA-*).

**Explicitly NOT modified** (OS-2/OS-7): `cumod.js` format, `buildCertPayload`, the CA chain,
`installer.nsh`, `tools/ca.*`.

---

## Dialog copy (resolves OQ-6 / DC-*)

There are **two import-dialog shapes**. A `verified` bundle shows the **standard** 3-button
dialog. An `unverified` bundle (unsigned, or signed-but-no-CA-key) shows the **unverified
variant**, which carries an explicit, unmissable authenticity warning and an extra
acknowledgement step before the 3-button choice. `tampered`/`revoked` bundles never reach a
dialog — they hard-reject earlier (AC-10).

#### Import — standard 3-button dialog, `verified` bundle (`dialog.showMessageBox`, type `'warning'`)

- **Title:** `Import Project`
- **Message:** `Import this project and replace your current setup?`
- **Detail:**
  > Importing **replaces** your current config, media, and custom modules with the contents of
  > this project. Your current setup will be reset.
  >
  > You should export a backup of your current setup first. A backup is also created
  > automatically before anything is replaced, but exporting your own copy is recommended.
  >
  > This project is **verified** — its author's signature was checked against the trusted
  > certificate authority.
- **Buttons:** `['Cancel', 'Continue', 'Export Current']`
  (`cancelId: 0`, `defaultId: 0`) — labels fixed by DC-1.
  - index 0 **Cancel** → abort, no changes.
  - index 1 **Continue** → auto-backup, then replace.
  - index 2 **Export Current** → run Export on the current setup, then continue.

#### Import — UNVERIFIED project: explicit two-step warning (critical, per approved DP-1)

When the bundle verdict is `unverified` (either the **unsigned** common case or the
**signed-but-CA-key-unavailable** edge), the user MUST be shown a clear, explicit warning that
they are importing an **unsigned / unverified** project whose authenticity could not be
verified, and MUST give an **explicit acknowledgement** before the replace can proceed. This
is a deliberate, prominent gate — not a one-line note appended to the standard dialog.

It is implemented as **two sequential `dialog.showMessageBox` calls** in the `project-import`
handler (both modal, both authoritative):

**Step 1 — authenticity acknowledgement (`type:'warning'`):**

- **Title:** `⚠️ Unverified Project — Author Not Confirmed`
- **Message (one of two variants, chosen by the `unverified` reason):**
  > — unsigned: `This project is UNSIGNED. Its authenticity could NOT be verified.`
  > — signed but CA key unavailable: `This project's author could NOT be verified on this
  >   machine (the certificate authority key is unavailable).`
- **Detail (variant-specific first paragraph, shared remainder):**
  > *(unsigned variant:)* This project carries **no digital signature**, so there is no proof
  > of who created it. Its file contents passed integrity checks (nothing was altered after it
  > was packaged), but **the author cannot be confirmed**.
  >
  > *(CA-key-unavailable variant:)* This project **is** digitally signed, but the certificate
  > authority key needed to confirm the signer is **not available on this machine**, so its
  > author **cannot be confirmed** here. Its file contents passed integrity checks.
  >
  > Only continue if you **trust the source** you received this project from. Importing will
  > replace your current setup.
- **Buttons:** `['Cancel', 'I understand — continue anyway']`
  (`cancelId: 0`, `defaultId: 0`).
  - index 0 **Cancel** → abort, **no changes**, `finally` discards temp.
  - index 1 **I understand — continue anyway** → this is the explicit acknowledgement; proceed
    to Step 2.

**Step 2 — the normal replace confirmation** (identical to the standard 3-button dialog above:
Title `Import Project`, the replace/backup detail, buttons
`['Cancel', 'Continue', 'Export Current']`). Cancel here still aborts with no changes.

> Rationale for two steps rather than folding the warning into the 3-button dialog: the
> approved DP-1 requires the unverified warning to be **explicit and separately acknowledged**,
> not a passing mention. A dedicated first dialog whose only affirmative button reads
> "I understand — continue anyway" makes the acknowledgement unambiguous and auditable, and
> keeps the second dialog's backup/replace semantics identical across verified and unverified
> paths.

### Reset — confirm dialog (`dialog.showMessageBox`, type `'warning'`)

- **Title:** `Reset to Blank`
- **Message:** `Please confirm — reset everything to a blank setup?`
- **Detail:**
  > This removes **all media** and **all custom modules**, and resets your config to the
  > defaults. Built-in modules are kept.
  >
  > A backup of your current setup is created automatically first, but this cannot otherwise
  > be undone.
- **Buttons:** `['Cancel', 'Reset Everything']` (`cancelId: 0`, `defaultId: 0`).
  - index 0 **Cancel** → nothing changes.
  - index 1 **Reset Everything** → auto-backup, then blank-slate.

Both dialogs are shown from the **main process** with `dialog.showMessageBox(mainWindow, …)`,
so the returned `response` index authoritatively and modally drives the flow. (Note: this is a
deliberate choice for authoritative button indices and single-round-trip integrity ownership —
it is **not** mirroring `module-install`, which shows no main-process dialog; see the
Component/IPC section's correction.)

---

## Open items deferred to implementation (non-blocking)

- Exact byte-for-byte values of the retained `AudioVisualiser`/`emote`/`chat` default blocks
  are copied unchanged from the current `config.example.js` (known-valid); no new values are
  invented here.
- The optional "Sign with my developer key" toggle in the Project tab reuses
  `module-browse-key`/`module-browse-cert`; if the user never signs, it stays hidden/off and
  exports are unsigned (DP-1 common path).

---

## Responses to design review findings

This revision addresses every finding in `design-review.json`. Verified against source
(`cumod.js`, `main.js`, `settings.js`) during revision.

- **1 (HIGH, `sha256` vs `hash`) — Addressed.** The manifest schema now pins a single
  checksum field, `hash` (64-char lowercase hex), so `cumod.verifyManifestFiles` is reused
  unchanged. The `sha256` spelling and the "Correction to the schema above" note are deleted.

- **2 (HIGH, extra-file rejection) — Addressed.** Added `assertNoExtraFiles(extractDir,
  manifest)` in `cuproj.js` — a new check that walks the extracted tree and asserts the file
  set equals `manifest.files[].path` ∪ `{manifest.json}`. It runs in addition to
  `verifyManifestFiles` (which only iterates `manifest.files` and returns `{valid, mismatches}`,
  so the caller inspects `.valid`). Both the Import flow and the test script exercise it.

- **4 (HIGH, end-anchored parser) — Addressed.** The audit now carries a hard rule: the
  blank-slate `config.example.js` must end with `};` as the last non-whitespace content (no
  trailing comments/exports/statements), because the loader regex
  `/const\s+Config\s*=\s*(\{[\s\S]*\})\s*;?\s*$/` is end-anchored. Reset now **copies the
  shipped file verbatim** (`fs.copyFileSync`) rather than re-emitting; the exact bytes written
  are pinned as "the maintained example, byte-for-byte." (Finding 3 was reclassified by the
  reviewer into this one and NIT 12; both are handled.)

- **5 (MEDIUM, missing-CA-key downgrade) — Addressed.** DP-1 and the validation table now state
  explicitly that a present signature with `loadCaPublicKey()===null` yields `unverified` with
  a distinct "CA key unavailable" warning (import allowed), matching `verifyCumod` exactly, and
  that this is intentional, not a fork. A dedicated dialog-copy variant and test case (step 10)
  cover it.

- **6 (MEDIUM, import atomicity) — Addressed.** The Atomicity section now pins the exact order
  with the loadability invariant: stage+verify; install new modules and rewrite `modules.json`
  **before** removing orphaned custom folders; swap `config.js` **last** via tmp+rename;
  built-ins never touched; recovery is re-import of the auto-backup `.cuproj` whose path the
  error message prints.

- **7 (MEDIUM, reset custom-module removal) — Addressed.** `resetToBlank()` now enumerates
  `getModulesDir()` entries (excluding `.packages`), removes only names **not** in
  `BUILT_IN_MODULES` (folder + `.packages/<name>.cumod` + `modules.json` key), rewrites
  `modules.json` once via tmp+rename, and never `fs.rmSync`s a built-in name. The inline
  built-in guard (not the `module-uninstall` handler) is stated with its rationale.

- **8 (MEDIUM, streaming vs in-memory) — Addressed.** `createCuproj` is pinned to take a
  `zipPath`, stream-hash it, write `magic+version+headerLen+header`, then pipe
  `fs.createReadStream(zipPath)` into the output stream. The design states explicitly that
  `createCumod`'s `Buffer.alloc` concat path is **not** reused for `.cuproj`; `zipBuffer` is
  marked test-only.

- **9 (MEDIUM, token Map / dialog conflict) — Addressed.** Collapsed import into a **single**
  `project-import` handler that does verify + 3-button dialog + backup + apply in one call. The
  token `Map` and the `project-import-apply` channel are removed (no cross-call state, no TTL
  concern). Temp-dir deletion is defined in a `finally` for every exit path. (The precedent
  claim is corrected in the post-approval fixes below: `module-install` **does** show a
  main-process `dialog.showMessageBox` for tampered modules, so the import dialog follows an
  established pattern.)

- **10 (MEDIUM, user-editable built-in list) — Addressed.** `BUILT_IN_MODULES` is now derived
  from the **real shipped folders** under `getWwwDir()/modules` on disk, not from user-editable
  `modules.json` keys. The Windows in-place caveat is stated, and a name collision now emits a
  **non-fatal warning** rather than silently dropping a custom module from the export.

- **11 (MEDIUM, module-id casing) — Addressed.** The schema now states that `enabledModules[]`
  and `customModules[].name` use the module id === `modules.json` key === folder name
  (lowercase), which is the join key for `.cumod` placement and `modules.json` updates, and
  that top-level config blocks (e.g. `AudioVisualiser`) keep their own casing and are not
  module ids.

- **12 (NIT, CanvasWidth prose) — Addressed.** Rephrased: the example includes
  `CanvasWidth`/`CanvasHeight` explicitly; `loadConfig` would also default them if absent.

- **13 (NIT, `manifest-meta.json` row) — Addressed.** Removed the illustrative row and its
  footnote from the schema block; only real entries remain.

- **14 (NIT, `getBackupsDir()` rejected variant) — Addressed.** DP-3 now states only the chosen
  rule: `getBackupsDir()` = `path.join(getUserWwwDir(), 'backups')` on every platform; the
  rejected `'..'/backups` prose is deleted.

- **15 (NIT, tab id / `case 'project':`) — Addressed.** The tab id string is confirmed as
  `project`, appended to the `systemTabs` literal (after `module-manager`), and the renderer
  section states the required `case 'project':` in `#renderTab()` so it does not fall into the
  schema-rendering `default:` branch.

---

## User approval & post-approval revisions

**Status: APPROVED by the user.** The design is cleared for planning and implementation. The
user's explicit answers and follow-up instructions are recorded below and have been folded
into the sections above.

**Resolved decision points (final):**

- **DP-1 — APPROVED as designed, with a strengthened requirement.** Self-exports with no CA
  developer certificate are **unsigned but SHA-256 integrity-checked**, and import as
  `unverified`. Signed exports verify against `ca.json` exactly like `.cumod`;
  `tampered`/`revoked` bundles **hard-reject**. **Added requirement:** the `unverified` import
  path MUST show a clear, explicit, separately-acknowledged warning that the project is
  unsigned/unverified and its authenticity could not be verified — implemented as the **two-step
  import dialog** (Step 1 authenticity acknowledgement with an "I understand — continue anyway"
  button, then the normal replace confirmation). See Dialog copy → "UNVERIFIED project".
- **DP-2 — APPROVED.** `tampered`/`revoked` bundled modules abort the whole import.
- **DP-3, DP-4, DP-5, DP-7 — APPROVED as designed.**
- **DP-6 — APPROVED with a correction (user-revised).** On Reset, **all built-in modules are
  ENABLED** in the config's `Modules` array (full shipped folder set + `"scene"`), while the
  `Default` scene stays **empty** (no placed module instances). `config.example.js` is the
  single source of truth, carries the full built-in list, and is still **copied verbatim** on
  reset; a round-trip test asserts the example's `Modules` equals `[...BUILT_IN_MODULES,
  "scene"]` from the shipped folders so the list cannot silently drift. See DP-6 and the
  config.example.js Audit.
- **Dialog copy & config.example.js audit — APPROVED as written**, including removing the
  `webcam`/`pngtuber` global blocks (no global schema) and keeping
  `chat`/`emote`/`AudioVisualiser`/`StreamerBot`/`Bots`, and the hard `};`-terminator loader
  constraint.

**Post-approval additions/corrections folded in (doc-accuracy & one new guard; no architectural
change to the approved flows):**

1. **New `manifest.requiredModules` + import dependency guard (user follow-up, cross-version
   safety).** Because a `.cuproj` bundles only **custom** `.cumod`s, the manifest now also
   records the **complete used-module set** — the union of every scene-referenced module `_type`
   and every `config.Modules` entry, each tagged `builtin`/`custom`. On import, every `custom`
   required module must be bundled, and every `builtin` required module must exist in the
   **importing app's** `BUILT_IN_MODULES`; a missing built-in (e.g. a newer export using a
   built-in an older install lacks) is a **hard reject before any mutation**, naming the module
   and the exporting/local app versions. See manifest schema (`requiredModules`), "Deriving the
   used-module set", Import flow step 3a, the validation table, error handling, and test 13.
2. **MEDIUM precedent correction.** `module-install` **does** call
   `dialog.showMessageBox` for `tampered` modules in the main process (`main.js` ~line 381);
   the earlier claim that it did not was wrong and is retracted. The import dialog therefore
   follows an established in-file pattern. See Component/IPC → "Precedent (corrected)" and
   finding 9.
3. **NIT — `signingOpts` shape clarified.** `createCuproj`'s `signingOpts` is optional
   (`null` ⇒ unsigned); when present it is the same `{mode:'key',privateKey,certificate}` /
   `{mode:'external',…}` shape `module-export` already accepts; it signs only `zipHash` and
   copies the cert verbatim. See the `cuproj.js` exports.
4. **NIT — `VerifyResult` typedef completed.** `verifyCuproj` returns the full five-state
   union `{status:'verified'|'unverified'|'tampered'|'revoked'|'invalid', developer?, reason?}`;
   `'revoked'` is a CRL hit and a hard reject. See the `verifyCuproj` export.
5. **NIT — `BUILT_IN_MODULES` identifier-collision risk noted.** It is a new module-scoped
   `const` (confirm no existing identifier clashes before adding), does not shadow the existing
   `getBuiltInModules()`, carries a pointer comment, and is derived after first-run module sync.
   See DP-4 "Identifier-collision note".
