"""Shared synthetic success fixture; no real merchant traffic or credentials."""
import json
CODE = "012345678901234567890123456789"
OTHER = "000000000000000000000000000001"
URL = "https://getmybonus.ca/CA1126VANW/synthetic-success"
SLUG = "CA1126VANW"
FLAT = '<div class="title">Bonus Code</div><div class="text">000012345678</div><div class="title">PIN</div><div class="text">0000</div>'
NESTED = '<section><div><div class="title">Bonus Code:</div></div><div><span class="text">0000<span>12345678</span></span></div></section><section><div class="title">PIN</div><div><span class="text">0000</span></div></section>'
BAD_FIELDS = {
    "duplicate alias": NESTED+'<div class="title">Card PIN</div><div class="text">9999</div>',
    "duplicate value": FLAT.replace('<div class="title">PIN', '<div class="text">1234</div><div class="title">PIN'),
    "hidden label": FLAT.replace('class="title">PIN','class="title" hidden>PIN'),
    "hidden value": FLAT.replace('class="text">0000</div>','class="text" style="visibility:hidden">0000</div>'),
    "hidden value fragment": FLAT.replace('000012345678','0000<span hidden>12345678</span>'),
    "missing label": FLAT.replace('<div class="title">PIN</div>',''),
    "missing value": FLAT.replace('<div class="text">000012345678</div>',''),
    "unknown boundary": FLAT.replace('<div class="text">000012345678','<div class="title">Other</div><div class="text">000012345678'),
    "empty label": FLAT.replace('>Bonus Code<','><'),
    "nested markers": FLAT.replace('>Bonus Code<','><span class="text">Bonus Code</span><'),
}
def success_fixture(nested=False, seed=True):
    review = dict(origin="https://getmybonus.ca",campaign=SLUG,
        documentToken="00000000-0000-0000-0000-000000000001",
        attemptId="00000000-0000-0000-0000-000000000002",queueId="fixture-row",
        code=CODE,product="$100 Vanilla prepaid card",reward="Walmart eGift Card",
        cardMerchant="Walmart",valueRecent="15.00",email="fixture@example.invalid",terms=True)
    active = dict(id="fixture-row",code=CODE,phase="submitted",ts=1,schema="rewards.pending/1",attempt=review)
    queue = [dict(id="fixture-row",code=CODE,state="pending",submitted=1),
             dict(id="next-row",code=OTHER,state="queued")]
    seed_script = f"""localStorage.clear();
localStorage.setItem('bs_rewards:{SLUG}:active',JSON.stringify({json.dumps(active)}));
localStorage.setItem('bs_rewards:{SLUG}:queue',JSON.stringify({json.dumps(queue)}));""" if seed else ""
    return f"""<!doctype html><html><body data-slug="{SLUG}">
<main class="value-add wizard"><section class="redemption-form">
<p id="eligible">Eligible Card: {OTHER}</p>
<div class="confirmation-block"><h3>You earned $15</h3><p class="h5">Walmart eGift Card</p>
<div class="codes-container">{NESTED if nested else FLAT}</div></div>
<button class="btn-claim-another-code">Claim Another</button></section></main>
<script>
{seed_script}
window.merchantActions=0;
document.querySelector('main').addEventListener('click',()=>window.merchantActions++);
window.before=JSON.stringify(Object.entries(localStorage).sort());
</script></body></html>"""
def assert_captured(page, number="000012345678", pin="0000"):
    data=page.evaluate("""()=>({active:localStorage.getItem('bs_rewards:CA1126VANW:active'),
      queue:JSON.parse(localStorage.getItem('bs_rewards:CA1126VANW:queue')),
      rewards:JSON.parse(localStorage.getItem('bs_rewards:CA1126VANW:giftcards')),
      history:JSON.parse(localStorage.getItem('bs_rewards:CA1126VANW:history')),
      clicks:window.merchantActions})""")
    assert data["active"] is None and data["clicks"] == 0
    assert [r["state"] for r in data["queue"]] == ["complete","queued"]
    assert len(data["rewards"]) == len(data["history"]) == 1
    assert data["rewards"][0]["sourceRedemptionCode"] == data["history"][0]["code"] == CODE
    assert data["rewards"][0]["gcNumber"] == number
    assert data["rewards"][0]["gcPin"] == pin

def exercise_legacy_maintenance(playwright):
    for version in ('15.1','15.2'):
        _exercise_legacy_maintenance(playwright,version)
    _exercise_pending_recovery(playwright)
    _exercise_v154(playwright)
    _exercise_v155(playwright)
    _exercise_v156(playwright)
    _exercise_v157(playwright)
    _exercise_v158(playwright)
    _exercise_v159(playwright)
    _exercise_v1510(playwright)
    _exercise_v1511(playwright)

def _exercise_legacy_maintenance(playwright,version):
    from pathlib import Path
    from hashlib import sha256
    import subprocess
    base=Path(__file__).resolve().parents[1]
    source=base/f"maintenance/Redeem_Prepaid_Rewards_v{version}.js"
    assert sha256((base/"maintenance/Redeem_Prepaid_Rewards_v15.1.js").read_bytes()).hexdigest()=="a4f4a98f047e33bd2eb1d9db575e63dd1fbad9839fbb1044e6c0d7f43049a798"
    data=source.read_bytes()
    baseline=base.parent/"redeem/Redeem_Prepaid_Rewards_v15.js"
    assert sha256(baseline.read_bytes()).hexdigest()=="23bceac57b1d72ea1e8c452ae51ac665e0db1e8a967156be5b320ec6895d62b1"
    print("Legacy candidate SHA256 "+sha256(data).hexdigest()+" blob "+subprocess.check_output(["git","hash-object",str(source)],cwd=base).decode().strip(),flush=True)
    script=data.decode()
    browser=playwright.chromium.launch()
    try:
        context=browser.new_context()
        entry_url=URL.rsplit("/",1)[0]+"/synthetic-entry"
        retained_url=URL+"?retained=1"
        entry=f"""<!doctype html><html><body data-slug="{SLUG}">
<main class="bcr-redemption"><form id="new_workflow_data"><div class="step step_active">
<input class="wizard-serial-number" name="fixture"><button type="button">Get My Bonus</button>
</div></form></main>
<script>
window.merchantActions=0;
const form=document.querySelector('form');
for(const name of ['click','input','change','keydown','submit']) form.addEventListener(name,e=>{{window.merchantActions++;e.preventDefault();}});
</script></body></html>"""
        def route_fixture(route):
            bodies={URL:success_fixture(),entry_url:entry,retained_url:success_fixture(nested=True,seed=False)}
            if route.request.url in bodies:
                route.fulfill(status=200,content_type="text/html",body=bodies[route.request.url])
            else:
                route.abort()
        context.route("**/*",route_fixture)
        page=context.new_page()
        prefix="bs_rewards:"+SLUG+":"
        def setup(fields=FLAT,eligible=CODE,disable=False):
            page.goto(URL)
            page.locator(".codes-container").evaluate("(el,html)=>el.innerHTML=html",fields)
            page.locator("#eligible").evaluate("(el,text)=>el.textContent=text",eligible if eligible.startswith("Eligible") else "Eligible Card: "+eligible)
            page.evaluate("""([p,disabled])=>{const a=JSON.parse(localStorage.getItem(p+'active'));delete a.schema;delete a.attempt;localStorage.setItem(p+'active',JSON.stringify(a));document.querySelector('.btn-claim-another-code').disabled=disabled;}""",[prefix,disable])
        def run():
            page.evaluate(script)
            page.wait_for_function("([p,v])=>window.__BS_REWARDS__?.version===v&&localStorage.getItem(p+'lock')===null",arg=[prefix,version],timeout=12000)
        def cache():
            return page.evaluate("""p=>Object.fromEntries(['giftcards','history','queue','active'].map(n=>[n,JSON.parse(localStorage.getItem(p+n)||'null')]))""",prefix)
        def stopped():
            assert page.evaluate("window.merchantActions") == 0
        def assert_restart_stopped(expected):
            # Navigate to a different document on the same synthetic origin.
            # The entry fixture must never seed, clear or modify retained cache.
            page.goto(entry_url)
            assert page.evaluate("typeof window.__BS_REWARDS__==='undefined'")
            assert cache()==expected
            run()
            stopped()
            assert cache()==expected
            assert page.locator(".wizard-serial-number").input_value()==""
            # A second invocation also must not replay the pending item.
            run()
            stopped()
            assert cache()==expected
        def recover_retained_confirmation(number="000012345678",pin="0000"):
            page.goto(retained_url)
            page.locator("#eligible").evaluate("(el,code)=>el.textContent='Eligible Card: '+code",CODE)
            page.locator(".codes-container").evaluate("(el,html)=>el.innerHTML=html",
                NESTED.replace("0000<span>12345678</span>",number).replace(">0000</span></div></section>",">"+pin+"</span></div></section>"))
            page.locator(".btn-claim-another-code").evaluate("el=>el.disabled=true")
            run()
            assert_captured(page,number,pin)
        for fields in (FLAT,NESTED):
            setup(fields,disable=True)
            run()
            assert_captured(page)
            run() # exact repeat is idempotent
            assert_captured(page)
        for name,fields in BAD_FIELDS.items():
            setup(fields)
            before=cache()
            run()
            assert cache()==before,name
            stopped()
        for eligible in (OTHER,"Eligible Card:","Eligible Card: "+CODE+" Eligible Card: "+OTHER,"Eligible Card: "+CODE+" Eligible Card:"):
            setup(NESTED,eligible)
            before=cache()
            run()
            assert cache()==before
            stopped()
        for conflict in ("same-credential-other-source","same-source-other-credential","history-other-source"):
            setup(NESTED)
            page.evaluate("""([p,mode,code,other])=>{const key='000012345678|0000';if(mode==='history-other-source'){localStorage.setItem(p+'history',JSON.stringify([{code:other,giftKey:key}]));return;} const row={key,cardMerchant:'Walmart',valueRecent:'15.00',gcNumber:'000012345678',gcPin:'0000',sourceRedemptionCode:other,slug:'CA1126VANW',ts:1};if(mode==='same-source-other-credential'){row.sourceRedemptionCode=code;row.gcPin='9999';row.key='000012345678|9999';}localStorage.setItem(p+'giftcards',JSON.stringify([row]));}""",[prefix,conflict,CODE,OTHER])
            before=cache()
            run()
            assert cache()==before,conflict
            stopped()
        for field in ("giftcards","history","queue","active"):
            for mode in ("throw","ignore"):
                setup(NESTED)
                page.evaluate("""([p,field,mode])=>{const set=Storage.prototype.setItem,remove=Storage.prototype.removeItem;window.restoreFault=()=>{Storage.prototype.setItem=set;Storage.prototype.removeItem=remove};Storage.prototype.setItem=function(k,v){if(k===p+field){if(mode==='throw')throw Error('synthetic quota');return;}return set.call(this,k,v)};Storage.prototype.removeItem=function(k){if(k===p+field){if(mode==='throw')throw Error('synthetic quota');return;}return remove.call(this,k)};}""",[prefix,field,mode])
                run()
                partial=cache()
                assert partial["active"] is not None,(field,mode)
                assert partial["queue"][1]["state"]=="queued",(field,mode)
                assert partial["queue"][0]["state"]==("complete" if field=="active" else "pending"),(field,mode)
                stopped()
                page.evaluate("window.restoreFault();document.querySelector('.btn-claim-another-code').disabled=true")
                run()
                assert_captured(page)
        # Counterexample from ARCH: failure before any durable capture evidence,
        # then a fresh recognized entry. No new marker can be relied on.
        for failure in ("parser","throw","ignore"):
            setup(BAD_FIELDS["missing value"] if failure=="parser" else NESTED)
            if failure!="parser":
                page.evaluate("""([p,mode])=>{const set=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k===p+'giftcards'){if(mode==='throw')throw Error('synthetic quota');return;}return set.call(this,k,v);}}""",[prefix,failure])
            before=cache()
            run()
            stopped()
            assert cache()==before and before["giftcards"] is None and before["history"] is None,failure
            assert_restart_stopped(before)
            recover_retained_confirmation("00AB12CD34","00X9")
        # Older pending rows can lack one or both submission markers. Absence
        # alone is not evidence that they were never submitted.
        for markers in ("timestamp-only","active-only","neither"):
            setup(BAD_FIELDS["missing value"])
            page.evaluate("""([p,mode])=>{if(mode!=='active-only')localStorage.removeItem(p+'active');if(mode!=='timestamp-only'){const q=JSON.parse(localStorage.getItem(p+'queue'));delete q[0].submitted;localStorage.setItem(p+'queue',JSON.stringify(q));}}""",[prefix,markers])
            before=cache()
            run()
            stopped()
            assert cache()==before
            assert_restart_stopped(before)
            recover_retained_confirmation()
        if version=="15.2":
            # Screenshot establishes visible role labels, not their exact DOM
            # placement. Test both explicit inline and adjacent same-row labels.
            number,pin="00AB12CD34","00X9"
            inline='<div class="text">Bonus Code : <a>'+number+'</a></div><div class="text">PIN : <a>'+pin+'</a></div>'
            adjacent='<div><span>Bonus Code :</span><div class="text">'+number+'</div></div><div>PIN : <div class="text">'+pin+'</div></div>'
            reverse='<div class="text">PIN : '+pin+'</div><div class="text">Bonus Code : '+number+'</div>'
            for fields in (inline,adjacent,reverse):
                setup(fields,disable=True)
                run()
                assert_captured(page,number,pin)
                run()
                assert_captured(page,number,pin)
            for fields in (
                '<div class="text">'+number+'</div><div class="text">'+pin+'</div>',
                '<div class="text">'+pin+'</div><div class="text">'+number+'</div>',
                inline.replace('PIN :','Card Number :'),
                inline.replace('PIN :','Other :'),
                inline.replace('PIN :',''),
                inline.replace('PIN :','PIN : Bonus Code :'),
                inline.replace('Bonus Code :','<span hidden>Bonus Code :</span>'),
                inline.replace(number,'00AB<span hidden>12CD34</span>'),
                inline.replace('<div class="text">PIN','<div class="text" hidden>PIN'),
                adjacent.replace('<span>Bonus Code :</span>','<span hidden>Bonus Code :</span>'),
                adjacent.replace('<span>Bonus Code :</span>','<span>Other :</span>'),
                adjacent.replace('<span>Bonus Code :</span>','<span>Bonus Code :</span><span>Other</span>'),
                adjacent.replace('<span>Bonus Code :</span>','<span>PIN :</span><span>Bonus Code :</span>'),
                adjacent.replace('</div></div><div>PIN','</div><span>PIN :</span></div><div>PIN'),
                inline.replace('<div class="text">Bonus Code','<span>PIN :</span><div class="text">Bonus Code'),
                adjacent.replace(number,'PIN : '+number),
                inline+'<div class="text">Unrelated</div>',
                inline.replace('<div class="text">PIN','<div class="title text">PIN'),
                inline.replace(number,'<span class="text">'+number+'</span>'),
            ):
                setup(fields)
                before=cache()
                run()
                assert cache()==before
                stopped()
            # Preserve exact result linkage and restart safety for new layout.
            setup(inline,eligible=OTHER)
            before=cache()
            run()
            assert cache()==before
            stopped()
            for mode in ("throw","ignore"):
                setup(inline)
                page.evaluate("""([p,mode])=>{const set=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k===p+'giftcards'){if(mode==='throw')throw Error('synthetic quota');return;}return set.call(this,k,v);}}""",[prefix,mode])
                before=cache()
                run()
                assert cache()==before
                stopped()
                assert_restart_stopped(before)
                page.goto(retained_url)
                page.locator("#eligible").evaluate("(el,code)=>el.textContent='Eligible Card: '+code",CODE)
                page.locator(".codes-container").evaluate("(el,html)=>el.innerHTML=html",inline)
                page.locator(".btn-claim-another-code").evaluate("el=>el.disabled=true")
                run()
                assert_captured(page,number,pin)
            print("Legacy v15.2 explicit text-only labels: inline, adjacent, reversed roles, ambiguity, hidden fields, identity and fresh-document fault recovery PASS",flush=True)
        print(f"Legacy v{version} real synthetic bootstrap: flat/nested, exact strings, ambiguity, wrong/missing source, conflicts, all four thrown/ignored writes, exact retry and no advancement on failure PASS",flush=True)
        print(f"Legacy v{version} restart safety: parser/first reward throw/ignored write, retained fresh entry, missing submission markers, repeated invocation, zero actions/cache progression, alphanumeric linked confirmation recovery PASS",flush=True)
    finally:
        browser.close()

