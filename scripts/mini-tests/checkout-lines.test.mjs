import test from 'node:test';
import assert from 'node:assert/strict';
import '../../public/js/mini/checkout-lines.js';

const { prepare } = globalThis.IronCheckoutLines;

function usedItem(code, price, extra = {}) {
  return { id: 'used-' + code, name: 'Б/у ' + code, price, бу: code, used: true, ...extra };
}

function newItem(id, price, extra = {}) {
  return { id, name: 'Новый ' + id, price, ...extra };
}

function makeQuote(lines) {
  const cashTotal = lines.reduce((sum, line) => sum + line.cash, 0);
  const total = lines.reduce((sum, line) => sum + line.total, 0);
  return { lines, cashTotal, total, payments: { card: total, cash: cashTotal } };
}

function mixedCart() {
  const items = [
    usedItem('EX220-01', 10000),
    newItem('filter-77', 500, { orderQty: 2 }),
    newItem('belt-9', 300, { offerToken: 'token-1', extraWarranty: true, warehouse: 'MSK', country: 'RU' })
  ];
  const quote = makeQuote([
    { subtotal: 10000, cash: 10000, total: 11111 },
    { subtotal: 1000, cash: 1000, total: 1111 },
    { subtotal: 300, cash: 300, total: 334 }
  ]);
  return { items, quote };
}

test('экспорт заморожен и содержит только prepare', () => {
  assert.equal(Object.isFrozen(globalThis.IronCheckoutLines), true);
  assert.deepEqual(Object.keys(globalThis.IronCheckoutLines), ['prepare']);
  assert.equal(typeof prepare, 'function');
});

test('смешанная корзина: точная структура возврата и порядок ids', () => {
  const { items, quote } = mixedCart();
  const result = prepare(items, quote, 'card');
  assert.deepEqual(result, {
    ids: 'used-EX220-01,filter-77,belt-9',
    expectedCash: 11300,
    expectedCard: 12556,
    paymentMethod: 'card'
  });
});

test('способ оплаты sbp', () => {
  const { items, quote } = mixedCart();
  const result = prepare(items, quote, 'sbp');
  assert.equal(result.paymentMethod, 'sbp');
});

test('только б/у, orderQty опущен, полностью наличные', () => {
  const items = [usedItem('A_1', 15000), usedItem('b-2', 25000, { orderQty: 1 })];
  const quote = {
    lines: [
      { subtotal: 15000, cash: 15000, total: 15000 },
      { subtotal: 25000, cash: 25000, total: 25000 }
    ],
    cashTotal: 40000,
    total: 40000,
    method:'cash', payments: { card: 44445, cash: 40000 }
  };
  assert.deepEqual(prepare(items, quote, 'card'), {
    ids: 'used-A_1,used-b-2',
    expectedCash: 40000,
    expectedCard: 44445,
    paymentMethod: 'card'
  });
});

test('только новые, orderQty по умолчанию 1, полностью карта', () => {
  const items = [newItem('part-1', 700), newItem('part-2', 800, { orderQty: 99 })];
  const quote = makeQuote([
    { subtotal: 700, cash: 700, total: 700 },
    { subtotal: 79200, cash: 79200, total: 79200 }
  ]);
  const result = prepare(items, quote, 'sbp');
  assert.equal(result.ids, 'part-1,part-2');
  assert.equal(result.expectedCash, 79900);
  assert.equal(result.expectedCard, 79900);
});

test('50 позиций допустимы', () => {
  const items = Array.from({ length: 50 }, (_, i) => newItem('id-' + i, 100));
  const quote = makeQuote(items.map(() => ({ subtotal: 100, cash: 100, total: 100 })));
  assert.equal(prepare(items, quote, 'card').ids.split(',').length, 50);
});

test('входные данные не изменяются', () => {
  const { items, quote } = mixedCart();
  const itemsBefore = JSON.stringify(items);
  const quoteBefore = JSON.stringify(quote);
  prepare(items, quote, 'card');
  assert.equal(JSON.stringify(items), itemsBefore);
  assert.equal(JSON.stringify(quote), quoteBefore);
});

test('глубоко замороженный вход принимается', () => {
  const { items, quote } = mixedCart();
  for (const item of items) Object.freeze(item);
  Object.freeze(items);
  for (const line of quote.lines) Object.freeze(line);
  Object.freeze(quote.lines);
  Object.freeze(quote.payments);
  Object.freeze(quote);
  assert.equal(prepare(items, quote, 'card').expectedCash, 11300);
});

