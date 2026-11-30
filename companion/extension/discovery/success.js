/* Adapted from v15 DOM.successGiftCard. Explicit read only, never used by
 * discovery/diagnostic collection. Explicit reconciliation only; no merchant actions.
 */
(() => {
  'use strict';
  const D=globalThis.RewardsDiscovery,L=globalThis.RewardsLegacy;
  const norm=s=>typeof s==='string'?s.replace(/\s+/g,' ').trim():'';
  const visibleText=(el,strict=false,join=' ')=>{
    if(!D.visible(el))return '';
    const walker=el.ownerDocument.createTreeWalker(el,4);
    const parts=[];
    let node,n=0;
    while((node=walker.nextNode())){
      if(++n>3000)throw Error('text-limit');
      if(D.visible(node.parentElement))parts.push(node.nodeValue);
      else if(strict)throw Error('hidden-field-text');
    }
    return norm(parts.join(join));
  };
  const fail=reason=>({ok:false,reason});
  const aliases=Object.freeze({'BONUS CODE':'number','GIFT CARD NUMBER':'number','CARD NUMBER':'number','CODE':'number','PIN':'pin','GIFT CARD PIN':'pin','CARD PIN':'pin'});
  function readSuccess(doc,expectedCode){
    if(!L.barcode(expectedCode))return fail('invalid-code');
    try{
      const id=D.identity(doc);
      if(id?.status!=='recognized'||id.stage!=='success'||!id.signals.successVisible)return fail('unrecognized-success');
      const roots=[...id.root.querySelectorAll('.confirmation-block')].filter(D.visible);
      if(roots.length!==1)return fail('ambiguous-confirmation');
      const root=roots[0],containers=[...root.querySelectorAll('.codes-container')].filter(D.visible);
      if(containers.length!==1)return fail('ambiguous-fields');
      // Descendant order supports both flat and wrapped label/value layouts.
      // Every title is a boundary, including unknown labels; never borrow a
      // value across it or accept multiple/nested/hidden credential markers.
      const fields={};
      const markers=[...containers[0].querySelectorAll('.title,.text')];
      if(markers.length===2&&markers.every(m=>m.classList.contains('text')&&!m.classList.contains('title'))){
        // Text-only layout: each marker must carry its own visible label, or
        // have an exact, directly preceding visible label in the same parent.
        // Neither DOM order nor credential length/format determines the role.
        const role=label=>Object.hasOwn(aliases,label.toUpperCase())?aliases[label.toUpperCase()]:null;
        const meaningful=node=>node.nodeType!==8&&(node.nodeType!==3||!!norm(node.nodeValue));
        const labelNode=node=>{
          if(node.nodeType===3)return norm(node.nodeValue);
          if(node.nodeType!==1||!D.visible(node)||node.matches('.title,.text')||
            node.querySelector('.title,.text'))return '';
          return visibleText(node,true,'');
        };
        // Require a complete, unambiguous row sequence at each immediate
        // marker parent: inline marker OR exact separate label + marker.
        // Unpaired extra labels/content in that row are not authoritative.
        for(const parent of new Set(markers.map(m=>m.parentElement))){
          const nodes=[...parent.childNodes].filter(meaningful);
          let label=null;
          for(const node of nodes){
            if(!markers.includes(node)){
              const text=labelNode(node),separate=text.match(/^([^:]+):$/);
              if(label||!separate||!(label=role(separate[1].trim())))return fail('ambiguous-fields');
              continue;
            }
            if(!D.visible(node)||node.parentElement.closest('.title,.text')||
              node.querySelector('.title,.text'))return fail('ambiguous-fields');
            const raw=visibleText(node,true,''),inline=raw.match(/^([^:]+):\s*([^:]+)$/);
            if(inline&&label)return fail('ambiguous-fields');
            const key=inline?role(inline[1].trim()):label,value=norm(inline?inline[2]:raw);
            if(!key||!value||value.includes(':')||Object.hasOwn(fields,key))return fail('ambiguous-fields');
            fields[key]=value;
            label=null;
          }
          if(label)return fail('ambiguous-fields');
        }
      }else{
        let field=null,hasTitle=false;
        for(const marker of markers){
          if(!D.visible(marker)||marker.parentElement.closest('.title,.text')||
            marker.classList.contains('title')===marker.classList.contains('text'))return fail('ambiguous-fields');
          if(marker.classList.contains('title')){
            hasTitle=true;
            const label=visibleText(marker,true).replace(/:$/,'').trim().toUpperCase();
            if(!label)return fail('ambiguous-fields');
            field=Object.hasOwn(aliases,label)?aliases[label]:null;
            if(field){
              if(Object.hasOwn(fields,field))return fail('ambiguous-fields');
              fields[field]='';
            }
          }else{
            if(!hasTitle)return fail('ambiguous-fields');
            if(!field)continue;
            if(fields[field])return fail('ambiguous-fields');
            const value=visibleText(marker,true,'');
            if(!value)return fail('incomplete-reward');
            fields[field]=value;
          }
        }
      }
      const form=root.closest('.redemption-form');
      const context=form&&id.root.contains(form)?form:id.root;
      const contextText=visibleText(context);
      const labels=[...contextText.matchAll(/\bEligible\s+Card\s*:/gi)];
      const matches=[...contextText.matchAll(/\bEligible\s+Card\s*:\s*(\d{30})\b/gi)].map(m=>m[1]);
      if(labels.length!==1||matches.length!==1||matches[0]!==expectedCode)return fail('eligible-card-mismatch');
      const product=visibleText(root.querySelector('.h5'));
      const cardMerchant=product.replace(/\s+E?GIFT\s*CARD.*$/i,'').trim()||norm(doc.body?.dataset?.project);
      const amounts=[...visibleText(root.querySelector('h3')).matchAll(/\$\s*(\d+(?:\.\d{1,2})?)(?![\d.])/g)];
      const amount=amounts.length===1?Number(amounts[0][1]):NaN;
      if(!cardMerchant||cardMerchant.length>200||!Number.isFinite(amount)||amount<=0||
        !fields.number||fields.number.length>512||!fields.pin||fields.pin.length>128)return fail('incomplete-reward');
      return {ok:true,card:{cardMerchant,valueRecent:amount.toFixed(2),gcNumber:fields.number,gcPin:fields.pin,sourceRedemptionCode:matches[0]}};
    }catch{return fail('unreadable-success');}
  }
  // Both distributions use this explicit action. Never auto-capture on mount,
  // infer an attempt from a visible card, or advance the merchant wizard.
  async function reconcileVisible(doc,storage,locks,target,attemptId,contextValid){
    const T=globalThis.RewardsTransactions;
    if(!T||typeof contextValid!=='function'||!target)return fail('reconciliation-blocked');
    try{
      const id=D.identity(doc),url=doc.location.href;
      if(id?.status!=='recognized'||id.stage!=='success'||id.origin!==target.origin||
        id.campaign!==target.campaign||!contextValid())return fail('context-changed');
      const activeKey=L.key(target.campaign,'active'),activeRaw=storage.getItem(activeKey);
      const active=JSON.parse(activeRaw||'null');
      const attempt=active?.attempt;
      if(!T.validReview(attempt)||attempt.attemptId!==attemptId||active.schema!=='rewards.pending/1'||attempt.origin!==target.origin||
        attempt.campaign!==target.campaign)return fail('reconciliation-blocked');
      const observed=readSuccess(doc,attempt.code);
      if(!observed.ok)return fail('reconciliation-blocked');
      const fingerprint=JSON.stringify(observed.card);
      const current=(_target,completed=false)=>{
        if(!contextValid()||doc.location.href!==url||(!completed&&storage.getItem(activeKey)!==activeRaw))return false;
        const now=D.identity(doc);
        if(now?.status!=='recognized'||now.stage!=='success'||now.root!==id.root||
          now.origin!==target.origin||now.campaign!==target.campaign)return false;
        const result=readSuccess(doc,attempt.code);
        return result.ok&&JSON.stringify(result.card)===fingerprint;
      };
      // Core verifies ownership, exact durable intent and source linkage again,
      // and checks this live fingerprint before each critical cache write.
      return await T.reconcileSuccess(storage,locks,target,attemptId,observed.card,current);
    }catch{return fail('reconciliation-blocked');}
  }
  function prepareLegacyCapture(doc,storage,locks,target,contextValid){
    const T=globalThis.RewardsTransactions;
    try{
      const id=D.identity(doc),url=doc.location.href;
      if(!target||!contextValid()||id?.status!=='recognized'||id.stage!=='success'||id.origin!==target.origin||id.campaign!==target.campaign)return fail('reconciliation-blocked');
      const selection=T.legacySnapshot(storage,target.campaign);
      if(!selection)return fail('reconciliation-blocked');
      const observed=readSuccess(doc,selection.intent.code);
      if(!observed.ok)return fail('reconciliation-blocked');
      const confirmation=[...id.root.querySelectorAll('.confirmation-block')].filter(D.visible)[0];
      const fingerprint=JSON.stringify(observed.card),token=crypto.randomUUID(),expires=Date.now()+60000;
      let consumed=false,invalid=false;
      const invalidate=()=>{invalid=true;};
      const current=()=>{
        if(invalid||Date.now()>=expires||!contextValid()||doc.location.href!==url)return false;
        const now=D.identity(doc);
        if(now?.status!=='recognized'||now.stage!=='success'||now.root!==id.root||now.origin!==target.origin||now.campaign!==target.campaign)return false;
        if([...now.root.querySelectorAll('.confirmation-block')].filter(D.visible)[0]!==confirmation)return false;
        const fresh=readSuccess(doc,selection.intent.code);
        return fresh.ok&&JSON.stringify(fresh.card)===fingerprint;
      };
      return {ok:true,review:{token,last4:selection.intent.code.slice(-4)},cancel:invalidate,confirm:async()=>{
        if(consumed)return fail('reconciliation-blocked');
        consumed=true;
        if(!current()||!L.unchanged(storage,target.campaign,selection.raw))return fail('reconciliation-blocked');
        return T.reconcileLegacy(storage,locks,target,selection,observed.card,current);
      }};
    }catch{return fail('reconciliation-blocked');}
  }
  globalThis.RewardsSuccess=Object.freeze({readSuccess,reconcileVisible,prepareLegacyCapture});
})();
