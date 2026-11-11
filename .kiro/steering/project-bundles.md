---
inclusion: auto
name: CanvasUI .cuproj Project Bundles (Import / Export / Reset)
description: Load when working on the project Import/Export/Reset feature — the .cuproj bundle format, its manifest + two-tier integrity model, the backup model, the Project settings tab, or the project-* IPC handlers.
---

# .cuproj Project Bundles

A `.cuproj` is a self-contained, signed **project bundle** that captures a complete overlay
setup so a designer can hand it to a streamer who imports it in one step. It reuses the exact
Ed25519 trust chain and binary-envelope shape as `.cumod` (see `cumod-signing.md`).

Implementation:
- `editor/src/main/cuproj.js` — the envelope + manifest + verify core (pure, no Electron;
  delegates every crypto primitive to `cumod.js`).
- `editor/src/main/main.js` — orchestration (`packProject`, `backupCurrentProject`,
  `applyProject`, `resetToBlank`, `checkProjectDependencies`) and the four `project-*` IPC
  handlers.
- `editor/src/main/preload.js` — the `window.api.project*` surface.
- `editor/src/renderer/components/settings.js` — the **Project** settings tab.
- `www/config.example.js` — the literal blank-slate target copied verbatim on Reset.
- `tools/test-cuproj.js` — standalone round-trip + negative-case smoke test (mirrors
  `tools/test-chain.js`).

## `.cuproj` binary envelope (`cuproj.js`)

Mirrors `.cumod` byte-for-byte in shape, with a distinct magic so the two can never be
confused:

```
Magic "CUPRJ" (5 bytes, ascii)
Version 1 (uint8)
Header length (uint32 LE)
Header JSON { format:"cuproj", formatVersion:1, appVersion, buildNumber, zipHash,
              [signature], [certificate] }
Zip data (remaining bytes)   # adm-zip archive: config.js, manifest.json, media/**, modules/*.cumod
```

`HEADER_OFFSET` is `5 + 1 + 4 = 10`, identical to `cumod.js`.

- `zipHash` = SHA-256 of the zip bytes.
- `signature` = Ed25519 signature over `zipHash` (hex), made with the designer's developer
  key. **Optional** — absent means unsigned.
- `certificate` = the designer's developer cert (same object shape as `.cumod`), copied
  verbatim; only present alongside a signature.

Core functions:
- `createCuproj({ zipPath|zipBuffer, outPath, appVersion, buildNumber, signingOpts }) → Promise<{path}>`
  — the production path takes `zipPath` (a zip already on disk), stream-hashes it, writes the
  fixed prefix, then pipes the zip bytes in (constant memory). It deliberately does **not**
  reuse `cumod.createCumod`'s in-memory buffer concat. `zipBuffer` is a test-only branch for
  small fixtures. `signingOpts` is the same discriminated shape `module-export` accepts
  (`{mode:'key',privateKey,certificate}` / `{mode:'external',signature,certificate}`); `null`
  ⇒ unsigned.
- `parseCuproj(buf) → { header, zipBuffer }` — magic/version/header-length bounds checks,
  identical to `parseCumod`.
- `verifyCuproj(header, zipBuffer, caPublicKeyHex) → VerifyResult` — see Trust model below.
- `buildManifest({...}) → manifest` — assembles the manifest (see schema below).
- `assertNoExtraFiles(extractDir, manifest) → { valid, extras }` — the second file check.

## manifest.json schema

Stored as `manifest.json` at the **root of the inner zip** (not at the `.cuproj` top level).

```json
{
  "format": "cuproj",
  "formatVersion": 1,
  "createdAt": "ISO",
  "app": { "name": "CanvasUI Stream Manager", "version": "1.5.0", "buildNumber": 269 },
  "project": { "name": "My Overlay", "defaultScene": "Default" },
  "enabledModules": ["image", "mycoolwidget", "scene"],
  "requiredModules": [
    { "name": "image",        "kind": "builtin" },
    { "name": "mycoolwidget", "kind": "custom", "file": "modules/mycoolwidget.cumod" }
  ],
  "customModules": [
    { "name": "mycoolwidget", "version": "1.2.0", "file": "modules/mycoolwidget.cumod" }
  ],
  "media": [ { "path": "media/logo.png", "bytes": 20481 } ],
  "files": [
    { "path": "config.js",                  "hash": "<64-char lowercase hex sha256>" },
    { "path": "media/logo.png",             "hash": "<...>" },
    { "path": "modules/mycoolwidget.cumod", "hash": "<...>" }
  ]
}
```

