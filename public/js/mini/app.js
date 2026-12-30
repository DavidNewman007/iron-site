import {fetchPart,recoverPart,readPreview,savePreview} from './catalog.js?v=2912resume1';
import {usedPhotos,loadPhoto} from './used-photos.js?v=2812img1';
import {createMiniState} from './state.js?v=164a';
import {filterItems,money} from './filters.js?v=2912shop1';
import {prepareProduct,categoriesFor,optionsFor,selected} from './quick-pick.js?v=2912resume1';
import {start,channel,onActivated,cartScope,syncBack,jump,post,checkout,openCabinet,ownerInstallations,openInstallation} from './bridge.js?v=3012work2';
import {privatePanel} from './owner-installations.js?v=3012work2';

const $=id=>document.getElementById(id);
const state=createMiniState(start);
const view=state.view('shop'),appView=state.view('apps');
const apps=[
  [492224193,'СберБанк','Банки'],[455652438,'Т-Банк','Банки'],[6832936660,'Альфа-Банк','Банки'],[557857165,'Райффайзен','Банки'],
  [1483041733,'ОТП Банк','Банки'],[1629869891,'Ozon Банк','Банки'],[564177498,'ВКонтакте','Общение'],[6447614666,'VK Видео','Медиа'],
  [6739530834,'MAX','Общение'],[511310430,'Почта Mail','Общение'],[481627348,'2ГИС','Сервисы'],[417281773,'Авито','Сервисы'],
  [477718890,'Кинопоиск','Медиа'],[520797969,'Яндекс Музыка','Медиа'],[6746188973,'Happ Plus','Сервисы'],[650377962,'VLC','Медиа']
].map(([id,name,category])=>({id,name,category}));
function node(tag,cls='',text){
  const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;
}
function btn(label,cls,action){
  const b=node('button',cls,label);b.type='button';b.onclick=action;return b;
}
function image(sources,alt,eager=false,loaded=null,failed=null){
  const im=new Image();im.alt=alt;im.loading=eager?'eager':'lazy';im.decoding='async';
  im.onload=loaded;
  loadPhoto(im,Array.isArray(sources)?sources:[sources],()=>{im.remove();failed?.()});
  return im;
}
function tabs(host,entries,selected,change){
  host.replaceChildren(...entries.map(([value,label])=>{
    const b=btn(label,'',()=>{
      [...host.children].forEach(x=>x.setAttribute('aria-pressed',String(x===b)));
      change(value);b.scrollIntoView({block:'nearest',inline:'nearest'});
    });
    b.setAttribute('aria-pressed',String(selected===value));return b;
  }));
}
function categories(host,list,model,render){
  const sets=[...new Set(list.map(x=>x.category))].filter(Boolean);
  if(!sets.includes(model.category))model.category='all';
  tabs(host,[['all','Все'],...sets.map(key=>[key,key])],model.category,value=>{
    model.category=value;model.limit=24;render();
  });
}
const reviewPanel=privatePanel({host:$('appReview'),banner:document.querySelector('#apps .banner'),
  load:ownerInstallations,open:openInstallation,onChange:renderApps});
