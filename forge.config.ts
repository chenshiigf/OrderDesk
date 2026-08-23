import type { ForgeConfig } from '@electron-forge/shared-types';
import { MakerSquirrel } from '@electron-forge/maker-squirrel';
import { MakerZIP } from '@electron-forge/maker-zip';
import { MakerDeb } from '@electron-forge/maker-deb';
import { MakerRpm } from '@electron-forge/maker-rpm';
import { VitePlugin } from '@electron-forge/plugin-vite';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { FuseV1Options, FuseVersion } from '@electron/fuses';
import { AutoUnpackNativesPlugin } from '@electron-forge/plugin-auto-unpack-natives';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { config as appConfig } from './src/shared/config';
import { MakerDMG } from '@electron-forge/maker-dmg';

const execFileAsync = promisify(execFile);
const squirrelVendorDirectory = path.join(os.tmpdir(), 'OrderDeskSquirrelVendor');

async function prepareSquirrelVendor(): Promise<void> {
  const bundledVendorDirectory = path.resolve(__dirname, 'node_modules/electron-winstaller/vendor');
  const nugetExecutable = path.resolve(__dirname, 'build-tools/nuget.exe');
  const rceditExecutable = path.resolve(__dirname, 'build-tools/rcedit.exe');
  const setupExecutable = path.join(squirrelVendorDirectory, 'Setup.exe');
  const setupIcon = path.resolve(__dirname, 'assets/icon.ico');

  await fs.access(nugetExecutable);
  await fs.access(rceditExecutable);
  await fs.rm(squirrelVendorDirectory, { recursive: true, force: true });
  await fs.cp(bundledVendorDirectory, squirrelVendorDirectory, { recursive: true });
  await fs.copyFile(nugetExecutable, path.join(squirrelVendorDirectory, 'nuget.exe'));
  await fs.copyFile(rceditExecutable, path.join(squirrelVendorDirectory, 'rcedit.exe'));

  // Squirrel's rcedit cannot update Setup.exe after a large embedded zip is added.
  // Set the icon on the clean template before Squirrel embeds the application.
  await execFileAsync(path.join(squirrelVendorDirectory, 'rcedit.exe'), [
    setupExecutable,
    '--set-icon',
    setupIcon,
  ], { windowsHide: true });
}

const config: ForgeConfig = {
  packagerConfig: {
    name: appConfig.build.executableName,
    ...(process.env.ORDERDESK_ELECTRON_ZIP_DIR
      ? { electronZipDir: process.env.ORDERDESK_ELECTRON_ZIP_DIR }
      : {}),
    asar: true,
    appCategoryType: appConfig.build.macCategory,
    icon: path.resolve(__dirname, 'assets/icon'),
    ignore: [
      /node_modules\/(?!(better-sqlite3|bindings|file-uri-to-path)\/)/,
      // Also ignore source and dev-specific files to keep the installer light
      /\.vscode/,
      /\.git/,
      /src\//,
      /vite\.config\..*/,
    ],
    appBundleId: appConfig.build.bundleId,
    executableName: appConfig.build.executableName,
    osxSign: {
      // Forge will automatically find the certificate in the keychain by its name
      identity: process.env.MAC_CERT_IDENTITY,
      optionsForFile: (filePath) => ({
        hardenedRuntime: true,
        entitlements: './entitlements.plist',
        'signature-flags': 'library',
      }),
    },
    osxNotarize: {
      appleId: process.env.APPLE_ID,
      appleIdPassword: process.env.APPLE_ID_PASSWORD,
      teamId: process.env.APPLE_TEAM_ID,
    },
  },
  rebuildConfig: {},
  makers: [
    new MakerSquirrel({
      name: appConfig.build.winName,
      authors: appConfig.build.author,
      description: appConfig.build.description,
      setupIcon: path.join(__dirname, 'assets/icon.ico'),
      vendorDirectory: squirrelVendorDirectory,
      // The GIF that plays during the background installation
      loadingGif: path.join(__dirname, 'assets/installing.gif'),
      setupExe: appConfig.build.exeSetup,
    }),
    new MakerZIP({}, ['darwin']),
    new MakerRpm({}),
    new MakerDeb({
      options: {
        // Matches the executableName set in packagerConfig
        bin: appConfig.build.executableName,
        maintainer: appConfig.build.author,
      },
    }),
    new MakerDMG({
      icon: path.join(__dirname, 'assets/icon.icns'),
      background: path.join(__dirname, 'assets/dmg-background.png'),
      format: 'ULFO',
      iconSize: 80,
      contents: (opts) => [
        { x: 140, y: 200, type: 'file', path: opts.appPath },
        { x: 520, y: 200, type: 'link', path: '/Applications' },
      ],
      additionalDMGOptions: {
        window: {
          size: { width: 660, height: 400 },
        },
      },
    }),
  ],
  hooks: {
    preMake: async () => {
      await prepareSquirrelVendor();
    },
  },
  plugins: [
    new VitePlugin({
      // `build` can specify multiple entry builds, which can be Main process, Preload scripts, Worker process, etc.
      // If you are familiar with Vite configuration, it will look really familiar.
      build: [
        {
          // `entry` is just an alias for `build.lib.entry` in the corresponding file of `config`.
          entry: 'src/main/main.ts',
          config: 'vite.main.config.ts',
          target: 'main',
        },
        {
          entry: 'src/preload/preload.ts',
          config: 'vite.preload.config.ts',
          target: 'preload',
        },
      ],
      renderer: [
        {
          name: 'main_window',
          config: 'vite.renderer.config.ts',
        },
      ],
    }),
    // Fuses are used to enable/disable various Electron functionality
    // at package time, before code signing the application
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
    new AutoUnpackNativesPlugin({}),
  ],
};

export default config;