# Already visible synthetic confirmation; no legacy bootstrap or merchant action.
def legacy_capture_fixture(seed=True):
    html=success_fixture(seed=seed).replace("Eligible Card: "+OTHER,"Eligible Card: "+CODE).replace(FLAT,'<span class="text">PIN: 0000</span><span class="text">Bonus Code: 000012345678</span>')
    if not seed:
        return html
    return html.replace(
        "window.merchantActions=0;", """const key='bs_rewards:CA1126VANW:active';
const legacy=JSON.parse(localStorage.getItem(key));
delete legacy.schema;delete legacy.attempt;
localStorage.setItem(key,JSON.stringify(legacy));
window.merchantActions=0;""")

CAPTURE_FAULT = """([field,mode])=>{
 const set=Storage.prototype.setItem,remove=Storage.prototype.removeItem;
 const key='bs_rewards:CA1126VANW:'+field;
 const fault=()=>{if(mode==='throw')throw Error('synthetic capture failure');};
 globalThis.restoreCaptureWrite=()=>{Storage.prototype.setItem=set;Storage.prototype.removeItem=remove;delete globalThis.restoreCaptureWrite;};
 Storage.prototype.setItem=function(k,v){if(k===key)return fault();return set.call(this,k,v);};
 Storage.prototype.removeItem=function(k){if(k===key)return fault();return remove.call(this,k);};
}"""


def _exercise_pending_recovery(playwright):
    """v15.3 explicit recovery, no merchant traffic and no advancement."""
    from pathlib import Path
    from hashlib import sha256
    import subprocess
    base=Path(__file__).resolve().parents[1]
    source=base/"maintenance/Redeem_Prepaid_Rewards_v15.3.js"
    script=source.read_text()
    print("v15.3 candidate SHA256 "+sha256(source.read_bytes()).hexdigest()+" blob "+subprocess.check_output(["git","hash-object",str(source)],cwd=base).decode().strip(),flush=True)
    browser=playwright.chromium.launch()
    try:
        context=browser.new_context()
        prefix="bs_rewards:"+SLUG+":"
        entry=URL.rsplit("/",1)[0]+"/synthetic-entry"
        entry_html=f"""<!doctype html><body data-slug="{SLUG}"><main class="bcr-redemption"><form id="new_workflow_data"><div class="step step_active"><input class="wizard-serial-number"><button type="button">Get My Bonus</button></div></form></main><script>window.merchantActions=0;document.querySelector('main').addEventListener('click',()=>window.merchantActions++);</script></body>"""
        def route_fixture(route):
            if route.request.url==URL: route.fulfill(status=200,content_type="text/html",body=legacy_capture_fixture())
            elif route.request.url==entry: route.fulfill(status=200,content_type="text/html",body=entry_html)
            else: route.abort()
        context.route("**/*",route_fixture)
        page=context.new_page()
        def cache():
            return page.evaluate("p=>Object.fromEntries(['giftcards','history','queue','active'].map(n=>[n,localStorage.getItem(p+n)]))",prefix)
        def setup():
            page.goto(URL)
            page.bring_to_front()
        def load():
            page.evaluate(script)
            page.wait_for_function("window.__BS_REWARDS__?.version==='15.3'")
        def review(accept=True):
            page.once("dialog",lambda d:d.accept() if accept else d.dismiss())
            page.locator("#bsplay").click()
            page.wait_for_function("document.querySelector('#bsplay').textContent!=='Cancel verification'")
        def stopped():
            assert page.evaluate("window.merchantActions")==0
        setup()
        before=cache()
        load()
        assert cache()==before
        stopped()
        review(False)
        assert cache()==before
        stopped()
        review()
        assert_captured(page)
        stopped()
        # No confirmation on the next document; exact pending bytes survive repeated launch.
        for mode in ("normal","missing","reviewed","mismatch","duplicate","competing"):
            setup()
            page.evaluate("""([p,mode,other])=>{let q=JSON.parse(localStorage.getItem(p+'queue')),a=JSON.parse(localStorage.getItem(p+'active'));if(mode==='missing'){delete q[0].submitted;localStorage.removeItem(p+'active')}if(mode==='reviewed'){a.schema='rewards.pending/1';localStorage.setItem(p+'active',JSON.stringify(a))}if(mode==='mismatch'){a.code=other;localStorage.setItem(p+'active',JSON.stringify(a))}if(mode==='duplicate')q.push({...q[0],id:'second-pending'});if(mode==='competing')q[1].state='pending';localStorage.setItem(p+'queue',JSON.stringify(q))}""",[prefix,mode,OTHER])
            before=cache()
            page.goto(entry)
            load()
            page.locator("#bsplay").click()
            page.evaluate(script)
            assert cache()==before,mode
            stopped()
        # Exact visible confirmation; all existing capture writes must fail closed.
        for field in ("giftcards","history","queue","active"):
            for mode in ("throw","ignore"):
                setup()
                page.evaluate(CAPTURE_FAULT,[field,mode])
                load()
                review()
                stopped()
                after=cache()
                assert after["active"] is not None,(field,mode)
                assert json.loads(after["queue"])[1]["state"]=="queued"
                page.evaluate("restoreCaptureWrite()")
                review()
                assert_captured(page)
        # A legacy lock, even stale, or the shared Companion lock blocks review.
        setup()
        page.evaluate("p=>localStorage.setItem(p+'lock',JSON.stringify({tab:'other',ts:1}))",prefix)
        before=cache()
        load()
        review()
        assert cache()==before
        stopped()
        page.evaluate("p=>localStorage.removeItem(p+'lock')",prefix)
        page.evaluate("()=>{navigator.locks.request('bs_rewards:companion:data-v1',()=>new Promise(r=>{window.unlockFixture=r}));}")
        page.wait_for_function("typeof window.unlockFixture==='function'")
        review()
        assert cache()==before
        stopped()
        page.evaluate("unlockFixture()")

        # Verified recovery remains explicit across fresh documents.
        setup()
        load()
        review()
        assert_captured(page)
        after=cache()
        page.goto(entry)
        load()
        page.evaluate(script)
        assert cache()==after
        stopped()
        # Exact cached evidence repairs without a merchant action.
        setup()
        load()
        review()
        page.evaluate("""p=>{let q=JSON.parse(localStorage.getItem(p+'queue'));q[0].state='pending';localStorage.setItem(p+'queue',JSON.stringify(q));localStorage.setItem(p+'active',JSON.stringify({id:q[0].id,code:q[0].code,phase:'submitted',ts:1}));}""",prefix)
        page.goto(entry)
        load()
        review()
        assert_captured(page)
        wizard=entry+"?wizard=1"
        wizard_html=f"""<!doctype html><body data-slug="{SLUG}"><main class="bcr-redemption"><form id="new_workflow_data"><input class="wizard-serial-number" hidden><div class="step step_active"><input type="email" id="workflow_data_email"><button type="button" name="commit">Show &amp; Email Code</button><div id="target_errors"></div></div></form></main><script>
window.merchantActions=0;window.mode='none';
const err=()=>document.querySelector('#target_errors').innerHTML='<div class="form-error-inner">Too many requests (429)</div>';
document.querySelector('#workflow_data_email').addEventListener('input',()=>{{if(window.mode==='pre')err()}});
document.querySelector('button').addEventListener('click',()=>{{window.merchantActions++;if(window.mode==='post')err()}});
</script></body>"""
        context.route(wizard,lambda route:route.fulfill(status=200,content_type="text/html",body=wizard_html))
        def seed_wizard(mode):
            page.goto(wizard)
            page.evaluate("""([p,code,other,mode])=>{localStorage.clear();localStorage.setItem(p+'queue',JSON.stringify([{id:'fixture-row',code,state:'queued'},{id:'next-row',code:other,state:'queued'}]));localStorage.setItem(p+'email','fixture@example.invalid');window.mode=mode}""",[prefix,CODE,OTHER,mode])
        def wait_idle(timeout=12000):
            page.wait_for_function("p=>localStorage.getItem(p+'lock')===null&&!document.querySelector('#bsplay').classList.contains('running')&&document.querySelector('#bsplay').textContent!=='Stopping…'",arg=prefix,timeout=timeout)
        def companion_summary():
            for name in ("identity","legacy"):
                page.evaluate((base/"extension"/"core"/(name+".js")).read_text())
            return page.evaluate("slug=>RewardsLegacy.summary(localStorage,slug)",SLUG)
        seed_wizard("pre")
        load()
        page.wait_for_function("document.querySelector('#bsstatus').textContent.includes('stopped without final click')")
        wait_idle()
        after=cache()
        rows=json.loads(after["queue"])
        assert [row["state"] for row in rows]==["queued","queued"] and after["active"] is None
        assert rows[0]["note"].startswith("Merchant restriction")
        stopped()
        page.reload()
        load()
        page.evaluate(script)
        assert cache()==after
        stopped()
        # The old hidden-serial final step is not a fresh entry and must not mutate.
        page.evaluate("window.mode='post'")
        page.locator("#bsplay").click()
        wait_idle()
        assert cache()==after
        stopped()
        fresh=entry+"?fresh=1"
        fresh_html=f"""<!doctype html><body data-slug="{SLUG}"><main class="bcr-redemption"><form id="new_workflow_data"><div class="step step_active"><input class="wizard-serial-number"><button type="button" id="next" disabled>Next</button><input type="email" id="workflow_data_email" hidden><button type="button" name="commit" hidden>Show &amp; Email Code</button><div id="target_errors"></div></div></form></main><script>
window.merchantActions=0;window.events=0;window.mode='post';
const form=document.querySelector('form'),serial=form.querySelector('.wizard-serial-number'),next=form.querySelector('#next'),email=form.querySelector('#workflow_data_email'),submit=form.querySelector('[name=commit]');
for(const name of ['input','change','keydown','keypress','keyup','mousedown','click'])form.addEventListener(name,()=>window.events++);
serial.addEventListener('input',()=>{{next.disabled=!/^\\d{{30}}$/.test(serial.value)}});
next.addEventListener('click',()=>{{next.hidden=true;serial.readOnly=true;email.hidden=false;submit.hidden=false;}});
email.addEventListener('input',()=>{{if(window.mode==='drift')serial.value='000000000000000000000000000001';if(window.mode==='hide')serial.hidden=true;if(window.mode==='replace')serial.replaceWith(serial.cloneNode(true));if(window.mode==='inactive'){{const prior=document.createElement('div');prior.className='step';form.prepend(prior);prior.append(serial);}}if(window.mode==='host'){{const h=document.createElement('div');h.id='rewards-companion-dev';document.body.append(h);}}if(window.mode==='late')setTimeout(()=>serial.value='000000000000000000000000000001',50);}});
submit.addEventListener('mousedown',()=>{{if(window.mode==='mousedown')serial.value='000000000000000000000000000001';}});
submit.addEventListener('click',()=>{{window.merchantActions++;document.querySelector('#target_errors').innerHTML='<div class="form-error-inner">Too many requests (429)</div>';}});
</script></body>"""
        context.route(fresh,lambda route:route.fulfill(status=200,content_type="text/html",body=fresh_html))
        # Wrong/nonblank/hidden/ambiguous initial identities and known resident host.
        for mode in ("wrong","same","hidden","duplicate","host"):
            page.goto(fresh)
            page.evaluate("""([mode,code,other])=>{const s=document.querySelector('.wizard-serial-number');if(mode==='wrong')s.value=other;if(mode==='same')s.value=code;if(mode==='hidden')s.hidden=true;if(mode==='duplicate')s.after(s.cloneNode(true));}""",[mode,CODE,OTHER])
            load()
            if mode=="host": page.evaluate("()=>{const h=document.createElement('div');h.id='rewards-companion-dev';document.body.append(h);}")
            page.locator("#bsplay").click()
            wait_idle()
            assert cache()==after and page.evaluate("window.events")==0,mode
        # A recovered processing row also requires the fresh boundary before requeue.
        for mode in ("processing","verified"):
            page.goto(wizard)
            page.evaluate("""([p,data,mode])=>{for(const [k,v] of Object.entries(data)){if(v===null)localStorage.removeItem(p+k);else localStorage.setItem(p+k,v)}const q=JSON.parse(data.queue);if(mode==='processing'){q[0].state='processing';q[0].note='';localStorage.setItem(p+'active',JSON.stringify({id:q[0].id,code:q[0].code,phase:'processing',ts:1}));}else{q[0].state='complete';q[0].note='Exact pending reward verified; explicit resume required';}localStorage.setItem(p+'queue',JSON.stringify(q));}""",[prefix,after,mode])
            before=cache()
            load()
            page.locator("#bsplay").click()
            wait_idle()
            assert cache()==before,mode
            stopped()
        # A competing host that arrives while the opt-in clipboard read is pending
        # prevents the import and any subsequent execution.
        page.goto(wizard)
        page.evaluate("""p=>{localStorage.clear();localStorage.setItem(p+'clipboard','1');Object.defineProperty(navigator,'clipboard',{value:{readText:async()=>{await new Promise(r=>setTimeout(r,20));const h=document.createElement('div');h.id='rewards-companion-dev';document.body.append(h);return '012345678901234567890123456789';}},configurable:true});}""",prefix)
        before=cache()
        load()
        page.wait_for_selector("#rewards-companion-dev",state="attached")
        page.wait_for_function("document.querySelector('#bsplay').textContent!=='Ⅱ Pause / Stop'")
        assert cache()==before
        stopped()
        # Restore the original held queue and preference for the remaining cases.
        page.evaluate("p=>{localStorage.removeItem(p+'clipboard');localStorage.setItem(p+'email','fixture@example.invalid');}",prefix)
        # Loss of exact visible identity during the wizard, including asynchronous delay.
        for mode in ("drift","hide","replace","inactive","late","host","mousedown"):
            page.goto(fresh)
            page.evaluate("([p,data,mode])=>{for(const [k,v] of Object.entries(data)){if(v===null)localStorage.removeItem(p+k);else localStorage.setItem(p+k,v)}window.mode=mode}",[prefix,after,mode])
            load()
            page.locator("#bsplay").click()
            wait_idle()
            stopped()
            q=json.loads(cache()["queue"])
            assert q[0]["id"]==rows[0]["id"] and q[0]["code"]==CODE and q[1]==rows[1],mode
        page.goto(fresh)
        page.evaluate("([p,data])=>{for(const [k,v] of Object.entries(data)){if(v===null)localStorage.removeItem(p+k);else localStorage.setItem(p+k,v)}}",[prefix,after])
        load()
        page.locator("#bsplay").click()
        page.wait_for_function("window.merchantActions===1")
        assert page.locator(".wizard-serial-number").input_value()==CODE
        wait_idle()
        pending=cache()
        assert json.loads(pending["queue"])[0]["state"]=="pending"
        assert json.loads(pending["active"])["phase"]=="submitted"
        assert json.loads(pending["queue"])[1]==rows[1]
        assert companion_summary()["unresolved"] is True
        page.reload()
        load()
        page.evaluate(script)
        assert cache()==pending
        stopped()
        page.locator("#bsclearcache").click()
        page.locator("#bsconfirmok").click()
        assert cache()==pending
        for mode in ("post","timeout","cancel"):
            seed_wizard(mode)
            load()
            page.wait_for_function("window.merchantActions===1")
            pending=cache()
            if mode=="cancel": page.locator("#bsplay").click()
            wait_idle(40000)
            assert cache()==pending and page.evaluate("window.merchantActions")==1,mode
            page.reload()
            load()
            page.evaluate(script)
            assert cache()==pending,mode
            stopped()
        for field in ("queue","active"):
            for mode in ("throw","ignore"):
                seed_wizard("none")
                page.evaluate("""([p,field,mode])=>{const set=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k===p+field&&((field==='active'&&JSON.parse(v).phase==='submitted')||(field==='queue'&&JSON.parse(v).some(r=>r.state==='pending')))){if(mode==='throw')throw Error('synthetic write failure');return;}return set.call(this,k,v);}}""",[prefix,field,mode])
                load()
                page.wait_for_function("document.querySelector('#bsstatus').textContent.includes('no final click')")
                wait_idle()
                stopped()
                assert json.loads(cache()["queue"])[1]["state"]=="queued"

        # Clipboard import is opt-in, serialized before an ordinary wake and never on pending.
        seed_wizard("post")
        page.evaluate("""([p,code])=>{localStorage.removeItem(p+'queue');localStorage.setItem(p+'clipboard','1');Object.defineProperty(navigator,'clipboard',{value:{readText:async()=>{await new Promise(r=>setTimeout(r,30));return code}},configurable:true});}""",[prefix,CODE])
        load()
        page.wait_for_function("window.merchantActions===1")
        wait_idle()
        assert len(json.loads(cache()["queue"]))==1 and json.loads(cache()["queue"])[0]["code"]==CODE
        pending=cache()
        page.reload()
        page.evaluate("""()=>Object.defineProperty(navigator,'clipboard',{value:{readText:async()=>{window.clipRead=true;return '000000000000000000000000000001'}},configurable:true})""")
        load()
        assert not page.evaluate("!!window.clipRead") and cache()==pending
        stopped()
        # Same-source but conflicting history hash is not authoritative.
        setup()
        load()
        review()
        page.evaluate("""p=>{let q=JSON.parse(localStorage.getItem(p+'queue')),h=JSON.parse(localStorage.getItem(p+'history'));q[0].state='pending';h[0].h='f'.repeat(64);localStorage.setItem(p+'queue',JSON.stringify(q));localStorage.setItem(p+'history',JSON.stringify(h));localStorage.setItem(p+'active',JSON.stringify({id:q[0].id,code:q[0].code,phase:'submitted',ts:1}));}""",prefix)
        page.goto(entry)
        load()
        before=cache()
        review()
        assert cache()==before
        stopped()

        # Existing idle Companion host blocks all initialization, including clipboard.
        setup()
        page.evaluate("""()=>{const h=document.createElement('div');h.id='rewards-companion-dev';document.body.append(h);Object.defineProperty(navigator,'clipboard',{value:{readText:async()=>{window.clipRead=true;return ''}},configurable:true});}""")
        before=page.evaluate("JSON.stringify(Object.entries(localStorage).sort())")
        page.evaluate(script)
        assert page.evaluate("typeof window.__BS_REWARDS__==='undefined'&&!window.clipRead")
        assert page.evaluate("JSON.stringify(Object.entries(localStorage).sort())")==before
        stopped()
        # Host appears in asynchronous hashing during capture: no cache writes or actions.
        setup()
        load()
        before=cache()
        page.evaluate("""()=>{const digest=crypto.subtle.digest.bind(crypto.subtle);crypto.subtle.digest=async(...args)=>{const result=await digest(...args);const h=document.createElement('div');h.id='rewards-companion-dev';document.body.append(h);return result;};}""")
        review()
        assert cache()==before
        stopped()
        print("v15.3 Master corrections: fresh visible exact binding, wrong/hidden/duplicate/stale identity, async drift, competing initialization and capture fences PASS",flush=True)
        print("v15.3 synthetic wizard: pre-submit restriction hold, explicit ready resume, post-submit 429, actual timeout, cancellation, destructive clear refusal, checked intent faults, Companion reader and restart PASS",flush=True)
        print("v15.3 pending recovery: explicit cancel/verified capture, restart/missing markers, reviewed/mismatch/duplicate/multiple pending, eight storage faults and both lock conflicts PASS",flush=True)
    finally:
        browser.close()


