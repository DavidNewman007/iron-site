import test from 'node:test';
import assert from 'node:assert/strict';
import '../../public/js/mini/used-model.js';

const { mapRows, cartLine } = globalThis.IronUsedModel;
const BASE = 'https://channel-bot.4489530.workers.dev/r2/';

const ROW_KEYS = [
  'id', 'бу', 'used', 'name', 'price', 'priceLabel',
  'category', 'warranty', 'details', 'condition', 'kit',
  'specs', 'images', 'cover', 'country', 'warehouse', 'preorder', 'orderQty'
].sort();

const LINE_KEYS = [
  'id', 'бу', 'used', 'name', 'price', 'priceLabel',
  'orderQty', 'warehouse', 'country', 'preorder'
].sort();

function validRow() {
  return {
    used: true,
    usedId: 'abc-123_X',
    name: 'Стиральная машина Bosch, б/у',
    price: 123456,
    category: 'Стиральные машины',
    warranty: '14 дней',
    details: 'Проверена мастером, работает исправно.',
    photos: ['used/abc/1.jpg', 'used/abc/2.webp'],
    specs: [{ key: 'Загрузка', value: '6 кг' }],
    condition: 'Хорошее',
    kit: 'Машина, шланг'
  };
}

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

test('модуль: экспорт заморожен, mapRows, fetchRows и cartLine', () => {
  assert.equal(Object.isFrozen(globalThis.IronUsedModel), true);
  assert.deepEqual(Object.keys(globalThis.IronUsedModel).sort(), ['cartLine', 'fetchRows', 'mapRows']);
  assert.equal(typeof mapRows, 'function');
  assert.equal(typeof cartLine, 'function');
});

test('mapRows: полный контракт выходной записи', () => {
  const out = mapRows([validRow()]);
  assert.equal(out.length, 1);
  assert.deepEqual(Object.keys(out[0]).sort(), ROW_KEYS);
  assert.deepEqual(out[0], {
    id: 'used-abc-123_X',
    'бу': 'abc-123_X',
    used: true,
    name: 'Стиральная машина Bosch, б/у',
    price: 123456,
    priceLabel: '123\u00a0456 ₽',
    category: 'Стиральные машины',
    warranty: '14 дней',
    details: 'Проверена мастером, работает исправно.',
    condition: 'Хорошее',
    kit: 'Машина, шланг',
    specs: [{ key: 'Загрузка', value: '6 кг' }],
    images: [BASE + 'used/abc/1.jpg', BASE + 'used/abc/2.webp'],
    cover: BASE + 'used/abc/1.jpg',
    country: '',
    warehouse: '',
    preorder: false,
    orderQty: 1
  });
});

test('mapRows: не массив и пустой массив дают []', () => {
  for (const input of [null, undefined, 'rows', 42, {}, []]) {
    assert.deepEqual(mapRows(input), []);
  }
});

test('mapRows: пропускает всё, где used !== true', () => {
  const rows = [false, 'true', 1, undefined, null].map((used, i) => ({
    ...validRow(), used, usedId: 'id' + i
  }));
  const noUsed = validRow();
  delete noUsed.used;
  rows.push(noUsed);
  assert.deepEqual(mapRows(rows), []);
});

test('mapRows: валидация usedId', () => {
  const badIds = ['', 'a'.repeat(65), 'a b', 'кот', 'a/b', 'a.b', 'a:b', 'a%b', 42, null, undefined];
  for (const usedId of badIds) {
    assert.deepEqual(mapRows([{ ...validRow(), usedId }]), [], 'usedId: ' + String(usedId));
  }
  const maxId = 'A'.repeat(64);
  const out = mapRows([{ ...validRow(), usedId: maxId }]);
  assert.equal(out.length, 1);
  assert.equal(out[0].id, 'used-' + maxId);
  assert.equal(out[0]['бу'], maxId);
});

