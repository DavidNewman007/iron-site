import test from 'node:test';
import assert from 'node:assert/strict';
import {installationLink,isSafariPage} from '../../public/js/mini/install-link.js';

const root='https://order-bot.4489530.workers.dev/apps-pilot/owner-check/';
const token='demo_-.'+'b'.repeat(64);
const manifest=root+'manifest?ticket='+token;
const fallback=root+'install?ticket='+token;
test('native Apple link carries one HTTPS manifest and no install page',()=>{
  const link=new URL(installationLink(manifest));
  assert.equal(link.protocol,'itms-services:');
  assert.deepEqual([...link.searchParams],[['action','download-manifest'],['url',manifest]]);
  assert.equal(installationLink(fallback),null);
  assert.equal(isSafariPage(manifest),false);
  assert.equal(isSafariPage(fallback),true);
});
test('refuse unexpected hosts, direct packages, data, fragments and extra URL arguments',()=>{
  for(const arg of [null,undefined,1234,'',root+'package?ticket='+token,manifest+'#next',manifest+'\n',
      manifest+'&redirect=https://example.invalid',manifest.replace('https:','http:'),
      manifest.replace('dev/','dev.example.invalid/'),manifest.replace('dev/','dev@evil.invalid/'),
      'javascript:alert(1)',manifest.replace('demo_-','a'.repeat(1500))]){
    assert.equal(installationLink(arg),null);
    assert.equal(isSafariPage(arg),false);
  }
});
