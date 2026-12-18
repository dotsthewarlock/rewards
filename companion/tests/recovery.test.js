import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {execFileSync} from 'node:child_process';
import '../extension/core/identity.js';
import '../extension/core/legacy.js';
import '../extension/core/transactions.js';
const L=globalThis.RewardsLegacy,slug='CA1226VANW',scope=crypto.randomUUID(),key=n=>L.key(slug,n);
const code='0'.repeat(29)+'1',locks={request:(name,options,fn)=>{assert.equal(name,L.editLock);return fn({})}};
function fixture(phase='processing'){
 const rows=Array.from({length:9},(_,i)=>({id:'1234_abc'+i,code:String(i+1).padStart(30,'0'),state:i?'queued':'processing',note:'',created:1,updated:2}));
 const data=new Map([[key('queue'),JSON.stringify(rows)],[key('active'),JSON.stringify({id:'1234_abc0',code,phase,ts:2})],
 [key('history'),'[]'],[key('giftcards'),'[]'],['bs_rewards:CA1126VANW:queue','nov']]);
 return {data,getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
}
const snap=s=>L.details(s,slug,scope).queueSnapshot;
const run=(s,op='resetRun',snapshot=snap(s),owner=locks)=>L.editCache(s,owner,slug,op,op==='clearRun'?{snapshot,confirmed:true}:{snapshot},()=>true,scope);
test('exact 0.6.1 reproduces stuck 8 ready + 1 processing; verified pre-intent reset',async()=>{
 const ctx=vm.createContext({crypto});
 for(const file of ['identity','legacy'])vm.runInContext(execFileSync('git',['show','5fccaae244811cadcca1170cbdd32969663afff6:companion/extension/core/'+file+'.js'],{encoding:'utf8'}),ctx);
 const old=ctx.RewardsLegacy,s=fixture(),summary=old.summary(s,slug);
 assert.equal(summary.queue.queued,8);assert.equal(summary.queue.processing,1);
 assert.equal(summary.emailConfigured,false);assert.equal(old.details(s,slug,scope).queueBlock,'active');
 assert.equal(old.validEdit('resetRun',{snapshot:snap(s)}),false);
 assert.ok((await run(s)).ok);
 assert.equal(L.summary(s,slug).queue.queued,9);assert.equal(L.summary(s,slug).unresolved,false);
 assert.equal(JSON.parse(s.getItem(key('queue')))[0].code,code);
});
test('uncertain outcome isolated; clear requires exact confirmation and keeps holds, preferences, other campaigns',async()=>{
 const s=fixture('submitted');s.setItem(key('email'),'test@example.invalid');
 assert.ok((await run(s)).ok);assert.equal(L.summary(s,slug).queue.queued,8);
 assert.equal(L.validEdit('clearRun',{snapshot:snap(s)}),false);
 const token=snap(s);s.setItem(key('history'),'[{"code":"'+('9'.repeat(30))+'"}]');
 assert.equal((await run(s,'clearRun',token)).reason,'stale-selection');
 assert.ok((await run(s,'clearRun')).ok);
 assert.equal(s.getItem(key('queue')),'[]');assert.equal(s.getItem(key('email')),'test@example.invalid');
 assert.equal(s.getItem('bs_rewards:CA1126VANW:queue'),'nov');
 assert.equal(L.summary(s,slug).history,1);
 assert.equal((await L.previewImport(s,slug,code)).duplicates,1);
 assert.equal((await L.editCache(s,locks,slug,'importQueue',code,()=>true,scope)).queued,0);
 assert.equal(s.getItem(key('queue')),'[]');
 const review={origin:'https://getmybonus.ca',campaign:slug,code,documentToken:scope,attemptId:crypto.randomUUID(),queueId:'1234_abc0',email:'test@example.invalid',terms:true,cardMerchant:'Walmart',product:'Vanilla',reward:'Walmart',valueRecent:'15.00'};
 s.setItem(key('queue'),JSON.stringify([{id:'1234_abc0',state:'queued',code}]));
 const result=await globalThis.RewardsTransactions.startAttempt(s,locks,review,()=>true,()=>{throw Error('replay')});
 assert.equal(result.reason,'duplicate');
});
test('failed journal write, interrupted queue change, competing owner, stale lock, malformed storage',async()=>{
 const s=fixture('submitted'),initial=[...s.data];
 assert.equal((await run(s,'resetRun',snap(s),{request:(n,o,f)=>f(null)})).reason,'edit-busy');
 s.setItem(key('lock'),JSON.stringify({tab:'x',ts:Date.now()}));assert.equal((await run(s)).reason,'legacy-busy');
 s.removeItem(key('lock'));const write=s.setItem;
 s.setItem=()=>{throw Error('quota')};assert.equal((await run(s)).ok,false);assert.deepEqual([...s.data],initial);
 s.setItem=(k,v)=>{if(k===key('queue'))throw Error('interrupt');write(k,v)};
 assert.equal((await run(s)).ok,false);assert.ok(L.held(s.getItem(key('recovery')),slug,code));
 assert.ok(s.getItem(key('active')));s.setItem=write;
 s.setItem(key('lock'),JSON.stringify({tab:'old',ts:1}));assert.ok((await run(s)).ok);
 assert.equal(s.getItem(key('lock')),null);assert.equal(L.summary(s,slug).queue.queued,8);
 s.setItem(key('recovery'),'bad');assert.equal((await run(s,'clearRun')).ok,false);
 assert.equal(L.summary(s,slug).queue.queued,8);
});

test('terminal submission evidence, partial processing and duplicate ready copies stay held',async()=>{
 for(const change of [r=>{delete r.created},r=>{r.id='invalid'},r=>{r.state='error';r.submitted=1},r=>{r.state='error';r.attempt={}}]){
  const s=fixture(),rows=JSON.parse(s.getItem(key('queue')));change(rows[0]);
  if(rows[0].state==='error'){
   s.removeItem(key('active'));rows.push({...rows[1],code});

  }
  s.setItem(key('queue'),JSON.stringify(rows));
  assert.ok((await run(s)).ok);
  assert.ok(L.held(s.getItem(key('recovery')),slug,code));
  assert.ok(!JSON.parse(s.getItem(key('queue'))).some(r=>r.code===code));
  assert.equal((await L.previewImport(s,slug,code)).queued,0);
 }
});