test('mapRows: имя обязательно и очищается от HTML', () => {
  for (const name of [undefined, null, '', '   ', 123, '<b></b>', '<img src=x>']) {
    assert.deepEqual(mapRows([{ ...validRow(), name }]), [], 'name: ' + String(name));
  }
  const out = mapRows([{ ...validRow(), name: '  <b>Холодильник</b> Атлант  ' }]);
  assert.equal(out[0].name, 'Холодильник Атлант');
});

test('mapRows: повторные usedId отбрасываются, остаётся первый', () => {
  const first = { ...validRow(), name: 'Первый' };
  const second = { ...validRow(), name: 'Второй', price: 1 };
  const other = { ...validRow(), usedId: 'other', name: 'Другой' };
  const out = mapRows([first, second, other]);
  assert.equal(out.length, 2);
  assert.equal(out[0].name, 'Первый');
  assert.equal(out[1].id, 'used-other');
});

test('mapRows: приватность — неизвестные поля источника не попадают в выход', () => {
  const row = {
    ...validRow(),
    imei: '356938035643809',
    ownerPhone: '+79001234567',
    secret: 'do-not-leak',
    cost: 500,
    internalNote: 'служебное',
    specs: [{ key: 'Загрузка', value: '6 кг', hidden: 'x' }]
  };
  const out = mapRows([row]);
  assert.deepEqual(Object.keys(out[0]).sort(), ROW_KEYS);
  assert.deepEqual(Object.keys(out[0].specs[0]).sort(), ['key', 'value']);
  const dump = JSON.stringify(out);
  for (const leak of ['imei', 'ownerPhone', 'secret', 'do-not-leak', 'cost', 'internalNote', 'hidden']) {
    assert.equal(dump.includes(leak), false, 'утечка: ' + leak);
  }
});

test('mapRows: цена — только положительное безопасное целое, иначе 0 и «Уточнить цену»', () => {
  const badPrices = [0, -5, 1.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1, '100', null, undefined, {}];
  for (const price of badPrices) {
    const out = mapRows([{ ...validRow(), price }]);
    assert.equal(out[0].price, 0, 'price: ' + String(price));
    assert.equal(out[0].priceLabel, 'Уточнить цену', 'price: ' + String(price));
  }
});

test('mapRows: формат цены ru-RU с неразрывным пробелом и ₽', () => {
  const cases = [
    [1, '1 ₽'],
    [999, '999 ₽'],
    [1000, '1\u00a0000 ₽'],
    [123456, '123\u00a0456 ₽'],
    [1234567, '1\u00a0234\u00a0567 ₽']
  ];
  for (const [price, label] of cases) {
    const out = mapRows([{ ...validRow(), price }]);
    assert.equal(out[0].price, price);
    assert.equal(out[0].priceLabel, label);
  }
  const max = mapRows([{ ...validRow(), price: Number.MAX_SAFE_INTEGER }]);
  assert.equal(max[0].price, Number.MAX_SAFE_INTEGER);
  assert.equal(max[0].priceLabel.endsWith(' ₽'), true);
});

test('mapRows: корректный русский текст сохраняется', () => {
  const row = {
    ...validRow(),
    name: 'Ёлка «Тест» — 6 кг, б/у',
    category: 'Запчасти для стиральных машин',
    warranty: 'Гарантия 14 дней от магазина',
    details: 'Полностью исправна. Торг уместен.',
    condition: 'Отличное, после профилактики',
    kit: 'Машина, шланг, инструкция'
  };
  const out = mapRows([row])[0];
  assert.equal(out.name, row.name);
  assert.equal(out.category, row.category);
  assert.equal(out.warranty, row.warranty);
  assert.equal(out.details, row.details);
  assert.equal(out.condition, row.condition);
  assert.equal(out.kit, row.kit);
});

test('mapRows: строки очищаются от HTML и ограничиваются по длине', () => {
  const out = mapRows([{
    ...validRow(),
    details: '<img src=x onerror=alert(1)>Текст объявления',
    name: 'Х'.repeat(300),
    category: 'К'.repeat(200)
  }])[0];
  assert.equal(out.details, 'Текст объявления');
  assert.equal(out.name.length, 200);
  assert.equal(out.category.length, 80);
});