test('пустая корзина и не-массив отклоняются', () => {
  const { quote } = mixedCart();
  assert.throws(() => prepare([], quote, 'card'), /Корзина пуста/);
  assert.throws(() => prepare(null, quote, 'card'), /Корзина пуста/);
  assert.throws(() => prepare(undefined, quote, 'card'), /Корзина пуста/);
});

test('больше 50 позиций отклоняется', () => {
  const items = Array.from({ length: 51 }, (_, i) => newItem('id-' + i, 100));
  const quote = makeQuote(items.map(() => ({ subtotal: 100, cash: 100, total: 100 })));
  assert.throws(() => prepare(items, quote, 'card'), /больше 50/);
});

test('дубли id отклоняются', () => {
  const items = [newItem('same', 100), newItem('same', 100)];
  const quote = makeQuote([
    { subtotal: 100, cash: 100, total: 100 },
    { subtotal: 100, cash: 100, total: 100 }
  ]);
  assert.throws(() => prepare(items, quote, 'card'), /Дублирующиеся/);
});

test('несовпадение признаков б/у отклоняется', () => {
  const { quote } = mixedCart();
  const oneLine = makeQuote([{ subtotal: 100, cash: 100, total: 100 }]);
  const cases = [
    { id: 'used-abc', name: 'x', price: 100, used: true },
    { id: 'used-abc', name: 'x', price: 100, бу: 'abc' },
    { id: 'used-ABC', name: 'x', price: 100, бу: 'abc', used: true },
    { id: 'other', name: 'x', price: 100, бу: 'abc', used: true },
    { id: 'used-abc', name: 'x', price: 100, бу: 'a b', used: true },
    { id: 'used-abc', name: 'x', price: 100, бу: 'a'.repeat(65), used: true },
    { id: 'used-abc', name: 'x', price: 100, бу: 'абв', used: true },
    newItem('used-abc', 100)
  ];
  for (const item of cases) {
    assert.throws(() => prepare([item], oneLine, 'card'), /б\/у|код/i);
  }
  assert.throws(() => prepare([{ id: 'used-abc', price: 100, бу: 'abc', used: true }], quote, 'card'), Error);
});

test('б/у: количество не 1, offerToken и допгарантия отклоняются', () => {
  const oneLine = makeQuote([{ subtotal: 100, cash: 100, total: 100 }]);
  const bad = [
    usedItem('abc', 100, { orderQty: 2 }),
    usedItem('abc', 100, { orderQty: 0 }),
    usedItem('abc', 100, { offerToken: 'token' }),
    usedItem('abc', 100, { extraWarranty: true })
  ];
  for (const item of bad) {
    assert.throws(() => prepare([item], oneLine, 'card'), Error);
  }
});

test('новые: некорректное количество отклоняется', () => {
  const oneLine = makeQuote([{ subtotal: 100, cash: 100, total: 100 }]);
  for (const qty of [0, 100, -1, 1.5, '2', null]) {
    assert.throws(() => prepare([newItem('p', 100, { orderQty: qty })], oneLine, 'card'), /Количество/);
  }
});

test('новые: некорректный id отклоняется', () => {
  const oneLine = makeQuote([{ subtotal: 100, cash: 100, total: 100 }]);
  const badIds = ['', 'a,b', 'a\u0000b', 'a\nb', 'a\u007Fb', 'x'.repeat(241), 42];
  for (const id of badIds) {
    assert.throws(() => prepare([{ id, name: 'x', price: 100 }], oneLine, 'card'), /идентификатор/);
  }
  const okId = 'x'.repeat(240);
  assert.equal(prepare([{ id: okId, name: 'x', price: 100 }], oneLine, 'card').ids, okId);
});

test('некорректный способ оплаты отклоняется', () => {
  const { items, quote } = mixedCart();
  for (const method of ['cash', 'CARD', '', null, undefined]) {
    assert.throws(() => prepare(items, quote, method), /способ оплаты/);
  }
});

test('пустой или отсутствующий расчёт отклоняется', () => {
  const { items } = mixedCart();
  assert.throws(() => prepare(items, null, 'card'), /расчёт/i);
  assert.throws(() => prepare(items, undefined, 'card'), /расчёт/i);
  assert.throws(() => prepare(items, {}, 'card'), /расчёт/i);
});

