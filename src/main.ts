import RFB from '@novnc/novnc';
import { TcpChannel } from './tcp-channel';
import { parseTarget } from './connection';
import { openMonitorPicker, type PickedRegion } from './monitor-picker';
import { regionFits } from './regions';
import { installCursorFix, type CursorControl, type CursorSize } from './cursor';
import { ClipboardSync } from './clipboard';
import './styles.css';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const connectView = $('connect-view');
const sessionView = $('session-view');
const form = $<HTMLFormElement>('connect-form');
const hostInput = $<HTMLInputElement>('host');
const portInput = $<HTMLInputElement>('port');
const passwordInput = $<HTMLInputElement>('password');
const viewOnlyInput = $<HTMLInputElement>('view-only');
const connectBtn = $<HTMLButtonElement>('connect-btn');
const connectError = $('connect-error');
const nameInput = $<HTMLInputElement>('name');
const savePasswordInput = $<HTMLInputElement>('save-password');
const savePasswordLabel = $('save-password-label');
const forgetPasswordBtn = $<HTMLButtonElement>('forget-password-btn');
const deleteBtn = $<HTMLButtonElement>('delete-btn');
const saveBtn = $<HTMLButtonElement>('save-btn');
const formTitle = $('form-title');
const formNote = $('form-note');
const serverList = $<HTMLUListElement>('server-list');
const serverListEmpty = $('server-list-empty');
const screen = $('screen');
const sessionTitle = $('session-title');
const sessionStatus = $('session-status');
const scaleToggle = $<HTMLInputElement>('scale-toggle');
const cursorSizeSelect = $<HTMLSelectElement>('cursor-size');
const clipboardToggle = $<HTMLInputElement>('clipboard-toggle');
const viewSelect = $<HTMLSelectElement>('view-select');
const systemKeysLabel = $('system-keys-label');
const systemKeysToggle = $<HTMLInputElement>('system-keys-toggle');
const bandwidth = $('bandwidth');
const toolbar = $('toolbar');
const showToolbarBtn = $<HTMLButtonElement>('show-toolbar-btn');
const fullScreenBtn = $<HTMLButtonElement>('fullscreen-btn');
const disconnectBtn = $<HTMLButtonElement>('disconnect-btn');
const passwordDialog = $<HTMLDialogElement>('password-dialog');
const passwordDialogInput = $<HTMLInputElement>('password-dialog-input');
const passwordPrompt = $('password-prompt');

let rfb: RFB | null = null;
let cursorControl: CursorControl | null = null;
let channel: TcpChannel | null = null;
let everConnected = false;
let userDisconnected = false;
let sessionServerId: string | null = null;
let closePicker: (() => void) | null = null;
let bandwidthTimer: number | undefined;

// Address book state
let servers: SavedServer[] = [];
let selectedId: string | null = null;
let canStorePasswords = false;
// Password to store once a connection to a saved server succeeds.
let passwordToSave: { id: string; password: string } | null = null;

const selected = () => servers.find((s) => s.id === selectedId) ?? null;

function note(text: string) {
  formNote.textContent = text;
  formNote.hidden = !text;
}

function renderServerList() {
  const sorted = [...servers].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  serverList.replaceChildren(
    ...sorted.map((s) => {
      const li = document.createElement('li');
      li.dataset.id = s.id;
      li.setAttribute('aria-selected', String(s.id === selectedId));
      li.title = 'Double-click to connect';
      const name = document.createElement('span');
      name.className = 'server-name';
      name.textContent = s.name;
      const host = document.createElement('span');
      host.className = 'server-host';
      host.textContent = `${s.host}:${s.port}`;
      li.append(name, host);
      return li;
    }),
  );
  serverListEmpty.hidden = servers.length > 0;
}

function fillForm(server: SavedServer | null) {
  selectedId = server?.id ?? null;
  formTitle.textContent = server ? server.name : 'New connection';
  nameInput.value = server?.name ?? '';
  hostInput.value = server?.host ?? '';
  portInput.value = String(server?.port ?? 5900);
  passwordInput.value = '';
  passwordInput.placeholder = server?.hasPassword ? 'Saved password' : 'Leave blank to be asked';
  viewOnlyInput.checked = server?.viewOnly ?? false;
  savePasswordInput.checked = canStorePasswords;
  forgetPasswordBtn.hidden = !server?.hasPassword;
  deleteBtn.hidden = !server;
  connectError.hidden = true;
  note('');
  // Only update the highlight: re-rendering the list here would swap the
  // elements between the two clicks of a double-click and swallow it.
  for (const li of serverList.querySelectorAll('li')) {
    li.setAttribute('aria-selected', String(li.dataset.id === selectedId));
  }
}

