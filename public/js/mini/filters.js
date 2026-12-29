import '../catalog-search.js?v=2812a';
const priceFormat = new Intl.NumberFormat('ru-RU');
const search=globalThis.createIronCatalogSearch(globalThis.IRON_SEARCH_DICT);
const index=new WeakMap();

function searchEntry(item){
  if(!index.has(item)){
    const info=[item.category,item.details,item.condition,item.kit,
      ...(item.specs||[]).map(spec=>spec.key+' '+spec.value)].filter(Boolean).join(' ');
    index.set(item,{searchText:search.buildSearchText(item.name,item.country,info,item.warranty)});
  }
  return index.get(item);
}

function hasPrice(price) {
  return Number.isFinite(price) && price > 0;
}

export function filterItems(rows, view) {
  const { query = '', filter = 'all', category = 'all', sort = 'default' } = view ?? {};
  const plan=search.prepareQueryPlan(query);

  const traits=Object.entries(view?.traits || {}).filter(([,value])=>value);
  const filtered = [];
  for (const item of rows) {
    if (filter === 'new' && item.used === true) continue;
    if (filter === 'used' && item.used !== true) continue;
    if ((filter === 'stock' || view?.inStock) && item.stock !== true) continue;
    if (view?.budget && (!hasPrice(item.price) || item.price > view.budget)) continue;
    if (traits.some(([id,value])=>item._shopTraits?.[id] !== value)) continue;
    if (category !== 'all' && item.category !== category) continue;
    if (!plan.matchAll && !search.matchesSearch(searchEntry(item),plan)) continue;
    filtered.push(item);
  }

  if (sort !== 'asc' && sort !== 'desc') return filtered;

  const direction = sort === 'asc' ? 1 : -1;
  return filtered
    .map((item, index) => ({ item, index, price: hasPrice(item.price) ? item.price : null }))
    .sort((a, b) => {
      if (a.price === null || b.price === null) {
        if (a.price === null && b.price === null) return a.index - b.index;
        return a.price === null ? 1 : -1;
      }
      if (a.price !== b.price) return (a.price - b.price) * direction;
      return a.index - b.index;
    })
    .map((entry) => entry.item);
}

export function money(rubles) {
  if (typeof rubles !== 'number' || !Number.isFinite(rubles) || rubles <= 0) {
    return 'Уточнить цену';
  }
  return `${priceFormat.format(rubles)} ₽`;
}
