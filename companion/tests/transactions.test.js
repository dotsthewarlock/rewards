import test from 'node:test';
import assert from 'node:assert/strict';
import '../extension/core/identity.js';
import '../extension/core/legacy.js';
import '../extension/core/transactions.js';
const L=globalThis.RewardsLegacy,T=globalThis.RewardsTransactions;
const slug='CA1126VANW',code='012345678901234567890123456789',other='000000000000000000000000000001';
const review={origin:'https://getmybonus.ca',campaign:slug,documentToken:'00000000-0000-0000-0000-000000000001',attemptId:'00000000-0000-0000-0000-000000000002',queueId:'row-1',code,product:'$100 Vanilla prepaid card',reward:'Walmart eGift Card',cardMerchant:'Walmart',valueRecent:'15.00',email:'fixture@example.invalid',terms:true};
const target={origin:review.origin,campaign:slug,documentToken:'00000000-0000-0000-0000-000000000003'};
const card={cardMerchant:'Walmart',valueRecent:'15.00',gcNumber:'000012345678',gcPin:'0000',sourceRedemptionCode:code};
const key=n=>L.key(slug,n);
const lock={request:async(n,o,f)=>{assert.equal(n,L.editLock);return f({});}};
function store(){
 const map=new Map([[key('queue'),JSON.stringify([{id:'row-1',code,state:'queued',created:7},{id:'row-2',code:other,state:'queued',created:8}])],[key('email'),review.email]]);
 return {map,getItem:k=>map.get(k)??null,setItem(k,v){map.set(k,v);},removeItem(k){map.delete(k);}};
}
const read=(s,n)=>JSON.parse(s.getItem(key(n))||'null');
const start=(s,fn=()=>true,ctx=()=>true,r=review)=>T.startAttempt(s,lock,r,ctx,fn);
const reconcile=(s,c=card,ctx=()=>true,id=review.attemptId)=>T.reconcileSuccess(s,lock,target,id,c,ctx);
test('one fresh reviewed invocation only after durable pending intent and queue readback',async()=>{
 const s=store();let calls=0;
 assert.deepEqual(await start(s,()=>{calls++;assert.equal(read(s,'queue')[0].state,'pending');assert.equal(read(s,'active').attempt.code,code);return true;}),{ok:true,status:'pending'});
 assert.equal((await start(s,()=>{calls++;return true;})).reason,'unresolved');
 assert.equal(calls,1);assert.equal(read(s,'queue')[1].state,'queued');
});
test('unreviewed or stale authorization, changed email, duplicate and capacity do not invoke',async()=>{
 for(const change of [{terms:false},{code:other},{queueId:'row-2'},{email:'wrong@example.invalid'},{documentToken:'stale'}]){
  const s=store();assert.equal((await start(s,()=>{throw Error('must not invoke')},()=>true,{...review,...change})).ok,false);assert.equal(s.getItem(key('active')),null);
 }
 const s=store();s.map.set(key('history'),JSON.stringify([{code}]));
 assert.equal((await start(s,()=>{throw Error('must not invoke')})).reason,'duplicate');
 const full=store();full.map.set(key('giftcards'),JSON.stringify(Array.from({length:999},()=>({gcNumber:'fixture'}))));
 assert.equal((await start(full)).reason,'capacity');
});
test('each failed or mismatched pending write prevents invocation; no automatic rollback',async()=>{
 for(const field of ['active','queue'])for(const mode of ['throw','mismatch']){
  const s=store(),set=s.setItem.bind(s);s.setItem=(k,v)=>{if(k===key(field)){if(mode==='throw')throw Error('quota');return;}set(k,v);};
  let calls=0;assert.equal((await start(s,()=>{calls++;return true;})).ok,false);assert.equal(calls,0);
  if(field==='queue')assert.equal(read(s,'active').attempt.attemptId,review.attemptId);
 }
 const s=store();let checks=0,calls=0;
 assert.equal((await start(s,()=>{calls++;return true;},()=>++checks<3)).reason,'pending-unknown');
 assert.equal(calls,0);assert.ok(read(s,'active'));
});
test('failed or uncertain callback remains pending and blocks replay',async()=>{
 const s=store();let calls=0;
 assert.equal((await start(s,()=>{calls++;throw Error('unknown')})).reason,'pending-unknown');
 assert.equal(read(s,'queue')[0].state,'pending');
 assert.equal((await start(s,()=>{calls++;return true;})).reason,'unresolved');
 assert.equal(calls,1);
});
test('exact linked success only; no unrelated reward or queue advancement',async()=>{
 const s=store();await start(s);
 for(const bad of [{...card,sourceRedemptionCode:other},{...card,valueRecent:'10.00'},{...card,cardMerchant:'Other'},{...card,gcPin:''}]){
  assert.equal((await reconcile(s,bad)).reason,'reward-mismatch');
  assert.equal(s.getItem(key('giftcards')),null);assert.equal(read(s,'queue')[0].state,'pending');
 }
 assert.equal((await reconcile(s,card,()=>true,'00000000-0000-0000-0000-000000000004')).reason,'unresolved');
 assert.deepEqual(await reconcile(s),{ok:true,status:'complete'});
 assert.equal(read(s,'giftcards')[0].sourceRedemptionCode,code);
 assert.equal(read(s,'giftcards')[0].gcPin,'0000');
 assert.equal(read(s,'history')[0].giftKey,read(s,'giftcards')[0].key);
 assert.equal(read(s,'queue')[0].state,'complete');assert.equal(read(s,'queue')[1].state,'queued');assert.equal(s.getItem(key('active')),null);
 assert.equal((await reconcile(s)).ok,false);assert.equal(read(s,'giftcards').length,1);
});
test('capture failures at each write preserve intent and permit exact idempotent recovery',async()=>{
 for(const field of ['giftcards','history','queue','active']){
  const s=store();await start(s);const set=s.setItem.bind(s),remove=s.removeItem.bind(s);
  s.setItem=(k,v)=>{if(k===key(field))throw Error('quota');set(k,v);};
  s.removeItem=k=>{if(k===key(field))throw Error('quota');remove(k);};
  assert.equal((await reconcile(s)).ok,false);assert.ok(read(s,'active'));
  s.setItem=set;s.removeItem=remove;
  assert.deepEqual(await reconcile(s),{ok:true,status:'complete'});
  assert.equal(read(s,'giftcards').length,1);assert.equal(read(s,'history').length,1);
  assert.equal(read(s,'queue')[1].state,'queued');assert.equal(s.getItem(key('active')),null);
 }
});
test('credential/source or history linkage conflict cannot overwrite captured records',async()=>{
 const s=store();await start(s);
 s.map.set(key('giftcards'),JSON.stringify([{...card,sourceRedemptionCode:other,slug}]));
 assert.equal((await reconcile(s)).reason,'reward-conflict');assert.equal(read(s,'giftcards')[0].sourceRedemptionCode,other);
 s.map.delete(key('giftcards'));s.map.set(key('history'),JSON.stringify([{code,giftKey:'different'}]));
 assert.equal((await reconcile(s)).reason,'history-conflict');assert.equal(read(s,'history')[0].giftKey,'different');
});