function renderApps(){
  const target=$('appsList');target.replaceChildren();
  const matches=filterItems(apps.filter(a=>!reviewPanel.includes(a.id)),appView);
  for(const a of matches){
    const tile=btn('','appIcon',()=>{
      show(a.name);
      $('body').append(node('p','desc','Готовим запуск IRON RuStore. Здесь появится установка на iPhone. Пока заказ и оплата недоступны.'),btn('Вернуться к приложениям','sub wide',close));
    });
    tile.append(image('/assets/mini/'+a.id+'.png',''),node('span','',a.name));target.append(tile);
  }
  if(!matches.length){const empty=node('div','empty','Ничего не найдено');empty.style.gridColumn='1/-1';target.append(empty)}
}
categories($('appTypes'),apps,appView,renderApps);
$('findApp').oninput=e=>{appView.query=e.target.value;renderApps()};
const normalize=s=>s.toLowerCase().replaceAll('ё','е').replace(/[^0-9a-zа-я]+/g,' ').trim();
const key=i=>i.used?'u:'+i.usedId:JSON.stringify([i.name,i.country,i.warehouse,i.price]);
const boot=JSON.parse($('miniPreview')?.textContent||'{}');
let products=[],covers=boot.covers||{},loading=false,loaded=false,error='',partial=false;
let fresh=null,secondhand=null,preview=[],previewDetail=null,coverRequest;
const categoryHints=(boot.categories||[]).map(category=>prepareProduct({name:'',category}));
const initialRequests=window.ironRetailStart;
delete window.ironRetailStart;
let started=false;
let cart=new Map(),method='cash',busy=false,quoteRun=0,mode='';
const sessionKey=cartScope()&&'iron-mini-cart-v1:'+cartScope();
// A saved cart may contain both sources. Keep the pending portion until
// its own live prices arrive, even when the user edits another item.
const pendingCart=new Map();
function readCart(){
  if(!sessionKey)return;
  try{
    const pending=JSON.parse(sessionStorage.getItem(sessionKey));
    if(!pending||Date.now()-pending.at>1800000||!Array.isArray(pending.items))return;
    for(const [k,n] of pending.items.slice(0,50)){
      if(typeof k==='string'&&Number.isInteger(n)&&n>0&&n<=99)pendingCart.set(k,n);
    }
  }catch{}
}
function restoreCart(used,rows){
  let missing=false;
  for(const [k,n] of pendingCart){
    if(k.startsWith('u:')!==used)continue;
    const item=rows.find(x=>key(x)===k);
    if(item?.price)cart.set(k,{item,qty:used?1:n});
    else missing=true;
    pendingCart.delete(k);
  }
  if(missing)toast('Каталог обновился. Проверьте состав корзины.');
  paintCart();
}
const units=()=>[...cart.values()].reduce((v,x)=>v+x.qty,0);
function paintCart(){
  const n=units();
  if(sessionKey&&started)try{sessionStorage.setItem(sessionKey,JSON.stringify({at:Date.now(),items:[...pendingCart,...[...cart].map(([k,row])=>[k,row.qty])]}))}catch{}
  $('badge').textContent=String(n);
  $('total').hidden=!n||state.active!=='shop';
  $('total').replaceChildren(node('span','','Корзина · '+n),node('span','',money([...cart.values()].reduce((sum,{item,qty})=>sum+item.price*qty,0))+'  ›'));
}
function back(){if(busy)return;const qr=document.querySelector('.reviewQrDialog[open]');if(qr)return qr.close();if($('sheet').open)return close();if(state.back())switchTo('shop')}
function updateBack(){syncBack($('sheet').open||state.active!=='shop',back)}
function show(title,type='detail'){
  mode=type;$('caption').textContent=title;$('body').replaceChildren();
  if(!$('sheet').open)$('sheet').showModal();
  $('sheet').scrollTop=0;updateBack();
}
function close(){if(!busy)$('sheet').close()}
$('close').onclick=close;
$('sheet').oncancel=e=>{if(busy)e.preventDefault()};
$('sheet').onclose=()=>{mode='';quoteRun++;updateBack()};
function add(i){
  if(i.preview||!products.includes(i))return toast('Обновите выбор после проверки цены.');
  if(cart.has(key(i)))return showCart();
  if(cart.size+pendingCart.size>=50)return toast('Максимум 50 разных товаров');
  cart.set(key(i),{item:i,qty:1});paintCart();renderShop();close();
}
let hide;
function toast(text){$('toast').hidden=false;$('toast').textContent=text;clearTimeout(hide);hide=setTimeout(()=>$('toast').hidden=true,3200)}
const previews=JSON.parse($('usedPhotos')?.textContent||'{}');
function photos(i){
  if(i.used)return usedPhotos(i,previews);
  const cover=covers[normalize(i.name)];
  if(typeof cover!=='string')return [];
  const urls=['/assets/product-images/'+cover];
  const small=boot.small?.[cover];
  const thumb=boot.thumbs?.[cover];
  const light=thumb?'/assets/mini/new/'+thumb+'.webp':null;
  return [{cover:[small,light,...urls].filter(Boolean),gallery:urls}];
}
function availability(i){
  if(i.preview)return loading?(i.country||i.category):'Наличие не проверено';
  return [i.used?'Б/у':i.country,i.stock?'В наличии':(i.eta?'Под заказ · '+i.eta:'Под заказ')].filter(Boolean).join(' · ')}
