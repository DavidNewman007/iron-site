import test from 'node:test';
import assert from 'node:assert/strict';
import {decodeNew,fetchPart,readPreview,savePreview} from '../../public/js/mini/catalog.js';
import {makePreview,safeJson,hash} from '../mini-fast.cjs';
import {createHash} from 'node:crypto';

const row={name:'Phone',category:'iphone_15',price:72000,country:'Индия',warehouse:'S2',stock:true,eta:'',warranty:'12 мес.',used:false};
const used={name:'Used',price:10000,used:true,usedId:'abc'};
const make=()=>({ok:true,newOk:true,columns:Object.fromEntries(Object.entries(row).filter(([k])=>k!=='used').map(([k,v])=>[k,[v]]))});
const response=data=>({ok:true,json:async()=>data});
test('new columns preserve prices and fields, handle old server and reject partial arrays',()=>{
  assert.deepEqual(decodeNew(make()),[row]);
  assert.deepEqual(decodeNew({ok:true,newOk:true,rows:[row,used]}),[row]);
  const invalid=make();invalid.columns.price=[];
  assert.throws(()=>decodeNew(invalid));
  assert.throws(()=>decodeNew({...make(),newOk:false}));
});
test('fast primary needs no fallback, fallback cannot receive credentials',async()=>{
  for (const fail of [false,true]){
    const calls=[];
    const result=await fetchPart(false,async(url,opt)=>{
      calls.push(url);assert.equal(opt.credentials,'omit');assert.equal(opt.referrerPolicy,'no-referrer');
      assert.equal(opt.redirect,'error');assert.equal(opt.cache,'no-store');
      if(fail&&calls.length===1)return response({ok:true,newOk:false});
      return response(make());
    });
    assert.deepEqual(result,[row]);assert.equal(calls.length,fail?2:1);
    if(fail)assert.equal(calls[1],'https://connect.1iron.ru/mini-catalog?part=new');
  }
});
test('stalled primary does not prevent live used response, losing request is cancelled',async()=>{
  let aborted=false;
  const rows=await fetchPart(true,async(url,{signal})=>{
    if(url.includes('workers.dev'))return new Promise((resolve,reject)=>{
      signal.addEventListener('abort',()=>{aborted=true;reject(Error('aborted'))});
    });
    assert.equal(url,'https://connect.1iron.ru/mini-catalog?used=1');
    return response({ok:true,usedOk:true,rows:[used,row]});
  },5);
  assert.deepEqual(rows,[used]);assert(aborted);
});
test('no valid server response is distinct from an empty shop',async()=>{
  assert.equal(await fetchPart(false,async()=>{throw Error('offline')}),null);
  assert.deepEqual(await fetchPart(true,async()=>response({ok:true,usedOk:true,rows:[]})),[]);
});
test('local preview uses only public new fields, expires, ignores corrupt storage and clock rollback',()=>{
  let json;
  const storage={getItem:()=>json,setItem:(key,value)=>json=value};
  savePreview(storage,[{...row,internal:'hidden'},used],200);
  assert(!json.includes('hidden')&&!json.includes('abc'));
  assert.deepEqual(readPreview(storage,200),[row]);assert.deepEqual(readPreview(storage,199),[]);
  assert.deepEqual(readPreview(storage,600201),[]);
  json='[';assert.deepEqual(readPreview(storage,201),[]);
  assert.doesNotThrow(()=>savePreview(null,[row]));
});
test('Pages includes distinct model names and existing covers only, never inventory, prices or used offers',()=>{
  const data={ok:true,newOk:true,rows:[row,{...row,price:1},used,{...row,name:'A'}]};
  const preview=makePreview(data,{phone:'1.png',a:'../bad.jpg'});
  assert.deepEqual(preview,{list:[['Phone','iphone_15'],['A','iphone_15']],covers:{phone:'1.png'}});
  assert.deepEqual(makePreview(null,{}),{list:[],covers:{}});
  const str='</script><script>1</script>';
  assert(!safeJson(str).includes('<'));assert.equal(JSON.parse(safeJson(str)),str);
  assert.equal(hash(str),"'sha256-"+createHash('sha256').update(str).digest('base64')+"'");
});
test('one malformed new row does not hide the rest, null optional fields are safe',()=>{
 const data=make();
 for(const a of Object.values(data.columns))a.push(a[0]);
 data.columns.price[0]=0;data.columns.warranty[1]=null;
 assert.deepEqual(decodeNew(data),[{...row,warranty:''}]);
 data.columns.price[1]=0;assert.throws(()=>decodeNew(data));
});
test('failed early part retries once, a live empty list never resurrects sold offers',async()=>{
 const {recoverPart}=await import('../../public/js/mini/catalog.js');
 let calls=0;
 const retry=async()=>{calls++;return response({ok:true,usedOk:true,rows:[used]})};
 assert.deepEqual(await recoverPart(true,Promise.resolve([]),retry,1),[]);
 assert.equal(calls,0);
 assert.deepEqual(await recoverPart(true,Promise.resolve(null),retry,1),[used]);
 assert.equal(calls,1);
});
test('invalid used ID is not a successful empty catalog, timeout works on hung transport',async()=>{
 assert.equal(await fetchPart(true,async()=>response({ok:true,usedOk:true,rows:[{...used,usedId:''}]})),null);
 assert.equal(await fetchPart(true,()=>new Promise(()=>{}),1,15),null);
});