async function refreshServers() {
  const res = await window.jvnc.servers.list();
  servers = res.servers;
  canStorePasswords = res.canStorePasswords;
  savePasswordInput.disabled = !canStorePasswords;
  savePasswordLabel.title = canStorePasswords ? '' : 'No secure keychain is available on this computer';
  if (!canStorePasswords) savePasswordInput.checked = false;
  renderServerList();
}

function formInput(): SavedServerInput {
  const { host, port } = parseTarget(hostInput.value, portInput.value);
  return { id: selectedId ?? undefined, name: nameInput.value, host, port, viewOnly: viewOnlyInput.checked };
}

async function saveServer() {
  const current = selected();
  let password: string | null | undefined;
  if (!savePasswordInput.checked) password = current?.hasPassword ? null : undefined;
  else if (passwordInput.value) password = passwordInput.value;
  try {
    const saved = await window.jvnc.servers.save(formInput(), password);
    await refreshServers();
    fillForm(saved);
    note('Saved.');
  } catch (err) {
    showFormError((err as Error).message);
  }
}

function showFormError(message: string) {
  connectError.textContent = message;
  connectError.hidden = false;
}

function showConnectView(error?: string) {
  // Re-sync a saved server's form (its password may have just been saved);
  // leave an unsaved form as typed so a failed attempt is easy to retry.
  if (selected()) fillForm(selected());
  sessionView.hidden = true;
  connectView.hidden = false;
  setSessionTitle(null);
  connectBtn.disabled = false;
  connectError.hidden = !error;
  connectError.textContent = error ?? '';
  hostInput.focus();
}

// The window title names the session, so separate windows can be told apart
// in the taskbar and in Alt+Tab.
function setSessionTitle(label: string | null) {
  if (label) sessionTitle.textContent = label;
  document.title = label ? `${label} - JVNC` : 'JVNC';
}

function showSessionView(label: string) {
  connectView.hidden = true;
  sessionView.hidden = false;
  setSessionTitle(label);
  sessionStatus.textContent = 'Connecting…';
  sessionStatus.dataset.state = 'connecting';
  setDisconnectLabel(false);
}

// Until the server answers, the Disconnect button reads Cancel.
function setDisconnectLabel(connected: boolean) {
  disconnectBtn.textContent = connected ? 'Disconnect' : 'Cancel';
  disconnectBtn.title = connected ? 'Close this session' : 'Stop trying to connect (Esc)';
}

function cancelOrDisconnect() {
  userDisconnected = true;
  if (rfb) rfb.disconnect();
  else showConnectView();
}

function askPassword(message: string): Promise<string | null> {
  passwordPrompt.textContent = message;
  passwordDialogInput.value = '';
  passwordDialog.showModal();
  return new Promise((resolve) => {
    passwordDialog.addEventListener(
      'close',
      () => resolve(passwordDialog.returnValue === 'ok' ? passwordDialogInput.value : null),
      { once: true },
    );
  });
}

// What the session is currently showing (null = whole desktop).
let currentView: (PickedRegion | SavedRegion) | null = null;

const sessionServer = () => servers.find((s) => s.id === sessionServerId) ?? null;
const sameArea = (a: SavedRegion, b: SavedRegion) =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/** Rebuild the toolbar's view dropdown: whole desktop, saved views, current area, picker. */
function setMonitorLabel(region: (PickedRegion | SavedRegion) | null) {
  currentView = region;
  const views = sessionServer()?.views ?? [];
  const match = region ? views.find((v) => sameArea(v, region) && v.label === region.label) : undefined;

  const opts: HTMLOptionElement[] = [new Option('Whole desktop', 'all')];
  if (views.length) {
    const group = document.createElement('optgroup');
    group.label = 'Saved views';
    for (const v of views) group.append(new Option(v.label, `view:${v.id}`));
    opts.push(group as unknown as HTMLOptionElement);
  }
  if (region && !match) opts.push(new Option(`Showing: ${region.label || 'Custom area'}`, 'current'));
  opts.push(new Option('Choose monitor or area…', 'pick'));
  viewSelect.replaceChildren(...opts);
  viewSelect.value = !region ? 'all' : match ? `view:${match.id}` : 'current';
}

