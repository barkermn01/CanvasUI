---
inclusion: auto
name: CanvasUI .cumod Packaging & Signing
description: Load when working on module packaging, the .cumod binary format, the Ed25519 certificate-authority chain, module install/export/verification, or certificate revocation.
---

# .cumod Packaging & Signing

Modules are distributed as `.zip` (legacy, integrity-checked) or `.cumod` (signed) packages.
Signing proves authorship and detects tampering via an Ed25519 certificate authority.
Implementation: `editor/src/main/cumod.js` (format + crypto), `editor/src/main/main.js`
(install/export/verify IPC), and `tools/*.js` (CA + batch build).

> **Secret:** `tools/ca.key` is the CA private key seed. It is gitignored. Never read,
> print, or embed its contents. Reference it by name only.

## Package contents (inside the zip)

```
manifest.json     # { name, displayName, version, description, files:[{path, hash(sha256)}] }
info.json         # standard module info
<entrypoint>.js   # + any other module files
```

The `files[]` list carries a SHA-256 per file. Install verifies every file's hash; a
mismatch rejects the package.

## .cumod binary format (`cumod.js`)

```
Magic "CUMOD" (5 bytes)
Version 1 (uint8)
Header length (uint32 LE)
Header JSON { name, displayName, version, author, zipHash,
              [signature], [certificate] }
Zip data (remaining bytes)
```

- `zipHash` = SHA-256 of the zip bytes.
- `signature` = Ed25519 signature over `zipHash` (hex), made with the developer key.
- `certificate` = developer cert object (see below), signed by the CA.

Helpers in `cumod.js`: `createCumod`, `parseCumod`, `verifyCumod`, `verifyManifestFiles`,
plus Ed25519 utilities (`ed25519Sign`/`Verify`, key-from-hex), `buildCertPayload`
(canonical, versioned cert payload — `CERT_VERSION = 1`), CA/CRL loaders, and
`compareVersions`.

## Certificate object

```json
{
  "developer": "Name",
  "publicKey": "hex Ed25519",
  "organisation": "Org",
  "website": "...", "email": "...",
  "issuedAt": "ISO", "expiresAt": "ISO",
  "caSignature": "hex — CA signature over the canonical payload"
}
```

The signed payload is a fixed ordered array (`buildCertPayload`): `v, developer, publicKey,
organisation, website, email, issuedAt, expiresAt`. **Field order is the signature
contract** — never reorder; only append under a new `CERT_VERSION`. `ca-sign.js` contains a
copy of this payload builder that must stay byte-identical to `cumod.js`.

## Trust chain (verifyCumod)

```
CA public key (tools/ca.json, bundled) ─ verifies ─► certificate.caSignature
certificate.publicKey ─ verifies ─► header.signature (over zipHash)
zipHash ─ verifies ─► zip bytes
manifest file hashes ─ verify ─► files extracted to disk
```

`verifyCumod(header, zip, caPublicKeyHex)` returns a status:

| Status | Meaning |
|--------|---------|
| `verified` | signature valid, cert signed by trusted CA, hashes intact (returns developer + cert details) |
| `unverified` | no signature present (or no CA key available) — still installable |
| `tampered` | zip hash mismatch, bad/forged cert, or signature failure |
| `revoked` | developer public key is in the CRL — module force-disabled |

`main.js` `verifyInstalledModule()` combines header verification with
`verifyManifestFiles()` against the extracted module dir. Revoked modules get
`disabled:true` and are hidden from the palette (see `palette.js` `revokedModules`).

## Reuse by `.cuproj` project bundles

The `.cuproj` project-bundle format (`editor/src/main/cuproj.js`, see `project-bundles.md`)
**reuses this exact Ed25519 chain unchanged** — it has its own envelope (magic `CUPRJ`) and
`verifyCuproj`, but delegates every crypto primitive to `cumod.js` (`buildCertPayload`,
`ed25519Sign`/`Verify`, `ed25519PublicKeyFromHex`, `loadCrl`, `isRevoked`) so the two formats
can never diverge. A `.cuproj` is verified against the same bundled CA public key via
`cumod.loadCaPublicKey()` and returns the identical five-state result:

