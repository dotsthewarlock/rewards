"""Exact userscript, intercepted synthetic browser navigation. No provider traffic."""
from pathlib import Path
import copy,hashlib,json,time
from playwright.sync_api import sync_playwright
SRC=Path("redeem/Reward_Redemption_v0.5.3.user.js").read_text()
KEY="otr:CA1126PKIZ:v1"
BAL=KEY+":zift-balances:v1"
ORDER=KEY+":zift-orders:v1"
OTR="https://prepaidrewards.ca/CA1126PKIZ"
ZIFT="https://zillionsgift.ca/"
CART=ZIFT+"en/checkout/cart/"
VALID=ZIFT+"en/loginDetails/"
TAB="c0000000-0000-4000-8000-000000000001"
NOW=int(time.time()*1000)-10000
R=[{"id":ch*64,"serial":str(i+1).zfill(15),"url":ZIFT+"fixture?synthetic="+str(i+1),"value":15,"at":NOW,"used":False} for i,ch in enumerate("ab")]
W={"schemaVersion":1,"campaign":"CA1126PKIZ","revision":3,"email":"","autoPrepare":False,"diagnosticLevel":"standard","rows":[{"id":r["id"],"last4":str(i+1).zfill(4),"state":"claimed","at":NOW} for i,r in enumerate(R)],"current":None,"rewards":R,"events":[],"view":{"mode":"compact","width":"compact","tab":"results"}}
OBS=lambda r,ready,cents,at:{"identity":"matched","rewardId":r["id"],"rewardSerial":r["serial"],"rewardAt":NOW,"revision":3,"at":at,"stage":"home","currency":"CAD","readiness":ready,"cents":cents}
EVIDENCE={"schemaVersion":1,"evidence":[OBS(R[0],"positive",1000,NOW+1000),OBS(R[1],"zero-unconfirmed",0,NOW+2000)]}
RECORD={"order":"000001","rewardId":R[0]["id"],"rewardAt":NOW,"at":NOW+2000,"currency":"CAD","before":1500,"total":500,"items":[{"merchant":"Synthetic Merchant","quantity":1,"unitCents":500}],"after":None,"provenance":"recovered"}
ACTIVE={"tab":TAB,"rewardId":R[0]["id"],"rewardAt":NOW,"revision":3,"before":1000,"at":NOW+3000,"snapshot":None}
def order(active=None):
    return {"schemaVersion":1,"orders":[RECORD],"active":active,"blockedUntil":0}
def page_html(url):
    header="" if url==OTR else "<header class='page-header'><div class='card-serial-item'><span class='card-serial'>"+R[0]["serial"]+"</span></div><div class='card-balance-item'><span class='card-balance'>$10.00</span></div><a data-role='card-signout-link'>Sign out</a></header>"
    cls="checkout-cart-index" if url==CART else ""
    return "<html><head><link rel='icon' href='data:,'></head><body class='"+cls+"'>"+header+"<main>Offline navigation fixture</main></body></html>"
INIT=r"""
window.__roots=[];const real=Element.prototype.attachShadow;Element.prototype.attachShadow=function(o){const r=real.call(this,o);__roots.push(r);return r};
window.__storage={};window.GM_getValue=(k,f)=>__storage[k]??f;
window.GM_setValue=(k,v)=>{__storage[k]=v; if(k.endsWith(':zift-orders:v1'))console.log('ORDER_FIXTURE:'+v)};
"""
def launch(browser,url,workspace=W,active=None,accept=True,balances=EVIDENCE):
    c=browser.new_context(service_workers="block",viewport={"width":1280,"height":844},reduced_motion="reduce")
    destinations=[];denied=[];writes=[];dialogs=[];errors=[]
    def route(r):
        u=r.request.url
        if r.request.resource_type=="document" and u in [OTR,ZIFT,CART,VALID,*[x["url"] for x in R]]:
            if u in [x["url"] for x in R]:
                destinations.append((u,r.request.headers.get("referer"),r.request.method))
            # Deliberately permissive source policy; navigation must explicitly suppress referrer.
            r.fulfill(status=200,headers={"Content-Type":"text/html","Referrer-Policy":"unsafe-url"},body=page_html(u))
        else:
            denied.append(u);r.abort()
    c.route("**/*",route);c.add_init_script(INIT)
    p=c.new_page();p.on("pageerror",lambda e:errors.append(str(e)))
    p.on("console",lambda m:writes.append(json.loads(m.text.split(":",1)[1])) if m.text.startswith("ORDER_FIXTURE:") else None)
    def dialog(d):
        dialogs.append(d.message)
        d.accept() if accept else d.dismiss()
    p.on("dialog",dialog)
    p.goto(url)
    p.evaluate("([v,tab])=>{Object.assign(__storage,v);sessionStorage.setItem('reward-redemption:zift-order-tab',tab)}",[{KEY:json.dumps(workspace),BAL:json.dumps(balances),ORDER:json.dumps(order(active))},TAB])
    p.evaluate("(s)=>(0,eval)(s)",SRC)
    return c,p,destinations,denied,writes,dialogs,errors
