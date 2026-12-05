/**
 * cuproj.js — .cuproj project-bundle binary format read/write/verify
 *
 * A .cuproj captures a complete overlay setup (config.js, the full media/ tree, and the
 * signed .cumod of every custom module in use) inside a signed binary container that reuses
 * the EXACT Ed25519 trust chain and envelope shape as .cumod (see cumod.js). This module owns
 * only the envelope + manifest; every crypto primitive is delegated to cumod.js so the two
 * formats can never diverge.
 *
 * Envelope (mirrors .cumod, distinct magic so the two can never be confused):
 *   Magic:          "CUPRJ" (5 bytes, ascii)
 *   Version:        1 (uint8, 1 byte)
 *   Header length:  uint32LE (4 bytes)
 *   Header JSON:    variable length
 *   Zip data:       rest of file (adm-zip: config.js, manifest.json, media/**, modules/*.cumod)
 *
 * Header JSON:
 *   { format:"cuproj", formatVersion:1, appVersion, buildNumber,
 *     zipHash (sha256 hex of zip data),
 *     signature (hex Ed25519 sig over zipHash, optional),
 *     certificate (developer cert JSON, optional — identical shape to .cumod) }
 *
 * Two-tier integrity (identical to .cumod):
 *   header.zipHash       -> attests the whole zip (and thus manifest.json inside it)
 *   manifest.files[].hash-> attests each extracted file (reused via cumod.verifyManifestFiles)
 *
 * This module is PURE: no electron imports, so tools/test-cuproj.js can require() it directly
 * the same way tools/test-chain.js requires cumod.js.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const cumod = require('./cumod');

const MAGIC = Buffer.from('CUPRJ', 'ascii');
const FORMAT_VERSION = 1;
const HEADER_OFFSET = MAGIC.length + 1 + 4; // 5 + 1 + 4 = 10

// ─── Write ──────────────────────────────────────────────────────────────────

/**
 * Create a .cuproj file.
 *
 * Production path takes `zipPath` (a zip already written to disk) and assembles the envelope
 * with constant memory: stream-hash the zip, write the fixed prefix, then pipe the zip bytes
 * in. It deliberately does NOT reuse cumod.createCumod's Buffer.alloc concat, which would
 * materialize the whole archive in memory (defeats the purpose for multi-hundred-MB projects).
 *
 * `zipBuffer` is a TEST-ONLY branch for small fixtures (buffer concat is fine there).
 *
 * @param {Object} opts
 * @param {string} [opts.zipPath] - Path to the inner zip on disk (production path).
 * @param {Buffer} [opts.zipBuffer] - Inner zip as a buffer (test-only, small fixtures).
 * @param {string} opts.outPath - Destination .cuproj path.
 * @param {string} opts.appVersion - App semver (e.g. "1.5.0").
 * @param {number} opts.buildNumber - The app's build number (0 when running from source).
 * @param {Object} [opts.signingOpts] - null/undefined => unsigned. When present, the same
 *        discriminated shape module-export accepts:
 *          { mode:'key', privateKey:<hex|KeyObject|Buffer>, certificate:<cert JSON> }
 *          { mode:'external', signature:<hex>, certificate:<cert JSON> }
 * @returns {Promise<{ path: string }>}
 */
function createCuproj(opts) {
    const { zipPath, zipBuffer, outPath, appVersion, buildNumber, signingOpts } = opts;

    if (!zipPath && !zipBuffer) {
        return Promise.reject(new Error('createCuproj requires either zipPath or zipBuffer'));
    }
    if (!outPath) {
        return Promise.reject(new Error('createCuproj requires outPath'));
    }

    return computeZipHash({ zipPath, zipBuffer }).then((zipHash) => {
        const header = buildHeader({ appVersion, buildNumber, zipHash, signingOpts });
        const headerJson = Buffer.from(JSON.stringify(header), 'utf8');

        const prefix = Buffer.alloc(HEADER_OFFSET);
        let offset = 0;
        MAGIC.copy(prefix, offset);
        offset += MAGIC.length;
        prefix.writeUInt8(FORMAT_VERSION, offset);
        offset += 1;
        prefix.writeUInt32LE(headerJson.length, offset);

        // Test-only buffer path: small fixtures, simple concat write.
        if (zipBuffer) {
            const buf = Buffer.concat([prefix, headerJson, zipBuffer]);
            fs.writeFileSync(outPath, buf);
            return { path: outPath };
        }

        // Production path: stream the zip bytes in (constant memory).
        return new Promise((resolve, reject) => {
            const out = fs.createWriteStream(outPath);
            out.on('error', reject);
            out.on('finish', () => resolve({ path: outPath }));

            out.write(prefix);
            out.write(headerJson);

            const zipIn = fs.createReadStream(zipPath);
            zipIn.on('error', reject);
            zipIn.pipe(out);
        });
    });
}

