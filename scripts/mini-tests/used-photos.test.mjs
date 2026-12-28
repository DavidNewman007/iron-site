import {test} from 'node:test';
import assert from 'node:assert/strict';
import {photos} from '../mini-used-images.cjs';
import {usedPhotos,loadPhoto} from '../../public/js/mini/used-photos.js';

const one='used/fox/02.jpg',two='used/fox/03.jpg',other='used/red/11.jpg';
const row={used:true,usedId:'fox',photos:[one,two,one]};
const big='f'.repeat(24),small='a'.repeat(24);
const original='https://channel-bot.4489530.workers.dev/r2/'+one;
const preview='/assets/mini/used/';
test('build prioritizes covers, forbids mismatched inventory, traversal and private keys',()=>{
  const keys=['used/fox/../other.jpg','used/fox/%2f.jpg','used/fox/2.mp4','used/items.json',other];
  const bad={...row,photos:keys};
  assert.deepEqual(photos([bad,{...row,used:false}]),[]);
  assert.deepEqual(usedPhotos(bad,{}),[]);
  assert.deepEqual(photos([row,{...row,usedId:'red',photos:[other]}]),[
    {key:one,cover:true},{key:other,cover:true},{key:two,cover:false}]);
});
test('exact source key, changed order, items added after deployment and invalid cache entries',()=>{
  const variants=usedPhotos(row,{[one]:[big,small],[two]:['junk']});
  assert.equal(variants.length,2);
  assert.deepEqual(variants[0].cover,[preview+small+'.webp',preview+big+'.webp',original]);
  assert.deepEqual(variants[0].gallery,[preview+big+'.webp',original]);
  assert.deepEqual(variants[1].cover,['https://channel-bot.4489530.workers.dev/r2/'+two]);
  assert.deepEqual(usedPhotos(row,{})[0].gallery,[original]);
  assert.deepEqual(usedPhotos({...row,photos:[two,one]},{[one]:[big,small]})[0],variants[1]);
});
test('bounded retry across same-item images, then show retry control',()=>{
  const im={};let empty=0;
  loadPhoto(im,['cover','full','source','source','other-frame'],()=>empty++);
  for(const src of ['cover','full','source','other-frame']){
    assert.equal(im.src,src);assert.equal(empty,0);im.onerror();
  }
  assert.equal(im.onerror,null);assert.equal(empty,1);
});
