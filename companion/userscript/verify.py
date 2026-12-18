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
assert "@noframes" in header and "@version      15.11.1" in header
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


with sync_playwright() as pw:
    menu_tests(pw)
    parity(pw)
