import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {productTraits} from '../../public/js/mini/product-traits.js';

// Реестр берём настоящий, без моков: адаптер обязан компенсировать его пробелы,
// а не подменять разбор.
const ctx = {};
ctx.window = ctx;
runInNewContext(readFileSync(new URL('../../public/js/shop-filters.js', import.meta.url), 'utf8'), ctx);
const FILTERS = ctx.IRON_SHOP_FILTERS;

const traits = (family, item) => productTraits({family, ...item}, FILTERS[family]);

test('iPhone 14 Pro · 256 ГБ: разделитель и кириллические единицы б/у', () => {
  assert.deepEqual(traits('iphone', {name: 'iPhone 14 Pro · 256 ГБ', used: true}), {
    series: '14 Pro', storage: '256', sim: '', color: '',
  });
});

test('iPhone 14 Pro 1 ТБ Deep Purple: 1tb, а не 1 ГБ', () => {
  assert.deepEqual(traits('iphone', {name: 'iPhone 14 Pro 1 ТБ Deep Purple', used: true}), {
    series: '14 Pro', storage: '1tb', sim: '', color: 'deep purple',
  });
  assert.deepEqual(traits('iphone', {name: 'iPhone 14 Pro 1TB Deep Purple'}), {
    series: '14 Pro', storage: '1tb', sim: '', color: 'deep purple',
  });
});

test('iPhone 17 Pro 512 ГБ Deep Blue: SIM из specs, цвет без региона', () => {
  const item = {
    name: 'iPhone 17 Pro 512 ГБ Deep Blue',
    specs: [{key: 'SIM', value: 'SIM + eSIM'}, {key: 'Комплект', value: 'Коробка'}],
  };
  assert.deepEqual(traits('iphone', item), {
    series: '17 Pro', storage: '512', sim: 'sim+esim', color: 'deep blue',
  });
});

test('SIM: eSIM и 2 SIM из specs, (2 SIM) и (eSIM) в названии', () => {
  assert.equal(traits('iphone', {name: 'iPhone 17 Pro 256GB Silver', specs: [{key: 'SIM', value: 'eSIM'}]}).sim, 'esim');
  assert.equal(traits('iphone', {name: 'iPhone 17 Pro 256GB Silver', specs: [{key: 'SIM', value: '2 SIM'}]}).sim, '2sim');
  assert.equal(traits('iphone', {name: 'iPhone 17 Pro 256GB Silver (2 SIM)'}).sim, '2sim');
  assert.equal(traits('iphone', {name: 'iPhone 17 Pro 256GB Silver (2 SIM)'}).color, 'silver');
  assert.equal(traits('iphone', {name: 'iPhone 17 Pro 256GB Silver (eSIM)'}).sim, 'esim');
  assert.equal(traits('iphone', {name: 'iPhone 17 Pro 256GB Silver'}).sim, '');
});

test('региональные коды LL/A не попадают в цвет ни в конце, ни в середине', () => {
  assert.equal(traits('iphone', {name: 'iPhone 14 Pro 256GB Deep Purple LL/A'}).color, 'deep purple');
  assert.equal(traits('iphone', {name: 'iPhone 14 Pro 256GB LL/A Deep Purple'}).color, 'deep purple');
  assert.equal(traits('iphone', {name: 'iPhone 14 Pro · 256 ГБ · Deep Purple · ZP/A', used: true}).color, 'deep purple');
  assert.equal(traits('ipad', {name: 'iPad 11 A16 Wi-Fi 128Gb Silver LL/A'}).color, 'silver');
});

test('MacBook Air 13" M2 8/512 Silver: дюймы, ОЗУ/накопитель, цвет', () => {
  assert.deepEqual(traits('macbook', {name: 'MacBook Air 13" M2 8/512 Silver'}), {
    line: 'Air 13 M2', storage: '512', color: 'silver',
  });
});

test('MacBook Air M2 8/256 без размера экрана и MacBook Pro 13" 2017 i5', () => {
  assert.deepEqual(traits('macbook', {name: 'MacBook Air M2 8/256'}), {
    line: 'Air M2', storage: '256', color: '',
  });
  assert.deepEqual(traits('macbook', {name: 'MacBook Pro 13" 2017 i5 2,3 ГГц 8/128 ГБ', used: true}), {
    line: 'Pro 13 2017 i5', storage: '128', color: '',
  });
  assert.deepEqual(traits('macbook', {name: 'MacBook Air M2 8/256 Silver'}), {
    line: 'Air M2', storage: '256', color: 'silver',
  });
});

test('MacBook Air 13 M5 10/10 Core: ядра не становятся накопителем', () => {
  assert.deepEqual(traits('macbook', {name: 'MacBook Air 13 M5 10/10 Core 16+512Gb Midnight'}), {
    line: 'Air 13 M5', storage: '512', color: 'midnight',
  });
});

test('Samsung S26 12/256 White и голый S26 без слова Samsung', () => {
  const expected = {line: 'S26', storage: '256', color: 'white'};
  assert.deepEqual(traits('samsung', {name: 'Samsung S26 12/256 White'}), expected);
  assert.deepEqual(traits('samsung', {name: 'S26 12/256 White'}), expected);
});

test('Samsung A07s 4/128 Gray: суффикс модели и короткий цвет не теряются', () => {
  assert.deepEqual(traits('samsung', {name: 'Samsung A07s 4/128 Gray'}), {
    line: 'A07s', storage: '128', color: 'gray',
  });
  assert.deepEqual(traits('samsung', {name: 'Samsung A07s 4/128'}), {
    line: 'A07s', storage: '128', color: '',
  });
  assert.equal(traits('samsung', {name: 'Samsung S26 12/256 Blue'}).color, 'blue');
});

