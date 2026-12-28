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

test('СБП остаётся на сайте. Доступ к выбору банка только после успешной проверки TLS',async()=>{
  for (const mode of ['phone','desktop','expired','paid','refunded','ssl-error','wrong-host','inactive','late-probe']) {
    const rendered=[], els={},requests=[],timers=[];
    const get=id=>els[id]??={hidden:true,appendChild:img=>rendered.push(img),replaceChildren(){rendered.length=0},removeAttribute(n){delete this[n]}};
    const url=mode==='wrong-host'?'https://qr.nspk.ru.evil.invalid/QA00000000001':'https://qr.nspk.ru/'+'A'.repeat(32);
    let resolveProbe;
    const ctx={document:{getElementById:get},location:{search:'?order=shop-test',replace(v){this.next=v}},
      navigator:{userAgent:mode==='desktop'?'Desktop':'iPhone'},URLSearchParams,URL,AbortSignal,
      Image:class {},setTimeout(fn,delay){timers.push({fn,delay})},
      IRON_CONFIG:{payApiUrl:'https://mock.invalid/'},
      fetch:async (u,o)=>{
        requests.push({u,o});
        if(u==='https://qr.nspk.ru/'){
          if(mode==='ssl-error')throw Error('ERR_CERT_AUTHORITY_INVALID');
          if(mode==='late-probe')return new Promise(resolve=>{resolveProbe=resolve});
          return {type:'opaque'};
        }
        if(u.includes('sbpinfo='))return {json:async()=>({payload:url,image:'UE5H',сумма:2,
          inactive:mode==='inactive',expiresAt:Date.now()/1000+(mode==='expired'?-30:600)})};
        return {json:async()=>({provider:'ozon',оплачен:mode==='paid',
          статус:mode==='refunded'?'STATUS_REFUNDED':'STATUS_PAYMENT_PENDING'})};
      }
    };
    ctx.window=ctx;
    runInNewContext(js('pay-sbp.js'),ctx);
    await wait();
    assert.equal(ctx.location.href,undefined,mode);
    assert.ok(!requests.some(r=>r.u===url));
    const probe=requests.find(r=>r.u==='https://qr.nspk.ru/');
    if(probe){
      assert.equal(probe.o.method,'HEAD');
      assert.equal(probe.o.credentials,'omit');
      assert.equal(probe.o.referrerPolicy,'no-referrer');
    }
    if(['paid','refunded'].includes(mode))assert.equal(ctx.location.next,'pay-success.html?order=shop-test');
    if(['expired','inactive','paid','refunded'].includes(mode)){
      assert.equal(get('sbp-open').hidden,true);assert.equal(rendered.length,0);
      assert.equal(get('sbp-save').hidden,true);continue;
    }
    assert.equal(rendered.length,1,mode);
    if(mode==='desktop'){
      assert.equal(probe,undefined);
      assert.equal(get('sbp-open').hidden,true);
      assert.equal(get('sbp-save').hidden,true);
    }else{
      assert.equal(get('sbp-save').href,rendered[0].src);
      assert.equal(get('sbp-guide').hidden,false);
      if(mode==='phone'){
        assert.equal(get('sbp-open').hidden,false);
        assert.equal(get('sbp-open').href,url);
      }else{
        assert.equal(get('sbp-open').hidden,true);
        assert.equal(get('sbp-open').href,undefined);
      }
    }
    if(mode==='late-probe'){
      timers.find(t=>t.delay>500000).fn();
      resolveProbe({type:'opaque'});await wait();
      assert.equal(get('sbp-open').hidden,true);
      assert.equal(get('sbp-save').href,undefined);
    }
  }
});