test('mapRows: images — только безопасные ключи used/, полные адреса R2', () => {
  const hostile = [
    'used/../secret.jpg',
    'used/a/../../x.png',
    'used/a..b.jpg',
    'used//1.jpg',
    'used/a//b.jpg',
    'used/./a.jpg',
    'used/a/',
    'used/',
    'https://evil.example/x.jpg',
    'http://channel-bot.4489530.workers.dev/r2/used/a.jpg',
    '//evil/x.jpg',
    'used/a.jpg?x=1',
    'used/a.jpg#frag',
    'used\\a\\b.jpg',
    'used/%2e%2e/x.jpg',
    'used/a%20b.jpg',
    'used/a.gif',
    'used/a.svg',
    'used/a.jpg.exe',
    'other/a.jpg',
    'used/a:b.jpg',
    'used/a.jpg\n',
    '',
    null,
    42,
    {}
  ];
  const out = mapRows([{ ...validRow(), photos: ['used/abc/1.jpg', ...hostile] }])[0];
  assert.deepEqual(out.images, [BASE + 'used/abc/1.jpg']);
  assert.equal(out.cover, BASE + 'used/abc/1.jpg');
});

test('mapRows: расширения регистронезависимы, сегменты кодируются encodeURIComponent', () => {
  const photos = ['used/abc/2.JPEG', 'used/б у/фото 1.png', 'used/abc/3.WebP'];
  const out = mapRows([{ ...validRow(), photos }])[0];
  assert.deepEqual(out.images, [
    BASE + 'used/abc/2.JPEG',
    BASE + 'used/' + encodeURIComponent('б у') + '/' + encodeURIComponent('фото 1.png'),
    BASE + 'used/abc/3.WebP'
  ]);
  assert.equal(out.cover, BASE + 'used/abc/2.JPEG');
});

test('mapRows: без валидных фото images=[] и cover=""', () => {
  for (const photos of [undefined, null, 'used/a.jpg', [], ['evil/a.jpg', 'used/a.gif']]) {
    const out = mapRows([{ ...validRow(), photos }])[0];
    assert.deepEqual(out.images, []);
    assert.equal(out.cover, '');
  }
});

test('mapRows: specs — только непустые строковые key/value, без лишних полей', () => {
  const specs = [
    null, 'x', 42, [],
    { key: '', value: 'x' },
    { key: 'k', value: '' },
    { key: '  ', value: 'x' },
    { key: 1, value: 'x' },
    { key: 'k', value: 2 },
    { key: 'k' },
    { value: 'v' },
    { key: '<i>Мощность</i>', value: '<b>2 кВт</b>', hidden: 'x' }
  ];
  const out = mapRows([{ ...validRow(), specs }])[0];
  assert.deepEqual(out.specs, [{ key: 'Мощность', value: '2 кВт' }]);
  assert.deepEqual(Object.keys(out.specs[0]).sort(), ['key', 'value']);
});

test('mapRows: specs ограничивают длины и количество', () => {
  const long = mapRows([{
    ...validRow(),
    specs: [{ key: 'k'.repeat(100), value: 'v'.repeat(300) }]
  }])[0];
  assert.equal(long.specs[0].key.length, 64);
  assert.equal(long.specs[0].value.length, 256);

  const many = [];
  for (let i = 0; i < 50; i++) many.push({ key: 'k' + i, value: 'v' + i });
  const out = mapRows([{ ...validRow(), specs: many }])[0];
  assert.equal(out.specs.length, 40);
});

test('mapRows: неполные строки дают пустые строки и значения по умолчанию', () => {
  const out = mapRows([{ used: true, usedId: 'min1', name: 'Б/у насос', price: 500 }])[0];
  assert.deepEqual(out, {
    id: 'used-min1',
    'бу': 'min1',
    used: true,
    name: 'Б/у насос',
    price: 500,
    priceLabel: '500 ₽',
    category: '',
    warranty: '',
    details: '',
    condition: '',
    kit: '',
    specs: [],
    images: [],
    cover: '',
    country: '',
    warehouse: '',
    preorder: false,
    orderQty: 1
  });
});

