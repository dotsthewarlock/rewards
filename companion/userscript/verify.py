"""Hosted offline parity tests. The menu stub does not establish native G7."""
import re
import sys
from pathlib import Path
from unittest.mock import patch
from playwright.sync_api import Page, sync_playwright
from build import NAME, build, BASE

sys.path.insert(0, str(Path("accepted/companion/tests").resolve()))
import claim_fixture as fixture

raw = Path(NAME).read_bytes()
assert raw == build()
script = raw.decode()
header = script.split("// ==/UserScript==")[0]
hosts = {"getmybonus.ca", "prepaidrewards.ca", "bonusrewards.ca", "cardbonuses.com", "cardreward.ca"}
assert set(re.findall(r"@match\s+(\S+)", header)) == {"https://" + h + "/*" for h in hosts}
assert re.findall(r"@grant\s+(\S+)", header) == ["GM_registerMenuCommand"]
assert "@noframes" in header and "@version      15.11.2" in header
assert not re.search(r"@(require|connect|include|resource)\b", header)
stub = "window.GM_registerMenuCommand=(name,fn)=>{window.openTestMenu=fn;};"
entry = """<body data-slug="CA1226VANW"><main class="bcr-redemption">
<form id="new_workflow_data"><div class="step step_active">
<input class="wizard-serial-number"><button type="button">Next</button></div></form></main></body>"""
url = "https://getmybonus.ca/CA1226VANW/en"


def menu_tests(p):
    browser = p.chromium.launch()
    try:
        print("CHROMIUM", browser.version)
        assert browser.version == "159.0.8154.6"
        ctx = browser.new_context(service_workers="block")
        ctx.route("**/*", lambda r: r.fulfill(content_type="text/html", body=entry))
        page = ctx.new_page()
        page.set_default_timeout(4000)
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        for host in sorted(hosts | {"other.invalid", "getmybonus.ca.invalid"}):
            page.goto("https://" + host + "/CA1226VANW/en")
            page.evaluate(stub)
            page.evaluate(script)
            assert page.evaluate("typeof openTestMenu === 'function'") == (host in hosts)
            assert page.evaluate("!window.__BS_REWARDS__ && !localStorage.length")
        page.goto(url)
        page.evaluate(stub)
        page.evaluate(script)
        page.evaluate("document.body.append(document.createElement('iframe'))")
        frame = page.frames[1]
        frame.evaluate(stub)
        frame.evaluate(script)
        assert frame.evaluate("typeof openTestMenu === 'undefined'")
        for conflict in ("bsp", "rewards-companion-dev"):
            page.evaluate("id=>{const d=document.createElement('div'); d.id=id; document.body.append(d)}", conflict)
            page.evaluate("openTestMenu()")
            assert page.evaluate("!window.__BS_REWARDS__ && !localStorage.length")
            page.locator("#"+conflict).evaluate("el=>el.remove()")
        page.evaluate("document.body.dataset.slug='unknown'; openTestMenu()")
        assert page.evaluate("!window.__BS_REWARDS__ && !localStorage.length")
        page.evaluate("document.body.dataset.slug='CA1226VANW'; openTestMenu()")
        page.locator("#bsinput").fill("\n".join([fixture.CODE, fixture.OTHER, fixture.CODE]))
        page.locator("#bsadd").click()
        page.wait_for_function("window.__BS_REWARDS__.queue.current().length===3")
        rows = page.evaluate("window.__BS_REWARDS__.queue.current().map(x=>[x.code,x.state])")
        assert rows == [[fixture.CODE,"queued"],[fixture.OTHER,"queued"],[fixture.CODE,"duplicate"]], rows
        page.evaluate("window.first=window.__BS_REWARDS__; openTestMenu()")
        assert page.evaluate("first===window.__BS_REWARDS__ && document.querySelectorAll('#bsp').length===1")
        page.evaluate("localStorage.setItem('bs_rewards:CA1226VANW:auto','1'); localStorage.setItem('bs_rewards:CA1226VANW:clipboard','1')")
        snapshot = page.evaluate("JSON.stringify(localStorage)")
        page.reload()
        page.evaluate("window.reads=0; Object.defineProperty(navigator,'clipboard',{value:{readText:()=>{reads++;return Promise.resolve('')}}})")
        page.evaluate(stub)
        page.evaluate(script)
        page.wait_for_timeout(2150)
        assert page.evaluate("!window.__BS_REWARDS__ && !reads && !document.querySelector('#bsp') && !document.querySelector('input').value")
        assert page.evaluate("JSON.stringify(localStorage)") == snapshot
        assert not errors, errors
        print("PASS menu boundaries, conflicts, bulk order/zeros/duplicates, inert reload")
    finally:
        browser.close()


def parity(p):
    original = Page.evaluate
    engine = BASE.read_text()
    calls = []
    def via_menu(page, expression, *args, **kwargs):
        if expression == engine:
            calls.append(True)
            original(page, stub)
            original(page, script)
            assert original(page, "!window.__BS_REWARDS__")
            return original(page, "openTestMenu()")
        return original(page, expression, *args, **kwargs)
    with patch.object(Page, "evaluate", via_menu):
        fixture._exercise_v1511(p)
    assert len(calls) >= 7
    print("PASS accepted fixture via exact menu artifact", len(calls))


