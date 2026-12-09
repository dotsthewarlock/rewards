"""Matched synthetic screenshots, isolated from provider networks."""
from pathlib import Path
import json,time,hashlib,copy
from playwright.sync_api import sync_playwright
OUT=Path("/tmp/reward-visual");OUT.mkdir(exist_ok=True)
OLD=Path("redeem/Reward_Redemption_v0.5.3.user.js").read_text()
NEW=Path("redeem/Reward_Redemption_v0.6.0.user.js").read_text()
KEY="otr:CA1126PKIZ:v1";BAL=KEY+":zift-balances:v1";PROOF=KEY+":zift-exhaustion:v1"
OTR="https://prepaidrewards.ca/CA1126PKIZ";ZIFT="https://zillionsgift.ca/en/"
NOW=int(time.time()*1000)-10000
R=[{"id":ch*64,"serial":str(i+1).zfill(15),"url":"https://zillionsgift.ca/fixture?synthetic="+str(i+1),"value":15,"at":NOW,"used":False} for i,ch in enumerate("abcd")]
W={"schemaVersion":1,"campaign":"CA1126PKIZ","revision":3,"email":"synthetic@example.invalid","autoPrepare":False,"diagnosticLevel":"standard","rows":[{"id":r["id"],"last4":str(i+1).zfill(4),"state":"claimed","at":NOW} for i,r in enumerate(R)],"current":None,"rewards":R,"events":[],"view":{"mode":"compact","width":"compact","tab":"results"}}
def obs(i,ready,cents):
    r=R[i];return {"identity":"matched","rewardId":r["id"],"rewardSerial":r["serial"],"rewardAt":NOW,"revision":3,"at":NOW+1000,"stage":"home","currency":"CAD","readiness":ready,"cents":cents}
B={"schemaVersion":1,"evidence":[obs(0,"positive",1000),obs(1,"zero-unconfirmed",0)]}
P={"schemaVersion":1,"proofs":[{"rewardId":R[2]["id"],"rewardSerial":R[2]["serial"],"rewardAt":NOW,"revision":3,"at":NOW+2000,"state":"confirmed","source":"native-exhaustion"}]}
def workspace(state):
    w=copy.deepcopy(W)
    if state=="empty":
        w.update(rows=[],rewards=[],current=None);w["view"]["tab"]="queue"
    if state in ["error","queue"]:
        code="0"*29+"7";rid=hashlib.sha256(("CA1126PKIZ:"+code).encode()).hexdigest()
        w["rows"].append({"id":rid,"last4":"0007","code":code,"state":"queued","at":NOW});w["current"]=rid;w["view"]["tab"]="queue"
    return w
def html(adapter,state):
    if adapter=="otr":
        err='<div class="form-error-inner">Invalid barcode</div>' if state=="error" else ""
        body='<main><div class="bcr-redemption"><form id="new_workflow_data"><section id="target_errors">'+err+'</section><div class="step step_active" data-step="3"><section id="target_codes"><input class="wizard-serial-number" type="text"></section><input type="button" value="Next" disabled></div></form></div></main>'
    else:
        bal="$10.00" if state not in ["error","empty","processing"] else ("unknown" if state=="error" else "$0.00")
        serial=R[0]["serial"] if state not in ["empty","processing"] else "0000"
        body='<header class="page-header"><div class="card-serial-item"><span class="card-serial">'+serial+'</span></div><div class="card-balance-item"><span class="card-balance">'+bal+'</span></div><a data-role="card-signout-link">Sign out</a></header><main>'
        if state=="processing":body+="<p>Please wait while we validate your card details</p>"
        body+="<h2>Provider fixture</h2><button type='button'>Native action</button></main>"
    return '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,"><style>body{font:16px system-ui;margin:16px}main{max-width:600px}input,button{min-height:48px}input{max-width:100%}</style></head><body>'+body+'</body></html>'