function detail(i){
  previewDetail=i.preview?i:null;
  show(i.name,i.preview?'preview':'detail');
  const el=$('body'),files=photos(i);
  if(files.length){
    const gallery=node('div','gallery');
    for(const [index,file] of files.entries()){
      const slot=node('div','slide');
      function display(){
        slot.replaceChildren(image(file.gallery,i.name,index===0,null,()=>{
          slot.replaceChildren(btn('Загрузить фото ещё раз','sub',display));
        }));
      }
      display();gallery.append(slot);
    }
    el.append(gallery);
  }
  el.append(node('p','muted',availability(i)),node('h2','',displayPrice(i)));
  if(i.used){
    const attrs=[['Состояние',i.condition],['Комплект',i.kit],...(i.specs||[]).map(x=>[x.key,x.value])];
    const seen=new Set();
    for(const [k,v] of attrs){
      const key=k.toLowerCase();
      if(!v||seen.has(key))continue;
      seen.add(key);
      const line=node('div','row');
      line.append(node('span','muted',k),node('b','',v));el.append(line);
    }
    if(i.description??i.details)el.append(node('p','desc',i.description??i.details));
    const page=node('a','sub wide','Все фото и характеристики ↗');
    page.href='/used.html?id='+encodeURIComponent(i.usedId);page.target='_blank';page.rel='noreferrer noopener';page.style.display='block';page.style.textAlign='center';
    el.append(page);
  }else if(i.details)el.append(node('p','desc',i.details));
  if(i.warranty)el.append(node('p','desc','Гарантия · '+i.warranty));
  if(i.preview&&!loading)el.append(btn('Обновить','sub wide',load));
  if(i.price&&!i.preview)el.append(btn(cart.has(key(i))?'Открыть корзину':'В корзину','primary wide',()=>add(i)));
  if(i.used)el.append(btn('Карточка в боте','sub wide',()=>jump((channel==='max'?'https://max.ru/id231708534609_bot?start=':'https://t.me/IRON_SERVICE_ORDER_bot?start=')+'u_'+i.usedId)));
}
// Keep at most the first screen. Reuse the image nodes even in WebViews with no HTTP cache.
const readyCovers=new Map();
function prepareUsed(){
  readyCovers.clear();
  const link=navigator.connection;
  if(state.active!=='shop'||view.filter!=='all'||link?.saveData||['slow-2g','2g'].includes(link?.effectiveType))return;
  for(const item of products.filter(i=>i.used).slice(0,4)){
    const src=photos(item)[0]?.cover[0];
    if(!src?.startsWith('/assets/mini/used/'))continue;
    const im=new Image();
    im.fetchPriority='low';im.decoding='async';im.alt='';
    im.onerror=()=>readyCovers.delete(item);
    readyCovers.set(item,im);im.src=src;
  }
}
function displayPrice(i){
  if(!i.preview)return money(i.price);
  return loading?(i.price?'≈ '+money(i.price):'Цена…'):'Цена недоступна';
}
function card(i,index){
  const tile=node('article','card'),item=btn('','item',()=>detail(i)),wrap=node('span','pic'+(i.used?' used':''));
  wrap.append(node('span','',i.category));
  const files=photos(i);
  if(files.length){
    const placeholder=wrap.firstChild;
    const sources=files.slice(0,2).flatMap(f=>f.cover);
    const cached=readyCovers.get(i);
    const loaded=()=>placeholder.hidden=true;
    const failed=i.used?()=>placeholder.textContent='Фото в карточке':null;
    if(cached){
      cached.onload=loaded;
      cached.onerror=()=>{
        readyCovers.delete(i);
        cached.replaceWith(image(sources.slice(1),'',true,loaded,failed));
      };
      wrap.append(cached);
      if(cached.naturalWidth)loaded();
    }else wrap.append(image(sources,'',index<6,loaded,failed));
  }
  if(i.used)wrap.append(node('em','','Б/у'));
  item.append(wrap,node('span','name',i.name),node('span','meta',availability(i)));
  const footer=node('div','foot'),added=cart.has(key(i));
  const canAdd=i.price&&!i.preview;
  const b=btn(canAdd?(added?'✓':'+'):'›','add'+(added?' done':''),()=>canAdd?add(i):detail(i));
  b.setAttribute('aria-label',(added?'В корзине ':canAdd?'Добавить ':'Подробнее ')+i.name);
  footer.append(node('b',i.preview?'estimate':'',displayPrice(i)),b);tile.append(item,footer);return tile;
}
function changed(){
  view.limit=24;
  $('shop').scrollTop=0;
  renderShop();
}
function resetShop(){
  Object.assign(view,{query:'',sort:'default',filter:'all',inStock:false,
    category:'all',family:'',traits:{},budget:0});
  $('find').value='';
  $('sort').value='default';
  setupShop();
  changed();
}
function pick(id,value){
  if(id==='category'){
    view.category=value||'all';
    view.family=products.find(i=>i.category===value)?.family||categoryHints.find(i=>i.category===value)?.family;
    view.traits={};
  }else if(id==='budget')view.budget=value||0;
  else if(value)view.traits[id]=value;
  else delete view.traits[id];
  changed();
}
const colors={
  black:'#16161a','space black':'#383942', white:'#f6f7fa','cloud white':'#e9e9ee',
  silver:'#c6c8ca',blue:'#476bba','deep blue':'#273956','sky blue':'#a9cae6',
  'mist blue':'#b0c5d5',orange:'#f17a3f', pink:'#fac5da',green:'#51a984',
  lavender:'#ccbee5',purple:'#9b87bf',glacier:'#d9eaf4',burgundy:'#6d253c',
  gold:'#eacd9a',natural:'#bbb6ac','deep purple':'#574e69',violet:'#877599',
  'space gray':'#67696f',gray:'#85898f',midnight:'#293241',starlight:'#f2eadc',
};
function optionButtons(id,options){
  return options.map(([value,label])=>{
    const button=btn(label,'pick',()=>pick(id,value));
    button.dataset.facet=id;
    if(id==='color'&&Object.prototype.hasOwnProperty.call(colors,label.toLowerCase())){
      const swatch=node('span','swatch');
      swatch.style.backgroundColor=colors[label.toLowerCase()];
      button.prepend(swatch);
    }
    return button;
  });
}
function renderPicks(items){
  const active=selected(view);
  $('reset').hidden=!active.length&&!view.query&&!view.inStock&&view.filter==='all'&&$('sort').value==='default';
  $('stock').setAttribute('aria-pressed',String(!!view.inStock));
  $('choices').replaceChildren(...active.map(([id,text])=>{
    const button=btn(text,'chosen',()=>pick(id,null));
    button.setAttribute('aria-label','Убрать '+text);
    button.dataset.remove=id;
    return button;
  }));
  const types=$('types');
  types.replaceChildren();
  const home=active.length===0&&!view.query&&!view.inStock&&view.filter==='all';
  const hints=home&&loading&&!secondhand?categoryHints:[];
  if(!view.category||view.category==='all')types.append(...optionButtons('category',categoriesFor([...items,...hints])));
  $('facets').replaceChildren(...optionsFor(items,view,home&&loading&&!fresh).map(({id,label,options})=>{
    const group=node('div','facet');
    group.dataset.group=id;
    const list=node('div',options.length>6?'values many':'values');
    list.setAttribute('role','group');
    list.setAttribute('aria-label',label);
    list.append(...optionButtons(id,options));
    group.append(node('span','facetTitle',label),list);
    return group;
  }));
  const sort=$('sort');
  $('sortText').textContent=sort.value==='default'?'Сортировка':sort.selectedOptions[0].textContent;
  sort.parentNode.classList.toggle('on',sort.value!=='default');
}
function renderShop(){
  const items=filterItems(products,view);
  renderPicks(items);
  const status=$('shopStatus');
  const waitingUsed=view.filter==='used'&&!secondhand;
  status.textContent=loading?(waitingUsed||fresh?'Загружаем б/у…':'Сверяем цены и наличие…'):error||(items.length?'Найдено · '+items.length:'Ничего не найдено');
  $('shopAction').replaceChildren();
  if(!loading&&(partial||error))$('shopAction').append(btn('Обновить','sub wide',load));
  $('goods').replaceChildren(...items.slice(0,view.limit).map(card));
  $('more').hidden=items.length<=view.limit;
  if(!items.length&&!loading&&!error)$('shopAction').append(btn('Сбросить фильтры','sub wide',resetShop));
}
function setupShop(){
  tabs($('condition'),[['all','Все'],['new','Новые'],['used','Б/у']],view.filter,x=>{
    view.filter=x;
    if(partial&&!loading&&(x==='all'||(x==='used'?!secondhand:!fresh)))load();
    changed();
  });
}
$('reset').onclick=resetShop;
$('stock').onclick=()=>{view.inStock=!view.inStock;changed()};
$('find').oninput=e=>{view.query=e.target.value;changed()};
$('sort').onchange=e=>{view.sort=e.target.value;changed()};
$('more').onclick=()=>{view.limit+=24;renderShop()};
function previewRows(){
  let recent=[];
  try{recent=readPreview(localStorage)}catch{}
  const rows=recent.length?recent:(boot.list||[]).map(([name,category])=>({name,category,used:false}));
  return rows.map(i=>prepareProduct({...i,preview:true}));
}