- The per-file checksum field is **`hash`** (64-char lowercase hex SHA-256) — the single
  canonical field name, chosen so `cumod.verifyManifestFiles(dir, manifest)` is reused
  unchanged (it reads `file.hash`). There is no `sha256` field.
- `files[]` **excludes `manifest.json` itself** (it cannot hash itself — its integrity is
  covered by tier one, `header.zipHash`) and is sorted lexicographically by `path`. Paths are
  zip-relative, forward-slash normalized, no leading slash.
- `enabledModules` is the config's `Modules` array verbatim (includes `"scene"`).
- `requiredModules` is the de-duplicated union of every scene-referenced `_type` and every
  `config.Modules` entry (`"scene"` always present), each tagged `builtin`/`custom`. It is the
  list the importer's dependency check validates.
- `customModules` lists each bundled `.cumod` with its version and zip path — the authoritative
  "what to install" list, and a superset-of-fields subset of the `kind:"custom"`
  `requiredModules`.

## Two-tier integrity model

Identical to `.cumod`:

```
header.zipHash        ─ attests ─► the whole inner zip (and thus manifest.json inside it)
manifest.files[].hash ─ attests ─► each extracted file
```

Tampering with any manifest entry changes `zipHash` and is caught at tier one; tampering with
a file after extraction is caught at tier two.

### Two complementary file checks (both required on import)

- `cumod.verifyManifestFiles(dir, manifest)` → `{ valid, mismatches }` — iterates
  `manifest.files` and flags any **missing** or **modified** listed file. It does **not**
  throw; the caller inspects `.valid`. By design it only walks the manifest list, so it cannot
  detect an *extra* file.
- `cuproj.assertNoExtraFiles(dir, manifest)` → `{ valid, extras }` — walks the extracted tree
  and asserts the on-disk set equals `manifest.files[].path ∪ {manifest.json}`. Any file on
  disk that is not listed is an **extra unlisted file** (tampering).

Import runs **both**; only if both pass does the bundle count as untampered.

## Signing / trust model

`verifyCuproj` returns the same five-state union as `verifyCumod`, delegating every crypto
step to `cumod.js` so the two formats never diverge:

| Status | Meaning | Import outcome |
|--------|---------|----------------|
| `verified` | signature valid, cert signed by trusted CA, `zipHash` intact (reports developer) | allowed, silently |
| `unverified` | **no signature** (the common designer case), OR signed but `cumod.loadCaPublicKey()` returned `null` (CA key unavailable) | **allowed**, after an explicit unverified-acknowledgement dialog |
| `tampered` | `zipHash` mismatch, malformed/forged cert, or signature failure | **hard reject**, no dialog, no changes |
| `revoked` | signer's public key is in the CRL | **hard reject** |