INIT=r"""
window.__roots=[];const original=Element.prototype.attachShadow;Element.prototype.attachShadow=function(o){const r=original.call(this,o);__roots.push(r);return r};
window.__storage={};window.GM_getValue=(k,f)=>__storage[k]??f;window.GM_setValue=(k,v)=>{__storage[k]=v};window.__submissions=0;document.addEventListener('submit',e=>{window.__submissions++;e.preventDefault()},true);
"""
GEOMETRY=r"""(adapter)=>{const r=__roots[0],tray=r.getElementById(adapter==='otr'?'tray':'zTray'),head=tray.querySelector('header');const b=tray.getBoundingClientRect();
 const controls=[...head.querySelectorAll('button')].filter(x=>x.getClientRects().length);
 return {width:b.width,viewport:innerWidth,overflow:tray.scrollWidth>tray.clientWidth+1,headOverflow:head.scrollWidth>head.clientWidth+1,targets:controls.map(x=>({id:x.id,w:x.getBoundingClientRect().width,h:x.getBoundingClientRect().height,name:x.getAttribute('aria-label')||x.textContent.trim()}))};
}"""
CONTRAST=r"""(adapter)=>{const r=__roots[0],el=r.getElementById(adapter==='otr'?'rewardTotal':'zTotalAmount');
 const color=x=>x.match(/\d+(?:\.\d+)?/g).slice(0,3).map(Number);
 const lum=c=>c.map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((s,x,i)=>s+x*[.2126,.7152,.0722][i],0);
 const fg=lum(color(getComputedStyle(el).color)),bg=lum(color(getComputedStyle(el.closest('header')).backgroundColor));return (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05);
}"""
def visit(browser,source,adapter,state,width,version):
    url=OTR if adapter=="otr" else ZIFT
    c=browser.new_context(viewport={"width":width,"height":923},device_scale_factor=1,service_workers="block",reduced_motion="reduce")
    denied=[];errors=[]
    def route(r):
        if r.request.url==url and r.request.resource_type=="document":r.fulfill(content_type="text/html",body=html(adapter,state))
        else:denied.append(r.request.url);r.abort()
    c.route("**/*",route);c.add_init_script(INIT);p=c.new_page();p.on("pageerror",lambda e:errors.append(str(e)));p.goto(url)
    w=workspace(state)
    seed={KEY:json.dumps(w),BAL:json.dumps(B if state!="empty" else {"schemaVersion":1,"evidence":[]}),PROOF:json.dumps(P if state!="empty" else {"schemaVersion":1,"proofs":[]})}
    p.evaluate("v=>Object.assign(__storage,v)",seed);p.evaluate("(s)=>(0,eval)(s)",source)
    if adapter=="otr":
        p.wait_for_function("()=>__roots[0]?.getElementById('auto')&&!__roots[0].getElementById('auto').disabled",timeout=5000)
    else:
        p.wait_for_function("()=>__roots[0]?.getElementById('zInventory')?.children.length>0",timeout=5000)
    # Capture the settled native observation, not the initial pending projection.
    if adapter=="zift" and state=="populated":
        p.wait_for_function("()=>__roots[0].getElementById('zBalance').textContent==='$10.00'",timeout=8000)
    elif adapter=="zift" and state=="error":
        p.wait_for_function("()=>__roots[0].getElementById('zStatus').dataset.tone==='warning'",timeout=8000)
    else:
        p.wait_for_timeout(550)
    p.screenshot(path=str(OUT/f"{adapter}-{state}-{width}-{version}.png"),animations="disabled")
    if state=="populated":
        selector="#rewardRows details.group" if adapter=="otr" else "#zHistory"
        p.evaluate("(s)=>{const d=__roots[0].querySelector(s);if(!d)throw Error('missing completed history');d.open=true}",selector)
        p.screenshot(path=str(OUT/f"{adapter}-completed-{width}-{version}.png"),animations="disabled")
        p.evaluate("(s)=>__roots[0].querySelector(s).open=false",selector)
    if version=="candidate" and adapter=="zift" and state=="error":
        assert p.evaluate("()=>__roots[0].getElementById('zPhase').textContent.includes('Balance needs review')")
    if version=="candidate":
        g=p.evaluate(GEOMETRY,adapter)
        assert g["width"]<=width and not g["overflow"] and not g["headOverflow"],g
        assert all(x["w"]>=47.5 and x["h"]>=47.5 and x["name"] for x in g["targets"]),g
        assert p.evaluate(CONTRAST,adapter)>=4.5
        value=p.evaluate("(a)=>__roots[0].getElementById(a==='otr'?'rewardTotal':'zTotalAmount').textContent",adapter)
        assert value==("—" if state=="empty" else "$10.00"),(adapter,state,width,value)
        assert p.evaluate("(a)=>__roots[0].getElementById(a==='otr'?'claimCount':'zTotals').textContent.includes('unverified')",adapter)
        if adapter=="zift" and state=="processing":
            assert p.evaluate("()=>__roots[0].getElementById('zPhase').textContent.includes('Provider processing')")
            assert p.evaluate("()=>[...__roots[0].querySelectorAll('.rrOpen')].every(b=>b.disabled)")
        if adapter=="otr" and state=="error":
            assert p.evaluate("()=>__roots[0].getElementById('claimPhase').textContent.includes('Provider error')")
        settings="settingsOpen" if adapter=="otr" else "zSettingsOpen"
        p.evaluate("(id)=>__roots[0].getElementById(id).click()",settings)
        assert p.evaluate("(id)=>__roots[0].getElementById(id).open","settings" if adapter=="otr" else "zSettings")
        p.wait_for_function("(id)=>__roots[0].getElementById(id).getAttribute('aria-expanded')==='true'",arg=settings,timeout=1000)
        p.evaluate("(id)=>__roots[0].getElementById(id).click()",settings)
        if adapter=="otr":
            p.evaluate("()=>__roots[0].getElementById('addCards').click()")
            assert p.evaluate("()=>__roots[0].getElementById('addPanel').open&&!__roots[0].getElementById('queuePanel').hidden")
        side="side" if adapter=="otr" else "zSide"
        p.evaluate("(id)=>__roots[0].getElementById(id).click()",side)
        assert p.evaluate("()=>__roots[0].host.dataset.side")=="left"
        assert p.evaluate("()=>__roots[0].host.dataset.mode")=="compact"
        p.evaluate("(id)=>__roots[0].getElementById(id).focus()",side)
        p.keyboard.press("Tab")
        assert p.evaluate("()=>!!__roots[0].activeElement")
        assert p.evaluate("()=>window.__submissions")==0
        assert p.evaluate("(urls)=>urls.every(url=>!document.documentElement.outerHTML.includes(url)&&!__roots[0].innerHTML.includes(url)&&!JSON.stringify(sessionStorage).includes(url))",[r["url"] for r in R])
        assert p.evaluate("(k)=>JSON.parse(__storage[k]).schemaVersion",KEY)==1
        print("PASS",adapter,state,width,g["width"],"contrast",round(p.evaluate(CONTRAST,adapter),2),flush=True)
    assert not denied,denied
    assert not errors,errors
    c.close()
with sync_playwright() as pw:
    browser=pw.chromium.launch()
    assert browser.version=="159.0.8154.6"
    for width in (320,412,1280):
        for adapter,states in (("otr",("empty","queue","populated","error")),("zift",("empty","populated","processing","error"))):
            for version,source in (("baseline",OLD),("candidate",NEW)):
                for state in states:visit(browser,source,adapter,state,width,version)
    browser.close()
print("G2-G3 matched screenshots and presentation contracts complete")
