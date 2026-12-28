// Build only the Pages artifact. Inventory, order and prices always come from /mini-catalog.
const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash}=require('node:crypto');
const allowed=/^used\/[A-Za-z0-9_-]{1,64}\/[A-Za-z0-9_-]{1,80}\.(?:jpe?g|webp|png)$/i;
const catalog='https://order-bot.4489530.workers.dev/mini-catalog?used=1';
const media='https://channel-bot.4489530.workers.dev/r2/';
function photos(rows){
  const first=new Set(),rest=new Set();
  for(const item of rows){
    if(item?.used!==true||!Array.isArray(item.photos))continue;
    const valid=item.photos.filter(k=>typeof k==='string'&&allowed.test(k)&&k.split('/')[1]===item.usedId);
    if(valid.length)first.add(valid[0]);
    valid.slice(1,24).forEach(k=>rest.add(k));
  }
  return [...new Set([...first,...rest])].slice(0,240).map(key=>({key,cover:first.has(key)}));
}
async function read(url,limit,timeout){
  const response=await fetch(url,{headers:{Origin:'https://1iron.ru'},signal:AbortSignal.timeout(timeout),redirect:'error'});
  if(!response.ok||Number(response.headers.get('content-length'))>limit)throw Error('HTTP '+response.status);
  const chunks=[];let total=0;
  for await(const part of response.body){
    total+=part.length;
    if(total>limit)throw Error('size');
    chunks.push(part);
  }
  return Buffer.concat(chunks);
}
async function build(web){
  const sharp=require('sharp');
  const data=JSON.parse(await read(catalog,2_000_000,10000));
  if(!data.ok||!data.usedOk||!Array.isArray(data.rows))throw Error('catalog unavailable');
  const jobs=photos(data.rows),index={},dir=path.join(web,'assets/mini/used');
  await fs.mkdir(dir,{recursive:true});
  const stop=Date.now()+45000;
  let next=0,bytes=0,covers=0,coverBytes=0;
  async function worker(){
    while(next<jobs.length&&Date.now()<stop&&bytes<12*1024*1024){
      const {key,cover}=jobs[next++];
      try{
        const raw=await read(media+key,6*1024*1024,6500);
        const source=sharp(raw,{limitInputPixels:24000000});
        if(!['jpeg','webp','png'].includes((await source.metadata()).format))continue;
        const encode=async(size,quality)=>{
          const buf=await source.clone().rotate().resize(size,size,{fit:'inside',withoutEnlargement:true}).webp({quality}).toBuffer();
          const name=createHash('sha256').update(buf).digest('hex').slice(0,24);
          await fs.writeFile(path.join(dir,name+'.webp'),buf);
          bytes+=buf.length;
          if(size===440)coverBytes+=buf.length;
          return name;
        };
        const full=await encode(800,79);
        index[key]=[full];
        if(cover){index[key].push(await encode(440,72));covers++}
      }catch{console.warn('Missing preview, using original for',key)}
    }
  }
  await Promise.all(Array.from({length:5},worker));
  const htmlFile=path.join(web,'mini.html'),html=await fs.readFile(htmlFile,'utf8');
  const tag='<script type="application/json" id="usedPhotos">{}</script>';
  if(!html.includes(tag))throw Error('expected clean mini.html');
  await fs.writeFile(htmlFile,html.replace(tag,tag.replace('{}',JSON.stringify(index))));
  console.log('Used photos',JSON.stringify({requested:jobs.length,ready:Object.keys(index).length,covers,bytes,coverBytes}));
}
module.exports={photos};
if(require.main===module)build(process.argv[2]||'public').catch(e=>{console.error('Using original photos:',e.message);process.exitCode=1});