def _exercise_v154(playwright):
    """Flag/exclusion compatibility and one bounded pre-submit retry."""
    from pathlib import Path
    from hashlib import sha256
    import subprocess
    base=Path(__file__).resolve().parents[1]
    source=base/"maintenance/Redeem_Prepaid_Rewards_v15.4.js"
    script=source.read_text()
    print("v15.4 SHA256 "+sha256(source.read_bytes()).hexdigest()+" blob "+subprocess.check_output(["git","hash-object",str(source)],cwd=base).decode().strip(),flush=True)
    browser=playwright.chromium.launch()
    try:
        context=browser.new_context()
        page=context.new_page()
        prefix="bs_rewards:"+SLUG+":"
        entry=URL.rsplit("/",1)[0]+"/v154-entry"
        html=f"""<!doctype html><body data-slug="{SLUG}"><main class="bcr-redemption"><form id="new_workflow_data"><div class="step step_active"><input class="wizard-serial-number"><button type="button" id="next" disabled>Next</button><input type="email" id="workflow_data_email" hidden><button type="button" name="commit" hidden>Show &amp; Email Code</button><div id="target_errors"></div></div></form></main><script>
window.merchantActions=0;window.nextActions=0;window.seen=[];window.mode='success';
const serial=document.querySelector('.wizard-serial-number'),next=document.querySelector('#next'),email=document.querySelector('#workflow_data_email'),submit=document.querySelector('[name=commit]'),errors=document.querySelector('#target_errors');
serial.addEventListener('input',()=>{{next.disabled=!/^\\d{{30}}$/.test(serial.value)}});
next.addEventListener('click',()=>{{window.nextActions++;window.seen.push(serial.value);if(window.mode==='timeout')return;if(window.mode==='restriction'){{errors.innerHTML='<div class="form-error-inner">Too many requests</div>';return;}}if(window.mode==='invalid'&&serial.value==='{CODE}'){{errors.innerHTML='<div class="form-error-inner">Invalid barcode</div>';setTimeout(()=>{{errors.innerHTML='';serial.value='';next.disabled=true;}},1800);return;}}if(window.mode==='repeat'||(window.mode==='retry'&&window.nextActions===1)){{next.disabled=true;setTimeout(()=>next.disabled=false,350);return;}}next.hidden=true;serial.readOnly=true;email.hidden=false;submit.hidden=false;}});
submit.addEventListener('click',()=>{{window.merchantActions++;errors.innerHTML=window.mode==='post-invalid'?'<div class="form-error-inner">Invalid barcode</div>':'<div class="form-error-inner">Too many requests</div>';}});
</script></body>"""
        welcome=entry+"?welcome=1"
        welcome_html=html.replace('<input class="wizard-serial-number"><button type="button" id="next" disabled>Next</button>','<input class="wizard-serial-number" hidden><button type="button" id="next" hidden disabled>Next</button><button type="button" id="greeting">Get My Bonus</button>')
        welcome_html=welcome_html.replace('</script>',"document.querySelector('#greeting').addEventListener('click',()=>{document.querySelector('#greeting').hidden=true;serial.hidden=false;next.hidden=false;});</script>")
        def route_fixture(route):
            if route.request.url==entry: route.fulfill(status=200,content_type="text/html",body=html)
            elif route.request.url==welcome: route.fulfill(status=200,content_type="text/html",body=welcome_html)
            elif route.request.url==URL: route.fulfill(status=200,content_type="text/html",body=legacy_capture_fixture(seed=False))
            else: route.abort()
        context.route("**/*",route_fixture)
        def seed(url=entry,pending=True,mode="success"):
            page.goto(url)
            page.bring_to_front()
            page.evaluate("""([p,code,other,pending,mode])=>{localStorage.clear();const q=[{id:'fixture-row',code,state:pending?'pending':'queued',note:'',created:1,updated:1},{id:'next-row',code:other,state:'queued',note:'',created:2,updated:2}];if(pending){q[0].submitted=1;localStorage.setItem(p+'active',JSON.stringify({id:q[0].id,code,phase:'submitted',ts:1}))}localStorage.setItem(p+'queue',JSON.stringify(q));localStorage.setItem(p+'email','fixture@example.invalid');window.mode=mode;}""",[prefix,CODE,OTHER,pending,mode])
        def cache():
            return page.evaluate("p=>Object.fromEntries(['giftcards','history','queue','active'].map(n=>[n,localStorage.getItem(p+n)]))",prefix)
        def load():
            page.evaluate(script)
            page.wait_for_function("window.__BS_REWARDS__?.version==='15.4'")
        def idle(timeout=40000):
            page.wait_for_function("p=>localStorage.getItem(p+'lock')===null&&document.querySelector('#bsplay').textContent!=='Cancel verification'&&!document.querySelector('#bsplay').classList.contains('running')&&document.querySelector('#bsplay').textContent!=='Stopping…'",arg=prefix,timeout=timeout)
        def aside(accept=True):
            page.once("dialog",lambda d:d.accept() if accept else d.dismiss())
            page.locator("#bsaside").click()
            idle()
        seed(welcome)
        original=cache()
        load()
        aside(False)
        assert cache()==original
        aside()
        saved=cache()
        q=json.loads(saved["queue"])
        assert q[0]["state"]=="duplicate" and q[0]["v154Flag"]["kind"]=="unknown"
        assert q[0]["v154Flag"]["row"]==json.loads(original["queue"])[0]
        assert q[0]["v154Flag"]["active"]==original["active"]
        assert saved["active"] is None and saved["history"]==original["history"] and saved["giftcards"]==original["giftcards"]
        assert q[1]==json.loads(original["queue"])[1] and page.evaluate("window.nextActions+window.merchantActions")==0
        page.goto(welcome)
        load()
        assert cache()==saved
        # Both current and frozen older readers exclude duplicate-state rows on import.
        for name in ("identity","legacy"):
            page.evaluate((base/"extension"/"core"/(name+".js")).read_text())
        plan=page.evaluate("([q,code])=>RewardsLegacy.planQueueImport(q,[],code)",[q,CODE])
        assert plan["queued"]==0 and plan["duplicates"]==1
        page.locator("#bsinput").fill(CODE)
        page.locator("#bsadd").click()
        assert json.loads(cache()["queue"])[-1]["state"]=="duplicate"
        page.locator("#bsplay").click()
        page.wait_for_function("window.merchantActions===1")
        idle()
        assert page.evaluate("window.seen")==[OTHER]
        assert json.loads(cache()["queue"])[0]==q[0]
        # Later exact linked confirmation can reconcile a set-aside without
        # selecting the flagged barcode or losing the original intent evidence.
        page.goto(URL)
        page.evaluate("([p,data])=>{for(const [k,v] of Object.entries(data)){if(v===null)localStorage.removeItem(p+k);else localStorage.setItem(p+k,v)}}",[prefix,saved])
        load()
        page.once("dialog",lambda d:d.accept())
        page.locator("#bsflagverify").click()
        idle()
        assert_captured(page)
        assert json.loads(cache()["queue"])[0]["v154Flag"]==q[0]["v154Flag"]
        # Missing submission marker is still unknown, never inferred pre-submit.
        seed(welcome)
        page.evaluate("""p=>{const q=JSON.parse(localStorage.getItem(p+'queue'));delete q[0].submitted;localStorage.setItem(p+'queue',JSON.stringify(q));localStorage.removeItem(p+'active');}""",prefix)
        original=cache()
        load()
        aside()
        row=json.loads(cache()["queue"])[0]
        assert row["v154Flag"]["kind"]=="unknown" and row["v154Flag"]["row"]==json.loads(original["queue"])[0]
        assert row["v154Flag"]["active"] is None
        # Queue-write faults leave original pending bytes unchanged; active removal
        # fault retains exact evidence in flag plus original active, blocking run.
        for field in ("queue","active"):
            for mode in ("throw","ignore"):
                seed(welcome)
                load()
                original=cache()
                page.evaluate(CAPTURE_FAULT,[field,mode])
                aside()
                now=cache()
                if field=="queue": assert now==original
                else:
                    assert now["active"]==original["active"]
                    assert json.loads(now["queue"])[0]["v154Flag"]["row"]==json.loads(original["queue"])[0]
                assert page.evaluate("window.nextActions+window.merchantActions")==0
                page.evaluate("restoreCaptureWrite()")
                if field=="active":
                    aside()
                    assert cache()["active"] is None
        # No set-aside during global restriction or known competing ownership.
        for mode in ("restriction","host","lock"):
            seed(welcome)
            load()
            if mode=="restriction": page.evaluate("errors.innerHTML='<div class=\"form-error-inner\">Too many requests</div>'")
            if mode=="host": page.evaluate("()=>{const h=document.createElement('div');h.id='rewards-companion-dev';document.body.append(h);}")
            if mode=="lock": page.evaluate("p=>localStorage.setItem(p+'lock',JSON.stringify({tab:'other',ts:1}))",prefix)
            before=cache()
            if mode=="lock":
                page.once("dialog",lambda d:d.accept())
            page.locator("#bsaside").click()
            page.wait_for_timeout(200)
            assert cache()==before
            assert page.evaluate("window.nextActions+window.merchantActions")==0
        # Frozen v15, v15.2 and v15.3 actual queue import paths must not select
        # or recreate the excluded code (no other eligible row in this fixture).
        for version,old_path in (("15",base.parent/"redeem/Redeem_Prepaid_Rewards_v15.js"),("15.2",base/"maintenance/Redeem_Prepaid_Rewards_v15.2.js"),("15.3",base/"maintenance/Redeem_Prepaid_Rewards_v15.3.js")):
            page.goto(entry)
            page.evaluate("([p,row])=>{localStorage.clear();localStorage.setItem(p+'queue',JSON.stringify([row]));}",[prefix,q[0]])
            page.evaluate(old_path.read_text())
            page.wait_for_function("p=>localStorage.getItem(p+'lock')===null",arg=prefix)
            page.locator("#bsinput").fill(CODE)
            page.locator("#bsadd").click()
            page.wait_for_function("p=>JSON.parse(localStorage.getItem(p+'queue')).length===2",arg=prefix)
            assert all(row["state"]=="duplicate" for row in json.loads(cache()["queue"])),version
            assert json.loads(cache()["queue"])[0]==q[0]
            assert page.evaluate("window.nextActions+window.merchantActions")==0
        # An already consumed retry cannot restart after reload, even on explicit resume.
        seed(entry,False,"success")
        page.evaluate("""p=>{const rows=JSON.parse(localStorage.getItem(p+'queue'));rows[0].state='processing';rows[0].v154Retry=1;localStorage.setItem(p+'queue',JSON.stringify(rows));localStorage.setItem(p+'active',JSON.stringify({id:rows[0].id,code:rows[0].code,phase:'processing',ts:1}));}""",prefix)
        before=cache()
        load()
        assert cache()==before
        page.locator("#bsplay").click()
        page.wait_for_function("window.merchantActions===1")
        idle()
        assert page.evaluate("window.seen")==[OTHER]
        assert json.loads(cache()["queue"])[0]["v154Flag"]["kind"]=="exhausted"
        # One actual same-context Next retry; repeat is excluded without final action.
        for mode in ("retry","repeat","invalid","restriction"):
            seed(entry,False,mode)
            load()
            if mode in ("retry","invalid"):
                page.wait_for_function("window.merchantActions===1",timeout=40000)
            else: page.wait_for_function("window.nextActions>=1")
            idle()
            rows=json.loads(cache()["queue"])
            if mode=="retry":
                assert rows[0]["v154Retry"]==1 and page.evaluate("window.seen")==[CODE,CODE]
                assert rows[0]["state"]=="pending"
            elif mode=="repeat":
                assert rows[0]["v154Retry"]==1 and rows[0]["v154Flag"]["kind"]=="repeat"
                assert page.evaluate("window.seen")==[CODE,CODE] and page.evaluate("window.merchantActions")==0
            elif mode=="invalid":
                assert rows[0]["v154Flag"]["kind"]=="invalid" and page.evaluate("window.seen")==[CODE,OTHER]
            else:
                assert rows[0]["state"]=="queued" and "v154Retry" not in rows[0] and page.evaluate("window.nextActions")==1
            before=cache()
            page.reload()
            load()
            assert cache()==before
            assert page.evaluate("window.nextActions+window.merchantActions")==0
        # A bare pre-submit timeout is not evidence of restored readiness;
        # post-final invalid text is never a definitive non-redemption result.
        for mode in ("timeout","post-invalid"):
            seed(entry,False,mode)
            load()
            page.wait_for_function("window.nextActions===1")
            idle()
            row=json.loads(cache()["queue"])[0]
            assert "v154Retry" not in row and "v154Flag" not in row
            assert row["state"]==("pending" if mode=="post-invalid" else "processing")
            assert page.evaluate("window.merchantActions")==int(mode=="post-invalid")
        # Failed retry-budget write must prevent the second Next action.
        for mode in ("throw","ignore"):
            seed(entry,False,"retry")
            page.evaluate("""([p,mode])=>{const set=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k===p+'queue'&&JSON.parse(v).some(r=>r.v154Retry===1)){if(mode==='throw')throw Error('synthetic retry budget fault');return;}return set.call(this,k,v);}}""",[prefix,mode])
            load()
            page.wait_for_function("window.nextActions===1")
            idle()
            assert page.evaluate("window.nextActions===1&&window.merchantActions===0")
            assert "v154Retry" not in json.loads(cache()["queue"])[0]
        # P0 native prefilled-entry recovery: actual deployed v15.4, no
        # runtime change. A synthetic merchant challenge marker represents
        # manual verification; no real challenge is solved or automated.
        seed(entry,False,"timeout")
        page.evaluate("""()=>{const manual=document.createElement('button');manual.type='button';manual.id='manual-verified';manual.textContent='Synthetic manual verification completed';manual.hidden=true;document.body.append(manual);next.addEventListener('click',()=>{if(window.nextActions===1){const frame=document.createElement('iframe');frame.title='recaptcha challenge';frame.id='fixture-challenge';document.body.append(frame);manual.hidden=false;}});manual.addEventListener('click',()=>{document.querySelector('#fixture-challenge').remove();manual.hidden=true;window.mode='success';});}""")
        load()
        page.wait_for_selector("#fixture-challenge",state="visible")
        idle()
        paused=cache()
        rows=json.loads(paused["queue"])
        assert rows[0]["state"]=="processing" and rows[0]["code"]==CODE and "v154Retry" not in rows[0]
        assert json.loads(paused["active"])["phase"]=="processing"
        assert page.locator(".wizard-serial-number").input_value()==CODE
        page.locator("#bsplay").click()
        idle()
        assert cache()==paused and page.evaluate("window.nextActions===1&&window.merchantActions===0")
        page.locator("#manual-verified").click()
        assert page.locator("#fixture-challenge").count()==0
        page.locator("#bsplay").click()
        idle()
        assert "fresh visible empty code entry" in page.locator("#bsstatus").inner_text()
        assert cache()==paused and page.evaluate("window.nextActions===1&&window.merchantActions===0")
        # Real foreground input edit only; clearing this field is not a queue
        # operation, does not submit, and must not start the script.
        page.locator(".wizard-serial-number").fill("")
        assert cache()==paused and page.evaluate("window.nextActions===1&&window.merchantActions===0")
        page.locator("#bsplay").click()
        page.wait_for_function("window.merchantActions===1")
        idle()
        assert page.evaluate("window.seen")==[CODE,CODE]
        after=cache()
        assert json.loads(after["queue"])[0]["state"]=="pending"
        assert json.loads(after["queue"])[1]==rows[1]
        assert "v154Retry" not in json.loads(after["queue"])[0]
        # Wrong/hidden/ambiguous/changed field, owner conflict, or pending
        # intent must not be mistaken for the same clean pre-final boundary.
        for mode in ("wrong","hidden","ambiguous","readonly","host","lock","pending","mismatch"):
            seed(entry,mode=="pending","success")
            page.evaluate("""([p,code,other,mode])=>{const q=JSON.parse(localStorage.getItem(p+'queue'));if(mode!=='pending'){q[0].state='processing';localStorage.setItem(p+'queue',JSON.stringify(q));localStorage.setItem(p+'active',JSON.stringify({id:q[0].id,code:mode==='mismatch'?other:code,phase:'processing',ts:1}));}serial.value=mode==='wrong'?other:code;next.disabled=false;if(mode==='hidden')serial.hidden=true;if(mode==='ambiguous')serial.after(serial.cloneNode(true));if(mode==='readonly')serial.readOnly=true;}""",[prefix,CODE,OTHER,mode])
            before=cache()
            load()
            if mode=="host": page.evaluate("()=>{const h=document.createElement('div');h.id='rewards-companion-dev';document.body.append(h)}")
            if mode=="lock": page.evaluate("p=>localStorage.setItem(p+'lock',JSON.stringify({tab:'other',ts:1}))",prefix)
            page.locator("#bsplay").click()
            page.wait_for_timeout(180)
            assert cache()==before and page.evaluate("window.nextActions+window.merchantActions")==0,mode
            # Even after a field edit, blocked intent, mismatched lineage
            # and competing ownership cannot authorize execution.
            if mode in ("pending","mismatch","host","lock"):
                page.locator(".wizard-serial-number").fill("")
                page.locator("#bsplay").click()
                page.wait_for_timeout(180)
                assert cache()==before and page.evaluate("window.nextActions+window.merchantActions")==0,mode
        # Consumed budget and existing exclusion survive an ordinary field
        # edit; only a distinct eligible item may be submitted in the fixture.
        seed(entry,False,"success")
        page.evaluate("""([p,code,other])=>{const q=JSON.parse(localStorage.getItem(p+'queue'));q[0].state='processing';q[0].v154Retry=1;const excluded={id:'excluded-row',code:'000000000000000000000000000002',state:'pending',submitted:3,note:'original',created:3,updated:3};q.push({...excluded,state:'duplicate',note:'Set aside — submission outcome unknown',v154Flag:{version:1,kind:'unknown',row:excluded,active:null}});localStorage.setItem(p+'queue',JSON.stringify(q));localStorage.setItem(p+'active',JSON.stringify({id:q[0].id,code,phase:'processing',ts:1}));serial.value=code;next.disabled=false;}""",[prefix,CODE,OTHER])
        before=cache()
        load()
        page.locator("#bsplay").click()
        idle()
        assert cache()==before
        page.locator(".wizard-serial-number").fill("")
        assert cache()==before and page.evaluate("window.nextActions+window.merchantActions")==0
        page.locator("#bsplay").click()
        page.wait_for_function("window.merchantActions===1")
        idle()
        rows=json.loads(cache()["queue"])
        assert page.evaluate("window.seen")==[OTHER]
        assert rows[0]["v154Retry"]==1 and rows[0]["v154Flag"]["kind"]=="exhausted"
        assert rows[2]==json.loads(before["queue"])[2]
        print("v15.4 native prefilled-entry regression: synthetic manual challenge boundary, exact unchanged cache on refusal and manual field clear, explicit fresh rebind, wrong/hidden/ambiguous/readonly/competing/pending/mismatch refusal, consumed budget and existing flag preservation PASS",flush=True)
        print("v15.4: welcome unknown exclusion, exact evidence, continued other item, reimport, checked flags, competing/restriction, bounded pre-final retry/flag and restart PASS",flush=True)
    finally:
        browser.close()


