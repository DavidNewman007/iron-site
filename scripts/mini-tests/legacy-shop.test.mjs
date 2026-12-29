import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const script=fs.readFileSync(new URL('../../public/js/max-entry.js',import.meta.url),'utf8');

function route(path){
  const location=new URL('https://1iron.ru'+path);
  let next;
  location.replace=url=>{next=url};
  const history={replaceState(a,b,path){location.href=new URL(path,location)}};
  vm.runInNewContext(script,{location,history,URL,URLSearchParams,document:{documentElement:{}}});
  return {next,hash:location.hash};
}
const fragment='#tgWebAppData=user%3D%257B%2522id%2522%253A1%257D%26hash%3Dtest&tgWebAppVersion=8.0';
test('old Telegram shop button carries the original fragment to the unified shop only',()=>{
  assert.deepEqual(route('/magazin.html'+fragment),{next:'/mini.html?tab=shop'+fragment,hash:''});
});
test('legacy keyboard launch works without signed data or personal details',()=>{
  const hash='#tgWebAppVersion=8.0&tgWebAppPlatform=ios';
  assert.equal(route('/magazin.html'+hash).next,'/mini.html?tab=shop'+hash);
});
test('desktop, checkout, search, product, empty and duplicate payloads do not change',()=>{
  for(const path of ['/magazin.html','/magazin.html#tgopencart','/magazin.html#shop-prices',
    '/magazin.html?condition=used#shop-prices','/magazin.html?q=iphone'+fragment,
    '/'+fragment,'/used.html'+fragment,'/magazin.html#tgWebAppData=','/magazin.html'+fragment+'&tgWebAppData=a']){
    assert.equal(route(path).next,undefined,path);
  }
});
test('MAX keeps unified shop and private app routes separate',()=>{
  for (const section of ['shop','connect','rustore','apps']) {
    const hash='#WebAppData='+encodeURIComponent('start_param='+section+'&hash=mock');
    assert.equal(route('/magazin.html'+hash).next,(section==='apps'?'/max-mini.html':'/mini.html')+hash);
  }
});
