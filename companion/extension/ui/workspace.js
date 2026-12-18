import {csv,tsv} from '../core/codec.js';
import {campaignById} from '../core/campaigns.js';
import {esc,button} from './components.js';
import {workspaceQueueView} from './views/workspace-queue.js';
import {workspaceRewardsView} from './views/workspace-rewards.js';
import {workspaceCampaignsView} from './views/workspace-campaigns.js';
import {workspaceSettingsView,diagnosticMessage} from './views/workspace-settings.js';
import '../core/workspace-contract.js';
// Platform-neutral workspace. The transport owns identity, persistence and authorization.
export function mountWorkspace(root,request,{recording=true}={}){
const $=id=>root.getElementById(id);
const marker=root.querySelector('header[data-build-commit]');
const version=marker?.dataset.buildVersion,commit=marker?.dataset.buildCommit;
const build=/^\d+\.\d+\.\d+$/.test(version||'')&&/^[a-f0-9]{40}$/.test(commit||'')?
  Object.freeze({version,commit,distribution:recording?'Chrome extension':'Bookmarklet'}):null;
let screen='queue',state=null,serial=0,draft='',preview=null,page=0,historyPage=0,rewardPage=0,browseTab='cards',browseSearch='',inputVersion=0,emailDraft='',editing=false,reviewed=null,removal=null,removalEpoch=0;
let clearing=null;
let catalog=null,catalogBusy=false,catalogError=false,diagnosticBusy=false;
let revealedReward=null,revealEpoch=0,revealTimer=null;
function hideReward(){revealEpoch++;clearTimeout(revealTimer);revealTimer=null;const shown=!!revealedReward;revealedReward=null;return shown;}
const editMessage={
 'context-changed':'Campaign changed or legacy workspace is open. Refresh before editing.',
 'legacy-busy':'Existing pending, active or locked state. Inspect it before editing. Do not retry an unresolved claim or open legacy v15 while a new attempt is unresolved.',
 'edit-busy':'Another companion edit is in progress. Refresh before retrying.',
 'lock-unavailable':'Safe storage ownership is unavailable in this browser.',
 'invalid-input':'Check the entered value.',
 'unreadable-cache':'Existing cache could not be safely read. No edit was attempted.',
 'cache-changed':'Cache changed during review. Refresh before editing.',
 'stale-selection':'Selection expired or cache changed. Refresh and review again.',
 'removal-not-safe':'No demonstrably unused entries in this selection. All records retained.',
 'edit-outcome-unknown':'Save outcome uncertain. Refresh and inspect the cache before retrying.'
};
const {sameTarget}=globalThis.RewardsWorkspaceContract;
const alive=()=>!root.host||root.host.isConnected;
function discardReview(){
 const old=reviewed;reviewed=null;
 if(old)Promise.resolve(request('cancelFinal',{target:old.target,attemptId:old.review.attemptId})).catch(()=>{});
}
function cancelRemovalReview(old){
 if(old)Promise.resolve(request('editCache',{target:old.target,edit:'cancelRemoval',value:{token:old.token}})).catch(()=>{});
}
function discardRemoval(){
 removalEpoch++;const old=removal;removal=null;cancelRemovalReview(old);
}
async function loadCatalog(refreshPublic=false){
 if(!recording||catalogBusy)return;
 catalogBusy=true;catalogError=false;render();
 try{
   const result=await request(refreshPublic?'refreshCatalog':'getCatalog');
   if(result?.ok)catalog=result.catalog;else {catalogError=true;const saved=await request('getCatalog');if(saved?.ok)catalog=saved.catalog;}
 }catch{catalogError=true;}
 catalogBusy=false;
 if(alive()&&screen==='campaigns'){
   render();
   if(refreshPublic){
     root.querySelector('[data-action="refreshCatalog"]')?.focus({preventScroll:true});
     $('announcement').textContent=catalogError?'Catalog unavailable. Existing records retained.':'Public directory check finished.';
   }
 }
}
function render(){
 const instructionsOpen=$('diagnosticInstructions')?.open;
 const focus=root.activeElement;
 const field=['importDraft','emailDraft','browseSearch'].includes(focus?.id)?focus.id:null;
 const selection=['importDraft','browseSearch'].includes(field)?[focus.selectionStart,focus.selectionEnd]:null;
 const action=focus?.dataset?.action,value=focus?.dataset?.value;
 const r=state?.report,cp=campaignById(r?.campaign);
 $('context').innerHTML='<section class="surface"><strong>'+esc(r?.status==='conflict'?'Campaign mismatch':cp?.name||'No recognized campaign')+'</strong><p>'+esc(r? (r.status==='recognized'?r.campaign+' · ':'')+r.status+' · '+r.stage : state?.ok===false?'Connection unavailable':'Open a supported merchant tab')+'</p></section>';
 $('navigation').innerHTML=['queue','rewards','campaigns','settings'].map(x=>button(x[0].toUpperCase()+x.slice(1),'navigate',{extra:'data-value="'+x+'" '+(screen===x?'aria-current="page"':'')})).join('');
 const body=screen==='queue'?workspaceQueueView({state,recoveryControls:recording,clearing,cp,draft,preview,page,editing,reviewed,removal}):
   screen==='rewards'?workspaceRewardsView({state,browseTab,browseSearch,rewardPage,historyPage,revealedReward}):
   screen==='campaigns'?workspaceCampaignsView({cp,recording,catalog,catalogBusy,catalogError}):
   workspaceSettingsView({state,emailDraft,editing,recording,build,diagnosticBusy});
 $('workspace').innerHTML='<section class="stack">'+body+button('Refresh connection','refresh')+'</section>';
 if(instructionsOpen&&$('diagnosticInstructions'))$('diagnosticInstructions').open=true;
 if(field&&$(field)){const el=$(field);el.focus({preventScroll:true});if(selection)el.setSelectionRange(...selection);}
 else if(action){
   const next=[...root.querySelectorAll('[data-action]')].find(el=>el.dataset.action===action&&el.dataset.value===value&&!el.disabled);
   if(next)next.focus({preventScroll:true});else $('workspace').focus({preventScroll:true});
 }
}
async function refresh(){
 if(hideReward())render();
 const n=++serial;
 try{const s=await request('inspect');if(n!==serial||!alive())return;if(clearing&&(!sameTarget(clearing.target,s?.target)||clearing.snapshot!==s?.details?.queueSnapshot))clearing=null;if(reviewed&&(!sameTarget(reviewed.target,s?.target)||JSON.stringify(state?.report)!==JSON.stringify(s?.report)||JSON.stringify(state?.details)!==JSON.stringify(s?.details)||s?.summary?.unresolved))discardReview();if(removal&&(!sameTarget(removal.target,s?.target)||removal.snapshot!==s?.details?.queueSnapshot||s?.summary?.unresolved))discardRemoval();if(!sameTarget(state?.target,s?.target)){draft='';emailDraft='';preview=null;page=0;historyPage=0;rewardPage=0;browseSearch='';inputVersion++;}else if(JSON.stringify(state?.details)!==JSON.stringify(s?.details))preview=null;state=s;}
 catch{if(n!==serial||!alive())return;discardReview();discardRemoval();clearing=null;state={ok:false};draft='';emailDraft='';preview=null;inputVersion++;}
 render();
}
async function edit(op,value){
 if(editing||!state?.target||state.summary?.unresolved)return;
 discardReview();discardRemoval();
 const selected=state.target,version=inputVersion;
 editing=true;render();
 let result;
 try{result=await request('editCache',{target:selected,edit:op,value});}catch{result={ok:false,reason:'edit-outcome-unknown'};}
 editing=false;
 if(!alive())return;
 if(sameTarget(selected,state?.target)&&result?.ok){
   if(op==='importQueue'&&version===inputVersion){if(result.overflow===0)draft='';preview=null;inputVersion++;}
   if(op==='saveEmail'&&emailDraft===value)emailDraft='';
 }
 await refresh();
 if(!alive())return;
 $('announcement').textContent=result?.ok?(op==='importQueue'?result.queued+' added · '+result.duplicates+' duplicates · '+result.overflow+' over limit':'Preference saved.'):(editMessage[result?.reason]||'Edit outcome uncertain. Refresh and review before retrying.');
}
root.addEventListener('click',async e=>{
 const target=e.target.closest('[data-action]');if(!target||target.disabled)return;
 if(target.dataset.action==='navigate'){clearing=null;hideReward();discardReview();discardRemoval();screen=target.dataset.value;render();$('workspace').focus();if(screen==='campaigns')await loadCatalog();}
 if(target.dataset.action==='refreshCatalog'&&e.isTrusted&&screen==='campaigns')await loadCatalog(true);
 if(target.dataset.action==='refresh'){discardReview();discardRemoval();await refresh();}
 if(target.dataset.action==='queuePage'){page=Number(target.dataset.value);render();$('workspace').focus();}
 if(target.dataset.action==='historyPage'){historyPage=Number(target.dataset.value);render();$('workspace').focus();}
 if(target.dataset.action==='rewardPage'){hideReward();rewardPage=Number(target.dataset.value);render();$('workspace').focus();}
 if(target.dataset.action==='browseTab'){hideReward();browseTab=target.dataset.value;browseSearch='';rewardPage=0;historyPage=0;render();}
 if(target.dataset.action==='reviewRemoval'){
   if(!e.isTrusted||editing||removal||reviewed||screen!=='queue'||!state?.target||state.summary?.unresolved||state.details?.queueBlock!==null)return;
   const selected=state.target,snapshot=state.details.queueSnapshot,n=serial,epoch=++removalEpoch;
   const index=target.dataset.value==='all'?null:Number(target.dataset.value);
   editing=true;render();
   let result;try{result=await request('editCache',{target:selected,edit:'previewRemoval',value:{snapshot,index}});}catch{}
   editing=false;
   if(!alive()||document.hidden||epoch!==removalEpoch||n!==serial||screen!=='queue'||!sameTarget(selected,state?.target)||snapshot!==state?.details?.queueSnapshot){
     if(result?.ok)cancelRemovalReview({...result,target:selected});
     if(alive())render();return;
   }
   if(result?.ok)removal={...result,target:selected,snapshot};
   render();$('workspace').focus({preventScroll:true});
   $('announcement').textContent=result?.ok?'Review the masked entries before confirming removal.':(editMessage[result?.reason]||'Removal review unavailable. Refresh and inspect the queue.');
   return;
 }
 if(target.dataset.action==='cancelRemoval'){
   if(!e.isTrusted||editing||!removal)return;
   discardRemoval();render();$('workspace').focus({preventScroll:true});
   $('announcement').textContent='Removal cancelled. No queue entries changed.';return;
 }
 if(target.dataset.action==='confirmRemoval'){
   if(!e.isTrusted||editing||!removal||screen!=='queue'||!sameTarget(removal.target,state?.target)||removal.snapshot!==state?.details?.queueSnapshot||state.summary?.unresolved)return;
   const selected=removal;removal=null;editing=true;render();
   let result;try{result=await request('editCache',{target:selected.target,edit:'removeQueue',value:{token:selected.token,confirmed:true}});}catch{}
   editing=false;if(!alive())return;
   await refresh();if(!alive())return;
   $('workspace').focus({preventScroll:true});
   $('announcement').textContent=result?.ok&&result.removed===selected.rows.length?result.removed+' queue '+(result.removed===1?'entry removed.':'entries removed.'):(editMessage[result?.reason]||'Removal outcome uncertain. Refresh and inspect before another review.');
   return;
 }
 let manual=false,reviewNow=false,captureId=null;
 const action=target.dataset.action;
 if(recording&&['manualNext','resetRun','clearRun','cancelClear','confirmClear'].includes(action)){
   if(!e.isTrusted||editing||screen!=='queue')return;
   if(action==='cancelClear'){clearing=null;render();return;}
   const selected=state?.target,snapshot=state?.details?.queueSnapshot;
   const notice=msg=>{$('announcement').textContent=msg;};
   if(action==='clearRun'){
     if(!selected||!snapshot)return;
     discardReview();discardRemoval();clearing={target:selected,snapshot};render();return;
   }
   if(action==='resetRun'||action==='confirmClear'){
     if(!selected||!snapshot||action==='confirmClear'&&(!clearing||
         !sameTarget(clearing.target,selected)||clearing.snapshot!==snapshot))return;
     if(state.recovery&&state.report?.stage==='success'){
       clearing=null;render();notice('Inspect and capture the matching success before resetting.');return;
     }
     const clear=action==='confirmClear';
     clearing=null;discardReview();discardRemoval();editing=true;render();
     let result;
     try{result=await request('editCache',{target:selected,edit:clear?'clearRun':'resetRun',
       value:clear?{snapshot,confirmed:true}:{snapshot}});}catch{}
     if(result?.ok){page=0;preview=null;if(clear)draft='';inputVersion++;}
     editing=false;await refresh();if(!alive())return;
     notice(result?.ok?(clear?'Queue cleared.':'Run reset.')+' Check held codes before continuing. No automatic restart.':
       result?.reason==='legacy-busy'?'Close other redemption tools. A stored owner is still active or unknown.':
       editMessage[result?.reason]||'Reset not verified. Refresh and check the queue before continuing.');
     return;
   }
   editing=true;await refresh();editing=false;if(!alive()||screen!=='queue'){if(alive())render();return;}
   render();
   if(!state?.target||!sameTarget(selected,state.target)||!state.summary?.ok||snapshot!==state.details?.queueSnapshot){
     notice('Connection or queue changed. Check the refreshed campaign and try Next action again.');return;
   }
   if(reviewed){notice('Review the exact claim and confirm separately, or cancel the review.');return;}
   if(removal){notice('Finish or cancel the removal review first.');return;}
   if(state.report.stage==='success'){
     if(!state.recovery){notice('No exact linked success. Preserve this page and check your confirmation.');return;}
     captureId=state.recovery.attemptId;
   }else if(state.summary.unresolved||state.details.queueBlock==='locked'){
     notice('Resolve the current attempt or use Reset run to isolate uncertain codes.');return;
   }else if(!state.summary.queue.queued){notice('Add redemption codes to the queue.');$('importDraft')?.focus();return;}
   else if(!state.summary.emailConfigured){screen='settings';render();$('emailDraft')?.focus();notice('Save your email, then return to Queue.');return;}
   else manual=true;
 }
 if(target.dataset.action==='prepareNext'||manual){
   if(!e.isTrusted||editing||!state?.target||state.summary?.unresolved||screen!=='queue')return;
   discardReview();const selected=state.target;
   editing=true;render();
   let result;try{result=await request('prepareNext',{target:selected,manual});}catch{}
   editing=false;if(!alive())return;
   await refresh();if(!alive()||screen!=='queue')return;
   if(manual&&result?.ok&&result.advanced){$('announcement').textContent='Ordinary step requested. Check the merchant page.';return;}
   reviewNow=manual&&result?.reason==='review-needed'&&sameTarget(selected,state?.target)&&!state.summary?.unresolved;
   const message={'manual-stage':'Complete the current merchant step manually, then use Prepare next redemption again.',
     'field-conflict':'A visible field differs from the next ready code or saved email. Nothing overwritten; inspect the page.',
     'queue-not-ready':'Next ready item or saved email could not be verified. Inspect the queue and Settings.',
     'legacy-busy':'An existing attempt or lock is present. Do not retry or switch versions.',
     'fields-blocked':'Fields or merchant stage are not safely supported. Complete merchant steps manually; stop on a challenge or error.',
     'edit-busy':'Another Companion operation is active. Inspect before retrying.',
     'lock-unavailable':'Safe ownership is unavailable; no field assistance performed.'};
   $('announcement').textContent=result?.ok&&sameTarget(selected,state?.target)?
     (result.barcode&&result.email?'Barcode and email ready.':result.barcode?'Barcode ready.':'Email ready.')+' Check the merchant page and continue manually; nothing submitted.':
     (message[result?.reason]||'Field preparation not confirmed. Inspect the current merchant page before any further action.');
   if(!reviewNow)return;
 }
 if(target.dataset.action==='prepareFinal'||reviewNow){
   if(!e.isTrusted||editing||!state?.target||state.summary?.unresolved)return;
   discardReview();const selected=state.target,n=serial;
   editing=true;render();
   let result;try{result=await request('prepareFinal',{target:selected});}catch{}
   editing=false;
   if(!alive()||n!==serial||!sameTarget(selected,state?.target)||screen!=='queue'){
     if(result?.ok)Promise.resolve(request('cancelFinal',{target:selected,attemptId:result.review.attemptId})).catch(()=>{});
     if(alive())render();return;
   }
   if(result?.ok)reviewed={target:selected,review:result.review,confirmed:false};
   render();
   $('announcement').textContent=result?.ok?'Review the exact claim before authorizing.':'Final form not verified. Check the visible barcode, saved email, terms, native controls and any required choices.';
   return;
 }
 if(target.dataset.action==='cancelFinal'){discardReview();render();$('announcement').textContent='Review cancelled. No claim submitted.';return;}
 if(target.dataset.action==='authorizeFinal'){
   if(!e.isTrusted||editing||!reviewed?.confirmed||!sameTarget(reviewed.target,state?.target)||target.dataset.value!==reviewed.review.attemptId)return;
   const selected=reviewed;reviewed=null;editing=true;render();
   let result;try{result=await request('authorizeFinal',{target:selected.target,attemptId:selected.review.attemptId,confirmed:true});}catch{}
   editing=false;
   if(!alive())return;
   await refresh();if(!alive())return;
   $('announcement').textContent=result?.ok&&result.status==='pending'?'Submission attempted. Await a verified merchant outcome; do not replay.':'Submission not confirmed. Inspect the merchant page and queue before any new authorization; do not retry an unresolved claim.';
   return;
 }
 if(target.dataset.action==='reconcileSuccess'||captureId){
   if(editing||!state?.target||state.report?.stage!=='success'||!state.summary?.unresolved||
      !state.recovery||(captureId||target.dataset.value)!==state.recovery.attemptId)return;
   const selected=state.target,attemptId=state.recovery.attemptId;editing=true;render();
   let result;
   try{result=await request('reconcileSuccess',{target:selected,attemptId});}catch{}
   editing=false;
   if(!alive())return;
   await refresh();
   if(!alive())return;
   $('announcement').textContent=result?.ok&&result.status==='complete'?'Matching reward captured. No further claim started.':'Capture not confirmed. Keep the unresolved record and inspect the merchant confirmation; do not retry the claim.';
   return;
 }
 if(target.dataset.action==='addQueue'){await edit('importQueue',draft);return;}
 if(target.dataset.action==='saveEmail'){await edit('saveEmail',emailDraft);return;}
 if(target.dataset.action==='pasteDraft'){
   if(!e.isTrusted||editing||screen!=='queue'||!state?.target)return;
   const n=serial,v=inputVersion,selected=state.target;
   try{
     const text=await navigator.clipboard.readText();
     if(n!==serial||v!==inputVersion||screen!=='queue'||!alive()||!sameTarget(selected,state?.target))return;
     if(!text.trim()||text.length>262144||draft.length+text.length+1>262144)throw Error();
     draft+=(draft?'\n':'')+text;inputVersion++;preview=null;render();$('importDraft').focus();
     $('announcement').textContent='Clipboard added to draft. Review or preview before adding to queue.';
   }catch{if(n===serial&&v===inputVersion&&screen==='queue'&&alive()){$('importDraft')?.focus();$('announcement').textContent='Clipboard unavailable or too large. Paste directly into Redemption codes.';}}
   return;
 }
 if(target.dataset.action==='previewImport'){
   const n=serial,v=inputVersion,selected=state?.target,text=draft;
   if(!selected||!text.trim())return;
   target.disabled=true;
   $('importResult').textContent='Checking existing queue and history…';
   let result;
   try{result=await request('previewImport',{target:selected,text});}catch{}
   if(n!==serial||v!==inputVersion||screen!=='queue'||!alive())return;
   preview=result?.ok?result.queued+' ready · '+result.duplicates+' duplicates · '+result.overflow+' over limit · '+result.recognized+' recognized':'Preview unavailable. Refresh the current campaign.';
   $('importResult').textContent=preview;
   target.disabled=false;
 }
 if(target.dataset.action==='toggleReward'){
   if(!e.isTrusted||screen!=='rewards'||browseTab!=='cards'||!state?.target)return;
   const index=Number(target.dataset.value),snapshot=state.details?.rewardSnapshot,expected=state.details?.rewards?.[index],selected=state.target,n=serial;
   if(!expected||!snapshot||!Number.isInteger(index))return;
   const wasShown=revealedReward?.index===index;
   hideReward();render();
   if(wasShown)return;
   const epoch=revealEpoch;
   try{
     const result=await request('revealReward',{target:selected,snapshot,index});
     if(epoch!==revealEpoch||n!==serial||screen!=='rewards'||browseTab!=='cards'||!alive()||document.hidden||!sameTarget(selected,state?.target))return;
     if(!result?.ok||result.snapshot!==snapshot||result.index!==index||state.details?.rewardSnapshot!==snapshot||!result.row)throw Error();
     const row=result.row;
     revealedReward={index,merchant:row.cardMerchant,number:row.gcNumber,pin:row.gcPin};
     revealTimer=setTimeout(()=>{if(hideReward()&&alive()&&screen==='rewards')render();},30000);
     render();$('announcement').textContent='One saved reward revealed temporarily.';
   }catch{if(epoch===revealEpoch&&alive())$('announcement').textContent='Reveal unavailable. Refresh the current campaign.';}
   return;
 }
 if(['rewardCSV','rewardTSV'].includes(target.dataset.action)){
   const selected=state?.target,n=serial;
   try{
     const r=await request('exportRewards',{target:selected});
     if(!r.ok||n!==serial||screen!=='rewards'||!alive())throw Error();
     if(target.dataset.action==='rewardTSV')await navigator.clipboard.writeText(tsv(r.rows));
     else{
       const url=URL.createObjectURL(new Blob(['\uFEFF',csv(r.rows)],{type:'text/csv;charset=utf-8'}));
       const a=document.createElement('a');a.href=url;a.download='rewards-'+selected.campaign+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
     }
     $('announcement').textContent='Reward export completed.';
   }catch{$('announcement').textContent='Export unavailable. Refresh the current campaign and try again.';}
 }
 if(target.dataset.action==='captureDiagnostics'){
   if(!e.isTrusted||diagnosticBusy||!state?.target||state?.diagnostics?.enabled!==true||state?.diagnostics?.blocked)return;
   const selected=state.target;diagnosticBusy=true;render();
   let result;try{result=await request('captureDiagnostics',{target:selected});}catch{}
   diagnosticBusy=false;if(!alive())return;
   await refresh();
   if(alive())$('announcement').textContent=result?.ok?'Current structural evidence saved and verified.':'Capture not confirmed. '+diagnosticMessage(result?.reason);
   return;
 }
 if(target.dataset.action==='export'){
   if(!e.isTrusted||diagnosticBusy)return;
   try{const r=await request('exportDiagnostics');if(!r?.ok||!alive()){
       if(alive())$('announcement').textContent='Export not available. '+diagnosticMessage(r?.reason);return;
     }
     // The generated workspace marker identifies the actual exporter; do not
     // assign its build to historical/mixed retained observations.
     const packet=r.export?.schema==='rewards.structural-export/1'?{...r.export,provenance:{...r.export.provenance,
       exporter:{distribution:recording?'mv3':'bookmarklet',version:build?.version??null,commit:build?.commit??null}}}:r.export;
     const url=URL.createObjectURL(new Blob([JSON.stringify(packet,null,2)],{type:'application/json'}));
     const a=document.createElement('a');a.href=url;a.download='rewards-structural-diagnostics.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
     $('announcement').textContent='Diagnostic file download requested. Review it privately before sharing.';
   }catch{$('announcement').textContent='Export failed.';}
 }
});
root.addEventListener('input',e=>{
 if(e.target.id==='browseSearch'){
   hideReward();browseSearch=e.target.value;rewardPage=0;historyPage=0;render();return;
 }
 if(e.target.id==='emailDraft'){
   emailDraft=e.target.value;
   const save=root.querySelector('[data-action="saveEmail"]');if(save)save.disabled=editing||!!state?.summary?.unresolved||!emailDraft.trim();
   return;
 }
 if(e.target.id!=='importDraft')return;
 draft=e.target.value;inputVersion++;preview=null;
 $('importResult').textContent='';
 const control=root.querySelector('[data-action="previewImport"]');if(control)control.disabled=editing||!draft.trim();
 const add=root.querySelector('[data-action="addQueue"]');if(add)add.disabled=editing||!!state?.summary?.unresolved||!draft.trim();
});
root.addEventListener('change',async e=>{if(e.target.id==='finalConfirmed'){if(reviewed&&e.isTrusted){reviewed.confirmed=e.target.checked;const submit=root.querySelector('[data-action="authorizeFinal"]');if(submit)submit.disabled=editing||!reviewed.confirmed;}return;}if(e.target.id==='clipboardPreference'){await edit('saveClipboard',e.target.checked);return;}if(e.target.id==='diagnosticsEnabled'){if(!e.isTrusted||diagnosticBusy||!recording)return;const enabled=e.target.checked;diagnosticBusy=true;render();let result;try{result=await request('setDiagnostics',{enabled});}catch{}diagnosticBusy=false;if(!alive())return;await refresh();if(!alive())return;const verified=result?.ok&&result.enabled===enabled&&state?.diagnostics?.enabled===enabled;$('announcement').textContent=verified?('Recording '+(enabled?'on':'off')+' — preference saved and verified.'+(enabled?(result.capture==='recorded'?' Current evidence saved and verified.':result.capture?' Initial capture not confirmed. '+diagnosticMessage(result.capture):' No initial capture confirmed; use manual capture on the merchant tab.'):' Earlier evidence retained.')):diagnosticMessage('diagnostics-preference-unverified');}});
const visibility=()=>{if(document.hidden){const hadRemoval=!!removal;discardRemoval();if((hideReward()||hadRemoval)&&alive())render();}};
document.addEventListener('visibilitychange',visibility);
root.host?.addEventListener('rewards-companion-close',()=>{hideReward();discardRemoval();document.removeEventListener('visibilitychange',visibility);},{once:true});
render();refresh();
return {refresh};
}
