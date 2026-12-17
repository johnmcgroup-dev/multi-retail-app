import { describe, it, expect, vi, afterEach } from 'vitest';
import { newId } from '../src/db/id';

afterEach(() => vi.restoreAllMocks());
const V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const timeOf = (id) => parseInt(id.replace(/-/g, '').slice(0, 12), 16);

describe('record IDs', () => {
  it('are standard version-7 UUIDs with no prefix, even when an old-style prefix is passed', () => {
    expect(newId()).toMatch(V7);
    expect(newId('prod')).toMatch(V7);
    expect(newId('prod').startsWith('prod')).toBe(false);
  });

  it('never repeat, even created in a tight loop', () => {
    const ids = Array.from({ length: 30000 }, () => newId());
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('sort in the order they were made - also within one millisecond, which is what keeps database indexes tidy', () => {
    const ids = Array.from({ length: 20000 }, () => newId());
    expect([...ids].sort()).toEqual(ids);
  });

  it('carry the time they were made', () => {
    const before = Date.now();
    const t = timeOf(newId());
    expect(t).toBeGreaterThanOrEqual(before - 5000); // the clock is a counter-driven maximum, so it can run slightly ahead
    expect(t).toBeLessThanOrEqual(Date.now() + 5000);
  });

  it('keep increasing if the computer\'s clock jumps backwards', () => {
    const base = Date.now() + 100000; // far enough ahead to be past any ID made earlier in this run
    const spy = vi.spyOn(Date, 'now');
    spy.mockReturnValue(base);
    const first = newId();
    spy.mockReturnValue(base - 60000);
    const second = newId();
    const third = newId();
    expect([first, second, third].sort()).toEqual([first, second, third]);
  });

  it('borrow the next millisecond rather than repeat when more than 4096 are made in one', () => {
    const base = Date.now() + 200000;
    vi.spyOn(Date, 'now').mockReturnValue(base);
    const ids = Array.from({ length: 5000 }, () => newId());
    expect(new Set(ids).size).toBe(5000);
    expect([...ids].sort()).toEqual(ids);
  });
});
