// Look up by exact R2 key, never by title or model.
export function usedPhotos(item,index){
  if(!Array.isArray(item.photos)||!/^[A-Za-z0-9_-]{1,64}$/.test(item.usedId))return [];
  const files=[];
  for(const key of new Set(item.photos)){
    if(typeof key!=='string'||!/.(?:png|webp|jpe?g)$/i.test(key)||!key.startsWith('used/'+item.usedId+'/')||
      /[\\%?#:\x00-\x1f]/.test(key)||key.split('/').some(s=>!s||s==='.'||s==='..'))continue;
    const original='https://channel-bot.4489530.workers.dev/r2/'+key.split('/').map(encodeURIComponent).join('/');
    const [large,small]=Array.isArray(index[key])?index[key]:[];
    const local=hash=>/^[a-f0-9]{24}$/.test(hash)?'/assets/mini/used/'+hash+'.webp':null;
    files.push({gallery:[local(large),original].filter(Boolean),
      cover:[local(small),local(large),original].filter(Boolean)});
  }
  return files;
}

// Switch only on error. Use each source once, even when two images have the same content.
export function loadPhoto(im,sources,unavailable){
  const urls=[...new Set(sources)];
  let n=0;
  im.onerror=()=>{
    if(n<urls.length){im.src=urls[n++];return}
    im.onerror=null;
    unavailable();
  };
  im.src=urls[n++];
}