def _exercise_v155(playwright):
    """Reviewed retained pre-final entry recovery on exact v15.5 runtime."""
    from pathlib import Path
    from hashlib import sha256
    import subprocess
    base=Path(__file__).resolve().parents[1]
    source=base/"maintenance/Redeem_Prepaid_Rewards_v15.5.js"
    script=source.read_text()
    print("v15.5 SHA256 "+sha256(source.read_bytes()).hexdigest()+" blob "+subprocess.check_output(["git","hash-object",str(source)],cwd=base).decode().strip(),flush=True)
    browser=playwright.chromium.launch()
    try:
        context=browser.new_context()
        page=context.new_page()
        prefix="bs_rewards:"+SLUG+":"
        entry=URL.rsplit("/",1)[0]+"/v155-entry"
        html=f"""<!doctype html><body data-slug="{SLUG}"><main class="bcr-redemption"><form id="new_workflow_data"><div class="step step_active"><input class="wizard-serial-number"><button type="button" id="next" disabled>Next</button><input type="email" id="workflow_data_email" hidden><button type="button" name="commit" hidden>Show &amp; Email Code</button><div id="target_errors"></div></div></form></main><button id="manual" hidden>Synthetic manual verification</button><script>
window.nextActions=0;window.merchantActions=0;window.serialEvents=0;window.seen=[];window.mode='normal';
const serial=document.querySelector('.wizard-serial-number'),next=document.querySelector('#next'),email=document.querySelector('#workflow_data_email'),submit=document.querySelector('[name=commit]'),errors=document.querySelector('#target_errors'),manual=document.querySelector('#manual');
for(const type of ['input','change','keydown','keypress','keyup'])serial.addEventListener(type,()=>window.serialEvents++);
serial.addEventListener('input',()=>{{next.disabled=!/^\\d{{30}}$/.test(serial.value)}});
next.addEventListener('mousedown',()=>{{if(window.mode==='mousedown')serial.value='{OTHER}';}});
next.addEventListener('click',()=>{{window.nextActions++;window.seen.push(serial.value);if(window.mode==='challenge'||window.mode==='again'){{const frame=document.createElement('iframe');frame.title='recaptcha challenge';frame.id='fixture-challenge';document.body.append(frame);manual.hidden=false;return;}}if(window.mode==='repeat'){{next.disabled=true;setTimeout(()=>next.disabled=false,350);return;}}next.hidden=true;serial.readOnly=true;email.hidden=false;submit.hidden=false;}});
manual.addEventListener('click',()=>{{document.querySelector('#fixture-challenge').remove();manual.hidden=true;serial.value='{CODE}';next.disabled=false;window.mode='normal';}});
submit.addEventListener('click',()=>{{window.merchantActions++;errors.innerHTML='<div class="form-error-inner">Too many requests</div>';}});
</script></body>"""
        context.route("**/*",lambda route:route.fulfill(status=200,content_type="text/html",body=html) if route.request.url==entry else route.abort())
        def seed(mode="processing"):
            page.goto(entry)
            page.bring_to_front()
            page.evaluate("""([p,code,other,mode])=>{localStorage.clear();const q=[{id:'first',code,state:'processing',created:1,updated:1},{id:'next',code:other,state:'queued',created:2,updated:2}];let a={id:'first',code,phase:'processing',ts:1};if(mode==='challenge'){q[0].state='queued';a=null;window.mode='challenge';}else{serial.value=mode==='wrong'?other:code;next.disabled=false;}if(mode==='held'){q[0].state='queued';q[0].note='Merchant restriction before final submission; explicit resume required';a=null;}if(mode==='unknown'){q[0].state='queued';a=null;q[1].state='complete';q[1].note='Exact pending reward verified; explicit resume required';}if(mode==='pending'){q[0].state='pending';q[0].submitted=1;a.phase='submitted';}if(mode==='mismatch')a.code=other;if(mode==='exhausted')q[0].v154Retry=1;if(mode==='flag'){const row={id:'excluded',code:'000000000000000000000000000002',state:'pending',submitted:3};q.push({...row,state:'duplicate',note:'Set aside — submission outcome unknown',v154Flag:{version:1,kind:'unknown',row,active:null}});}if(mode==='hidden')serial.hidden=true;if(mode==='readonly')serial.readOnly=true;if(mode==='ambiguous')serial.after(serial.cloneNode(true));if(mode==='disabled')next.disabled=true;if(mode==='restriction')errors.innerHTML='<div class="form-error-inner">Too many requests</div>';if(mode==='active-challenge'){const frame=document.createElement('iframe');frame.title='recaptcha challenge';document.body.append(frame);}if(mode==='linked')localStorage.setItem(p+'history',JSON.stringify([{code,h:'fixture'}]));if(a)localStorage.setItem(p+'active',JSON.stringify(a));localStorage.setItem(p+'queue',JSON.stringify(q));localStorage.setItem(p+'email','fixture@example.invalid');}""",[prefix,CODE,OTHER,mode])
        def cache():
            return page.evaluate("p=>Object.fromEntries(['giftcards','history','queue','active'].map(n=>[n,localStorage.getItem(p+n)]))",prefix)
        def load():
            page.evaluate(script)
            page.wait_for_function("window.__BS_REWARDS__?.version==='15.5'")
        def idle():
            page.wait_for_function("p=>localStorage.getItem(p+'lock')===null&&!document.querySelector('#bsplay').classList.contains('running')&&document.querySelector('#bsplay').textContent!=='Stopping…'",arg=prefix,timeout=40000)
        def review(accept=True):
            page.once("dialog",lambda d:d.accept() if accept else d.dismiss())
            page.locator("#bsplay").click()
            idle()
        seed("challenge")
        load()
        page.wait_for_selector("#fixture-challenge",state="visible")
        idle()
        paused=cache()
        page.locator("#manual").click()
        events=page.evaluate("window.serialEvents")
        review(False)
        assert cache()==paused and page.evaluate("window.nextActions===1&&window.merchantActions===0")
        review()
        assert page.evaluate("window.seen")==[CODE,CODE]
        assert page.evaluate("window.merchantActions")==1 and page.evaluate("window.serialEvents")==events
        q=json.loads(cache()["queue"])
        assert q[0]["state"]=="pending" and q[0]["v154Retry"]==1 and q[1]==json.loads(paused["queue"])[1]
        for mode in ("processing","held","flag"):
            seed(mode)
            before=cache()
            load()
            assert cache()==before and page.evaluate("window.nextActions===0")
            review()
            after=json.loads(cache()["queue"])
            assert after[0]["state"]=="pending" and after[0]["v154Retry"]==1
            assert page.evaluate("window.seen")==[CODE] and page.evaluate("window.merchantActions===1&&window.serialEvents===0")
            assert after[1:]==json.loads(before["queue"])[1:]
        for mode in ("wrong","hidden","readonly","ambiguous","disabled","unknown","pending","mismatch","exhausted","restriction","active-challenge","host","lock"):
            seed(mode)
            before=cache()
            load()
            if mode=="host": page.evaluate("()=>{const h=document.createElement('div');h.id='rewards-companion-dev';document.body.append(h)}")
            if mode=="lock": page.evaluate("p=>localStorage.setItem(p+'lock',JSON.stringify({tab:'other',ts:1}))",prefix)
            dialogs=[]
            def unexpected(d):
                dialogs.append(d.message)
                d.accept()
            page.on("dialog",unexpected)
            page.locator("#bsplay").click()
            page.wait_for_timeout(200)
            page.remove_listener("dialog",unexpected)
            assert cache()==before and page.evaluate("window.nextActions+window.merchantActions+window.serialEvents")==0,mode
            if mode not in ("lock",): assert not dialogs,mode
        seed("linked")
        before=cache()
        load()
        review()
        assert cache()==before and page.evaluate("window.nextActions+window.merchantActions")==0
        for mode in ("mousedown","again","repeat"):
            seed()
            load()
            page.evaluate("mode=>window.mode=mode",mode)
            review()
            assert page.evaluate("window.merchantActions")==0
            assert page.evaluate("window.nextActions")==int(mode!="mousedown")
            assert json.loads(cache()["queue"])[0]["v154Retry"]==1
        for mode in ("throw","ignore"):
            seed()
            before=cache()
            load()
            page.evaluate("""([p,mode])=>{const set=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k===p+'queue'&&JSON.parse(v).some(r=>r.v154Retry===1)){if(mode==='throw')throw Error('retry budget write');return;}return set.call(this,k,v);}}""",[prefix,mode])
            review()
            assert cache()==before and page.evaluate("window.nextActions+window.merchantActions")==0
        # A changed/replaced node during asynchronous exact-history lookup
        # is not the reviewed field, even when it has the same visible code.
        for mode in ("replace","host","active"):
            seed()
            before=cache()
            load()
            page.evaluate("""([p,mode])=>{const digest=crypto.subtle.digest.bind(crypto.subtle);crypto.subtle.digest=async(...args)=>{const h=await digest(...args);if(mode==='replace')serial.replaceWith(serial.cloneNode(true));if(mode==='host'){const el=document.createElement('div');el.id='rewards-companion-dev';document.body.append(el);}if(mode==='active'){const a=JSON.parse(localStorage.getItem(p+'active'));a.ts++;localStorage.setItem(p+'active',JSON.stringify(a));}return h;};}""",[prefix,mode])
            review()
            after=cache()
            if mode=="active":
                assert all(after[k]==before[k] for k in ("queue","history","giftcards"))
                assert json.loads(after["active"])["ts"]!=json.loads(before["active"])["ts"]
            else: assert after==before
            assert page.evaluate("window.nextActions+window.merchantActions")==0,mode
        # Storage drift during the pre-final mousedown must fence the click.
        seed()
        load()
        page.evaluate("""p=>next.addEventListener('mousedown',()=>{const a=JSON.parse(localStorage.getItem(p+'active'));a.ts++;localStorage.setItem(p+'active',JSON.stringify(a));})""",prefix)
        review()
        assert page.evaluate("window.nextActions+window.merchantActions")==0
        assert json.loads(cache()["queue"])[0]["v154Retry"]==1
        # Existing shared lock also refuses the reviewed action.
        seed()
        before=cache()
        load()
        page.evaluate("()=>{navigator.locks.request('bs_rewards:companion:data-v1',()=>new Promise(r=>window.releaseFixture=r));}")
        page.wait_for_function("typeof window.releaseFixture==='function'")
        review()
        assert cache()==before and page.evaluate("window.nextActions+window.merchantActions")==0
        page.evaluate("releaseFixture()")
        print("v15.5 retained entry: manual challenge/repopulation, reviewed cancellation and exact resume, held/flag lineage, wrong/hidden/readonly/ambiguous/disabled/unknown/pending/exhausted/restriction/competing refusal, linked evidence, mousedown drift, recurring challenge, repeat and budget faults PASS",flush=True)
    finally:
        browser.close()


