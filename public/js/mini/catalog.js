// The first view may use model names or a short-lived local preview. Only
// a fresh response from the retail endpoint enables adding a product.
const base='https://order-bot.4489530.workers.dev/mini-catalog';
const fields=['name','price','country','warehouse','category','stock','eta','warranty'];
const cacheKey='iron-mini-new-v1';
const maxAge=10*60*1000;

export function decodeNew(data){
  if(!data?.ok || !data.newOk)throw Error('catalog');
  // Also accept the original endpoint during a rollback.
  if(Array.isArray(data.rows))return data.rows.filter(i=>i.used===false);
  const c=data.columns;
  if(!c||!fields.every(k=>Array.isArray(c[k])&&c[k].length===c.name.length))throw Error('columns');
  const rows=[];
  for(const [i,name] of c.name.entries()){
    const row=Object.fromEntries(fields.map(k=>[k,c[k][i]]));
    if(!name||!Number.isFinite(row.price)||row.price<=0||typeof row.stock!=='boolean'||
        !['name','country','warehouse','category'].every(k=>typeof row[k]==='string'))continue;
    for(const k of ['eta','warranty'])if(typeof row[k]!=='string')row[k]='';
    rows.push({...row,used:false});
  }
  if(!rows.length&&c.name.length)throw Error('item');
  return rows;
}
export function readPreview(storage,now=Date.now()){
  try{
    const cached=JSON.parse(storage.getItem(cacheKey));
    const age=now-cached.at;
    if(!Number.isFinite(age)||age<0||age>maxAge)return [];
    return decodeNew({ok:true,newOk:true,columns:cached.columns});
  }catch{return []}
}
export function savePreview(storage,rows,now=Date.now()){
  try{
    const list=rows.filter(i=>i.used===false&&!i.preview);
    const columns=Object.fromEntries(fields.map(k=>[k,list.map(i=>i[k])]));
    storage.setItem(cacheKey,JSON.stringify({at:now,columns}));
  }catch{} // Storage can be disabled in WebViews.
}
// Request the same public projection over the alternate network only after
// a slow or failed primary read. Never retry checkout or carry login data.
export async function fetchPart(used,transport=fetch,delay=750,limit=8500){
  const suffix=used?'?used=1':'?part=new';
  const controller=new AbortController();
  const options={credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal};
  async function get(endpoint){
    const res=await transport(endpoint+suffix,options);
    if(!res.ok)throw Error('catalog unavailable');
    const data=await res.json();
    if(!used)return decodeNew(data);
    if(!data?.ok||!data.usedOk||!Array.isArray(data.rows))throw Error('used');
    const rows=data.rows.filter(i=>i?.used===true&&typeof i.name==='string'&&i.name&&
      /^[A-Za-z0-9_-]{1,64}$/.test(i.usedId||''));
    if(!rows.length&&data.rows.length)throw Error('used items');
    return rows;
  }
  // Some embedded browsers suspend the initial requests. Settle the
  // deadline independently of fetch and abort the losing transport only.
  return new Promise(resolve=>{
    let finished=false, alternative=false,failures=0;
    function finish(rows){
      if(finished)return;
      finished=true;clearTimeout(timer);clearTimeout(deadline);
      resolve(rows);
      controller.abort();
    }
    function failed(){
      if(finished)return;
      if(++failures===2)finish(null);
      else startFallback();
    }
    function startFallback(){
      if(finished||alternative)return;
      alternative=true;
      get('https://connect.1iron.ru/mini-catalog').then(finish,failed);
    }
    const timer=setTimeout(startFallback,delay);
    const deadline=setTimeout(()=>finish(null),limit);
    get(base).then(finish,failed);
  });
}

// Independent WebKit request after an interrupted early fetch. Fixed,
// public GETs only. No auth, checkout, message or user data is sent.
export function readViaXHR(url,{signal}){
  return new Promise((resolve,reject)=>{
    if(signal.aborted)return reject(Error('cancelled'));
    const req=new XMLHttpRequest();
    const abort=()=>req.abort();
    req.open('GET',url,true);
    req.withCredentials=false;
    req.responseType='json';
    req.onload=()=>resolve({ok:req.status===200,json:async()=>req.response});
    req.onerror=req.ontimeout=req.onabort=()=>reject(Error('unavailable'));
    req.onloadend=()=>signal.removeEventListener('abort',abort);
    signal.addEventListener('abort',abort,{once:true});
    req.send();
  });
}

export async function recoverPart(used,first,retry=readViaXHR,delay=400){
  const rows=await first.catch(()=>null);
  if(rows!==null)return rows;
  await new Promise(resolve=>setTimeout(resolve,delay));
  return fetchPart(used,retry,250,4500);
}