test('null email and an existing linked reward independently block new submission',async()=>{
 const s=store();s.map.delete(key('email'));
 assert.equal((await start(s,()=>{throw Error('must not invoke')},()=>true,{...review,email:null})).reason,'invalid-review');
 const duplicate=store();duplicate.map.set(key('giftcards'),JSON.stringify([{...card,slug}]));
 assert.equal((await start(duplicate,()=>{throw Error('must not invoke')})).reason,'duplicate');
 assert.equal(duplicate.getItem(key('active')),null);
});
test('capture snapshots observed credentials before async ownership and rejects inconsistent stored keys',async()=>{
 const s=store();await start(s);
 const mutable={...card};
 const changingLock={request:async(n,o,f)=>{mutable.gcPin='9999';return f({});}};
 assert.deepEqual(await T.reconcileSuccess(s,changingLock,target,review.attemptId,mutable,()=>true),{ok:true,status:'complete'});
 assert.equal(read(s,'giftcards')[0].gcPin,'0000');
 const conflict=store();await start(conflict);
 conflict.map.set(key('giftcards'),JSON.stringify([{...card,gcPin:'9999',key:'000012345678|0000',sourceRedemptionCode:other,slug}]));
 assert.equal((await reconcile(conflict)).reason,'reward-conflict');
});

test('pending selection is masked, attempt-specific and absent without durable intent',async()=>{
 const s=store();assert.equal(T.pendingSelection(s,slug),null);
 await start(s);
 assert.deepEqual(T.pendingSelection(s,slug),{attemptId:review.attemptId,last4:code.slice(-4)});
 assert.equal(T.pendingSelection(s,'CA1126PKIZ'),null);
 await reconcile(s);
 assert.equal(T.pendingSelection(s,slug),null);
});


