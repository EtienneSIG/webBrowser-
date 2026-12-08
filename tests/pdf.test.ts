import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { PdfDocuments } from '../electron/pdf.js';

function fixture(t: TestContext) {
  const dir = mkdtempSync(path.join(tmpdir(), 'papa-pdf-'));
  const documents = new PdfDocuments();
  const bytes = Buffer.from(`%PDF-1.7\n${'contenu PDF\n'.repeat(10_000)}%%EOF`);
  const file = path.join(dir, 'Document local.pdf');
  writeFileSync(file, bytes);
  t.after(() => { documents.close(); rmSync(dir, { recursive: true, force: true }); });
  return { dir, documents, bytes, file };
}

test('streams only selected PDFs through opaque URLs without exposing or modifying the source path', async t => {
  const { documents, file, bytes } = fixture(t);
  const document = documents.open(file);
  assert.equal(document.name, 'Document local.pdf');
  assert.match(document.url, /^papa-pdf:\/\/document\/[0-9a-f-]{36}$/);
  assert.ok(!document.url.includes(encodeURIComponent(document.name)));
  const response = documents.respond(new Request(document.url));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Content-Type'), 'application/pdf');
  assert.equal(response.headers.get('Content-Disposition'), 'inline');
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  assert.deepEqual(readFileSync(file), bytes);
  const head = documents.respond(new Request(document.url, { method: 'HEAD' }));
  assert.equal(head.headers.get('Content-Length'), String(bytes.length));
  assert.equal((await head.arrayBuffer()).byteLength, 0);
  assert.equal(documents.respond(new Request(document.url, { method: 'POST' })).status, 405);
  const pending = documents.respond(new Request(document.url));
  documents.release(document.url);
  documents.open(file);
  await assert.rejects(pending.arrayBuffer(), /fermé/);
  assert.equal(documents.respond(new Request(document.url)).status, 404);
  assert.equal(documents.respond(new Request('file:///unselected.pdf')).status, 404);
  assert.equal(documents.respond(new Request('papa-pdf://document/unknown')).status, 404);
});

test('supports Chromium PDF byte ranges and rejects malformed or unsatisfiable ranges', async t => {
  const { documents, bytes, file } = fixture(t);
  const { url } = documents.open(file);
  for (const [range, start, end] of [
    ['bytes=0-7', 0, 7],
    ['bytes=8-', 8, bytes.length - 1],
    ['bytes=-5', bytes.length - 5, bytes.length - 1],
    [`bytes=10-${bytes.length + 100}`, 10, bytes.length - 1],
  ] as const) {
    const response = documents.respond(new Request(url, { headers: { Range: range } }));
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('Content-Range'), `bytes ${start}-${end}/${bytes.length}`);
    assert.equal(response.headers.get('Content-Length'), String(end - start + 1));
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes.subarray(start, end + 1));
  }
  for (const range of ['bytes=-', 'bytes=-0', 'bytes=9-3', `bytes=${bytes.length}-`, 'bytes=0-1,4-5', 'bytes=1-9007199254740992', 'other=0-7']) {
    const response = documents.respond(new Request(url, { headers: { Range: range } }));
    assert.equal(response.status, 416, range);
    assert.equal(response.headers.get('Content-Range'), `bytes */${bytes.length}`);
  }
});

test('rejects non-PDF files and surfaces changes to an opened document', async t => {
  const { documents, dir, file, bytes } = fixture(t);
  const invalid = path.join(dir, 'invalid.pdf');
  for (const contents of ['', '<html>not a PDF</html>']) {
    writeFileSync(invalid, contents);
    assert.throws(() => documents.open(invalid), /PDF/);
  }
  const wrongExtension = path.join(dir, 'document.html');
  writeFileSync(wrongExtension, bytes);
  assert.throws(() => documents.open(wrongExtension), /PDF/);
  const { url } = documents.open(file);
  truncateSync(file, 0);
  await assert.rejects(documents.respond(new Request(url)).arrayBuffer(), /modifié/);
});
