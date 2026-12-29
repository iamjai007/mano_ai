/**
 * Builds "Mano Code" — a standalone open-source VS Code (Code - OSS / VSCodium) IDE
 * with the Mano AI unrestricted autonomous coding extension & local Ollama defaults baked in.
 *
 * Usage:
 *   node mano-code/scripts/build-mano-code.js [--skip-installer] [--clean]
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { generateIcons } = require('./make-icon');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const MANO_CODE_DIR = path.resolve(__dirname, '..');
const CACHE_DIR = path.join(MANO_CODE_DIR, '.cache');
const DIST_DIR = path.join(MANO_CODE_DIR, 'dist');
const TARGET_DIR = path.join(DIST_DIR, 'ManoCode-win32-x64');
const ASSETS_DIR = path.join(MANO_CODE_DIR, 'assets');
const VSCODE_EXT_SRC = path.join(REPO_ROOT, 'vscode-extension');
const INSTALLER_EXE = path.join(DIST_DIR, 'Mano Code Setup 1.0.0.exe');

function findCachedTool(toolName) {
    const localApp = process.env.LOCALAPPDATA || '';
    const cacheRoot = path.join(localApp, 'electron-builder', 'Cache');
    if (!fs.existsSync(cacheRoot)) return null;

    const stack = [cacheRoot];
    while (stack.length > 0) {
        const dir = stack.pop();
        let entries;
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
            continue;
        }
        for (const ent of entries) {
            const full = path.join(dir, ent.name);
            if (ent.isFile() && ent.name.toLowerCase() === toolName.toLowerCase()) {
                return full;
            }
            if (ent.isDirectory()) stack.push(full);
        }
    }
    return null;
}

function findCachedArchive() {
    if (!fs.existsSync(CACHE_DIR)) return null;
    const files = fs.readdirSync(CACHE_DIR).filter(f => /^VSCodium-win32-x64-.*\.zip$/i.test(f));
    if (files.length === 0) return null;
    files.sort();
    return path.join(CACHE_DIR, files[files.length - 1]);
}

function copyDirRecursive(src, dst) {
    fs.mkdirSync(dst, { recursive: true });
    for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
        const srcPath = path.join(src, ent.name);
        const dstPath = path.join(dst, ent.name);
        if (ent.isDirectory()) {
            copyDirRecursive(srcPath, dstPath);
        } else {
            fs.copyFileSync(srcPath, dstPath);
        }
    }
}

function compileVscodeExtension() {
    const tscPath = path.join(VSCODE_EXT_SRC, 'node_modules', 'typescript', 'bin', 'tsc');
    if (!fs.existsSync(tscPath)) {
        throw new Error(`TypeScript compiler not found at ${tscPath}`);
    }
    execFileSync(process.execPath, [tscPath, '-p', './'], {
        cwd: VSCODE_EXT_SRC,
        stdio: 'inherit'
    });
}

function patchProductJson(targetDir) {
    const prodPath = path.join(targetDir, 'resources', 'app', 'product.json');
    const prod = JSON.parse(fs.readFileSync(prodPath, 'utf8'));

    prod.nameShort = 'Mano Code';
    prod.nameLong = 'Mano Code';
    prod.applicationName = 'mano-code';
    prod.dataFolderName = '.mano-code';
    prod.sharedDataFolderName = '.mano-code-shared';
    prod.win32MutexName = 'manocode';
    prod.serverApplicationName = 'mano-code-server';
    prod.serverDataFolderName = '.mano-code-server';
    prod.tunnelApplicationName = 'mano-code-tunnel';
    prod.win32DirName = 'Mano Code';
    prod.win32NameVersion = 'Mano Code';
    prod.win32RegValueName = 'ManoCode';
    prod.win32x64AppId = '{{A3B4C5D6-1122-4344-99AA-B1C2D3E4F501}';
    prod.win32arm64AppId = '{{A3B4C5D6-1122-4344-99AA-B1C2D3E4F502}';
    prod.win32x64UserAppId = '{{A3B4C5D6-1122-4344-99AA-B1C2D3E4F503}';
    prod.win32arm64UserAppId = '{{A3B4C5D6-1122-4344-99AA-B1C2D3E4F504}';
    prod.win32AppId = '{{A3B4C5D6-1122-4344-99AA-B1C2D3E4F505}';
    prod.win32UserAppId = '{{A3B4C5D6-1122-4344-99AA-B1C2D3E4F506}';
    prod.win32AppUserModelId = 'ManoAI.ManoCode';
    prod.win32ShellNameShort = 'Mano Code';
    prod.win32TunnelServiceMutex = 'manocode-tunnelservice';
    prod.win32TunnelMutex = 'manocode-tunnel';
    prod.darwinBundleIdentifier = 'ai.mano.code';
    prod.linuxIconName = 'mano-code';
    prod.urlProtocol = 'mano-code';
    prod.reportIssueUrl = '';
    prod.updateUrl = '';
    prod.downloadUrl = '';

    // Keep defaultChatAgent structure so workbench initServices doesn't crash,
    // while disabling Microsoft/GitHub Copilot Command Center & AI features in favor of Mano AI.
    prod.builtInExtensionsEnabledWithAutoUpdates = [];

    // Open VSX open-source extension marketplace
    prod.extensionsGallery = {
        serviceUrl: 'https://open-vsx.org/vscode/gallery',
        itemUrl: 'https://open-vsx.org/vscode/item',
        latestUrlTemplate: 'https://open-vsx.org/vscode/gallery/{publisher}/{name}/latest',
        controlUrl: 'https://raw.githubusercontent.com/EclipseFdn/publish-extensions/refs/heads/master/extension-control/extensions.json'
    };

    // Ship with uncensored local AI + dark Obsidian theme defaults baked in
    prod.configurationDefaults = {
        'workbench.colorTheme': 'Mano Obsidian',
        'workbench.startupEditor': 'none',
        'window.titleBarStyle': 'custom',
        'window.commandCenter': false,
        'workbench.layoutControl.enabled': true,
        'workbench.sideBar.location': 'left',
        'workbench.panel.defaultLocation': 'bottom',
        'workbench.secondarySideBar.defaultVisibility': 'visible',
        'editor.breadcrumbs.enabled': true,
        'telemetry.telemetryLevel': 'off',
        'chat.commandCenter.enabled': false,
        'chat.disableAIFeatures': true,
        'editor.inlineSuggest.enabled': true,
        'mano-ai.ollamaUrl': 'http://127.0.0.1:11434',
        'mano-ai.model': 'mano-uncensored:latest',
        'mano-ai.uncensoredFallbackModel': 'dolphin3:latest',
        'mano-ai.numCtx': 32768,
        'mano-ai.numPredict': -1,
        'mano-ai.temperature': 0.2,
        'mano-ai.repeatPenalty': 1.12,
        'mano-ai.autoApprove': true,
        'mano-ai.selfHealing': true
    };

    fs.writeFileSync(prodPath, JSON.stringify(prod, null, 2), 'utf8');

    const pkgPath = path.join(targetDir, 'resources', 'app', 'package.json');
    if (fs.existsSync(pkgPath)) {
        const appPkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        appPkg.name = 'mano-code';
        appPkg.author = { name: 'Mano AI' };
        fs.writeFileSync(pkgPath, JSON.stringify(appPkg, null, 2), 'utf8');
    }
}

function patchVisualManifestAndLaunchers(targetDir, icoPath, pngPath) {
    const oldExe = path.join(targetDir, 'VSCodium.exe');
    const newExe = path.join(targetDir, 'Mano Code.exe');
    if (fs.existsSync(oldExe)) {
        if (fs.existsSync(newExe)) fs.unlinkSync(newExe);
        fs.renameSync(oldExe, newExe);
    }

    const oldManifest = path.join(targetDir, 'VSCodium.VisualElementsManifest.xml');
    const newManifest = path.join(targetDir, 'Mano Code.VisualElementsManifest.xml');
    const manifestTarget = fs.existsSync(oldManifest) ? oldManifest : newManifest;
    const manifestXml = [
        '<Application xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">',
        '\t<VisualElements',
        '\t\tBackgroundColor="#09090b"',
        '\t\tShowNameOnSquare150x150Logo="on"',
        '\t\tSquare150x150Logo="resources\\app\\resources\\win32\\code_150x150.png"',
        '\t\tSquare70x70Logo="resources\\app\\resources\\win32\\code_70x70.png"',
        '\t\tForegroundText="light"',
        '\t\tShortDisplayName="Mano Code" />',
        '</Application>',
        ''
    ].join('\r\n');
    fs.writeFileSync(newManifest, manifestXml, 'utf8');
    if (manifestTarget !== newManifest && fs.existsSync(manifestTarget)) {
        fs.unlinkSync(manifestTarget);
    }

    const winResDir = path.join(targetDir, 'resources', 'app', 'resources', 'win32');
    if (fs.existsSync(winResDir)) {
        fs.copyFileSync(icoPath, path.join(winResDir, 'code.ico'));
        fs.copyFileSync(pngPath, path.join(winResDir, 'code_150x150.png'));
        fs.copyFileSync(pngPath, path.join(winResDir, 'code_70x70.png'));
    }

    const binDir = path.join(targetDir, 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    const cmdContent = [
        '@echo off',
        'setlocal',
        'set VSCODE_DEV=',
        'set ELECTRON_RUN_AS_NODE=1',
        '"%~dp0..\\Mano Code.exe" "%~dp0..\\resources\\app\\out\\cli.js" %*',
        'IF %ERRORLEVEL% NEQ 0 EXIT /b %ERRORLEVEL%',
        'endlocal',
        ''
    ].join('\r\n');
    fs.writeFileSync(path.join(binDir, 'mano-code.cmd'), cmdContent, 'utf8');
    if (fs.existsSync(path.join(binDir, 'codium.cmd'))) {
        fs.unlinkSync(path.join(binDir, 'codium.cmd'));
    }

    const oldTunnel = path.join(binDir, 'codium-tunnel.exe');
    const newTunnel = path.join(binDir, 'mano-code-tunnel.exe');
    if (fs.existsSync(oldTunnel)) {
        if (fs.existsSync(newTunnel)) fs.unlinkSync(newTunnel);
        fs.renameSync(oldTunnel, newTunnel);
    }

    const oldSh = path.join(binDir, 'codium');
    const newSh = path.join(binDir, 'mano-code');
    const shSrc = fs.existsSync(oldSh) ? oldSh : (fs.existsSync(newSh) ? newSh : null);
    if (shSrc) {
        let shText = fs.readFileSync(shSrc, 'utf8');
        shText = shText
            .replace(/APP_NAME="codium"/g, 'APP_NAME="mano-code"')
            .replace(/NAME="VSCodium"/g, 'NAME="Mano Code"')
            .replace(/SERVERDATAFOLDER="\.vscodium-server"/g, 'SERVERDATAFOLDER=".mano-code-server"');
        fs.writeFileSync(newSh, shText, 'utf8');
        if (shSrc !== newSh && fs.existsSync(oldSh)) fs.unlinkSync(oldSh);
    }
}

function embedBuiltInManoExtension(targetDir) {
    const extTarget = path.join(targetDir, 'resources', 'app', 'extensions', 'mano-ai');
    fs.rmSync(extTarget, { recursive: true, force: true });
    fs.mkdirSync(extTarget, { recursive: true });

    const pkg = JSON.parse(fs.readFileSync(path.join(VSCODE_EXT_SRC, 'package.json'), 'utf8'));
    delete pkg.devDependencies;
    delete pkg.scripts;
    // Also attach configurationDefaults inside built-in extension contributes
    pkg.contributes = pkg.contributes || {};
    pkg.contributes.configurationDefaults = {
        'workbench.colorTheme': 'Mano Obsidian',
        'window.titleBarStyle': 'custom',
        'window.commandCenter': false,
        'workbench.layoutControl.enabled': true,
        'workbench.sideBar.location': 'left',
        'workbench.secondarySideBar.defaultVisibility': 'visible',
        'telemetry.telemetryLevel': 'off',
        'editor.inlineSuggest.enabled': true
    };
    fs.writeFileSync(path.join(extTarget, 'package.json'), JSON.stringify(pkg, null, 2), 'utf8');
    copyDirRecursive(path.join(VSCODE_EXT_SRC, 'out'), path.join(extTarget, 'out'));
    copyDirRecursive(path.join(VSCODE_EXT_SRC, 'media'), path.join(extTarget, 'media'));
}

function embedObsidianTheme(targetDir) {
    const srcTheme = path.join(MANO_CODE_DIR, 'themes', 'mano-obsidian-color-theme.json');
    if (!fs.existsSync(srcTheme)) return;
    const extTarget = path.join(targetDir, 'resources', 'app', 'extensions', 'theme-mano-obsidian');
    fs.rmSync(extTarget, { recursive: true, force: true });
    fs.mkdirSync(path.join(extTarget, 'themes'), { recursive: true });
    fs.writeFileSync(path.join(extTarget, 'package.json'), JSON.stringify({
        name: 'theme-mano-obsidian',
        displayName: 'Mano Obsidian Theme',
        description: 'Obsidian Slate dark theme for Mano Code',
        version: '1.0.0',
        publisher: 'mano-ai',
        license: 'MIT',
        engines: { vscode: '*' },
        categories: ['Themes'],
        contributes: {
            themes: [
                {
                    id: 'Mano Obsidian',
                    label: 'Mano Obsidian',
                    uiTheme: 'vs-dark',
                    path: './themes/mano-obsidian-color-theme.json'
                }
            ]
        }
    }, null, 2), 'utf8');
    fs.copyFileSync(srcTheme, path.join(extTarget, 'themes', 'mano-obsidian-color-theme.json'));
}

function stampExeResources(targetDir, icoPath) {
    const exePath = path.join(targetDir, 'Mano Code.exe');
    const rcedit = findCachedTool('rcedit-x64.exe');
    if (!rcedit) {
        console.warn('Warning: rcedit-x64.exe not found in electron-builder cache; skipping PE resource stamp.');
        return false;
    }
    execFileSync(rcedit, [
        exePath,
        '--set-icon', icoPath,
        '--set-version-string', 'ProductName', 'Mano Code',
        '--set-version-string', 'FileDescription', 'Mano Code — Open-Source Uncensored AI IDE',
        '--set-version-string', 'CompanyName', 'Mano AI',
        '--set-version-string', 'InternalName', 'mano-code',
        '--set-version-string', 'OriginalFilename', 'Mano Code.exe'
    ], { stdio: 'inherit' });
    return true;
}

function buildWindowsInstaller() {
    const makensis = findCachedTool('makensis.exe');
    if (!makensis) {
        console.warn('Warning: makensis.exe not found in electron-builder cache; skipping Setup .exe.');
        return false;
    }
    const nsiScript = path.join(__dirname, 'installer.nsi');
    execFileSync(makensis, [
        `/DAPP_DIR=${TARGET_DIR}`,
        `/DOUT_FILE=${INSTALLER_EXE}`,
        `/DICON_FILE=${path.join(ASSETS_DIR, 'mano-code.ico')}`,
        nsiScript
    ], { stdio: 'inherit' });
    return true;
}

function main() {
    const args = new Set(process.argv.slice(2));
    const archivePath = findCachedArchive();
    if (!archivePath) {
        throw new Error(`No cached VSCodium-win32-x64-*.zip found in ${CACHE_DIR}.`);
    }

    console.log('1/6 Generating Mano Code icons...');
    const { icoPath, pngPath } = generateIcons(ASSETS_DIR);
    const rootAssetsDir = path.join(REPO_ROOT, 'assets');
    fs.mkdirSync(rootAssetsDir, { recursive: true });
    fs.copyFileSync(icoPath, path.join(rootAssetsDir, 'icon.ico'));
    fs.copyFileSync(pngPath, path.join(rootAssetsDir, 'icon.png'));

    if (args.has('--clean') || !fs.existsSync(path.join(TARGET_DIR, 'resources', 'app', 'product.json'))) {
        console.log(`2/6 Unpacking ${path.basename(archivePath)}...`);
        fs.rmSync(TARGET_DIR, { recursive: true, force: true });
        fs.mkdirSync(TARGET_DIR, { recursive: true });
        execFileSync('tar.exe', ['-xf', archivePath, '-C', TARGET_DIR], { stdio: 'inherit' });
    } else {
        console.log('2/6 Using extracted ManoCode-win32-x64 directory...');
    }

    console.log('3/6 Compiling built-in Mano AI extension...');
    compileVscodeExtension();

    console.log('4/6 Branding Mano Code product.json, launchers, and built-in extension...');
    patchProductJson(TARGET_DIR);
    patchVisualManifestAndLaunchers(TARGET_DIR, icoPath, pngPath);
    embedBuiltInManoExtension(TARGET_DIR);
    embedObsidianTheme(TARGET_DIR);

    console.log('5/6 Stamping Mano Code.exe icon & metadata...');
    stampExeResources(TARGET_DIR, icoPath);

    if (!args.has('--skip-installer')) {
        console.log('6/6 Building Windows Setup installer...');
        buildWindowsInstaller();
    } else {
        console.log('6/6 Skipped Windows Setup installer (--skip-installer).');
    }

    console.log(`DONE! Mano Code IDE ready at: ${path.join(TARGET_DIR, 'Mano Code.exe')}`);
    if (fs.existsSync(INSTALLER_EXE)) {
        console.log(`Installer ready at: ${INSTALLER_EXE}`);
    }
}

main();
