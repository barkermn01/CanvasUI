# Design Review — Project Import / Export / Reset (`.cuproj`)

Reviewed: `design.md` against `requirements.md`, verifying every load-bearing claim against
the actual source (`editor/src/main/cumod.js`, `editor/src/main/main.js`,
`editor/src/renderer/components/settings.js`, `www/config.example.js`,
`www/modules/modules.json`). This is a second-pass review; the design already carries a
"Responses to design review findings" section addressing an earlier round.

Verdict rule is mechanical: any HIGH or MEDIUM finding → CHANGES_REQUESTED.

---

## Findings

### 1. (MEDIUM) The design's "correction" about `module-install` is factually wrong

**Where:** Component/IPC architecture → "Correction to the earlier design's stated precedent"
and the Dialog copy section's closing note.

**Problem:** The design asserts, as a verified fact, that *"the existing `module-install`
handler does **not** show a warning dialog in the main process (verified in `main.js`: it
returns `{ success, error }` and the *renderer* drives any 'Install Anyway' interaction)."*
This is incorrect. `module-install` in `main.js` **does** call
`dialog.showMessageBox({ type:'warning', title:'Module Verification Failed', …, buttons:['Cancel','Install Anyway'] })`
directly in the main process when `verification.status === 'tampered'`, and returns
`{ success:false, error:'Cancelled' }` if the user picks Cancel. So the main process **is**
the existing precedent for a verification dialog.

The architectural decision (keep verify+apply in one handler, show the 3-button dialog with
`dialog.showMessageBox(mainWindow, …)`) is sound and I am not asking to change it. The
problem is a **wrong verified-against-source claim** inside the design that a reader will
trust. It also undercuts DP-2's stated rationale, which leans on "the interactive Module
Manager lets a human click 'Install Anyway' … the *renderer* drives it" — in reality the
main process drives the tampered prompt, and the renderer only alerts on other errors.

**Concrete fix:** Replace the "Correction" paragraph with the accurate statement:
> `module-install` **does** show a main-process `dialog.showMessageBox` for a `tampered`
> module (Cancel / Install Anyway) and returns `{success:false,error:'Cancelled'}` on
> Cancel. The `project-import` main-process dialog therefore **matches** this existing
> precedent; it is not a new pattern.

Adjust DP-2's rationale sentence accordingly (the per-module "Install Anyway" affordance for
`tampered` is a main-process prompt today, not renderer-driven). No behavior change needed —
only the justifying prose must match the code it claims to cite.

---

### 2. (NIT) `signingOpts` field for the external path is `signature`, not a generic "external"