/**
 * Build the envelope header, signing zipHash when signingOpts is present.
 * Signs ONLY zipHash via cumod.ed25519Sign; copies certificate verbatim. Performs no CA
 * validation at sign time (that is the importer's job via verifyCuproj).
 */
function buildHeader({ appVersion, buildNumber, zipHash, signingOpts }) {
    const header = {
        format: 'cuproj',
        formatVersion: FORMAT_VERSION,
        appVersion: appVersion || '0.0.0',
        buildNumber: typeof buildNumber === 'number' ? buildNumber : 0,
        zipHash
    };

    if (signingOpts) {
        if (signingOpts.mode === 'key') {
            if (!signingOpts.privateKey || !signingOpts.certificate) {
                throw new Error('Incomplete signing options: mode "key" requires privateKey and certificate');
            }
            header.signature = cumod.ed25519Sign(signingOpts.privateKey, zipHash);
            header.certificate = signingOpts.certificate;
        } else if (signingOpts.mode === 'external') {
            if (!signingOpts.signature || !signingOpts.certificate) {
                throw new Error('Incomplete signing options: mode "external" requires signature and certificate');
            }
            header.signature = signingOpts.signature;
            header.certificate = signingOpts.certificate;
        } else {
            throw new Error(`Unknown signing mode: ${signingOpts.mode}`);
        }
    }

    return header;
}

/**
 * Compute the SHA-256 hex of the zip. Stream-hashes a file (constant memory); hashes a buffer
 * directly for the test-only fixture path.
 * @returns {Promise<string>}
 */
function computeZipHash({ zipPath, zipBuffer }) {
    if (zipBuffer) {
        return Promise.resolve(crypto.createHash('sha256').update(zipBuffer).digest('hex'));
    }
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        const stream = fs.createReadStream(zipPath);
        stream.on('error', reject);
        stream.on('data', (chunk) => hash.update(chunk));
        stream.on('end', () => resolve(hash.digest('hex')));
    });
}

// ─── Read ───────────────────────────────────────────────────────────────────

/**
 * Parse a .cuproj file buffer. Same bounds checks as cumod.parseCumod.
 * @param {Buffer} buf
 * @returns {{ header: Object, zipBuffer: Buffer }}
 */
function parseCuproj(buf) {
    if (buf.length < HEADER_OFFSET) {
        throw new Error('File too small to be a valid .cuproj');
    }
    if (buf.slice(0, MAGIC.length).toString('ascii') !== 'CUPRJ') {
        throw new Error('Invalid .cuproj file: bad magic bytes');
    }

    const version = buf.readUInt8(MAGIC.length);
    if (version !== FORMAT_VERSION) {
        throw new Error(`Unsupported .cuproj version: ${version} (expected ${FORMAT_VERSION})`);
    }

    const headerLen = buf.readUInt32LE(MAGIC.length + 1);
    if (HEADER_OFFSET + headerLen > buf.length) {
        throw new Error('Invalid .cuproj: header length exceeds file size');
    }

    const headerJson = buf.slice(HEADER_OFFSET, HEADER_OFFSET + headerLen).toString('utf8');
    let header;
    try {
        header = JSON.parse(headerJson);
    } catch (e) {
        throw new Error('Invalid .cuproj: malformed header JSON');
    }

    const zipBuffer = buf.slice(HEADER_OFFSET + headerLen);

    return { header, zipBuffer };
}

// ─── Verify ─────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} VerifyResult
 * @property {'verified'|'unverified'|'tampered'|'revoked'|'invalid'} status
 * @property {string} [developer]
 * @property {string} [reason]
 */

