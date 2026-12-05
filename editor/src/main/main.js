const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const server = require('./server');

// Disable Media Foundation video capture to allow shared access to virtual cameras
// (XSplit VCam, OBS Virtual Camera). MF takes exclusive locks; DirectShow allows sharing.
app.commandLine.appendSwitch('disable-features', 'MediaFoundationVideoCapture');

// ─── Platform-aware path resolution ──────────────────────────────────────────
// Windows: user data lives inside the install directory (resources/www/)
// macOS/Linux: user data lives in the OS user data directory
function getWwwDir() {
    if (app.isPackaged) {
        if (process.platform === 'win32') {
            // Windows: www is inside the app resources
            return path.join(process.resourcesPath, 'www');
        } else {
            // macOS/Linux: www base is in resources, but user data is in userData
            return path.join(process.resourcesPath, 'www');
        }
    }
    // Dev mode: project root www/
    return path.resolve(__dirname, '..', '..', '..', 'www');
}

function getUserWwwDir() {
    if (app.isPackaged && process.platform !== 'win32') {
        // macOS/Linux: user-writable data goes in userData
        const userDir = path.join(app.getPath('userData'), 'www');
        if (!fs.existsSync(userDir)) {
            fs.mkdirSync(userDir, { recursive: true });
        }
        return userDir;
    }
    // Windows (packaged) or dev mode: same as wwwDir
    return getWwwDir();
}

function getModulesDir() {
    const userWww = getUserWwwDir();
    const modulesDir = path.join(userWww, 'modules');
    // Stale partial list used only for the first-run built-in sync below. The authoritative
    // built-in set for import/export is BUILT_IN_MODULES (derived from the shipped folder set).
    const builtInNames = ['chat', 'emote', 'audiovisualiser', 'webcam', 'image', 'video', 'pngtuber'];

    if (!fs.existsSync(modulesDir)) {
        // First run: copy all built-in modules to user directory
        const builtInModules = path.join(getWwwDir(), 'modules');
        if (fs.existsSync(builtInModules) && userWww !== getWwwDir()) {
            fs.cpSync(builtInModules, modulesDir, { recursive: true });
        } else {
            fs.mkdirSync(modulesDir, { recursive: true });
        }
    } else if (userWww !== getWwwDir()) {
        // Subsequent runs: sync only built-in modules (leave custom ones untouched)
        const builtInModules = path.join(getWwwDir(), 'modules');
        if (fs.existsSync(builtInModules)) {
            // Overwrite built-in module directories
            for (const name of builtInNames) {
                const src = path.join(builtInModules, name);
                const dest = path.join(modulesDir, name);
                if (fs.existsSync(src)) {
                    fs.cpSync(src, dest, { recursive: true });
                }
            }
            // Copy top-level files (modules.json, global.info.json, scene.js, config-validator.js)
            const topFiles = fs.readdirSync(builtInModules, { withFileTypes: true })
                .filter(e => e.isFile());
            for (const file of topFiles) {
                fs.copyFileSync(path.join(builtInModules, file.name), path.join(modulesDir, file.name));
            }
            // Merge modules.json: ensure built-in entries exist without removing custom ones
            const builtInManifest = path.join(builtInModules, 'modules.json');
            const userManifest = path.join(modulesDir, 'modules.json');
            if (fs.existsSync(builtInManifest) && fs.existsSync(userManifest)) {
                try {
                    const builtIn = JSON.parse(fs.readFileSync(builtInManifest, 'utf8'));
                    const user = JSON.parse(fs.readFileSync(userManifest, 'utf8'));
                    const merged = { ...user, ...builtIn };
                    fs.writeFileSync(userManifest, JSON.stringify(merged, null, 4), 'utf8');
                } catch (e) {}
            }
        }
    }
    return modulesDir;
}

function getModulesManifestPath() {
    return path.join(getModulesDir(), 'modules.json');
}

function getMediaDir() {
    const userWww = getUserWwwDir();
    const mediaDir = path.join(userWww, 'media');
    if (!fs.existsSync(mediaDir)) {
        fs.mkdirSync(mediaDir, { recursive: true });
    }
    return mediaDir;
}

function getConfigPath() {
    return path.join(getUserWwwDir(), 'config.js');
}

// Backups directory for .cuproj auto-backups. Rides getUserWwwDir() so it always lands in the
// OS-writable location on every layout (DP-3). Created on demand.
function getBackupsDir() {
    const dir = path.join(getUserWwwDir(), 'backups');
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
    return dir;
}

let mainWindow;

function createWindow() {
    const isDev = !app.isPackaged;

    mainWindow = new BrowserWindow({
        width: 1400,
        height: 900,
        minWidth: 1000,
        minHeight: 700,
        title: 'CanvasUI Stream Manager',
        icon: path.join(__dirname, '..', '..', '..', 'icon.png'),
        frame: isDev,
        titleBarStyle: isDev ? 'default' : 'hidden',
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            devTools: isDev
        }
    });

    mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

    // Grant media permissions (camera, microphone) for the renderer
    mainWindow.webContents.session.setPermissionRequestHandler((webContents, permission, callback, details) => {
        // Always grant media-related permissions
        callback(true);
    });

    mainWindow.webContents.session.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
        return true;
    });

    // Open DevTools in dev mode (detached)
    if (isDev) {
        mainWindow.webContents.openDevTools({ mode: 'detach' });
    }
}

app.whenReady().then(() => {
    // Prevent multiple instances
    const gotLock = app.requestSingleInstanceLock();
    if (!gotLock) {
        app.quit();
        return;
    }

    app.on('second-instance', () => {
        // Focus the existing window if someone tries to open a second instance
        if (mainWindow) {
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.focus();
        }
    });

    createWindow();
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', async () => {
    await server.stopServer();
});

// ─── Module Discovery ─────────────────────────────────────────────────────────

ipcMain.handle('module-discover', () => {
    const modulesDir = getModulesDir();

    try {
        const entries = fs.readdirSync(modulesDir, { withFileTypes: true });
        const modules = [];

        for (const entry of entries) {
            if (!entry.isDirectory()) continue;
            const infoPath = path.join(modulesDir, entry.name, 'info.json');
            if (!fs.existsSync(infoPath)) continue;

            try {
                const content = fs.readFileSync(infoPath, 'utf8');
                const info = JSON.parse(content);
                // Add the directory path for the module loader
                info._dir = entry.name;
                modules.push(info);
            } catch (e) {
                console.warn(`Failed to parse module info: ${entry.name}/info.json`, e.message);
            }
        }

        // Also load global.info.json if present
        const globalInfoPath = path.join(modulesDir, 'global.info.json');
        if (fs.existsSync(globalInfoPath)) {
            try {
                const content = fs.readFileSync(globalInfoPath, 'utf8');
                modules.push(JSON.parse(content));
            } catch (e) {}
        }

        return modules;
    } catch (e) {
        console.warn('Module discovery failed:', e.message);
        return [];
    }
});

// ─── Module Management ────────────────────────────────────────────────────────

const crypto = require('crypto');
const AdmZip = require('adm-zip');
const cumod = require('./cumod');
const cuproj = require('./cuproj');

// Built-in modules are determined from the modules.json shipped with the app.
// NOTE: getBuiltInModules() is retained because it still backs the `builtIn` flag in
// module-list-installed. For the project import/export feature, the authoritative built-in
// set is the shipped FOLDER set under getWwwDir()/modules (see BUILT_IN_MODULES below), which
// cannot be fooled by a user editing modules.json. Do not conflate the two. There is also a
// stale hardcoded builtInNames array inside getModulesDir() used only for the first-run sync —
// the shipped folder set here is authoritative for this feature; getModulesDir()'s array is
// out of scope and intentionally left as-is.
function getBuiltInModules() {
    try {
        const manifestPath = path.join(getWwwDir(), 'modules', 'modules.json');
        if (fs.existsSync(manifestPath)) {
            const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
            return Object.keys(manifest).filter(k => k !== 'scene');
        }
    } catch (e) {}
    return ['chat', 'emote', 'audiovisualiser', 'webcam', 'image', 'video', 'pngtuber'];
}

