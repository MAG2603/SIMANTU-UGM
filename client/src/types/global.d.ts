declare module "*.json" {
  const value: any;
  export default value;
}

interface ElectronUpdatePayload {
  type?: string;
  message?: string;
  version?: string;
  percent?: number;
  error?: string;
}

interface ElectronAPI {
  minimize: () => void;
  maximize: () => void;
  close: () => void;
  showNotification: (
    optsOrTitle: string | { title: string; body: string; icon?: string; duration?: number },
    body?: string
  ) => void;
  onWindowHide: (cb: () => void) => void;
  offWindowHide: (cb: () => void) => void;
  checkForUpdates: () => Promise<{ ok: boolean; message?: string; info?: unknown }>;
  installUpdateNow: () => Promise<{ ok: boolean; message?: string }>;
  onUpdateStatus: (cb: (_event: unknown, payload?: ElectronUpdatePayload) => void) => void;
  offUpdateStatus: (cb: (_event: unknown, payload?: ElectronUpdatePayload) => void) => void;
  fetchMissedSchedules: (serverUrl: string) => Promise<any[]>;
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}

export {};
