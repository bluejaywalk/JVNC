// Minimal typings for the parts of noVNC's RFB class that JVNC uses,
// including the additions from patches/@novnc+novnc+1.7.0.patch.
// Full API: node_modules/@novnc/novnc/docs/API.md
declare module '@novnc/novnc' {
  export interface RfbCredentials {
    username?: string;
    password?: string;
    target?: string;
  }

  export interface RfbOptions {
    shared?: boolean;
    credentials?: RfbCredentials;
    wsProtocols?: string[];
  }

  /** A rectangle of the remote desktop, in remote pixels. */
  export interface Rect {
    x: number;
    y: number;
    width: number;
    height: number;
  }

  export interface Screen extends Rect {
    id: number;
  }

  export default class RFB extends EventTarget {
    constructor(target: HTMLElement, urlOrChannel: string | object, options?: RfbOptions);
    viewOnly: boolean;
    focusOnClick: boolean;
    clipViewport: boolean;
    dragViewport: boolean;
    scaleViewport: boolean;
    resizeSession: boolean;
    showDotCursor: boolean;
    background: string;
    qualityLevel: number;
    compressionLevel: number;
    readonly capabilities: { power: boolean };
    /** JVNC patch: size of the whole remote desktop. */
    readonly desktopSize: { width: number; height: number };
    /** JVNC patch: monitors reported by the server (empty if not supported). */
    readonly screens: Screen[];
    /** JVNC patch: region of the desktop to show and stream; null = whole desktop. */
    region: Rect | null;
    disconnect(): void;
    sendCredentials(credentials: RfbCredentials): void;
    sendCtrlAltDel(): void;
    sendKey(keysym: number, code: string | null, down?: boolean): void;
    focus(options?: FocusOptions): void;
    blur(): void;
    clipboardPasteFrom(text: string): void;
  }
}
