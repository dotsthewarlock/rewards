/* NONPRODUCTION P0 observation prototype. Evaluated once inside a private
 * lexical bundle on synthetic top-frame fixtures; no engine launch or globals.
 * All private values stay local; only the fixed result below leaves evaluation.
 */
const D=globalThis.RewardsDiscovery,L=globalThis.RewardsLegacy,T=globalThis.RewardsTransactions,S=globalThis.RewardsSuccess;
const names=['queue','history','giftcards','active','lock','email'];
const states=['queued','processing','pending','complete','error','duplicate'];
const obj=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const boundedId=x=>typeof x==='string'&&x.length>0&&x.length<=128&&x===x.trim();
const timestamp=x=>Number.isSafeInteger(x)&&x>0;
const norm=x=>typeof x==='string'?x.replace(/\s+/g,' ').trim():'';
const keyOf=x=>norm(x.gcNumber).replace(/\s+/g,'').toUpperCase()+'|'+norm(x.gcPin).replace(/\s+/g,'').toUpperCase();
const unknown=status=>({schema:'rewards.p0-classifier/1',status,originCampaignMatch:null,visibleConfirmation:null,sourceUnique:null,
  queueValid:null,queued:null,processing:null,pending:null,complete:null,error:null,duplicate:null,other:null,
  sourceRows:null,nonduplicateSourceRows:null,duplicateSourceRows:null,targetIdPresent:null,targetIdCount:null,targetState:null,
  activeKind:null,activePhase:null,activeIdMatches:null,activeCodeMatches:null,activeTimestampValid:null,submittedTimestampValid:null,
  otherUnresolved:null,legacyGuardIdentityMismatch:null,reviewedExpectedRewardMatches:null,legacySelectionShape:null,
  sameSourceGifts:null,sameCredentialGifts:null,matchedHistory:null,hashOnlyHistory:null,hashVerifiable:null,giftConflict:null,historyConflict:null,completeLinked:null,
  lock:null,legacyResident:null,legacyOverlay:null,companionHost:null,installedBuild:'unknown',caller:'unknown',callerIdMatches:null,exclusiveOwnership:'unknown'});
