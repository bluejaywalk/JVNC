// Captures key combinations that Windows normally keeps for itself (Alt+Tab,
// the Windows key, Ctrl+Esc, Alt+Esc) so they can be sent to the VNC server.
//
// Windows handles these before any app sees them, so a web page can't catch
// them. While a session is open and the JVNC window is in front, we install a
// low-level keyboard hook (WH_KEYBOARD_LL) that swallows just these keys and
// hands them to the renderer, which sends them to the server. Everything else
// passes through untouched, and the hook is removed as soon as the window
// loses focus.
//
// Ctrl+Alt+Del can't be captured by any app; the toolbar button covers it.

const VK_TAB = 0x09;
const VK_ESCAPE = 0x1b;
const VK_LWIN = 0x5b;
const VK_RWIN = 0x5c;
const VK_CONTROL = 0x11;

/** The keys we may capture, with the X11 keysym and DOM code noVNC expects. */
const KEYS = {
  [VK_TAB]: { keysym: 0xff09, code: 'Tab' },
  [VK_ESCAPE]: { keysym: 0xff1b, code: 'Escape' },
  [VK_LWIN]: { keysym: 0xffeb, code: 'MetaLeft' }, // Super_L
  [VK_RWIN]: { keysym: 0xffec, code: 'MetaRight' }, // Super_R
};

/**
 * Decides whether one key event should be taken from Windows and sent to the
 * server instead.
 * @param {number} vk Windows virtual-key code
 * @param {{ down: boolean, alt: boolean, ctrl: boolean, held: Set<number> }} state
 *   `held` holds the keys whose key-down we already captured.
 */
function shouldCapture(vk, { down, alt, ctrl, held }) {
  if (!(vk in KEYS)) return false;
  // Always take the key-up of a key we took the key-down of, even if Alt or
  // Ctrl was let go first, so the server never sees a stuck key.
  if (!down) return held.has(vk);
  switch (vk) {
    case VK_LWIN:
    case VK_RWIN:
      return true;
    case VK_TAB:
      return alt; // Alt+Tab, Alt+Shift+Tab
    case VK_ESCAPE:
      return alt || ctrl; // Alt+Esc, Ctrl+Esc, Ctrl+Shift+Esc
    default:
      return false;
  }
}

/** Win32 bindings, loaded only on Windows and only when first needed. */
let win32 = null;
function loadWin32() {
  if (win32) return win32;
  const koffi = require('koffi');
  const user32 = koffi.load('user32.dll');
  const kernel32 = koffi.load('kernel32.dll');
  const KBDLLHOOKSTRUCT = koffi.struct('KBDLLHOOKSTRUCT', {
    vkCode: 'uint32',
    scanCode: 'uint32',
    flags: 'uint32',
    time: 'uint32',
    dwExtraInfo: 'uintptr_t',
  });
  const HookProc = koffi.proto('__stdcall', 'LowLevelKeyboardProc', 'intptr_t', [
    'int',
    'uintptr_t',
    koffi.pointer(KBDLLHOOKSTRUCT),
  ]);
  win32 = {
    koffi,
    KBDLLHOOKSTRUCT,
    HookProcPtr: koffi.pointer(HookProc),
    SetWindowsHookExW: user32.func('__stdcall', 'SetWindowsHookExW', 'void *', [
      'int',
      koffi.pointer(HookProc),
      'void *',
      'uint32',
    ]),
    UnhookWindowsHookEx: user32.func('__stdcall', 'UnhookWindowsHookEx', 'bool', ['void *']),
    CallNextHookEx: user32.func('__stdcall', 'CallNextHookEx', 'intptr_t', [
      'void *',
      'int',
      'uintptr_t',
      koffi.pointer(KBDLLHOOKSTRUCT),
    ]),
    GetForegroundWindow: user32.func('__stdcall', 'GetForegroundWindow', 'void *', []),
    GetAsyncKeyState: user32.func('__stdcall', 'GetAsyncKeyState', 'int16', ['int']),
    GetModuleHandleW: kernel32.func('__stdcall', 'GetModuleHandleW', 'void *', ['void *']),
  };
  return win32;
}