// Authoritative built-in set for import/export (DP-4): the real directories that shipped under
// getWwwDir()/modules, excluding .packages and the system `scene`. Derived from disk rather
// than from a user-editable modules.json key list. Computed lazily at the point of use so it is
// read AFTER the first-run module sync has populated getWwwDir()/modules.
// (Static shipped list: a folder scan would classify installed custom modules as built-in
// where the shipped and user modules dirs are the same folder.)
const BUILT_IN_MODULES = cuproj.SHIPPED_BUILT_IN_MODULES.slice();
const APP_VERSION = require('../../package.json').version;

function hashFile(filePath) {
    const content = fs.readFileSync(filePath);
    return crypto.createHash('sha256').update(content).digest('hex');
}

function getAllFiles(dir, base = '') {
    const results = [];
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
        const rel = base ? `${base}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
            results.push(...getAllFiles(path.join(dir, entry.name), rel));
        } else {
            results.push(rel);
        }
    }
    return results;
}

function getPackagesDir() {
    const dir = path.join(getModulesDir(), '.packages');
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
    return dir;
}

// List installed modules with built-in flag and verification status
ipcMain.handle('module-list-installed', () => {
    const modulesDir = getModulesDir();
    const packagesDir = getPackagesDir();
    const caPublicKey = cumod.loadCaPublicKey();

    try {
        const entries = fs.readdirSync(modulesDir, { withFileTypes: true });
        const modules = [];

        for (const entry of entries) {
            if (!entry.isDirectory()) continue;
            if (entry.name === '.packages') continue;
            const infoPath = path.join(modulesDir, entry.name, 'info.json');
            if (!fs.existsSync(infoPath)) continue;

            try {
                const info = JSON.parse(fs.readFileSync(infoPath, 'utf8'));
                const modData = {
                    name: info.name || entry.name,
                    displayName: info.displayName || entry.name,
                    icon: info.icon || '📦',
                    description: info.description || '',
                    version: info.version || null,
                    builtForVersion: info.builtForVersion || null,
                    dir: entry.name,
                    builtIn: BUILT_IN_MODULES.includes(entry.name),
                    verification: { status: 'unverified' }
                };

                // Verify all modules that have a .cumod in .packages/
                const cumodPath = path.join(packagesDir, `${entry.name}.cumod`);
                if (fs.existsSync(cumodPath)) {
                    modData.verification = verifyInstalledModule(entry.name, cumodPath, caPublicKey);
                }

                // Force-hide revoked modules
                if (modData.verification.status === 'revoked') {
                    modData.disabled = true;
                }

                modules.push(modData);
            } catch (e) {}
        }

        return { appVersion: APP_VERSION, modules };
    } catch (e) {
        return { appVersion: APP_VERSION, modules: [] };
    }
});

/**
 * Verify an installed module against its stored .cumod package.
 */
function verifyInstalledModule(moduleName, cumodPath, caPublicKey) {
    try {
        const buf = fs.readFileSync(cumodPath);
        const { header, zipBuffer } = cumod.parseCumod(buf);

        // Verify header (cert chain + signature)
        const headerResult = cumod.verifyCumod(header, zipBuffer, caPublicKey);
        if (headerResult.status === 'tampered') {
            return headerResult;
        }

        // Extract manifest from zip and verify files on disk
        const zip = new AdmZip(zipBuffer);
        const manifestEntry = zip.getEntry('manifest.json');
        if (!manifestEntry) {
            return { status: 'tampered', reason: 'No manifest.json in package' };
        }

        const manifest = JSON.parse(manifestEntry.getData().toString('utf8'));
        const modulesDir = getModulesDir();
        const moduleDir = path.join(modulesDir, moduleName);
        const fileResult = cumod.verifyManifestFiles(moduleDir, manifest);

        if (!fileResult.valid) {
            return {
                status: 'tampered',
                reason: `Files modified: ${fileResult.mismatches.join(', ')}`,
                developer: headerResult.developer
            };
        }

        return headerResult;
    } catch (e) {
        return { status: 'tampered', reason: e.message };
    }
}

// Install module from .cumod or .zip
ipcMain.handle('module-install', async (event) => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
        title: 'Install Module Package',
        filters: [
            { name: 'Module Package', extensions: ['cumod', 'zip'] }
        ],
        properties: ['openFile']
    });

    if (canceled || !filePaths[0]) return { success: false, error: 'Cancelled' };

    const filePath = filePaths[0];
    const ext = path.extname(filePath).toLowerCase();
    const modulesDir = getModulesDir();

    try {
        let zipBuffer;
        let header = null;

        if (ext === '.cumod') {
            // Parse .cumod format
            const buf = fs.readFileSync(filePath);
            const parsed = cumod.parseCumod(buf);
            header = parsed.header;
            zipBuffer = parsed.zipBuffer;

            // Verify certificate chain + signature
            const caCert = cumod.loadCaPublicKey();
            const verification = cumod.verifyCumod(header, zipBuffer, caCert);

            // Store verification result to return to UI
            // (we still allow install of unverified/tampered — just warn)
            if (verification.status === 'tampered') {
                // Ask user if they want to proceed
                const { response } = await dialog.showMessageBox({
                    type: 'warning',
                    title: 'Module Verification Failed',
                    message: `This module failed verification:\n\n${verification.reason}\n\nInstall anyway?`,
                    buttons: ['Cancel', 'Install Anyway'],
                    defaultId: 0,
                    cancelId: 0
                });
                if (response === 0) return { success: false, error: 'Cancelled' };
            }
        } else {
            // Legacy .zip format
            zipBuffer = fs.readFileSync(filePath);
        }

        // Extract zip to temp directory
        const tempDir = path.join(require('os').tmpdir(), 'canvasui_module_install_' + Date.now());
        fs.mkdirSync(tempDir, { recursive: true });

        const zip = new AdmZip(zipBuffer);
        zip.extractAllTo(tempDir, true);

        // Check for manifest.json
        const manifestPath = path.join(tempDir, 'manifest.json');
        if (!fs.existsSync(manifestPath)) {
            fs.rmSync(tempDir, { recursive: true });
            return { success: false, error: 'No manifest.json found in package' };
        }

        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        if (!manifest.name || !manifest.files) {
            fs.rmSync(tempDir, { recursive: true });
            return { success: false, error: 'Invalid manifest: missing name or files' };
        }

        // Verify file integrity (manifest hashes)
        for (const file of manifest.files) {
            const fp = path.join(tempDir, file.path);
            if (!fs.existsSync(fp)) {
                fs.rmSync(tempDir, { recursive: true });
                return { success: false, error: `Missing file: ${file.path}` };
            }
            const hash = hashFile(fp);
            if (hash !== file.hash) {
                fs.rmSync(tempDir, { recursive: true });
                return { success: false, error: `Integrity check failed for: ${file.path}` };
            }
        }

        // Check info.json exists
        const infoPath = path.join(tempDir, 'info.json');
        if (!fs.existsSync(infoPath)) {
            fs.rmSync(tempDir, { recursive: true });
            return { success: false, error: 'No info.json found in package' };
        }

        // Install: copy to modules directory
        const destDir = path.join(modulesDir, manifest.name);
        if (fs.existsSync(destDir)) {
            fs.rmSync(destDir, { recursive: true });
        }
        fs.mkdirSync(destDir, { recursive: true });

        // Copy all files (except manifest.json itself)
        for (const file of manifest.files) {
            const src = path.join(tempDir, file.path);
            const dest = path.join(destDir, file.path);
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.copyFileSync(src, dest);
        }

        // Store .cumod in .packages/ for future verification
        if (ext === '.cumod') {
            const packagesDir = getPackagesDir();
            fs.copyFileSync(filePath, path.join(packagesDir, `${manifest.name}.cumod`));
        }

        // Update modules.json
        const modulesJsonPath = getModulesManifestPath();
        let modulesJson = {};
        if (fs.existsSync(modulesJsonPath)) {
            modulesJson = JSON.parse(fs.readFileSync(modulesJsonPath, 'utf8'));
        }
        modulesJson[manifest.name] = `${manifest.name}/info.json`;
        fs.writeFileSync(modulesJsonPath, JSON.stringify(modulesJson, null, 4), 'utf8');

        // Cleanup temp
        fs.rmSync(tempDir, { recursive: true });

        return { success: true, name: manifest.name, displayName: manifest.displayName || manifest.name };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

// Export module as .cumod (with signing options)
ipcMain.handle('module-export', async (event, moduleName, signingOpts) => {
    const modulesDir = getModulesDir();
    const moduleDir = path.join(modulesDir, moduleName);

    if (!fs.existsSync(moduleDir)) {
        return { success: false, error: 'Module not found' };
    }

    // Pick save location
    const { canceled, filePath: savePath } = await dialog.showSaveDialog({
        title: 'Export Module Package',
        defaultPath: `${moduleName}.cumod`,
        filters: [
            { name: 'CanvasUI Module', extensions: ['cumod'] },
            { name: 'Legacy Zip', extensions: ['zip'] }
        ]
    });

    if (canceled || !savePath) return { success: false, error: 'Cancelled' };

    try {
        // Read info.json for metadata
        const infoPath = path.join(moduleDir, 'info.json');
        const info = fs.existsSync(infoPath) ? JSON.parse(fs.readFileSync(infoPath, 'utf8')) : {};

        // Get all files in the module directory
        const files = getAllFiles(moduleDir);

        // Generate manifest with hashes
        const manifest = {
            name: moduleName,
            displayName: info.displayName || moduleName,
            version: info.version || '1.0.0',
            description: info.description || '',
            files: files.map(f => ({
                path: f,
                hash: hashFile(path.join(moduleDir, f))
            }))
        };

        // Create zip buffer
        const zip = new AdmZip();

        // Add module files
        for (const file of files) {
            const fullPath = path.join(moduleDir, file);
            const dirInZip = path.dirname(file) === '.' ? '' : path.dirname(file).replace(/\\/g, '/');
            zip.addLocalFile(fullPath, dirInZip);
        }

        // Add manifest
        zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'));

        const zipBuffer = zip.toBuffer();

        // Determine output format
        const saveExt = path.extname(savePath).toLowerCase();

        if (saveExt === '.zip') {
            // Legacy zip export
            fs.writeFileSync(savePath, zipBuffer);
        } else {
            // .cumod format
            const cumodOpts = {
                zipBuffer,
                name: moduleName,
                displayName: info.displayName || moduleName,
                version: info.version || '1.0.0',
                author: info.author || ''
            };

            // Apply signing if provided
            if (signingOpts && signingOpts.mode === 'key') {
                // privateKey is a hex seed string, certificate is a JSON object
                const seed = Buffer.from(signingOpts.privateKey, 'hex');
                cumodOpts.privateKey = crypto.createPrivateKey({
                    key: Buffer.concat([
                        Buffer.from('302e020100300506032b657004220420', 'hex'),
                        seed
                    ]),
                    format: 'der',
                    type: 'pkcs8'
                });
                cumodOpts.certificate = signingOpts.certificate;
            } else if (signingOpts && signingOpts.mode === 'external') {
                cumodOpts.externalSignature = signingOpts.signature;
                cumodOpts.externalCertificate = signingOpts.certificate;
            }

            const cumodBuffer = cumod.createCumod(cumodOpts);
            fs.writeFileSync(savePath, cumodBuffer);
        }

        return { success: true, path: savePath };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

// Uninstall a module
ipcMain.handle('module-uninstall', (event, moduleName) => {
    if (BUILT_IN_MODULES.includes(moduleName)) {
        return { success: false, error: 'Cannot uninstall built-in modules' };
    }

    const modulesDir = getModulesDir();
    const moduleDir = path.join(modulesDir, moduleName);

    if (!fs.existsSync(moduleDir)) {
        return { success: false, error: 'Module not found' };
    }

    try {
        // Remove directory
        fs.rmSync(moduleDir, { recursive: true });

        // Remove stored .cumod package
        const cumodPath = path.join(getPackagesDir(), `${moduleName}.cumod`);
        if (fs.existsSync(cumodPath)) {
            fs.unlinkSync(cumodPath);
        }

        // Remove from modules.json
        const modulesJsonPath = getModulesManifestPath();
        if (fs.existsSync(modulesJsonPath)) {
            const modulesJson = JSON.parse(fs.readFileSync(modulesJsonPath, 'utf8'));
            delete modulesJson[moduleName];
            fs.writeFileSync(modulesJsonPath, JSON.stringify(modulesJson, null, 4), 'utf8');
        }

        return { success: true };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

// Browse for signing key file (Ed25519 seed hex)
ipcMain.handle('module-browse-key', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
        title: 'Select Private Key',
        filters: [{ name: 'Key File', extensions: ['key'] }],
        properties: ['openFile']
    });
    if (canceled || !filePaths[0]) return null;
    return fs.readFileSync(filePaths[0], 'utf8').trim();
});

// Browse for certificate file (JSON)
ipcMain.handle('module-browse-cert', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
        title: 'Select Signed Certificate (.cert.json)',
        filters: [{ name: 'Certificate JSON', extensions: ['json'] }],
        properties: ['openFile']
    });
    if (canceled || !filePaths[0]) return null;
    try {
        const cert = JSON.parse(fs.readFileSync(filePaths[0], 'utf8'));
        // Validate it's a signed certificate, not a CSR
        if (!cert.caSignature || !cert.issuedAt || !cert.expiresAt) {
            return { error: 'This looks like a CSR (signing request), not a signed certificate. You need the .cert.json file returned by the CA administrator.' };
        }
        return cert;
    } catch (e) {
        return null;
    }
});

// Generate developer keypair + CSR
ipcMain.handle('module-generate-keypair', async (event, opts) => {
    const { developer, organisation, website, email } = opts;

    if (!developer) return { success: false, error: 'Developer name is required' };

    // Pick save directory
    const { canceled, filePaths } = await dialog.showOpenDialog({
        title: 'Choose where to save your developer key',
        properties: ['openDirectory']
    });
    if (canceled || !filePaths[0]) return { success: false, error: 'Cancelled' };

    const outputDir = filePaths[0];

    try {
        // Generate Ed25519 keypair
        const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');

        // Export raw bytes
        const pubRaw = publicKey.export({ type: 'spki', format: 'der' });
        const pubHex = pubRaw.slice(12).toString('hex');

        const privRaw = privateKey.export({ type: 'pkcs8', format: 'der' });
        const seedHex = privRaw.slice(16).toString('hex');

        // Write private key
        const keyPath = path.join(outputDir, 'developer.key');
        fs.writeFileSync(keyPath, seedHex, 'utf8');

        // Write CSR
        const csr = {
            developer,
            publicKey: pubHex,
            algorithm: 'Ed25519',
            createdAt: new Date().toISOString()
        };
        if (organisation) csr.organisation = organisation;
        if (website) csr.website = website;
        if (email) csr.email = email;

        const csrPath = path.join(outputDir, 'developer.csr.json');
        fs.writeFileSync(csrPath, JSON.stringify(csr, null, 2), 'utf8');

        return {
            success: true,
            keyPath,
            csrPath,
            publicKey: pubHex
        };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

// ─── Config File Operations ───────────────────────────────────────────────────

// Open modules directory in file explorer
ipcMain.handle('open-modules-dir', () => {
    const modulesDir = getModulesDir();
    require('electron').shell.openPath(modulesDir);
});

// Open a URL in the OS default browser
ipcMain.handle('open-external-url', (event, url) => {
    if (url && (url.startsWith('https://') || url.startsWith('http://'))) {
        require('electron').shell.openExternal(url);
    }
});

// Auto-load default config on startup
ipcMain.handle('auto-load-config', () => {
    const configPath = getConfigPath();

    try {
        if (!fs.existsSync(configPath)) return null;

        const content = fs.readFileSync(configPath, 'utf8');
        const match = content.match(/const\s+Config\s*=\s*(\{[\s\S]*\})\s*;?\s*$/);
        if (!match) return null;

        const configObj = new Function(`return ${match[1]}`)();
        return { config: configObj, path: configPath };
    } catch (e) {
        console.error('Auto-load config failed:', e.message);
        return null;
    }
});

ipcMain.handle('import-config', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Open Config',
        filters: [{ name: 'JavaScript', extensions: ['js'] }],
        properties: ['openFile']
    });
    if (result.canceled) return null;

    const content = fs.readFileSync(result.filePaths[0], 'utf8');
    const match = content.match(/const\s+Config\s*=\s*(\{[\s\S]*\})\s*;?\s*$/);
    if (!match) return { error: 'Could not parse config file' };

    try {
        const configObj = new Function(`return ${match[1]}`)();
        return { config: configObj, path: result.filePaths[0] };
    } catch (e) {
        return { error: `Parse error: ${e.message}` };
    }
});

ipcMain.handle('export-config', async (event, configData) => {
    const result = await dialog.showSaveDialog(mainWindow, {
        title: 'Save Config As',
        defaultPath: 'config.js',
        filters: [{ name: 'JavaScript', extensions: ['js'] }]
    });
    if (result.canceled) return false;

    const output = `const Config  = ${JSON.stringify(configData, null, 4)}`;
    fs.writeFileSync(result.filePath, output, 'utf8');

    // Notify connected clients to reload
    if (server.isRunning()) {
        server.broadcastReload();
    }

    return true;
});

ipcMain.handle('pick-media', async (event, type) => {
    let filters;
    if (type === 'image') {
        filters = [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'] }];
    } else if (type === 'video') {
        filters = [{ name: 'Videos', extensions: ['mp4', 'webm', 'ogg', 'mov', 'mkv', 'avi'] }];
    } else {
        filters = [
            { name: 'All Media', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'mp4', 'webm', 'ogg', 'mov', 'mkv', 'avi'] },
            { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'] },
            { name: 'Videos', extensions: ['mp4', 'webm', 'ogg', 'mov', 'mkv', 'avi'] }
        ];
    }

    const result = await dialog.showOpenDialog(mainWindow, {
        title: `Select ${type === 'all' ? 'Media' : type}`,
        filters,
        properties: ['openFile']
    });
    if (result.canceled) return null;
    return result.filePaths[0];
});

ipcMain.handle('quick-save', async (event, { configData, savePath }) => {
    try {
        const output = `const Config  = ${JSON.stringify(configData, null, 4)}`;
        fs.writeFileSync(savePath, output, 'utf8');

        // Notify connected clients to reload
        if (server.isRunning()) {
            const count = server.broadcastReload();
            console.log(`Config saved, notified ${count} client(s) to reload`);
        }

        return true;
    } catch (e) {
        return false;
    }
});

// ─── Media Operations ─────────────────────────────────────────────────────────

ipcMain.handle('media-list', (event, subPath) => {
    const mediaDir = getMediaDir();
    const browsePath = subPath ? path.join(mediaDir, subPath) : mediaDir;

    // Security: ensure we stay inside media dir
    if (!browsePath.startsWith(mediaDir)) return [];

    try {
        const entries = fs.readdirSync(browsePath, { withFileTypes: true });
        const items = [];

        // Add directories first
        entries.filter(e => e.isDirectory()).forEach(e => {
            const relativePath = subPath ? `${subPath}/${e.name}` : e.name;
            items.push({
                name: e.name,
                path: relativePath,
                type: 'directory'
            });
        });

        // Then files
        entries.filter(e => e.isFile()).forEach(e => {
            const ext = path.extname(e.name).toLowerCase();
            if (!['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.mp4', '.webm', '.ogg', '.mov', '.mkv', '.avi'].includes(ext)) return;

            const filePath = path.join(browsePath, e.name);
            const stat = fs.statSync(filePath);
            const isVideo = ['.mp4', '.webm', '.ogg', '.mov', '.mkv', '.avi'].includes(ext);
            const webPath = subPath ? `/media/${subPath}/${e.name}` : `/media/${e.name}`;

            items.push({
                name: e.name,
                path: webPath,
                fullPath: filePath,
                size: stat.size,
                type: isVideo ? 'video' : 'image',
                modified: stat.mtimeMs
            });
        });

        return items;
    } catch (e) {
        return [];
    }
});

ipcMain.handle('media-create-dir', (event, dirName, subPath) => {
    const mediaDir = getMediaDir();
    const parentDir = subPath ? path.join(mediaDir, subPath) : mediaDir;
    const newDir = path.join(parentDir, dirName);

    // Security
    if (!newDir.startsWith(mediaDir)) return { success: false, error: 'Invalid path' };

    try {
        fs.mkdirSync(newDir, { recursive: true });
        return { success: true };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

// Watch media folder for external changes
let mediaWatcher = null;
function startMediaWatcher() {
    const mediaDir = getMediaDir();
    try {
        if (mediaWatcher) mediaWatcher.close();
        mediaWatcher = fs.watch(mediaDir, { recursive: true }, () => {
            // Notify renderer to refresh media panel
            if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send('media-changed');
            }
        });
    } catch (e) {
        console.warn('Could not watch media folder:', e.message);
    }
}

// Start watcher after app is ready
app.whenReady().then(() => {
    setTimeout(startMediaWatcher, 2000);
});

ipcMain.handle('media-upload', async (event, filePaths) => {
    const mediaDir = getMediaDir();
    const results = [];
    for (const src of filePaths) {
        const name = path.basename(src);
        const dest = path.join(mediaDir, name);
        try {
            fs.copyFileSync(src, dest);
            results.push({ success: true, name, path: `/media/${name}` });
        } catch (e) {
            results.push({ success: false, name, error: e.message });
        }
    }
    return results;
});

ipcMain.handle('media-delete', (event, fileName) => {
    const mediaDir = getMediaDir();
    const filePath = path.join(mediaDir, fileName);
    // Security: ensure it's inside media dir
    if (!filePath.startsWith(mediaDir)) return { success: false, error: 'Invalid path' };
    try {
        fs.unlinkSync(filePath);
        return { success: true };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

ipcMain.handle('media-delete-dir', (event, dirPath) => {
    const mediaDir = getMediaDir();
    const fullPath = path.join(mediaDir, dirPath);
    // Security: ensure it's inside media dir and not the media dir itself
    if (!fullPath.startsWith(mediaDir) || fullPath === mediaDir) return { success: false, error: 'Invalid path' };
    try {
        fs.rmSync(fullPath, { recursive: true, force: true });
        return { success: true };
    } catch (e) {
        return { success: false, error: e.message };
    }
});

ipcMain.handle('media-drop', async (event, fileDataArray, subPath) => {
    const mediaDir = getMediaDir();
    const targetDir = subPath ? path.join(mediaDir, subPath) : mediaDir;
    if (!targetDir.startsWith(mediaDir)) return [];

    const results = [];
    for (const filePath of fileDataArray) {
        const name = path.basename(filePath);
        const dest = path.join(targetDir, name);
        try {
            fs.copyFileSync(filePath, dest);
            const webPath = subPath ? `/media/${subPath}/${name}` : `/media/${name}`;
            results.push({ success: true, name, path: webPath });
        } catch (e) {
            results.push({ success: false, name, error: e.message });
        }
    }
    return results;
});

// ─── Server Operations ────────────────────────────────────────────────────────

ipcMain.handle('server-start', async (event, options) => {
    try {
        const result = await server.startServer(options);
        return { success: true, ...result };
    } catch (e) {
        console.warn('Server start failed:', e.message);
        return { success: false, error: e.message };
    }
});

ipcMain.handle('server-stop', async () => {
    await server.stopServer();
    return { success: true };
});

ipcMain.handle('server-status', () => {
    return {
        running: server.isRunning(),
        clients: server.getClientCount()
    };
});

ipcMain.handle('server-reload', () => {
    if (!server.isRunning()) return { success: false, error: 'Server not running' };
    const count = server.broadcastReload();
    return { success: true, clients: count };
});

ipcMain.handle('server-broadcast-raw', (event, data) => {
    if (!server.isRunning()) return { success: false, error: 'Server not running' };
    const count = server.broadcastRaw(data);
    return { success: true, clients: count };
});

// ─── Project Import / Export / Reset ──────────────────────────────────────────

const os = require('os');

// Read the app's build number. Packaged builds carry it in package.json ("buildNumber",
// written by build.js); running from source has none, so it's 0.
function getBuildNumber() {
    try {
        const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', 'package.json'), 'utf8'));
        if (Number.isInteger(pkg.buildNumber)) return pkg.buildNumber;
    } catch (e) {}
    return 0;
}

// Parse config.js at getConfigPath() using the same end-anchored loader regex as
// auto-load-config. Returns the config object, or null if missing/unparseable.
function readProjectConfig() {
    const configPath = getConfigPath();
    if (!fs.existsSync(configPath)) return null;
    const content = fs.readFileSync(configPath, 'utf8');
    const match = content.match(/const\s+Config\s*=\s*(\{[\s\S]*\})\s*;?\s*$/);
    if (!match) return null;
    try {
        return new Function(`return ${match[1]}`)();
    } catch (e) {
        return null;
    }
}

// Parse an UNTRUSTED config.js (e.g. one staged from an imported bundle) without executing
// it: the editor always saves `const Config = <JSON>`, so JSON.parse is enough. Returns
// null if the file is missing or not plain JSON, so callers can fail closed.
function readConfigAsJson(configPath) {
    try {
        if (!fs.existsSync(configPath)) return null;
        const content = fs.readFileSync(configPath, 'utf8');
        const match = content.match(/const\s+Config\s*=\s*(\{[\s\S]*\})\s*;?\s*$/);
        if (!match) return null;
        const parsed = JSON.parse(match[1]);
        return (parsed && typeof parsed === 'object') ? parsed : null;
    } catch (e) {
        return null;
    }
}

// Derive the de-duplicated set of module type ids the config uses: every scene-referenced
// _type (fallback: instance key minus a trailing _<n>) plus every config.Modules entry.
// "scene" is always included.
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

// Enumerate installed custom modules: dirs under getModulesDir() excluding .packages, not in
// BUILT_IN_MODULES, with a valid info.json. Returns [{ name, info }].
function listCustomModules() {
    const modulesDir = getModulesDir();
    const result = [];
    let entries;
    try {
        entries = fs.readdirSync(modulesDir, { withFileTypes: true });
    } catch (e) {
        return result;
    }
    for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        if (entry.name === '.packages') continue;
        if (BUILT_IN_MODULES.includes(entry.name)) continue;
        const infoPath = path.join(modulesDir, entry.name, 'info.json');
        if (!fs.existsSync(infoPath)) continue;
        try {
            const info = JSON.parse(fs.readFileSync(infoPath, 'utf8'));
            result.push({ name: entry.name, info });
        } catch (e) {}
    }
    return result;
}

function sendProjectProgress(phase, message) {
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('project-progress', { phase, message });
    }
}

function timestampName() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

// Rewrite modules.json once via tmp+rename.
function writeModulesManifest(modulesJson) {
    const manifestPath = getModulesManifestPath();
    const tmp = `${manifestPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(modulesJson, null, 4), 'utf8');
    fs.renameSync(tmp, manifestPath);
}