function parseActive(raw){
  try{const a=JSON.parse(raw||'null');return a===null?{a,kind:'absent'}:obj(a)?{a,kind:'other'}:{a:null,kind:'malformed'};}
  catch{return {a:null,kind:'malformed'};}
}
// No accessors invoked on the resident executable; version is an observation,
// never a verified build or a statement about other tabs.
function resident(win){
  const d=Object.getOwnPropertyDescriptor(win,'__BS_REWARDS__');
  if(!d)return 'absent';
  if(!Object.hasOwn(d,'value')||!obj(d.value))return 'unknown';
  const v=Object.getOwnPropertyDescriptor(d.value,'version');
  return v&&Object.hasOwn(v,'value')&&['15','15.1','15.2'].includes(v.value)?v.value:'unknown';
}
function lockKind(raw){
  if(raw===null||raw==='null')return 'absent';
  try{return obj(JSON.parse(raw))?'occupied':'unreadable';}catch{return 'unreadable';}
}
function source(doc){
  const id=D.identity(doc);
  if(!id||id.status!=='recognized'||id.stage!=='success'||!id.signals.bodyMatch||!id.signals.pathMatch||!id.signals.successVisible)return null;
  const roots=[...id.root.querySelectorAll('.confirmation-block')].filter(D.visible);
  if(roots.length!==1)return null;
  const root=roots[0],form=root.closest('.redemption-form'),scope=form&&id.root.contains(form)?form:id.root;
  const walker=doc.createTreeWalker(scope,4),parts=[];let n=0,node;
  while((node=walker.nextNode())){if(++n>3000)return null;if(D.visible(node.parentElement))parts.push(node.nodeValue);}
  const text=norm(parts.join(' ')),labels=[...text.matchAll(/\bEligible\s+Card\s*:/gi)],matches=[...text.matchAll(/\bEligible\s+Card\s*:\s*(\d{30})\b/gi)];
  if(labels.length!==1||matches.length!==1)return null;
  const parsed=S.readSuccess(doc,matches[0][1]);
  if(!parsed.ok)return null;
  return {id,root,card:parsed.card,url:doc.location.href};
}
async function classify(raw,card,origin,campaign,markers){
  const out=unknown('observed');
  Object.assign(out,{originCampaignMatch:true,visibleConfirmation:true,sourceUnique:true,...markers});
  let queue,gifts,history;
  try{queue=L.decodeRows(raw.queue);gifts=L.decodeRows(raw.giftcards);history=L.decodeRows(raw.history);}
  catch{return {...unknown('malformed-cache'),queueValid:false};}
  if(queue.some(r=>!L.barcode(r.code)||!states.includes(r.state)))return {...unknown('malformed-cache'),queueValid:false};
  out.queueValid=true;
  for(const state of states)out[state]=queue.filter(r=>r.state===state).length;
  out.other=0;
  const code=card.sourceRedemptionCode,sourceRows=queue.filter(r=>r.code===code),targets=sourceRows.filter(r=>r.state!=='duplicate');
  out.sourceRows=sourceRows.length;out.nonduplicateSourceRows=targets.length;out.duplicateSourceRows=sourceRows.length-targets.length;
  const target=targets.length===1?targets[0]:null;
  out.targetIdPresent=target?boundedId(target.id):null;
  out.targetIdCount=target&&target.id?queue.filter(r=>r.id===target.id).length:null;
  out.targetState=target?target.state:null;
  const {a,kind}=parseActive(raw.active);out.activeKind=kind;
  if(a){
    out.activePhase=['submitted','processing'].includes(a.phase)?a.phase:'other';
    out.activeIdMatches=target?boundedId(a.id)&&a.id===target.id:null;
    out.activeCodeMatches=L.barcode(a.code)&&a.code===code;
    out.activeTimestampValid=timestamp(a.ts);
    if(Object.keys(a).length===4&&['id','code','phase','ts'].every(k=>Object.hasOwn(a,k))&&boundedId(a.id)&&L.barcode(a.code)&&a.phase==='submitted'&&timestamp(a.ts))out.activeKind='strict-legacy-submitted';
    if(a.schema==='rewards.pending/1'&&a.phase==='submitted'&&T.validReview(a.attempt)&&a.id===a.attempt.queueId&&a.code===a.attempt.code&&a.attempt.origin===origin&&a.attempt.campaign===campaign){
      out.activeKind='valid-reviewed';
      out.reviewedExpectedRewardMatches=norm(card.cardMerchant).toUpperCase()===norm(a.attempt.cardMerchant).toUpperCase()&&card.valueRecent===a.attempt.valueRecent;
    }
  }
  out.submittedTimestampValid=target?timestamp(target.submitted):null;
  out.otherUnresolved=queue.filter(r=>r!==target&&['pending','processing'].includes(r.state)).length;
  // Present-state null-item guard only, not historical caller inference.
  if(targets.length<=1&&kind!=='malformed'&&(!a||['submitted','processing'].includes(a.phase)))
    out.legacyGuardIdentityMismatch=!!((target&&(!target.id||out.targetIdCount!==1))||(a&&(!target||a.schema||a.id!==target.id||a.code!==code))||out.otherUnresolved);
  out.lock=lockKind(raw.lock);
  // Reuse the production strict legacy selection predicate against a private
  // read-only snapshot adapter, not against live storage.
  const store={getItem:k=>{const name=names.find(n=>L.key(campaign,n)===k);return name?raw[name]:null;}};
  out.legacySelectionShape=!!T.legacySnapshot(store,campaign);
  const k=keyOf(card),sameGift=gifts.filter(r=>keyOf(r)===k),sameSource=gifts.filter(r=>r.sourceRedemptionCode===code);
  out.sameSourceGifts=sameSource.length;out.sameCredentialGifts=sameGift.length;
  out.giftConflict=sameGift.length>1||sameSource.length>1||gifts.some(r=>r.key===k&&keyOf(r)!==k)||
    sameGift.some(r=>r.sourceRedemptionCode!==code||r.slug!==campaign||r.key!==k||['cardMerchant','valueRecent','gcNumber','gcPin'].some(f=>r[f]!==card[f]))||sameSource.some(r=>keyOf(r)!==k);
  const {hash,rows:matched}=await L.historyMatches(history,code);
  out.matchedHistory=matched.length;out.hashOnlyHistory=matched.filter(r=>!Object.hasOwn(r,'code')).length;
  out.hashVerifiable=/^[a-f0-9]{64}$/.test(hash);
  let conflict=matched.length>1||history.some(r=>r.giftKey===k&&!matched.includes(r))||(!out.hashVerifiable&&history.some(r=>typeof r.h==='string'&&/^[a-f0-9]{64}$/.test(r.h)));
  for(const row of matched){
    if(row.giftKey!==k||(Object.hasOwn(row,'code')&&row.code!==code)||(Object.hasOwn(row,'last4')&&row.last4!==code.slice(-4))||
       (!Object.hasOwn(row,'code')&&(sameGift.length!==1||out.giftConflict)))conflict=true;
    if(Object.hasOwn(row,'h')&&!(await L.historyMatches([{h:row.h}],code)).rows.length)conflict=true;
  }
  out.historyConflict=!!conflict;
  out.completeLinked=target?.state==='complete'&&sameGift.length===1&&matched.length===1&&!out.giftConflict&&!out.historyConflict;
  return out;
}
async function observe(doc,win){
  try{
    if(win.top!==win)return unknown('unsupported');
    const first=source(doc);if(!first)return unknown('unsupported');
    const snapshot=L.readSnapshot(win.localStorage,first.id.campaign,names);
    if(Object.values(snapshot).some(v=>v!==null&&(typeof v!=='string'||v.length>2000000)))return unknown('unsupported');
    const markers=()=>({legacyResident:resident(win),legacyOverlay:!!doc.getElementById('bsp'),companionHost:!!doc.getElementById('rewards-companion-dev')});
    const observed=markers();
    const result=await classify(snapshot,first.card,first.id.origin,first.id.campaign,observed);
    const last=source(doc);
    if(!last||first.url!==last.url||first.id.root!==last.id.root||first.root!==last.root||first.id.campaign!==last.id.campaign||
      first.id.origin!==last.id.origin||JSON.stringify(first.card)!==JSON.stringify(last.card)||JSON.stringify(observed)!==JSON.stringify(markers())||
      !L.unchanged(win.localStorage,first.id.campaign,snapshot))return unknown('changed');
    return result;
  }catch{return unknown('unavailable');}
}