function showView(region: (PickedRegion | SavedRegion) | null) {
  if (!rfb) return;
  rfb.region = region;
  setMonitorLabel(region);
  rememberRegion(region);
  rfb.focus();
}

async function updateSessionViews(views: SavedView[]) {
  const server = sessionServer();
  if (!server) throw new Error('Save this server first to keep views.');
  const { id, name, host, port, viewOnly } = server;
  const saved = await window.jvnc.servers.save({ id, name, host, port, viewOnly, views }, undefined);
  servers = servers.map((s) => (s.id === saved.id ? saved : s));
}

function formatRate(bytesPerSec: number): string {
  if (bytesPerSec < 1024) return `↓ ${bytesPerSec.toFixed(0)} B/s`;
  if (bytesPerSec < 1024 * 1024) return `↓ ${(bytesPerSec / 1024).toFixed(0)} KB/s`;
  return `↓ ${(bytesPerSec / 1024 / 1024).toFixed(1)} MB/s`;
}

function startBandwidthMeter(ch: TcpChannel) {
  stopBandwidthMeter();
  let last = ch.bytesReceived;
  let lastTime = performance.now();
  bandwidthTimer = window.setInterval(() => {
    const now = performance.now();
    const rate = ((ch.bytesReceived - last) * 1000) / (now - lastTime);
    last = ch.bytesReceived;
    lastTime = now;
    bandwidth.textContent = formatRate(rate);
  }, 1000);
}

function stopBandwidthMeter() {
  window.clearInterval(bandwidthTimer);
  bandwidth.textContent = '';
}

/** Remember the chosen monitor for a saved server. */
function rememberRegion(region: (PickedRegion | SavedRegion) | null) {
  const server = servers.find((s) => s.id === sessionServerId);
  if (!server) return;
  const { id, name, host, port, viewOnly } = server;
  window.jvnc.servers
    .save(
      { id, name, host, port, viewOnly, region: region && { x: region.x, y: region.y, width: region.width, height: region.height, label: region.label } },
      undefined,
    )
    .then((saved) => {
      servers = servers.map((s) => (s.id === saved.id ? saved : s));
    })
    .catch((err) => console.warn('Could not save monitor choice:', err));
}

