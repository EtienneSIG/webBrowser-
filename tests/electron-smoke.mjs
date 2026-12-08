import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
const packaged = process.env.PAPA_SMOKE_EXECUTABLE;
const electron = packaged || createRequire(import.meta.url)('electron');
let secondTabHasSession = false;
const server = createServer((req, res) => {
  if (req.url === '/redirect') {
    res.writeHead(302, { Location: '/account?code=secret' }).end();
    return;
  }
  if (req.url === '/account?code=secret') secondTabHasSession = req.headers.cookie?.includes('papa-session=fixture') ?? false;
  if (req.url === '/') res.setHeader('Set-Cookie', 'papa-session=fixture; Path=/; HttpOnly; SameSite=Lax');
  res.end('<!doctype html><title>Test local</title><p>Page locale</p>');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
assert.ok(address && typeof address !== 'string');
const userData = path.join(dir, 'user');
const processArgs = [...(packaged ? [] : ['.']), `--user-data-dir=${userData}`, '--remote-debugging-port=0', '--enable-logging=stderr'];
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
  const port = await waitFor(() => {
    const logged = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(logs)?.[1];
    if (logged) return logged;
    try { return /^\d+/.exec(readFileSync(path.join(userData, 'DevToolsActivePort'), 'utf8'))?.[0]; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }, 'DevTools unavailable');
  const targets = async () => (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const target = await waitFor(async () => (await targets()).find(item => item.url.startsWith('file:')), 'Interface unavailable');
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let id = 0;
  const command = (method, params) => new Promise((resolve, reject) => {
    const requestId = ++id;
    const listener = event => {
      const message = JSON.parse(event.data);
      if (message.id !== requestId) return;
      socket.removeEventListener('message', listener);
      if (message.error || message.result?.exceptionDetails) reject(new Error(JSON.stringify(message)));
      else resolve(message.result);
    };
    socket.addEventListener('message', listener);
    socket.send(JSON.stringify({ id: requestId, method, params }));
  });
  const evaluate = async expression => (await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;
  await waitFor(() => evaluate("document.querySelector('h1')?.textContent?.includes('Bonjour') && !!window.papa"), 'Home unavailable');
  const blocked = await evaluate(`(async () => {
    let blocked = false;
    try { await window.papa.createReport(); } catch { blocked = true; }
    return blocked;
  })()`);
  assert.equal(blocked, true);
  const click = label => evaluate(`Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === ${JSON.stringify(label)})?.click()`);
  const hasText = text => evaluate(`document.body.textContent.includes(${JSON.stringify(text)})`);
  assert.ok(Array.isArray(await evaluate('window.papa.profiles()')));
  await click('Téléchargements');
  await waitFor(() => hasText('Aucun téléchargement récent.'), 'Downloads unavailable without administration');
  await click('Favoris');
  await waitFor(() => hasText('Gérer les favoris'), 'Favorites management unavailable without administration');
  assert.equal(await evaluate("!!document.querySelector('#password')"), false);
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
  await evaluate(`(async () => {
    const added = await window.papa.addBookmark({parentId:'root', type:'bookmark', name:'Information', url:'https://info.example/'});
    await window.papa.setBookmarkPin(added, {icon:'star', label:'Mon lien'});
    await window.papa.setBookmarkHomeHeading('La page de Papa');
  })()`);
  assert.equal(await evaluate('window.papa.getBookmarkHome().then(h => h.tiles[0].label)'), 'Mon lien');
  assert.equal(await evaluate('window.papa.adminStatus().then(s => s.configured)'), false);
  await click('Administration');
  await waitFor(() => evaluate("!!document.querySelector('#password-confirm')"), 'Admin setup unavailable');
  await evaluate(`for (const selector of ['#password', '#password-confirm']) {
    const input = document.querySelector(selector);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'mot de passe test');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }`);
  await click('Créer mon mot de passe');
  await waitFor(() => evaluate("!!document.querySelector('nav[aria-label=\"Rubriques d’administration\"]')"), 'Administration navigation unavailable');
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('nav[aria-label="Rubriques d’administration"] button')).map(button => button.textContent.trim())`), ['Sécurité', 'Rapports', 'Configuration']);
  const report = await evaluate('window.papa.createReport()');
  assert.equal(report.timeline.length, 1);
  assert.equal(report.timeline[0].type, 'browser-change.home');
  assert.ok(!JSON.stringify(report).includes('info.example'));
  await click('Sécurité');
  await waitFor(() => hasText('Agent Windows'), 'Security screen unavailable');
  await click('Rapports');
  await waitFor(() => hasText('Exporter en PDF'), 'Report screen unavailable');
  assert.equal(await evaluate("document.querySelector('input[name=\"from\"]').max"), '9999-12-31');
  await click('Verrouiller');
  assert.ok(Array.isArray(await evaluate('window.papa.profiles()')));
  assert.equal(await evaluate("(async () => { try { await window.papa.createReport(); return false } catch { return true } })()"), true);
  const url = `http://127.0.0.1:${address.port}`;
  await evaluate(`window.papa.navigate('${url}/')`);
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
  const first = await evaluate('window.papa.browserState()');
  await waitFor(() => evaluate("document.querySelector('.tab-bookmark') && !document.querySelector('.tab-bookmark').disabled"), 'Bookmark button unavailable');
  await evaluate("document.querySelector('.tab-bookmark').click()");
  await waitFor(() => hasText('Favori ajouté.'), 'Direct bookmark confirmation unavailable');
  await waitFor(() => evaluate("document.querySelector('.tab-bookmark').getAttribute('aria-pressed') === 'true'"), 'Saved star unavailable');
  const layout = await evaluate(`(() => {
    const tab = document.querySelector('.web-tab').getBoundingClientRect();
    const star = document.querySelector('.tab-bookmark').getBoundingClientRect();
    const address = document.querySelector('.address').getBoundingClientRect();
    return { tabsAboveAddress: tab.bottom <= address.top, starInsideTab: star.left >= tab.left && star.right <= tab.right, width: star.width, height: star.height };
  })()`);
  assert.equal(layout.tabsAboveAddress, true);
  assert.equal(layout.starInsideTab, true);
  assert.ok(layout.width >= 48 && layout.height >= 48);
  const savedPages = await evaluate('window.papa.listBookmarks()');
  assert.ok(savedPages.some(bookmark => bookmark.title === 'Test local' && bookmark.url === `${url}/`));
  assert.equal(await evaluate('window.papa.adminStatus().then(s => s.authenticated)'), false);
  await evaluate(`(async () => {
    const folder = await window.papa.addBookmark({parentId:'root',type:'folder',name:'Public folder'});
    const id = await window.papa.addBookmark({parentId:'root',type:'bookmark',name:'Public favorite',url:'https://public.test/'});
    await window.papa.updateBookmark(id, {name:'Renamed'});
    await window.papa.moveBookmark(id, folder);
    await window.papa.setBookmarkPin(id, {});
    await window.papa.moveBookmarkPin(id, 0);
    await window.papa.deleteBookmark(folder);
  })()`);
  await evaluate("document.querySelector('.tab-bookmark').click()");
  await waitFor(() => hasText('Cette page est déjà dans vos favoris.'), 'Duplicate bookmark feedback unavailable');
  assert.equal((await evaluate('window.papa.listBookmarks()')).length, savedPages.length);
  await click('+ Nouvel onglet');
  await waitFor(async () => (await evaluate('window.papa.browserState()')).tabs.length === 2, 'Second tab unavailable');
  await waitFor(() => evaluate("document.querySelector('.external-browser')?.disabled"), 'External browser button should be disabled on a blank tab');
  const blank = await evaluate('window.papa.browserState()');
  assert.equal(await evaluate("document.querySelectorAll('.tab-bookmark')[1].disabled"), true);
  assert.equal(await evaluate(`(async () => { try { await window.papa.bookmarkTab('${blank.activeId}'); return false } catch { return true } })()`), true);
  assert.equal((await evaluate(`window.papa.bookmarkTab('${first.activeId}')`)).created, false);
  assert.equal((await evaluate('window.papa.browserState()')).activeId, blank.activeId);
  assert.equal(await evaluate("(async () => { try { await window.papa.openExternalBrowser(); return false } catch { return true } })()"), true);
  await evaluate(`window.papa.navigate('${url}/redirect')`);
  const second = await evaluate('window.papa.browserState()');
  assert.equal(second.url, `${url}/account?code=secret`);
  await waitFor(() => evaluate("document.querySelector('.external-browser') && !document.querySelector('.external-browser').disabled"), 'External browser button unavailable');
  assert.equal(secondTabHasSession, true);
  await evaluate(`window.papa.selectTab('${first.activeId}')`);
  assert.equal((await evaluate('window.papa.browserState()')).url, `${url}/`);
  await evaluate("document.querySelectorAll('.tab-bookmark')[1].click()");
  await waitFor(async () => (await evaluate('window.papa.listBookmarks()')).some(bookmark => bookmark.url === `${url}/account?code=secret`), 'Background tab bookmark unavailable');
  if (process.env.PAPA_SMOKE_SCREENSHOT) {
    const screenshot = await command('Page.captureScreenshot', { format: 'png' });
    writeFileSync(process.env.PAPA_SMOKE_SCREENSHOT, Buffer.from(screenshot.data, 'base64'));
  }
  assert.equal((await evaluate('window.papa.browserState()')).activeId, first.activeId);
  await evaluate(`window.papa.closeTab('${second.activeId}')`);
  assert.equal(await evaluate(`(async () => { try { await window.papa.bookmarkTab('${second.activeId}'); return false } catch { return true } })()`), true);
  assert.equal((await evaluate('window.papa.browserState()')).tabs.length, 1);
  await click('Favoris');
  await waitFor(() => hasText(`${url}/account?code=secret`), 'Direct bookmark missing from favorites');
  const frequentId = (await evaluate('window.papa.listBookmarks()')).find(bookmark => bookmark.url === `${url}/`).id;
  await evaluate(`window.papa.openBookmark('${frequentId}')`);
  assert.equal((await evaluate('window.papa.getFrequentBookmarks()'))[0].id, frequentId);
  assert.equal((await evaluate('window.papa.getFrequentBookmarks()'))[0].opens, 1);
  await click('Accueil');
  await waitFor(() => hasText('Vos favoris les plus utilisés'), 'Frequent favorites home unavailable');
  assert.equal(await evaluate("document.querySelector('.frequent-favorites .bm-tile strong').textContent"), 'Test local');
  assert.equal(await evaluate("!!document.querySelector('#home-search')"), true);
  await evaluate("document.querySelector('.frequent-favorites .bm-tile').click()");
  await waitFor(async () => (await evaluate('window.papa.getFrequentBookmarks()'))[0].opens === 2, 'Home tile did not count bookmark usage');
  const history = await evaluate('window.papa.listHistory()');
  assert.ok(history.some(visit => visit.url === `${url}/account`));
  assert.ok(history.every(visit => !visit.url.includes('secret')));
  await click('Téléchargements');
  await click('Historique');
  await waitFor(() => hasText('Effacer l’historique'), 'History unavailable');
  await click('Effacer l’historique');
  await click('Confirmer l’effacement');
  await waitFor(() => hasText('Aucune page dans l’historique.'), 'History was not cleared');
  assert.deepEqual(await evaluate('window.papa.listHistory()'), []);
  assert.ok((await evaluate('window.papa.getFrequentBookmarks()')).every(tile => tile.opens === 0));
  console.log('Electron smoke: authentification, import, isolation, onglets, session, redirection et historique OK');
} finally {
  socket?.close();
  if (child.exitCode === null) {
    child.kill();
    await new Promise(resolve => child.once('exit', resolve));
  }
  server.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
