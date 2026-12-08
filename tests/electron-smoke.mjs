import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

// Run with xvfb-run on Linux. --no-sandbox is only for root in CI and does not
// verify Chromium's sandbox; never use it for the distributed application.
const dir = mkdtempSync(path.join(tmpdir(), 'papa-smoke-'));
const profile = path.join(dir, 'local', 'Google', 'Chrome', 'User Data', 'Default');
mkdirSync(profile, { recursive: true });
writeFileSync(path.join(profile, 'Bookmarks'), JSON.stringify({
  roots: { bookmark_bar: { type: 'folder', name: 'Barre', children: [
    { type: 'url', name: 'Café', url: 'https://example.test/' }
  ] } }
}));
const electron = createRequire(import.meta.url)('electron');
const server = createServer((_req, res) => { res.end('<!doctype html><title>Test</title><p>Page locale</p>'); });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
assert.ok(address && typeof address !== 'string');
const processArgs = ['.', `--user-data-dir=${path.join(dir, 'user')}`, '--remote-debugging-port=0'];
if (typeof process.getuid === 'function' && process.getuid() === 0) processArgs.push('--no-sandbox');
const child = spawn(electron, processArgs, {
  env: { ...process.env, LOCALAPPDATA: path.join(dir, 'local'), APPDATA: path.join(dir, 'roaming') },
  stdio: ['ignore', 'pipe', 'pipe']
});
let logs = '';
child.stdout.on('data', data => { logs += data; });
child.stderr.on('data', data => { logs += data; });
const waitFor = async (fn, message) => {
  for (let i = 0; i < 100; i++) {
    const result = await fn();
    if (result) return result;
    if (child.exitCode !== null) throw new Error(`Electron exited: ${logs}`);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`${message}: ${logs}`);
};
let socket;
try {
  const port = await waitFor(() => /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(logs)?.[1], 'DevTools unavailable');
  const targets = async () => (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const target = await waitFor(async () => (await targets()).find(item => item.url.startsWith('file:')), 'Interface unavailable');
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let id = 0;
  const evaluate = expression => new Promise((resolve, reject) => {
    const requestId = ++id;
    const listener = event => {
      const message = JSON.parse(event.data);
      if (message.id !== requestId) return;
      socket.removeEventListener('message', listener);
      if (message.error || message.result?.exceptionDetails) reject(new Error(JSON.stringify(message)));
      else resolve(message.result.result.value);
    };
    socket.addEventListener('message', listener);
    socket.send(JSON.stringify({ id: requestId, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  });
  await waitFor(() => evaluate("document.querySelector('h1')?.textContent?.includes('Bonjour') && !!window.papa"), 'Home unavailable');
  const blocked = await evaluate(`(async () => {
    let blocked = false;
    try { await window.papa.profiles(); } catch { blocked = true; }
    return blocked;
  })()`);
  assert.equal(blocked, true);
  const click = label => evaluate(`Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === ${JSON.stringify(label)})?.click()`);
  const hasText = text => evaluate(`document.body.textContent.includes(${JSON.stringify(text)})`);
  await click('Administration');
  await waitFor(() => evaluate("!!document.querySelector('#password-confirm')"), 'Admin setup unavailable');
  await evaluate(`for (const selector of ['#password', '#password-confirm']) {
    const input = document.querySelector(selector);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'mot de passe test');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }`);
  await click('Créer mon mot de passe');
  await waitFor(() => hasText('Importer des favoris'), 'Admin login unavailable');
  const openPreview = async () => {
    await click('Importer →');
    await waitFor(() => evaluate("document.querySelector('#profile')?.options.length > 1"), 'Detected profile unavailable');
    await evaluate(`(() => {
      const select = document.querySelector('#profile');
      select.value = select.options[1].value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await click('Voir les favoris →');
    await waitFor(() => hasText('Vérifiez vos favoris'), 'Import preview unavailable');
  };
  await openPreview();
  assert.equal((await evaluate('window.papa.listBookmarks()')).length, 0);
  await click('Continuer →');
  await waitFor(() => hasText('Confirmez l’importation'), 'Confirmation unavailable');
  assert.equal((await evaluate('window.papa.listBookmarks()')).length, 0);
  await click('Confirmer l’importation →');
  await waitFor(() => hasText('Importation terminée'), 'Import result unavailable');
  const bookmarks = await evaluate('window.papa.listBookmarks()');
  assert.equal(bookmarks.length, 1);
  assert.equal(bookmarks[0].title, 'Café');
  await click('Importer une autre source');
  await waitFor(() => evaluate("document.querySelector('#profile')?.options.length > 1"), 'Second import unavailable');
  await evaluate(`(() => {
    const select = document.querySelector('#profile');
    select.value = select.options[1].value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await click('Voir les favoris →');
  await waitFor(() => hasText('Vérifiez vos favoris'), 'Second preview unavailable');
  await click('Continuer →');
  await waitFor(() => hasText('Confirmez l’importation'), 'Second confirmation unavailable');
  await click('Confirmer l’importation →');
  await waitFor(() => hasText('Importation terminée'), 'Second result unavailable');
  assert.equal((await evaluate('window.papa.listBookmarks()')).length, 1);
  assert.equal(await evaluate("document.querySelectorAll('.result-grid strong')[2].textContent"), '1');
  await click('Verrouiller');
  assert.equal(await evaluate("(async () => { try { await window.papa.profiles(); return false } catch { return true } })()"), true);
  await evaluate(`window.papa.navigate('http://127.0.0.1:${address.port}/')`);
  const webTarget = await waitFor(async () => (await targets()).find(item => item.url === `http://127.0.0.1:${address.port}/`), 'Web view unavailable');
  assert.ok(webTarget);
  const webSocket = new WebSocket(webTarget.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { webSocket.onopen = resolve; webSocket.onerror = reject; });
  const isolation = await new Promise((resolve, reject) => {
    webSocket.onmessage = event => {
      const message = JSON.parse(event.data);
      if (message.id !== 1) return;
      if (message.error || message.result?.exceptionDetails) reject(new Error(JSON.stringify(message)));
      else resolve(message.result.result.value);
    };
    webSocket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: {
      expression: "({node:typeof process, admin:typeof window.papa})", returnByValue: true
    } }));
  });
  webSocket.close();
  assert.deepEqual(isolation, { node: 'undefined', admin: 'undefined' });
  console.log('Electron smoke: interface, authentication, import, persistence and local navigation OK');
} finally {
  socket?.close();
  if (child.exitCode === null) {
    child.kill();
    await new Promise(resolve => child.once('exit', resolve));
  }
  server.close();
  rmSync(dir, { recursive: true, force: true });
}