test('capture readback mismatch at each critical write keeps intent and allows explicit exact reconciliation',async()=>{
 for(const field of ['giftcards','history','queue','active']){
  const s=store();await start(s);
  const set=s.setItem.bind(s),remove=s.removeItem.bind(s);
  s.setItem=(k,v)=>{if(k!==key(field))set(k,v);};
  s.removeItem=k=>{if(k!==key(field))remove(k);};
  assert.equal((await reconcile(s)).reason,'capture-unknown');assert.ok(read(s,'active'));
  assert.equal((await start(s,()=>{throw Error('must not invoke')})).reason,'unresolved');
  s.setItem=set;s.removeItem=remove;
  assert.deepEqual(await reconcile(s),{ok:true,status:'complete'});
  assert.equal(read(s,'giftcards').length,1);assert.equal(read(s,'history').length,1);
  assert.equal(read(s,'queue')[1].state,'queued');assert.equal(s.getItem(key('active')),null);
 }
});
test('two overlapping owners cannot both enter the same durable attempt',async()=>{
 const s=store();let held=false,calls=0;
 const locks={request:async(n,o,fn)=>{
  assert.equal(n,L.editLock);assert.deepEqual(o,{mode:'exclusive',ifAvailable:true});
  if(held)return fn(null);held=true;
  try{return await fn({});}finally{held=false;}
 }};
 const invoke=()=>{calls++;return true;};
 const [a,b]=await Promise.all([T.startAttempt(s,locks,review,()=>true,invoke),
  T.startAttempt(s,locks,{...review,attemptId:'00000000-0000-0000-0000-000000000005'},()=>true,invoke)]);
 assert.deepEqual(a,{ok:true,status:'pending'});assert.equal(b.reason,'busy');assert.equal(calls,1);
 assert.equal(read(s,'active').attempt.attemptId,review.attemptId);assert.equal(read(s,'queue')[1].state,'queued');
});

test('reverse history gift link to a different source blocks capture before writes',async()=>{
 const s=store();await start(s);
 s.map.set(key('history'),JSON.stringify([{code:other,giftKey:'000012345678|0000'}]));
 const before=[...s.map];
 assert.equal((await reconcile(s)).reason,'history-conflict');
 assert.deepEqual([...s.map],before);
});

function legacyStore(){
 const s=store(),rows=read(s,'queue');
 rows[0]={...rows[0],state:'pending',submitted:11};
 s.map.set(key('queue'),JSON.stringify(rows));
 s.map.set(key('active'),JSON.stringify({id:'row-1',code,phase:'submitted',ts:12}));
 return s;
}
const captureLegacy=(s,c=card,ctx=()=>true,owner=lock,selection=T.legacySnapshot(s,slug))=>T.reconcileLegacy(s,owner,target,selection,c,ctx);
test('legacy exact linked capture is distinct from reviewed intent, preserves strings and unrelated queue',async()=>{
 const s=legacyStore();
 assert.deepEqual(T.pendingSelection(s,slug),{kind:'legacy',last4:code.slice(-4)});
 assert.equal((await reconcile(s)).ok,false);
 assert.equal((await start(s,()=>{throw Error('must not invoke')})).reason,'unresolved');
 assert.deepEqual(await captureLegacy(s),{ok:true,status:'complete'});
 assert.equal(read(s,'giftcards')[0].gcNumber,card.gcNumber);assert.equal(read(s,'giftcards')[0].gcPin,card.gcPin);
 assert.equal(read(s,'queue')[1].state,'queued');assert.equal(read(s,'active'),null);
 assert.equal((await captureLegacy(s)).ok,false);
});
test('legacy identity, exact snapshot, competing owner and locks fail closed',async()=>{
 for(const mutate of [
  s=>s.map.set(key('active'),JSON.stringify({id:'row-1',code,phase:'processing',ts:12})),
  s=>s.map.set(key('active'),JSON.stringify({id:'row-1',code,phase:'submitted',ts:12,schema:'unknown'})),
  s=>s.map.set(key('lock'),'garbage'),
  s=>s.map.set(key('queue'),JSON.stringify([...read(s,'queue'),{id:'another',code,state:'queued'}])),
  s=>s.map.set(key('queue'),JSON.stringify([...read(s,'queue'),{id:'row-1',code:other,state:'queued'}])),
  s=>s.map.set(key('queue'),JSON.stringify(read(s,'queue').map((r,i)=>i?{...r,state:'processing'}:r))),
  s=>s.map.set(key('active'),JSON.stringify({id:'wrong',code,phase:'submitted',ts:12}))
 ]){
  const s=legacyStore();mutate(s);const before=[...s.map];
  assert.equal((await captureLegacy(s)).ok,false);assert.deepEqual([...s.map],before);
 }
 const s=legacyStore(),selection=T.legacySnapshot(s,slug);
 s.map.set(key('email'),'changed@example.invalid');const before=[...s.map];
 assert.equal((await captureLegacy(s,card,()=>true,lock,selection)).ok,false);
 assert.equal((await captureLegacy(s,{...card,sourceRedemptionCode:other})).ok,false);
 assert.equal((await captureLegacy(s,card,()=>true,{request:async(n,o,f)=>f(null)})).reason,'busy');
 assert.deepEqual([...s.map],before);
});
test('legacy all four thrown and ignored writes retain active and support fresh exact partial recovery',async()=>{
 for(const field of ['giftcards','history','queue','active'])for(const mode of ['throw','ignore']){
  const s=legacyStore(),set=s.setItem.bind(s),remove=s.removeItem.bind(s);
  const fault=()=>{if(mode==='throw')throw Error('quota');};
  s.setItem=(k,v)=>k===key(field)?fault():set(k,v);
  s.removeItem=k=>k===key(field)?fault():remove(k);
  assert.equal((await captureLegacy(s)).reason,'capture-unknown');assert.ok(read(s,'active'));
  s.setItem=set;s.removeItem=remove;
  assert.deepEqual(await captureLegacy(s),{ok:true,status:'complete'});
  assert.equal(read(s,'giftcards').length,1);assert.equal(read(s,'history').length,1);
  assert.equal(read(s,'queue')[1].state,'queued');assert.equal(read(s,'active'),null);
 }
});
test('legacy hash-only history requires exact corroborating gift and rejects conflicting hash or source',async()=>{
 const k='000012345678|0000',h=await L.historyHash(code);
 for(const mode of ['unlinked','corroborated','conflicting-hash','conflicting-code']){
  const s=legacyStore();
  const row={h,giftKey:k,last4:code.slice(-4)};
  if(mode!=='unlinked')s.map.set(key('giftcards'),JSON.stringify([{...card,slug,key:k}]));
  if(mode==='conflicting-hash'){row.code=code;row.h='wrong';}
  if(mode==='conflicting-code')row.code=other;
  s.map.set(key('history'),JSON.stringify([row]));
  const before=[...s.map],result=await captureLegacy(s);
  if(mode==='corroborated'){assert.equal(result.ok,true);assert.equal(read(s,'history').length,1);}
  else{assert.equal(result.ok,false);assert.deepEqual([...s.map],before);}
 }
});
test('post-clear changed context reports uncertainty without re-enabling capture',async()=>{
 const s=legacyStore();
 assert.equal((await captureLegacy(s,card,(_t,completed)=>!completed)).reason,'capture-unknown');
 assert.equal(read(s,'active'),null);assert.equal(read(s,'queue')[0].state,'complete');
 assert.equal((await captureLegacy(s)).ok,false);
});