- `verified` / `unverified` → **import allowed** (unverified = unsigned, or signed but the CA
  key is unavailable on this machine — the same `{status:'unverified', reason:'No CA public
  key available for verification'}` outcome `verifyCumod` produces; import proceeds after an
  explicit acknowledgement).
- `tampered` / `revoked` → **hard reject** (bundle-level), mirroring the module-level rule.

Each `.cumod` bundled inside a `.cuproj` is additionally re-verified with the normal
`parseCumod` + `verifyCumod` path on import; a `tampered`/`revoked` bundled module aborts the
whole import. `.cuproj` does not touch `cumod.js`'s format, `buildCertPayload`, or the CA
chain.

## CA bundling & paths

- `tools/ca.json` (public key) and `tools/crl.json` are copied into the app as
  `resources/ca.json` / `resources/crl.json` by `electron-builder.json` `extraResources`.
- `cumod.js` resolves them via `process.resourcesPath` when packaged, else
  `tools/ca.json`/`tools/crl.json` in dev. `ca.key` is **never** bundled.

## Developer signing workflow

1. Developer runs `node tools/dev-keygen.js` (or the editor's 🔑 Generate Key & Signing
   Request) → `developer.key` (secret seed hex) + `developer.csr.json`. Never submit the
   `.key`.
2. Submit `developer.csr.json` via the GitHub "Certificate Signing Request" issue template.
3. CA admin runs `node tools/ca-sign.js developer.csr.json` → `developer.cert.json`
   (default 365-day validity), returned to the developer.
4. Developer exports a module (Settings → Modules → 📤 Export) choosing **Sign with Key
   File** (`developer.key` + `developer.cert.json`) → produces a signed `.cumod`.
   **External Signature** mode supports hardware keys (YubiKey/FIPS 140): the app shows the
   `zipHash`, the dev signs it externally, and pastes the hex signature.
- Already-signed modules stay verified forever; expiry only blocks signing *new* modules.
- The same developer key material optionally signs a `.cuproj` export (Settings → Project →
  "Sign with my developer key", default off); otherwise the export is unsigned/integrity-only.

## CA administration

- `node tools/ca-init.js` → generates `tools/ca.key` (secret) + `tools/ca.json` (public).
  Warns if `ca.key` is git-tracked.
- `node tools/ca-sign.js <csr> [out]` → signs a developer CSR.
- Revoke: add the developer's public key hex to `tools/crl.json` `revoked[]` and ship an
  app update; verification then returns `revoked`.
- `node tools/build-cumods.js [--skip=a,b]` → for every built-in module: stamps
  `info.json` version fields, builds the zip + manifest, and signs with the CA key using a
  self-referencing cert (the CA is the "developer" for official modules, ~10-year cert).
  Outputs to `www/modules/.packages/<name>.cumod` (gitignored; regenerated during
  `editor/build.js`).
- `node tools/test-chain.js` → end-to-end check: CA→dev cert→signed .cumod→verify, plus
  tamper/unsigned/wrong-CA negative cases.
- `node tools/test-cuproj.js` → the sibling end-to-end check for `.cuproj`: a signed
  round-trip (verify/manifest-file/bundled-`.cumod` checks) plus modified-file, extra-file,
  tampered-zip, unsigned, and signed-with-no-CA-key negatives, and the `config.example.js`
  blank-slate + dependency guards. Uses runtime temp keys; never reads the CA seed.

## `.packages/` role

`www/modules/.packages/<name>.cumod` holds the signed package for each installed module.
On install, the `.cumod` is copied here; `main.js` uses it later to re-verify the installed
files (hash check against the manifest) and show the badge. Uninstall removes both the
module dir and its `.packages` entry. A `.cuproj` export copies each custom module's
`.packages/<name>.cumod` into the bundle verbatim (built-in packages are never bundled).
