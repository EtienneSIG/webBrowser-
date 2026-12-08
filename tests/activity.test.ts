import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { describeDownload, hashDownload } from '../electron/downloads.js';
import { History } from '../electron/history.js';

test('history is persisted locally, redacts query and fragment, and can be cleared', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'papa-history-'));
  const file = path.join(dir, 'history.sqlite');
  let history = new History(file);
  try {
    history.record('https://example.test/adresse?code=private#secret', 'Site de test');
    history.record('https://utilisateur:secret@example.test/', 'Non enregistré');
    history.close();
    history = new History(file);
    assert.equal(history.list().length, 1);
    assert.equal(history.list()[0].url, 'https://example.test/adresse');
    history.clear();
    assert.deepEqual(history.list(), []);
  } finally {
    history.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('download metadata limits source to domain and distinguishes archives and executable types', () => {
  const item = (name: string) => ({
    getFilename: () => name, getURL: () => 'https://example.test/private?key=secret',
    getMimeType: () => 'application/octet-stream', getTotalBytes: () => 512,
  });
  const executable = describeDownload(item('some\\folder\\setup.MSI'));
  assert.equal(executable.name, 'setup.MSI');
  assert.equal(executable.domain, 'example.test');
  assert.equal(executable.executable, true);
  const archive = describeDownload(item('pièces.ZIP'));
  assert.equal(archive.watched, true);
  assert.equal(archive.executable, false);
  const unknown = describeDownload(item('fichier.xyz'));
  assert.equal(unknown.watched, false);
  assert.equal(unknown.antivirus, 'unavailable');
});

test('download hash is computed for the expected complete file only', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'papa-download-'));
  try {
    const file = path.join(dir, 'sample.txt');
    writeFileSync(file, 'abc');
    assert.equal(await hashDownload(file, 3), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    assert.equal(await hashDownload(file, 4), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
