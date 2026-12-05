/**
 * Build script for CanvasUI Stream Manager
 * 
 * Creates a release build that:
 * 1. Strips personal config (channel name, twitch ID, bot names)
 * 2. Packages the Electron app with electron-builder
 * 3. Includes all www/ files needed for the overlay
 * 4. Creates the installer for the target platform
 *
 * Usage: node build.js [--win|--mac|--linux]
 *   With no flag, builds for the OS it is running on. macOS and Linux packages must be
 *   built on those OSes (or in CI); Windows can only build the Windows installer.
 *   Never publishes — releases are created by .github/workflows/release.yml.
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const pngToIco = require('png-to-ico').default;

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(__dirname, 'dist');
const BUILD_WWW = path.join(__dirname, 'build-www');

// Pick the target platform: an explicit flag wins, otherwise the host OS.
const PLATFORM_FLAGS = { '--win': 'win', '--mac': 'mac', '--linux': 'linux' };
const HOST_PLATFORM = { win32: 'win', darwin: 'mac', linux: 'linux' }[process.platform];
const requested = process.argv.slice(2).filter(a => PLATFORM_FLAGS[a]).map(a => PLATFORM_FLAGS[a]);
if (requested.length > 1) {
    console.error('❌ Pass only one of --win, --mac or --linux.');
    process.exit(1);
}
const PLATFORM = requested[0] || HOST_PLATFORM;
if (!PLATFORM) {
    console.error(`❌ Unsupported host platform "${process.platform}". Pass --win, --mac or --linux.`);
    process.exit(1);
}

// Build number: the release workflow sets BUILD_NUMBER (run number + offset, see
// .github/workflows/release.yml). Local builds without it are build 0.
const buildData = { build: 0 };
if (process.env.BUILD_NUMBER !== undefined && process.env.BUILD_NUMBER !== '') {
    if (!/^\d+$/.test(process.env.BUILD_NUMBER)) {
        console.error(`❌ BUILD_NUMBER must be a whole number, got "${process.env.BUILD_NUMBER}".`);
        process.exit(1);
    }
    buildData.build = parseInt(process.env.BUILD_NUMBER, 10);
} else {
    console.log('ℹ️  BUILD_NUMBER not set, so this is a local build (build 0). Set BUILD_NUMBER to number it.');
}

// Update package.json version — read existing version, append build number for display
const pkgPath = path.join(__dirname, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const SEMVER = pkg.version;
const VERSION = `${SEMVER}.${buildData.build}`;

console.log(`🔨 Building CanvasUI Stream Manager v${VERSION} for ${PLATFORM}...\n`);

// Step 0.5: Clean old dist
console.log('🧹 Cleaning old build files...');
if (fs.existsSync(DIST)) {
    fs.rmSync(DIST, { recursive: true });
}

// Step 0: Convert icon.png to icon.ico (only the Windows NSIS installer uses the .ico;
// electron-builder makes the macOS/Linux icons from icon.png itself)
const iconPng = path.join(ROOT, 'icon.png');
const iconIco = path.join(__dirname, 'icon.ico');

async function build() {

if (PLATFORM === 'win') {
    console.log('🎨 Converting icon...');
    const pngBuf = fs.readFileSync(iconPng);
    const icoBuf = await pngToIco(pngBuf);
    fs.writeFileSync(iconIco, icoBuf);
}

// Step 1: Use the example config for distribution
console.log('📝 Creating release config...');

const exampleConfigPath = path.join(ROOT, 'www', 'config.example.js');
const exampleContent = fs.readFileSync(exampleConfigPath, 'utf8');

// The example config uses plain JS (no const export needed for the release)
const releaseConfig = exampleContent;

// Step 2: Copy www/ to build directory
console.log('📂 Copying www/ files...');

if (fs.existsSync(BUILD_WWW)) {
    fs.rmSync(BUILD_WWW, { recursive: true });
}

// Step 2.5: Update built-in module versions and generate signed .cumod packages
console.log('🔏 Updating module versions and building signed .cumod packages...');
try {
    execSync('node tools/build-cumods.js', {
        cwd: ROOT,
        stdio: 'inherit'
    });
} catch (e) {
    console.error('⚠️  .cumod generation failed (modules will show as Unverified):', e.message);
}

// media/ ships as an empty folder; backups/ (local .cuproj auto-backups) never ships
copyDirSync(path.join(ROOT, 'www'), BUILD_WWW, ['media'], ['backups']);

// Write the cleaned config
fs.writeFileSync(path.join(BUILD_WWW, 'config.js'), releaseConfig, 'utf8');

// Also copy config.example.js
fs.copyFileSync(
    path.join(ROOT, 'www', 'config.example.js'),
    path.join(BUILD_WWW, 'config.example.js')
);

// Step 3: Copy config.json for the server
const serverConfig = {
    port: 31589,
    host: "127.0.0.1",
    webroot: "./www"
};
fs.writeFileSync(path.join(BUILD_WWW, '..', 'config.json'), JSON.stringify(serverConfig, null, 4), 'utf8');

console.log('✅ Release files prepared\n');

// Step 4: Run electron-builder
// The build number is written into the packaged package.json as "buildNumber" via
// extraMetadata, so the installed app knows it. That goes in a temporary copy of the
// config, removed afterwards.
console.log('📦 Packaging with electron-builder...');
const builderConfig = JSON.parse(fs.readFileSync(path.join(__dirname, 'electron-builder.json'), 'utf8'));
builderConfig.extraMetadata = { ...(builderConfig.extraMetadata || {}), buildNumber: buildData.build };
const generatedConfig = path.join(__dirname, 'electron-builder.generated.json');
fs.writeFileSync(generatedConfig, JSON.stringify(builderConfig, null, 4), 'utf8');
try {
    execSync(`npx electron-builder --${PLATFORM} --config electron-builder.generated.json --publish never`, {
        cwd: __dirname,
        stdio: 'inherit',
        env: { ...process.env, BUILD_NUMBER: String(buildData.build) }
    });
    console.log(`\n✅ Build complete! v${VERSION} — Check editor/dist/ for the installer.`);
} catch (e) {
    console.error('❌ Build failed:', e.message);
    process.exit(1);
} finally {
    fs.rmSync(generatedConfig, { force: true });
}

// Cleanup
if (fs.existsSync(BUILD_WWW)) {
    fs.rmSync(BUILD_WWW, { recursive: true });
}

}

build().catch(e => { console.error('❌ Build failed:', e.message); process.exit(1); });

// ─── Helpers ──────────────────────────────────────────────────────────────────

// excludeDirs: created empty (contents not copied). skipDirs: left out entirely.
function copyDirSync(src, dest, excludeDirs = [], skipDirs = []) {
    fs.mkdirSync(dest, { recursive: true });
    const entries = fs.readdirSync(src, { withFileTypes: true });

    for (const entry of entries) {
        const srcPath = path.join(src, entry.name);
        const destPath = path.join(dest, entry.name);

        if (entry.isDirectory()) {
            if (skipDirs.includes(entry.name)) {
                continue;
            } else if (excludeDirs.includes(entry.name)) {
                // Create the directory but don't copy contents
                fs.mkdirSync(destPath, { recursive: true });
            } else {
                copyDirSync(srcPath, destPath, excludeDirs, skipDirs);
            }
        } else {
            fs.copyFileSync(srcPath, destPath);
        }
    }
}