test('нулевой расчёт отклоняется', () => {
  const items = [newItem('p', 0)];
  const quote = makeQuote([{ subtotal: 0, cash: 0, total: 0 }]);
  assert.throws(() => prepare(items, quote, 'card'), /Нулевая сумма/);
});

test('длина строк расчёта должна совпадать с корзиной', () => {
  const { items, quote } = mixedCart();
  const short = { ...quote, lines: quote.lines.slice(0, 2) };
  const long = { ...quote, lines: [...quote.lines, { subtotal: 1, cash: 1, total: 1 }] };
  assert.throws(() => prepare(items, short, 'card'), /не соответствует корзине/);
  assert.throws(() => prepare(items, long, 'card'), /не соответствует корзине/);
});

test('не целые и отрицательные суммы отклоняются', () => {
  const items = [newItem('p', 100)];
  const badQuotes = [
    { lines: [{ subtotal: 100.5, cash: 100, total: 100 }], cashTotal: 0, total: 100, payments: { card: 100, cash: 0 } },
    { lines: [{ subtotal: 100, cash: -1, total: 100 }], cashTotal: 0, total: 100, payments: { card: 100, cash: 0 } },
    { lines: [{ subtotal: 100, cash: 0, total: Number.MAX_SAFE_INTEGER + 2 }], cashTotal: 0, total: 100, payments: { card: 100, cash: 0 } },
    { lines: [{ subtotal: 100, cash: 0, total: '100' }], cashTotal: 0, total: 100, payments: { card: 100, cash: 0 } },
    { lines: [{ subtotal: 100, cash: 100, total: 100 }], cashTotal: 0.5, total: 100, payments: { card: 100, cash: 0 } },
    { lines: [{ subtotal: 100, cash: 100, total: 100 }], cashTotal: 0, total: -100, payments: { card: -100, cash: 0 } }
  ];
  for (const quote of badQuotes) {
    assert.throws(() => prepare(items, quote, 'card'), Error);
  }
});

test('суммы строк cash и total должны сходиться с quote', () => {
  const items = [newItem('p', 100), newItem('q', 200)];
  const base = makeQuote([
    { subtotal: 100, cash: 50, total: 100 },
    { subtotal: 200, cash: 200, total: 200 }
  ]);
  assert.throws(() => prepare(items, { ...base, cashTotal: 60 }, 'card'), /не сходятся/);
  assert.throws(() => prepare(items, { ...base, total: 301 }, 'card'), /не сходятся/);
});

test('payments должны сходиться с cashTotal и total', () => {
  const items = [newItem('p', 100)];
  const base = makeQuote([{ subtotal: 100, cash: 40, total: 100 }]);
  assert.throws(() => prepare(items, { ...base, payments: { card: 60, cash: 30 } }, 'card'), /не сходятся/);
  assert.throws(() => prepare(items, { ...base, payments: { card: 70, cash: 40 } }, 'card'), /не сходятся/);
  assert.throws(() => prepare(items, { ...base, payments: null }, 'card'), /оплаты/);
  assert.throws(() => prepare(items, { ...base, payments: { card: '60', cash: 40 } }, 'card'), /оплаты/);
});

test('цена браузера не сверяется с расчётом', () => {
  const items = [newItem('p', 1)];
  const quote = makeQuote([{ subtotal: 999999, cash: 999999, total: 999999 }]);
  assert.equal(prepare(items, quote, 'card').expectedCard, 999999);
});

import {readFileSync} from "node:fs";
test('на странице оформления разрешены оба сервиса и подключена проверка до запуска',()=>{
  const text=readFileSync(new URL('../../public/oformlenie.html',import.meta.url),'utf8');
  const policy=text.match(/connect-src ([^";]+)/)[1].split(' ');
  for(const origin of ['https://order-bot.4489530.workers.dev','https://functions.yandexcloud.net'])
    assert.ok(policy.includes(origin));
  assert.ok(text.indexOf('checkout-lines.js?')>0&&text.indexOf('checkout-lines.js?')<text.indexOf('js/checkout.js?'));
});
test('счёт организации и цена по карте рассчитываются независимо',()=>{
  const items=[usedItem('A',87000),newItem('next',60000,{orderQty:2})];
  const q={method:'invoice',cashTotal:205100,total:222935,
    payments:{cash:205100,invoice:222935,card:227889},
    lines:[{subtotal:87000,cash:87000,total:94565},{subtotal:120000,cash:118100,total:128370}]};
  assert.equal(prepare(items,q,'card').expectedCard,227889);
});
