// Fork: update check through the proxy Meetily already uses for Claude Code. Windows gives the
// company proxy only as a PAC script, which the updater cannot read, so a plain check() went
// direct and timed out. Falls back to a direct check (off VPN, or no proxy configured).

import { invoke } from '@tauri-apps/api/core';
import { check, Update } from '@tauri-apps/plugin-updater';

export async function forkCheck(): Promise<Update | null> {
  let proxy: string | null = null;
  try {
    proxy = await invoke<string | null>('fork_update_proxy');
  } catch {
    // Older backend or not in Tauri: direct check.
  }
  if (proxy) {
    try {
      return await check({ proxy, timeout: 30_000 });
    } catch (e) {
      console.warn('[ForkUpdates] check through the proxy failed, trying direct', e);
    }
  }
  return check();
}
