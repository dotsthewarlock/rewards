"""P0 nonproduction classifier: real Chromium, exclusively fulfilled synthetic pages."""
from pathlib import Path
import json
from hashlib import sha256
from claim_fixture import CODE, OTHER, URL, SLUG, success_fixture, BAD_FIELDS

ROOT=Path(__file__).resolve().parents[1]
PREFIX='bs_rewards:'+SLUG+':'
MODULES=('core/identity.js','discovery/core.js','core/legacy.js','core/transactions.js','discovery/success.js')
def expression():
    # Reuse exact shared source in a private lexical namespace, as the
    # existing bookmarklet builder does, but no entry point or engine launch.
    sources=[(ROOT/'extension'/name).read_text() for name in MODULES]
    return 'async()=>{ "use strict"; const globalThis=Object.create(null);\n'+'\n'.join(sources)+ '\n'+(ROOT/'tests/p0_classifier.js').read_text()+'\nreturn observe(document,window); }'

def exercise_p0_classifier(playwright):
    browser=playwright.chromium.launch()
    try:
        ctx=browser.new_context()
        requests=[]
        def route(r):
            requests.append(r.request.url)
            if r.request.url in (URL,URL.replace('getmybonus.ca','example.invalid')):
                r.fulfill(status=200,content_type='text/html',body=success_fixture().replace('Eligible Card: '+OTHER,'Eligible Card: '+CODE))
            else:r.abort()
        ctx.route('**/*',route)
        page=ctx.new_page()
        source=expression()
        # Synthetic runner alone installs traps, snapshots and lifecycle faults.
        # No production or classifier code uses these controls.
        def setup(mode='reviewed',url=URL):
            page.goto(url)
            page.evaluate("""([p,mode,code,other])=>{
              const a=JSON.parse(localStorage.getItem(p+'active')),q=JSON.parse(localStorage.getItem(p+'queue'));
              if(mode!=='reviewed'){delete a.schema;delete a.attempt;}
              if(mode==='wrong-active-code')a.code='9'+code.slice(1);
              if(mode==='wrong-active-id')a.id='PRIVATE_WRONG_ID';
              if(mode==='missing-id')delete q[0].id;
              if(mode==='duplicate-id')q[1].id=q[0].id;
              if(mode==='duplicate-code')q.push({...q[0],id:'PRIVATE_DUP',state:'pending'});
              if(mode==='duplicate-state')q.push({...q[0],id:'PRIVATE_DUP',state:'duplicate'});
              if(mode==='other-pending')q[1].state='pending';
              if(mode==='missing-submitted')delete q[0].submitted;
              if(mode==='partial-complete'||mode==='complete-unlinked')q[0].state='complete';
              if(mode==='other-schema')a.schema='PRIVATE_SCHEMA';
              if(mode==='processing')a.phase='processing';
              localStorage.setItem(p+'queue',JSON.stringify(q));
              if(mode==='absent')localStorage.removeItem(p+'active');
              else localStorage.setItem(p+'active',mode==='malformed-active'?'{PRIVATE_INVALID':JSON.stringify(a));
              if(mode==='bad-cache')localStorage.setItem(p+'queue','{PRIVATE_INVALID');
              if(mode==='lock')localStorage.setItem(p+'lock',JSON.stringify({tab:'PRIVATE_LOCK',ts:1}));
              if(mode==='bad-lock')localStorage.setItem(p+'lock','PRIVATE_LOCK');
              if(mode==='resident'){window.__BS_REWARDS__={version:'15.2',invoke(){throw Error('must not invoke')}};const e=document.createElement('div');e.id='bsp';document.body.append(e);}
              if(mode==='host'){const e=document.createElement('div');e.id='rewards-companion-dev';document.body.append(e);}
              if(['partial-gift','partial-history','partial-complete','gift-conflict','history-conflict','hash-only','hash-only-unlinked','hash-conflict'].includes(mode)){
                const g={key:'000012345678|0000',cardMerchant:'Walmart',valueRecent:'15.00',gcNumber:'000012345678',gcPin:'0000',sourceRedemptionCode:code,slug:'CA1126VANW'};
                if(mode==='gift-conflict')g.sourceRedemptionCode=other;
                if(mode!=='hash-only-unlinked')localStorage.setItem(p+'giftcards',JSON.stringify([g]));
                if(!['partial-gift','gift-conflict'].includes(mode)){
                  const h={code:mode==='history-conflict'?other:code,giftKey:g.key,last4:code.slice(-4)};
                  if(mode.startsWith('hash-only')){delete h.code;let v=2166136261;for(const ch of code){v^=ch.charCodeAt(0);v=Math.imul(v,16777619);}h.h='fallback_'+(v>>>0).toString(16)+'_'+code;}
                  if(mode==='hash-conflict')h.h='PRIVATE_HASH';
                  localStorage.setItem(p+'history',JSON.stringify([h]));
                }
              }
              localStorage.setItem('UNRELATED_PRIVATE_KEY','PRIVATE_SENTINEL');
            }""",[PREFIX,mode,CODE,OTHER])
        def observe():
            before_requests=len(requests)
            page.evaluate("""()=>{const forbidden=()=>{window.p0Attempts++;throw Error('forbidden observation effect')};
              window.p0Attempts=0;window.p0Events=0;window.p0Changes=0;
              window.p0Observer=new MutationObserver(records=>window.p0Changes+=records.length);
              window.p0Observer.observe(document,{subtree:true,childList:true,attributes:true,characterData:true});
              for(const type of ['click','input','change','submit','keydown'])document.addEventListener(type,()=>window.p0Events++,true);
              for(const k of ['setItem','removeItem','clear'])Storage.prototype[k]=forbidden;
              window.fetch=forbidden;XMLHttpRequest.prototype.open=forbidden;navigator.sendBeacon=forbidden;
              if(navigator.locks)navigator.locks.request=forbidden;
              if(navigator.clipboard){navigator.clipboard.writeText=forbidden;navigator.clipboard.readText=forbidden;}
              window.p0Before=null; // include the harness's own snapshot slot in its baseline
              window.p0Before={dom:document.documentElement.outerHTML,root:document.querySelector('main'),url:location.href,storage:JSON.stringify(Object.entries(localStorage).sort()),session:JSON.stringify(Object.entries(sessionStorage).sort()),keys:Object.getOwnPropertyNames(window).sort().join('|')};
            }""")
            result=page.evaluate(source)
            assert page.evaluate("""()=>p0Attempts===0&&p0Events===0&&p0Changes===0&&window.merchantActions===0&&p0Before.dom===document.documentElement.outerHTML&&p0Before.root===document.querySelector('main')&&p0Before.url===location.href&&p0Before.storage===JSON.stringify(Object.entries(localStorage).sort())&&p0Before.session===JSON.stringify(Object.entries(sessionStorage).sort())&&p0Before.keys===Object.getOwnPropertyNames(window).sort().join('|')""")
            assert len(requests)==before_requests
            return result
        setup()
        baseline=observe()
        assert baseline['status']=='observed' and baseline['activeKind']=='valid-reviewed' and baseline['legacyGuardIdentityMismatch'] is True and baseline['reviewedExpectedRewardMatches'] is True and baseline['legacySelectionShape'] is False
        allowed_strings={'rewards.p0-classifier/1','observed','unsupported','malformed-cache','changed','unavailable','absent','strict-legacy-submitted','valid-reviewed','other','malformed','submitted','processing','pending','complete','queued','error','duplicate','occupied','unreadable','unknown','15','15.1','15.2'}
        def fixed(result):
            assert result.keys()==baseline.keys()
            assert all(v is None or type(v) is bool or type(v) is int and 0<=v<=999 or type(v) is str and v in allowed_strings for v in result.values())
            assert result['caller']=='unknown' and result['installedBuild']=='unknown' and result['exclusiveOwnership']=='unknown'
            encoded=json.dumps(result)
            assert not any(s in encoded for s in (CODE,OTHER,'000012345678','fixture-row','fixture@example.invalid','PRIVATE_','https://','CA1126VANW'))
        fixed(baseline)
        cases=[
          ('legacy',{'activeKind':'strict-legacy-submitted','legacyGuardIdentityMismatch':False,'legacySelectionShape':True}),
          ('wrong-active-code',{'activeCodeMatches':False,'legacyGuardIdentityMismatch':True,'legacySelectionShape':False}),
          ('wrong-active-id',{'activeIdMatches':False,'legacyGuardIdentityMismatch':True}),
          ('missing-id',{'targetIdPresent':False,'legacyGuardIdentityMismatch':True}),
          ('duplicate-id',{'targetIdCount':2,'legacyGuardIdentityMismatch':True}),
          ('duplicate-code',{'nonduplicateSourceRows':2,'legacyGuardIdentityMismatch':None,'legacySelectionShape':False}),
          ('duplicate-state',{'duplicateSourceRows':1,'legacyGuardIdentityMismatch':False,'legacySelectionShape':False}),
          ('other-pending',{'otherUnresolved':1,'legacyGuardIdentityMismatch':True}),
          ('missing-submitted',{'submittedTimestampValid':False,'legacySelectionShape':False}),
          ('absent',{'activeKind':'absent','legacySelectionShape':False}),
          ('malformed-active',{'activeKind':'malformed','legacyGuardIdentityMismatch':None}),
          ('other-schema',{'activeKind':'other','legacyGuardIdentityMismatch':True}),
          ('processing',{'activeKind':'other','activePhase':'processing','legacySelectionShape':False}),
          ('bad-cache',{'status':'malformed-cache','queueValid':False}),
          ('lock',{'lock':'occupied','legacySelectionShape':False}),
          ('bad-lock',{'lock':'unreadable','legacySelectionShape':False}),
          ('resident',{'legacyResident':'15.2','legacyOverlay':True}),
          ('host',{'companionHost':True}),
          ('partial-gift',{'sameSourceGifts':1,'matchedHistory':0,'giftConflict':False}),
          ('partial-history',{'sameSourceGifts':1,'matchedHistory':1,'historyConflict':False}),
          ('partial-complete',{'completeLinked':True}),
          ('complete-unlinked',{'completeLinked':False}),
          ('gift-conflict',{'giftConflict':True}),
          ('history-conflict',{'historyConflict':True}),
          ('hash-only',{'hashOnlyHistory':1,'historyConflict':False}),
          ('hash-only-unlinked',{'hashOnlyHistory':1,'historyConflict':True}),
          ('hash-conflict',{'historyConflict':True}),
        ]
        for mode,expected in cases:
            setup(mode);result=observe();fixed(result)
            assert all(result[k]==v for k,v in expected.items()),mode
        for kind in ('hidden','ambiguous','wrong-campaign','wrong-origin'):
            setup(url=URL.replace('getmybonus.ca','example.invalid') if kind=='wrong-origin' else URL)
            if kind=='hidden':page.locator('.codes-container').evaluate("(el,html)=>el.innerHTML=html",BAD_FIELDS['hidden value'])
            if kind=='ambiguous':page.locator('#eligible').evaluate("(el,code)=>el.textContent+=' Eligible Card: '+code",OTHER)
            if kind=='wrong-campaign':page.evaluate("document.body.dataset.slug='CA1126PKIZ'")
            result=observe();fixed(result);assert result['status']=='unsupported',kind
        # Externally induced readback drift: no actual cache mutation.
        setup()
        page.evaluate("""p=>{const get=Storage.prototype.getItem;let reads=0;Storage.prototype.getItem=function(k){const v=get.call(this,k);return k===p+'queue'&&++reads>1?v+' ':v;};}""",PREFIX)
        result=observe();fixed(result);assert result['status']=='changed'
        # Externally induced root replacement during private async history hash.
        setup()
        page.evaluate("""()=>{const digest=crypto.subtle.digest.bind(crypto.subtle);crypto.subtle.digest=async(...args)=>{const result=await digest(...args);const root=document.querySelector('main');root.replaceWith(root.cloneNode(true));return result;};}""")
        before=len(requests)
        result=page.evaluate(source);fixed(result);assert result['status']=='changed'
        assert len(requests)==before and page.evaluate('window.merchantActions===0')
        print('P0 classifier actual Chromium: '+str(len(cases)+7)+' fixed-output scenarios; reviewed/legacy identity, linkage, unknown caller, unsupported/drift; zero observation writes/events/network/global mutation PASS',flush=True)
        print('P0 classifier lexical expression SHA256 '+sha256(source.encode()).hexdigest(),flush=True)
    finally:browser.close()
