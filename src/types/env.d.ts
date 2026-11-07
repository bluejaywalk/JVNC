/// <reference types="vite/client" />

interface TcpHandlers {
  onOpen: () => void;
  onData: (data: Uint8Array) => void;
  onError: (message: string) => void;
  onClose: () => void;
}

interface SavedRegion {
  x: number;
  y: number;
  width: number;
  height: number;
  label?: string;
}

interface SavedView extends SavedRegion {
  id: string;
  label: string;
}

interface SavedServer {
  id: string;
  region?: SavedRegion;
  views?: SavedView[];
  name: string;
  host: string;
  port: number;
  viewOnly: boolean;
  hasPassword: boolean;
  createdAt: number;
  lastConnectedAt?: number;
}

interface SavedServerInput {
  id?: string;
  name: string;
  host: string;
  port: number;
  viewOnly: boolean;
  /** object = set, null = whole desktop, omitted = keep */
  region?: SavedRegion | null;
  /** array = replace the list, omitted = keep */
  views?: SavedView[];
}

/** The API exposed by electron/preload.cjs. */
interface JvncApi {
  platform: string;
  keys: {
    /** True on Windows, where Alt+Tab and the Windows key can be captured. */
    systemCaptureSupported: boolean;
    /** Turn capture on or off. Resolves false if it couldn't be turned on. */
    setSystemCapture(on: boolean): Promise<boolean>;
    /** Called for each captured key press and release. */
    onSystemKey(handler: (keysym: number, code: string, down: boolean) => void): void;
  };
  tcp: {
    open(host: string, port: number, handlers: TcpHandlers): number;
    send(id: number, data: Uint8Array): void;
    close(id: number): void;
  };
  /** TEMPORARY (cursor debugging). */
  debugCursor?(shape: { rgba: Uint8Array; w: number; h: number; hotx: number; hoty: number; stage: string }): void;
  servers: {
    list(): Promise<{ servers: SavedServer[]; canStorePasswords: boolean }>;
    /** password: string = set, null = forget, undefined = keep as is */
    save(server: SavedServerInput, password?: string | null): Promise<SavedServer>;
    remove(id: string): Promise<null>;
    password(id: string): Promise<string | null>;
    markConnected(id: string): Promise<null>;
  };
}

interface Window {
  jvnc: JvncApi;
}