function syncPreviewDetail(){
  if(!previewDetail||mode!=='preview'||!$('sheet').open)return;
  const old=previewDetail;
  if(!fresh){detail(old);return}
  const item=fresh.find(i=>i.name===old.name&&(!old.warehouse||
    (i.warehouse===old.warehouse&&i.country===old.country)));
  if(item)return detail(item);
  previewDetail=null;
  show(old.name);
  $('body').append(node('p','','Этого варианта больше нет в каталоге.'),btn('Вернуться в магазин','sub wide',close));
}

function loadMissingCovers(){
  const known=new Set((boot.list||[]).map(([name])=>normalize(name)));
  if(coverRequest||!fresh?.some(i=>!known.has(normalize(i.name))&&!covers[normalize(i.name)]))return;
  // Lookup old or newly added names only in the background. The matching
  // covers in the initial document never wait for the full gallery index.
  coverRequest=fetch('/assets/mini/photos.json',{priority:'low'}).then(r=>r.json()).then(map=>{
    const visible=[...$('goods').querySelectorAll('.name')].some(el=>{
      const k=normalize(el.textContent);
      return !covers[k]&&map[k];
    });
    covers={...map,...covers};
    if(visible)renderShop();
  }).catch(()=>{coverRequest=null});
}

async function load(){
  if(loading)return;
  loading=true;error='';partial=false;
  const early=started?null:initialRequests;
  try{
    if(!started){started=true;readCart();setupShop();preview=previewRows()}
    const jobs=[];
    for(const used of [false,true]){
      if(used?secondhand:fresh)continue;
      jobs.push(recoverPart(used,early?.[+used]||fetchPart(used)).then(rows=>{
        if(!rows)return;
        const prepared=rows.map(prepareProduct);
        if(used)secondhand=prepared;
        else{
          fresh=prepared;
          try{savePreview(localStorage,rows)}catch{}
          preview=[];
        }
        products=[...(fresh||preview),...(secondhand||[])];
        restoreCart(used,prepared);
        if(used)prepareUsed();
        else{syncPreviewDetail();loadMissingCovers()}
        if(!fresh||!secondhand)renderShop();
      }));
    }
    products=[...(fresh||preview),...(secondhand||[])];
    renderShop();
    await Promise.allSettled(jobs);
  }finally{loading=false}
  partial=!fresh||!secondhand;
  loaded=!!(fresh||secondhand);
  if(partial){
    error=!loaded?'Нет связи с каталогом':!fresh?'Новые товары не обновились':'Б/у не обновились';
    // Never leave an old price or stock status in the UI after a failed check.
    if(!fresh){
      preview=preview.map(i=>({...i,price:null,stock:false}));
      products=[...preview,...(secondhand||[])];
      syncPreviewDetail();
    }
  }
  paintCart();renderShop();
  if(mode==='cart'&&$('sheet').open&&$('body').dataset.pending)showCart();
}
function change(id,by){
  if(busy)return;
  const entry=cart.get(id);
  entry.qty+=by;
  if(entry.qty<=0)cart.delete(id);
  paintCart();renderShop();showCart();
}
async function showCart(){
  if(busy)return;
  show('Корзина','cart');
  const el=$('body'),seq=++quoteRun;
  if(pendingCart.size){
    el.append(node('p','muted',loading?'Проверяем сохранённые товары…':'Не все сохранённые товары удалось проверить.'));
    if(!loading)el.append(btn('Обновить','sub wide',()=>{close();load()}));
    else el.dataset.pending='true';
    return;
  }
  delete el.dataset.pending;
  if(!cart.size){el.append(node('p','muted','Добавьте товар из магазина.'),btn('Перейти в магазин','primary wide',close));return}
  const items=[];
  for(const [id,{item:i,qty}] of cart){
    const r=node('div','row'),text=node('div','',(i.used?'Б/у · ':'')+i.name),count=node('div','count');
    text.append(node('div','muted',money(i.price*qty)));
    const del=btn(qty>1?'−':'×','',()=>change(id,-1));del.setAttribute('aria-label','Убрать '+i.name);count.append(del);
    if(!i.used){
      const inc=btn('+','',()=>change(id,1));inc.disabled=qty>=99;inc.setAttribute('aria-label','Добавить ещё '+i.name);count.append(node('b','',String(qty)),inc);
    }
    r.append(text,count);el.append(r);
    items.push(i.used?{бу:i.usedId,name:i.name,price:i.price}:{name:i.name,country:i.country,warehouse:i.warehouse,price:i.price,orderQty:qty});
  }
  const select=node('select','method');select.setAttribute('aria-label','Способ оплаты');
  for(const [k,v] of [['cash','Наличными'],['card','Картой'],['invoice','По счёту организации']])select.append(new Option(v,k));
  select.value=method;select.onchange=()=>{method=select.value;showCart()};el.append(select);
  const payload={items,paymentMethod:method,pricingVersion:'bundle-v1'};
  const msg=node('p','muted','Сверяем наличие и скидки…');el.append(msg);
  try{
    const {quote}=await post('/cart-quote',payload);
    if(seq!==quoteRun||mode!=='cart')return;
    if(!Number.isSafeInteger(quote.total)||quote.total<=0)throw Error('Проверьте стоимость.');
    payload.expectedTotal=quote.total;
    msg.textContent=[quote.discount?.amount?'Скидка '+money(quote.discount.amount):'',quote.fee?'Доплата '+money(quote.fee):'', 'Итого '+money(quote.total)].filter(Boolean).join(' · ');
    const online=btn('Оплатить онлайн · карта или СБП','primary wide',()=>{
      if(busy||seq!==quoteRun)return;
      try{
        const lines=items.map((item,n)=>({...item,id:item.бу?'used-'+item.бу:'mini-'+n,
          ...(item.бу?{used:true,orderQty:1}:{})}));
        sessionStorage.setItem('iron_payment_cart',JSON.stringify({lines,sessionKey,at:Date.now()}));
        location.assign('/oformlenie.html?from=mini');
      }catch{msg.textContent='Не удалось открыть оплату. Продолжите в боте.'}
    });
    if(method!=='invoice'){
      if(items.some(item=>item.бу))el.append(node('p','muted','Б/у товар в одном экземпляре. Зарезервируем его при переходе к оплате.'));
      el.append(online);
    }
    const go=btn(channel==='tg'?'Оформить через менеджера':'Продолжить в боте',method==='invoice'?'primary wide':'sub wide',async()=>{
      if(busy)return;busy=true;go.disabled=true;select.disabled=true;$('close').disabled=true;go.textContent='Подтверждаем…';
      try{
        const url=await checkout(payload);
        if(url){
          online.disabled=true;
          go.textContent='Открыть заказ в боте';go.disabled=false;go.onclick=()=>jump(url);
          msg.textContent='Откройте чат для завершения заказа. Ссылка действует 15 минут.';jump(url);
        }else{cart.clear();paintCart();renderShop();show('Заказ отправлен');$('body').append(node('p','','Подтверждение придёт в чат бота.'))}
      }catch(err){msg.textContent=err.message||'Нет связи. Проверьте заказ в боте.';go.textContent='Обновить расчёт';go.disabled=false;go.onclick=showCart}
      finally{busy=false;select.disabled=false;$('close').disabled=false}
    });el.append(go);
  }catch(err){
    if(seq!==quoteRun)return;
    msg.textContent=err.message||'Не удалось проверить цену.';el.append(btn('Проверить ещё раз','sub wide',showCart));
  }
}
$('total').onclick=$('bag').onclick=showCart;
function switchTo(id){
  if(!['shop','apps','connect'].includes(id))return;
  state.select(id);
  for(const n of document.querySelectorAll('[data-tab]')){
    const tab=n.dataset.tab;$(tab).hidden=tab!==id;
    if(tab===id)n.setAttribute('aria-current','page');else n.removeAttribute('aria-current');
  }
  $('bag').hidden=id!=='shop';paintCart();
  if(id==='shop'&&(!loaded||partial))load();
  if(id==='apps'){renderApps();reviewPanel.refresh()}
  if(id==='connect')openCabinet();
  updateBack();
}
for(const button of document.querySelectorAll('[data-tab]'))button.onclick=()=>{
  if(button.dataset.tab===state.active){
    $(state.active).scrollTo({top:0,behavior:'smooth'});
    if(state.active==='shop'&&partial)load();
    if(state.active==='apps')reviewPanel.refresh();
  }
  else switchTo(button.dataset.tab);
};
let recoveryTimer;
function resumeCatalog(){
  if(!started||state.active!=='shop'||document.hidden)return;
  clearTimeout(recoveryTimer);
  recoveryTimer=setTimeout(()=>{
    if(!loading&&partial&&!document.hidden&&state.active==='shop')load();
  },300);
}
window.addEventListener('online',resumeCatalog);
window.addEventListener('pageshow',resumeCatalog);
document.addEventListener('visibilitychange',resumeCatalog);
onActivated(resumeCatalog);
function resumeApps(){
  if(!document.hidden&&state.active==='apps')reviewPanel.refresh();
}
window.addEventListener('online',resumeApps);
document.addEventListener('visibilitychange',resumeApps);
onActivated(resumeApps);
switchTo(state.active);