def _exercise_v156(playwright):
    """Real distinct merchant steps and explicit manual confirmation recovery."""
    from pathlib import Path
    from hashlib import sha256
    import subprocess
    base=Path(__file__).resolve().parents[1]
    source=base/"maintenance/Redeem_Prepaid_Rewards_v15.6.js"
    scripts={v:(base/f"maintenance/Redeem_Prepaid_Rewards_v{v}.js").read_text() for v in ("15.5","15.6")}
    assert sha256((base/"maintenance/Redeem_Prepaid_Rewards_v15.5.js").read_bytes()).hexdigest()=="82f88832b0a8713b306cb824487bbf9a6eefb2a605cdf108fce0ae5714778722"
    print("v15.6 SHA256 "+sha256(source.read_bytes()).hexdigest()+" blob "+subprocess.check_output(["git","hash-object",str(source)],cwd=base).decode().strip(),flush=True)
    browser=playwright.chromium.launch()
    try:
        context=browser.new_context()
        page=context.new_page()
        prefix="bs_rewards:"+SLUG+":"
        entry=URL.rsplit("/",1)[0]+"/v156-entry"
        success=legacy_capture_fixture(seed=False)
        success_main=success[success.index("<main"):success.index("</main>")+7].replace('class="btn-claim-another-code"','class="btn-claim-another-code" disabled')
        wizard=f"""<!doctype html><body data-slug="{SLUG}"><main class="bcr-redemption"><form id="new_workflow_data">
<div class="step step_active" id="entry-step"><input class="wizard-serial-number"><button type="button" id="next">Next</button></div>
<div class="step" id="email-step" hidden><input type="email" id="workflow_data_email"><input type="email" id="workflow_data_email_confirmation"><input type="checkbox" id="workflow_data_terms_of_service"><button type="button" name="commit">Show &amp; Email Code</button></div></form></main>
<button type="button" id="manual" hidden>Complete manual challenge</button><script>
window.nextActions=0;window.finalActions=0;window.merchantActions=0;window.emailEvents=0;window.mode='visible';
const serial=document.querySelector('.wizard-serial-number'),next=document.querySelector('#next'),entryStep=document.querySelector('#entry-step'),emailStep=document.querySelector('#email-step'),submit=document.querySelector('[name=commit]'),manual=document.querySelector('#manual');
for(const name of ['input','change','keydown'])emailStep.addEventListener(name,()=>window.emailEvents++);
function advance(hidden){{entryStep.classList.remove('step_active');entryStep.hidden=hidden;serial.readOnly=true;next.hidden=true;emailStep.hidden=false;emailStep.classList.add('step_active');}}
next.addEventListener('click',()=>{{window.nextActions++;if(window.mode==='challenge'){{const frame=document.createElement('iframe');frame.title='recaptcha challenge';frame.id='fixture-challenge';document.body.append(frame);manual.hidden=false;return;}}advance(window.mode==='hidden');}});
manual.addEventListener('click',()=>{{document.querySelector('#fixture-challenge').remove();manual.hidden=true;advance(true);}});
submit.addEventListener('click',()=>{{window.finalActions++;document.querySelector('main').outerHTML={json.dumps(success_main)};document.querySelector('main').addEventListener('click',()=>window.merchantActions++);}});
</script></body>"""
        context.route("**/*",lambda route:route.fulfill(status=200,content_type="text/html",body=wizard if route.request.url==entry else success) if route.request.url in (entry,URL) else route.abort())
        def seed(url=URL,mode="processing"):
            page.goto(url)
            page.bring_to_front()
            page.evaluate("""([p,code,other,mode])=>{localStorage.clear();const first={id:'fixture-row',code,state:'processing',created:1,updated:1},second={id:'next-row',code:other,state:'queued',created:2,updated:2};let a={id:first.id,code,phase:'processing',ts:1};const q=[first,second];if(mode==='queued'){first.state='queued';a=null;}if(mode==='pending'||mode==='flag'){first.state='pending';first.submitted=1;a.phase='submitted';}if(mode==='flag'){first.v154Flag={version:1,kind:'unknown',row:{...first},active:JSON.stringify(a)};first.state='duplicate';a=null;}if(mode==='wrong-active'){a.code=other;}if(mode==='other-pending'){second.state='pending';second.submitted=2;}if(mode==='duplicate'){q.push({...first,id:'third'});}if(mode==='history-conflict'){localStorage.setItem(p+'history',JSON.stringify([{code,giftKey:'wrong'}]));}if(a)localStorage.setItem(p+'active',JSON.stringify(a));localStorage.setItem(p+'queue',JSON.stringify(q));localStorage.setItem(p+'email','fixture@example.invalid');localStorage.setItem(p+'auto','false');if(document.querySelector('.wizard-serial-number'))document.querySelector('.wizard-serial-number').value=code;}""",[prefix,CODE,OTHER,mode])
        def cache():
            return page.evaluate("p=>Object.fromEntries(['queue','active','history','giftcards','email','auto'].map(n=>[n,localStorage.getItem(p+n)]))",prefix)
        def load(v):
            page.evaluate(scripts[v])
            page.wait_for_function("v=>window.__BS_REWARDS__?.version===v",arg=v)
        def idle():
            page.wait_for_function("p=>localStorage.getItem(p+'lock')===null&&!document.querySelector('#bsplay').classList.contains('running')&& !['Stopping…','Cancel verification'].includes(document.querySelector('#bsplay').textContent)",arg=prefix,timeout=40000)
        def review(accept=True):
            def decide(d):
                d.accept() if accept else d.dismiss()
            page.on("dialog",decide)
            try:
                page.locator("#bsplay").click()
                idle()
            finally:
                page.remove_listener("dialog",decide)
        def captured(before):
            assert_captured(page)
            data=cache()
            q=json.loads(data["queue"])
            assert q[1]==json.loads(before["queue"])[1]
            assert data["email"]==before["email"] and data["auto"]==before["auto"]
            assert json.loads(data["history"])[0]["giftKey"]==json.loads(data["giftcards"])[0]["key"]
        # Explicit same acceptance assertions against the frozen baseline:
        # confirmation is not captured, and a separate visible email step
        # prevents progression even though the original exact code is visible.
        seed()
        before=cache()
        load("15.5")
        review()
        assert cache()==before and page.evaluate("window.merchantActions===0")
        try:
            captured(before)
        except (AssertionError,TypeError,KeyError):
            print("v15.5 expected FAIL: manual processing confirmation capture",flush=True)
        else:
            raise AssertionError("baseline unexpectedly passed confirmation acceptance")
        seed(entry)
        before=cache()
        load("15.5")
        review()
        assert page.evaluate("window.nextActions===1&&window.finalActions===0&&document.querySelector('#email-step').classList.contains('step_active')")
        try:
            assert page.evaluate("window.finalActions===1")
        except AssertionError:
            print("v15.5 expected FAIL: distinct active-step progression",flush=True)
        else:
            raise AssertionError("baseline unexpectedly passed separate-stage acceptance")
        # Candidate direct exact visible confirmation, including interrupted
        # pre-final lineage, queued/manual, pending, and explicitly isolated flag.
        for mode in ("processing","queued","pending","flag","retained-root"):
            seed(mode=mode)
            if mode=="retained-root":
                page.evaluate("""()=>{const root=document.createElement('div');root.className='bcr-redemption';root.hidden=true;root.innerHTML='<form id="new_workflow_data"><div class="step step_active"><input class="wizard-serial-number"></div></form>';document.body.prepend(root);}""")
            page.evaluate("""()=>{for(const name of ['mousedown','input','change','keydown','submit'])document.querySelector('main').addEventListener(name,()=>window.merchantActions++);}""")
            before=cache()
            load("15.6")
            idle()
            assert cache()==before and page.evaluate("window.merchantActions===0"),mode
            assert page.locator("#bsplay").inner_text()=="Capture / Verify result"
            review(False)
            assert cache()==before
            review()
            captured(before)
            verified=cache()
            review()
            assert cache()==verified and page.evaluate("window.merchantActions===0")
            if mode=="flag":
                assert json.loads(verified["queue"])[0]["v154Flag"]==json.loads(before["queue"])[0]["v154Flag"]
        # Distinct active email step with the original exact visible readonly
        # serial still present: only the observed bound Next may establish it.
        seed(entry)
        before=cache()
        load("15.6")
        review()
        assert page.evaluate("window.nextActions===1&&window.finalActions===1")
        captured(before)
        assert json.loads(cache()["queue"])[0]["v154Retry"]==1
        # Ordinary manual challenge advances the merchant to a separate step
        # where the serial is hidden. No inferred lineage, email or final event.
        seed(entry)
        page.evaluate("window.mode='challenge'")
        before=cache()
        load("15.6")
        review()
        page.wait_for_selector("#fixture-challenge",state="visible")
        paused=cache()
        page.locator("#manual").click()
        review()
        assert cache()==paused and page.evaluate("window.nextActions===1&&window.finalActions===0&&window.emailEvents===0")
        assert json.loads(paused["queue"])[0]["v154Retry"]==1
        page.locator("[name=commit]").click()
        assert page.evaluate("window.finalActions===1")
        review()
        captured(before)
        assert page.evaluate("window.finalActions===1&&window.nextActions===1")
        assert json.loads(cache()["queue"])[0]["v154Retry"]==1
        # Hidden source during observed Next also stops without automation.
        seed(entry)
        page.evaluate("window.mode='hidden'")
        load("15.6")
        review()
        assert page.evaluate("window.nextActions===1&&window.finalActions===0&&window.emailEvents===0")
        # Final intent is checked again after the pre-click mousedown.
        seed(entry)
        load("15.6")
        page.evaluate("""p=>document.querySelector('[name=commit]').addEventListener('mousedown',()=>{const a=JSON.parse(localStorage.getItem(p+'active'));a.ts++;localStorage.setItem(p+'active',JSON.stringify(a));})""",prefix)
        review()
        assert page.evaluate("window.nextActions===1&&window.finalActions===0")
        assert json.loads(cache()["queue"])[0]["state"]=="pending"
        # Visible confirmation cannot authorize a conflicting or ambiguous write.
        for mode in ("wrong-active","other-pending","duplicate","history-conflict","wrong-source","hidden-source","ambiguous-source","multiple-confirmation","active-challenge","foreign-campaign","host","legacy-lock","shared-lock","changed-context","changed-cache"):
            seed(mode=mode)
            load("15.6")
            if mode=="wrong-source": page.locator("#eligible").evaluate("(el,code)=>el.textContent='Eligible Card: '+code",OTHER)
            if mode=="hidden-source": page.locator("#eligible").evaluate("el=>el.hidden=true")
            if mode=="ambiguous-source": page.locator("#eligible").evaluate("(el,code)=>el.textContent+=' Eligible Card: '+code",OTHER)
            if mode=="multiple-confirmation": page.evaluate("()=>document.body.append(document.querySelector('.confirmation-block').cloneNode(true))")
            if mode=="active-challenge": page.evaluate("()=>{const frame=document.createElement('iframe');frame.title='recaptcha challenge';document.body.append(frame);}")
            if mode=="foreign-campaign": page.evaluate("document.body.dataset.slug='CA1126OTHER'")
            if mode=="host": page.evaluate("()=>{const el=document.createElement('div');el.id='rewards-companion-dev';document.body.append(el)}")
            if mode=="legacy-lock": page.evaluate("p=>localStorage.setItem(p+'lock',JSON.stringify({tab:'other',ts:1}))",prefix)
            if mode=="shared-lock":
                page.evaluate("()=>{navigator.locks.request('bs_rewards:companion:data-v1',()=>new Promise(r=>window.releaseFixture=r));}")
                page.wait_for_function("typeof window.releaseFixture==='function'")
            if mode=="changed-context": page.evaluate("""()=>{const digest=crypto.subtle.digest.bind(crypto.subtle);crypto.subtle.digest=async(...args)=>{const h=await digest(...args);document.querySelector('#eligible').textContent='Eligible Card: changed';return h;};}""")
            if mode=="changed-cache": page.evaluate("""p=>{const digest=crypto.subtle.digest.bind(crypto.subtle);crypto.subtle.digest=async(...args)=>{const h=await digest(...args);const q=JSON.parse(localStorage.getItem(p+'queue'));q[1].note='external change';localStorage.setItem(p+'queue',JSON.stringify(q));return h;};}""",prefix)
            before=cache()
            if mode=="legacy-lock":
                page.once("dialog",lambda d:d.accept())
                page.locator("#bsplay").click()
                page.wait_for_timeout(150)
            else: review()
            after=cache()
            if mode=="changed-cache":
                assert all(after[k]==before[k] for k in ("active","history","giftcards","email","auto"))
                assert json.loads(after["queue"])[1]["note"]=="external change"
            else: assert after==before,mode
            assert page.evaluate("window.merchantActions===0"),mode
            if mode=="shared-lock": page.evaluate("releaseFixture()")
        for field in ("giftcards","history","queue","active"):
            for mode in ("throw","ignore"):
                seed()
                before=cache()
                load("15.6")
                page.evaluate(CAPTURE_FAULT,[field,mode])
                review()
                assert page.evaluate("window.merchantActions===0")
                if field!="active": assert cache()["active"]==before["active"]
                page.evaluate("restoreCaptureWrite()")
                review()
                captured(before)
        print("v15.6 distinct active steps, manual challenge/fallback, exact queued/processing/pending/flagged capture, idempotence, linkage, context/ownership conflicts and eight write faults PASS",flush=True)
    finally:
        browser.close()