function readModulesManifest() {
    const manifestPath = getModulesManifestPath();
    if (fs.existsSync(manifestPath)) {
        try { return JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch (e) {}
    }
    return {};
}

/**
 * Pack the current project into a .cuproj at destPath. Shared by Export, "Export Current",
 * and the auto-backup. Returns { success, path, warnings } or { success:false, error }.
 */
async function packProject({ destPath, signingOpts }) {
    const warnings = [];
    const configPath = getConfigPath();

    if (!fs.existsSync(configPath)) {
        return { success: false, error: 'No config.js found to export' };
    }

    const config = readProjectConfig();
    if (!config) {
        return { success: false, error: 'Could not parse config.js' };
    }

    const mediaDir = getMediaDir();
    const packagesDir = getPackagesDir();

    // Derive used modules and classify builtin/custom against the exporting app's built-ins.
    const used = deriveUsedModules(config);
    const customInstalled = listCustomModules();
    const customByName = new Map(customInstalled.map(m => [m.name, m]));

    const requiredModules = [];
    const customModules = [];
    const bundledCumods = []; // { name, srcPath, zipFile }

    for (const name of used) {
        if (BUILT_IN_MODULES.includes(name) || name === 'scene') {
            // A name that collides with a built-in is treated as built-in (never bundled) and,
            // if it also appears to be a custom install, surfaces a non-fatal warning (DP-4).
            if (customByName.has(name)) {
                warnings.push(`'${name}' matches a built-in module name and was not bundled; verify this is intentional`);
            }
            requiredModules.push({ name, kind: 'builtin' });
            continue;
        }

        // Referenced by the config but not installed at all: the overlay already skips it, so
        // there is nothing to bundle. Warn and leave it out of requiredModules so the bundle
        // still imports cleanly elsewhere.
        if (!customByName.has(name)) {
            warnings.push(`Module '${name}' is listed in your config but is not installed, so it was left out`);
            continue;
        }

        // Custom module: MUST have a stored .cumod to be exported losslessly (DP-5). A stored
        // package only exists when the module was installed from a .cumod; a hand-copied
        // folder has none, so say exactly how to fix it.
        const cumodPath = path.join(packagesDir, `${name}.cumod`);
        if (!fs.existsSync(cumodPath)) {
            return {
                success: false,
                error: `Custom module '${name}' was added by copying its folder, so it has no stored .cumod package and can't be included. `
                    + `To fix this, go to Settings → Modules, export '${name}' as a .cumod and install that file, `
                    + `or remove '${name}' from your scenes and module list.`
            };
        }

        const zipFile = `modules/${name}.cumod`;
        requiredModules.push({ name, kind: 'custom', file: zipFile });

        let version = '0.0.0';
        const installed = customByName.get(name);
        if (installed && installed.info && installed.info.version) {
            version = installed.info.version;
        }
        customModules.push({ name, version, file: zipFile });
        bundledCumods.push({ name, srcPath: cumodPath, zipFile });
    }

    // DP-5: also bundle installed custom modules that the config does not use, so a
    // round-trip import does not drop them as orphans. Unused ones lacking a .cumod are
    // skipped with a warning (they cannot be exported losslessly).
    for (const mod of customInstalled) {
        if (used.has(mod.name) || BUILT_IN_MODULES.includes(mod.name) || mod.name === 'scene') continue;
        const cumodPath = path.join(packagesDir, `${mod.name}.cumod`);
        if (!fs.existsSync(cumodPath)) {
            warnings.push(`Unused custom module '${mod.name}' has no signed package and was not bundled`);
            continue;
        }
        const zipFile = `modules/${mod.name}.cumod`;
        const version = (mod.info && mod.info.version) || '0.0.0';
        customModules.push({ name: mod.name, version, file: zipFile });
        bundledCumods.push({ name: mod.name, srcPath: cumodPath, zipFile });
    }

    // Walk media tree.
    sendProjectProgress('packing', 'Collecting media…');
    let mediaFiles = [];
    try {
        if (fs.existsSync(mediaDir)) {
            mediaFiles = getAllFiles(mediaDir); // forward-slash relative paths
        }
    } catch (e) {
        return { success: false, error: `Failed to read media: ${e.message}` };
    }

    // Build the file + checksum lists.
    const files = [];
    const media = [];

    files.push({ path: 'config.js', hash: hashFile(configPath) });

    for (const rel of mediaFiles) {
        const abs = path.join(mediaDir, rel);
        const zipPath = `media/${rel}`;
        let bytes = 0;
        try { bytes = fs.statSync(abs).size; } catch (e) {}
        media.push({ path: zipPath, bytes });
        files.push({ path: zipPath, hash: hashFile(abs) });
    }

    for (const b of bundledCumods) {
        files.push({ path: b.zipFile, hash: hashFile(b.srcPath) });
    }

    const enabledModules = Array.isArray(config.Modules) ? config.Modules.slice() : [];

    const manifest = cuproj.buildManifest({
        files,
        enabledModules,
        requiredModules,
        customModules,
        media,
        project: { name: config.Name || '', defaultScene: config.DefaultScene || '' },
        appVersion: APP_VERSION,
        buildNumber: getBuildNumber()
    });

    // Assemble the inner zip.
    sendProjectProgress('packing', 'Building archive…');
    const zip = new AdmZip();
    zip.addLocalFile(configPath, '', 'config.js');
    zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'));

    for (const rel of mediaFiles) {
        const abs = path.join(mediaDir, rel);
        const dirInZip = path.posix.dirname(`media/${rel}`);
        zip.addLocalFile(abs, dirInZip === '.' ? '' : dirInZip);
    }
    for (const b of bundledCumods) {
        zip.addLocalFile(b.srcPath, 'modules', `${b.name}.cumod`);
    }

    const tmpZip = path.join(os.tmpdir(), `canvasui_cuproj_${Date.now()}_${Math.random().toString(36).slice(2)}.zip`);

    try {
        zip.writeZip(tmpZip);

        sendProjectProgress('signing', signingOpts ? 'Signing project…' : 'Finalizing…');
        await cuproj.createCuproj({
            zipPath: tmpZip,
            outPath: destPath,
            appVersion: APP_VERSION,
            buildNumber: getBuildNumber(),
            signingOpts: signingOpts || null
        });

        return { success: true, path: destPath, warnings };
    } catch (e) {
        console.error('packProject failed:', e.message);
        try { if (fs.existsSync(destPath)) fs.unlinkSync(destPath); } catch (e2) {}
        return { success: false, error: e.message };
    } finally {
        try { if (fs.existsSync(tmpZip)) fs.unlinkSync(tmpZip); } catch (e) {}
    }
}

/**
 * Write an auto-backup .cuproj to getBackupsDir() and prune to the newest 10.
 * @returns {Promise<{ success:boolean, path?:string, error?:string }>}
 */
async function backupCurrentProject() {
    const backupsDir = getBackupsDir();
    const destPath = path.join(backupsDir, `backup-${timestampName()}.cuproj`);

    const result = await packProject({ destPath, signingOpts: null });
    if (!result.success) {
        return { success: false, error: result.error };
    }

    // Prune to newest 10 (best-effort; never blocks).
    try {
        const backups = fs.readdirSync(backupsDir)
            .filter(f => f.toLowerCase().endsWith('.cuproj'))
            .map(f => ({ name: f, mtime: fs.statSync(path.join(backupsDir, f)).mtimeMs }))
            .sort((a, b) => b.mtime - a.mtime);
        for (const old of backups.slice(10)) {
            try { fs.unlinkSync(path.join(backupsDir, old.name)); } catch (e) {}
        }
    } catch (e) {}

    return { success: true, path: destPath };
}

/**
 * Apply a verified, staged project (NF-2 staged-swap order; config.js swapped LAST). On any
 * throw, attempts to restore media and returns an error naming the backup path.
 *
 * @param {string} stagingDir
 * @param {Object} manifest
 * @param {string} [backupPath]
 * @returns {{ success:boolean, error?:string }}
 */
function applyProject(stagingDir, manifest, backupPath) {
    const modulesDir = getModulesDir();
    const packagesDir = getPackagesDir();
    const mediaDir = getMediaDir();
    const ts = timestampName();
    const mediaOld = path.join(path.dirname(mediaDir), `media.old-${ts}`);
    let mediaMovedAside = false;

    try {
        // (1) Install bundled custom .cumod s first, then rewrite modules.json once.
        sendProjectProgress('installing', 'Installing custom modules…');
        const modulesJson = readModulesManifest();
        const bundledCustom = (manifest.customModules || []);

        for (const mod of bundledCustom) {
            const name = mod.name;
            const cumodSrc = path.join(stagingDir, mod.file || `modules/${name}.cumod`);
            if (!fs.existsSync(cumodSrc)) {
                throw new Error(`Bundled module package missing in staging: ${name}`);
            }

            fs.copyFileSync(cumodSrc, path.join(packagesDir, `${name}.cumod`));

            const buf = fs.readFileSync(cumodSrc);
            const { zipBuffer } = cumod.parseCumod(buf);
            const innerZip = new AdmZip(zipBuffer);
            const destDir = path.join(modulesDir, name);
            if (fs.existsSync(destDir)) {
                fs.rmSync(destDir, { recursive: true, force: true });
            }
            fs.mkdirSync(destDir, { recursive: true });
            innerZip.extractAllTo(destDir, true);
            const innerManifest = path.join(destDir, 'manifest.json');
            if (fs.existsSync(innerManifest)) {
                try { fs.unlinkSync(innerManifest); } catch (e) {}
            }

            modulesJson[name] = `${name}/info.json`;
        }

        if (bundledCustom.length) {
            writeModulesManifest(modulesJson);
        }

        // (2) Swap media: move live media aside, move staged media into place.
        sendProjectProgress('installing', 'Swapping media…');
        const stagedMedia = path.join(stagingDir, 'media');
        if (fs.existsSync(mediaDir)) {
            fs.renameSync(mediaDir, mediaOld);
            mediaMovedAside = true;
        }
        if (fs.existsSync(stagedMedia)) {
            try {
                fs.renameSync(stagedMedia, mediaDir);
            } catch (e) {
                // Staging (os.tmpdir) may be on another volume: copy instead of rename.
                if (e.code !== 'EXDEV') throw e;
                fs.cpSync(stagedMedia, mediaDir, { recursive: true });
                fs.rmSync(stagedMedia, { recursive: true, force: true });
            }
        } else {
            fs.mkdirSync(mediaDir, { recursive: true });
        }

        // (3) Remove orphaned custom module folders (custom, not in bundle's customModules).
        sendProjectProgress('installing', 'Removing orphaned modules…');
        const keepCustom = new Set(bundledCustom.map(m => m.name));
        const modulesJson2 = readModulesManifest();
        let manifestDirty = false;
        for (const mod of listCustomModules()) {
            if (keepCustom.has(mod.name)) continue;
            try {
                fs.rmSync(path.join(modulesDir, mod.name), { recursive: true, force: true });
                const cumodPath = path.join(packagesDir, `${mod.name}.cumod`);
                if (fs.existsSync(cumodPath)) fs.unlinkSync(cumodPath);
                if (modulesJson2[mod.name]) {
                    delete modulesJson2[mod.name];
                    manifestDirty = true;
                }
            } catch (e) {
                throw new Error(`Failed to remove orphaned module '${mod.name}': ${e.message}`);
            }
        }
        if (manifestDirty) {
            writeModulesManifest(modulesJson2);
        }

        // (4) Swap config.js LAST via tmp + rename.
        sendProjectProgress('installing', 'Applying config…');
        const stagedConfig = path.join(stagingDir, 'config.js');
        if (!fs.existsSync(stagedConfig)) {
            throw new Error('Bundle is missing config.js');
        }
        const configPath = getConfigPath();
        const tmpConfig = `${configPath}.tmp`;
        fs.copyFileSync(stagedConfig, tmpConfig);
        fs.renameSync(tmpConfig, configPath);

        // (5) Success — delete media.old.
        if (mediaMovedAside && fs.existsSync(mediaOld)) {
            try { fs.rmSync(mediaOld, { recursive: true, force: true }); } catch (e) {}
        }

        return { success: true };
    } catch (e) {
        console.error('applyProject failed:', e.message);
        try {
            if (mediaMovedAside && fs.existsSync(mediaOld)) {
                if (fs.existsSync(mediaDir)) fs.rmSync(mediaDir, { recursive: true, force: true });
                fs.renameSync(mediaOld, mediaDir);
            }
        } catch (e2) {}
        const suffix = backupPath ? ` Your previous setup was backed up to: ${backupPath}` : '';
        return { success: false, error: `Import failed: ${e.message}.${suffix}` };
    }
}

/**
 * Reset to a blank slate: copy config.example.js verbatim, empty media, remove custom modules.
 * Built-ins and scene are never touched.
 * @returns {{ success:boolean, error?:string }}
 */
function resetToBlank() {
    try {
        const examplePath = path.join(getWwwDir(), 'config.example.js');
        if (!fs.existsSync(examplePath)) {
            return { success: false, error: 'config.example.js not found; cannot reset' };
        }
        fs.copyFileSync(examplePath, getConfigPath());

        const mediaDir = getMediaDir();
        if (fs.existsSync(mediaDir)) {
            fs.rmSync(mediaDir, { recursive: true, force: true });
        }
        fs.mkdirSync(mediaDir, { recursive: true });

        const modulesDir = getModulesDir();
        const packagesDir = getPackagesDir();
        const modulesJson = readModulesManifest();
        let manifestDirty = false;

        const entries = fs.readdirSync(modulesDir, { withFileTypes: true });
        for (const entry of entries) {
            if (!entry.isDirectory()) continue;
            if (entry.name === '.packages') continue;
            if (entry.name === 'scene') continue;
            if (BUILT_IN_MODULES.includes(entry.name)) continue;

            fs.rmSync(path.join(modulesDir, entry.name), { recursive: true, force: true });
            const cumodPath = path.join(packagesDir, `${entry.name}.cumod`);
            if (fs.existsSync(cumodPath)) fs.unlinkSync(cumodPath);
            if (modulesJson[entry.name]) {
                delete modulesJson[entry.name];
                manifestDirty = true;
            }
        }
        if (manifestDirty) {
            writeModulesManifest(modulesJson);
        }

        return { success: true };
    } catch (e) {
        console.error('resetToBlank failed:', e.message);
        return { success: false, error: e.message };
    }
}

// Export: save dialog -> packProject.
ipcMain.handle('project-export', async (event, signingOpts) => {
    const config = readProjectConfig();
    const defaultName = (config && config.Name ? config.Name : 'project').replace(/[\\/:*?"<>|]/g, '_') || 'project';

    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
        title: 'Export Project',
        defaultPath: `${defaultName}.cuproj`,
        filters: [{ name: 'CanvasUI Project', extensions: ['cuproj'] }]
    });
    if (canceled || !filePath) return { cancelled: true };

    let destPath = filePath;
    if (path.extname(destPath).toLowerCase() !== '.cuproj') {
        destPath += '.cuproj';
    }

    return await packProject({ destPath, signingOpts: signingOpts || null });
});

// Manual "Backup Now".
ipcMain.handle('project-backup-now', async () => {
    return await backupCurrentProject();
});

// Import: one round-trip, all verification before any dialog or mutation. Staging temp dir is
// deleted in a finally on every exit path.
ipcMain.handle('project-import', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
        title: 'Import Project',
        filters: [{ name: 'CanvasUI Project', extensions: ['cuproj'] }],
        properties: ['openFile']
    });
    if (canceled || !filePaths[0]) return { cancelled: true };

    const filePath = filePaths[0];
    let stagingDir = null;

    try {
        let parsed;
        try {
            parsed = cuproj.parseCuproj(fs.readFileSync(filePath));
        } catch (e) {
            return { success: false, error: 'Not a valid CanvasUI project (.cuproj)' };
        }
        const { header, zipBuffer } = parsed;

        if (header.formatVersion !== cuproj.FORMAT_VERSION) {
            return { success: false, error: `Unsupported project format version: ${header.formatVersion}` };
        }

        // Bundle signature verification. tampered/revoked/invalid => hard reject, no dialog.
        sendProjectProgress('verifying', 'Verifying signature…');
        const verdict = cuproj.verifyCuproj(header, zipBuffer, cumod.loadCaPublicKey());
        if (verdict.status === 'tampered' || verdict.status === 'invalid') {
            return { success: false, error: `This project failed verification: ${verdict.reason || 'tampered'}` };
        }
        if (verdict.status === 'revoked') {
            return { success: false, error: `This project is signed by a revoked certificate${verdict.developer ? ` (${verdict.developer})` : ''} and cannot be imported` };
        }

        // Extract to a staging temp dir.
        sendProjectProgress('extracting', 'Extracting project…');
        stagingDir = path.join(os.tmpdir(), `canvasui_cuproj_import_${Date.now()}_${Math.random().toString(36).slice(2)}`);
        fs.mkdirSync(stagingDir, { recursive: true });
        new AdmZip(zipBuffer).extractAllTo(stagingDir, true);

        // Manifest must exist and be well-formed.
        const manifestPath = path.join(stagingDir, 'manifest.json');
        if (!fs.existsSync(manifestPath)) {
            return { success: false, error: 'Bundle is missing manifest.json' };
        }
        let manifest;
        try {
            manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        } catch (e) {
            return { success: false, error: 'Bundle has a malformed manifest.json' };
        }
        if (!Array.isArray(manifest.files)) {
            return { success: false, error: 'Bundle manifest is missing its files list' };
        }

        // Both file checks (tier two): missing/modified, then extra.
        sendProjectProgress('verifying', 'Verifying files…');
        const fileResult = cumod.verifyManifestFiles(stagingDir, manifest);
        if (!fileResult.valid) {
            return { success: false, error: `Project integrity check failed: ${fileResult.mismatches.join(', ')}` };
        }
        const extraResult = cuproj.assertNoExtraFiles(stagingDir, manifest);
        if (!extraResult.valid) {
            return { success: false, error: `Project contains unlisted file(s): ${extraResult.extras.join(', ')}` };
        }

        // Validate custom module names/paths before they touch the filesystem.
        const modNameError = cuproj.validateCustomModules(manifest, stagingDir);
        if (modNameError) {
            return { success: false, error: modNameError };
        }

        // Verify each bundled .cumod (DP-2). tampered/revoked => hard reject naming module.
        sendProjectProgress('verifying', 'Verifying bundled modules…');
        const caKey = cumod.loadCaPublicKey();
        for (const mod of (manifest.customModules || [])) {
            const cumodPath = path.join(stagingDir, mod.file || `modules/${mod.name}.cumod`);
            if (!fs.existsSync(cumodPath)) {
                return { success: false, error: `Bundled module '${mod.name}' is missing from the project` };
            }
            let modParsed;
            try {
                modParsed = cumod.parseCumod(fs.readFileSync(cumodPath));
            } catch (e) {
                return { success: false, error: `Bundled module '${mod.name}' is not a valid package` };
            }
            const mv = cumod.verifyCumod(modParsed.header, modParsed.zipBuffer, caKey);
            if (mv.status === 'tampered' || mv.status === 'invalid') {
                return { success: false, error: `Bundled module '${mod.name}' failed verification and the import was stopped` };
            }
            if (mv.status === 'revoked') {
                return { success: false, error: `Bundled module '${mod.name}' is signed by a revoked certificate; the import was stopped` };
            }
        }

        // Dependency check (cross-version), before any dialog or mutation.
        const depError = checkProjectDependencies(manifest, path.join(stagingDir, 'config.js'));
        if (depError) {
            return { success: false, error: depError };
        }

        // ── Dialogs (verification complete, nothing mutated yet) ──
        if (verdict.status === 'unverified') {
            const reason = verdict.reason || '';
            const caUnavailable = reason.indexOf('No CA public key') !== -1;
            const step1 = await dialog.showMessageBox(mainWindow, {
                type: 'warning',
                title: '⚠️ Unverified Project — Author Not Confirmed',
                message: caUnavailable
                    ? "This project's author could NOT be verified on this machine (the certificate authority key is unavailable)."
                    : 'This project is UNSIGNED. Its authenticity could NOT be verified.',
                detail: (caUnavailable
                    ? 'This project is digitally signed, but the certificate authority key needed to confirm the signer is not available on this machine, so its author cannot be confirmed here. Its file contents passed integrity checks.'
                    : 'This project carries no digital signature, so there is no proof of who created it. Its file contents passed integrity checks (nothing was altered after it was packaged), but the author cannot be confirmed.')
                    + '\n\nOnly continue if you trust the source you received this project from. Importing will replace your current setup.',
                buttons: ['Cancel', 'I understand — continue anyway'],
                cancelId: 0,
                defaultId: 0
            });
            if (step1.response === 0) return { cancelled: true };
        }

        // Step 2 — the replace confirmation (shown for both verified and unverified bundles).
        const detail = 'Importing replaces your current config, media, and custom modules with the contents of this project. Your current setup will be reset.'
            + '\n\nYou should export a backup of your current setup first. A backup is also created automatically before anything is replaced, but exporting your own copy is recommended.'
            + (verdict.status === 'verified'
                ? "\n\nThis project is verified — its author's signature was checked against the trusted certificate authority."
                : '');
        const replace = await dialog.showMessageBox(mainWindow, {
            type: 'warning',
            title: 'Import Project',
            message: 'Import this project and replace your current setup?',
            detail,
            buttons: ['Cancel', 'Continue', 'Export Current'],
            cancelId: 0,
            defaultId: 0
        });

        if (replace.response === 0) {
            return { cancelled: true };
        }

        if (replace.response === 2) {
            // Export Current: run Export to a user-chosen path, then proceed.
            const save = await dialog.showSaveDialog(mainWindow, {
                title: 'Export Current Project',
                defaultPath: 'current-backup.cuproj',
                filters: [{ name: 'CanvasUI Project', extensions: ['cuproj'] }]
            });
            if (save.canceled || !save.filePath) {
                return { cancelled: true };
            }
            let exportPath = save.filePath;
            if (path.extname(exportPath).toLowerCase() !== '.cuproj') exportPath += '.cuproj';
            const exp = await packProject({ destPath: exportPath, signingOpts: null });
            if (!exp.success) {
                return { success: false, error: `Could not export current setup: ${exp.error}` };
            }
        }

        // Continue (or after Export Current): auto-backup, then apply.
        sendProjectProgress('backup', 'Backing up current setup…');
        const backup = await backupCurrentProject();
        if (!backup.success) {
            return { success: false, error: `Could not back up your current setup, so the import was aborted: ${backup.error}` };
        }

        const applied = applyProject(stagingDir, manifest, backup.path);
        if (!applied.success) {
            return { success: false, error: applied.error };
        }

        if (server.isRunning()) {
            server.broadcastReload();
        }

        return { success: true, reload: true };
    } finally {
        if (stagingDir) {
            try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch (e) {}
        }
    }
});

