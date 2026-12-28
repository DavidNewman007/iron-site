// One dictionary and one query plan for the storefront and the mini-app.
(function (root) {
  'use strict';
  const alphabet = {
    а:'a', б:'b', в:'v', г:'g', д:'d', е:'e', ж:'zh', з:'z', и:'i', й:'y',
    к:'k', л:'l', м:'m', н:'n', о:'o', п:'p', р:'r', с:'s', т:'t', у:'u',
    ф:'f', х:'h', ц:'ts', ч:'ch', ш:'sh', щ:'sch', ъ:'', ы:'y', ь:'', э:'e', ю:'yu', я:'ya'
  };
  const latin = s => s.replace(/[а-я]/g,c=>alphabet[c] ?? c);
  const normalize = s => String(s ?? '').toLowerCase().replace(/ё/g,'е')
    .replace(/[^a-zа-я0-9+]+/g,' ')
    .replace(/(\d+)\s*(гб|gb|гигабайт[аов]*)(?=\s|$)/g,'$1gb')
    .replace(/(\d+)\s*(тб|tb|терабайт[аов]*)(?=\s|$)/g,'$1tb')
    .replace(/(айфон|iphone|айпад|ipad|самсунг|галакси|airpods|эйрподс)(?=\d)/g,'$1 ')
    .replace(/(\d)(?=про|pro|макс|max|ультра|ultra)/g,'$1 ')
    .replace(/(про|pro)(макс|max)/g,'$1 $2')
    .replace(/(^| )с(\d{2})(?= |$)/g,'$1s$2')
    .replace(/(^| )эс\s*(\d{2})(?= |$)/g,'$1s$2')
    .replace(/\s+/g,' ').trim();
  const compact = s => s.replace(/ /g,'');
  const extra = {
    xiaomi:['сяоми','ксиаоми','ксяоми'], huawei:['хуавей','хуавэй'],
    honor:['хонор'], redmi:['редми'], poco:['поко'], apple:['эпл','эппл','апл'],
    airpods:['эйр подс','аирподз','эйрподз','аирподсы'], ipad:['айпад','айпэд'],
    iphone:['айфон','айфоны','ифон'], macbook:['макбук','мак бук'], samsung:['самсунг'],
    ultra:['ультра'], plus:['плюс'], galaxy:['гэлакси','галакси'], pixel:['пиксель'],
    pro:['про'],max:['макс'], watch:['вотч','часы','ватч'],black:['черная','черное'],orange:['оранжевый','оранж'],
    playstation:['плейстейшн','плейстейшен','плей стейшен'], nintendo:['нинтендо']
  };

  root.createIronCatalogSearch = function (dictionary = {}, i18n = {}) {
    const groups = new Map(), aliases = new Map();
    for (const [en, variants] of [...Object.entries(dictionary.translit || {}),
        ...(dictionary.translate || []), ...Object.entries(extra)]) {
      const key = normalize(en);
      if (!key) continue;
      if (!groups.has(key)) groups.set(key,new Set());
      const set = groups.get(key);
      for (const variant of [key,...variants]) {
        const word=normalize(variant);
        if (!word) continue;
        for (const v of [word,latin(word)]) {
          if (v.length<2) continue;
          set.add(v);
          if (v.includes(' ')) set.add(compact(v));
        }
      }
    }
    for (const set of groups.values()) for (const form of set) {
      if (!aliases.has(form)) aliases.set(form,new Set());
      for (const v of set) aliases.get(form).add(v);
    }

    function buildSearchText(name,country,section,warranty) {
      const base = [name,country,section,warranty];
      if (i18n.isEn) base.push(i18n.productName(name),i18n.country(country));
      const text = normalize(base.filter(Boolean).join(' '));
      return [text,latin(text)].join(' ');
    }
    let previous, cached;
    function prepareQueryPlan(query) {
      const raw=String(query??'').trim();
      if(raw===previous)return cached;
      const terms=normalize(raw).split(' ').filter(Boolean);
      const needles=[];
      for(let n=0;n<terms.length;n++){
        let token=terms[n];
        // Join known multiword forms only. An alias for one word must never
        // discard the model, capacity or colour further down the query.
        for(let size=Math.min(3,terms.length-n);size>1;size--){
          const phrase=terms.slice(n,n+size).join(' ');
          if(aliases.has(phrase)&&!['apple watch','эпл вотч'].includes(phrase)){
            token=phrase;n+=size-1;break;
          }
        }
        const variants=new Set([token,latin(token),...(aliases.get(token)||[])]);
        if(token.length>=3 && !aliases.has(token) && /^[а-я]+$/.test(token)){
          for(const [form,set] of aliases) if(form.startsWith(token)&&!form.includes(' '))
            for(const variant of set) variants.add(variant);
        }
        if (token.length>3 && /[ыи]$/.test(token))
          for (const v of aliases.get(token.slice(0,-1))||[]) variants.add(v);
        needles.push([...variants].filter(Boolean));
      }
      previous=raw;
      cached={matchAll:!raw,needles};
      return cached;
    }
    function matchesSearch(product,plan) {
      if(!plan||plan.matchAll)return true;
      const hay=product.searchText;
      return Boolean(hay && plan.needles.length && plan.needles.every(group=>group.some(variant=>hay.includes(variant))));
    }
    return Object.freeze({buildSearchText,prepareQueryPlan,matchesSearch});
  };
})(globalThis);