def _exercise_v157(playwright):
    """Verified manual capture must lead to an actual fresh entry, not a dialog loop."""
    from pathlib import Path
    from hashlib import sha256
    import subprocess
    base=Path(__file__).resolve().parents[1]
    frozen=base/"maintenance/Redeem_Prepaid_Rewards_v15.6.js"
    source=base/"maintenance/Redeem_Prepaid_Rewards_v15.7.js"
    assert sha256(frozen.read_bytes()).hexdigest()=="37a9df7aec45bfbeafba3fe3af344440b191b3e14bde9eeb981a2b588f13a3e5"
    print("v15.7 SHA256 "+sha256(source.read_bytes()).hexdigest()+" blob "+subprocess.check_output(["git","hash-object",str(source)],cwd=base).decode().strip(),flush=True)
    script=source.read_text()
    browser=playwright.chromium.launch()
    try:
        context=browser.new_context()
        page=context.new_page()
        prefix="bs_rewards:"+SLUG+":"
        entry=URL.rsplit("/",1)[0]+"/v157-entry"
        navigation=URL.rsplit("/",1)[0]+"/v157-navigation"
        fresh='<main class="bcr-redemption"><form id="new_workflow_data"><div class="step step_active"><input class="wizard-serial-number"><button type="button">Next</button></div></form></main>'
        success=legacy_capture_fixture(seed=False).replace("</script>",f"""
window.finalActions=0;
document.querySelector('.btn-claim-another-code').addEventListener('click',()=>{{document.querySelector('main').outerHTML={json.dumps(fresh)};document.querySelector('main').addEventListener('click',()=>window.finalActions++);}});
</script>""")
        anchor=legacy_capture_fixture(seed=False).replace('<button class="btn-claim-another-code">Claim Another</button>',f'<a class="btn-claim-another-code" href="{entry}">Claim Another</a>')
        fresh_document=f'<!doctype html><body data-slug="{SLUG}">{fresh}<script>window.finalActions=0;document.querySelector("main").addEventListener("click",()=>window.finalActions++);</script></body>'
        context.route("**/*",lambda route:route.fulfill(status=200,content_type="text/html",body={URL:success,navigation:anchor,entry:fresh_document}[route.request.url]) if route.request.url in (URL,navigation,entry) else route.abort())
        def seed():
            page.goto(URL)
            page.bring_to_front()
            page.evaluate("""([p,code,other])=>{localStorage.clear();const q=[{id:'fixture-row',code,state:'processing',created:1,updated:1},{id:'next-row',code:other,state:'queued',created:2,updated:2},{id:'third-row',code:'000000000000000000000000000002',state:'queued',created:3,updated:3}];localStorage.setItem(p+'queue',JSON.stringify(q));localStorage.setItem(p+'active',JSON.stringify({id:q[0].id,code,phase:'processing',ts:1}));localStorage.setItem(p+'email','fixture@example.invalid');localStorage.setItem(p+'auto','false');}""",[prefix,CODE,OTHER])
        def cache():
            return page.evaluate("p=>Object.fromEntries(['queue','active','history','giftcards','email','auto'].map(n=>[n,localStorage.getItem(p+n)]))",prefix)
        def load():
            page.evaluate(script)
            page.wait_for_function("window.__BS_REWARDS__?.version==='15.7'")
        def idle():
            page.wait_for_function("p=>localStorage.getItem(p+'lock')===null&&!['Ⅱ Pause / Stop','Stopping…','Cancel verification'].includes(document.querySelector('#bsplay').textContent)",arg=prefix,timeout=12000)
        def capture(accept=True):
            page.once("dialog",lambda d:d.accept() if accept else d.dismiss())
            page.locator("#bsplay").click()
            idle()
        def completed():
            seed()
            original=cache()
            load()
            capture(False)
            assert cache()==original and page.locator("#bsplay").inner_text()=="Capture / Verify result"
            capture()
            data=cache()
            q=json.loads(data["queue"])
            assert [r["state"] for r in q]==["complete","queued","queued"] and q[1:]==json.loads(original["queue"])[1:]
            assert data["active"] is None and len(json.loads(data["history"]))==len(json.loads(data["giftcards"]))==1
            assert json.loads(data["history"])[0]["giftKey"]==json.loads(data["giftcards"])[0]["key"]
            assert page.locator("#bsplay").inner_text()=="Continue" and page.evaluate("window.merchantActions===0")
            return data
        dialogs=[]
        def unexpected(d):
            dialogs.append(d.message)
            d.dismiss()
        data=completed()
        page.on("dialog",unexpected)
        page.locator("#bsplay").click()
        idle()
        assert not dialogs and cache()==data and page.evaluate("window.merchantActions===1&&window.finalActions===0")
        assert page.locator(".wizard-serial-number").input_value()=="" and "Start / Resume" in page.locator("#bsplay").inner_text()
        page.remove_listener("dialog",unexpected)
        # Exact persisted capture after normal document unload/reinjection.
        data=completed()
        page.goto(navigation)
        load()
        assert page.locator("#bsplay").inner_text()=="Continue"
        page.on("dialog",unexpected)
        with page.expect_navigation(url=entry):
            page.locator("#bsplay").click()
        assert not dialogs and cache()==data and page.evaluate("window.finalActions===0")
        assert page.evaluate("p=>localStorage.getItem(p+'lock')===null",prefix)
        page.remove_listener("dialog",unexpected)
        # A stale Continue label cannot silently authorize a changed result.
        for mode in ("missing-history","wrong-source","wrong-gift","other-pending","legacy-lock","shared-lock","changed-context","changed-cache","disabled","mousedown-drift","stale-entry"):
            data=completed()
            if mode=="missing-history": page.evaluate("p=>localStorage.removeItem(p+'history')",prefix)
            if mode=="wrong-source": page.locator("#eligible").evaluate("(e,c)=>e.textContent='Eligible Card: '+c",OTHER)
            if mode=="wrong-gift": page.evaluate("p=>{const g=JSON.parse(localStorage.getItem(p+'giftcards'));g[0].slug='CA1126OTHER';localStorage.setItem(p+'giftcards',JSON.stringify(g))}",prefix)
            if mode=="other-pending": page.evaluate("p=>{const q=JSON.parse(localStorage.getItem(p+'queue'));q[1].state='pending';q[1].submitted=2;localStorage.setItem(p+'queue',JSON.stringify(q))}",prefix)
            if mode=="legacy-lock": page.evaluate("p=>localStorage.setItem(p+'lock',JSON.stringify({tab:'other',ts:1}))",prefix)
            if mode=="shared-lock":
                page.evaluate("()=>{navigator.locks.request('bs_rewards:companion:data-v1',()=>new Promise(r=>window.releaseFixture=r));}")
                page.wait_for_function("typeof window.releaseFixture==='function'")
            if mode=="changed-context": page.evaluate("""()=>{const digest=crypto.subtle.digest.bind(crypto.subtle);crypto.subtle.digest=async(...args)=>{const h=await digest(...args);document.querySelector('#eligible').textContent='Eligible Card: changed';return h;};}""")
            if mode=="changed-cache": page.evaluate("""p=>{const digest=crypto.subtle.digest.bind(crypto.subtle);crypto.subtle.digest=async(...args)=>{const h=await digest(...args);const q=JSON.parse(localStorage.getItem(p+'queue'));q[1].note='external change';localStorage.setItem(p+'queue',JSON.stringify(q));return h;};}""",prefix)
            if mode=="disabled": page.locator(".btn-claim-another-code").evaluate("e=>e.disabled=true")
            if mode=="stale-entry": page.evaluate("(html)=>{document.querySelector('main').outerHTML=html;document.querySelector('main').addEventListener('click',()=>window.finalActions++);}",fresh)
            if mode=="mousedown-drift": page.locator(".btn-claim-another-code").evaluate("e=>e.addEventListener('mousedown',()=>document.querySelector('#eligible').textContent='Eligible Card: changed')")
            before=cache()
            page.on("dialog",unexpected)
            page.locator("#bsplay").click()
            if mode=="legacy-lock": page.wait_for_timeout(200)
            else: idle()
            page.remove_listener("dialog",unexpected)
            assert not dialogs and page.evaluate("window.merchantActions===0&&window.finalActions===0"),mode
            after=cache()
            if mode=="changed-cache":
                assert json.loads(after["queue"])[1]["note"]=="external change" and all(after[k]==before[k] for k in before if k!="queue")
            else: assert after==before,mode
            if mode=="shared-lock": page.evaluate("releaseFixture()")
        # Failed capture cannot reach Continue.
        seed()
        load()
        page.evaluate(CAPTURE_FAULT,["queue","ignore"])
        capture()
        assert page.locator("#bsplay").inner_text()=="Capture / Verify result" and page.evaluate("window.merchantActions===0")
        page.evaluate("restoreCaptureWrite()")
        capture()
        assert page.locator("#bsplay").inner_text()=="Continue"
        print("v15.7 capture then explicit Continue, fresh in-document and ordinary navigation, reinjection, no duplicate dialog or claim, preserved queue, conflict/drift/lock/write-fault PASS",flush=True)
    finally:
        browser.close()