**Where:** DP-1 table / Export flow step 2 ("reusing the identical `{mode:'key', privateKey,
certificate}` / `{mode:'external', ...}` shape that `module-export` already accepts").

**Problem:** Verified against `module-export`: the accepted shapes are
`{mode:'key', privateKey:<hex seed string>, certificate:<JSON>}` and
`{mode:'external', signature:<hex>, certificate:<JSON>}`. The design abbreviates the external
case as `{mode:'external', ...}` and describes `privateKey` loosely. It is correct, just
under-specified for an implementer who will `require`-level reuse it.

**Concrete fix:** Pin the exact shapes in DP-1:
`key` → `privateKey` is a **hex seed string** (main.js wraps it into a PKCS8 KeyObject);
`external` → fields are `signature` (hex) and `certificate` (JSON). State that `packProject`
passes `signingOpts` straight through to `cumod.ed25519Sign` the same way `module-export`
does.

---

### 3. (NIT) `verifyCumod` JSDoc typedef omits `'revoked'`, but the code returns it

**Where:** `.cuproj` container format → `verifyCuproj` return type
(`{status:'verified'|'unverified'|'tampered'|'revoked'|'invalid', …}`).

**Problem:** The design lists `'revoked'` as a possible status and relies on it (DP-1/DP-2
hard-reject). The runtime code **does** return `{status:'revoked', …}`, so the design is
correct against behavior. However the `VerifyResult` JSDoc typedef in `cumod.js` only
declares `'verified'|'unverified'|'tampered'|'invalid'` — it is missing `'revoked'`. Since
the design reuses `cumod`'s primitives verbatim and mirrors its return contract, an
implementer reading the typedef could wire a switch that never handles `'revoked'`.

**Concrete fix:** Add a one-line note in the `verifyCuproj` section: "Note: `cumod.js`'s
`VerifyResult` JSDoc omits `'revoked'`, but `verifyCumod` returns it (Step 4 CRL check);
`verifyCuproj` and the import switch MUST handle all five statuses including `'revoked'`."
No code contract change — just make the implementer aware so the switch is exhaustive.

---

### 4. (NIT) `BUILT_IN_MODULES` is reassigned, risking confusion with the existing global

**Where:** Files touched → "a disk-folder-based `BUILT_IN_MODULES` derivation"; DP-4.

**Problem:** `main.js` already declares `const BUILT_IN_MODULES = getBuiltInModules();` at
module top level (verified). The design's DP-4 proposes deriving the built-in set from the
shipped disk folders instead and names the result `BUILT_IN_MODULES`. If the implementer
reassigns the existing `const`, that is a runtime error; if they shadow it locally, two
different "built-in" definitions coexist (`module-list-installed` / `module-uninstall` still
use the old `getBuiltInModules()`-derived one, while export/reset use the new disk-folder
one). The design explicitly keeps `getBuiltInModules()` for the `builtIn` flag, so two
definitions is intentional — but reusing the same identifier name invites a collision.

**Concrete fix:** Name the new disk-folder set distinctly (e.g. `SHIPPED_MODULE_FOLDERS` or
`BUILT_IN_FOLDER_SET`) and state that the existing `const BUILT_IN_MODULES` is left as-is for
`module-list-installed`/`module-uninstall`. Reference the new name consistently in DP-4, the
Reset flow step 5, and the Atomicity step 4.

---

## Verified Assumptions (checked against source, design is correct)

- **Loader regex** `/const\s+Config\s*=\s*(\{[\s\S]*\})\s*;?\s*$/` is used verbatim by both
  `auto-load-config` and `import-config` in `main.js`. The design's "must end with `};` as
  the last non-whitespace content" constraint and the end-anchor reasoning are **correct**.
  The current `config.example.js` already ends cleanly with `};` + trailing newline (the
  `\s*$` tolerates it).
- **`const Config  = ` double-space writer** — confirmed: `export-config` and `quick-save`
  both write `const Config  = ${JSON.stringify(...)}` (two spaces, no trailing `;`). The
  design's note that Reset copies verbatim and therefore sidesteps the writer form is correct.
- **Path resolvers** `getWwwDir`, `getUserWwwDir`, `getModulesDir`, `getMediaDir`,
  `getConfigPath`, `getPackagesDir`, `getModulesManifestPath` all exist in `main.js` with the
  three-layout behavior the design relies on. `getBackupsDir()` riding `getUserWwwDir()` lands
  in the writable location on all three — correct.
- **`.cumod` envelope** (magic `CUMOD`, uint8 version, uint32LE header length, header JSON,
  zip tail), `createCumod` signs `zipHash`, `verifyCumod` recomputes `zipHash` then verifies
  cert-against-CA and sig-against-`zipHash` then checks the CRL — all match the design's
  claimed format. The `.cuproj` mirror with magic `CUPRJ` is a faithful sibling.
- **`verifyManifestFiles(dir, manifest)`** reads `file.hash` (`if (hash !== file.hash)`),
  returns `{valid, mismatches}` and does **not** throw, and only iterates `manifest.files`
  (so it cannot detect an extra unlisted file). The design's single `hash` field name
  (finding 1 of the prior round) and the separate `assertNoExtraFiles` check (prior finding 2)
  are both justified and correct.
- **Missing-CA-key path**: `verifyCumod` returns
  `{status:'unverified', reason:'No CA public key available for verification'}` when a
  signature+cert are present but `caPublicKeyHex` is falsy. DP-1's "signed but CA key
  unavailable → unverified, import allowed, distinct warning" exactly mirrors this. Correct.
- **`signingOpts` shape** for `module-export`: `{mode:'key', privateKey, certificate}` and
  `{mode:'external', signature, certificate}` — confirmed (see finding 2 for the precise
  external field name).
- **`settings.js` tab wiring**: `systemTabs` ends with `{ id:'module-manager', label:'Modules' }`;
  `#renderTab()` has a `default:` branch that renders per-module schema tabs; `_divider` is
  inserted only between `systemTabs` and `moduleTabs`. Appending `{id:'project',label:'Project'}`
  to `systemTabs` and adding a `case 'project':` to `#renderTab()` (to avoid falling into
  `default:`) is correct and necessary, exactly as the design states. `#renderModuleManager`
  is the pattern to follow for `#renderProject`.
