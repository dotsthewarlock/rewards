"""Native barcode handoff regression. Exact provider-like synthetic fixtures; zero network."""
import hashlib
import json
import time
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path("redeem")
OLD=(ROOT/"Reward_Redemption_v0.5.0.user.js").read_text()
NEW=(ROOT/"Reward_Redemption_v0.5.1.user.js").read_text()
URL="https://prepaidrewards.ca/CA1126PKIZ"
KEY="otr:CA1126PKIZ:v1"
CODE="0"*29+"1"
ID=hashlib.sha256(('CA1126PKIZ:'+CODE).encode()).hexdigest()
def state(prepared=False,auto=False):
    return {"schemaVersion":1,"campaign":"CA1126PKIZ","revision":0,"email":"","autoPrepare":auto,"diagnosticLevel":"standard","rows":[{"id":ID,"last4":"0001","code":CODE,"state":"prepared" if prepared else "queued","at":int(time.time()*1000)-1000}],"current":ID,"rewards":[],"events":[],"view":{"mode":"compact","width":"compact","tab":"queue"}}
def fixture(mode):
    save=("<button type='button' id='save'>Save</button>" if mode=="button" else "<button id='save'>Save</button>") if mode!="next" else ""
    if mode=='delayed': save="<button id='save' hidden>Save</button>"
    return """<!doctype html><html><head><link rel="icon" href="data:,"><style>[hidden]{display:none!important}body{font:16px sans-serif}main{max-width:620px}button,input{display:inline-block;margin:8px;min-height:32px}</style></head><body><main class="bcr-redemption"><form id="new_workflow_data"><div class="step step_active" id="barcode"><div id="target_codes"><input class="wizard-serial-number" id="code" type="text"></div>"""+save+"""<input id="next" type="button" value="Next"><div id="target_errors"></div></div><div id="email" class="step" hidden><input type="email" id="mail"><input type="email" id="confirm"><button id="final" type="submit">Submit</button></div></form></main><script>
    window.counts={save:0,next:0,final:0,unexpected:0}; window.valid=false;
    const form=document.querySelector('form'), code=document.getElementById('code'), save=document.getElementById('save'), next=document.getElementById('next'), barcode=document.getElementById('barcode'), email=document.getElementById('email'), final=document.getElementById('final');
    function saved(){counts.save++;valid=code.value.length===30;if(!valid){document.getElementById('target_errors').innerHTML='<div class="alert">Native validation rejected</div>';}}
    if(save&&save.type==='button')save.addEventListener('click',saved);
    if(save&&save.hidden){next.disabled=true;code.addEventListener('input',()=>setTimeout(()=>{save.hidden=false},200),{once:true});}
    if(save&&save.hidden)form.addEventListener('submit',e=>{if(e.submitter===save)setTimeout(()=>{if(valid){save.hidden=true;next.disabled=false}},350);});
    next.addEventListener('click',()=>{counts.next++;if(valid||(!save&&code.value.length===30)){barcode.hidden=true;barcode.classList.remove('step_active');email.hidden=false;email.classList.add('step_active');}});
    form.addEventListener('submit',e=>{e.preventDefault();if(e.submitter===save&& !barcode.hidden){saved();}else if(e.submitter===final&&!email.hidden){counts.final++;}else{counts.unexpected++;}});
    </script></body></html>"""
INIT="""window.__roots=[];const real=Element.prototype.attachShadow;Element.prototype.attachShadow=function(o){const r=real.call(this,o);__roots.push(r);return r};window.__storage={};window.GM_getValue=(k,f)=>__storage[k]??f;window.GM_setValue=(k,v)=>{__storage[k]=v};"""
def launch(browser,source,mode="submit",width=1280,prepared=False,auto=False):
    ctx=browser.new_context(viewport={"width":width,"height":844},service_workers="block",reduced_motion="reduce")
    denied=[]
    def route(r):
        if r.request.url==URL and r.request.resource_type=="document":r.fulfill(content_type="text/html",body=fixture(mode))
        else:denied.append(r.request.url);r.abort()
    ctx.route("**/*",route);ctx.add_init_script(INIT)
    p=ctx.new_page();errors=[];p.on("pageerror",lambda e:errors.append(str(e)));p.goto(URL)
    p.evaluate("([k,v])=>__storage[k]=v",[KEY,json.dumps(state(prepared,auto))])
    p.evaluate("(s)=>(0,eval)(s)",source)
    try:
        p.wait_for_function("()=>__roots[0]?.getElementById('action')&&!__roots[0].getElementById('action').disabled",timeout=5000)
    except Exception:
        raise AssertionError({"errors":errors,"status":p.evaluate("()=>__roots[0]?.getElementById('status')?.textContent")})
    return ctx,p,denied,errors