def _exercise_v158(playwright):
    """Manual distinct-step completion and popup-free success reconciliation."""
    from pathlib import Path
    from hashlib import sha256
    import subprocess
    base=Path(__file__).resolve().parents[1]
    source=base/"maintenance/Redeem_Prepaid_Rewards_v15.8.js"
    assert sha256((base/"maintenance/Redeem_Prepaid_Rewards_v15.7.js").read_bytes()).hexdigest()=="da9892e6ef64fcf7d95521ec6b1522e747e0aff6869073cbcee51774da9e0bce"
    print("v15.8 SHA256 "+sha256(source.read_bytes()).hexdigest()+" blob "+subprocess.check_output(["git","hash-object",str(source)],cwd=base).decode().strip(),flush=True)
    script=source.read_text()
    browser=playwright.chromium.launch()
    try:
        context=browser.new_context()
        page=context.new_page()
        prefix="bs_rewards:"+SLUG+":"
        entry=URL.rsplit("/",1)[0]+"/v158-entry"
        fresh='<main class="bcr-redemption"><form id="new_workflow_data"><div class="step step_active"><input class="wizard-serial-number"><button type="button">Next</button></div></form></main>'
        confirmation=legacy_capture_fixture(seed=False)
        main=confirmation[confirmation.index("<main"):confirmation.index("</main>")+7]
        install=f"""function showSuccess(){{document.querySelector('main').outerHTML={json.dumps(main)};document.querySelector('.btn-claim-another-code').addEventListener('click',()=>{{window.nextClaims++;document.querySelector('main').outerHTML={json.dumps(fresh)};}});}}"""
        success=confirmation.replace("</script>",f"window.nextClaims=0;window.finalActions=0;{install}showSuccess();</script>")
        wizard=f"""<!doctype html><body data-slug="{SLUG}"><main class="bcr-redemption"><form id="new_workflow_data">
<div class="step step_active" id="welcome"><button type="button">Get My Bonus</button></div>
<div class="step" id="entry" hidden><input class="wizard-serial-number"><button type="button">Next</button></div>
<div class="step" id="email" hidden><input type="email" id="workflow_data_email"><input type="email" id="workflow_data_email_confirmation"><input type="checkbox" id="workflow_data_terms_of_service"><button type="button" name="commit">Show &amp; Email Code</button></div></form></main><script>
window.nextClaims=0;window.finalActions=0;window.nextActions=0;{install}
function step(from,to){{from.hidden=true;from.classList.remove('step_active');to.hidden=false;to.classList.add('step_active');}}
const welcome=document.querySelector('#welcome'),entry=document.querySelector('#entry'),email=document.querySelector('#email');
welcome.querySelector('button').onclick=()=>step(welcome,entry);
entry.querySelector('button').onclick=()=>{{window.nextActions++;entry.querySelector('input').readOnly=true;step(entry,email);if(window.keepSource)entry.hidden=false;}};
email.querySelector('button').onclick=()=>{{window.finalActions++;showSuccess();}};
</script></body>"""
        context.route("**/*",lambda route:route.fulfill(status=200,content_type="text/html",body=wizard if route.request.url==entry else success) if route.request.url in (URL,entry) else route.abort())
        dialogs=[]
        page.on("dialog",lambda d:(dialogs.append(d.message),d.dismiss()))
        def seed(url=URL,mode="queued"):
            page.goto(url)
            page.bring_to_front()
            page.evaluate("""([p,c,o,m])=>{localStorage.clear();const q=[{id:'first',code:c,state:'queued',created:1,updated:1},{id:'second',code:o,state:'queued',created:2,updated:2}];if(m==='single')q.pop();if(m==='held')q[0].note='Merchant restriction before final submission; explicit resume required';if(m==='other-pending'){q[1].state='pending';q[1].submitted=2;localStorage.setItem(p+'active',JSON.stringify({id:q[1].id,code:o,phase:'submitted',ts:2}));}if(m==='flag'){q[0].v154Flag={version:1,kind:'unknown',row:{...q[0],state:'pending'},active:null};q[0].state='duplicate';}if(m==='conflict')localStorage.setItem(p+'history',JSON.stringify([{code:c,giftKey:'wrong'}]));if(m==='lock')localStorage.setItem(p+'lock',JSON.stringify({tab:'other',ts:1}));localStorage.setItem(p+'queue',JSON.stringify(q));localStorage.setItem(p+'email','fixture@example.invalid');localStorage.setItem(p+'auto','0');}""",[prefix,CODE,OTHER,mode])
        def cache():
            return page.evaluate("p=>Object.fromEntries(['queue','active','history','giftcards','email','auto'].map(n=>[n,localStorage.getItem(p+n)]))",prefix)
        def load():
            page.evaluate(script)
            page.wait_for_function("window.__BS_REWARDS__?.version==='15.8'")
        def idle(label):
            page.wait_for_function("label=>document.querySelector('#bsplay').textContent===label",arg=label,timeout=12000)
        def captured(before,label="Continue"):
            idle(label)
            after=cache()
            assert [r["state"] for r in json.loads(after["queue"])][0]=="complete"
            assert json.loads(after["queue"])[1:]==json.loads(before["queue"])[1:]
            assert len(json.loads(after["giftcards"]))==len(json.loads(after["history"]))==1
            assert json.loads(after["history"])[0]["giftKey"]==json.loads(after["giftcards"])[0]["key"]
            assert after["active"]==before["active"] and after["email"]==before["email"] and after["auto"]==before["auto"]
            assert not dialogs and page.evaluate("window.nextClaims===0")
            return after
        for mode,label in (("queued","Continue"),("flag","Continue"),("single","Complete"),("other-pending","Complete")):
            seed(mode=mode)
            before=cache()
            load()
            after=captured(before,label)
            assert page.evaluate("window.finalActions===0")
            page.evaluate(script)
            idle(label)
            assert cache()==after
            if mode=="queued":
                page.locator("#bsplay").click()
                page.wait_for_function("window.nextClaims===1&&document.querySelector('#bsplay').textContent.includes('Start / Resume')")
                assert cache()==after and page.evaluate("window.finalActions===0")
        # Actual welcome -> exact Next -> hidden serial/email assistance -> manual final.
        seed(entry,"held")
        before=cache()
        load()
        page.locator("#bsplay").click()
        page.wait_for_function("document.querySelector('#workflow_data_email').value==='fixture@example.invalid'&&document.querySelector('#bsplay').textContent.includes('Start / Resume')",timeout=15000)
        assert page.evaluate("window.nextActions===1&&window.finalActions===0&&document.querySelector('#entry').hidden")
        assert not page.locator("#workflow_data_terms_of_service").is_checked()
        page.evaluate("window.__BS_REWARDS__.stop()")
        page.locator("#workflow_data_terms_of_service").check()
        page.locator("[name=commit]").click()
        idle("Continue")
        after=cache()
        assert json.loads(after["queue"])[0]["state"]=="complete" and json.loads(after["queue"])[1:]==json.loads(before["queue"])[1:]
        assert after["active"] is None and page.evaluate("window.finalActions===1&&window.nextClaims===0")
        assert not dialogs
        # Previously supported visible-source flow still submits only through the existing intent gate.
        seed(entry,"held")
        page.evaluate("window.keepSource=true")
        load()
        page.locator("#bsplay").click()
        idle("Continue")
        assert page.evaluate("window.finalActions===1&&window.nextClaims===0") and not dialogs
        assert json.loads(cache()["queue"])[0]["state"]=="complete" and cache()["active"] is None
        for mode in ("conflict","lock"):
            seed(mode=mode)
            before=cache()
            load()
            page.wait_for_function("document.querySelector('#bsstatus').textContent.includes('not captured')")
            assert cache()==before and page.evaluate("window.finalActions===0&&window.nextClaims===0") and not dialogs
        seed()
        page.evaluate(CAPTURE_FAULT,["queue","ignore"])
        load()
        page.wait_for_function("document.querySelector('#bsstatus').textContent.includes('not captured')")
        assert json.loads(cache()["queue"])[0]["state"]=="queued" and page.evaluate("window.nextClaims===0")
        page.evaluate("restoreCaptureWrite()")
        page.locator("#bsplay").click()
        idle("Continue")
        assert len(json.loads(cache()["history"]))==len(json.loads(cache()["giftcards"]))==1 and not dialogs
        print("v15.8 popup-free exact success on invocation/manual stage change, local reconciliation, Complete/Continue, hidden-source email assistance without final action, idempotence and fault recovery PASS",flush=True)
    finally:
        browser.close()


def _exercise_v159(playwright):
    """Native disabled retained entry, inactive serial email, and cancellable opt-in startup."""
    from pathlib import Path
    from hashlib import sha256
    import subprocess
    base=Path(__file__).resolve().parents[1]
    source=base/"maintenance/Redeem_Prepaid_Rewards_v15.9.js"
    assert sha256((base/"maintenance/Redeem_Prepaid_Rewards_v15.8.js").read_bytes()).hexdigest()=="3d642563a951a8dff8cb3c5f279866511afb342368673239ba69d9c3513e2b23"
    print("v15.9 SHA256 "+sha256(source.read_bytes()).hexdigest()+" blob "+subprocess.check_output(["git","hash-object",str(source)],cwd=base).decode().strip(),flush=True)
    script=source.read_text()
    browser=playwright.chromium.launch()
    try:
        context=browser.new_context()
        page=context.new_page()
        prefix="bs_rewards:"+SLUG+":"
        success=legacy_capture_fixture(seed=False)
        main=success[success.index("<main"):success.index("</main>")+7]
        wizard=f"""<!doctype html><body data-slug="{SLUG}"><main class="bcr-redemption"><form id="new_workflow_data">
<div class="step step_active" id="entry"><input class="wizard-serial-number"><button type="button">Next</button></div>
<div class="step" id="email" hidden><input type="email" id="workflow_data_email"><input type="email" id="workflow_data_email_confirmation"><input type="checkbox" id="workflow_data_terms_of_service"><button type="button" name="commit" disabled>Show &amp; Email Code</button></div></form></main><script>
window.nextActions=0;window.finalActions=0;window.serialEvents=0;window.firstNext=0;window.emailEvents=0;
const entry=document.querySelector('#entry'),email=document.querySelector('#email'),serial=entry.querySelector('input'),next=entry.querySelector('button'),submit=email.querySelector('button');
for(const event of ['input','change','keydown','keypress','keyup'])serial.addEventListener(event,()=>{{window.serialEvents++;if(window.lockOnInput)serial.disabled=true;}});
for(const event of ['input','change'])email.addEventListener(event,()=>window.emailEvents++);
next.onclick=()=>{{window.nextActions++;window.firstNext=performance.now();entry.hidden=true;entry.classList.remove('step_active');serial.disabled=true;next.disabled=true;email.hidden=false;email.classList.add('step_active');}};
email.addEventListener('input',()=>{{if(document.querySelector('#workflow_data_email').value&&document.querySelector('#workflow_data_email_confirmation').value&&document.querySelector('#workflow_data_terms_of_service').checked)submit.disabled=false;}});
submit.onclick=()=>{{window.finalActions++;document.querySelector('main').outerHTML={json.dumps(main)};}};
</script></body>"""
        context.route("**/*",lambda route:route.fulfill(status=200,content_type="text/html",body=wizard) if route.request.url==URL else route.abort())
        dialogs=[]
        page.on("dialog",lambda d:(dialogs.append(d.message),d.accept()))
        def seed(mode="fresh",auto=False):
            page.goto(URL)
            page.bring_to_front()
            page.evaluate("""([p,c,o,m,a])=>{localStorage.clear();const q=[{id:'first',code:c,state:'queued',created:1,updated:1},{id:'second',code:o,state:'queued',created:2,updated:2}];if(['retained','wrong','disabled-next','pending'].includes(m)){q[0].state=m==='pending'?'pending':'processing';if(m==='pending')q[0].submitted=1;localStorage.setItem(p+'active',JSON.stringify({id:'first',code:c,phase:m==='pending'?'submitted':'processing',ts:1}));}localStorage.setItem(p+'queue',JSON.stringify(q));localStorage.setItem(p+'email','fixture@example.invalid');localStorage.setItem(p+'auto',a?'1':'0');if(['retained','wrong','disabled-next','pending','unlinked','email'].includes(m)){serial.value=m==='wrong'?o:c;serial.disabled=true;}if(m==='disabled-next')next.disabled=true;if(m==='email')next.click();if(m==='lock')localStorage.setItem(p+'lock',JSON.stringify({tab:'other',ts:1}));if(m==='challenge'){const frame=document.createElement('iframe');frame.title='recaptcha challenge';frame.style='width:200px;height:100px';document.body.append(frame);}}""",[prefix,CODE,OTHER,mode,auto])
        def cache():
            return page.evaluate("p=>Object.fromEntries(['queue','active','history','giftcards'].map(n=>[n,localStorage.getItem(p+n)]))",prefix)
        def load():
            page.evaluate("window.invoked=performance.now()")
            page.evaluate(script)
            page.wait_for_function("window.__BS_REWARDS__?.version==='15.9'")
        def idle():
            page.wait_for_function("document.querySelector('#bsplay').textContent.includes('Start / Resume')",timeout=10000)
        def assisted():
            page.wait_for_function("document.querySelector('#workflow_data_email').value==='fixture@example.invalid'&&document.querySelector('#bsplay').textContent.includes('Start / Resume')",timeout=10000)
            assert page.evaluate("serial.disabled&&entry.hidden&&window.nextActions===1&&window.finalActions===0&&submit.disabled")
        # Exact reviewed pre-submit retained disabled value: only enabled Next, no source event.
        seed("retained")
        load()
        assert page.evaluate("window.nextActions===0")
        page.locator("#bsplay").click()
        assisted()
        assert len(dialogs)==1 and page.evaluate("window.serialEvents===0")
        page.locator("#workflow_data_terms_of_service").check()
        page.locator("[name=commit]").click()
        page.wait_for_function("document.querySelector('#bsplay').textContent==='Continue'")
        assert page.evaluate("window.finalActions===1") and json.loads(cache()["queue"])[0]["state"]=="complete"
        assert len(json.loads(cache()["history"]))==len(json.loads(cache()["giftcards"]))==1
        dialogs.clear()
        # No lineage, wrong exact value, disabled Next, pending, or already-email invocation: no assisted merchant action.
        for mode in ("unlinked","wrong","disabled-next","pending","email"):
            seed(mode,True)
            before=cache()
            load()
            page.wait_for_timeout(100)
            if mode!="pending": page.locator("#bsplay").click()
            assert cache()==before and not dialogs
            assert page.evaluate("window.serialEvents===0&&window.emailEvents===0&&window.finalActions===0")
            assert page.evaluate("window.nextActions")==int(mode=="email")
        # OFF does not wake; opt-in timer starts one normal pre-final run, never grants final.
        seed()
        before=cache()
        load()
        page.wait_for_timeout(2100)
        assert cache()==before and page.evaluate("window.nextActions===0&&window.serialEvents===0")
        seed("fresh",True)
        page.evaluate("window.lockOnInput=true")
        load()
        assert "Pause" in page.locator("#bsplay").inner_text()
        page.wait_for_timeout(1000)
        assert page.evaluate("window.nextActions===0&&window.serialEvents===0")
        assisted()
        assert page.evaluate("window.firstNext-window.invoked>=1950&&window.serialEvents===1")
        # Cancel immediately by Pause, OFF, repeated invocation, or invalidate context during countdown.
        for mode in ("pause","off","repeat","drift","challenge","lock","pending"):
            seed(mode if mode in ("challenge","lock","pending") else "fresh",True)
            before=cache()
            load()
            if mode=="pause":page.locator("#bsplay").click()
            if mode=="off":page.locator("#bsauto").click()
            if mode=="repeat":page.evaluate(script)
            if mode=="drift":page.evaluate("document.body.dataset.slug='CA1126OTHER'")
            page.wait_for_timeout(2150)
            assert cache()==before and page.evaluate("window.nextActions===0&&window.serialEvents===0&&window.finalActions===0"),mode
        assert not dialogs
        print("v15.9 native disabled source and enabled Next, inactive serial email/manual final, exact automatic capture, 2000ms opt-in and cancel/identity/lock/challenge/pending fences PASS",flush=True)
    finally:
        browser.close()


