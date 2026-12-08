import assert from 'node:assert/strict';
import { app, BrowserWindow, protocol, session } from 'electron';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { Downloads } from '../dist-electron/downloads.js';
import { OperationsStore, reportHtml } from '../dist-electron/operations/index.js';
import { renderReportPdf } from '../dist-electron/report-export.js';
import { writeLocalFile } from '../dist-electron/local-file.js';
import { BrowserTabs } from '../dist-electron/browser.js';
import { PdfDocuments, PDF_SCHEME } from '../dist-electron/pdf.js';

protocol.registerSchemesAsPrivileged([{
  scheme: PDF_SCHEME,
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
}]);
const dir = mkdtempSync(path.join(tmpdir(), 'papa-native-test-'));
app.setPath('userData', dir);
app.on('window-all-closed', () => {});
let stage = 'démarrage';
const timeout = setTimeout(() => { console.error(`Délai du test Electron dépassé : ${stage}.`); app.exit(1); }, 45_000);

async function main() {
  stage = 'export PDF';
  const operations = new OperationsStore(':memory:');
  try {
    operations.recordEvent({
      id: 'test-download', at: new Date().toISOString(), type: 'download', description: 'Téléchargement de test',
      source: 'Papa Browser', risk: 'information', status: 'completed',
    });
    const pdf = await renderReportPdf(reportHtml(operations.createReport()));
    assert.equal(pdf.subarray(0, 5).toString('ascii'), '%PDF-');
    const output = path.join(dir, 'rapport.pdf');
    await writeLocalFile(output, pdf);
    assert.deepEqual(readFileSync(output), pdf);
  } finally { operations.close(); }

  const testSession = session.fromPartition('native-fixture');
  const testWindow = new BrowserWindow({
    show: false, webPreferences: { session: testSession, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  stage = 'chargement du navigateur';
  await testWindow.loadURL('about:blank');
  const file = path.join(dir, 'test.txt');
  testSession.once('will-download', (_event, item) => item.setSavePath(file));
  let finish;
  const done = new Promise(resolve => { finish = resolve; });
  const downloads = new Downloads(':memory:', () => {}, finish);
  downloads.attach(testSession, contents => contents === testWindow.webContents);
  const server = createServer((_request, response) => {
    response.writeHead(200, {
      'Content-Disposition': 'attachment; filename="test.txt"',
      'Content-Type': 'text/plain', 'Content-Length': 3,
    }).end('abc');
  });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    stage = 'téléchargement HTTP';
    testWindow.webContents.downloadURL(`http://127.0.0.1:${server.address().port}/sample`);
    const record = await done;
    assert.equal(record.status, 'completed');
    assert.equal(record.received, 3);
    assert.equal(record.sha256, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    assert.equal(downloads.revealPath(record.id), file);
    assert.equal(readFileSync(file, 'utf8'), 'abc');
    assert.equal(downloads.list()[0].name, 'test.txt');
    assert.equal(downloads.list()[0].filePath, undefined);
  } finally {
    server.close();
    downloads.close();
    testWindow.destroy();
  }

  stage = 'lecture des PDF locaux et distants';
  const pdfBytes = await renderReportPdf('<!doctype html><h1>Lecture PDF de test</h1>');
  const pdfFile = path.join(dir, 'Document local.pdf');
  writeFileSync(pdfFile, pdfBytes);
  const documents = new PdfDocuments();
  const pdfSession = session.fromPartition('pdf-fixture');
  pdfSession.protocol.handle(PDF_SCHEME, request => documents.respond(request));
  let downloaded = false;
  pdfSession.on('will-download', (_event, item) => { downloaded = true; item.cancel(); });
  const pdfWindow = new BrowserWindow({ show: false });
  const visits = [];
  const tabs = new BrowserTabs(pdfWindow, pdfSession, url => visits.push(url), url => documents.release(url));
  const pdfServer = createServer((request, response) => {
    if (request.url === '/redirect') {
      response.writeHead(302, { Location: '/document' }).end();
    } else {
      response.writeHead(200, {
        'Content-Type': 'application/pdf', 'Content-Disposition': 'inline',
        'Content-Length': pdfBytes.length,
      }).end(pdfBytes);
    }
  });
  const expectPdfViewer = async () => {
    for (let attempt = 0; attempt < 100; attempt++) {
      const viewer = tabs.contents.mainFrame.framesInSubtree.find(frame =>
        frame.url === 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html');
      if (viewer && await viewer.executeJavaScript('document.querySelector("pdf-viewer")?.loadProgress_ === 100')) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const page = await tabs.contents.executeJavaScript('({url:location.href, type:document.contentType, html:document.documentElement.outerHTML.slice(0, 3000)})');
    const frames = tabs.contents.mainFrame.framesInSubtree.map(frame => frame.url);
    throw new Error(`Le lecteur PDF intégré ne s’est pas affiché : ${JSON.stringify({ page, frames })}`);
  };
  try {
    const document = documents.open(pdfFile);
    await tabs.openPdf(document);
    await expectPdfViewer();
    assert.equal(tabs.state().localPdfName, 'Document local.pdf');
    assert.equal(tabs.state().tabs.at(-1).title, 'Document local.pdf');
    assert.ok(!tabs.state().url.includes(dir));
    assert.equal(visits.length, 0);
    tabs.close(tabs.state().activeId);
    assert.equal(documents.respond(new Request(document.url)).status, 404);
    await new Promise(resolve => pdfServer.listen(0, '127.0.0.1', resolve));
    const pdfUrl = `http://127.0.0.1:${pdfServer.address().port}/document`;
    await tabs.navigate(`http://127.0.0.1:${pdfServer.address().port}/redirect`);
    await expectPdfViewer();
    assert.equal(tabs.state().url, pdfUrl);
    assert.equal(tabs.state().localPdfName, null);
    assert.equal(downloaded, false);
    await assert.rejects(tabs.navigate(`file:///${pdfFile.replaceAll('\\', '/')}`));
  } finally {
    pdfWindow.destroy();
    documents.close();
    pdfServer.close();
  }
}

void app.whenReady().then(main).then(() => {
  console.log('Electron natif : export et lecture PDF locale/distante, téléchargement HTTP vérifiés.');
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  clearTimeout(timeout);
  try { rmSync(dir, { recursive: true, force: true }); }
  catch (error) { console.warn('Nettoyage temporaire incomplet :', error.code); }
  app.exit(process.exitCode ?? 0);
});