def walmart(p):
    """Replay observed state and contrast hypothetical causes, without merchant traffic."""
    from hashlib import sha256
    from build import HERE
    old = (HERE / "menu.js.in").read_bytes().replace(b"15.11.2", b"15.11.1")
    old = old.replace(b"v15.11 with stop diagnostics starts", b"Frozen v15.11 starts")
    old = old.replace(b"End v15.11.", b"End frozen v15.11.").replace(b"/*ENGINE*/", BASE.read_bytes())
    assert sha256(old).hexdigest() == "68076053ed5ad9e9e8e3e8dc20c43f359239ee2ccf6bae0695b155f6ac5528f0"
    html = """<!doctype html><body data-project="Walmart" data-slug="CA1226VANW">
    <main class="bcr-redemption"><form id="new_workflow_data">
    <div class="step step_active" id="welcome"><input type="button" value="Get My Bonus"></div>
    <div class="step" hidden><input type="button" value="Next" disabled></div>
    <div class="step" hidden id="entry"><section id="target_codes"><div class="serial-number_wrapper">
    <input type="text" class="wizard-serial-number my-0"></div></section>
    <input type="button" id="next" value="Next" disabled></div>
    <div class="step" id="email" hidden><input type="email" id="workflow_data_email">
    <input type="email" id="workflow_data_email_confirmation"><input type="checkbox" id="workflow_data_terms_of_service">
    <input type="submit" value="Show &amp; Email Code" name="commit" disabled></div>
    </form></main></body>"""
    setup = """mode=>{
      window.progress=0;window.finals=0;
      const entry=document.querySelector('#entry'), next=document.querySelector('#next');
      const s=entry.querySelector('input'), form=document.querySelector('form');
      const step=to=>{
        const from=form.querySelector('.step_active');
        from.hidden=true; from.classList.remove('step_active');
        to.hidden=false; to.classList.add('step_active');
      };
      document.querySelector('#welcome input').onclick=()=>step(entry);
      form.onsubmit=e=>{e.preventDefault();window.finals++};
      next.onclick=()=>{window.progress++;step(document.querySelector('#email'))};
      s.oninput=()=>{
        s.disabled=true; s.classList.add('input-muted'); next.disabled=false;
        if(mode==='replace') s.replaceWith(s.cloneNode(true));
        if(mode==='change') s.value='9'.repeat(30);
        if(mode==='duplicate') s.after(s.cloneNode(true));
        if(mode==='address') history.replaceState({},'',location.pathname+'#changed');
      };
    }"""
    browser = p.chromium.launch()
    try:
        for version, source in [('15.11.1',old.decode()),('15.11.2',script)]:
            for mode, reason in [('same',None),('replace','field replaced'),('change','barcode mismatch'),
                                 ('duplicate','ambiguous form or step'),('address','address changed')]:
                ctx = browser.new_context(service_workers='block')
                ctx.route('**/*', lambda r:r.fulfill(content_type='text/html',body=html) if r.request.url==url else r.abort())
                page = ctx.new_page()
                page.set_default_timeout(6500)
                page.goto(url)
                page.evaluate(setup,mode)
                page.evaluate(stub)
                page.evaluate(source)
                page.evaluate("openTestMenu()")
                codes = [str(n).zfill(30) for n in range(1,10)]
                page.fill('#bsinput','\n'.join(codes))
                page.click('#bsadd')
                page.wait_for_function("window.__BS_REWARDS__.queue.current().length===9")
                page.fill('#bsemail','fixture@example.invalid')
                page.click('#bsauto')
                page.click('#bsplay')
                page.wait_for_function("window.progress>0 || /Identity stop|Recovery source identity/.test(document.querySelector('#bsstatus').innerText)")
                page.wait_for_timeout(250)
                status = page.inner_text('#bsstatus')
                assert page.evaluate('window.finals===0 && !document.querySelector("#workflow_data_terms_of_service").checked')
                assert page.evaluate('window.progress') == (0 if reason else 1)
                rows = page.evaluate('window.__BS_REWARDS__.queue.current()')
                assert [r['code'] for r in rows] == codes
                assert rows[0]['state']=='processing' and all(r['state']=='queued' for r in rows[1:])
                assert page.evaluate('window.__BS_REWARDS__.history.current().length===0 && window.__BS_REWARDS__.giftCards.current().length===0')
                if reason:
                    if version=='15.11.1':
                        assert 'Recovery source identity unavailable' in status
                    else:
                        assert status == 'Identity stop [after-fill]: '+reason+' — queue preserved. Verify before resuming.', status
                print('PASS replay',version,mode,'stopped' if reason else 'advanced once')
                ctx.close()
    finally:
        browser.close()


with sync_playwright() as pw:
    walmart(pw)
    menu_tests(pw)
    parity(pw)
