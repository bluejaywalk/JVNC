/// <reference types="vite/client" />

interface TcpHandlers {
  onOpen: () => void;
  onData: (data: Uint8Array) => void;
  onError: (message: string) => void;
  onClose: () => void;
}

interface Window {
  jvnc: {
    platform: string;
    tcp: {
      open(host: string, port: number, handlers: TcpHandlers): number;
      send(id: number, data: Uint8Array): void;
      close(id: number): void;
    };
  };
}
