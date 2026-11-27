import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const DIST_DIR = join(ROOT, 'dist');
const ASSETS_DIR = join(DIST_DIR, 'assets');

describe('Production build per-module code splitting verification', () => {
  it('verifies dist output has separate lazy chunks for all 6 modules and zero modulepreload', () => {
    expect(existsSync(join(DIST_DIR, 'index.html'))).toBe(true);
    expect(existsSync(join(ROOT, 'functions', 'api', 'webdav.ts'))).toBe(true);
    expect(existsSync(ASSETS_DIR)).toBe(true);

    const assetFiles = readdirSync(ASSETS_DIR);
    const expectedModules = [
      'docx2md-module-',
      'csv2md-module-',
      'xlsx2md-module-',
      'md2docx-module-',
      'md2csv-module-',
      'md2xlsx-module-',
      'webdav-modal-',
    ];

    for (const prefix of expectedModules) {
      const found = assetFiles.some((f) => f.startsWith(prefix) && f.endsWith('.js'));
      expect(found, `Expected lazy chunk starting with ${prefix}`).toBe(true);
    }

    const indexHtml = readFileSync(join(DIST_DIR, 'index.html'), 'utf8');
    expect(indexHtml).not.toContain('modulepreload');

    const entryChunk = assetFiles.find((f) => f.startsWith('index-') && f.endsWith('.js'));
    expect(entryChunk).toBeDefined();
    const entrySize = statSync(join(ASSETS_DIR, entryChunk!)).size;
    // Entry shell bundle should remain tiny (< 40 KB) with zero converter libraries statically linked
    expect(entrySize).toBeLessThan(40 * 1024);

    const entryCode = readFileSync(join(ASSETS_DIR, entryChunk!), 'utf8');
    expect(entryCode).toContain('docx2md-module');
    expect(entryCode).toContain('csv2md-module');
    expect(entryCode).toContain('xlsx2md-module');
    expect(entryCode).toContain('md2docx-module');
    expect(entryCode).toContain('md2csv-module');
    expect(entryCode).toContain('md2xlsx-module');
  });
});
