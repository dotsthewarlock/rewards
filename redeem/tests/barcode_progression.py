"""Sanitized shape from owner-supplied DOM; provider behavior is simulated, not replayed.
Only intercepted synthetic documents and fictitious barcodes. No provider requests."""
import hashlib,json,time
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path("redeem")
OLD=(ROOT/"Reward_Redemption_v0.5.1.user.js").read_text()
NEW=(ROOT/"Reward_Redemption_v0.5.2.user.js").read_text()
URL="https://prepaidrewards.ca/CA1126PKIZ"
KEY="otr:CA1126PKIZ:v1"
CODE="0"*29+"1"
ID=hashlib.sha256(("CA1126PKIZ:"+CODE).encode()).hexdigest()
def state(auto=True,mode="compact",prepared=False):
    return {"schemaVersion":1,"campaign":"CA1126PKIZ","revision":0,"email":"synthetic@example.invalid","autoPrepare":auto,"diagnosticLevel":"aggressive","rows":[{"id":ID,"last4":"0001","code":CODE,"state":"prepared" if prepared else "queued","at":int(time.time()*1000)-1000}],"current":ID,"rewards":[],"events":[],"view":{"mode":mode,"width":"compact","tab":"queue"}}
def fixture(mode):
    markup="""<!doctype html><html><head><link rel="icon" href="data:,"><style>[hidden],.step:not(.step_active){display:none!important}body{font:16px sans-serif}main{max-width:620px}input,button{margin:8px;min-height:32px}</style></head><body><main class="value-add wizard"><div class="bcr-redemption"><form id="new_workflow_data" method="post"><section id="target_errors"></section><div data-step="2" class="step"><input type="button" value="Next"></div><div data-step="3" class="step py-3 px-2 step_active"><section id="target_codes"><div class="form-field card-number-field multiple-codes"><div class="d-flex flex-row align-center"><input type="hidden" name="workflow_data[serial_number][]" id="record"><input type="hidden" name="workflow_data[tag][]"><div class="serial-number_container"><div class="serial-number_wrapper"><input class="wizard-serial-number" id="code" type="text"></div><div class="action d-flex"><button class="btn btn-sm btn-link" id="save" hidden>Save</button></div></div></div></div></section><section id="target_captcha"></section><div class="text-center mt-2"><input id="next" type="button" value="Next" disabled></div></div><div data-step="4" class="step" id="email"><input type="email" id="mail"><input type="email" id="confirm"><input required type="checkbox" id="terms"><section id="target_submit"><input id="final" type="submit" name="commit" value="Submit"></section></div></form></div></main><script>
    const mode=MODE;const form=document.querySelector('form'), code=document.querySelector('#code'), save=document.querySelector('#save'), next=document.querySelector('#next'), record=document.querySelector('#record'), step=document.querySelector('[data-step="3"]'), email=document.querySelector('#email'), final=document.querySelector('#final');
    window.counts={save:0,next:0,final:0,unexpected:0};
    code.addEventListener('input',()=>{record.value=code.value;setTimeout(()=>save.hidden=false,200)});
    if(mode!=='unhandled')save.addEventListener('click',e=>{
      e.preventDefault();counts.save++;
      if(mode==='reject'){document.querySelector('#target_errors').innerHTML='<div class="form-error-inner">Rejected by provider</div>';return}
      if(mode==='pending')return;
      setTimeout(()=>{if(mode==='mismatch')record.value='0'.repeat(29)+'2';if(mode==='clear'){code.value='';code.dispatchEvent(new Event('input',{bubbles:true}));record.value='0'.repeat(29)+'1';}if(mode!=='persistent')save.hidden=true;next.disabled=false;},450);
    });
    next.addEventListener('click',()=>{counts.next++;step.classList.remove('step_active');email.classList.add('step_active');});
    form.addEventListener('submit',e=>{e.preventDefault();if(e.submitter===final&&email.classList.contains('step_active'))counts.final++;else counts.unexpected++;});
    </script></body></html>"""
    return markup.replace("MODE",json.dumps(mode))