async function connect() {
  const { host, port } = parseTarget(hostInput.value, portInput.value);
  if (!host) {
    showConnectView('Enter a host to connect to.');
    return;
  }

  const server = selected();
  sessionServerId = server?.id ?? null;
  let password = passwordInput.value;
  passwordToSave = null;
  if (password && server && savePasswordInput.checked) {
    passwordToSave = { id: server.id, password };
  } else if (!password && server?.hasPassword) {
    password = (await window.jvnc.servers.password(server.id)) ?? '';
  }

  connectBtn.disabled = true;
  everConnected = false;
  userDisconnected = false;
  showSessionView(`${host}:${port}`);

  channel = new TcpChannel(host, port);
  rfb = new RFB(screen, channel, {
    shared: true,
    credentials: password ? { password } : undefined,
  });
  cursorControl = installCursorFix(rfb, cursorSize());
  rfb.viewOnly = viewOnlyInput.checked;
  rfb.scaleViewport = scaleToggle.checked;
  rfb.background = '#0d0e11';
  rfb.focusOnClick = true;
  // Reuse this server's chosen monitor; checked against the real desktop
  // size once connected.
  if (server?.region) rfb.region = server.region;
  setMonitorLabel(server?.region ?? null);
  startBandwidthMeter(channel);

  rfb.addEventListener('connect', () => {
    everConnected = true;
    clipboard.reset();
    clipboard.pushLocal().catch(() => {});
    if (rfb?.region) {
      const { width, height } = rfb.desktopSize;
      if (!regionFits(rfb.region, width, height)) {
        // The remote desktop changed shape since this was saved.
        rfb.region = null;
        setMonitorLabel(null);
      }
    }
    if (server) window.jvnc.servers.markConnected(server.id).catch(() => {});
    if (passwordToSave) {
      // Only store a password once the server has accepted it.
      const { id, password: pw } = passwordToSave;
      passwordToSave = null;
      const target = servers.find((s) => s.id === id);
      if (target) {
        window.jvnc.servers
          .save({ id, name: target.name, host: target.host, port: target.port, viewOnly: target.viewOnly }, pw)
          .then(refreshServers)
          .catch((err) => console.warn('Could not save password:', err));
      }
    }
    sessionStatus.textContent = 'Connected';
    sessionStatus.dataset.state = 'connected';
    setDisconnectLabel(true);
    syncSystemKeys();
    rfb?.focus();
  });

  rfb.addEventListener('desktopname', (e) => {
    const name = (e as CustomEvent<{ name: string }>).detail.name;
    if (name) setSessionTitle(`${name} (${host}:${port})`);
  });

  rfb.addEventListener('credentialsrequired', async (e) => {
    const types = (e as CustomEvent<{ types: string[] }>).detail.types;
    if (types.includes('username')) {
      // Plain VNC auth (TightVNC) only asks for a password. Username-based
      // schemes come later; fail clearly rather than hang.
      rfb?.disconnect();
      showConnectView('This server asks for a username, which JVNC does not support yet.');
      return;
    }
    const pw = await askPassword(`${host}:${port} needs a password.`);
    if (pw === null) {
      userDisconnected = true;
      rfb?.disconnect();
      return;
    }
    if (server && savePasswordInput.checked) passwordToSave = { id: server.id, password: pw };
    rfb?.sendCredentials({ password: pw });
  });

  rfb.addEventListener('securityfailure', (e) => {
    const { status, reason } = (e as CustomEvent<{ status: number; reason: string }>).detail;
    sessionStatus.textContent = 'Authentication failed';
    sessionStatus.dataset.state = 'error';
    connectError.textContent = reason || `Authentication failed (status ${status}).`;
  });

  rfb.addEventListener('clipboard', (e) => {
    const text = (e as CustomEvent<{ text: string }>).detail.text;
    clipboard.fromRemote(text).catch(() => {});
  });

  rfb.addEventListener('disconnect', (e) => {
    const clean = (e as CustomEvent<{ clean: boolean }>).detail.clean;
    const socketError = channel?.error;
    const authError = connectError.textContent;
    closePicker?.();
    closePicker = null;
    stopBandwidthMeter();
    rfb = null;
    syncSystemKeys();
    channel = null;
    screen.replaceChildren();

    if (userDisconnected) return showConnectView();
    if (authError) return showConnectView(authError);
    if (!everConnected) {
      return showConnectView(socketError ? `Could not connect: ${socketError}` : 'Could not connect to the server.');
    }
    showConnectView(clean ? 'The server closed the connection.' : `Connection lost${socketError ? `: ${socketError}` : '.'}`);
  });
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  connectError.textContent = '';
  connect();
});

saveBtn.addEventListener('click', () => {
  if (!hostInput.value.trim()) return showFormError('Enter a host before saving.');
  saveServer();
});

forgetPasswordBtn.addEventListener('click', async () => {
  const current = selected();
  if (!current) return;
  await window.jvnc.servers.save({ ...current }, null);
  await refreshServers();
  fillForm(selected());
  note('Saved password removed.');
});

deleteBtn.addEventListener('click', async () => {
  const current = selected();
  if (!current || !confirm(`Delete "${current.name}" from your saved servers?`)) return;
  await window.jvnc.servers.remove(current.id);
  await refreshServers();
  fillForm(null);
});

$('new-server-btn').addEventListener('click', () => {
  fillForm(null);
  hostInput.focus();
});

serverList.addEventListener('click', (e) => {
  const li = (e.target as HTMLElement).closest('li');
  if (li?.dataset.id) fillForm(servers.find((s) => s.id === li.dataset.id) ?? null);
});

serverList.addEventListener('dblclick', (e) => {
  const li = (e.target as HTMLElement).closest('li');
  if (li?.dataset.id) form.requestSubmit();
});

disconnectBtn.addEventListener('click', cancelOrDisconnect);

