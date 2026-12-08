import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rmSync, statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import {
  MEBIBYTE, OperationsStore, REPORT_CATEGORIES, reportHtml, reportJson, type OperationsEvent,
} from '../electron/operations/index.js';

const TODAY = '2026-12-08T12:00:00.000Z';
const time = (daysAgo: number) => new Date(Date.parse(TODAY) - daysAgo * 86_400_000).toISOString();
const makeEvent = (id: string, overrides: Partial<OperationsEvent> = {}): OperationsEvent => ({
  id, at: TODAY, type: 'download.completed', description: 'Téléchargement terminé.',
  source: 'Papa Browser', risk: 'information', status: 'completed', ...overrides,
});

function database(t: TestContext) {
  const file = `.operations-${randomUUID()}.sqlite`;
  t.after(() => {
    rmSync(file, { force: true });
    rmSync(`${file}-journal`, { force: true });
  });
  return file;
}

test('stores UTC events persistently, using stable IDs for deduplication and typed pagination', t => {
  const file = database(t);
  let store = new OperationsStore(file, () => new Date(TODAY));
  try {
    assert.equal(store.recordEvent(makeEvent('a', { at: '2026-12-08T11:30:00.1234567+02:00' })), true);
    assert.equal(store.recordEvent(makeEvent('a', { description: 'Do not overwrite' })), false);
    store.recordEvents([
      makeEvent('b', { type: 'download.started', at: '2026-12-08T09:30:00.123Z' }),
      makeEvent('c', { type: 'execution.download', risk: 'attention', at: '2026-12-08T10:00:00Z' }),
      makeEvent('d', { type: 'downloads.other' }),
    ]);
    assert.throws(() => store.recordEvent(makeEvent('invalid', { at: '2026-02-30T12:00:00Z' })), /date/i);
  } finally { store.close(); }

  store = new OperationsStore(file, () => new Date(TODAY));
  try {
    const { total, events } = store.listEvents({ type: 'download', limit: 1, offset: 1 });
    assert.equal(total, 2);
    assert.deepEqual(events, [makeEvent('a', { at: '2026-12-08T09:30:00.123Z' })]);
    assert.deepEqual(store.listEvents({ from: events[0].at, to: events[0].at }).events.map(event => event.id), ['b', 'a']);
    assert.deepEqual(store.listEvents({ risk: 'attention' }).events.map(event => event.id), ['c']);
  } finally { store.close(); }
});

test('separates ordinary and critical retention, and applies changed settings immediately', () => {
  let now = new Date(TODAY);
  const store = new OperationsStore(':memory:', () => now);
  try {
    const initial = store.getRetention();
    assert.equal(initial.normalDays, 30);
    assert.equal(initial.criticalDays, 180);
    assert.equal(store.recordEvents([
      makeEvent('normal-expired', { at: time(31) }),
      makeEvent('normal-boundary', { at: time(30), risk: 'attention' }),
      makeEvent('critical-boundary', { at: time(180), risk: 'critical' }),
      makeEvent('critical-expired', { at: time(181), risk: 'critical' }),
      makeEvent('critical-recent', { at: time(90), risk: 'critical' }),
    ]), 3);
    assert.deepEqual(store.listEvents().events.map(event => event.id), ['normal-boundary', 'critical-recent', 'critical-boundary']);
    now = new Date(time(-1));
    assert.deepEqual(store.listEvents().events.map(event => event.id), ['critical-recent']);

    assert.throws(() => store.updateRetention({ ...initial, normalDays: 31, criticalDays: 29 }), /critique/i);
    assert.deepEqual(store.getRetention(), initial);
    store.updateRetention({ ...initial, normalDays: 15, criticalDays: 60 });
    assert.equal(store.listEvents().total, 0);
  } finally { store.close(); }
});

test('storage cap compacts the SQLite file and evicts oldest noncritical events before critical evidence', t => {
  const file = database(t);
  const store = new OperationsStore(file, () => new Date(TODAY));
  try {
    assert.equal(store.recordEvent(makeEvent('critical', { at: time(150), risk: 'critical' })), true);
    const ordinary = Array.from({ length: 1_500 }, (_, index) => makeEvent(`ordinary-${String(index).padStart(4, '0')}`, {
      description: '🔔'.repeat(300),
      at: new Date(Date.parse(TODAY) - (1_500 - index) * 1000).toISOString(),
    }));
    assert.equal(store.recordEvents(ordinary), ordinary.length);
    assert.ok(statSync(file).size > MEBIBYTE);
    const updated = { ...store.getRetention(), maxBytes: MEBIBYTE };
    store.updateRetention(updated);
    assert.ok(statSync(file).size <= MEBIBYTE);
    assert.deepEqual(store.listEvents({ risk: 'critical' }).events.map(event => event.id), ['critical']);
    assert.ok(store.listEvents({ risk: 'information' }).total < ordinary.length);
    assert.equal(store.listEvents({ to: ordinary[0].at, risk: 'information' }).total, 0);
    assert.equal(store.listEvents({ limit: 1 }).events[0].id, ordinary.at(-1)?.id);
  } finally { store.close(); }
  const reopened = new OperationsStore(file, () => new Date(TODAY));
  try { assert.equal(reopened.getRetention().maxBytes, MEBIBYTE); } finally { reopened.close(); }
});

