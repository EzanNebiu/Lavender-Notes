import { CapacitorHttp, registerPlugin } from '@capacitor/core';
import type { UpdateInfo } from './types';
import { platform } from './platform';

/** Where releases are published. */
export const REPO = 'EzanNebiu/Lavender-Notes';
const LATEST_URL = `https://api.github.com/repos/${REPO}/releases/latest`;
const LAST_CHECK = 'lavender-update-last';
const SKIPPED = 'lavender-update-skipped';
const AUTO = 'lavender-update-auto';
const DAY = 24 * 3_600_000;

interface NativeUpdater {
  canInstall(): Promise<{ value: boolean }>;
  openInstallSettings(): Promise<void>;
  downloadAndInstall(o: { url: string; sha256: string | null; size: number }): Promise<{ value: string }>;
}
const Native = registerPlugin<NativeUpdater>('Updater');

export const updatesSupported = platform !== 'web';

export function autoCheckEnabled() {
  return localStorage.getItem(AUTO) !== 'off';
}
export function setAutoCheck(on: boolean) {
  localStorage.setItem(AUTO, on ? 'on' : 'off');
}
export function lastChecked(): number {
  return Number(localStorage.getItem(LAST_CHECK) || 0);
}

export async function appVersion(): Promise<string> {
  if (platform === 'desktop') return window.lavender!.version();
  if (platform === 'android') {
    const { App } = await import('@capacitor/app');
    return (await App.getInfo()).version;
  }
  return '0.0.0';
}

/** Compares "1.2.3" style versions. Positive when a is newer. */
export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = b.replace(/^v/i, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

interface GithubAsset {
  name: string;
  size: number;
  browser_download_url: string;
  digest?: string | null;
}

/**
 * Asks GitHub for the latest release (a plain public request; nothing about you is sent).
 * Returns null when there's nothing newer, or when it was skipped / checked today (unless forced).
 */
export async function checkForUpdate(opts: { force?: boolean } = {}): Promise<UpdateInfo | null> {
  if (!updatesSupported) return null;
  if (!opts.force && Date.now() - lastChecked() < DAY) return null;

  let info: UpdateInfo | null;
  if (platform === 'desktop') {
    info = await window.lavender!.checkUpdate();
  } else {
    const r = await CapacitorHttp.get({
      url: LATEST_URL,
      headers: { Accept: 'application/vnd.github+json' },
      connectTimeout: 10000,
      readTimeout: 15000,
    });
    if (r.status !== 200) throw new Error(`GitHub answered ${r.status}`);
    const rel = (typeof r.data === 'string' ? JSON.parse(r.data) : r.data) as {
      tag_name: string;
      body?: string;
      html_url: string;
      assets: GithubAsset[];
    };
    const version = rel.tag_name.replace(/^v/i, '');
    const apk = rel.assets.find((a) => a.name.endsWith('.apk'));
    info =
      apk && compareVersions(version, await appVersion()) > 0
        ? { version, notes: (rel.body ?? '').trim(), url: apk.browser_download_url, sha256: apk.digest ?? null, size: apk.size, pageUrl: rel.html_url }
        : null;
  }
  localStorage.setItem(LAST_CHECK, String(Date.now()));
  if (info && !opts.force && localStorage.getItem(SKIPPED) === info.version) return null;
  return info;
}

export function skipVersion(version: string) {
  localStorage.setItem(SKIPPED, version);
}

export async function canInstall(): Promise<boolean> {
  if (platform !== 'android') return true;
  return (await Native.canInstall()).value;
}

export async function openInstallSettings() {
  if (platform === 'android') await Native.openInstallSettings();
}

/** Downloads, verifies and starts the installer. Resolves "started" or a message for you. */
export async function installUpdate(info: UpdateInfo): Promise<string> {
  if (platform === 'desktop') return window.lavender!.installUpdate(info);
  return (await Native.downloadAndInstall({ url: info.url, sha256: info.sha256, size: info.size })).value;
}