// Esc cancels a connection attempt. Once connected, Esc goes to the server.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || sessionView.hidden || everConnected || passwordDialog.open) return;
  e.preventDefault();
  cancelOrDisconnect();
});

// Show or hide the session toolbar. The choice is remembered; when hidden,
// a small tab at the top of the window (or Ctrl+Shift+M) brings it back.
const TOOLBAR_PREF = 'jvnc.toolbarHidden';

function setToolbarHidden(hidden: boolean) {
  toolbar.hidden = hidden;
  showToolbarBtn.hidden = !hidden;
  try {
    localStorage.setItem(TOOLBAR_PREF, hidden ? 'yes' : 'no');
  } catch {
    // Not remembered; still applies to this window.
  }
  rfb?.focus();
}

try {
  if (localStorage.getItem(TOOLBAR_PREF) === 'yes') {
    toolbar.hidden = true;
    showToolbarBtn.hidden = false;
  }
} catch {
  // Not remembered; toolbar stays visible.
}

$('hide-toolbar-btn').addEventListener('click', () => setToolbarHidden(true));
showToolbarBtn.addEventListener('click', () => setToolbarHidden(false));
window.jvnc.window.onToggleToolbar(() => {
  if (!sessionView.hidden) setToolbarHidden(!toolbar.hidden);
});

// Full screen covers the whole window, title bar and menus included.
function showFullScreen(on: boolean) {
  fullScreenBtn.textContent = on ? '🗗' : '⛶';
  fullScreenBtn.title = on ? 'Leave full screen (F11)' : 'Full screen (F11)';
  fullScreenBtn.setAttribute('aria-label', on ? 'Leave full screen' : 'Full screen');
}
fullScreenBtn.addEventListener('click', () => {
  window.jvnc.window.toggleFullScreen();
  rfb?.focus();
});
window.jvnc.window.onFullScreen(showFullScreen);
window.jvnc.window.isFullScreen().then(showFullScreen).catch(() => {});

$('cad-btn').addEventListener('click', () => {
  rfb?.sendCtrlAltDel();
  rfb?.focus();
});

const XK_SUPER_L = 0xffeb;

$('win-btn').addEventListener('click', () => {
  if (rfb && !rfb.viewOnly) rfb.sendKey(XK_SUPER_L, 'MetaLeft'); // press and release
  rfb?.focus();
});

// Alt+Tab and the Windows key. Windows keeps these for itself, so the main
// process catches them with a keyboard hook while the window is in front and
// passes them here. The checkbox lets people keep using Alt+Tab locally.
const SYSTEM_KEYS_PREF = 'jvnc.sendSystemKeys';

function systemKeysWanted() {
  try {
    return localStorage.getItem(SYSTEM_KEYS_PREF) !== 'off';
  } catch {
    return true;
  }
}

function syncSystemKeys() {
  if (!window.jvnc.keys.systemCaptureSupported) return;
  const on = Boolean(rfb && everConnected && !rfb.viewOnly && systemKeysToggle.checked);
  window.jvnc.keys
    .setSystemCapture(on)
    .then((ok) => {
      if (!ok) showSessionError("Couldn't capture Alt+Tab on this computer.");
    })
    .catch((err) => console.warn('System key capture failed:', err));
}

if (window.jvnc.keys.systemCaptureSupported) {
  systemKeysLabel.hidden = false;
  systemKeysToggle.checked = systemKeysWanted();
  systemKeysToggle.addEventListener('change', () => {
    try {
      localStorage.setItem(SYSTEM_KEYS_PREF, systemKeysToggle.checked ? 'on' : 'off');
    } catch {
      // Not remembered; still applies to this session.
    }
    syncSystemKeys();
    rfb?.focus();
  });
  window.jvnc.keys.onSystemKey((keysym, code, down) => {
    // Key-ups always go through so nothing sticks on the server.
    if (!rfb || rfb.viewOnly || (down && closePicker)) return;
    rfb.sendKey(keysym, code, down);
  });
}

function showSessionError(message: string) {
  sessionStatus.textContent = message;
  sessionStatus.dataset.state = 'error';
}