test('rolls back an entire batch if any SQLite write fails', t => {
  const file = database(t);
  const store = new OperationsStore(file, () => new Date(TODAY));
  try {
    const setup = new DatabaseSync(file);
    try {
      setup.exec(`CREATE TRIGGER reject_test_event BEFORE INSERT ON operations_events WHEN NEW.id = 'rejected'
        BEGIN SELECT RAISE(ABORT, 'injected write failure'); END;`);
    } finally { setup.close(); }
    store.recordEvent(makeEvent('existing'));
    assert.throws(() => store.recordEvents([makeEvent('first'), makeEvent('rejected')]), /injected write failure/);
    assert.deepEqual(store.listEvents().events.map(event => event.id), ['existing']);
    assert.equal(store.recordEvent(makeEvent('first')), true);
  } finally { store.close(); }
});

test('discards non-allowlisted details and redacts obvious private input before recording', () => {
  const store = new OperationsStore(':memory:', () => new Date(TODAY));
  try {
    store.recordEvent(makeEvent('download-observed', {
      description: 'Authorization: Bearer private-token https://secret.test/a?secret=x alice@secret.test C:\\Users\\Alice\\Downloads\\private.exe',
      details: {
        name: 'private.exe', history: 'https://history.test', path: 'C:\\Users\\Alice', token: 'private-token',
        domain: 'Downloads.Example.test', bytes: 1024, received: 0, extension: '.EXE',
        mime: 'Application/Octet-Stream', antivirus: 'not-scanned', sha256: 'AB'.repeat(32),
      },
    }));
    store.recordEvent(makeEvent('bad-details', {
      details: { domain: 'https://secret.test/path', antivirus: 'arbitrary private scan output', bytes: -1 },
    }));
    const report = store.createReport();
    const recorded = report.timeline.find(event => event.id === 'download-observed');
    assert.deepEqual(recorded?.details, {
      domain: 'downloads.example.test', bytes: 1024, received: 0, extension: '.exe',
      mime: 'application/octet-stream', antivirus: 'not-scanned', sha256: 'ab'.repeat(32),
    });
    assert.equal(report.timeline.find(event => event.id === 'bad-details')?.details, undefined);
    assert.match(recorded?.description ?? '', /\[donnée masquée\].*\[adresse masquée\].*\[chemin masqué\]/);
    assert.doesNotMatch(reportJson(report), /secret\.test|private-token|history\.test|private\.exe/);
  } finally { store.close(); }
});

test('reports distinguish observed sections, match evidence IDs, and export inert HTML or structured JSON', () => {
  const store = new OperationsStore(':memory:', () => new Date(TODAY));
  try {
    const empty = store.createReport();
    assert.deepEqual(empty.recommendations, []);
    assert.match(reportHtml(empty), /Aucun événement consigné dans cette rubrique/);

    const payload = `<img src=x onerror="alert('test')"> & copie`;
    store.recordEvents([
      makeEvent('outside-period', { at: time(10), type: 'execution.download', risk: 'critical' }),
      makeEvent('one', { at: time(2), description: payload, risk: 'attention' }),
      makeEvent('two', { at: time(1), type: 'defender.detection', risk: 'critical' }),
      makeEvent('three', { at: time(1), type: 'support.metadata' }),
    ]);
    const report = store.createReport({ from: time(2), to: time(1) });
    assert.deepEqual(report.summary, { total: 3, byRisk: { information: 1, attention: 1, critical: 1 } });
    assert.deepEqual(report.timeline.map(event => event.id), ['one', 'three', 'two']);
    assert.deepEqual(report.sections.map(section => section.category), Object.keys(REPORT_CATEGORIES));
    assert.deepEqual(report.sections.filter(section => section.eventIds.length), [
      { category: 'download', eventIds: ['one'] }, { category: 'defender', eventIds: ['two'] },
    ]);
    assert.deepEqual(report.recommendations.map(recommendation => recommendation.eventIds), [['two'], ['one']]);
    assert.deepEqual(JSON.parse(reportJson(report)), report);
    const html = reportHtml(report);
    assert.match(html, /&lt;img src=x onerror=&quot;alert\(&#39;test&#39;\)&quot;&gt; &amp; copie/);
    assert.doesNotMatch(html, /<img|outside-period/);
    assert.match(html, /Content-Security-Policy/);
    for (const heading of ['Synthèse', 'Recommandations', 'Chronologie', ...Object.values(REPORT_CATEGORIES)]) {
      assert.ok(html.includes(`<h2>${heading}</h2>`));
    }
  } finally { store.close(); }
});