Integrity (SHA-256) is **always** enforced; authorship is a bonus. The designer signs with
whatever Module-Manager key material they already have (the Project tab's optional "Sign with
my developer key" toggle, default OFF); the importer verifies against the bundled CA public key
from `tools/ca.json` via `cumod.loadCaPublicKey()` — no new app key is introduced.

A **signed-but-no-CA-key** bundle is `unverified` (not a hard reject), matching `verifyCumod`
exactly, and surfaces a distinct "CA key unavailable" warning rather than the "unsigned" one.

Each bundled `.cumod` is independently re-verified with `parseCumod` + `verifyCumod`; a
`tampered`/`revoked` module **hard-rejects the whole import** naming the module (stricter than
the interactive Module Manager, which lets a human click "Install Anyway").

## Flows

### Export (`project-export` → `packProject`)
Save dialog (`.cuproj` enforced) → read `getConfigPath()`, derive `requiredModules`, walk
`getMediaDir()`, copy each installed custom module's `getPackagesDir()/<name>.cumod` into the
zip under `modules/`, build the manifest, zip to a temp file, `createCuproj` (signed if the
toggle is on, else unsigned). A custom module with no stored `.cumod` is a blocking error; a
name that collides with a built-in is treated as built-in and raises a non-fatal warning.
Built-in modules, `scene.js`, `config-validator.js`, `global.info.json`, and `modules.json`
are **never** bundled.

### Import (`project-import`, one main-process round-trip)
Open dialog → `parseCuproj` → `verifyCuproj` against `cumod.loadCaPublicKey()`
(`tampered`/`revoked` ⇒ reject, no dialog, no changes) → extract to an `os.tmpdir()` staging
dir → `verifyManifestFiles` **and** `assertNoExtraFiles` → per-bundled-`.cumod` verify →
`checkProjectDependencies` (every custom required present in `customModules[]`; every builtin,
incl. `scene`, present in this app's `BUILT_IN_MODULES`; a missing builtin hard-rejects before
any mutation, naming the module and the exporting vs local app version) → if `unverified`, the
Step-1 acknowledgement dialog → the 3-button replace dialog (`Cancel`/`Continue`/`Export
Current`) → `Continue` runs `backupCurrentProject()` then `applyProject()`; `Export Current`
packs the current setup first. `server.broadcastReload()` on success. The staging temp dir is
deleted in a `finally` on **every** exit path.

`applyProject` uses a pinned staged-swap order so `config.js` is never live-referencing a
module that is not yet installed: install bundled custom `.cumod`s + rewrite `modules.json`
once → move live `media/` aside and swap in staged media → remove orphaned custom module
folders/packages/keys → swap `config.js` **last** via tmp+rename → delete the old media on
success. On any throw it restores the moved-aside media and the error names the auto-backup
`.cuproj` path. Built-ins are never touched.

### Reset (`project-reset` → `resetToBlank`)
Confirm dialog (`Cancel`/`Reset Everything`) → `backupCurrentProject()` (abort reset if the
backup fails) → copy `config.example.js` **verbatim** to `getConfigPath()` → empty and recreate
`getMediaDir()` → remove every `getModulesDir()` entry (excluding `.packages`/`scene`) not in
`BUILT_IN_MODULES` plus its `.packages/<name>.cumod` and `modules.json` key (rewrite once) →
`server.broadcastReload()`. `scene.js`/`config-validator.js`/`global.info.json` and built-in
keys are left untouched.

## Backup model

- `getBackupsDir()` = `path.join(getUserWwwDir(), 'backups')` on every layout (Windows packaged
  `resources/www/backups`, macOS/Linux packaged `userData/www/backups`, dev `www/backups`),
  created on demand. It is a **sibling** of `media/` and `modules/`, so the media walk never
  sweeps backups into an export.
- Auto-backups are full `.cuproj` files (themselves re-importable), named
  `backup-<YYYYMMDD-HHMMSS>.cuproj`, produced by the same `packProject` core.
- Retention: keep the newest **10**; pruning is best-effort and never blocks the operation.
- The manual `💾 Backup Now` button (`project-backup-now`) writes one on demand. "Export
  Current" during import is a distinct user-chosen artifact, not an auto-backup.

## Blank-slate `config.example.js`

The Reset target is copied **verbatim**, so the file must end with `};` as the last
non-whitespace content (the end-anchored loader regex
`/const\s+Config\s*=\s*(\{[\s\S]*\})\s*;?\s*$/` must match). The blank slate is a single empty
`Default` scene (`modules:{}`), `1920×1080`, `Name:""`, with **every built-in module enabled**
in `Modules` (the shipped folder set) followed by `"scene"` last. `tools/test-cuproj.js`
guards against drift: it asserts the example's `Modules` equals
`[...BUILT_IN_MODULES, "scene"]` computed from the shipped `www/modules` folders at test time.

## IPC surface

| Channel (`window.api.*`) | Does |
|---|---|
| `project-export` (`projectExport(signingOpts?)`) | save dialog → `packProject` |
| `project-import` (`projectImport()`) | single round-trip: verify → both file checks → per-module verify → dependency check → dialogs → backup → apply → reload |
| `project-reset` (`projectReset()`) | confirm → backup → blank slate → reload |
| `project-backup-now` (`projectBackupNow()`) | `backupCurrentProject()` |
| `project-progress` (`onProjectProgress(cb)`) | phase progress events (`packing`/`signing`/`verifying`/`extracting`/`installing`/`backup`) |

Handlers return the project's standard `{ success, error }` / `{ cancelled }` /
`{ success:true, reload:true }` shapes. On `reload:true` the renderer re-runs
`autoLoadConfig → EditorState.loadConfig` and refreshes the module registry/palette.

## Secret safety

No feature code path references the CA private seed. Signing uses only the designer's own key
material; verification uses only the public `ca.json` via `cumod.loadCaPublicKey()`.
`tools/test-cuproj.js` generates temp CA + dev keys at runtime and never reads the CA seed.
