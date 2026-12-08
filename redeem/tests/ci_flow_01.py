"""Hosted-only CI-FLOW-01: exact userscripts, synthetic intercepted documents, fake GM storage.
No provider traffic, native submissions, private data, or production changes."""
from pathlib import Path
import json
import time
from playwright.sync_api import sync_playwright

candidate=Path("redeem/Reward_Redemption_v0.5.0.user.js").read_text()
rollback=Path("/tmp/rollback.user.js").read_text()
KEY="otr:CA1126PKIZ:v1"
BAL=KEY+":zift-balances:v1"
OBS=KEY+":zift-observations:v1"
ORDER=KEY+":zift-orders:v1"
PROOF=KEY+":zift-exhaustion:v1"
OTR="https://prepaidrewards.ca/CA1126PKIZ"
ZIFT="https://zillionsgift.ca/"
UNSUPPORTED="https://prepaidrewards.ca/fixture-unsupported"
serial="000000000000001"
now=int(time.time()*1000)-10000
reward={"id":"a"*64,"serial":serial,"url":"https://zillionsgift.ca/fixture?synthetic=1","value":15,"at":now,"used":False}
other={"id":"b"*64,"serial":"000000000000002","url":"https://zillionsgift.ca/fixture?synthetic=2","value":15,"at":now,"used":False}
workspace={"schemaVersion":1,"campaign":"CA1126PKIZ","revision":3,"email":"","autoPrepare":False,"diagnosticLevel":"standard","rows":[{"id":r["id"],"last4":str(i+1).zfill(4),"state":"claimed","at":now} for i,r in enumerate([reward,other])],"current":None,"rewards":[reward,other],"events":[],"view":{"mode":"compact","width":"compact","tab":"results"}}
obs={"identity":"matched","rewardId":reward["id"],"rewardSerial":serial,"rewardAt":now,"revision":3,"at":now+1000,"stage":"home","currency":"CAD","readiness":"positive","cents":1000}
proof={"rewardId":other["id"],"rewardSerial":other["serial"],"rewardAt":now,"revision":3,"at":now+2000,"state":"confirmed","source":"native-exhaustion"}
order={"order":"000001","rewardId":reward["id"],"rewardAt":now,"at":now+2000,"currency":"CAD","before":1500,"total":500,"items":[{"merchant":"Synthetic Merchant","quantity":1,"unitCents":500}],"after":None,"provenance":"recovered"}
seed={KEY:json.dumps(workspace),BAL:json.dumps({"schemaVersion":1,"evidence":[obs]}),PROOF:json.dumps({"schemaVersion":1,"proofs":[proof]}),ORDER:json.dumps({"schemaVersion":1,"orders":[order],"active":None,"blockedUntil":0})}
html={
 OTR:"<html><head><link rel='icon' href='data:,'></head><body><main>Offline synthetic workspace</main></body></html>",
 UNSUPPORTED:"<html><head><link rel='icon' href='data:,'></head><body>Unsupported synthetic route</body></html>",
 ZIFT:"<html><head><link rel='icon' href='data:,'></head><body><header class='page-header'><div class='card-serial-item'><span class='card-serial'>"+serial+"</span></div><div class='card-balance-item'><span class='card-balance'>$10.00</span></div><a data-role='card-signout-link'>Sign out</a></header></body></html>"
}
marker="    // Browser adapter. The model above is independently exercised by the test harness."
exposed="blank,validate,appendCodes,createStore,clearCandidate,cleanEvent,reconcileReward,rewardBalanceView,compactBalances,readBalanceStore,retainBalances,privateBundle,validateBundle,planEvidenceRestore,readOrderStore,readProofStore,mergeOrder,orderSummaries,campaignMatches"
assert candidate.count(marker)==1
model_source=candidate.replace(marker,"    globalThis.__model={"+exposed+"}; return;\n"+marker)
init=r"""
(globalThis.__shadows=[]);
const original=Element.prototype.attachShadow;
Element.prototype.attachShadow=function(options){const root=original.call(this,options);__shadows.push(root);return root;};
globalThis.__storage=Object.create(null);
globalThis.__writes=[];
globalThis.GM_getValue=(k,fallback)=>Object.prototype.hasOwnProperty.call(__storage,k)?__storage[k]:fallback;
globalThis.GM_setValue=(k,v)=>{__writes.push(k);__storage[k]=v;};
globalThis.__nativeActions=0;
document.addEventListener('submit',e=>{__nativeActions++;e.preventDefault();},true);
"""
def setup(browser,url,initial):
    c=browser.new_context(service_workers="block",viewport={"width":390,"height":844},reduced_motion="reduce")
    denied=[]
    def route(r):
        if r.request.resource_type=="document" and r.request.url in html:
            r.fulfill(status=200,content_type="text/html",body=html[r.request.url])
        else:
            denied.append(r.request.url)
            r.abort()
    c.route("**/*",route)
    c.add_init_script(init)
    p=c.new_page()
    errors=[]
    p.on("pageerror",lambda e:errors.append(str(e)))
    p.goto(url)
    p.evaluate("(v)=>Object.assign(__storage,v)",initial)
    return c,p,denied,errors