- **Built-in reconciliation**: `getBuiltInModules()` reads the shipped
  `getWwwDir()/modules/modules.json`; a separate hardcoded `builtInNames` array
  (`['chat','emote','audiovisualiser','webcam','image','video','pngtuber']`) lives inside
  `getModulesDir()`. Both exist as the design/HR-8 describe. `modules.json` currently contains
  `scene` and `testmod` plus 20 others — the design's "exclude `scene`, `testmod` counts as
  built-in" handling matches reality.
- **`buildnumber.json`** exists at `editor/buildnumber.json` with a `build` integer — the
  manifest `app.buildNumber` source is real. `APP_VERSION = require('../../package.json').version`
  is confirmed in `main.js`.
- **`config.example.js` audit gaps**: `Name`, `CanvasWidth`, `CanvasHeight` are indeed absent;
  `DefaultScene` is `"Gaming"`; `Scenes` holds the Gaming/JustChatting/BRB demos; `Modules` is
  `["emote","chat","audiovisualiser","scene"]`; `webcam` and `pngtuber` global blocks are
  present. Every row of the audit table is accurate against the live file.
- **`module-install` extraction** uses `zip.extractAllTo(tempDir, true)` into an `os.tmpdir()`
  dir and verifies `file.hash` per entry — the design's reuse of that pattern for import is
  consistent.

---

## Unverified / Wrong Assumptions

- **WRONG (finding 1):** "`module-install` does not show a warning dialog in the main process."
  The code shows a main-process `dialog.showMessageBox` for `tampered` modules. The design
  states this as source-verified; it is not.
- **UNVERIFIED (non-blocking):** The design claims `EditorState.globalConfig` only
  materializes `AudioVisualiser/emote/chat/webcam` and ignores `pngtuber`, used to justify
  removing the `webcam`/`pngtuber` blocks from the example. I did not open
  `settings.js`/`state.js` far enough to confirm the exact `globalConfig` materialization set.
  This is a NIT-level config-example cleanup the design itself flags as "one-line revert if the
  user prefers," and HR-4/CA-* only require a loadable blank slate — not blocking. Recommend
  the implementer confirm the `globalConfig` key set before deleting those two blocks, or just
  retain them as harmless defaults.
- **UNVERIFIED (non-blocking):** `module-browse-key` / `module-browse-cert` handlers (the
  Project tab's optional "Sign with my developer key" reuse) were referenced but not opened in
  this review. The export signing path works unsigned by default (DP-1 common case), so the
  optional-signing wiring is not on the critical path; confirm those channel names exist during
  implementation.

---

## Summary

The design is substantially complete and well-grounded: the manifest schema is pinned to a
single `hash` field, the trust model (DP-1) resolves the designer self-export question
concretely and flags the no-cert fallback as an explicit decision point, the built-in
definition is derived from existing code (and improved to a disk-folder set), the backup
format/location, cross-platform resolvers, large-media streaming approach, exact dialog copy,
and the Node round-trip verification script are all specified. All crypto/format claims check
out against `cumod.js`.

The one substantive issue is a **factually incorrect claim** that `module-install` shows no
main-process dialog (MEDIUM) — it does, and that false "verified against source" note weakens
the DP-2 rationale that cites it. The remaining findings are NITs (precise `signingOpts`
fields, the `'revoked'` typedef gap, and the `BUILT_IN_MODULES` identifier-collision risk).

Count: HIGH = 0, MEDIUM = 1, NIT = 3 → **CHANGES_REQUESTED**. The MEDIUM is a quick prose
correction plus a one-line rationale adjustment; a fast loop-back is warranted so the
implementation guidance does not cite the code incorrectly.