function openPicker() {
  if (!rfb || closePicker) return;
  if (!everConnected) return showSessionError('Still connecting, try again in a moment.');
  // The picker needs JVNC's additions to noVNC, applied by `npm install`.
  if (!('desktopSize' in rfb)) {
    return showSessionError('Monitor picking needs the noVNC patch. Close JVNC, run "npm install", then start it again.');
  }
  const session = rfb;
  try {
    closePicker = openMonitorPicker({
      rfb: session,
      container: screen,
      savedViews: sessionServer()?.views ?? [],
      canSave: Boolean(sessionServer()),
      onSaveView: async (label, rect) => {
        const view: SavedView = {
          id: crypto.randomUUID(),
          label,
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
        };
        await updateSessionViews([...(sessionServer()?.views ?? []), view]);
        return view;
      },
      onDeleteView: async (id) => {
        await updateSessionViews((sessionServer()?.views ?? []).filter((v) => v.id !== id));
        setMonitorLabel(currentView);
      },
      onPick: (region) => {
        closePicker = null;
        showView(region);
      },
      onCancel: () => {
        closePicker = null;
        session.focus();
      },
    });
  } catch (err) {
    closePicker = null;
    console.error('Monitor picker failed:', err);
    showSessionError(`Couldn't open the monitor picker: ${(err as Error).message}`);
  }
}

viewSelect.addEventListener('change', () => {
  const value = viewSelect.value;
  if (value === 'pick') {
    setMonitorLabel(currentView); // put the dropdown back while picking
    openPicker();
  } else if (value === 'all') {
    showView(null);
  } else if (value.startsWith('view:')) {
    const view = sessionServer()?.views?.find((v) => `view:${v.id}` === value);
    if (view) showView(view);
  }
});

// Mouse pointer size. "auto" keeps the pointer in proportion to the remote
// screen as shown (smaller when Fit to window shrinks it).
const CURSOR_SIZE_PREF = 'jvnc.cursorSize';

function cursorSize(): CursorSize {
  const n = Number(cursorSizeSelect.value);
  return cursorSizeSelect.value !== 'auto' && n > 0 ? n : 'auto';
}

try {
  const saved = localStorage.getItem(CURSOR_SIZE_PREF);
  if (saved && [...cursorSizeSelect.options].some((o) => o.value === saved)) cursorSizeSelect.value = saved;
} catch {
  // Not remembered; use the default.
}

cursorSizeSelect.addEventListener('change', () => {
  try {
    localStorage.setItem(CURSOR_SIZE_PREF, cursorSizeSelect.value);
  } catch {
    // Not remembered; still applies to this session.
  }
  cursorControl?.setSize(cursorSize());
  rfb?.focus();
});

scaleToggle.addEventListener('change', () => {
  if (rfb) rfb.scaleViewport = scaleToggle.checked;
});

// Two-way text clipboard sync. The local clipboard is offered to the server
// on connect and whenever this window regains focus (see src/clipboard.ts).
const CLIPBOARD_PREF = 'jvnc.clipboardSync';
const clipboard = new ClipboardSync(window.jvnc.clipboard, (text) => rfb?.clipboardPasteFrom(text));
try {
  if (localStorage.getItem(CLIPBOARD_PREF) === 'off') clipboardToggle.checked = false;
} catch {
  // Not remembered; use the default.
}
clipboard.enabled = clipboardToggle.checked;

clipboardToggle.addEventListener('change', () => {
  clipboard.enabled = clipboardToggle.checked;
  try {
    localStorage.setItem(CLIPBOARD_PREF, clipboardToggle.checked ? 'on' : 'off');
  } catch {
    // Not remembered; still applies to this session.
  }
  if (clipboard.enabled && rfb) {
    clipboard.reset();
    clipboard.pushLocal().catch(() => {});
  }
  rfb?.focus();
});

window.addEventListener('focus', () => {
  if (rfb) clipboard.pushLocal().catch(() => {});
});

for (const id of ['new-window-btn', 'session-new-window-btn']) {
  $(id).addEventListener('click', () => window.jvnc.newWindow());
}

// Another window saved, deleted or connected to a server: pick up the change.
// Only the list is redrawn, so a half-typed form here is left alone.
window.jvnc.servers.onChanged(() => {
  refreshServers().catch(() => {});
});

refreshServers()
  .then(() => fillForm(null))
  .catch((err) => showFormError(`Could not load saved servers: ${(err as Error).message}`));
hostInput.focus();