def inject(p,s):
    p.evaluate("(s)=>{(0,eval)(s)}",s)
def finish(c,p,denied,errors):
    assert p.evaluate("()=>__nativeActions") == 0,"Unexpected native form submission"
    assert not denied, "Unexpected outbound request attempt"
    assert not errors, errors
    c.close()
def check(p,js,arg=None):
    return p.evaluate(js,arg)
with sync_playwright() as pw:
    b=pw.chromium.launch()
    assert b.version=="159.0.8154.6",b.version
    c,p,denied,errors=setup(b,OTR,seed)
    inject(p,model_source)
    check(p,r"""async ({workspace,reward,other,obs,proof,order,KEY,BAL,ORDER,PROOF})=>{
      const m=__model, assert=(v,label)=>{if(!v)throw Error(label)}, rejects=(fn,label)=>{let stopped=false;try{fn()}catch{stopped=true}assert(stopped,label)};
      assert(m.campaignMatches('https://prepaidrewards.ca','/CA1126PKIZ','')&&!m.campaignMatches('https://prepaidrewards.ca','/wrong',''),'scope');
      const w=m.validate(workspace);
      const code='0'.repeat(29)+'1';
      const added=await m.appendCodes(m.blank(),[code,code]);
      assert(added.added===1 && added.rows.length===1,'duplicate import');
      let owns=true;
      const mem={};
      const access={read:(k,f)=>mem[k]??f,write:(k,v)=>mem[k]=v,owns:()=>owns};
      const a=m.createStore(access),z=m.createStore(access);
      const wa=await a.load(),wz=await z.load();
      a.commit(wa,[]);
      rejects(()=>z.commit(wz,[]),'stale writer');
      owns=false;rejects(()=>a.assertFresh(),'lost lock');
      const fail=m.createStore({read:()=>null,write:()=>{},owns:()=>true});
      const f=await fail.load();rejects(()=>fail.commit(f,[]),'failed readback');
      const unresolved={...m.blank(),rows:[{...added.rows[0],state:'unresolved'}],current:added.rows[0].id};
      rejects(()=>m.clearCandidate(unresolved),'unresolved deletion');
      const retained=m.compactBalances(w,[],[obs]);
      assert(retained.length===1&&retained[0].cents===1000,'initial durable evidence');
      const lower={...obs,at:obs.at+100,cents:800};
      const zero={...obs,at:obs.at+200,readiness:'zero-unconfirmed',cents:0};
      const higher={...obs,at:obs.at+300,cents:1200};
      const r=m.compactBalances(w,retained,[lower,zero,higher]);
      assert(m.rewardBalanceView(reward,w,r).cents===800,'retained minimum');
      assert(m.rewardBalanceView(reward,w,r).status==='Balance needs review','upward contradiction');
      assert(m.rewardBalanceView(reward,w,[...retained,zero]).status==='Zero needs confirmation','zero not proof');
      assert(m.rewardBalanceView(other,w,[],[],[proof]).status==='Fully redeemed','bound exhaustion proof');
      const rotated=m.compactBalances(w,r,[]);
      assert(m.rewardBalanceView(reward,w,rotated).cents===800,'rotation survival');
      const wrong={...obs,rewardSerial:other.serial};
      assert(m.compactBalances(w,[],[wrong]).length===0,'binding mismatch');
      const dup={schemaVersion:1,evidence:[obs,obs]};
      rejects(()=>m.readBalanceStore(JSON.stringify(dup)),'duplicate sidecar');
      const prior=m.readOrderStore(null), next=m.mergeOrder(prior,order);
      assert(m.mergeOrder(next,{...order,at:order.at+100})===next,'order idempotence');
      rejects(()=>m.mergeOrder(next,{...order,total:501}),'order mismatch');
      assert(m.orderSummaries(reward,next.orders).length===1,'grouped order');
      const bundle=m.privateBundle(w), valid=m.validateBundle(bundle);
      assert(valid.balances.length===1&&valid.orders.length===1&&valid.proofs.length===1,'complete bundle');
      const restored=m.planEvidenceRestore(valid,w,[null,null,null]);
      assert(m.readBalanceStore(restored[1]).length===1&&m.readOrderStore(restored[0]).orders.length===1&&m.readProofStore(restored[2]).length===1,'restore plan');
      const conflict={...valid,balances:[{...obs,at:obs.at+10,cents:1400}]};
      rejects(()=>m.planEvidenceRestore(conflict,w,[null,__storage[BAL],null]),'restore conflict');
      const diagnostic=m.cleanEvent({event:'INIT',stage:'unknown',outcome:'ok',at:1,seq:1,session:'00000000-0000-0000-0000-000000000000',email:'fake@example.invalid',code,url:reward.url,serial:reward.serial,structure:{raw:reward.url}});
      const out=JSON.stringify(diagnostic);
      assert(!out.includes('fake@example.invalid')&&!out.includes(code)&&!out.includes(reward.url)&&!out.includes(reward.serial),'diagnostic redaction');
      assert(m.retainBalances(w,[lower])==='verified','durable write and readback');
      assert(m.retainBalances(w,[lower])==='unchanged','idempotent retention');
    }""",{"workspace":workspace,"reward":reward,"other":other,"obs":obs,"proof":proof,"order":order,"KEY":KEY,"BAL":BAL,"ORDER":ORDER,"PROOF":PROOF})
    finish(c,p,denied,errors)
    print("G2-G4 synthetic model: PASS")
    c,p,denied,errors=setup(b,UNSUPPORTED,seed)
    inject(p,candidate)
    assert check(p,"()=>__writes")==["otr:activation:v1"]
    finish(c,p,denied,errors)
    for width in (390,1280):
        c,p,denied,errors=setup(b,OTR,seed)
        p.set_viewport_size({"width":width,"height":844})
        inject(p,candidate)
        p.wait_for_function("()=>__shadows[0]?.getElementById('resultsTab')?.getAttribute('aria-pressed')==='true' && __shadows[0]?.getElementById('rewardRows')?.innerText.includes('Completed rewards')")
        assert check(p,"()=>__shadows[0].getElementById('rewardRows').innerText.includes('Orders (1)')")
        assert check(p,"()=>__shadows[0].getElementById('rewardRows').innerText.includes('$10.00 remaining')")
        assert check(p,"()=>__shadows[0].getElementById('tray').getBoundingClientRect().width <= innerWidth")
        check(p,"()=>__shadows[0].getElementById('minimize').click()")
        assert check(p,"()=>__shadows[0].getElementById('tray').inert")
        check(p,"()=>__shadows[0].getElementById('edge').click()")
        assert not check(p,"()=>__shadows[0].getElementById('tray').inert")
        assert check(p,"()=>__storage['"+BAL+"']")==seed[BAL]
        finish(c,p,denied,errors)
    c,p,denied,errors=setup(b,ZIFT,seed)
    inject(p,candidate)
    p.wait_for_function("()=>__shadows[0]?.getElementById('zBalance')?.textContent==='$10.00'")
    p.wait_for_function("(k)=>!!__storage[k]",arg=OBS)
    assert check(p,"()=>__shadows[0].getElementById('zTray').getBoundingClientRect().width <= innerWidth")
    assert check(p,"()=>__shadows[0].getElementById('zManualHint').textContent.includes('place all orders yourself')")
    finish(c,p,denied,errors)
    print("G5 exact-source browser smoke (two viewports, both adapters): PASS")
    c,p,denied,errors=setup(b,OTR,seed)
    inject(p,rollback)
    p.wait_for_function("()=>__shadows[0]?.getElementById('resultsTab')?.getAttribute('aria-pressed')==='true'")
    assert check(p,"()=>__storage['"+BAL+"']")==seed[BAL]
    finish(c,p,denied,errors)
    print("G6 rollback sidecar preservation: PASS; v0.4.4 does not read new durable balance evidence; guarded rollback only")
    b.close()
print("Native userscript manager installation and real transactions excluded. No production traffic.")
