// Run only against the Pages staging tree after preparing the used photo map.
// The static fallback contains no prices, stock status, used items or session data.
const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash}=require('node:crypto');
const normalize=s=>s.toLowerCase().replaceAll('ё','е').replace(/[^0-9a-zа-я]+/g,' ').trim();
const safeJson=value=>JSON.stringify(value).replaceAll('<','\\u003c');
const hash=code=>"'sha256-"+createHash('sha256').update(code).digest('base64')+"'";
const safePhoto=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]+\.(?:png|webp|jpe?g)$/i.test(s);
function makePreview(data,photos){
  const list=[],seen=new Set(),covers={};
  if(!data?.ok||!data.newOk||!Array.isArray(data.rows))return {list,covers};
  for(const row of data.rows){
    if(row?.used!==false||typeof row.name!=='string'||!row.name||typeof row.category!=='string')continue;
    const key=normalize(row.name);
    if(seen.has(key))continue;
    seen.add(key);
    list.push([row.name.slice(0,200),row.category.slice(0,120)]);
    if(safePhoto(photos[key]))covers[key]=photos[key];
    if(list.length===1600)break;
  }
  return {list,covers};
}
async function loadRetail(){
  const r=await fetch('https://order-bot.4489530.workers.dev/mini-catalog',{
    headers:{Origin:'https://1iron.ru'},signal:AbortSignal.timeout(12000),redirect:'error'});
  if(!r.ok)throw Error('HTTP '+r.status);
  return r.json();
}
async function build(web,out=web,retail){
  const esbuild=require('esbuild'),sharp=require('sharp');
  const read=file=>fs.readFile(path.join(web,file),'utf8');
  const html=await read('mini.html');
  if(!html.includes('id="miniPreview"'))throw Error('Missing mini template');
  const data=retail || await loadRetail().catch(()=>null);
  const {list,covers}=makePreview(data,JSON.parse(await read('assets/mini/photos.json')));
  const thumb=async(file,width)=>'data:image/webp;base64,'+(await sharp(path.join(web,file))
    .resize(width,width,{fit:'inside',withoutEnlargement:true}).webp({quality:72}).toBuffer()).toString('base64');
  const categories=[...new Set((data?.usedOk?data.rows:[]).filter(i=>i.used===true)
    .map(i=>i.category).filter(k=>typeof k==='string'&&/^[a-z0-9_]{1,32}$/.test(k)))];
  const small={},thumbs={};
  const files=[...new Set(Object.values(covers))].slice(0,600);
  const target=path.join(out,'assets/mini/new');
  await fs.mkdir(target,{recursive:true});
  const first=new Set(list.slice(0,6).map(([name])=>covers[normalize(name)]).filter(Boolean));
  let saved=0,original=0,inlineBytes=0;
  // Constrain the number of decoders running concurrently on the Pages runner.
  for(let i=0;i<files.length;i+=6)await Promise.all(files.slice(i,i+6).map(async file=>{
    try{
      const input=path.join(web,'assets/product-images',file);
      const size=(await fs.stat(input)).size;
      const image=sharp(input,{limitInputPixels:24000000}).rotate();
      const buf=await image.resize(328,328,{fit:'inside',withoutEnlargement:true}).webp({quality:76}).toBuffer();
      if(buf.length<size){
        const id=createHash('sha256').update(buf).digest('hex').slice(0,24);
        await fs.writeFile(path.join(target,id+'.webp'),buf);
        thumbs[file]=id;
        saved+=buf.length;original+=size;
      }
      if(first.has(file)){
        const url=await thumb('assets/product-images/'+file,248);
        if(url.length<14000&&inlineBytes+url.length<36000){small[file]=url;inlineBytes+=url.length}
      }
    }catch{} // Keep the original URL when an optional thumbnail is unavailable.
  }));
  const logo=await thumb('assets/logo-icon.png',64);
  const bundle=entry=>esbuild.buildSync({stdin:{contents:entry,resolveDir:path.resolve(web)},bundle:true,
    write:false,platform:'browser',format:'iife',target:'es2022',minify:true,legalComments:'none',charset:'utf8'}).outputFiles[0].text.trim();
  const early=bundle('import "./js/mini/early.js"');
  const main=bundle('import "./js/search-dictionary.js";import "./js/shop-filters.js";import "./js/mini/app.js"');
  if([early,main].some(s=>/<\/script/i.test(s)))throw Error('Invalid script boundary');
  const css=esbuild.transformSync(await read('css/mini.css'),{loader:'css',minify:true}).code;
  const page=html.replace("script-src 'self'",()=>`script-src 'self' ${hash(early)} ${hash(main)}`)
    .replace(/<link rel="stylesheet" href="\/css\/mini.css[^>]*>/,()=>`<script>${early}</script><style>${css}</style>`)
    .replace(/<script [^>]*src="\/js\/[^"]+"><\/script>/g,'')
    .replace('id="miniPreview">{}',()=> 'id="miniPreview">'+safeJson({list,covers,small,thumbs,categories}))
    .replace('src="/assets/logo-icon.png"',()=> 'src="'+logo+'"')
    .replace('</body>',()=>`<script>${main}</script></body>`);
  if(!page.includes(hash(main))||!page.includes(main)||!page.includes(early)||page.includes('src="/js/'))throw Error('Incomplete bundle');
  await fs.mkdir(out,{recursive:true});
  await fs.writeFile(path.join(out,'mini.html.tmp'),page);
  await fs.rename(path.join(out,'mini.html.tmp'),path.join(out,'mini.html'));
  console.log('Mini fast start',JSON.stringify({models:list.length,covers:Object.keys(covers).length,inline:Object.keys(small).length,thumbs:Object.keys(thumbs).length,saved,original,bytes:Buffer.byteLength(page)}));
}
module.exports={build,makePreview,safeJson,hash};
if(require.main===module)build('public',process.argv[2]||'public').catch(e=>{console.error(e.message);process.exitCode=1});
