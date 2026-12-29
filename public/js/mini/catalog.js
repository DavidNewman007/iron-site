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
  return c.name.map((name,i)=>{
    const row=Object.fromEntries(fields.map(k=>[k,c[k][i]]));
    if(!name||!Number.isFinite(row.price)||row.price<=0||typeof row.stock!=='boolean'||
        !['name','country','warehouse','category','eta','warranty'].every(k=>typeof row[k]==='string'))throw Error('item');
    return {...row,used:false};
  });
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
export async function fetchPart(used,transport=fetch,delay=750){
  const suffix=used?'?used=1':'?part=new';
  const controller=new AbortController();
  const options={credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal};
  async function get(endpoint){
    const res=await transport(endpoint+suffix,options);
    if(!res.ok)throw Error('catalog unavailable');
    const data=await res.json();
    if(!used)return decodeNew(data);
    if(!data?.ok||!data.usedOk||!Array.isArray(data.rows))throw Error('used');
    return data.rows.filter(i=>i.used===true);
  }
  let timer,launch;
  const startFallback=new Promise(resolve=>{
    launch=resolve;
    timer=setTimeout(resolve,delay);
  });
  const primary=get(base);
  primary.catch(launch);
  const fallback=startFallback.then(()=>get('https://connect.1iron.ru/mini-catalog'));
  const deadline=setTimeout(()=>controller.abort(),8500);
  try{
    return await Promise.any([primary,fallback]);
  }catch{return null}
  finally{
    clearTimeout(timer);
    clearTimeout(deadline);
    controller.abort();
  }
}
