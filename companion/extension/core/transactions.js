/* Shared v15-compatible transaction persistence. Fixture-verified before
 * integration. This module does not discover, click, fill or submit merchant
 * controls; the foreground adapter must bind the reviewed UI and native action.
 */
(() => {
  'use strict';
  const D=globalThis.RewardsIdentity,L=globalThis.RewardsLegacy;
  const schema='rewards.pending/1';
  const names=['queue','history','giftcards','active','lock','email'];
  const states=['queued','processing','pending','complete','error','duplicate'];
  const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(s);
  const bounded=(s,n=200)=>typeof s==='string'&&s.length>0&&s.length<=n&&s===s.trim();
  const money=s=>typeof s==='string'&&/^\d+(?:\.\d{2})$/.test(s)&&Number(s)>0;
  const norm=s=>typeof s==='string'?s.replace(/\s+/g,' ').trim():'';
  const fail=reason=>({ok:false,reason});
  function validReview(r){
    return !!r&&D.allowedOrigin(r.origin)&&D.origins[r.origin]===r.campaign&&uuid(r.documentToken)&&uuid(r.attemptId)&&
      bounded(r.queueId,128)&&L.barcode(r.code)&&bounded(r.product)&&bounded(r.reward)&&bounded(r.cardMerchant)&&money(r.valueRecent)&&
      typeof r.email==='string'&&L.normalizedEmail(r.email)===r.email&&r.terms===true;
  }
  function exactReview(r){
    const {origin,campaign,documentToken,attemptId,queueId,code,product,reward,cardMerchant,valueRecent,email,terms}=r;
    return {origin,campaign,documentToken,attemptId,queueId,code,product,reward,cardMerchant,valueRecent,email,terms};
  }
  const occupied=x=>x!==null&&x!=='null';
  function cache(storage,slug){
    const raw=L.readSnapshot(storage,slug,names);
    const queue=L.decodeRows(raw.queue),history=L.decodeRows(raw.history),gifts=L.decodeRows(raw.giftcards);
    if(queue.some(r=>!states.includes(r.state)||!L.barcode(r.code)))throw Error('invalid-cache');
    return {raw,queue,history,gifts};
  }
  function current(storage,slug,raw,contextValid,review){
    return contextValid(review)===true&&L.unchanged(storage,slug,raw);
  }
  function save(storage,slug,raw,name,value){
    const next=value===null?null:JSON.stringify(value);
    L.checkedWrite(storage,L.key(slug,name),next);
    raw[name]=next;
  }
  async function owned(locks,fn){
    if(!locks||typeof locks.request!=='function')return fail('lock-unavailable');
    try{return await locks.request(L.editLock,{mode:'exclusive',ifAvailable:true},lock=>lock?fn():fail('busy'));}
    catch{return fail('operation-unknown');}
  }
  // Call only from a new explicit final user authorization. No automatic
  // retries, no resume of persisted intent, and no callback before readback.
  async function startAttempt(storage,locks,review,contextValid,invokeOnce){
    if(!validReview(review)||typeof contextValid!=='function'||typeof invokeOnce!=='function')return fail('invalid-review');
    const r=Object.freeze(exactReview(review));
    return owned(locks,async()=>{
      let attempted=false;
      try{
        if(contextValid(r)!==true)return fail('context-changed');
        const {raw,queue,history,gifts}=cache(storage,r.campaign);
        if(occupied(raw.active)||occupied(raw.lock)||queue.some(row=>['pending','processing'].includes(row.state)))return fail('unresolved');
        const matches=queue.filter(row=>row.id===r.queueId);
        if(matches.length!==1||matches[0].code!==r.code||matches[0].state!=='queued'||raw.email!==r.email)return fail('review-changed');
        if(history.length>=999||gifts.length>=999)return fail('capacity');
        if(gifts.some(row=>row.sourceRedemptionCode===r.code)||await L.historyMatcher(history)(r.code))return fail('duplicate');
        if(queue.some(row=>row.id!==r.queueId&&row.code===r.code&&!['error','duplicate'].includes(row.state)))return fail('duplicate');
        if(!current(storage,r.campaign,raw,contextValid,r))return fail('context-changed');
        const ts=Date.now();
        // v15-compatible pending fields. "submitted" denotes conservative
        // possible submission from this point, not proof a click happened.
        const active={id:r.queueId,code:r.code,phase:'submitted',ts,schema,attempt:r};
        attempted=true;save(storage,r.campaign,raw,'active',active);
        if(!current(storage,r.campaign,raw,contextValid,r))return fail('pending-unknown');
        save(storage,r.campaign,raw,'queue',queue.map(row=>row.id===r.queueId?{...row,state:'pending',note:'Awaiting verified outcome',submitted:ts,updated:ts}:row));
        if(!current(storage,r.campaign,raw,contextValid,r))return fail('pending-unknown');
        // A synchronous native action supplied by the foreground adapter.
        // Any error/false result remains unresolved, never auto-requeued.
        return invokeOnce(r)===true?{ok:true,status:'pending'}:fail('pending-unknown');
      }catch{return fail(attempted?'pending-unknown':'unreadable-cache');}
    });
  }
  function giftKey(card){
    return norm(card.gcNumber).replace(/\s+/g,'').toUpperCase()+'|'+norm(card.gcPin).replace(/\s+/g,'').toUpperCase();
  }
  function validCard(card,r){
    return !!card&&card.sourceRedemptionCode===r.code&&norm(card.cardMerchant).toUpperCase()===norm(r.cardMerchant).toUpperCase()&&
      card.valueRecent===r.valueRecent&&bounded(card.gcNumber,512)&&bounded(card.gcPin,128);
  }
  function activeAttempt(raw){
    const a=JSON.parse(raw.active||'null');
    if(!a||a.schema!==schema||a.phase!=='submitted'||!validReview(a.attempt)||a.id!==a.attempt.queueId||a.code!==a.attempt.code)return null;
    return a.attempt;
  }
  // Legacy intent is never converted into a reviewed submission.
  function legacyIntent(raw,queue){
    const a=JSON.parse(raw.active||'null');
    if(!a||Object.keys(a).length!==4||!['id','code','phase','ts'].every(k=>Object.hasOwn(a,k))||
       !bounded(a.id,128)||!L.barcode(a.code)||a.phase!=='submitted'||!Number.isSafeInteger(a.ts)||a.ts<=0||occupied(raw.lock))return null;
    const matches=queue.filter(row=>row.id===a.id||row.code===a.code);
    if(matches.length!==1||matches[0].id!==a.id||matches[0].code!==a.code||!['pending','complete'].includes(matches[0].state)||
       !Number.isSafeInteger(matches[0].submitted)||matches[0].submitted<=0||
       queue.some(row=>row!==matches[0]&&['pending','processing'].includes(row.state)))return null;
    return {queueId:a.id,code:a.code};
  }
  function legacySnapshot(storage,slug){
    try{const {raw,queue}=cache(storage,slug),intent=legacyIntent(raw,queue);return intent?Object.freeze({raw:Object.freeze(raw),intent:Object.freeze(intent)}):null;}
    catch{return null;}
  }
  const validLegacyCard=(card,r)=>!!card&&card.sourceRedemptionCode===r.code&&bounded(card.cardMerchant)&&money(card.valueRecent)&&
    bounded(card.gcNumber,512)&&bounded(card.gcPin,128);
  // A masked selection for the foreground workspace only, not diagnostics.
  function pendingSelection(storage,slug){
    try{
      const r=activeAttempt({active:storage.getItem(L.key(slug,'active'))});
      if(r?.campaign===slug)return {attemptId:r.attemptId,last4:r.code.slice(-4)};
      const legacy=legacySnapshot(storage,slug);
      return legacy?{kind:'legacy',last4:legacy.intent.code.slice(-4)}:null;
    }catch{return null;}
  }
  // Explicit reconciliation of a visible, exact linked success. Recovery is
  // idempotent: gift -> history -> queue -> clear intent; never navigate.
  async function reconcileSuccess(storage,locks,target,attemptId,card,contextValid){
    if(!uuid(attemptId))return fail('invalid-target');
    return capture(storage,locks,target,attemptId,card,contextValid,null);
  }
  async function reconcileLegacy(storage,locks,target,selection,card,contextValid){
    if(!selection?.raw||!selection?.intent)return fail('invalid-target');
    return capture(storage,locks,target,null,card,contextValid,selection);
  }
  async function capture(storage,locks,target,attemptId,card,contextValid,legacy){
    if(!target||!D.allowedOrigin(target.origin)||D.origins[target.origin]!==target.campaign||!uuid(target.documentToken)||typeof contextValid!=='function')return fail('invalid-target');
    const t=Object.freeze({origin:target.origin,campaign:target.campaign,documentToken:target.documentToken,attemptId});
    const observed=Object.freeze({cardMerchant:card?.cardMerchant,valueRecent:card?.valueRecent,gcNumber:card?.gcNumber,gcPin:card?.gcPin,sourceRedemptionCode:card?.sourceRedemptionCode});
    return owned(locks,async()=>{
      let attempted=false,finalExpected=null;
      try{
        if(contextValid(t)!==true)return fail('context-changed');
        const {raw,queue,history,gifts}=cache(storage,t.campaign);
        let r;
        if(legacy){
          const intent=legacyIntent(raw,queue);
          if(!intent||!names.every(n=>raw[n]===legacy.raw[n])||intent.code!==legacy.intent.code||intent.queueId!==legacy.intent.queueId)return fail('unresolved');
          r={...intent,campaign:t.campaign};
        }else{
          r=activeAttempt(raw);
          if(!r||r.attemptId!==attemptId||r.origin!==t.origin||r.campaign!==t.campaign||occupied(raw.lock))return fail('unresolved');
        }
        if(!(legacy?validLegacyCard(observed,r):validCard(observed,r)))return fail('reward-mismatch');
        const matchesCard=row=>legacy?validLegacyCard(row,r)&&['cardMerchant','valueRecent','gcNumber','gcPin'].every(k=>row[k]===observed[k]):validCard(row,r);
        const matches=queue.filter(row=>row.id===r.queueId);
        if(matches.length!==1||matches[0].code!==r.code||!['pending','complete'].includes(matches[0].state)||
          queue.some(row=>row.id!==r.queueId&&['pending','processing'].includes(row.state)))return fail('queue-conflict');
        const k=giftKey(observed),sameGift=gifts.filter(row=>giftKey(row)===k),sameSource=gifts.filter(row=>row.sourceRedemptionCode===r.code);
        if(gifts.some(row=>row.key===k&&giftKey(row)!==k))return fail('reward-conflict');
        if(sameGift.length>1||sameSource.length>1||sameGift.some(row=>!matchesCard(row)||(row.key&&row.key!==k)||row.slug!==r.campaign)||sameSource.some(row=>giftKey(row)!==k))return fail('reward-conflict');
        const {hash,rows:matchedHistory}=await L.historyMatches(history,r.code);
        if(matchedHistory.length>1||matchedHistory.some(row=>row.giftKey!==k||(row.code&&row.code!==r.code))||
          history.some(row=>row.giftKey===k&&!matchedHistory.includes(row)))return fail('history-conflict');
        if(legacy){
          if(sameGift.some(row=>row.key!==k))return fail('reward-conflict');
          // A hash-only row is corroboration, not source identity. Reject
          // conflicting supplied hashes and unverifiable SHA-only history.
          if(history.some(row=>typeof row.h==='string'&&/^[a-f0-9]{64}$/.test(row.h))&&!/^[a-f0-9]{64}$/.test(hash))return fail('history-conflict');
          for(const row of matchedHistory){
            if(Object.hasOwn(row,'code')&&row.code!==r.code)return fail('history-conflict');
            if(Object.hasOwn(row,'h')&&!(await L.historyMatches([{h:row.h}],r.code)).rows.length)return fail('history-conflict');
            if(Object.hasOwn(row,'last4')&&row.last4!==r.code.slice(-4))return fail('history-conflict');
            if(!Object.hasOwn(row,'code')&&(!sameGift.length||sameGift[0].key!==k))return fail('history-conflict');
          }
        }
        if(matches[0].state==='complete'&&(!sameGift.length||!matchedHistory.length))return fail('queue-conflict');
        if((!sameGift.length&&gifts.length>=999)||(!matchedHistory.length&&history.length>=999))return fail('capacity');
         if(!current(storage,t.campaign,raw,contextValid,t))return fail('context-changed');
        const ts=Date.now();
        const write=(name,value)=>{
          if(!current(storage,t.campaign,raw,contextValid,t))throw Error('context-changed');
          attempted=true;save(storage,t.campaign,raw,name,value);
        };
        if(!sameGift.length)write('giftcards',[...gifts,{key:k,cardMerchant:norm(observed.cardMerchant),valueRecent:observed.valueRecent,gcNumber:norm(observed.gcNumber),gcPin:norm(observed.gcPin),sourceRedemptionCode:r.code,slug:r.campaign,ts}]);
        if(!matchedHistory.length)write('history',[...history,{h:hash,code:r.code,last4:r.code.slice(-4),ts,giftKey:k}]);
        if(matches[0].state!=='complete')write('queue',queue.map(row=>row.id===r.queueId?{...row,state:'complete',note:'Verified reward captured',updated:ts}:row));
        finalExpected={...raw,active:null};
        write('active',null);
        const persisted=L.unchanged(storage,t.campaign,finalExpected);
        if(!persisted||contextValid(t,true)!==true)return fail('capture-unknown');
        return {ok:true,status:'complete'};
      }catch{
        // A clear may have succeeded before an exception. Read only; never
        // recreate intent or repeat a mutation. The interrupted result remains
        // uncertain even when the complete linked cache is verified.
        if(legacy&&finalExpected){
          try{
            if(L.unchanged(storage,t.campaign,finalExpected)&&contextValid(t,true)===true)
              return {ok:false,reason:'capture-unknown',durableComplete:true};
          }catch{}
        }
        return fail(attempted?'capture-unknown':'unreadable-cache');
      }
    });
  }
  globalThis.RewardsTransactions=Object.freeze({validReview,exactReview,startAttempt,reconcileSuccess,reconcileLegacy,legacySnapshot,pendingSelection});
})();