async function retailPage({mini=false,method='card',retail=true,valid=true,mismatch=false}={}){
  const events={}, post=[], nav=[], nodes=new Map();
  const el=id=>{
    if(!nodes.has(id))nodes.set(id,{value:'',addEventListener:(type,fn)=>{events[id+'_'+type]=fn},focus(){},checkValidity:()=>valid});
    return nodes.get(id);
  };
  const basket=[{id:'item-a',name:'Товар',price:5001,orderQty:2},
    {id:'used-b1',бу:'b1',name:'Телефон',price:6000,orderQty:1,used:true}];
  const storage=new Map([['iron_cart',JSON.stringify(basket)],
    ['iron_payment_cart',JSON.stringify({sessionKey:'iron-mini-cart-v1:web',lines:basket,at:Date.now()})]]);
  const store={getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
  const ctx={
    document:{body:{classList:{add(){}}},getElementById:el,querySelector:s=>({value:'self'}),querySelectorAll:()=>[]},
    localStorage:store,sessionStorage:store,location:{search:mini?'?from=mini':'',hash:'',assign:p=>nav.push(p)},
    crypto:webcrypto,URLSearchParams,addEventListener(){},
    IRON_CONFIG:{payApiUrl:'https://pay.invalid/'},
    IRON_PAY:{load:async()=>({}),gross:net=>Math.ceil(net/.923)},
    IRON_CART_PRICE:{update:async()=>({cashTotal:16002,method:'cash',discount:{amount:0},
      payments:{cash:16002,card:mismatch?1:17780},total:16002,lines:[10002,6000].map(n=>({subtotal:n,cash:n,total:n}))})},
    async fetch(url,options){
      if(url.endsWith('action=modes'))return {json:async()=>({provider:retail?'ozon':'alfa',sbp_direct:true})};
      assert.ok(url.endsWith('?action=checkout'));
      post.push(JSON.parse(options.body));
      return {ok:true,json:async()=>({id:'checkout-id'})};
    }
  };
  ctx.window=ctx;
  runInNewContext(js('mini/checkout-lines.js'),ctx);
  runInNewContext(js('checkout.js'),ctx);
  await wait();
  el('f-phone').value='70000000000';
  el('f-receipt').value=valid?'buyer@example.org':'bad';
  if(!el('pay-'+method).disabled)events['pay-'+method+'_click']();
  await wait();
  return {el,post,nav};
}

test('магазин и мини-приложение передают почту для чека и сохраняют итог выбранного способа',async()=>{
  for(const mini of [true,false])for(const method of ['card','sbp']){
    const {el,post,nav}=await retailPage({mini,method});
    assert.equal(el('receipt-field').hidden,false);
    assert.equal(post.length,1);
    assert.equal(post[0].expectedGross,method==='card'?17780:Math.ceil(16002/.923));
    assert.equal(post[0].expectedCash,16002);
    assert.equal(post[0].paymentMethod,method);
    assert.equal(post[0].recipient.email,'buyer@example.org');
    assert.equal(post[0].delivery.mode,'self');
    assert.equal(nav[0],'https://pay.invalid/?ids=checkout&method='+method+'&checkout=checkout-id');
  }
});
test('оформление останавливается при некорректном email или некорректном расчёте карты',async()=>{
  for(const config of [{valid:false},{mismatch:true}]){
    const {post,nav}=await retailPage(config);
    assert.equal(post.length+nav.length,0);
  }
  const fallback=await retailPage({retail:false});
  assert.equal(fallback.el('receipt-field').hidden,true);
  assert.equal(fallback.post[0].recipient.email,undefined);
  assert.equal(fallback.post[0].expectedGross,17780);
});

test('смена эквайринга сама по себе не меняет цены и скидки',async()=>{
  for (const method of ['card','sbp']) {
    const oldOrder=await retailPage({retail:false,method});
    const newOrder=await retailPage({retail:true,method});
    for (const key of ['expectedGross','expectedCash','expectedCard','expectedLines','paymentMethod'])
      assert.deepEqual(newOrder.post[0][key],oldOrder.post[0][key]);
  }
});
