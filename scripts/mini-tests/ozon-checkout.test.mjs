import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {webcrypto} from 'node:crypto';

const js = name=>readFileSync(new URL('../../public/js/'+name,import.meta.url),'utf8');
const wait=()=>new Promise(resolve=>setImmediate(resolve));
async function start(provider='ozon',verified=true){
  const events={}, post=[], nav=[], nodes=new Map();
  const el=id=>{
    if(!nodes.has(id))nodes.set(id,{addEventListener:(type,fn)=>{events[id+'_'+type]=fn}});
    return nodes.get(id);
  };
  const ctx={
    document:{getElementById:el,querySelector:el,body:{classList:{add(){}}}},
    location:{search:'',hash:'#pair='+'a'.repeat(32),assign:p=>nav.push(p)},
    crypto:webcrypto,URLSearchParams,addEventListener(){},
    IRON_CONFIG:{payApiUrl:'https://pay.invalid/'},
    IRON_CART_PRICE:{update:async()=>({cashTotal:2,controlPair:verified,method:'cash',discount:{amount:0},
      payments:{cash:2,card:3},total:2,lines:[1,1].map(n=>({subtotal:n,cash:n,total:n}))})},
    async fetch(url,options){
      if(url.endsWith('action=modes'))return {json:async()=>({control_provider:provider,sbp_direct:true})};
      assert.ok(url.endsWith('?action=checkout'));
      post.push(JSON.parse(options.body));
      return {ok:true,json:async()=>({id:'checkout-id'})};
    }
  };
  ctx.window=ctx;
  runInNewContext(js('mini/checkout-lines.js'),ctx);
  runInNewContext(js('checkout.js'),ctx);
  await wait();
  return {el,events,post,nav};
}

test('две позиции по рублю, без контактов, автопереходов и изменения корзины',async()=>{
  const {el,events,post,nav}=await start();
  assert.match(el('checkout-items').innerHTML,/новый.*б\/у/);
  assert.match(el('pay-sbp').textContent,/Ozon.*2 ₽/);
  assert.equal(post.length,0);
  assert.equal(nav.length,0);
  events['pay-sbp_click']();
  events['pay-sbp_click']();
  await wait();
  assert.equal(post.length,1);
  assert.equal(post[0].paymentMethod,'sbp');
  assert.equal(post[0].expectedGross,2);
  assert.deepEqual(post[0].expectedLines,[1,1]);
  assert.equal(post[0].recipient,undefined);
  assert.equal(post[0].cartItems[1].orderQty,1);
  assert.deepEqual(nav,['https://pay.invalid/?ids=checkout&method=sbp&checkout=checkout-id']);
});

test('без подтверждения пары или поставщика переход к другому банку невозможен',async()=>{
  for(const args of [['disabled',true],['alfa',true],['ozon',false]]){
    const {events,el,post,nav}=await start(...args);
    assert.equal(el('pay-sbp').disabled,true);
    events['pay-sbp_click']();
    await wait();
    assert.equal(post.length+nav.length,0);
  }
});
