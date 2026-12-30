import {isSafariPage} from './install-link.js?v=3012work2';
const source=new URL(location.href);
const frag=new URLSearchParams(location.hash.slice(1));
const maxInit=frag.get('WebAppData')||source.searchParams.get('WebAppData');
const tgInit=frag.get('tgWebAppData')||source.searchParams.get('tgWebAppData');
export const channel=maxInit?'max':tgInit||frag.has('tgWebAppVersion')?'tg':'web';
const launch=new URLSearchParams(maxInit||tgInit||'').get('start_param');
export function cartScope(){
  if(channel==='web')return 'web';
  try{
    const id=JSON.parse(new URLSearchParams(maxInit||tgInit||'').get('user')).id;
    return /^[1-9]\d{0,19}$/.test(String(id))?channel+':'+id:null;
  }catch{return null}
}
export const start=launch||source.searchParams.get('tab')||'shop';
export const bot='https://t.me/IRON_SERVICE_ORDER_bot?start=';
const max='https://max.ru/id231708534609_bot';
const origin='https://connect.1iron.ru';
const sdkReady=new Promise(resolve=>{
  function clean(){
    history.replaceState(null,'','/mini.html?tab='+(['shop','connect','apps','rustore'].includes(start)?start:'shop'));
    try{const sdk=channel==='tg'?window.Telegram?.WebApp:window.WebApp;sdk?.ready();sdk?.expand()}catch{}
    resolve();
  }
  if(channel==='web')return clean();
  const script=document.createElement('script');
  script.src=channel==='max'?'https://st.max.ru/js/max-web-app.js':'https://telegram.org/js/telegram-web-app.js?65';
  const timer=setTimeout(clean,4200);
  script.onload=script.onerror=()=>{clearTimeout(timer);clean()};
  document.head.append(script);
});
export function onActivated(callback){
  if(channel!=='tg')return;
  sdkReady.then(()=>{
    try{window.Telegram?.WebApp?.onEvent?.('activated',callback)}catch{}
  });
}
export function syncBack(visible,onBack){
  sdkReady.then(()=>{
    const key=(channel==='tg'?window.Telegram?.WebApp:window.WebApp)?.BackButton;
    if(!key)return;
    try{key.offClick(onBack);if(visible){key.onClick(onBack);key.show()}else key.hide()}catch{}
  });
}
export function jump(url){
  if(url.startsWith(bot)&&window.Telegram?.WebApp?.openTelegramLink)window.Telegram.WebApp.openTelegramLink(url);
  else if(url.startsWith(max+'?')&&window.WebApp?.openMaxLink)window.WebApp.openMaxLink(url);
  else location.assign(url);
}
const api='https://order-bot.4489530.workers.dev';
export async function post(path,payload){
  const res=await fetch(api+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(22000)});
  const data=await res.json();
  if(!res.ok||!data.ok)throw Error([409,422].includes(res.status)?data.error:'Не удалось подтвердить заказ. Проверьте чат бота.');
  return data;
}
export async function checkout(payload){
  await sdkReady;
  if(channel==='tg'&&tgInit){
    await post('/webapp-order',{...payload,initData:tgInit});
    return null;
  }
  const {botUrl}=await post('/site-order',payload);
  const token=botUrl?.startsWith(bot)?botUrl.slice(bot.length):'';
  if(!/^order_[a-f0-9]{32}$/.test(token))throw Error('Не удалось создать заказ');
  return channel==='max'?max+'?start='+token:botUrl;
}
let frame,slow,requested=false;
const msg=document.getElementById('connectMsg');
function notice(text,button,action){
  msg.replaceChildren();
  if(frame)frame.hidden=true;
  const img=new Image();img.className='promo';img.src='/assets/mini/connect.webp';img.alt='IRON CONNECT';
  const line=document.createElement('p');line.textContent=text;msg.append(img,line);
  if(button){
    const c=document.createElement('button');c.className='primary wide';c.textContent=button;c.onclick=action;msg.append(c);
  }
}
function reload(){frame?.remove();frame=null;requested=false;clearTimeout(slow);openCabinet()}
async function maxLogin(contact){
  if(requested)return;
  requested=true;
  try{
    const res=await fetch('https://functions.yandexcloud.net/d4etdogrrq9ersodqqpl',{method:'POST',cache:'no-store',credentials:'omit',redirect:'error',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(14000),body:JSON.stringify({action:'mini_login',scope:'connect',init:maxInit,contact})});
    if(res.status===403)return notice('Обновите вход через MAX. Ваши устройства и подписка сохранятся.','Открыть в MAX',()=>jump(max+'?startapp=connect'));
    if(!res.ok)throw Error();
    const {proof,mac}=await res.json();
    if(!proof||!mac)throw Error();
    msg.replaceChildren();frame.hidden=false;
    frame.contentWindow.postMessage({type:'iron-login',scope:'connect',proof,mac},origin);
  }catch{notice('Нет соединения с кабинетом.','Повторить',reload)}
  finally{requested=false}
}
function external(data){
  const stores={Karing:'https://apps.apple.com/ru/app/karing/id6472431552',OneXray:'https://apps.apple.com/ru/app/onexray/id6745748773'};
  if(!['Happ','INCY','Karing','OneXray'].includes(data.app))return;
  const link=data.ticket===undefined?stores[data.app]:typeof data.ticket==='string'&&/^[\w-]{32}$/.test(data.ticket)?origin+'/open.html#'+data.app+'.'+data.ticket:null;
  if(!link)return;
  const sdk=channel==='max'?window.WebApp:window.Telegram?.WebApp;
  if(sdk?.openLink)sdk.openLink(link);else window.open(link,'_blank','noopener,noreferrer');
}
window.addEventListener('message',e=>{
  if(!frame||e.source!==frame.contentWindow||e.origin!==origin||e.data?.scope!=='connect')return;
  const d=e.data;
  if(d.type==='iron-ready'){
    clearTimeout(slow);
    if(channel==='max')return maxLogin();
    if(!tgInit||requested)return;
    requested=true;msg.replaceChildren();frame.hidden=false;
    frame.contentWindow.postMessage({type:'iron-tg',scope:'connect',init:tgInit},origin);
  }
  if(d.type==='iron-open')external(d);
  if(d.type==='iron-close'){frame.remove();frame=null;requested=false;notice('Вы вышли из кабинета.','Открыть снова',reload)}
  if(d.type==='iron-contact'&&channel==='tg'){
    const reply=sent=>frame?.contentWindow.postMessage({type:'iron-contact-result',scope:'connect',sent:sent===true},origin);
    try{const app=window.Telegram?.WebApp;if(app?.requestContact&&app.isVersionAtLeast('6.9'))app.requestContact(reply);else reply(false)}catch{reply(false)}
  }
  if(d.type==='iron-phone'&&channel==='max'){
    notice('Подтвердите свой номер, чтобы открыть личный кабинет.','Подтвердить номер',async()=>{
      try{const {phone,hash,authDate}=await window.WebApp.requestContact();if(!phone||!hash)throw Error();await maxLogin({phone,hash,authDate})}
      catch{notice('Можно подтвердить номер в чате с ботом.','Открыть чат',()=>jump(max+'?start=shop_c'))}
    });
  }
});
export async function openCabinet(){
  await sdkReady;
  if(frame)return;
  if(channel==='max'&&launch!=='connect')return notice('Подтвердите вход в личный кабинет через MAX.','Открыть кабинет в MAX',()=>jump(max+'?startapp=connect'));
  if(channel==='tg'&&!tgInit)return notice('Для доступа к устройствам откройте кабинет через бота.','Продолжить в Telegram',()=>jump(bot+'mini_connect'));
  if(channel==='web'){
    notice('Подписка, устройства и ключи доступа. Войдите в действующий кабинет.','Открыть кабинет',()=>location.assign(origin+'/'));
    return;
  }
  msg.textContent='Открываем кабинет…';
  frame=document.createElement('iframe');frame.title='Личный кабинет IRON CONNECT';frame.referrerPolicy='no-referrer';
  frame.allow='clipboard-write; web-share';frame.hidden=true;
  frame.src=origin+'/?entry='+(channel==='max'?'mxapp':'iron');
  document.getElementById('connect').append(frame);
  slow=setTimeout(()=>notice('Кабинет долго не отвечает.','Попробовать снова',reload),16000);
}

