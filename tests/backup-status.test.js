import { describe, it, expect, beforeEach } from 'vitest';
import { isBackupOverdue, getLastBackupAt, setLastBackupAt, BACKUP_REMINDER_DAYS } from '../src/components/backup/backupStatus';
import { canAccessPage } from '../src/db/session';

const NOW = new Date('2026-11-20T12:00:00.000Z').getTime();
const daysAgo = (d) => new Date(NOW - d * 86400000).toISOString();

describe('knowing when a backup is due', () => {
  beforeEach(() => localStorage.removeItem('stockapp_last_backup_at'));

  it('is due when there has never been one, or the date is unreadable', () => {
    expect(isBackupOverdue(null, NOW)).toBe(true);
    expect(isBackupOverdue(undefined, NOW)).toBe(true);
    expect(isBackupOverdue('not a date', NOW)).toBe(true);
  });

  it('is not due within a week, and is due after it', () => {
    expect(BACKUP_REMINDER_DAYS).toBe(7);
    expect(isBackupOverdue(daysAgo(0), NOW)).toBe(false);
    expect(isBackupOverdue(daysAgo(6.9), NOW)).toBe(false);
    expect(isBackupOverdue(daysAgo(7.1), NOW)).toBe(true);
    expect(isBackupOverdue(daysAgo(30), NOW)).toBe(true);
  });

  it('remembers the last backup made on this computer', () => {
    expect(getLastBackupAt()).toBeNull();
    setLastBackupAt('2026-11-19T08:00:00.000Z');
    expect(getLastBackupAt()).toBe('2026-11-19T08:00:00.000Z');
    expect(isBackupOverdue(undefined, NOW)).toBe(false); // reads the saved value by default
  });
});

describe('who can open the Backup page', () => {
  it('only the Super Admin', () => {
    expect(canAccessPage('super_admin', 'backup')).toBe(true);
    for (const role of ['owner', 'admin', 'manager', 'cashier']) expect(canAccessPage(role, 'backup')).toBe(false);
  });
});
