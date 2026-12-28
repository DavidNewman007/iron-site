import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window=globalThis;
await import('../../public/js/search-dictionary.js');
const {filterItems,money}=await import('../../public/js/mini/filters.js');

const view = (overrides = {}) => ({
  query: '',
  filter: 'all',
  category: 'all',
  sort: 'default',
  ...overrides,
});

const names = (rows) => rows.map((row) => row.name);

test('filter all возвращает все карточки, не меняя исходный массив', () => {
  const rows = [
    { name: 'a', category: 'X' },
    { name: 'b', category: 'Y' },
  ];
  const result = filterItems(rows, view());
  assert.deepEqual(result, rows);
  assert.notEqual(result, rows);
});

test('filter new/used/all и stock строго true', () => {
  const rows = [
    { name: 'новый', category: 'X', used: false, stock: true },
    { name: 'б/у', category: 'X', used: true, stock: true },
    { name: 'без пометки', category: 'X', stock: false },
    { name: 'truthy stock', category: 'X', stock: 1 },
    { name: 'строка stock', category: 'X', stock: 'true' },
  ];
  assert.deepEqual(names(filterItems(rows, view({ filter: 'new' }))), [
    'новый',
    'без пометки',
    'truthy stock',
    'строка stock',
  ]);
  assert.deepEqual(names(filterItems(rows, view({ filter: 'used' }))), ['б/у']);
  assert.deepEqual(names(filterItems(rows, view({ filter: 'stock' }))), ['новый', 'б/у']);
  assert.deepEqual(names(filterItems(rows, view({ filter: 'all' }))), names(rows));
});

test('category: точное совпадение или all', () => {
  const rows = [
    { name: 'a', category: 'Смартфоны' },
    { name: 'b', category: 'Ноутбуки' },
    { name: 'c', category: 'смартфоны' },
  ];
  assert.deepEqual(names(filterItems(rows, view({ category: 'Смартфоны' }))), ['a']);
  assert.deepEqual(names(filterItems(rows, view({ category: 'Ноутбуки' }))), ['b']);
  assert.equal(filterItems(rows, view({ category: 'all' })).length, 3);
});

test('sort asc/desc: пустые и нулевые цены всегда последние', () => {
  const rows = [
    { name: 'no-price', category: 'X' },
    { name: 'cheap', category: 'X', price: 100 },
    { name: 'zero', category: 'X', price: 0 },
    { name: 'expensive', category: 'X', price: 900 },
    { name: 'mid', category: 'X', price: 500 },
  ];
  assert.deepEqual(names(filterItems(rows, view({ sort: 'asc' }))), [
    'cheap',
    'mid',
    'expensive',
    'no-price',
    'zero',
  ]);
  assert.deepEqual(names(filterItems(rows, view({ sort: 'desc' }))), [
    'expensive',
    'mid',
    'cheap',
    'no-price',
    'zero',
  ]);
});

test('sort: стабильный порядок при равных ценах в обе стороны', () => {
  const rows = [
    { name: 'b1', category: 'X', price: 100 },
    { name: 'a', category: 'X', price: 50 },
    { name: 'b2', category: 'X', price: 100 },
    { name: 'b3', category: 'X', price: 100 },
  ];
  assert.deepEqual(names(filterItems(rows, view({ sort: 'asc' }))), ['a', 'b1', 'b2', 'b3']);
  assert.deepEqual(names(filterItems(rows, view({ sort: 'desc' }))), ['b1', 'b2', 'b3', 'a']);
});

test('sort default сохраняет исходный порядок после фильтрации', () => {
  const rows = [
    { name: 'c', category: 'X', price: 3 },
    { name: 'a', category: 'X', price: 1 },
    { name: 'b', category: 'Y', price: 2 },
  ];
  assert.deepEqual(names(filterItems(rows, view({ sort: 'default' }))), ['c', 'a', 'b']);
  assert.deepEqual(names(filterItems(rows, view({ sort: 'default', category: 'X' }))), ['c', 'a']);
});