def button(p,label,ending=None,disabled=False):
    script="""({label,ending,disabled})=>{const root=__roots[0];return root&&[...root.querySelectorAll('button')].find(b=>b.textContent.trim()===label&&(ending===null||b.closest('.zReward,.item')?.textContent.includes(ending))&&b.disabled===disabled)}"""
    args={"label":label,"ending":ending,"disabled":disabled}
    p.wait_for_function(script,arg=args,timeout=5000)
    return p.evaluate_handle(script,args).as_element()
def click(p,label,ending=None):
    b=button(p,label,ending)
    assert p.evaluate("(url)=>!document.documentElement.outerHTML.includes(url)&&!__roots[0].innerHTML.includes(url)&&!JSON.stringify(sessionStorage).includes(url)",R[0]["url"])
    b.click(timeout=5000)
def done(c,p,dest,denied,errors,expected):
    if expected:
        p.wait_for_url(expected,timeout=5000)
        assert dest==[(expected,None,"GET")],dest
        assert p.evaluate("()=>document.referrer")===""
    else:
        p.wait_for_timeout(400)
        assert not dest,dest
    assert len(c.pages)==1
    assert not denied,denied
    assert not errors,errors
    c.close()
with sync_playwright() as pw:
    b=pw.chromium.launch()
    assert b.version=="159.0.8154.6"
    # Cross-origin navigation from OTR uses current tab and suppresses referrer.
    c,p,d,x,w,g,e=launch(b,OTR)
    click(p,"Open reward","0001")
    done(c,p,d,x,e,R[0]["url"])
    assert not g
    print("OTR Open reward: same tab, no referrer, no popup")
    # An active claim must not silently lose its in-memory binding.
    pending=copy.deepcopy(W)
    code="0"*29+"3";rid=hashlib.sha256(("CA1126PKIZ:"+code).encode()).hexdigest()
    pending["rows"].append({"id":rid,"last4":"0003","code":code,"state":"prepared","at":NOW})
    pending["current"]=rid
    c,p,d,x,w,g,e=launch(b,OTR,pending,accept=False)
    click(p,"Open reward","0001")
    assert g and "unfinished claim" in g[0]
    assert json.loads(p.evaluate("(k)=>__storage[k]",KEY))["rows"][-1]["state"]=="prepared"
    done(c,p,d,x,e,None)
    print("Unfinished OTR claim departure confirmation: PASS")
    # Same-origin reopen, with existing active order context retired under lock.
    c,p,d,x,w,g,e=launch(b,ZIFT,active=ACTIVE)
    click(p,"Reopen reward","0001")
    done(c,p,d,x,e,R[0]["url"])
    assert w and w[-1]["active"] is None and w[-1]["orders"]==[RECORD],w
    print("Zift Reopen reward: same tab, no referrer, order history preserved")
    # Different reward, zero balance verification, cancellation and approval.
    c,p,d,x,w,g,e=launch(b,CART,active=ACTIVE,accept=False)
    click(p,"Verify balance","0002")
    assert g and "current tab" in g[0]
    assert json.loads(p.evaluate("(k)=>__storage[k]",ORDER))["active"]==ACTIVE
    done(c,p,d,x,e,None)
    c,p,d,x,w,g,e=launch(b,CART,active=ACTIVE)
    click(p,"Verify balance","0002")
    done(c,p,d,x,e,R[1]["url"])
    assert g and "current tab" in g[0] and w[-1]["active"] is None and w[-1]["orders"]==[RECORD]
    print("Verify balance: confirm switch, cancel without mutation, same-tab approval")
    # A saved reward without zero evidence has the normal Open label on Zift.
    c,p,d,x,w,g,e=launch(b,ZIFT,balances={"schemaVersion":1,"evidence":[EVIDENCE["evidence"][0]]})
    click(p,"Open reward","0002")
    done(c,p,d,x,e,R[1]["url"])
    assert g
    print("Zift Open reward: same tab and no referrer")
    # Re-read identity from workspace, rather than trust a rendered stale button.
    c,p,d,x,w,g,e=launch(b,ZIFT)
    button(p,"Reopen reward","0001")
    p.evaluate("(k)=>{const v=JSON.parse(__storage[k]);v.rewards[0].url='https://zillionsgift.ca/fixture?synthetic=changed';__storage[k]=JSON.stringify(v)}",KEY)
    click(p,"Reopen reward","0001")
    done(c,p,d,x,e,None)
    # Validation-stage navigation buttons remain disabled.
    c,p,d,x,w,g,e=launch(b,VALID)
    button(p,"Open reward","0001",disabled=True)
    done(c,p,d,x,e,None)
    print("Stale identity and validating-state navigation: fail closed")
    # Submitted orders must not be abandoned by a same-tab switch.
    submitted=copy.deepcopy(ACTIVE)
    submitted["snapshot"]={"page":TAB,"at":NOW+4000,"total":500,"items":RECORD["items"],"submitted":NOW+5000}
    c,p,d,x,w,g,e=launch(b,CART,active=ACTIVE)
    button(p,"Reopen reward","0001")
    p.evaluate("([k,v])=>__storage[k]=v",[ORDER,json.dumps(order(submitted))])
    click(p,"Reopen reward","0001")
    assert "awaiting confirmation" in p.evaluate("()=>__roots[0].getElementById('zNavigation').textContent")
    assert json.loads(p.evaluate("(k)=>__storage[k]",ORDER))["active"]==submitted
    done(c,p,d,x,e,None)
    print("Submitted order context protected")
    b.close()
