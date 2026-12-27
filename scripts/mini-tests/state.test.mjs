import test from 'node:test';
import assert from 'node:assert/strict';
import { createMiniState } from '../../public/js/mini/state.js';

const FRESH = { query: '', filter: 'all', scroll: 0, limit: 24 };

test('start по умолчанию и неизвестный start дают shop', () => {
  assert.equal(createMiniState().active, 'shop');
  assert.equal(createMiniState(undefined).active, 'shop');
  assert.equal(createMiniState('unknown').active, 'shop');
  assert.equal(createMiniState(null).active, 'shop');
  assert.equal(createMiniState(42).active, 'shop');
  assert.equal(createMiniState({}).active, 'shop');
});

test('валидный start сохраняет вкладку', () => {
  assert.equal(createMiniState('shop').active, 'shop');
  assert.equal(createMiniState('apps').active, 'apps');
  assert.equal(createMiniState('connect').active, 'connect');
});

test('rustore — алиас apps', () => {
  const s = createMiniState('rustore');
  assert.equal(s.active, 'apps');
  assert.equal(s.select('rustore'), false);
  assert.equal(s.active, 'apps');
});

test('"__proto__" и ключи прототипа не принимаются', () => {
  for (const id of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    const s = createMiniState(id);
    assert.equal(s.active, 'shop');
    assert.equal(s.select(id), false);
    assert.equal(s.active, 'shop');
    assert.equal(s.view(id), undefined);
  }
  const s = createMiniState('shop');
  assert.equal(s.view('__proto__'), undefined);
  assert.equal(Object.prototype.query, undefined);
});

test('select валидного нового id меняет active и возвращает true', () => {
  const s = createMiniState('shop');
  assert.equal(s.select('apps'), true);
  assert.equal(s.active, 'apps');
  assert.equal(s.select('connect'), true);
  assert.equal(s.active, 'connect');
  assert.equal(s.select('rustore'), true);
  assert.equal(s.active, 'apps');
});

test('повторный select того же id возвращает false без изменений', () => {
  const s = createMiniState('apps');
  assert.equal(s.select('apps'), false);
  assert.equal(s.active, 'apps');
  assert.equal(s.select('rustore'), false);
  assert.equal(s.active, 'apps');
});

test('select неизвестного id возвращает false без изменений', () => {
  const s = createMiniState('connect');
  for (const id of ['nope', '', undefined, null, 7, {}, []]) {
    assert.equal(s.select(id), false);
    assert.equal(s.active, 'connect');
  }
});

test('back возвращает на shop, из shop — false', () => {
  const s = createMiniState('apps');
  assert.equal(s.back(), true);
  assert.equal(s.active, 'shop');
  assert.equal(s.back(), false);
  assert.equal(s.active, 'shop');
  s.select('connect');
  assert.equal(s.back(), true);
  assert.equal(s.active, 'shop');
});

test('view() без аргумента даёт состояние активной вкладки', () => {
  const s = createMiniState('shop');
  assert.deepEqual(s.view(), FRESH);
  s.view().query = 'чехол';
  s.select('apps');
  assert.deepEqual(s.view(), FRESH);
  assert.equal(s.view(), s.view('apps'));
  s.back();
  assert.equal(s.view().query, 'чехол');
});

test('view(id) возвращает изменяемое состояние нужной формы', () => {
  const s = createMiniState('shop');
  const v = s.view('connect');
  assert.deepEqual(v, FRESH);
  v.query = 'кабель';
  v.filter = 'new';
  v.scroll = 120;
  v.limit = 48;
  assert.deepEqual(s.view('connect'), { query: 'кабель', filter: 'new', scroll: 120, limit: 48 });
  assert.equal(s.view('connect'), v);
});

test('состояния вкладок изолированы и переживают переключения', () => {
  const s = createMiniState('shop');
  const shop = s.view('shop');
  const apps = s.view('apps');
  const connect = s.view('connect');
  assert.notEqual(shop, apps);
  assert.notEqual(apps, connect);
  shop.query = 'a';
  apps.query = 'b';
  connect.query = 'c';
  s.select('apps');
  s.select('connect');
  s.back();
  assert.equal(s.view('shop').query, 'a');
  assert.equal(s.view('apps').query, 'b');
  assert.equal(s.view('connect').query, 'c');
});

test('view неизвестного id даёт undefined', () => {
  const s = createMiniState('shop');
  for (const id of ['unknown', '', null, 5, {}]) {
    assert.equal(s.view(id), undefined);
  }
});

test('экземпляры независимы', () => {
  const a = createMiniState('shop');
  const b = createMiniState('connect');
  a.view().query = 'x';
  a.select('apps');
  assert.equal(b.active, 'connect');
  assert.deepEqual(b.view('shop'), FRESH);
  assert.deepEqual(b.view(), FRESH);
  b.back();
  assert.equal(a.active, 'apps');
});

test('встраивание через toString без внешних зависимостей', () => {
  const embedded = new Function(`return (${createMiniState.toString()})`)();
  assert.equal(typeof embedded, 'function');
  const s = embedded('rustore');
  assert.equal(s.active, 'apps');
  assert.deepEqual(s.view(), FRESH);
  assert.equal(s.select('connect'), true);
  assert.equal(s.view('connect').limit, 24);
  assert.equal(s.back(), true);
  assert.equal(s.active, 'shop');
  assert.equal(s.view('__proto__'), undefined);
  assert.equal(embedded('bad').active, 'shop');
});