test('legacy active clear that succeeds before throwing verifies durable linked state read-only but reports uncertainty',async()=>{
 const s=legacyStore(),remove=s.removeItem.bind(s);let clears=0;
 s.removeItem=k=>{remove(k);if(k===key('active')){clears++;throw Error('interrupted clear');}};
 assert.deepEqual(await captureLegacy(s),{ok:false,reason:'capture-unknown',durableComplete:true});
 assert.equal(read(s,'active'),null);assert.equal(read(s,'queue')[0].state,'complete');
 assert.equal(read(s,'history').length,1);assert.equal(read(s,'giftcards').length,1);
 assert.equal((await captureLegacy(s)).ok,false);assert.equal(clears,1);
});

test('legacy capacity, same-source and same-credential conflicts do not write',async()=>{
 for(const mutate of [
   s=>s.map.set(key('giftcards'),JSON.stringify(Array.from({length:999},(_,i)=>({gcNumber:'other-'+i,gcPin:'fixture'})))),
   s=>s.map.set(key('history'),JSON.stringify(Array.from({length:999},()=>({code:other})))),
   s=>s.map.set(key('giftcards'),JSON.stringify([{...card,slug,sourceRedemptionCode:other}])),
   s=>s.map.set(key('giftcards'),JSON.stringify([{...card,slug,gcPin:'9999'}])),
   s=>s.map.set(key('queue'),JSON.stringify(read(s,'queue').map((r,i)=>i?r:{...r,state:'complete'})))
 ]){
   const s=legacyStore();mutate(s);const before=[...s.map];
   assert.equal((await captureLegacy(s)).ok,false);assert.deepEqual([...s.map],before);
 }
});

test('legacy same suffix is not source identity and cannot authorize capture',async()=>{
 const s=legacyStore(),sameSuffix='1'+code.slice(1);
 assert.equal(sameSuffix.slice(-4),code.slice(-4));assert.notEqual(sameSuffix,code);
 const before=[...s.map];
 assert.equal((await captureLegacy(s,{...card,sourceRedemptionCode:sameSuffix})).ok,false);
 assert.deepEqual([...s.map],before);
});
