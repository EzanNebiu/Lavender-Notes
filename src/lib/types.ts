export type Repeat = 'none' | 'daily' | 'weekly' | 'monthly';

export interface Reminder {
  /** First (or only) time the reminder goes off, ms since epoch. */
  at: number;
  repeat: Repeat;
}

export interface Note {
  id: string;
  title: string;
  /** TipTap document JSON. */
  content: unknown;
  /** Plain text of the content, for search and previews. */
  text: string;
  pinned: boolean;
  reminder: Reminder | null;
  createdAt: number;
  /** Last change; the newer copy wins when devices sync. */
  updatedAt: number;
  /** In the trash since this time; restored or purged after 30 days. */
  trashedAt?: number | null;
  /** Locked notes keep content and text encrypted in `cipher`; content is null and text empty. */
  locked?: boolean;
  cipher?: Cipher | null;
  /** Deleted for good: kept as an empty tombstone so the delete reaches the other device. */
  deleted: boolean;
}

export interface Cipher {
  salt: string;
  iv: string;
  data: string;
}

export interface SyncState {
  status: 'idle' | 'syncing' | 'ok' | 'offline' | 'unpaired' | 'error';
  lastSync: number | null;
  message?: string;
}

export interface DesktopSyncInfo {
  addresses: string[];
  port: number;
  code: string;
  lastSync: { at: number; device: string } | null;
  dataDir: string;
  openAtLogin: boolean;
}

/** API the Electron preload script exposes as window.lavender. */
export interface DesktopBridge {
  load(): Promise<Note[]>;
  put(notes: Note[]): Promise<void>;
  onChanged(cb: (notes: Note[]) => void): () => void;
  onOpenNote(cb: (id: string) => void): () => void;
  onSynced(cb: (info: DesktopSyncInfo) => void): () => void;
  syncInfo(): Promise<DesktopSyncInfo>;
  newCode(): Promise<DesktopSyncInfo>;
  setOpenAtLogin(on: boolean): Promise<DesktopSyncInfo>;
  openDataFolder(): Promise<void>;
  version(): Promise<string>;
  checkUpdate(): Promise<UpdateInfo | null>;
  installUpdate(info: UpdateInfo): Promise<string>;
  onUpdateProgress(cb: (pct: number) => void): () => void;
}

export interface UpdateInfo {
  version: string;
  notes: string;
  url: string;
  sha256: string | null;
  size: number;
  pageUrl: string;
}

declare global {
  interface Window {
    lavender?: DesktopBridge;
  }
}