test('Samsung Z Fold 8 16/1TB Lavender: модель, 1tb и цвет', () => {
  assert.deepEqual(traits('samsung', {name: 'Samsung Z Fold 8 16/1TB Lavender'}), {
    line: 'Z Fold 8', storage: '1tb', color: 'lavender',
  });
  assert.equal(traits('samsung', {name: 'Samsung S26 Ultra 1TB Jetblack'}).storage, '1tb');
  assert.equal(traits('samsung', {name: 'Samsung S26 Ultra 1TB Jetblack'}).color, 'jet black');
});

test('Redmi 17 4/256 Blue (NFC): ОЗУ не накопитель, NFC не признак', () => {
  assert.deepEqual(traits('xiaomi', {name: 'Redmi 17 4/256 Blue (NFC)'}), {
    family: 'redmi', kind: 'phone', line: 'Redmi 17', storage: '256',
  });
});

test('Xiaomi 17T Pro 12/512: суффиксы T и Pro сохраняются', () => {
  assert.deepEqual(traits('xiaomi', {name: 'Xiaomi 17T Pro 12/512'}), {
    family: 'xiaomi', kind: 'phone', line: 'Xiaomi 17T Pro', storage: '512',
  });
  assert.deepEqual(traits('xiaomi', {name: 'Redmi Note 14 Pro+ 12/512'}), {
    family: 'redmi', kind: 'phone', line: 'Redmi Note 14 Pro+', storage: '512',
  });
});

test('сырой формат памяти: samsung 1tb, xiaomi 1024', () => {
  assert.equal(traits('samsung', {name: 'Samsung Z Fold 8 16/1TB Lavender'}).storage, '1tb');
  assert.equal(traits('xiaomi', {name: 'Xiaomi 17T Pro 16/1TB'}).storage, '1024');
  assert.equal(traits('xiaomi', {name: 'Redmi 17 4/256'}).storage, '256');
});

test('часы: S/M и M/L не считаются региональными кодами', () => {
  assert.deepEqual(traits('watch', {name: 'Series 11 42mm S/M Jet Black Black MEQT4 LW/A'}), {
    series: 's11', size: '42', color: 'jet black', bandSize: 's/m',
  });
  assert.deepEqual(traits('watch', {name: 'Apple Watch Series 11 42mm Silver with Purple Fog Sport Band S/M'}), {
    series: 's11', size: '42', color: 'silver', bandSize: 's/m',
  });
  assert.equal(traits('watch', {name: 'S11 46mm Silver M/L'}).bandSize, 'm/l');
});

test('кабели и чехлы не получают характеристики устройств', () => {
  assert.deepEqual(traits('iphone', {name: 'Кабель USB-C — Lightning для iPhone 14 Pro'}), {});
  assert.deepEqual(traits('iphone', {name: 'Чехол iPhone 17 Pro 256GB Deep Blue'}), {});
  assert.deepEqual(traits('samsung', {name: 'Кабель Samsung S26 USB-C'}), {});
  assert.deepEqual(traits('macbook', {name: 'Зарядка MacBook Air M2 8/256'}), {});
  // Аксессуары и AirPods живут по своим схемам: там кабель и кейс — штатные признаки.
  assert.deepEqual(traits('accessories', {name: 'Кабель USB-C — Lightning'}), {kind: 'charger', device: ''});
  assert.deepEqual(traits('airpods', {name: 'AirPods 5 Wireless Charging Case'}), {model: '5', anc: 'wireless', color: ''});
});

test('без registry и без позиции — пустой объект', () => {
  const item = {family: 'iphone', name: 'iPhone 14 Pro 256GB Silver'};
  assert.deepEqual(productTraits(item, undefined), {});
  assert.deepEqual(productTraits(item, null), {});
  assert.deepEqual(productTraits(item, {}), {});
  assert.deepEqual(productTraits(null, FILTERS.iphone), {});
  assert.deepEqual(productTraits({family: 'iphone', name: '   '}, FILTERS.iphone), {});
});

test('item не мутируется: нет _shopTraits, specs и имя прежние', () => {
  const item = {
    family: 'iphone',
    name: 'iPhone 17 Pro 512 ГБ Deep Blue',
    used: true,
    specs: [{key: 'SIM', value: 'SIM + eSIM'}],
  };
  const snapshot = structuredClone(item);
  Object.freeze(item.specs[0]);
  Object.freeze(item.specs);
  Object.freeze(item);
  const first = productTraits(item, FILTERS.iphone);
  const second = productTraits(item, FILTERS.iphone);
  assert.deepEqual(first, second);
  assert.deepEqual(item, snapshot);
  assert.equal('_shopTraits' in item, false);
});

test('результат плоский: только id фасетов реестра, все значения строки', () => {
  const cases = [
    ['iphone', {name: 'iPhone 14 Pro · 256 ГБ', used: true}],
    ['macbook', {name: 'MacBook Air M2 8/256'}],
    ['samsung', {name: 'Samsung Z Fold 8 16/1TB Lavender'}],
    ['xiaomi', {name: 'Redmi 17 4/256 Blue (NFC)'}],
    ['watch', {name: 'S11 42mm Silver M/L'}],
  ];
  for (const [family, item] of cases) {
    const result = traits(family, item);
    assert.deepEqual(Object.keys(result), Array.from(FILTERS[family].facets, (facet) => facet.id), family);
    for (const value of Object.values(result)) assert.equal(typeof value, 'string', family);
  }
});
