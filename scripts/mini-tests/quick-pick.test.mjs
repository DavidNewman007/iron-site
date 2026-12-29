import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window=globalThis;
await import('../../public/js/search-dictionary.js');
await import('../../public/js/shop-filters.js');
const {prepareProduct,categoriesFor,optionsFor,selected}=await import('../../public/js/mini/quick-pick.js');
const {filterItems}=await import('../../public/js/mini/filters.js');
const rows=[
  {category:'iphone_17pro',name:'iPhone 17 Pro 256Gb Silver (eSIM)',price:110000,stock:true},
  {category:'iphone_17pro',name:'iPhone 17 Pro 512 ГБ Deep Blue',price:120000,used:true,stock:true},
  {category:'iphone_17promax',name:'iPhone 17 Pro Max 256Gb Silver (SIM + eSIM)',price:130000},
  {category:'iphone_14pro',name:'iPhone 14 Pro · 256 ГБ',price:60000,stock:true,used:true},
  {category:'samsung',name:'Samsung S26 Ultra 12/256 Black',price:98000},
  {category:'samsung',name:'S26 Ultra 12/512 Sky Blue',price:125000},
  {category:'samsung',name:'Z Fold 8 Ultra 12/512 Graphite',price:115000},
  {category:'watch',name:'Apple Watch S12 46 Jet Black M/L',price:49000},
  {category:'other',name:'Необычное устройство'},
].map(prepareProduct);
const options=(view,id)=>optionsFor(filterItems(rows,view),view).find(g=>g.id===id)?.options || [];
test('category, exact model, storage are direct choices and retain different Pro variants',()=>{
  let view={category:'iPhone',family:'iphone',traits:{}};
  assert.deepEqual(categoriesFor(rows).map(r=>r[0]),['iPhone','Samsung','Apple Watch','Другое']);
  assert.deepEqual(options(view,'series').map(o=>o[1]),['17 Pro Max','17 Pro','14 Pro']);
  view.traits.series='17 Pro';
  assert.deepEqual(options(view,'storage').map(o=>o[1]),['256 ГБ','512 ГБ']);
  view.traits.storage='256';
  assert.deepEqual(filterItems(rows,view),[rows[0]]);
  assert.deepEqual(selected(view).map(o=>o[1]),['iPhone','17 Pro','256 ГБ']);
});
test('search, stock, price and condition are independent and preserve unknown items by default',()=>{
  assert.equal(filterItems(rows,{}).length,rows.length);
  assert.deepEqual(filterItems(rows,{query:'айфон',filter:'used',inStock:true,budget:60000}),[rows[3]]);
  assert.deepEqual(filterItems(rows,{inStock:true,filter:'new'}),[rows[0]]);
  assert(!filterItems(rows,{budget:150000}).includes(rows.at(-1)));
  assert.deepEqual(options({category:'iPhone',filter:'used'},'series').map(o=>o[1]),['17 Pro','14 Pro']);
});
test('Samsung model and storage leave distinct model suffixes and colors intact',()=>{
  const view={category:'Samsung',family:'samsung',traits:{line:'S26 Ultra'}};
  assert.deepEqual(options(view,'storage').map(o=>o[1]),['256 ГБ','512 ГБ']);
  assert.deepEqual(filterItems(rows,{...view,traits:{...view.traits,storage:'256'}}),[rows[4]]);
  assert.equal(rows[5]._shopTraits.color,'sky blue');
  assert.equal(rows[6]._shopTraits.line,'Z Fold 8 Ultra');
});
test('watch short names yield the series and the case diameter',()=>{
  assert.equal(rows[7]._shopTraits.series,'s12');
  assert.equal(rows[7]._shopTraits.size,'46');
});
test('every displayed combination has a result and unknown families stay searchable',()=>{
  for (const [category] of categoriesFor(rows)) {
    const view={category};
    for (const {id,options:choices} of optionsFor(filterItems(rows,view),view)){
      for(const [value] of choices){
        const filter=id==='budget'?{budget:value}:{traits:{[id]:value}};
        assert(filterItems(rows,{category,...filter}).length>0);
      }
    }
  }
  assert.deepEqual(filterItems(rows,{query:'необычное'}),[rows.at(-1)]);
});
test('mixed supplier categories do not bury accessories and watches',()=>{
  const make=(category,name)=>prepareProduct({category,name});
  assert.equal(make('samsung','СЗУ Apple 35W').family,'accessories');
  assert.equal(make('ipad','🖊 Pencil Pro').family,'accessories');
  assert.equal(make('samsung','Galaxy Watch 8 Classic 46 White')._shopTraits.line,'Watch 8 Classic');
  assert.equal(make('dyson','Dyson V12S Detect Slim')._shopTraits.model,'V12S');
});