/**
 * Verify a parsed .cuproj header against its zip data. Mirrors cumod.verifyCumod's logic
 * exactly, minus the module-specific header fields, delegating EVERY crypto step to cumod.js.
 *
 * @param {Object} header - Parsed header.
 * @param {Buffer} zipBuffer - Zip data.
 * @param {string} [caPublicKeyHex] - CA public key (hex, 32 bytes).
 * @returns {VerifyResult}
 */
function verifyCuproj(header, zipBuffer, caPublicKeyHex) {
    // Step 1: Verify zip hash (tier one — whole archive).
    const computedHash = crypto.createHash('sha256').update(zipBuffer).digest('hex');
    if (computedHash !== header.zipHash) {
        return { status: 'tampered', reason: 'Zip hash mismatch — file has been modified' };
    }

    // Step 2: No signature => unverified (integrity proven, authorship not).
    if (!header.signature || !header.certificate) {
        return { status: 'unverified' };
    }

    // Step 3: Signature present but no CA key available — not a hard reject (matches .cumod).
    if (!caPublicKeyHex) {
        return { status: 'unverified', reason: 'No CA public key available for verification' };
    }

    const cert = header.certificate;

    // Validate certificate structure.
    if (!cert.developer || !cert.publicKey || !cert.caSignature || !cert.issuedAt || !cert.expiresAt) {
        return { status: 'tampered', reason: 'Malformed developer certificate' };
    }

    // Sanity: cert not issued in the future.
    const now = new Date();
    if (now < new Date(cert.issuedAt)) {
        return { status: 'tampered', reason: 'Developer certificate is not yet valid' };
    }

    // Verify CA signature over the certificate payload.
    const certPayload = cumod.buildCertPayload(cert);
    const caKeyObj = cumod.ed25519PublicKeyFromHex(caPublicKeyHex);
    const caSignatureValid = cumod.ed25519Verify(caKeyObj, certPayload, cert.caSignature);
    if (!caSignatureValid) {
        return { status: 'tampered', reason: 'Certificate not signed by trusted CA' };
    }

    // Check revocation.
    const crl = cumod.loadCrl();
    if (cumod.isRevoked(cert.publicKey, crl)) {
        return { status: 'revoked', reason: 'Developer certificate has been revoked', developer: cert.developer };
    }

    // Verify the project signature over zipHash with the developer's key.
    const devKeyObj = cumod.ed25519PublicKeyFromHex(cert.publicKey);
    const sigValid = cumod.ed25519Verify(devKeyObj, header.zipHash, header.signature);
    if (!sigValid) {
        return { status: 'tampered', reason: 'Project signature verification failed' };
    }

    return {
        status: 'verified',
        developer: cert.developer,
        certificate: {
            organisation: cert.organisation || null,
            website: cert.website || null,
            email: cert.email || null,
            issuedAt: cert.issuedAt,
            expiresAt: cert.expiresAt
        }
    };
}

// ─── Manifest ─────────────────────────────────────────────────────────────────

/**
 * Assemble the manifest object. files[] excludes manifest.json itself and is sorted
 * lexicographically by path. The per-file checksum field is `hash` (64-char lowercase hex)
 * so cumod.verifyManifestFiles is reused unchanged.
 *
 * @param {Object} opts
 * @param {Array<{path:string,hash:string}>} opts.files
 * @param {string[]} opts.enabledModules
 * @param {Array<{name:string,kind:string,file?:string}>} opts.requiredModules
 * @param {Array<{name:string,version:string,file:string}>} opts.customModules
 * @param {Array<{path:string,bytes:number}>} opts.media
 * @param {{name:string,defaultScene:string}} opts.project
 * @param {string} opts.appVersion
 * @param {number} opts.buildNumber
 * @returns {Object} manifest
 */
function buildManifest(opts) {
    const {
        files, enabledModules, requiredModules, customModules, media, project,
        appVersion, buildNumber
    } = opts;

    const sortedFiles = (files || [])
        .filter(f => f.path !== 'manifest.json')
        .slice()
        .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

    return {
        format: 'cuproj',
        formatVersion: FORMAT_VERSION,
        createdAt: new Date().toISOString(),
        app: {
            name: 'CanvasUI Stream Manager',
            version: appVersion || '0.0.0',
            buildNumber: typeof buildNumber === 'number' ? buildNumber : 0
        },
        project: {
            name: (project && project.name) || '',
            defaultScene: (project && project.defaultScene) || ''
        },
        enabledModules: enabledModules || [],
        requiredModules: requiredModules || [],
        customModules: customModules || [],
        media: media || [],
        files: sortedFiles
    };
}

