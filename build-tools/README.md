# Windows packaging tools

`nuget.exe` in this directory is NuGet 7.9.0.83 from the official NuGet command-line distribution.

`rcedit.exe` is Electron rcedit 2.0.0 from the official Electron release. The Winstaller-bundled rcedit cannot update the large Squirrel Setup.exe after the application archive is embedded, while rcedit 2.0.0 can.

Electron Winstaller 5.4.0 bundles NuGet 2.8, which cannot package the large Electron runtime files used by this app (`orderdesk.exe` and `dxcompiler.dll`). The Forge `preMake` hook copies the normal Winstaller vendor files to an ASCII temporary Squirrel vendor directory, replaces `nuget.exe` and `rcedit.exe`, and prepares the installer template icon there.
