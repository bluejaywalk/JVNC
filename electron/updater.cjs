// Checks GitHub Releases for a newer JVNC when the app starts and asks
// whether to install it.
//
// Windows (installed with the setup .exe): the update is downloaded and
// installed in place (the NSIS installer runs silently and JVNC restarts).
// The portable zip, macOS and Linux get "open the download page" instead.
// macOS: the app isn't code-signed, and Squirrel.Mac only installs updates
// into signed apps, so there we offer to open the download page.
//
// Uses electron-updater, which reads latest.yml / latest-mac.yml from the
// newest published release (the Build workflow attaches them). Only runs in
// the packaged app, never in `npm run dev`.
const { app, BrowserWindow, dialog, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const RELEASES_URL = 'https://github.com/bluejaywalk/JVNC/releases/latest';
// Give the window a moment to appear before any dialog.
const START_DELAY_MS = 3000;

// Only a copy set up by the Windows installer can update itself. The
// portable zip has no uninstaller next to the exe; running the installer
// from it would install a second copy instead of updating that folder.
function isInstalledWindowsCopy() {
  if (process.platform !== 'win32') return false;
  const dir = path.dirname(app.getPath('exe'));
  try {
    return fs.readdirSync(dir).some((f) => /^Uninstall .*\.exe$/i.test(f));
  } catch {
    return false;
  }
}

function parentWindow() {
  return BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? null;
}

async function ask(options) {
  const win = parentWindow();
  const { response } = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
  return response;
}

function setProgress(value) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.setProgressBar(value);
  }
}

function checkForUpdatesOnStart() {
  if (!app.isPackaged) return;
  // Loaded lazily so a missing or broken updater can never stop the app starting.
  let autoUpdater;
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch (err) {
    console.error('[updater] unavailable:', err);
    return;
  }

  const canInstallInPlace = isInstalledWindowsCopy();
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.allowPrerelease = false;
  autoUpdater.logger = {
    info: (m) => console.log('[updater]', m),
    warn: (m) => console.warn('[updater]', m),
    error: (m) => console.error('[updater]', m),
    debug: () => {},
  };

  let installing = false;

  autoUpdater.on('update-available', async (info) => {
    const current = app.getVersion();
    const detail = canInstallInPlace
      ? `You have version ${current}. Installing closes JVNC (and any open sessions), updates it and opens it again.`
      : process.platform === 'darwin'
        ? `You have version ${current}. This Mac build isn't code-signed, so it can't update itself. JVNC will open the download page: quit JVNC, then install the new version over the old one.`
        : `You have version ${current}. This copy of JVNC wasn't installed with the installer, so it can't update itself. JVNC will open the download page.`;
    const response = await ask({
      type: 'info',
      title: 'Update available',
      message: `JVNC ${info.version} is available.`,
      detail,
      buttons: [canInstallInPlace ? 'Install now' : 'Open download page', 'Later'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (response !== 0) return;

    if (!canInstallInPlace) {
      shell.openExternal(RELEASES_URL);
      return;
    }
    installing = true;
    setProgress(2); // indeterminate until the first progress event
    try {
      await autoUpdater.downloadUpdate();
    } catch {
      // Reported by the 'error' handler below.
    }
  });

  autoUpdater.on('download-progress', (p) => {
    if (installing) setProgress(Math.max(0, Math.min(1, p.percent / 100)));
  });

  autoUpdater.on('update-downloaded', () => {
    setProgress(-1);
    // Silent install, then start JVNC again.
    setImmediate(() => autoUpdater.quitAndInstall(true, true));
  });

  autoUpdater.on('error', async (err) => {
    console.error('[updater]', err);
    setProgress(-1);
    // The startup check fails quietly (offline, or a release whose builds are
    // still running). Only speak up if the user asked to install.
    if (!installing) return;
    installing = false;
    const response = await ask({
      type: 'error',
      title: 'Update failed',
      message: "JVNC couldn't install the update.",
      detail: `${err?.message ?? err}\n\nYou can download it from the releases page instead.`,
      buttons: ['Open download page', 'Close'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (response === 0) shell.openExternal(RELEASES_URL);
  });

  setTimeout(() => {
    autoUpdater.checkForUpdates().catch(() => {
      // Reported by the 'error' handler.
    });
  }, START_DELAY_MS);
}

module.exports = { checkForUpdatesOnStart };