// Dependency check: every custom required module must be bundled; every builtin required
// module (incl. scene) must exist in this app's BUILT_IN_MODULES. Returns an error string or
// null. If the manifest lacks requiredModules (older or hand-built bundle), the list is
// rebuilt from the bundled config at stagedConfigPath; if that config can't be read
// safely, the import fails closed rather than skipping the check.
function checkProjectDependencies(manifest, stagedConfigPath) {
    let required = manifest.requiredModules;
    if (!Array.isArray(required)) {
        const stagedConfig = stagedConfigPath ? readConfigAsJson(stagedConfigPath) : null;
        if (!stagedConfig) {
            return 'This project does not list the modules it needs, and its config could not be read to work them out, so it cannot be imported safely.';
        }
        required = [...deriveUsedModules(stagedConfig)].map(name => ({
            name,
            kind: (BUILT_IN_MODULES.includes(name) || name === 'scene') ? 'builtin' : 'custom'
        }));
    }

    const bundledCustom = new Set((manifest.customModules || []).map(m => m.name));
    const localBuiltins = new Set(BUILT_IN_MODULES.concat(['scene']));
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
        return `This project was created with CanvasUI ${exportVer} and uses built-in module(s) '${missingBuiltins.join(', ')}', which this version (${APP_VERSION}) does not have. Update CanvasUI to import it.`;
    }

    return null;
}