def prepare(p):
    p.evaluate("()=>__roots[0].getElementById('action').click()")
    p.wait_for_function("(code)=>document.querySelector('#code').value===code",arg=CODE)
def status(p):
    return p.evaluate("()=>__roots[0].getElementById('status').textContent")
def row(p):
    return p.evaluate("(k)=>JSON.parse(__storage[k]).rows[0].state",KEY)
def close(ctx,p,denied,errors):
    assert not denied,denied
    assert not errors,errors
    assert p.evaluate("()=>counts.unexpected")==0
    ctx.close()
with sync_playwright() as pw:
    browser=pw.chromium.launch()
    assert browser.version=="159.0.8154.6"
    # Reproduce the former script rejection: standard Save without type and visible Next.
    ctx,p,d,e=launch(browser,OLD)
    prepare(p)
    p.wait_for_function("()=>__roots[0].getElementById('status').textContent.includes('not confirmed Save')")
    assert p.evaluate("()=>counts.save===0 && counts.next===0")
    close(ctx,p,d,e)
    print("Reproduced v0.5.0 default-submit Save rejection")
    for mode in ("submit","button","next"):
        ctx,p,d,e=launch(browser,NEW,mode)
        prepare(p)
        p.wait_for_function("()=>__roots[0].getElementById('status').textContent.includes('Barcode prepared')")
        assert row(p)=="prepared"
        assert p.evaluate("()=>counts.save===0 && counts.next===0 && counts.final===0")
        if mode!="next":
            p.locator("#save").click()
            assert p.evaluate("()=>counts.save")==1
            assert row(p)=="prepared"
            assert p.locator("#save").is_visible() # No artificial requirement for Save to vanish.
        p.locator("#next").click()
        assert p.locator("#email").is_visible()
        assert row(p)=="prepared"
        assert p.evaluate("()=>counts.final")==0
        p.locator("#final").focus()
        p.locator("#final").press("ArrowRight")
        assert row(p)=="prepared" and p.evaluate("()=>counts.final")==0
        p.locator("#final").click()
        assert row(p)=="unresolved"
        assert p.evaluate("()=>counts.final")==1
        close(ctx,p,d,e)
    print("Native Save/Next, no-Save, manual final submission: PASS")
    ctx,p,d,e=launch(browser,NEW,width=320)
    prepare(p)
    p.wait_for_function("()=>__roots[0].getElementById('tray').inert")
    assert p.locator("#code").evaluate("(e)=>document.activeElement===e")
    p.locator("#code").press("Enter")
    assert p.evaluate("()=>counts.save")==1
    assert row(p)=="prepared"
    p.locator("#next").click()
    assert p.locator("#email").is_visible()
    assert p.evaluate("()=>counts.final")==0
    close(ctx,p,d,e)
    print("Narrow-screen tray handoff and native Enter: PASS")
    ctx,p,d,e=launch(browser,NEW)
    prepare(p)
    p.locator("#code").fill("0"*29+"2")
    p.locator("#save").click()
    p.locator("#next").click()
    assert p.locator("#email").is_visible()
    p.locator("#final").click()
    assert p.evaluate("()=>counts.final")==0
    assert row(p)=="prepared"
    assert "Unassociated submission stopped" in status(p)
    close(ctx,p,d,e)
    print("Changed barcode cannot authorize final submission: PASS")
    ctx,p,d,e=launch(browser,NEW)
    prepare(p)
    # A hidden final submitter cannot be used by an implicit Enter or script requestSubmit.
    p.evaluate("()=>document.querySelector('form').requestSubmit(document.querySelector('#final'))")
    assert p.evaluate("()=>counts.final===0 && counts.unexpected===0")
    assert row(p)=="prepared"
    close(ctx,p,d,e)
    print("Wrong submitter fenced at barcode stage: PASS")
    ctx,p,d,e=launch(browser,NEW,"delayed",auto=True)
    p.wait_for_function("(code)=>document.querySelector('#code').value===code",arg=CODE)
    p.locator("#save").wait_for(state="visible")
    assert not p.locator("#next").is_enabled()
    assert p.evaluate("()=>counts.save===0 && counts.next===0")
    p.locator("#save").click()
    p.wait_for_function("()=>!document.querySelector('#next').disabled")
    p.wait_for_function("(key)=>{const s=JSON.parse(__storage[key]||'{}');return JSON.stringify(s).includes('nativeEnabled')}",arg=KEY+":diagnostics")
    p.locator("#next").click()
    assert p.locator("#email").is_visible() and row(p)=="prepared"
    assert p.evaluate("()=>counts.save===1 && counts.next===1 && counts.final===0")
    close(ctx,p,d,e)
    print("Delayed Save appearance and Next enablement with automatic preparation: PASS")
    browser.close()
