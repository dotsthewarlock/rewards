/* Adapted from original InCommCore fingerprint/labels and frozen v15 PAGE.
 * Read-only. Fixed structural vocabulary: no raw values, arbitrary text, URLs or identifiers.
 * The same classic script loads in the isolated content world, worker and Node tests.
 */
(() => {
  'use strict';
  const {origins,isRegisteredCampaign,allowedOrigin,slug,publicIdentity,publicLink}=globalThis.RewardsIdentity;
  const selectors = Object.freeze({
    form:'form#new_workflow_data', serial:'.wizard-serial-number',
    activeStep:'.step_active', codes:'#target_codes', email:'#workflow_data_email',
    confirmEmail:'#workflow_data_email_confirmation', terms:'#workflow_data_terms_of_service',
    submit:'input[name="commit"],button[name="commit"]', confirmation:'.confirmation-block',
    rewardFields:'.codes-container', another:'.btn-claim-another-code',
    errors:'#target_errors,.form-error-inner', dialog:'[role="dialog"],[aria-modal="true"]',
    hidden:'input[type="hidden"]'
  });
  const vocabulary=Object.freeze(['Get My Bonus','Next','Back','Show & Email Code','Submit',
    'Choose your bonus','Which product did you purchase?','Where did you purchase your gift card?',
    'Claim Another','Claim Another Code','Claim Another Bonus','Eligible Card','Bonus Code',
    'Gift Card Number','Card Number','PIN','Gift Card PIN','Card PIN',
    'Welcome!','Add your Code','Add your barcode','Where is my barcode?',
    'Zift Zillions of Gifts Have Fun','Petro Canada $10 eGift Card','Petro-Canada $10 eGift Card',
    'Enter your email','Enter email address where your code will be sent','Take a photo of your barcode',
    'Barcode Photo','Upload Photo','Choose File...','Cancel','Terms and Conditions',
    'Confirmation','Success','Congratulations!','Error','Close','Choisissez votre prime','Suivant','Retour','Soumettre']);
  const normalize=s=>typeof s==='string'?s.trim().toUpperCase():'';
  const qs=(r,s)=>r?.querySelector(s)||null;
  function visible(el){
    if(!el?.isConnected||!el.getClientRects().length||el.closest('[hidden],[inert],[aria-hidden="true"],input[type="hidden"]'))return false;
    for(let n=el;n&&n.nodeType===1;n=n.parentElement){
      const style=n.ownerDocument.defaultView.getComputedStyle(n);
      if(style.display==='none'||style.visibility==='hidden'||style.visibility==='collapse'||Number(style.opacity)===0)return false;
    }
    return true;
  }
  function actionable(el){
    if(!visible(el)||!el.matches('input,button,select,textarea,a,[role="button"]')||
       el.matches(':disabled,[readonly],[aria-disabled="true"]')||el.closest('[aria-disabled="true"]'))return false;
    const step=el.closest('.step');
    return (!step||step.classList.contains('step_active'))&&el.ownerDocument.defaultView.getComputedStyle(el).pointerEvents!=='none';
  }
  // Neutral form endpoints are valid. Any campaign evidence must be literal
  // and consistent throughout the path, including behind a locale prefix.
  function consistentPath(url,campaign){
    return url.pathname.split('/').every(part=>{
      if(!part)return true;
      let decoded;
      try{decoded=decodeURIComponent(part);}catch{return false;}
      if(/[\\/%]/.test(decoded))return false;
      return !/^CA\d{4}/i.test(decoded.trim())||part===campaign;
    });
  }
  function allowedAction(doc,form,target){
    try{
      const url=new URL(form.action,doc.location.href);
      return url.origin===target.origin&&isRegisteredCampaign(url.origin,target.campaign)&&
        consistentPath(url,target.campaign);
    }catch{return false;}
  }
  function identity(doc){
    const url=new URL(doc.location.href),origin=url.origin;
    if(!allowedOrigin(origin))return null;
    const body=doc.body?.dataset?.slug||'',segment=url.pathname.split('/').filter(Boolean)[0]||'';
    const bodyMatch=isRegisteredCampaign(origin,body);
    const pathMatch=isRegisteredCampaign(origin,segment);
    const entryRoot=qs(doc,'.bcr-redemption'),form=qs(entryRoot,selectors.form);
    const entry=!!(form&&qs(form,selectors.serial));
    const successRoot=qs(doc,'main.value-add.wizard')||qs(doc,'#main');
    const confirmation=qs(successRoot,selectors.confirmation);
    const success=!!(confirmation&&qs(confirmation,selectors.rewardFields)&&qs(successRoot,selectors.another));
    const entryVisible=entry&&visible(form),successVisible=success&&visible(confirmation);
    // A neutral route supplies no campaign evidence. Never use a URL alone.
    const conflict=!consistentPath(url,body||segment)||!!((body&&!bodyMatch)||(segment&&!/^(en|fr)$/i.test(segment)&&
      (!pathMatch||(bodyMatch&&body!==segment))));
    let stage='unknown',root=null;
    if(entry&&success){
      if(entryVisible&&!successVisible){stage='entry';root=entryRoot;}
      else if(successVisible&&!entryVisible){stage='success';root=successRoot;}
      else stage='ambiguous';
    }else if(entry){stage='entry';root=entryRoot;}
    else if(success){stage='success';root=successRoot;}
    const status=conflict?'conflict':bodyMatch&&root?'recognized':'candidate';
    return {origin,campaign:bodyMatch&&!conflict?body:null,status,stage,root,
      signals:{bodyMatch,pathMatch,entry,success,entryVisible,successVisible}};
  }
  const limit=1000;
  function report(doc){
    const id=identity(doc);
    if(!id)return null;
    const controls={};
    for(const [key,selector] of Object.entries(selectors)){
      // Scope to the recognized wizard, never arbitrary page nodes.
      const nodes=id.root?[...id.root.querySelectorAll(selector)].slice(0,limit):[];
      controls[key]={present:nodes.length,visible:nodes.filter(visible).length,actionable:nodes.filter(actionable).length};
    }
    const found=new Set();
    if(id.root)for(const el of [...id.root.querySelectorAll('button,input[type="submit"],input[type="button"],a,label,h1,h2,h3,h4,h5,h6,.title,[role="button"],[role="heading"],[role="option"]')].slice(0,limit)){
      if(!visible(el))continue;
      const raw=el.matches('input')?el.getAttribute('value'):el.textContent;
      const match=vocabulary.find(x=>normalize(x)===normalize((raw||'').replace(/:$/,'')));
      if(match)found.add(match);
    }
    return {schema:'rewards.structural/1',origin:id.origin,campaign:id.campaign,status:id.status,stage:id.stage,
      signals:id.signals,controls,labels:vocabulary.filter(x=>found.has(x))};
  }
  const exact=(x,keys)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
  function validate(input,origin){
    if(!allowedOrigin(origin)||!exact(input,['schema','origin','campaign','status','stage','signals','controls','labels'])||
      input.schema!=='rewards.structural/1'||input.origin!==origin||
      (input.campaign!==null&&!isRegisteredCampaign(origin,input.campaign))||
      !['recognized','candidate','conflict'].includes(input.status)||
      !['entry','success','unknown','ambiguous'].includes(input.stage))return null;
    const sig=['bodyMatch','pathMatch','entry','success','entryVisible','successVisible'];
    if(!exact(input.signals,sig)||sig.some(k=>typeof input.signals[k]!=='boolean'))return null;
    if(input.status==='recognized'&&(!isRegisteredCampaign(origin,input.campaign)||!input.signals.bodyMatch||
      !['entry','success'].includes(input.stage)||!input.signals[input.stage]))return null;
    if(input.status==='conflict'&&input.campaign!==null)return null;
    if(!exact(input.controls,Object.keys(selectors)))return null;
    const controls={};
    for(const k of Object.keys(selectors)){
      const v=input.controls[k];
      if(!exact(v,['present','visible','actionable'])||Object.values(v).some(x=>!Number.isInteger(x)||x<0||x>limit)||
        v.actionable>v.visible||v.visible>v.present)return null;
      controls[k]={present:v.present,visible:v.visible,actionable:v.actionable};
    }
    if(!Array.isArray(input.labels)||input.labels.length>vocabulary.length||
       input.labels.some(x=>!vocabulary.includes(x))||new Set(input.labels).size!==input.labels.length)return null;
    // Rebuild a fixed-schema packet instead of trusting sender-owned objects.
    return {schema:'rewards.structural/1',origin,campaign:input.campaign,status:input.status,stage:input.stage,
      signals:Object.fromEntries(sig.map(k=>[k,input.signals[k]])),controls,labels:vocabulary.filter(x=>input.labels.includes(x))};
  }
  globalThis.RewardsDiscovery=Object.freeze({origins,isRegisteredCampaign,selectors,vocabulary,allowedAction,allowedOrigin,slug,publicIdentity,publicLink,identity,report,validate,visible,actionable});
})();