// Reset: confirm dialog -> backup -> blank slate.
ipcMain.handle('project-reset', async () => {
    const confirm = await dialog.showMessageBox(mainWindow, {
        type: 'warning',
        title: 'Reset to Blank',
        message: 'Please confirm — reset everything to a blank setup?',
        detail: 'This removes all media and all custom modules, and resets your config to the defaults. Built-in modules are kept.'
            + '\n\nA backup of your current setup is created automatically first, but this cannot otherwise be undone.',
        buttons: ['Cancel', 'Reset Everything'],
        cancelId: 0,
        defaultId: 0
    });
    if (confirm.response === 0) return { cancelled: true };

    sendProjectProgress('backup', 'Backing up current setup…');
    const backup = await backupCurrentProject();
    if (!backup.success) {
        return { success: false, error: `Could not back up your current setup, so the reset was aborted: ${backup.error}` };
    }

    const reset = resetToBlank();
    if (!reset.success) {
        return { success: false, error: `${reset.error} Your previous setup was backed up to: ${backup.path}` };
    }

    if (server.isRunning()) {
        server.broadcastReload();
    }

    return { success: true, reload: true };
});

// ─── Window Controls ──────────────────────────────────────────────────────────

ipcMain.handle('window-minimize', () => { mainWindow?.minimize(); });
ipcMain.handle('window-maximize', () => {
    if (mainWindow?.isMaximized()) {
        mainWindow.unmaximize();
    } else {
        mainWindow?.maximize();
    }
});
ipcMain.handle('window-close', () => { mainWindow?.close(); });
