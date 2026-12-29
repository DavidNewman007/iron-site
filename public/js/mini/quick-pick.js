import {productTraits} from './product-traits.js?v=2912shop1';

const priority = ['iphone','samsung','xiaomi','ipad','macbook','watch','airpods','dyson',
  'gadgets','audio','gaming','accessories'];
const labels = {watch:'Watch', gaming:'Игры', galaxy_watch:'Galaxy Watch'};
const fields = ['series','model','line','storage','size','sim','kind','device','brand','color'];
const ceilings = [30000,60000,100000,150000];

export function prepareProduct(row) {
  const raw = row.category || '';
  // Some supplier sections bundle accessories with phones and tablets.
  const accessory = (raw==='samsung' && /\bAirTag|СЗУ Apple/i.test(row.name)) ||
    (raw==='ipad' && /\bPencil\b/i.test(row.name));
  const family = accessory ? 'accessories' : raw.startsWith('iphone') ? 'iphone' :
    raw === 'gadget' ? 'gadgets' : raw;
  const registry = globalThis.IRON_SHOP_FILTERS?.[family];
  const item = {...row, family, category:registry?.label || 'Другое'};
  item._shopTraits = productTraits(item, registry);
  return item;
}

export function categoriesFor(rows) {
  const list = new Map();
  for (const {family,category} of rows) list.set(category, family);
  const rank = k => priority.includes(k) ? priority.indexOf(k) : priority.length;
  return [...list].sort((a,b)=>rank(a[1])-rank(b[1]))
    .map(([name,key])=>[name, labels[key] || name]);
}

function display(registry, id, value) {
  const label = registry.formatValue(id,value);
  if (id === 'series' && registry.label === 'Apple Watch') {
    return label.replace(/^s(\d+)$/i,'Series $1').replace(/^ultra(\d+)$/i,'Ultra $1');
  }
  return id === 'series' || id === 'line' ? label.replace(/^(?:iPhone|Samsung|MacBook) /,'') : label;
}

// Rows already match the current search and all active choices. Never suggest
// a dead end. A single option still matters if some rows lack that attribute.
export function optionsFor(rows, view, pendingPrices=false) {
  const groups = [];
  if (view.category && view.category !== 'all' && rows.length) {
    const registry = globalThis.IRON_SHOP_FILTERS?.[rows[0].family];
    const rank = f => fields.includes(f.id) ? fields.indexOf(f.id) : fields.length;
    for (const {id,label} of [...(registry?.facets || [])].sort((a,b)=>rank(a)-rank(b))) {
      if (view.traits?.[id]) continue;
      const values = new Set(rows.map(i=>i._shopTraits[id]));
      if (values.size < 2) continue;
      const sorted = registry.collectOptions(rows,id,{});
      // Some website families need both a model AND capacity for their wizard.
      // Keep other known values available even on incompletely described items.
      const options = [...new Set([...sorted,...values])].filter(v=>v && values.has(v))
        .map(v=>[v,display(registry,id,v)]);
      if (options.length) groups.push({id,label:id==='series'?'Модель':label,options});
    }
  }
  if (!view.budget) {
    const prices=rows.map(i=>i.price).filter(p=>Number.isFinite(p)&&p>0);
    const options=ceilings.filter(n=>pendingPrices||prices.some(p=>p<=n)&&prices.some(p=>p>n))
      .map(n=>[n,'до '+n/1000+' тыс.']);
    if(options.length) groups.push({id:'budget',label:'Цена, ₽',options});
  }
  return groups;
}

export function selected(view) {
  const active = [];
  if (view.category && view.category !== 'all') {
    active.push(['category',view.category]);
    const registry = globalThis.IRON_SHOP_FILTERS?.[view.family];
    if (registry) for (const [id,value] of Object.entries(view.traits || {})) {
      active.push([id,display(registry,id,value)]);
    }
  }
  if(view.budget) active.push(['budget','до '+view.budget/1000+' тыс. ₽']);
  return active;
}
