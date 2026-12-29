(() => {
  'use strict';
  const $ = id=>document.getElementById(id);
  const id = new URLSearchParams(location.search).get('id') || '';
  const model=window.IronUsedModel;
  let product, lastChecked=0, pending=false, galleryLoaded=false;
  function readCart(){
    const saved=JSON.parse(localStorage.getItem('iron_cart')||'[]');
    return Array.isArray(saved)?saved:Array.isArray(saved?.items)?saved.items:[];
  }
  function warn(text){$('status').hidden=false;$('status').textContent=text}
  function update(){
    if(!product)return;
    const cart=readCart();
    const added=cart.some(item=>item?.id===product.id);
    $('choose').textContent=added?'✓ В корзине':product.price?'+ Выбрать':'Уточнить цену';
    $('choose').classList.toggle('is-active',added);
    $('goCart').hidden=!added;
    $('basket').textContent='Корзина · '+cart.reduce((n,x)=>n+(Number(x?.orderQty)||1),0);
  }
  function publicOffer(p){
    $('used-offer')?.remove();
    if (!p) return;
    const url='https://1iron.ru/used.html?id='+encodeURIComponent(id);
    const link=$('used-canonical')||document.createElement('link');
    link.id='used-canonical';link.rel='canonical';link.href=url;
    document.head.append(link);
    const description=[p.name,p.condition,p.details].filter(Boolean).join(' · ');
    document.querySelector('meta[name="description"]').content=description.slice(0,200);
    if (!p.price) return;
    const script=document.createElement('script');
    script.type='application/ld+json';script.id='used-offer';
    script.textContent=JSON.stringify({'@context':'https://schema.org','@type':'Product',
      name:p.name,url,description,image:p.images.length?p.images:undefined,
      offers:{'@type':'Offer',price:p.price,priceCurrency:'RUB',url,
        availability:'https://schema.org/InStock',itemCondition:'https://schema.org/UsedCondition',
        seller:{'@type':'Organization','@id':'https://1iron.ru/#business',name:'IRON SERVICE'}}});
    document.head.append(script);
  }
  function unavailable(){
    publicOffer(null);
    if (!$('used-noindex')) {
      const tag=document.createElement('meta');
      tag.id='used-noindex';tag.name='robots';tag.content='noindex, follow';document.head.append(tag);
    }
  }
  function details(p){
    document.querySelector('.detail-wrap').dataset.priceState='ready';
    $('title').textContent=p.name;
    document.title=p.name+' · Б/у в Сочи · IRON SERVICE';
    $('price').textContent=p.priceLabel;$('cash').hidden=!p.price;
    $('description').textContent=p.details;
    $('chat').href='https://t.me/IRON_SERVICE_ORDER_bot?start=u_'+id;
    $('max').href='https://max.ru/id231708534609_bot?start=u_'+id;
    const rows=[['Состояние',p.condition],['Комплект',p.kit],['Гарантия',p.warranty],...p.specs.map(x=>[x.key,x.value])];
    const seen=new Set();$('specs').replaceChildren();
    for(const [k,v] of rows){
      const fingerprint=k.toLowerCase()+' '+v.toLowerCase();
      if(!v||seen.has(fingerprint))continue;
      seen.add(fingerprint);
      const tr=document.createElement('tr');
      for(const field of [k,v]){const td=document.createElement('td');td.textContent=field;tr.append(td)}
      $('specs').append(tr);
    }
    $('specs').closest('section').querySelector('h2').textContent=seen.size?'Характеристики':'Описание';
    $('gallery').hidden=!p.images.length;
    document.querySelector('.meta-note').hidden=!p.images.length;
    if(p.images.length&&!galleryLoaded){
      galleryLoaded=true;window.IMAGES=p.images;
      $('mainImg').alt=$('lbImg').alt=p.name;
      $('mainImg').src=p.cover;
      for(const [index,url] of p.images.entries()){
        const b=document.createElement('button');b.type='button';b.className='thumb';b.dataset.idx=index;
        b.setAttribute('aria-label','Фото '+(index+1));
        const img=new Image();img.src=url;img.alt='';b.append(img);$('thumbs').append(b);
      }
      $('galleryPrev').hidden=$('galleryNext').hidden=p.images.length===1;
      const script=document.createElement('script');script.src='/js/hybrid-gallery.js';document.head.append(script);
    }
    $('share').hidden=false;$('product').hidden=false;
    try{update()}catch{warn('Разрешите хранение корзины в браузере или откройте товар в чате.')}
  }
  async function load(adding=false){
    if(pending)return false;
    pending=true;$('choose').disabled=true;$('retry').hidden=true;
    try{
      const data=await model.fetchRows();
      const p=data.find(x=>x.бу===id);
      lastChecked=Date.now();
      if(!p){
        unavailable();product=null;$('product').hidden=true;$('share').hidden=true;
        warn('Этот экземпляр больше не в продаже. Посмотрите другие устройства в магазине.');
        return false;
      }
      const changed=product&&p.price!==product.price;
      if(galleryLoaded&&(!product||JSON.stringify(p.images)!==JSON.stringify(product.images))){
        location.reload();return false;
      }
      product=p;$('status').hidden=true;details(p);
      $('used-noindex')?.remove();publicOffer(p);
      if(changed&&adding){warn('Цена изменилась. Проверьте сумму и подтвердите выбор ещё раз.');return false}
      return true;
    } catch{
      publicOffer(null);$('retry').hidden=false;warn('Не удалось проверить наличие. Попробуйте ещё раз.');return false;
    } finally {pending=false;$('choose').disabled=false}
  }
  $('choose').onclick=async()=>{
    if(!product||pending)return;
    if(!product.price){location.assign($('chat').href);return}
    try{
      if(readCart().some(x=>x?.id===product.id)){location.assign('/magazin.html#cart');return}
      if(!await load(true))return;
      const line=model.cartLine(product);if(!line)return;
      const items=readCart();
      if(!items.some(x=>x?.id===line.id))items.push(line);
      localStorage.setItem('iron_cart',JSON.stringify(items));update();
    }catch{warn('Не удалось сохранить корзину. Откройте карточку в чате.')}
  };
  $('share').onclick=async()=>{
    const url=location.origin+'/used.html?id='+encodeURIComponent(id);
    try{
      if(navigator.share)await navigator.share({title:document.title,url});
      else {await navigator.clipboard.writeText(url);warn('Ссылка скопирована')}
    }catch(e){if(e.name!=='AbortError')warn('Скопируйте ссылку в адресной строке браузера.')}
  };
  $('retry').onclick=()=>load();
  try{
    const previous=sessionStorage.getItem('iron_shop_last');
    if(previous&&/^\/magazin\.html(?:\?|$)/.test(previous))$('back').href=previous+'#shop-prices';
  }catch{}
  if(!/^[a-zA-Z0-9_-]{1,64}$/.test(id)){unavailable();warn('Проверьте ссылку на товар.');return}
  window.addEventListener('storage',update);
  window.addEventListener('pageshow',e=>{if(e.persisted)load()});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&Date.now()-lastChecked>30000)load()});
  load();
})();
