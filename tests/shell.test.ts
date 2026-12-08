import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { AdminAuth } from '../electron/admin.js';
import { addressToUrl, isWebUrl } from '../electron/navigation.js';

test('adresse libre, domaine et recherche sans protocole dangereux', () => {
  assert.equal(addressToUrl('exemple.fr/bonjour'), 'https://exemple.fr/bonjour');
  assert.equal(addressToUrl('exemple.fr:8080/bonjour'), 'https://exemple.fr:8080/bonjour');
  assert.equal(addressToUrl('bücher.de'), 'https://xn--bcher-kva.de/');
  assert.equal(addressToUrl('[::1]:8080'), 'https://[::1]:8080/');
  assert.equal(addressToUrl('http://example.org'), 'http://example.org/');
  assert.equal(addressToUrl('météo paris'), 'https://www.google.com/search?q=m%C3%A9t%C3%A9o%20paris');
  assert.throws(() => addressToUrl('javascript:alert(1)'));
  assert.throws(() => addressToUrl('file:///etc/passwd'));
  assert.equal(isWebUrl('data:text/html,test'), false);
});

test('administration protégée et identifiants persistants', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'papa-admin-'));
  try {
    const file = path.join(dir, 'admin.json');
    const auth = new AdminAuth(file);
    assert.deepEqual(auth.status(), { configured: false, authenticated: false });
    assert.throws(() => auth.require());
    assert.throws(() => auth.setup('court'));
    auth.setup('mot de passe sûr');
    assert.ok(!readFileSync(file, 'utf8').includes('mot de passe sûr'));
    auth.require();
    auth.logout();
    assert.throws(() => auth.require());
    const next = new AdminAuth(file);
    assert.equal(next.login('incorrect'), false);
    assert.equal(next.login('mot de passe sûr'), true);
    next.require();
    assert.throws(() => next.setup('autre mot de passe'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('les tentatives répétées bloquent temporairement la connexion', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'papa-admin-limit-'));
  try {
    const auth = new AdminAuth(path.join(dir, 'admin.json'));
    auth.setup('mot de passe sûr');
    auth.logout();
    for (let i = 0; i < 5; i++) assert.equal(auth.login('incorrect'), false);
    assert.throws(() => auth.login('mot de passe sûr'), /patienter/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
