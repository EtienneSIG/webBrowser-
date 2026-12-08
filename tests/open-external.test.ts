import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openInExternalBrowser } from '../electron/open-external.js';

test('external browser opens the original address only after confirmation', async () => {
  const opened: string[] = [];
  const open = async (url: string) => { opened.push(url); };
  const url = 'https://example.test/compte?code=secret';
  assert.equal(await openInExternalBrowser(url, async domain => {
    assert.equal(domain, 'example.test');
    return false;
  }, open), false);
  assert.deepEqual(opened, []);
  assert.equal(await openInExternalBrowser(url, async () => true, open), true);
  assert.deepEqual(opened, [url]);
});

test('external browser rejects unsafe addresses and propagates launch errors', async () => {
  for (const url of ['file:///tmp/test', 'javascript:alert(1)', 'https://u:p@example.test/']) {
    await assert.rejects(openInExternalBrowser(url, async () => {
      assert.fail('Unsafe addresses must not reach confirmation');
    }, async () => { assert.fail('Unsafe addresses must not be opened'); }));
  }
  await assert.rejects(openInExternalBrowser('https://example.test/', async () => true, async () => {
    throw new Error('launch failed');
  }), /launch failed/);
});
