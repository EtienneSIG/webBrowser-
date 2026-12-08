import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { OperationsStore } from '../electron/operations/index.js';
import { downloadPathHash, WindowsAgent } from '../electron/windows-agent.js';

test('only recent Windows download path hashes cross the agent boundary', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'papa-agent-markers-'));
  try {
    const agent = new WindowsAgent(dir);
    const at = new Date().toISOString();
    const filePath = 'C:/Users/Papa/Downloads/Fichier.exe';
    const canonical = 'C:\\USERS\\PAPA\\DOWNLOADS\\FICHIER.EXE';
    assert.equal(downloadPathHash(filePath), createHash('sha256').update(canonical).digest('hex'));
    assert.equal(downloadPathHash('\\\\serveur\\dossier\\fichier.exe'), null);
    await agent.updateDownloads([
      { filePath, at }, { filePath: 'C:\\other.exe', at: '2000-01-01T00:00:00.000Z' },
      { filePath: 'C:\\Documents\\..\\secret.ps1', at },
    ]);
    const data = readFileSync(path.join(dir, 'agent-downloads.json'), 'utf8');
    assert.deepEqual(JSON.parse(data), { version: 1, downloads: [{ at, pathHash: downloadPathHash(filePath) }] });
    assert.ok(!data.includes('Fichier') && !data.includes('Users') && !data.includes('secret'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('agent events are projected into a deduplicated journal without raw data and track liveness', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'papa-agent-events-'));
  const store = new OperationsStore(':memory:');
  try {
    const agent = new WindowsAgent(dir);
    assert.equal(agent.status().state, 'missing');
    const spool = path.join(dir, 'agent-events');
    mkdirSync(spool);
    const id = 'a'.repeat(64);
    const now = new Date();
    const at = now.toISOString();
    writeFileSync(path.join(spool, `${id}.json`), JSON.stringify({
      id, at, type: 'defender.detection', description: 'raw Windows text', risk: 'information',
    }));
    writeFileSync(path.join(spool, 'health.json'), JSON.stringify({ at, healthy: false }));
    assert.equal(agent.status(now.getTime()).state, 'limited');
    assert.equal(agent.status(now.getTime() + 60_001).state, 'stale');
    for (const consumer of [agent, agent, new WindowsAgent(dir)]) {
      consumer.poll(events => { store.recordEvents(events); });
    }
    const { total, events } = store.listEvents();
    assert.equal(total, 1);
    assert.equal(events[0].risk, 'critical');
    assert.match(events[0].description, /Microsoft Defender/);
    assert.ok(!JSON.stringify(events).includes('raw Windows text'));
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