test('входные rows и view не изменяются, сортировка не трогает исходный порядок', () => {
  const rows = [
    { name: 'b', category: 'X', price: 200 },
    { name: 'a', category: 'X', price: 100 },
    { name: 'c', category: 'X' },
  ];
  const rowsSnapshot = structuredClone(rows);
  const v = view({ sort: 'desc', query: 'a b', filter: 'new' });
  const vSnapshot = structuredClone(v);
  rows.forEach(Object.freeze);
  Object.freeze(rows);
  Object.freeze(v);
  const result = filterItems(rows, v);
  assert.deepEqual(rows, rowsSnapshot);
  assert.deepEqual(v, vSnapshot);
  assert.deepEqual(names(result), []);
  assert.deepEqual(names(filterItems(rows, view({ sort: 'asc' }))), ['a', 'b', 'c']);
  assert.deepEqual(names(rows), ['b', 'a', 'c']);
});

test('поиск требует все слова одновременно и ищет по name+category+country+details', () => {
  const rows = [
    { name: 'iPhone 13', category: 'Смартфоны', country: 'США', details: 'Синий корпус' },
    { name: 'iPhone 12', category: 'Смартфоны', country: 'США', details: 'Белый корпус' },
  ];
  assert.deepEqual(names(filterItems(rows, view({ query: 'iphone синий' }))), ['iPhone 13']);
  assert.deepEqual(names(filterItems(rows, view({ query: 'смартфоны сша белый' }))), ['iPhone 12']);
  assert.deepEqual(names(filterItems(rows, view({ query: 'сша' }))), ['iPhone 13', 'iPhone 12']);
  assert.deepEqual(filterItems(rows, view({ query: 'iphone планшет' })), []);
});

test('поиск без регистра, ё считается как е', () => {
  const rows = [{ name: 'Ёлка новогодняя', category: 'Декор', details: 'Зелёная' }];
  assert.equal(filterItems(rows, view({ query: 'ЕЛКА ЗЕЛЕНАЯ' })).length, 1);
  assert.equal(filterItems(rows, view({ query: 'елка зеленая' })).length, 1);
  assert.equal(filterItems(rows, view({ query: 'зелёная' })).length, 1);
});

test('русские и английские названия брендов эквивалентны в обе стороны', () => {
  const pairs = [
    ['Айфон 13', 'iphone'],
    ['iPhone 13', 'айфон'],
    ['Айпад Pro', 'ipad'],
    ['iPad Pro', 'айпад'],
    ['Макбук Air', 'macbook'],
    ['MacBook Air', 'макбук'],
    ['Эйрподс Pro', 'airpods'],
    ['AirPods Pro', 'эйрподс'],
    ['Самсунг S23', 'samsung'],
    ['Samsung S23', 'самсунг'],
  ];
  for (const [name, query] of pairs) {
    const rows = [{ name, category: 'Техника' }];
    assert.equal(filterItems(rows, view({ query })).length, 1, `${name} ~ ${query}`);
  }
});

test('128 гб и 128GB эквивалентны, включая слитное написание и регистр', () => {
  const rows = [
    { name: 'iPhone 128GB', category: 'Смартфоны' },
    { name: 'Айфон 128 гб', category: 'Смартфоны' },
    { name: 'Айфон 128 ГБ', category: 'Смартфоны' },
    { name: 'iPhone 256GB', category: 'Смартфоны' },
  ];
  assert.equal(filterItems(rows, view({ query: '128 гб' })).length, 3);
  assert.equal(filterItems(rows, view({ query: '128GB' })).length, 3);
  assert.equal(filterItems(rows, view({ query: '128 gb' })).length, 3);
  assert.equal(filterItems(rows, view({ query: 'айфон 128гб' })).length, 3);
  assert.deepEqual(names(filterItems(rows, view({ query: '256gb' }))), ['iPhone 256GB']);
});

test('пользовательский текст не считается регулярным выражением', () => {
  const rows = [
    { name: 'iPhone (128GB)', category: 'Смартфоны' },
    { name: 'Кабель a+b', category: 'Аксессуары' },
  ];
  assert.deepEqual(names(filterItems(rows, view({ query: '(128gb)' }))), ['iPhone (128GB)']);
  assert.deepEqual(names(filterItems(rows, view({ query: 'a+b' }))), ['Кабель a+b']);
  assert.deepEqual(filterItems(rows, view({ query: '.*' })), []);
  assert.deepEqual(filterItems(rows, view({ query: '[' })), []);
  assert.deepEqual(filterItems(rows, view({ query: 'iphone|кабель' })), []);
});