/**
 * Second file check that cumod.verifyManifestFiles cannot do (it only iterates
 * manifest.files). Walks the extracted tree and asserts the on-disk set equals
 * manifest.files[].path ∪ {manifest.json}. Any file on disk not in that set is an extra
 * unlisted file (tampering).
 *
 * @param {string} extractDir - Directory the bundle was extracted to.
 * @param {Object} manifest - Parsed manifest.json.
 * @returns {{ valid: boolean, extras: string[] }}
 */
function assertNoExtraFiles(extractDir, manifest) {
    const allowed = new Set(['manifest.json']);
    for (const f of (manifest.files || [])) {
        allowed.add(f.path);
    }

    const onDisk = walkFiles(extractDir);
    const extras = onDisk.filter(p => !allowed.has(p));

    return { valid: extras.length === 0, extras };
}

/**
 * Recursively collect every file path under dir, zip-relative and forward-slash normalized
 * with no leading slash (matches getAllFiles in main.js).
 * @param {string} dir
 * @param {string} base
 * @returns {string[]}
 */
function walkFiles(dir, base = '') {
    const results = [];
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
        const rel = base ? `${base}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
            results.push(...walkFiles(require('path').join(dir, entry.name), rel));
        } else {
            results.push(rel);
        }
    }
    return results;
}

// Built-in modules that ship with the app (excluding the system `scene`). Static on purpose:
// scanning the modules folder at runtime misclassifies installed custom modules as built-in
// where the shipped and user modules dirs are the same folder (Windows, dev).
// Keep in sync with www/modules/ (tools/test-cuproj.js has a drift guard).
const SHIPPED_BUILT_IN_MODULES = [
    'alert', 'audiovisualiser', 'bitcollector', 'chat', 'clock', 'countdown', 'emote',
    'eventticker', 'gamepadbuttons', 'gamepaddpad', 'goalbar', 'hypetrain', 'image',
    'pngtuber', 'poll', 'shoutout', 'spritesheet', 'steeringwheel', 'video', 'viewercount',
    'webcam'
];

const MODULE_NAME_RE = /^[a-z0-9][a-z0-9_-]*$/;

/**
 * Validate manifest.customModules before any filesystem use. The manifest is attacker
 * controlled for unsigned bundles. Rejects unsafe names, built-in/scene names, duplicates, and
 * file paths that resolve outside stagingDir.
 * @returns {string|null} error message, or null when valid
 */
function validateCustomModules(manifest, stagingDir) {
    const list = manifest && manifest.customModules;
    if (list === undefined || list === null) return null;
    if (!Array.isArray(list)) return 'Bundle manifest has an invalid customModules list';
    const root = path.resolve(stagingDir);
    const seen = new Set();
    for (const mod of list) {
        const name = mod && mod.name;
        if (typeof name !== 'string' || !MODULE_NAME_RE.test(name)) {
            return `Bundle contains a module with an invalid name: ${JSON.stringify(name)}`;
        }
        if (name === 'scene' || SHIPPED_BUILT_IN_MODULES.includes(name)) {
            return `Bundle tries to replace the built-in module '${name}'`;
        }
        if (seen.has(name)) return `Bundle lists module '${name}' more than once`;
        seen.add(name);
        const file = mod.file === undefined ? `modules/${name}.cumod` : mod.file;
        if (typeof file !== 'string') return `Bundled module '${name}' has an invalid file path`;
        const resolved = path.resolve(root, file);
        if (!resolved.startsWith(root + path.sep)) {
            return `Bundled module '${name}' points outside the project`;
        }
    }
    return null;
}

module.exports = {
    SHIPPED_BUILT_IN_MODULES,
    MODULE_NAME_RE,
    validateCustomModules,
    createCuproj,
    parseCuproj,
    verifyCuproj,
    buildManifest,
    assertNoExtraFiles,
    MAGIC,
    FORMAT_VERSION,
    HEADER_OFFSET
};