INIT="""window.__roots=[];const real=Element.prototype.attachShadow;Element.prototype.attachShadow=function(o){const r=real.call(this,o);__roots.push(r);return r};window.__storage={};window.GM_getValue=(k,f)=>__storage[k]??f;window.GM_setValue=(k,v)=>{__storage[k]=v};"""
def launch(browser,source,mode="normal",width=1280,view="compact",auto=True,prepared=False):
    ctx=browser.new_context(viewport={"width":width,"height":844},service_workers="block",reduced_motion="reduce")
    denied=[];errors=[]
    def route(r):
        if r.request.url==URL and r.request.resource_type=="document":r.fulfill(content_type="text/html",body=fixture(mode))
        else:denied.append(r.request.url);r.abort()
    ctx.route("**/*",route);ctx.add_init_script(INIT)
    p=ctx.new_page();p.on("pageerror",lambda e:errors.append(str(e)));p.goto(URL)
    p.evaluate("([k,v])=>__storage[k]=v",[KEY,json.dumps(state(auto,view,prepared))])
    p.evaluate("(s)=>(0,eval)(s)",source)
    p.wait_for_function("()=>__roots[0]?.getElementById('auto')&&!__roots[0].getElementById('auto').disabled",timeout=5000)
    return ctx,p,denied,errors
def counts(p):
    return p.evaluate("()=>counts")
def row(p):
    return p.evaluate("(k)=>JSON.parse(__storage[k]).rows[0].state",KEY)
def view(p):
    return p.evaluate("()=>__roots[0].host.dataset.mode")
def close(ctx,p,denied,errors):
    assert not denied,denied
    assert not errors,errors
    assert counts(p)["unexpected"]==0
    ctx.close()
def fill_wait(p):
    p.wait_for_function("(code)=>document.querySelector('#code').value===code",arg=CODE,timeout=5000)
def progress_wait(p):
    p.wait_for_function("()=>counts.next===1",timeout=6000)
def stable(p):
    p.wait_for_timeout(1100)
with sync_playwright() as pw:
    browser=pw.chromium.launch()
    assert browser.version=="159.0.8154.6"
    ctx,p,d,e=launch(browser,OLD,width=320)
    fill_wait(p);stable(p)
    assert counts(p)=={"save":0,"next":0,"final":0,"unexpected":0}
    assert view(p)=="closed"
    close(ctx,p,d,e)
    print("Reproduced v0.5.1: missing progression and automatic drawer closure")
    for mode,width,pref,auto in [("normal",1280,"compact",True),("persistent",320,"compact",True),("normal",1280,"closed",True),("normal",1280,"wide",False),("clear",1280,"compact",True)]:
        ctx,p,d,e=launch(browser,NEW,mode,width,pref,auto)
        if not auto:p.evaluate("()=>__roots[0].getElementById('action').click()")
        progress_wait(p);stable(p)
        assert counts(p)=={"save":1,"next":1,"final":0,"unexpected":0},(mode,counts(p))
        assert row(p)=="prepared" and view(p)==pref,(mode,view(p),pref)
        if auto:
            p.wait_for_function("()=>document.querySelector('#mail').value==='synthetic@example.invalid'",timeout=5000)
        else:
            p.evaluate("()=>__roots[0].getElementById('action').click()")
        assert counts(p)["final"]==0
        if width==1280 and pref=="compact":
            p.locator("#terms").check()
            p.locator("#final").click()
            assert counts(p)["final"]==1 and row(p)=="unresolved"
        close(ctx,p,d,e)
    print("Delayed Save, persistent Save, cleared input, exact native record, drawer preference and manual final: PASS")
    for mode in ("reject","pending","mismatch","unhandled"):
        ctx,p,d,e=launch(browser,NEW,mode)
        fill_wait(p);p.wait_for_timeout(2400)
        expected=0 if mode=="unhandled" else 1
        assert counts(p)=={"save":expected,"next":0,"final":0,"unexpected":0},(mode,counts(p))
        assert row(p)=="prepared" and view(p)=="compact"
        close(ctx,p,d,e)
    print("Native rejection, pending readiness, mismatched record, unhandled submit: fail closed")
    ctx,p,d,e=launch(browser,NEW,prepared=True)
    stable(p)
    assert counts(p)=={"save":0,"next":0,"final":0,"unexpected":0}
    assert not p.locator("#code").input_value()
    close(ctx,p,d,e)
    print("Restored prepared claim: no automatic retry")
    browser.close()