const WH_KEYBOARD_LL = 13;
const HC_ACTION = 0;
const WM_KEYDOWN = 0x0100;
const WM_SYSKEYDOWN = 0x0104;
const LLKHF_ALTDOWN = 0x20;

/**
 * Low-level keyboard hook for one window. `onKey(keysym, code, down)` is
 * called for every captured key.
 */
class WindowsKeyHook {
  constructor(win, onKey) {
    this.win = win;
    this.onKey = onKey;
    this.hook = null;
    this.callback = null;
    this.held = new Set();
    const handle = win.getNativeWindowHandle();
    this.hwnd = handle.length >= 8 ? handle.readBigUInt64LE(0) : BigInt(handle.readUInt32LE(0));
  }

  get running() {
    return this.hook !== null;
  }

  start() {
    if (this.hook) return;
    const w = loadWin32();
    this.callback = w.koffi.register(this, this.proc, w.HookProcPtr);
    this.hook = w.SetWindowsHookExW(WH_KEYBOARD_LL, this.callback, w.GetModuleHandleW(null), 0);
    if (!this.hook) {
      w.koffi.unregister(this.callback);
      this.callback = null;
      throw new Error('Windows refused the keyboard hook');
    }
  }

  stop() {
    if (!this.hook) return;
    const w = loadWin32();
    w.UnhookWindowsHookEx(this.hook);
    w.koffi.unregister(this.callback);
    this.hook = null;
    this.callback = null;
    // Let go of anything still held on the server.
    for (const vk of this.held) this.onKey(KEYS[vk].keysym, KEYS[vk].code, false);
    this.held.clear();
  }

  isForeground(w) {
    const fg = w.GetForegroundWindow();
    return fg !== null && w.koffi.address(fg) === this.hwnd;
  }

  // Runs on the main thread for every key press anywhere in Windows, so it
  // must be quick and must never throw. Windows silently drops hooks that
  // take too long.
  proc(nCode, wParam, lParam) {
    const w = win32;
    try {
      if (nCode === HC_ACTION && this.isForeground(w)) {
        const info = w.koffi.decode(lParam, w.KBDLLHOOKSTRUCT);
        const vk = info.vkCode;
        const msg = Number(wParam);
        const down = msg === WM_KEYDOWN || msg === WM_SYSKEYDOWN;
        const alt = (info.flags & LLKHF_ALTDOWN) !== 0;
        const ctrl = (w.GetAsyncKeyState(VK_CONTROL) & 0x8000) !== 0;
        if (shouldCapture(vk, { down, alt, ctrl, held: this.held })) {
          if (down) this.held.add(vk);
          else this.held.delete(vk);
          this.onKey(KEYS[vk].keysym, KEYS[vk].code, down);
          return 1; // swallow: Windows and other apps never see it
        }
      }
    } catch (err) {
      console.error('Keyboard hook error:', err);
    }
    return w.CallNextHookEx(null, nCode, wParam, lParam);
  }
}

/**
 * Wires system-key capture to a window. The renderer turns it on while a
 * session is open; the hook itself only runs while the window has focus.
 * Returns { supported, setEnabled(on) }.
 */
function attachSystemKeys(win) {
  if (process.platform !== 'win32') return { supported: false, setEnabled() {} };

  let enabled = false;
  let hook = null;
  const send = (keysym, code, down) => {
    if (!win.isDestroyed()) win.webContents.send('keys:system', keysym, code, down);
  };

  const update = () => {
    const want = enabled && !win.isDestroyed() && win.isFocused();
    try {
      if (want) {
        hook ??= new WindowsKeyHook(win, send);
        hook.start();
      } else {
        hook?.stop();
      }
    } catch (err) {
      console.error('Could not capture system keys:', err);
    }
  };

  win.on('focus', update);
  win.on('blur', update);
  win.on('closed', () => {
    enabled = false;
    hook?.stop();
  });

  return {
    supported: true,
    setEnabled(on) {
      enabled = Boolean(on);
      update();
      // Report whether the hook really is running when it should be.
      return !enabled || !win.isFocused() || Boolean(hook?.running);
    },
  };
}

module.exports = { attachSystemKeys, shouldCapture, KEYS, VK_TAB, VK_ESCAPE, VK_LWIN, VK_RWIN };