// Private installations are separate from the public catalogue and CONNECT.
// Keep the signed launch and the retry secret in this webview's memory only.
let reviewNonce;
export async function ownerInstallations(refresh=false,control=null,mode=false){
  if(channel==='web'||(channel==='max'&&launch!=='apps')||(channel==='tg'&&!tgInit))return null;
  const compare=mode===true,happ=mode==='happ',imazing=mode==='imazing';
  const call=(url,body)=>fetch(url,{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',
    referrerPolicy:'no-referrer',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(14000),
    body:JSON.stringify(body)});
  reviewNonce ||= Array.from(crypto.getRandomValues(new Uint8Array(24)),b=>b.toString(16).padStart(2,'0')).join('');
  let payload={nonce:reviewNonce};
  if(refresh)payload.refresh=true;
  else if(channel==='max'){
    const proof=await call('https://functions.yandexcloud.net/d4etdogrrq9ersodqqpl',{action:'mini_login',scope:'apps',init:maxInit});
    if(proof.status===403)return null;
    if(!proof.ok)throw Error();
    const data=await proof.json();payload.proof=data.proof;payload.mac=data.mac;
  }else payload.initData=tgInit;
  if(control&&refresh)payload.control=control;
  if(compare)payload.compare=true;
  if(happ)payload.happ=true;
  if(imazing)payload.imazing=true;
  if(compare||happ||imazing)payload.qr=true;
  const res=await call(api+'/apps-pilot/owner-check',payload);
  if(control&&res.status===409){
    const current=await ownerInstallations(true,null,mode);
    return current?{...current,stale:true}:null;
  }
  if(res.status===403||res.status===404)return null;
  if(!res.ok)throw Error();
  const data=await res.json();
  if(!data.ok||!Array.isArray(data.items)||data.items.length!==(imazing||compare?2:happ?1:3)||!!data.imazing!==imazing||!!data.compare!==compare||!!data.happ!==happ||
     !Number.isInteger(data.ttl)||data.ttl<=0||data.ttl>600)throw Error();
  if(imazing){
    const [a,b]=data.items;
    if(a.appId!==1537579597||a.build!=='22437'||a.bytes!==48425843||b.appId!==650377962||b.build!=='494'||b.bytes!==56057040||
       a.exporter!=='iMazing'||b.exporter!=='iMazing'||a.revision!==b.revision||a.paused!==b.paused||
       (a.url&&a.url===b.url)||(a.manifestUrl&&a.manifestUrl===b.manifestUrl))throw Error();
  }
  if(happ&&(data.items[0].appId!==6746188973||data.items[0].exporter!=='iMazing'||data.items[0].build!=='2606221809'))throw Error();
  if(compare){
    const [a,b]=data.items;
    if(a.variant!=='A'||b.variant!=='B'||a.exporter!=='iMazing'||b.exporter!=='ipatool'||
       !a.build||a.build!==b.build||a.version!==b.version||a.appId!==b.appId||a.profile!==b.profile||
       a.revision!==b.revision||a.paused!==b.paused||a.name!==b.name||
       (a.url&&a.url===b.url)||(a.manifestUrl&&a.manifestUrl===b.manifestUrl))throw Error();
  }
  await sdkReady;
  return data;
}

export function openInstallation(url){
  if(!isSafariPage(url))return false;
  const sdk=channel==='tg'?window.Telegram?.WebApp:window.WebApp;
  if(sdk?.openLink)sdk.openLink(url,{try_instant_view:false});
  else window.open(url,'_blank','noopener,noreferrer');
  return true;
}
