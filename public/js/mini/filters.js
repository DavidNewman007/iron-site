const priceFormat = new Intl.NumberFormat('ru-RU');

function normalize(value) {
  return String(value ?? '')
    .toLowerCase()
    .replaceAll('ё', 'е')
    .replaceAll('айфон', 'iphone')
    .replaceAll('айпад', 'ipad')
    .replaceAll('макбук', 'macbook')
    .replaceAll('эйрподс', 'airpods')
    .replaceAll('самсунг', 'samsung')
    .replaceAll('гб', 'gb')
    .replace(/(\d+)\s*gb/g, '$1gb');
}

function hasPrice(price) {
  return Number.isFinite(price) && price > 0;
}

export function filterItems(rows, view) {
  const { query = '', filter = 'all', category = 'all', sort = 'default' } = view ?? {};
  // Нормализуем запрос целиком до разбиения на слова: «128 гб» должно стать одним токеном «128gb».
  const words = normalize(query).trim().split(/\s+/).filter(Boolean);

  const filtered = [];
  for (const item of rows) {
    if (filter === 'new' && item.used === true) continue;
    if (filter === 'used' && item.used !== true) continue;
    if (filter === 'stock' && item.stock !== true) continue;
    if (category !== 'all' && item.category !== category) continue;
    if (words.length > 0) {
      const haystack = normalize(
        [item.name, item.category, item.country, item.details].filter(Boolean).join(' '),
      );
      if (!words.every((word) => haystack.includes(word))) continue;
    }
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
