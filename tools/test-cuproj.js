#!/usr/bin/env node
/**
 * Integration test for the .cuproj project-bundle sign/verify chain.
 * Mirrors tools/test-chain.js: plain node, runtime-generated temp CA + dev keys,
 * console.logs each step, and THROWS on any failed assertion so a failing run exits non-zero.
 *
 * Covered: positive verified round-trip, manifest-file verify, bundled .cumod verify, and
 * negatives for modified file, extra file, tampered zip, unsigned, and signed-with-no-CA-key —
 * plus the config.example.js blank-slate parse, the built-in-list drift guard, and the
 * requiredModules dependency guard (pass + reject).
 *
 * Run: node tools/test-cuproj.js   (from the worktree root)
 *
 * NEVER reads the CA private seed — all signing uses temp keys generated at runtime, exactly
 * like tools/test-chain.js. All fixtures live in an os.tmpdir() scratch dir cleaned up in a finally.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');
const AdmZip = require('../editor/node_modules/adm-zip');
const cumod = require('../editor/src/main/cumod.js');
const cuproj = require('../editor/src/main/cuproj.js');

const REPO_ROOT = path.resolve(__dirname, '..');

function assert(cond, msg) {
    if (!cond) throw new Error('Assertion failed: ' + msg);
}

// SHA-256 hex of a file on disk (matches hashFile in main.js).
function hashFile(p) {
    return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

// Export public key hex (raw 32 bytes) from an Ed25519 KeyObject (same slice as test-chain.js).
function pubHex(kp) {
    return kp.publicKey.export({ type: 'spki', format: 'der' }).slice(12).toString('hex');
}

// Replicates main.js deriveUsedModules(config): scene _type union + Config.Modules, scene always.
function deriveUsedModules(config) {
    const used = new Set();
    used.add('scene');
    if (config && config.Scenes && typeof config.Scenes === 'object') {
        for (const sceneName of Object.keys(config.Scenes)) {
            const scene = config.Scenes[sceneName];
            if (!scene || !scene.modules || typeof scene.modules !== 'object') continue;
            for (const instanceKey of Object.keys(scene.modules)) {
                const entry = scene.modules[instanceKey];
                let type = entry && entry._type;
                if (!type) type = instanceKey.replace(/_\d+$/, '');
                if (type) used.add(type);
            }
        }
    }
    if (config && Array.isArray(config.Modules)) {
        for (const name of config.Modules) {
            if (name) used.add(name);
        }
    }
    return used;
}

// Replicates main.js checkProjectDependencies(manifest), parameterized on the importing app's
// built-in set + version so the test can simulate an older/newer app (VR-13).
function checkProjectDependencies(manifest, builtInModules, appVersion) {
    let required = Array.isArray(manifest.requiredModules) ? manifest.requiredModules : [];
    const bundledCustom = new Set((manifest.customModules || []).map(m => m.name));
    const localBuiltins = new Set(builtInModules.concat(['scene']));
    const missingBuiltins = [];

    for (const req of required) {
        if (req.kind === 'custom') {
            if (!bundledCustom.has(req.name)) {
                return `This project references custom module '${req.name}' but it is not included in the bundle`;
            }
        } else {
            if (!localBuiltins.has(req.name)) {
                missingBuiltins.push(req.name);
            }
        }
    }
    if (missingBuiltins.length) {
        const exportVer = (manifest.app && manifest.app.version) || 'an unknown version';
        return `This project was created with CanvasUI ${exportVer} and uses built-in module(s) '${missingBuiltins.join(', ')}', which this version (${appVersion}) does not have. Update CanvasUI to import it.`;
    }
    return null;
}

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cuproj-test-'));

async function main() {
    // ── 1. Temp CA keypair ──────────────────────────────────────────────────
    const caKp = crypto.generateKeyPairSync('ed25519');
    const caPubHex = pubHex(caKp);
    console.log('CA public key:', caPubHex.slice(0, 16) + '...');

    // ── 2. Temp developer keypair ───────────────────────────────────────────
    const devKp = crypto.generateKeyPairSync('ed25519');
    const devPubHex = pubHex(devKp);
    const devSeedHex = devKp.privateKey.export({ type: 'pkcs8', format: 'der' }).slice(16).toString('hex');
    console.log('Dev public key:', devPubHex.slice(0, 16) + '...');

    // ── 3. CA signs the developer certificate ───────────────────────────────
    const now = new Date();
    const expires = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);
    const cert = {
        certVersion: 1,
        developer: 'TestDesigner',
        publicKey: devPubHex,
        organisation: 'TestOrg',
        issuedAt: now.toISOString(),
        expiresAt: expires.toISOString()
    };
    cert.caSignature = crypto.sign(null, Buffer.from(cumod.buildCertPayload(cert), 'utf8'), caKp.privateKey).toString('hex');
    console.log('Certificate signed by CA');

    // ── 4. Build a fixture setup (config.js + media/ + one signed custom .cumod) ──
    const stage = path.join(scratch, 'stage');
    const mediaDir = path.join(stage, 'media');
    fs.mkdirSync(mediaDir, { recursive: true });

    // Fixture config: a Default scene referencing builtin 'image' and custom 'mycoolwidget',
    // plus a Modules list. Mirrors the {_type} shape buildConfig writes.
    const fixtureConfig = {
        Name: 'Fixture Overlay',
        CanvasWidth: 1920,
        CanvasHeight: 1080,
        DefaultScene: 'Default',
        Modules: ['image', 'mycoolwidget', 'scene'],
        Scenes: {
            Default: {
                obsScene: '',
                transition: { type: 'fade', duration: 0.5 },
                modules: {
                    image_1: { _type: 'image', area: { x: 0, y: 0, width: 100, height: 100 } },
                    mycoolwidget_1: { _type: 'mycoolwidget', area: { x: 10, y: 10, width: 50, height: 50 } }
                }
            }
        }
    };
    const configPath = path.join(stage, 'config.js');
    fs.writeFileSync(configPath, 'const Config = ' + JSON.stringify(fixtureConfig, null, 4) + ';\n', 'utf8');

    // One small media file.
    const mediaFileRel = 'logo.png';
    const mediaPath = path.join(mediaDir, mediaFileRel);
    fs.writeFileSync(mediaPath, Buffer.from('fake png bytes for the fixture media file'));

    // Build a signed .cumod for the custom module via cumod.createCumod + the temp cert.
    const customZipData = Buffer.from('PK\x03\x04 fake zip content for mycoolwidget');
    const cumodBuf = cumod.createCumod({
        zipBuffer: customZipData,
        name: 'mycoolwidget',
        displayName: 'My Cool Widget',
        version: '1.2.0',
        author: 'TestDesigner',
        privateKey: devKp.privateKey,
        certificate: cert
    });
    const modulesDir = path.join(stage, 'modules');
    fs.mkdirSync(modulesDir, { recursive: true });
    const cumodPath = path.join(modulesDir, 'mycoolwidget.cumod');
    fs.writeFileSync(cumodPath, cumodBuf);
    console.log('Fixture setup built (config.js, media/, 1 signed .cumod)');

    // ── 5. Derive requiredModules + build manifest + zip + createCuproj (signed) ──
    const BUILTINS_WITH_IMAGE = ['image', 'alert', 'clock']; // importing app that HAS 'image'
    const used = deriveUsedModules(fixtureConfig);

    const requiredModules = [];
    const customModules = [];
    for (const name of used) {
        if (name === 'mycoolwidget') {
            requiredModules.push({ name, kind: 'custom', file: 'modules/mycoolwidget.cumod' });
            customModules.push({ name, version: '1.2.0', file: 'modules/mycoolwidget.cumod' });
        } else {
            requiredModules.push({ name, kind: 'builtin' });
        }
    }

    // files[] = config.js + each media file + each bundled .cumod (zip-relative, forward slash).
    const files = [
        { path: 'config.js', hash: hashFile(configPath) },
        { path: `media/${mediaFileRel}`, hash: hashFile(mediaPath) },
        { path: 'modules/mycoolwidget.cumod', hash: hashFile(cumodPath) }
    ];
    const media = [{ path: `media/${mediaFileRel}`, bytes: fs.statSync(mediaPath).size }];

    const manifest = cuproj.buildManifest({
        files,
        enabledModules: fixtureConfig.Modules.slice(),
        requiredModules,
        customModules,
        media,
        project: { name: fixtureConfig.Name, defaultScene: fixtureConfig.DefaultScene },
        appVersion: '1.5.0',
        buildNumber: 269
    });

    // requiredModules derivation assertions (VR-13 part 1).
    const reqByName = new Map(manifest.requiredModules.map(r => [r.name, r]));
    assert(reqByName.size === manifest.requiredModules.length, 'requiredModules deduped by name');
    assert(reqByName.get('scene') && reqByName.get('scene').kind === 'builtin', 'scene is builtin');
    assert(reqByName.get('image') && reqByName.get('image').kind === 'builtin', 'image is builtin');
    assert(reqByName.get('mycoolwidget') && reqByName.get('mycoolwidget').kind === 'custom', 'mycoolwidget is custom');
    for (const c of manifest.customModules) {
        assert(fs.existsSync(path.join(stage, c.file)), `bundled .cumod exists for ${c.name}`);
    }
    console.log('requiredModules derivation:', JSON.stringify(manifest.requiredModules.map(r => r.name + ':' + r.kind)));

    // Assemble the inner zip (config.js + manifest.json + media/** + modules/*.cumod).
    const zip = new AdmZip();
    zip.addLocalFile(configPath, '', 'config.js');
    zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'));
    zip.addLocalFile(mediaPath, 'media');
    zip.addLocalFile(cumodPath, 'modules');

    const innerZipPath = path.join(scratch, 'inner.zip');
    zip.writeZip(innerZipPath);

    const cuprojPath = path.join(scratch, 'fixture.cuproj');
    await cuproj.createCuproj({
        zipPath: innerZipPath,
        outPath: cuprojPath,
        appVersion: '1.5.0',
        buildNumber: 269,
        signingOpts: { mode: 'key', privateKey: devSeedHex, certificate: cert }
    });
    console.log('.cuproj created:', fs.statSync(cuprojPath).size, 'bytes (signed)');

    // ── 6. Positive round-trip: parseCuproj + verifyCuproj => verified ───────
    const cuprojBuf = fs.readFileSync(cuprojPath);
    const parsed = cuproj.parseCuproj(cuprojBuf);
    const verdict = cuproj.verifyCuproj(parsed.header, parsed.zipBuffer, caPubHex);
    console.log('Verify (signed, correct CA):', JSON.stringify({ status: verdict.status, developer: verdict.developer }));
    assert(verdict.status === 'verified', 'signed bundle verifies as verified');
    assert(verdict.developer === 'TestDesigner', 'verified bundle reports developer');

    // Extract the inner zip to a tree for the file checks.
    const extractDir = path.join(scratch, 'extracted');
    new AdmZip(parsed.zipBuffer).extractAllTo(extractDir, true);
    const extractedManifest = JSON.parse(fs.readFileSync(path.join(extractDir, 'manifest.json'), 'utf8'));

    // ── 7. verifyManifestFiles over the extracted tree => valid ──────────────
    let fileCheck = cumod.verifyManifestFiles(extractDir, extractedManifest);
    console.log('verifyManifestFiles (clean):', JSON.stringify(fileCheck));
    assert(fileCheck.valid === true, 'manifest file check passes on clean tree');

    // assertNoExtraFiles on the clean tree => valid.
    let extraCheck = cuproj.assertNoExtraFiles(extractDir, extractedManifest);
    assert(extraCheck.valid === true, 'no extra files on clean tree');

    // ── 8. Bundled .cumod verifies ───────────────────────────────────────────
    const bundledCumodBuf = fs.readFileSync(path.join(extractDir, 'modules', 'mycoolwidget.cumod'));
    const cm = cumod.parseCumod(bundledCumodBuf);
    const cmVerdict = cumod.verifyCumod(cm.header, cm.zipBuffer, caPubHex);
    console.log('Bundled .cumod verify:', JSON.stringify({ status: cmVerdict.status, developer: cmVerdict.developer }));
    assert(cmVerdict.status === 'verified', 'bundled .cumod verifies as verified');

    // ── 9. Negative (modified file): flip a byte in an extracted media file ──
    const victim = path.join(extractDir, 'media', mediaFileRel);
    const victimBuf = fs.readFileSync(victim);
    victimBuf[0] ^= 0xFF;
    fs.writeFileSync(victim, victimBuf);
    fileCheck = cumod.verifyManifestFiles(extractDir, extractedManifest);
    console.log('verifyManifestFiles (modified media):', JSON.stringify(fileCheck));
    assert(fileCheck.valid === false, 'modified file => invalid');
    assert(fileCheck.mismatches.some(m => m.includes(`media/${mediaFileRel}`)),
        'mismatch names the modified media file');
    // restore for the next check
    victimBuf[0] ^= 0xFF;
    fs.writeFileSync(victim, victimBuf);

    // ── 10. Negative (extra file): add an unlisted file to the tree ──────────
    const extraPath = path.join(extractDir, 'media', 'sneaky.txt');
    fs.writeFileSync(extraPath, 'unlisted file not in the manifest');
    extraCheck = cuproj.assertNoExtraFiles(extractDir, extractedManifest);
    console.log('assertNoExtraFiles (extra file):', JSON.stringify(extraCheck));
    assert(extraCheck.valid === false, 'extra file => invalid');
    assert(extraCheck.extras.some(p => p.endsWith('media/sneaky.txt')), 'extras names the unlisted file');
    fs.unlinkSync(extraPath);

    // ── 11. Negative (tampered zip): flip a byte in the .cuproj zip region ───
    const tampered = Buffer.from(cuprojBuf);
    tampered[tampered.length - 1] ^= 0xFF; // last byte is inside the zip region
    const tp = cuproj.parseCuproj(tampered);
    const tv = cuproj.verifyCuproj(tp.header, tp.zipBuffer, caPubHex);
    console.log('Verify (tampered zip):', JSON.stringify(tv));
    assert(tv.status === 'tampered', 'tampered zip => tampered');

    // ── 12. Negative (unsigned): pack a .cuproj with signingOpts=null ────────
    const unsignedPath = path.join(scratch, 'unsigned.cuproj');
    await cuproj.createCuproj({
        zipPath: innerZipPath,
        outPath: unsignedPath,
        appVersion: '1.5.0',
        buildNumber: 269,
        signingOpts: null
    });
    const up = cuproj.parseCuproj(fs.readFileSync(unsignedPath));
    const uv = cuproj.verifyCuproj(up.header, up.zipBuffer, caPubHex);
    console.log('Verify (unsigned):', JSON.stringify(uv));
    assert(uv.status === 'unverified', 'unsigned bundle => unverified (integrity-only)');

    // ── 13. Negative (signed, no CA key): verify with caPublicKeyHex=null ────
    const noCa = cuproj.verifyCuproj(parsed.header, parsed.zipBuffer, null);
    console.log('Verify (signed, no CA key):', JSON.stringify(noCa));
    assert(noCa.status === 'unverified', 'signed bundle, no CA key => unverified (import still allowed)');
    assert(noCa.reason && /no ca public key/i.test(noCa.reason), 'reason mentions no CA public key');

    // ── 14. Blank-slate parse of www/config.example.js ───────────────────────
    const examplePath = path.join(REPO_ROOT, 'www', 'config.example.js');
    const exampleSrc = fs.readFileSync(examplePath, 'utf8');
    const m = exampleSrc.match(/const\s+Config\s*=\s*(\{[\s\S]*\})\s*;?\s*$/);
    assert(m, 'config.example.js matches the end-anchored loader regex');
    const exampleConfig = new Function('return ' + m[1])();
    assert(exampleConfig && typeof exampleConfig === 'object', 'config.example.js parses to an object');
    const defaultScene = exampleConfig.Scenes && exampleConfig.Scenes.Default;
    assert(defaultScene && defaultScene.modules && Object.keys(defaultScene.modules).length === 0,
        'blank slate has a single empty Default scene (modules:{})');
    assert(Array.isArray(exampleConfig.Modules) && exampleConfig.Modules.includes('scene'),
        'example Modules includes scene');
    console.log('config.example.js blank-slate parse OK (Modules length ' + exampleConfig.Modules.length + ')');

    // ── 15. Built-in-list drift guard (DP-6) ─────────────────────────────────
    const shippedModulesDir = path.join(REPO_ROOT, 'www', 'modules');
    const shippedBuiltIns = fs.readdirSync(shippedModulesDir, { withFileTypes: true })
        .filter(e => e.isDirectory() && e.name !== '.packages')
        .map(e => e.name)
        .filter(n => n !== 'scene');
    const expectedModules = [...shippedBuiltIns, 'scene'];
    // Order-insensitive except 'scene' must be last in both.
    assert(exampleConfig.Modules[exampleConfig.Modules.length - 1] === 'scene',
        'example Modules ends with scene');
    const exampleSet = new Set(exampleConfig.Modules);
    const expectedSet = new Set(expectedModules);
    assert(exampleSet.size === expectedSet.size, 'example Modules count matches shipped built-ins + scene');
    for (const n of expectedSet) {
        assert(exampleSet.has(n), `example Modules includes shipped built-in '${n}'`);
    }
    for (const n of exampleSet) {
        assert(expectedSet.has(n), `example Modules has no stale entry '${n}' (not a shipped folder)`);
    }
    console.log('Built-in-list drift guard OK (' + shippedBuiltIns.length + ' built-ins + scene)');

    // ── 16. Dependency guard (cross-version), pass + reject (VR-13 part 2) ───
    const okErr = checkProjectDependencies(manifest, BUILTINS_WITH_IMAGE, '1.5.0');
    console.log('Dependency check (app HAS image):', okErr === null ? 'pass' : okErr);
    assert(okErr === null, 'dependency check passes when importing app has image');

    const BUILTINS_NO_IMAGE = ['alert', 'clock']; // older app that LACKS 'image'
    const badErr = checkProjectDependencies(manifest, BUILTINS_NO_IMAGE, '1.4.0');
    console.log('Dependency check (app LACKS image):', badErr);
    assert(typeof badErr === 'string', 'dependency check rejects when a required built-in is missing');
    assert(badErr.includes('image'), 'rejection names the missing built-in (image)');
    assert(badErr.includes('1.5.0'), 'rejection names the exporting app version');

    // Missing-custom reject: a manifest whose required custom module is not bundled.
    const missingCustomManifest = {
        requiredModules: [{ name: 'ghostwidget', kind: 'custom', file: 'modules/ghostwidget.cumod' }],
        customModules: [],
        app: { version: '1.5.0' }
    };
    const customErr = checkProjectDependencies(missingCustomManifest, BUILTINS_WITH_IMAGE, '1.5.0');
    assert(typeof customErr === 'string' && customErr.includes('ghostwidget'),
        'dependency check rejects a required custom module that is not bundled');

    // ── 17. Custom module name/path validation + static built-in list ────────
    const stg = path.join(scratch, 'stg-validate');
    const okMods = { customModules: [{ name: 'my-widget', file: 'modules/my-widget.cumod' }] };
    assert(cuproj.validateCustomModules(okMods, stg) === null, 'valid custom module accepted');
    for (const bad of ['..', '../x', '..\\..\\x', 'a/b', 'Chat', '', 'scene', 'chat', 'image']) {
        const err = cuproj.validateCustomModules({ customModules: [{ name: bad }] }, stg);
        assert(typeof err === 'string', `module name '${bad}' rejected`);
    }
    assert(typeof cuproj.validateCustomModules(
        { customModules: [{ name: 'ok', file: '../../evil.cumod' }] }, stg) === 'string',
        'module file escaping staging dir rejected');
    assert(typeof cuproj.validateCustomModules(
        { customModules: [{ name: 'ok' }, { name: 'ok' }] }, stg) === 'string',
        'duplicate module names rejected');
    // Static list is independent of what is installed in the modules folder.
    const shipped = fs.readdirSync(path.join(__dirname, '..', 'www', 'modules'), { withFileTypes: true })
        .filter(e => e.isDirectory() && e.name !== '.packages' && e.name !== 'scene')
        .map(e => e.name);
    for (const n of cuproj.SHIPPED_BUILT_IN_MODULES) {
        assert(shipped.includes(n), `SHIPPED_BUILT_IN_MODULES '${n}' exists in www/modules`);
    }
    console.log('Custom module validation OK');

    console.log('\nAll tests passed!');
}

main()
    .then(() => {
        try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
        process.exit(0);
    })
    .catch((err) => {
        console.error('\nTEST FAILED:', err.message);
        try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
        process.exit(1);
    });
