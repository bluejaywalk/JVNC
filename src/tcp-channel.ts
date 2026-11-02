// A WebSocket-shaped object that noVNC can use as its transport.
// Bytes go to the Electron main process over IPC, which holds a real TCP
// socket to the VNC server. This replaces the websockify-style proxy that
// browser-based VNC clients normally need.

const CONNECTING = 0;
const OPEN = 1;
const CLOSING = 2;
const CLOSED = 3;

type Handler<E = Event> = ((ev: E) => void) | null;

export class TcpChannel {
  // noVNC checks that these exist as own properties, so declare them all.
  binaryType = 'arraybuffer';
  protocol = '';
  readyState = CONNECTING;
  onopen: Handler = null;
  onmessage: Handler<{ data: ArrayBuffer }> = null;
  onerror: Handler = null;
  onclose: Handler<CloseEvent | { code: number; reason: string; wasClean: boolean }> = null;

  /** Total bytes received from the server, for the bandwidth readout. */
  bytesReceived = 0;

  private id: number;
  private lastError = '';

  constructor(host: string, port: number) {
    this.id = window.jvnc.tcp.open(host, port, {
      onOpen: () => {
        this.readyState = OPEN;
        this.onopen?.(new Event('open'));
      },
      onData: (data) => {
        this.bytesReceived += data.byteLength;
        // Copy into a standalone ArrayBuffer (the IPC buffer may be a view).
        const buf = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
        this.onmessage?.({ data: buf });
      },
      onError: (message) => {
        this.lastError = message;
        this.onerror?.(new Event('error'));
      },
      onClose: () => {
        const wasOpen = this.readyState === OPEN || this.readyState === CLOSING;
        this.readyState = CLOSED;
        this.onclose?.({
          code: wasOpen ? 1000 : 1006,
          reason: this.lastError,
          wasClean: wasOpen && !this.lastError,
        });
      },
    });
  }

  /** The most recent socket error from the main process, if any. */
  get error(): string {
    return this.lastError;
  }

  send(data: ArrayBuffer | ArrayBufferView): void {
    if (this.readyState !== OPEN) return;
    const bytes =
      data instanceof ArrayBuffer
        ? new Uint8Array(data)
        : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    window.jvnc.tcp.send(this.id, bytes);
  }

  close(): void {
    if (this.readyState === CLOSING || this.readyState === CLOSED) return;
    this.readyState = CLOSING;
    window.jvnc.tcp.close(this.id);
  }
}