test('пустой запрос и пробелы не фильтруют', () => {
  const rows = [
    { name: 'a', category: 'X' },
    { name: 'b', category: 'Y' },
  ];
  assert.equal(filterItems(rows, view({ query: '' })).length, 2);
  assert.equal(filterItems(rows, view({ query: '   ' })).length, 2);
});

test('query, filter, category и sort работают вместе', () => {
  const rows = [
    { name: 'iPhone 13 128GB', category: 'Смартфоны', price: 55000, used: false, stock: true },
    { name: 'Айфон 12 128 гб', category: 'Смартфоны', price: 40000, used: true, stock: true },
    { name: 'iPhone 14 128GB', category: 'Смартфоны', price: 65000, used: false, stock: true },
    { name: 'MacBook 128GB', category: 'Ноутбуки', price: 90000, used: false, stock: true },
  ];
  const result = filterItems(
    rows,
    view({ query: 'айфон 128гб', filter: 'new', category: 'Смартфоны', sort: 'asc' }),
  );
  assert.deepEqual(names(result), ['iPhone 13 128GB', 'iPhone 14 128GB']);
});

test('пустой массив строк даёт пустой результат', () => {
  assert.deepEqual(filterItems([], view({ query: 'x', sort: 'asc' })), []);
});

test('money форматирует конечные положительные числа через ru-RU и ₽', () => {
  assert.equal(money(5), '5 ₽');
  assert.equal(money(12990), '12\u00A0990 ₽');
  assert.equal(money(1000000), '1\u00A0000\u00A0000 ₽');
  assert.equal(money(1299.5), '1\u00A0299,5 ₽');
});

test('money для нуля, отрицательных, неконечных и нечисловых значений — Уточнить цену', () => {
  for (const value of [0, -1, NaN, Infinity, -Infinity, undefined, null, '100', {}, true]) {
    assert.equal(money(value), 'Уточнить цену', String(value));
  }
});

test('словарь с сайта учитывает все слова, цвет, память, состояние и транслит',()=>{
  const models=[
    {name:'iPhone 17 Pro Max 256GB Deep Blue',used:true,specs:[{key:'Комплект',value:'Коробка'}]},
    {name:'iPhone 17 Pro Max 512 ГБ Black'},
    {name:'iPhone 17 256GB Blue'},
    {name:'Galaxy S25 Ultra Samsung Silver'},
    {name:'Xiaomi Redmi Note 14'},
    {name:'AirPods Pro 3'},
    {name:'Dyson Airwrap'},
    {name:'Чехол прозрачный'}
  ];
  const cases=[['айфон17 промакс 256 гб синий',0],['айфон 17 про макс 512гб чёрный',1],
    ['самсунг галакси с25 ультра',3],['сяоми редми',4],['эйр подс про 3',5],
    ['дайсон',6],['chehol',7],['айфон коробка',0],['ayfon 17 pro 512gb',1]];
  for(const [query,n] of cases)assert.deepEqual(filterItems(models,view({query})),[models[n]],query);
  assert.deepEqual(filterItems(models,view({query:'iphone pro 1024 гб'})),[]);
  assert.deepEqual(filterItems(models,view({query:'айфон чёрный',filter:'used'})),[]);
});

test('для магазинов сайта и мини-приложения загружается одна и та же версия словаря',async()=>{
  const {readFileSync}=await import('node:fs');
  const pages=['magazin.html','en/shop.html','mini.html'].map(path=>readFileSync(new URL('../../public/'+path,import.meta.url),'utf8'));
  const keys=pages.map(html=>html.match(/search-dictionary\.js\?v=[^"]+/)[0]);
  assert.equal(new Set(keys).size,1);
  for(const page of pages.slice(0,2))assert.ok(page.indexOf('catalog-search.js')>0&&page.indexOf('catalog-search.js')<page.indexOf('js/prices.js'));
});
