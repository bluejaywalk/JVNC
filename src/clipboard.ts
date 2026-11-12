// Two-way text clipboard sync between this computer and the VNC server.
//
// Remote -> local: whenever the server announces a new clipboard, write it to
// the OS clipboard.
//
// Local -> remote: noVNC swallows Ctrl+V / Cmd+V as a key press for the remote,
// so the browser never fires a paste event. Instead, push the local clipboard
// to the server when the session connects and whenever the window regains
// focus. That way the remote already has the text by the time you press
// Ctrl+V there.

export interface ClipboardIo {
  read(): Promise<string>;
  write(text: string): Promise<void>;
}

export class ClipboardSync {
  /** Last text known to be on both sides, so nothing is echoed back. */
  private shared: string | null = null;
  enabled = true;

  private io: ClipboardIo;
  private send: (text: string) => void;

  constructor(io: ClipboardIo, send: (text: string) => void) {
    this.io = io;
    this.send = send;
  }

  /** The server's clipboard changed. */
  async fromRemote(text: string): Promise<void> {
    if (!this.enabled || text === this.shared) return;
    this.shared = text;
    await this.io.write(text);
  }

  /** Offer the local clipboard to the server if it changed. */
  async pushLocal(): Promise<void> {
    if (!this.enabled) return;
    const text = await this.io.read();
    if (!text || text === this.shared) return;
    this.shared = text;
    this.send(text);
  }

  /** Forget what was shared, e.g. for a new session. */
  reset(): void {
    this.shared = null;
  }
}