def _exercise_v1510(playwright):
    """Historical exact completed recovery must not block normal opt-in startup."""
    from pathlib import Path
    from hashlib import sha256
    import subprocess
    base=Path(__file__).resolve().parents[1]
    source=base/"maintenance/Redeem_Prepaid_Rewards_v15.10.js"
    assert sha256((base/"maintenance/Redeem_Prepaid_Rewards_v15.9.js").read_bytes()).hexdigest()=="d7c10cffd599d70af4cb12a414839a94a884071d3b216e1776c2c2722c3ebaba"
    print("v15.10 SHA256 "+sha256(source.read_bytes()).hexdigest()+" blob "+subprocess.check_output(["git","hash-object",str(source)],cwd=base).decode().strip(),flush=True)
    script=source.read_text()
    browser=playwright.chromium.launch()
    try:
        context=browser.new_context()
        page=context.new_page()
        prefix="bs_rewards:"+SLUG+":"
        wizard=f"""<!doctype html><body data-slug="{SLUG}"><main class="bcr-redemption"><form id="new_workflow_data">
<div class="step" id="welcome" hidden><button type="button">Get My Bonus</button></div>
<div class="step step_active" id="entry"><input class="wizard-serial-number"><button type="button">Next</button></div>
<div class="step" id="email" hidden><input type="email" id="workflow_data_email"><input type="email" id="workflow_data_email_confirmation"><input type="checkbox" id="workflow_data_terms_of_service"><button type="button" name="commit">Show &amp; Email Code</button></div></form></main><script>
window.actions=0;window.nextActions=0;window.finalActions=0;window.firstAction=0;
const welcome=document.querySelector('#welcome'),entry=document.querySelector('#entry'),email=document.querySelector('#email'),serial=entry.querySelector('input');
function transition(from,to){{from.hidden=true;from.classList.remove('step_active');to.hidden=false;to.classList.add('step_active');}}
function action(){{window.actions++;if(!window.firstAction)window.firstAction=performance.now();}}
welcome.querySelector('button').onclick=()=>{{action();transition(welcome,entry);}};
serial.addEventListener('input',()=>{{action();serial.disabled=true;}});
entry.querySelector('button').onclick=()=>{{action();window.nextActions++;transition(entry,email);}};
email.querySelector('button').onclick=()=>window.finalActions++;
</script></body>"""
        context.route("**/*",lambda route:route.fulfill(status=200,content_type="text/html",body=wizard) if route.request.url==URL else route.abort())
        dialogs=[]
        page.on("dialog",lambda d:(dialogs.append(d.message),d.dismiss()))
        def seed(mode="entry",auto=True):
            page.goto(URL)
            page.bring_to_front()
            page.evaluate("""([p,c,o,m,a,slug])=>{localStorage.clear();const q=[{id:'completed',code:c,state:'complete',note:'Exact pending reward verified; explicit resume required',created:1,updated:2,submitted:1},{id:'next',code:o,state:'queued',created:3,updated:3}];const key='00001234|0123';const g={key,cardMerchant:'Synthetic',valueRecent:'15.00',gcNumber:'00001234',gcPin:'0123',sourceRedemptionCode:c,slug,ts:2};const h={code:c,last4:c.slice(-4),giftKey:key,ts:2};if(m==='welcome')transition(entry,welcome);if(m==='missing')h.giftKey='wrong';if(m==='conflict')g.sourceRedemptionCode=o;if(m==='held')q[1].note='Merchant restriction before final submission; explicit resume required';if(m==='retry')q[1].v154Retry=1;if(m==='active'||m==='pending'){q[1].state=m==='pending'?'pending':'processing';if(m==='pending')q[1].submitted=3;localStorage.setItem(p+'active',JSON.stringify({id:'next',code:o,phase:m==='pending'?'submitted':'processing',ts:3}));}if(m==='challenge'){const frame=document.createElement('iframe');frame.title='recaptcha challenge';document.body.append(frame);}if(m==='lock')localStorage.setItem(p+'lock',JSON.stringify({tab:'other',ts:3}));if(m==='flag'){q[1].v154Flag={version:1,kind:'unknown',row:{...q[1]},active:null};q[1].state='duplicate';}localStorage.setItem(p+'queue',JSON.stringify(q));localStorage.setItem(p+'giftcards',JSON.stringify([g]));localStorage.setItem(p+'history',JSON.stringify([h]));localStorage.setItem(p+'email','fixture@example.invalid');localStorage.setItem(p+'auto',a?'1':'0');}""",[prefix,CODE,OTHER,mode,auto,SLUG])
        def cache():
            return page.evaluate("p=>Object.fromEntries(['queue','active','history','giftcards'].map(n=>[n,localStorage.getItem(p+n)]))",prefix)
        def load():
            page.evaluate("window.invoked=performance.now()")
            page.evaluate(script)
            page.wait_for_function("window.__BS_REWARDS__?.version==='15.10'")
        for mode in ("welcome","entry"):
            seed(mode)
            before=cache()
            load()
            assert "Pause" in page.locator("#bsplay").inner_text()
            page.wait_for_timeout(1000)
            assert cache()==before and page.evaluate("window.actions===0")
            page.wait_for_function("document.querySelector('#workflow_data_email').value==='fixture@example.invalid'&&document.querySelector('#bsplay').textContent.includes('Start / Resume')",timeout=10000)
            after=cache()
            assert page.evaluate("window.firstAction-window.invoked>=1950&&window.nextActions===1&&window.finalActions===0")
            assert json.loads(after["queue"])[0]==json.loads(before["queue"])[0]
            assert json.loads(after["queue"])[1]["state"]=="processing"
            assert after["history"]==before["history"] and after["giftcards"]==before["giftcards"]
            assert not dialogs and not page.locator("#workflow_data_terms_of_service").is_checked()
        for mode in ("missing","conflict","held","retry","active","pending","challenge","lock","flag","off","cancel"):
            seed(mode,mode!="off")
            before=cache()
            load()
            if mode=="cancel":
                assert "Pause" in page.locator("#bsplay").inner_text()
                page.locator("#bsplay").click()
            assert "Pause" not in page.locator("#bsplay").inner_text(),mode
            page.wait_for_timeout(2100 if mode in ("off","cancel") else 100)
            assert cache()==before and page.evaluate("window.actions===0&&window.finalActions===0"),mode
        assert not dialogs
        print("v15.10 exact historical recovery does not block 2000ms welcome/entry startup; preserved records, real blockers, OFF/cancel and no final authorization PASS",flush=True)
    finally:
        browser.close()


def _exercise_v1511(playwright):
    """No recovery popup; manual merchant email/consent; verified Continue uses existing delay."""
    from pathlib import Path
    from hashlib import sha256
    import subprocess
    base=Path(__file__).resolve().parents[1]
    source=base/"maintenance/Redeem_Prepaid_Rewards_v15.11.js"
    assert sha256((base/"maintenance/Redeem_Prepaid_Rewards_v15.10.js").read_bytes()).hexdigest()=="5c939ad443d6b3457e15c2f31723fe16943041fea45954f5406dab5a9ef96fc3"
    print("v15.11 SHA256 "+sha256(source.read_bytes()).hexdigest()+" blob "+subprocess.check_output(["git","hash-object",str(source)],cwd=base).decode().strip(),flush=True)
    script=source.read_text()
    browser=playwright.chromium.launch()
    try:
        context=browser.new_context()
        page=context.new_page()
        prefix="bs_rewards:"+SLUG+":"
        confirmation=legacy_capture_fixture(seed=False)
        main=confirmation[confirmation.index("<main"):confirmation.index("</main>")+7]
        wizard='<main class="bcr-redemption"><form id="new_workflow_data"><div class="step step_active" id="entry"><input class="wizard-serial-number"><button type="button">Next</button></div><div class="step" id="email" hidden><input type="email" id="workflow_data_email"><input type="email" id="workflow_data_email_confirmation"><input type="checkbox" required id="workflow_data_terms_of_service"><button type="button" name="commit" disabled>Show &amp; Email Code</button></div></form></main>'
        html=f"""<!doctype html><body data-slug="{SLUG}">{wizard}<script>
window.nextActions=0;window.finalActions=0;window.claimAnother=0;window.firstInput=0;window.termsEvents=0;
function install(){{const entry=document.querySelector('#entry'),email=document.querySelector('#email'),serial=entry.querySelector('input'),next=entry.querySelector('button'),submit=email.querySelector('button'),terms=document.querySelector('#workflow_data_terms_of_service');
serial.addEventListener('input',()=>{{window.firstInput=performance.now();serial.disabled=true;}});
next.onclick=()=>{{window.nextActions++;entry.hidden=true;entry.classList.remove('step_active');serial.disabled=true;email.hidden=false;email.classList.add('step_active');}};
email.addEventListener('input',()=>{{submit.disabled=!(terms.checked&&document.querySelector('#workflow_data_email').value&&document.querySelector('#workflow_data_email_confirmation').value);}});
terms.addEventListener('change',()=>window.termsEvents++);
submit.onclick=()=>{{window.finalActions++;document.querySelector('main').outerHTML={json.dumps(main)};document.querySelector('.btn-claim-another-code').addEventListener('click',()=>{{window.claimAnother++;window.continued=performance.now();document.querySelector('main').outerHTML={json.dumps(wizard)};install();}});}};
}}install();
</script></body>"""
        context.route("**/*",lambda route:route.fulfill(status=200,content_type="text/html",body=html) if route.request.url==URL else route.abort())
        dialogs=[]
        page.on("dialog",lambda d:(dialogs.append(d.message),d.dismiss()))
        def seed(mode="retained",auto=True):
            page.goto(URL)
            page.bring_to_front()
            page.evaluate("""([p,c,o,m,a])=>{localStorage.clear();const q=[{id:'first',code:c,state:'queued',created:1,updated:1},{id:'next',code:o,state:'queued',created:2,updated:2}];if(m!=='fresh'){q[0].state=m==='held'?'queued':m==='pending'?'pending':'processing';if(m==='held')q[0].note='Merchant restriction before final submission; explicit resume required';else {if(m==='pending')q[0].submitted=1;localStorage.setItem(p+'active',JSON.stringify({id:'first',code:c,phase:m==='pending'?'submitted':'processing',ts:1}));}const serial=document.querySelector('.wizard-serial-number');serial.value=m==='wrong'?o:c;serial.disabled=true;}if(m==='challenge'){const frame=document.createElement('iframe');frame.title='recaptcha challenge';document.body.append(frame);}localStorage.setItem(p+'queue',JSON.stringify(q));localStorage.setItem(p+'email','fixture@example.invalid');localStorage.setItem(p+'auto',a?'1':'0');}""",[prefix,CODE,OTHER,mode,auto])
        def cache():
            return page.evaluate("p=>Object.fromEntries(['queue','active','history','giftcards'].map(n=>[n,localStorage.getItem(p+n)]))",prefix)
        def load():
            page.evaluate(script)
            page.wait_for_function("window.__BS_REWARDS__?.version==='15.11'")
        def complete_manually():
            page.locator("#entry button").click()
            page.wait_for_function("document.querySelector('#bsplay').textContent==='Finish on merchant page'")
            assert page.locator("#bsplay").is_disabled() and "terms" in page.locator("#bsstatus").inner_text()
            assert page.locator("#bsp").evaluate("el=>el.classList.contains('manual-stage')")
            assert not page.locator("#workflow_data_terms_of_service").is_checked()
            assert page.locator("[name=commit]").is_disabled()
            page.locator("#workflow_data_email").fill("fixture@example.invalid")
            page.locator("#workflow_data_email_confirmation").fill("fixture@example.invalid")
            page.locator("#workflow_data_terms_of_service").check()
            page.locator("[name=commit]").click()
            page.wait_for_function("document.querySelector('#bsplay').textContent==='Continue'")
            assert page.evaluate("window.finalActions===1&&window.termsEvents===1&&window.claimAnother===0")
        seed()
        before=cache()
        load()
        page.locator("#bsplay").click()
        assert not dialogs and cache()==before and page.evaluate("window.nextActions===0")
        complete_manually()
        after=cache()
        assert json.loads(after["queue"])[0]["state"]=="complete" and json.loads(after["queue"])[1]==json.loads(before["queue"])[1]
        assert len(json.loads(after["history"]))==len(json.loads(after["giftcards"]))==1 and after["active"] is None
        page.locator("#bsplay").click()
        assert "Pause" in page.locator("#bsplay").inner_text()
        page.wait_for_timeout(800)
        assert page.evaluate("window.claimAnother===1&&window.firstInput===0")
        page.wait_for_function("document.querySelector('#bsplay').textContent==='Finish on merchant page'",timeout=10000)
        assert page.evaluate("window.firstInput-window.continued>=1950&&window.nextActions===2&&window.finalActions===1&&window.termsEvents===1")
        assert not dialogs
        for mode in ("held","wrong","challenge","pending"):
            seed(mode)
            before=cache()
            load()
            if mode in ("held","wrong"):page.locator("#bsplay").click()
            assert cache()==before and not dialogs and page.evaluate("window.nextActions===0&&window.finalActions===0")
        for auto in (False,True):
            seed(auto=auto)
            load()
            complete_manually()
            after=cache()
            page.locator("#bsplay").click()
            if auto:page.locator("#bsplay").click()
            page.wait_for_timeout(2100)
            assert cache()==after and page.evaluate("window.claimAnother===1&&window.firstInput===0&&window.finalActions===1")
        print("v15.11 popup-free manual retained handoff, email consent and passive exact capture, verified Continue 2000ms, OFF/cancel and genuine blockers PASS",flush=True)
    finally:
        browser.close()