test('mapRows: вход не изменяется, выходные массивы — новые ссылки', () => {
  const input = [validRow(), { ...validRow(), usedId: 'second' }];
  const snapshot = structuredClone(input);
  const out = mapRows(input);
  assert.deepStrictEqual(input, snapshot);
  assert.notEqual(out[0].specs, input[0].specs);
  assert.notEqual(out[0].images, input[0].photos);
  out[0].specs.push({ key: 'Новый', value: 'x' });
  out[0].images.push('https://example.com/x.jpg');
  out[0].name = 'Изменено';
  assert.deepStrictEqual(input, snapshot);
});

test('mapRows: глубоко замороженный вход не вызывает ошибок', () => {
  const input = deepFreeze([validRow()]);
  const out = mapRows(input);
  assert.equal(out.length, 1);
  assert.equal(out[0].id, 'used-abc-123_X');
});

test('cartLine: контракт для валидного товара', () => {
  const product = mapRows([validRow()])[0];
  const line = cartLine(product);
  assert.deepEqual(Object.keys(line).sort(), LINE_KEYS);
  assert.deepEqual(line, {
    id: 'used-abc-123_X',
    'бу': 'abc-123_X',
    used: true,
    name: 'Стиральная машина Bosch, б/у',
    price: 123456,
    priceLabel: '123\u00a0456 ₽',
    orderQty: 1,
    warehouse: '',
    country: '',
    preorder: false
  });
});

test('cartLine: null для невалидных данных и товара без цены', () => {
  const base = mapRows([validRow()])[0];
  const invalid = [
    null, undefined, 'x', 42, [], {},
    { ...base, price: 0 },
    { ...base, price: -1 },
    { ...base, price: 1.5 },
    { ...base, price: '100' },
    { ...base, price: NaN },
    { ...base, price: Number.MAX_SAFE_INTEGER + 1 },
    { ...base, used: false },
    { ...base, 'бу': 'a b' },
    { ...base, 'бу': '' },
    { ...base, id: 'used-other' },
    { ...base, id: 'abc-123_X' },
    { ...base, name: '' },
    { ...base, name: '<b> </b>' }
  ];
  delete base.price;
  invalid.push(base);
  for (const item of invalid) {
    assert.equal(cartLine(item), null, JSON.stringify(item));
  }
});

test('cartLine: соответствие id и бу обязательно', () => {
  const product = mapRows([validRow()])[0];
  assert.equal(cartLine({ ...product, id: 'used-' + product['бу'] + 'x' }), null);
  assert.equal(cartLine({ ...product, 'бу': 'zzz' }), null);
  assert.notEqual(cartLine(product), null);
});

test('cartLine: priceLabel пересчитывается, чужие поля игнорируются', () => {
  const product = {
    ...mapRows([validRow()])[0],
    priceLabel: '1 ₽',
    warehouse: 'Склад 1',
    country: 'CN',
    preorder: true,
    orderQty: 5,
    secret: 'do-not-leak'
  };
  const line = cartLine(product);
  assert.equal(line.priceLabel, '123\u00a0456 ₽');
  assert.equal(line.warehouse, '');
  assert.equal(line.country, '');
  assert.equal(line.preorder, false);
  assert.equal(line.orderQty, 1);
  assert.equal(JSON.stringify(line).includes('do-not-leak'), false);
  assert.deepEqual(Object.keys(line).sort(), LINE_KEYS);
});

test('cartLine: вход не изменяется, замороженный товар допустим', () => {
  const product = mapRows([validRow()])[0];
  const snapshot = structuredClone(product);
  const line = cartLine(product);
  assert.deepStrictEqual(product, snapshot);
  line.name = 'Изменено';
  assert.deepStrictEqual(product, snapshot);
  const frozen = deepFreeze(mapRows([validRow()])[0]);
  assert.notEqual(cartLine(frozen), null);
});
