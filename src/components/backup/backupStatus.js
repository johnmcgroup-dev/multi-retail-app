// Small browser-side helpers for the Backup page: when the last backup was made,
// whether one is overdue, and the browser's "do not clean up my data" setting.

const LAST_BACKUP_KEY = 'stockapp_last_backup_at';
export const BACKUP_REMINDER_DAYS = 7;

export function getLastBackupAt() {
  return localStorage.getItem(LAST_BACKUP_KEY);
}

export function setLastBackupAt(iso) {
  localStorage.setItem(LAST_BACKUP_KEY, iso);
}

// True if there has never been a backup on this computer, or the last one is
// older than `days`. (It only knows about backups made here - a backup made on
// another computer will not be seen.)
export function isBackupOverdue(lastIso = getLastBackupAt(), now = Date.now(), days = BACKUP_REMINDER_DAYS) {
  if (!lastIso) return true;
  const last = new Date(lastIso).getTime();
  if (Number.isNaN(last)) return true;
  return now - last > days * 86400000;
}

// Browsers may clear a site's stored data when the computer runs low on space,
// unless the site has been marked "persistent".
export async function storagePersisted() {
  try { return (await navigator.storage?.persisted?.()) ?? false; } catch { return false; }
}

export async function requestPersistentStorage() {
  try { return (await navigator.storage?.persist?.()) ?? false; } catch { return false; }
}

// Hands the bytes to the browser as a file download.
export function downloadBytes(bytes, filename, type = 'application/octet-stream') {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
