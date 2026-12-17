import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { APP_NAME } from '../src/brand';

const files = (dir) => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? files(p) : [p];
});

describe('the product name lives in one place', () => {
  it('is a real, non-empty name', () => {
    expect(typeof APP_NAME).toBe('string');
    expect(APP_NAME.trim().length).toBeGreaterThan(2);
  });

  it('is not written into any other source file, so renaming is one change', () => {
    const old = ['Wholesale/Retail Inventory with POS', 'WorldWideOrbit', APP_NAME];
    const offenders = [...files('src'), 'index.html']
      .filter((f) => !f.endsWith('brand.js'))
      .filter((f) => old.some((name) => readFileSync(f, 'utf8').includes(name)));
    expect(offenders).toEqual([]);
  });

  it('is used by the login screen, the app header and the browser tab title', () => {
    for (const f of ['src/App.jsx', 'src/components/auth/AuthScreen.jsx']) {
      expect(readFileSync(f, 'utf8')).toContain('APP_NAME');
    }
    expect(readFileSync('index.html', 'utf8')).toContain('%APP_NAME%');
    expect(readFileSync('vite.config.js', 'utf8')).toContain("replaceAll('%APP_NAME%', APP_NAME)");
  });
});
