import RFB from '@novnc/novnc';
import { TcpChannel } from './tcp-channel';
import { parseTarget } from './connection';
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
const screen = $('screen');
const sessionTitle = $('session-title');
const sessionStatus = $('session-status');
const scaleToggle = $<HTMLInputElement>('scale-toggle');
const passwordDialog = $<HTMLDialogElement>('password-dialog');
const passwordDialogInput = $<HTMLInputElement>('password-dialog-input');
const passwordPrompt = $('password-prompt');

let rfb: RFB | null = null;
let channel: TcpChannel | null = null;
let everConnected = false;
let userDisconnected = false;

function showConnectView(error?: string) {
  sessionView.hidden = true;
  connectView.hidden = false;
  connectBtn.disabled = false;
  connectError.hidden = !error;
  connectError.textContent = error ?? '';
  hostInput.focus();
}

function showSessionView(label: string) {
  connectView.hidden = true;
  sessionView.hidden = false;
  sessionTitle.textContent = label;
  sessionStatus.textContent = 'Connecting…';
  sessionStatus.dataset.state = 'connecting';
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

function connect() {
  const { host, port } = parseTarget(hostInput.value, portInput.value);
  if (!host) {
    showConnectView('Enter a host to connect to.');
    return;
  }

  connectBtn.disabled = true;
  everConnected = false;
  userDisconnected = false;
  showSessionView(`${host}:${port}`);

  channel = new TcpChannel(host, port);
  const password = passwordInput.value;
  rfb = new RFB(screen, channel, {
    shared: true,
    credentials: password ? { password } : undefined,
  });
  rfb.viewOnly = viewOnlyInput.checked;
  rfb.scaleViewport = scaleToggle.checked;
  rfb.background = '#0d0e11';
  rfb.focusOnClick = true;

  rfb.addEventListener('connect', () => {
    everConnected = true;
    sessionStatus.textContent = 'Connected';
    sessionStatus.dataset.state = 'connected';
    rfb?.focus();
  });

  rfb.addEventListener('desktopname', (e) => {
    const name = (e as CustomEvent<{ name: string }>).detail.name;
    if (name) sessionTitle.textContent = `${name} (${host}:${port})`;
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
    navigator.clipboard.writeText(text).catch(() => {});
  });

  rfb.addEventListener('disconnect', (e) => {
    const clean = (e as CustomEvent<{ clean: boolean }>).detail.clean;
    const socketError = channel?.error;
    const authError = connectError.textContent;
    rfb = null;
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

$('disconnect-btn').addEventListener('click', () => {
  userDisconnected = true;
  rfb?.disconnect();
});

$('cad-btn').addEventListener('click', () => {
  rfb?.sendCtrlAltDel();
  rfb?.focus();
});

scaleToggle.addEventListener('change', () => {
  if (rfb) rfb.scaleViewport = scaleToggle.checked;
});

// Send local clipboard text to the remote when pasting into the session.
window.addEventListener('paste', (e) => {
  const text = e.clipboardData?.getData('text/plain');
  if (rfb && text) rfb.clipboardPasteFrom(text);
});

hostInput.focus();
