(() => {
  'use strict';

  const SCRIPT_VERSION = '15.8.2';

  /*
   * ============================================================================
   * AI MAINTENANCE NOTES
   * ============================================================================
   *
   * VERSION
   * -------
   * 15.8.2 — continue verified barcode, email and recorded reward steps.
   * 15.8.1 — reconcile exact merchant evidence and filter duplicate rows in the drawer.
   *
   * PURPOSE
   * -------
   * This companion script automates the shared InComm-style rewards redemption
   * application used by multiple promotions/domains. Version 15 extends promotion
   * slug validation to support alphanumeric suffixes without altering the v14
   * redemption sequence and safety checks around success pages:
   * an exact success barcode + GC/PIN completes that barcode, Claim Another must
   * transition to a fresh redemption page before another queue item can start, and
   * v15 retried a submitted/pending current item after refresh.
   * 15.1 accepts unambiguous nested visible credential markers, verifies linked
   * cache writes before progression, and stops unresolved submitted attempts
   * across restart. A fresh form or absent reward cache is not proof of failure.
   * 15.2 also accepts exactly two explicitly labeled text-only markers, never positional guesses.
   * The visible branding and body[data-project] value are NOT reliable application
   * identifiers.
   *
   * PAGE IDENTITY
   * -------------
   * A supported page is identified by one of two structural fingerprints:
   *
   * Redemption-entry page:
   *   1. .bcr-redemption
   *   2. form#new_workflow_data inside that container
   *   3. .wizard-serial-number inside that form
   *
   * Redemption-success page:
   *   1. main.value-add.wizard
   *   2. .confirmation-block
   *   3. .codes-container with labeled reward credentials
   *   4. .btn-claim-another-code
   *
   * Do not replace this with a body[data-project] check. Project names vary by
   * promotion (for example, BonusCardRewards vs Walmart) while the redemption
   * application structure remains the same.
   *
   * PROMOTION IDENTITY
   * ------------------
   * currentSlug is derived only from document.body.dataset.slug and must match:
   *     ^CA\d{4}[A-Z][A-Z0-9]*$
   * Examples: CA1026VANW, CA0926CKVAN, CA1026CK1
   *
   * There are intentionally TWO slug concepts:
   *   - currentSlug: the promotion represented by the currently loaded page.
   *   - viewSlug:    the promotion cache currently selected in the UI dropdown.
   *
   * CRITICAL INVARIANT:
   * Live/operational actions MUST ALWAYS read/write currentSlug, never viewSlug.
   * viewSlug exists only for reviewing and explicitly clearing cached data.
   * Starting any live action automatically switches the UI back to currentSlug.
   *
   * STORAGE MODEL
   * -------------
   * localStorage is already isolated by browser origin. We additionally namespace
   * all promotion-specific state by slug so multiple promotions on one domain do
   * not share queue/history/settings.
   *
   * Example keys:
   *   bs_rewards:CA1026VANW:queue
   *   bs_rewards:CA1026VANW:history
   *   bs_rewards:CA1026VANW:giftcards
   *   bs_rewards:CA1026VANW:active
   *   bs_rewards:CA1026VANW:auto
   *
   * A per-origin slug index lets the dropdown list previously seen promotions on
   * the same domain. Cross-domain caches are intentionally invisible to each other
   * because localStorage cannot cross origins.
   *
   * GIFT-CARD CAPTURE
   * -----------------
   * A success page is not considered safely complete until its explicit 30-digit
   * "Eligible Card" value and the displayed GC number/PIN have been scraped,
   * validated, and persisted under currentSlug. That exact barcode is authoritative
   * for queue completion. Claim Another is never allowed to start a later queue item
   * until the old success page has disappeared and a fresh redemption form is ready.
   * Gift cards are deduplicated by normalized GC Number + GC PIN.
   *
   * QUEUE SAFETY
   * ------------
   * Redemptions are strictly serial: one code at a time. `pending` is created only
   * for a real submit attempt whose final outcome is not yet confirmed. A pending
   * current item always takes priority over later queued items; without exact linked
   * success it remains unresolved, even on a fresh entry page. Invocation is the same practical
   * Start/Pause/Resume toggle as the UI control and never changes Auto-Redeem state.
   *
   * HISTORY PRIVACY
   * ---------------
   * New history records intentionally store the full 30-digit submitted code in
   * localStorage because the UI supports click-to-reveal. This is plaintext storage
   * under the current site origin. Clearing history/cache removes those records.
   *
   * SELECTOR MAINTENANCE
   * --------------------
   * Prefer semantic/structural selectors already present in both supported sites.
   * Avoid exact hashed asset filenames, body[data-project], or promotion-specific
   * URLs unless there is no structural alternative.
   * ============================================================================
   */

  const competingEngine=()=>!!document.getElementById('rewards-companion-dev');
  if (competingEngine()) return;
  const EXISTING = window.__BS_REWARDS__;
  if (EXISTING && typeof EXISTING.invoke === 'function') {
    if (EXISTING.version === SCRIPT_VERSION) return;
    else alert('A different Rewards version is active. Preserve evidence; do not switch engines here.');
    return;
  }

  const CFG = Object.freeze({
    historyMax: 999,
    giftCardMax: 999,
    queueMax: 999,
    visibleDrawerRows: 20,
    rowHeightPx: 27,
    delayMin: 900,
    delayMax: 1250,
    pollMs: 120,
    actionTimeoutMs: 6500,
    captchaTimeoutMs: 15000,
    submitTimeoutMs: 30000,
    lockStaleMs: 15000,
    lockHeartbeatMs: 3000,
    slugPattern: /^CA\d{4}[A-Z][A-Z0-9]*$/
  });

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const jitter = () => CFG.delayMin + Math.floor(Math.random() * (CFG.delayMax - CFG.delayMin + 1));
  const norm = value => String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  const upper = value => norm(value).toUpperCase();
  const esc = value => String(value == null ? '' : value).replace(/[&<>'"]/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
  })[ch]);
  const visible = el => !!el && !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  const enabled = el => !!el && !el.disabled && el.getAttribute('aria-disabled') !== 'true';
  const actionable = el => visible(el) && enabled(el);
  const editable = el => actionable(el) && !el.readOnly;
  const uid = () => (window.crypto && window.crypto.randomUUID ? window.crypto.randomUUID() : `${Date.now()}_${Math.random().toString(36).slice(2)}`);
  const extractBarcode = value => (String(value || '').match(/\b\d{30}\b/) || [])[0] || '';

  // ---------------------------------------------------------------------------
  // Supported-page detection and promotion identity.
  // ---------------------------------------------------------------------------
  const PAGE = {
    root() {
      return $('.bcr-redemption');
    },
    form() {
      const root = PAGE.root();
      return root ? $('form#new_workflow_data', root) : null;
    },
    serial() {
      const form = PAGE.form();
      return form ? $('.wizard-serial-number', form) : null;
    },
    redemptionFingerprintOK() {
      return !!(PAGE.root() && PAGE.form() && PAGE.serial());
    },
    successRoot() {
      return $('main.value-add.wizard') || $('#main');
    },
    successFingerprintOK() {
      const root = PAGE.successRoot();
      if (!root) return false;
      const confirmation = $('.confirmation-block', root);
      const codes = confirmation ? $('.codes-container', confirmation) : null;
      const claim = $('.btn-claim-another-code', root);
      return !!(confirmation && codes && (claim || nextLink()));
    },
    slug() {
      return norm(document.body && document.body.dataset ? document.body.dataset.slug : '').toUpperCase();
    },
    slugOK(slug) {
      return CFG.slugPattern.test(String(slug || ''));
    },
    supported() {
      const slug = PAGE.slug();
      return PAGE.slugOK(slug) && (PAGE.redemptionFingerprintOK() || PAGE.successFingerprintOK());
    }
  };

  // Never infer a destination from a label or pick between contradictory links.
  function nextLink() {
    const root=PAGE.successRoot();
    if (!root) return null;
    const primary=$$('.btn-claim-another-code',root);
    const choices=primary.length?primary:$$('header.va-header a.top-banner').filter(successVisible);
    if (choices.length!==1) return null;
    const a=choices[0];
    if (!(a instanceof HTMLAnchorElement)||!successVisible(a)||!enabled(a)||
        a.hasAttribute('download')||!['','_self'].includes(a.target)||$('base[target]')||
        a.href!==location.origin+'/'+PAGE.slug()) return null;
    return a;
  }

  const currentSlug = PAGE.slug();
  if (!PAGE.supported()) {
    alert('Rewards Redemption: supported redemption or success page not found for this promotion.');
    return;
  }

  // ---------------------------------------------------------------------------
  // Storage namespacing.
  // IMPORTANT: operational code must pass currentSlug explicitly. viewSlug is UI.
  // ---------------------------------------------------------------------------
  const STORE_PREFIX = 'bs_rewards';
  const ORIGIN_KEYS = Object.freeze({
    slugIndex: `${STORE_PREFIX}:slug_index_v1`,
    legacyMigration: `${STORE_PREFIX}:legacy_migration_v1`
  });

  const keyFor = (slug, name) => `${STORE_PREFIX}:${slug}:${name}`;

  const STORE = {
    getText(slug, name, fallback = '') {
      try {
        const value = localStorage.getItem(keyFor(slug, name));
        return value == null ? fallback : value;
      } catch (_) {
        return fallback;
      }
    },
    setText(slug, name, value) {
      try {
        localStorage.setItem(keyFor(slug, name), String(value));
        SLUGS.touch(slug);
        return true;
      } catch (_) {
        return false;
      }
    },
    getJSON(slug, name, fallback) {
      try {
        const raw = localStorage.getItem(keyFor(slug, name));
        if (raw == null) return fallback;
        const parsed = JSON.parse(raw);
        return parsed == null ? fallback : parsed;
      } catch (_) {
        return fallback;
      }
    },
    setJSON(slug, name, value) {
      try {
        localStorage.setItem(keyFor(slug, name), JSON.stringify(value));
        SLUGS.touch(slug);
        return true;
      } catch (_) {
        return false;
      }
    },
    getBool(slug, name, fallback = false) {
      const raw = STORE.getText(slug, name, fallback ? '1' : '0');
      return raw === '1' || raw === 'true';
    },
    setBool(slug, name, value) {
      return STORE.setText(slug, name, value ? '1' : '0');
    },
    remove(slug, name) {
      try {
        localStorage.removeItem(keyFor(slug, name));
      } catch (_) {}
    },
    clearSlug(slug) {
      // Keep this list explicit so future AI edits can audit exactly what a full
      // cache clear removes. Lock state is included; session tab IDs are separate.
      ['email', 'clipboard', 'history', 'giftcards', 'queue', 'active', 'auto', 'lock'].forEach(name => STORE.remove(slug, name));
    }
  };

  const SLUGS = {
    load() {
      try {
        const parsed = JSON.parse(localStorage.getItem(ORIGIN_KEYS.slugIndex) || '[]');
        return Array.isArray(parsed)
          ? parsed.map(x => norm(x).toUpperCase()).filter(x => PAGE.slugOK(x))
          : [];
      } catch (_) {
        return [];
      }
    },
    save(items) {
      const unique = [...new Set(items.filter(x => PAGE.slugOK(x)))];
      try {
        localStorage.setItem(ORIGIN_KEYS.slugIndex, JSON.stringify(unique));
      } catch (_) {}
      return unique;
    },
    touch(slug) {
      if (!PAGE.slugOK(slug)) return;
      const items = SLUGS.load();
      if (!items.includes(slug)) items.push(slug);
      SLUGS.save(items);
    },
    remove(slug) {
      if (slug === currentSlug) return;
      SLUGS.save(SLUGS.load().filter(x => x !== slug));
    }
  };

  SLUGS.touch(currentSlug);

  // One-time best-effort migration from the pre-slug version of this script.
  // The old cache had no promotion identity, so it can only be assigned safely to
  // the first valid promotion opened after upgrade. Values are COPIED, not deleted.
  // This prevents accidental loss and prevents the same legacy cache being copied
  // into every later slug on the same origin.
  (() => {
    try {
      if (localStorage.getItem(ORIGIN_KEYS.legacyMigration)) return;
      const map = {
        bs_bonus_email: 'email',
        bs_clip: 'clipboard',
        bs_hist: 'history',
        bs_queue_v2: 'queue',
        bs_active_v2: 'active',
        bs_auto_redeem_v2: 'auto'
      };
      let copied = 0;
      for (const [legacyKey, newName] of Object.entries(map)) {
        const legacy = localStorage.getItem(legacyKey);
        const target = keyFor(currentSlug, newName);
        if (legacy != null && localStorage.getItem(target) == null) {
          localStorage.setItem(target, legacy);
          copied++;
        }
      }
      localStorage.setItem(ORIGIN_KEYS.legacyMigration, JSON.stringify({ slug: currentSlug, copied, ts: Date.now() }));
    } catch (_) {}
  })();

  // ---------------------------------------------------------------------------
  // Promotion-specific settings.
  // ---------------------------------------------------------------------------
  const SETTINGS = {
    email(slug) {
      return STORE.getText(slug, 'email', '');
    },
    setEmail(slug, value) {
      STORE.setText(slug, 'email', norm(value));
    },
    clipboard(slug) {
      return STORE.getBool(slug, 'clipboard', false);
    },
    setClipboard(slug, value) {
      STORE.setBool(slug, 'clipboard', !!value);
    },
    auto(slug) {
      return STORE.getBool(slug, 'auto', false);
    },
    setAuto(slug, value) {
      STORE.setBool(slug, 'auto', !!value);
    }
  };

  // ---------------------------------------------------------------------------
  // Redemption history.
  // New records store full code + hash + last4. Legacy records without `code`
  // remain readable but cannot reveal a full code that was never stored.
  // ---------------------------------------------------------------------------
  const HIST = {
    load(slug) {
      const rows = STORE.getJSON(slug, 'history', []);
      return Array.isArray(rows) ? rows.slice(-CFG.historyMax) : [];
    },
    save(slug, rows) {
      STORE.setJSON(slug, 'history', Array.isArray(rows) ? rows.slice(-CFG.historyMax) : []);
    },
    fallback(code) {
      let h=2166136261;
      const s=String(code||'');
      for (let i=0;i<s.length;i++) { h^=s.charCodeAt(i); h=Math.imul(h,16777619); }
      return `fallback_${(h>>>0).toString(16)}_${s}`;
    },
    async hash(code) {
      const s = String(code || '');
      try {
        if (window.crypto && window.crypto.subtle && typeof TextEncoder !== 'undefined') {
          const buf = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
          return Array.from(new Uint8Array(buf)).map(x => x.toString(16).padStart(2, '0')).join('');
        }
      } catch (_) {}
      // Fallback is not cryptographic; it exists only for duplicate matching on
      // browsers where SubtleCrypto is unavailable.
      return HIST.fallback(s);
    },
    async has(slug, code) {
      const rows = HIST.load(slug);
      if (rows.some(row => row && row.code === code)) return true;
      const h = await HIST.hash(code);
      const fallback=HIST.fallback(code);
      return rows.some(row=>row&&(row.h===h||row.h===fallback));
    },
    async add(slug, code, meta = {}) {
      if (!extractBarcode(code)) return false;
      if (await HIST.has(slug, code)) return false;
      const rows = HIST.load(slug);
      rows.push({
        h: await HIST.hash(code),
        code,
        last4: code.slice(-4),
        ts: Date.now(),
        ...meta
      });
      HIST.save(slug, rows);
      return true;
    },
    clear(slug) {
      STORE.remove(slug, 'history');
    }
  };

  // ---------------------------------------------------------------------------
  // Gift-card cache.
  //
  // Visible/export schema is intentionally fixed to:
  //   Card Merchant | Value Recent | GC Number | GC PIN
  //
  // Internal records also retain timestamp, slug, source redemption code, and a
  // stable dedupe key. Credentials remain strings to preserve leading zeroes and
  // avoid JavaScript/Excel numeric precision assumptions.
  // ---------------------------------------------------------------------------
  const GIFTS = {
    load(slug) {
      const rows = STORE.getJSON(slug, 'giftcards', []);
      return Array.isArray(rows) ? rows.slice(-CFG.giftCardMax) : [];
    },
    save(slug, rows) {
      STORE.setJSON(slug, 'giftcards', Array.isArray(rows) ? rows.slice(-CFG.giftCardMax) : []);
      UI.counts();
    },
    normalizeCredential(value) {
      return norm(value).replace(/\s+/g, '');
    },
    dedupeKey(card) {
      const number = GIFTS.normalizeCredential(card && card.gcNumber).toUpperCase();
      const pin = GIFTS.normalizeCredential(card && card.gcPin).toUpperCase();
      return `${number}|${pin}`;
    },
    valid(card) {
      if (!card) return false;
      return !!(
        norm(card.cardMerchant) &&
        /^\d+(?:\.\d{2})$/.test(String(card.valueRecent || '')) &&
        GIFTS.normalizeCredential(card.gcNumber) &&
        GIFTS.normalizeCredential(card.gcPin)
      );
    },
    add(slug, card) {
      if (!GIFTS.valid(card)) return { ok: false, added: false, reason: 'Gift-card data is incomplete' };
      const rows = GIFTS.load(slug);
      const key = GIFTS.dedupeKey(card);
      const existing = rows.find(row => row && (row.key || GIFTS.dedupeKey(row)) === key);
      if (existing) return { ok: true, added: false, row: existing };
      const row = {
        key,
        cardMerchant: norm(card.cardMerchant),
        valueRecent: String(card.valueRecent),
        gcNumber: norm(card.gcNumber),
        gcPin: norm(card.gcPin),
        sourceRedemptionCode: extractBarcode(card.sourceRedemptionCode || ''),
        slug,
        ts: Date.now()
      };
      rows.push(row);
      GIFTS.save(slug, rows);
      return { ok: true, added: true, row };
    },
    clear(slug) {
      STORE.remove(slug, 'giftcards');
      UI.counts();
    },
    tsv(slug) {
      const clean = value => String(value == null ? '' : value).replace(/[\t\r\n]+/g, ' ').trim();
      return GIFTS.load(slug).map(row => [
        clean(row.cardMerchant),
        clean(row.valueRecent),
        clean(row.gcNumber),
        clean(row.gcPin)
      ].join('\t')).join('\n');
    },
    csv(slug) {
      const quote = value => `"${String(value == null ? '' : value).replace(/"/g, '""')}"`;
      const lines = [['Card Merchant', 'Value Recent', 'GC Number', 'GC PIN']];
      for (const row of GIFTS.load(slug)) {
        lines.push([row.cardMerchant, row.valueRecent, row.gcNumber, row.gcPin]);
      }
      return lines.map(cols => cols.map(quote).join(',')).join('\r\n');
    }
  };

  // ---------------------------------------------------------------------------
  // Queue state machine.
  // queued -> processing -> pending -> complete
  //                    \-> error
  // duplicate is terminal and never processed.
  //
  // `pending` means a submission may have reached the server but the browser did
  // not obtain a definitive outcome. Any pending item blocks further automation.
  // ---------------------------------------------------------------------------
  // Existing queue and active schema; no absent marker proves non-submission.
  // The frozen readers already exclude duplicate rows from selection and reimport.
  // For a flag this is an exclusion marker, NOT a redemption or a rejection.
  const flagged=row=>row?.state==='duplicate'&&row.v154Flag?.version===1;
  const flagNote=kind=>kind==='unknown'?'Set aside — submission outcome unknown':kind==='invalid'?'Flagged — pre-submit barcode rejected':kind==='exhausted'?'Flagged — pre-submit retry budget already consumed':'Flagged — pre-submit step did not advance twice';
  const RECOVERY_VERIFIED = 'Exact pending reward verified; explicit resume required';
  const RESTRICTION_HOLD = 'Merchant restriction before final submission; explicit resume required';
  const RECOVERY_NAMES = ['queue','active','history','giftcards'];
  function recoverySnapshot(slug) {
    try {
      const raw=Object.fromEntries(RECOVERY_NAMES.map(n=>[n,localStorage.getItem(keyFor(slug,n))]));
      const rows=raw.queue===null?[]:JSON.parse(raw.queue),active=raw.active===null?null:JSON.parse(raw.active);
      if (!Array.isArray(rows)||rows.length>CFG.queueMax||rows.some(row=>!row||typeof row.id!=='string'||!row.id||
          !/^\d{30}$/.test(row.code)||!['queued','processing','pending','complete','duplicate','error'].includes(row.state))||
          new Set(rows.map(row=>row.id)).size!==rows.length) throw Error('invalid queue');
      for (const name of ['history','giftcards']) {
        const list=raw[name]===null?[]:JSON.parse(raw[name]);
        if (!Array.isArray(list)||list.length>CFG[name==='history'?'historyMax':'giftCardMax']||list.some(row=>!row||typeof row!=='object'||Array.isArray(row))) throw Error('invalid cache');
      }
      for (const row of rows) {
        if (row.v154Retry!==undefined&&row.v154Retry!==1) throw Error('invalid retry budget');
        if (row.v154Flag!==undefined) {
          const e=row.v154Flag;
          if (!e||e.version!==1||!['unknown','invalid','repeat','exhausted'].includes(e.kind)||!e.row||
              e.row.id!==row.id||e.row.code!==row.code||!['pending','processing','queued'].includes(e.row.state)||
              !['duplicate','complete'].includes(row.state)||!(e.active===null||typeof e.active==='string')) throw Error('invalid flag');
          if (rows.some(other=>other!==row&&other.code===row.code&&other.state!=='duplicate')) throw Error('excluded code conflict');
        }
      }
      const activeRow=active&&rows.find(row=>row.id===active.id&&row.code===active.code);
      if (active!==null&&(!active||typeof active!=='object'||Array.isArray(active)||
          Object.keys(active).some(k=>!['id','code','phase','ts'].includes(k))||
          !Number.isSafeInteger(active.ts)||active.ts<=0||!activeRow||!['processing','submitted'].includes(active.phase))) throw Error('unrecognized active');
      const unresolved=rows.filter(row=>row.state==='pending'||(!['complete','duplicate'].includes(row.state)&&row.submitted));
      if (active?.phase==='submitted'&&activeRow&&!unresolved.includes(activeRow)) unresolved.push(activeRow);
      const processing=rows.filter(row=>row.state==='processing');
      const invalid=processing.length>1||(processing.length&&!active)||(active?.phase==='processing'&&activeRow.state!=='processing'&&activeRow.state!=='pending')||
        (processing.length&&active&&activeRow!==processing[0]);
      const target=!invalid&&unresolved.length===1?unresolved[0]:null;
      const eligible=target&&['pending','complete'].includes(target.state)&&(!active||(active.phase==='submitted'&&activeRow===target&&(!target.submitted||target.submitted===active.ts)))&&
        rows.filter(row=>row.code===target.code&&row.state!=='duplicate').length===1&&processing.length===0;
      const flags=rows.filter(flagged);
      // A failed active removal after the exclusion write is recoverable only
      // against the exact embedded original active bytes.
      const partial=activeRow&&flagged(activeRow)&&activeRow.v154Flag.active===raw.active&&
        !rows.some(r=>r!==activeRow&&(['pending','processing'].includes(r.state)||(!['complete','duplicate'].includes(r.state)&&r.submitted)))?activeRow:null;
      return {raw,rows,active,blocked:!!partial||!!invalid||unresolved.length>0,target:eligible?target:null,
        partial,flags,held:rows.some(row=>['queued','processing'].includes(row.state)&&row.note===RESTRICTION_HOLD),
        explicit:processing.length>0||flags.length>0||rows.some(row=>row.state==='complete'&&row.note===RECOVERY_VERIFIED||row.state==='queued'&&row.v154Retry===1)};
    } catch (_) { return {blocked:true,target:null}; }
  }
  const unchangedRecovery=(slug,s)=>!!s.raw&&RECOVERY_NAMES.every(n=>localStorage.getItem(keyFor(slug,n))===s.raw[n]);
  const SHARED_LOCK='bs_rewards:companion:data-v1';
  const ownsLegacy=slug=>!competingEngine()&&LOCK.read(slug)?.tab===LOCK.tabId(slug);
  // Merchant text is never proof of non-redemption. This allowlist is only
  // pre-final, exact visible barcode-stage rejection, not a retry permission.
  const invalidBarcode=text=>/^(?:invalid (?:barcode|serial number|card number)|(?:barcode|serial number|card number) is invalid)[.!]?$/i.test(text);
  const rateRestriction=text=>/\brate[ -]?limit(?:ed|ing| exceeded)?\b|\btoo many requests\b|\b429\b/i.test(text);
  function checkedTransition(item,from,to,phase,nextPhase,note,submitted,guard=()=>true) {
    const slug=currentSlug;
    try {
      const s=recoverySnapshot(slug),row=s.rows?.find(r=>r.id===item.id&&r.code===item.code);
      if (!row||row.state!==from||s.active?.id!==row.id||s.active.code!==row.code||s.active.phase!==phase||
          s.rows.filter(r=>r.code===row.code&&r.state!=='duplicate').length!==1||
          s.rows.some(r=>r!==row&&(['pending','processing'].includes(r.state)||(!['complete','duplicate'].includes(r.state)&&r.submitted)))) return false;
      if (from==='processing'&&row.submitted) return false;
      const current=()=>PAGE.slug()===slug&&ownsLegacy(slug)&&!APPCTL.stopRequested&&guard()&&unchangedRecovery(slug,s);
      const write=(name,value)=>{
        if (!current()) throw Error('transition context changed');
        const key=keyFor(slug,name),next=value===null?null:JSON.stringify(value);
        if (next===null) localStorage.removeItem(key); else localStorage.setItem(key,next);
        if (localStorage.getItem(key)!==next) throw Error('transition readback failed');
        s.raw[name]=next;
      };
      const ts=Date.now();
      write('queue',s.rows.map(r=>r===row?{...r,state:to,note,submitted,updated:ts}:r));
      write('active',nextPhase?{id:row.id,code:row.code,phase:nextPhase,ts:submitted||ts}:null);
      return current();
    } catch (_) { return false; }
  }
  // All flags and retry budget writes are single-row checked operations under
  // the existing shared and legacy locks. Write exclusion before clearing active.
  function flagItem(item,kind,guard) {
    const slug=currentSlug;
    try {
      const s=recoverySnapshot(slug),row=s.rows?.find(r=>r.id===item.id&&r.code===item.code);
      if (!row||!guard()||!ownsLegacy(slug)||APPCTL.stopRequested||
          s.rows.some(r=>r!==row&&r.code===row.code&&r.state!=='duplicate')) return false;
      const partial=s.partial===row;
      if (partial&&row.v154Flag.kind!==kind) return false;
      if (kind==='unknown'&&!partial&&(s.target!==row||row.state!=='pending')) return false;
      if (kind!=='unknown'&&!partial) {
        if (s.blocked||row.submitted) return false;
        if (kind==='exhausted') {
          if (row.v154Retry!==1||!['processing','queued'].includes(row.state)||
              (row.state==='processing'&&(s.active?.id!==row.id||s.active.code!==row.code||s.active.phase!=='processing'))||
              (row.state==='queued'&&s.active)) return false;
        } else if (row.state!=='processing'||s.active?.id!==row.id||s.active.code!==row.code||s.active.phase!=='processing') return false;
      }
      const current=()=>guard()&&ownsLegacy(slug)&&!APPCTL.stopRequested&&unchangedRecovery(slug,s);
      if (!partial) {
        if (!current()) return false;
        const next=JSON.stringify(s.rows.map(r=>r===row?{...r,state:'duplicate',note:flagNote(kind),
          updated:Date.now(),v154Flag:{version:1,kind,row:{...r},active:s.raw.active}}:r));
        localStorage.setItem(keyFor(slug,'queue'),next);
        if (localStorage.getItem(keyFor(slug,'queue'))!==next) return false;
        s.raw.queue=next;
      }
      if (s.raw.active!==null) {
        if (!current()) return false;
        localStorage.removeItem(keyFor(slug,'active'));
        if (localStorage.getItem(keyFor(slug,'active'))!==null) return false;
        s.raw.active=null;
      }
      return current();
    } catch (_) { return false; }
  }

  function consumeRetry(item,guard) {
    try {
      const slug=currentSlug,s=recoverySnapshot(slug),row=s.rows?.find(r=>r.id===item.id&&r.code===item.code);
      if (!row||row.state!=='processing'||row.submitted||row.v154Retry||s.blocked||
          s.active?.id!==row.id||s.active.code!==row.code||s.active.phase!=='processing'||
          !guard()||!ownsLegacy(slug)||!unchangedRecovery(slug,s)) return false;
      const next=JSON.stringify(s.rows.map(r=>r===row?{...r,v154Retry:1,updated:Date.now()}:r));
      localStorage.setItem(keyFor(slug,'queue'),next);
      if (localStorage.getItem(keyFor(slug,'queue'))!==next) return false;
      s.raw.queue=next;
      return guard()&&ownsLegacy(slug)&&unchangedRecovery(slug,s);
    } catch (_) { return false; }
  }

  const QUEUE = {
    load(slug) {
      const rows = STORE.getJSON(slug, 'queue', []);
      return Array.isArray(rows) ? rows.slice(-CFG.queueMax) : [];
    },
    save(slug, rows) {
      STORE.setJSON(slug, 'queue', Array.isArray(rows) ? rows.slice(-CFG.queueMax) : []);
      UI.counts();
    },
    active(slug) {
      const value = STORE.getJSON(slug, 'active', null);
      return value && typeof value === 'object' ? value : null;
    },
    setActive(slug, value) {
      if (value) STORE.setJSON(slug, 'active', value);
      else STORE.remove(slug, 'active');
    },
    find(slug, id) {
      return QUEUE.load(slug).find(x => x && x.id === id) || null;
    },
    findByCode(slug, code) {
      return QUEUE.load(slug).find(x => x && x.code === code) || null;
    },
    patch(slug, id, patch) {
      const rows = QUEUE.load(slug);
      const i = rows.findIndex(x => x && x.id === id);
      if (i < 0) return null;
      rows[i] = { ...rows[i], ...patch, updated: Date.now() };
      QUEUE.save(slug, rows);
      return rows[i];
    },
    next(slug) {
      return QUEUE.load(slug).find(x => x && x.state === 'queued') || null;
    },
    unresolvedPending(slug) {
      return QUEUE.load(slug).find(x => x && x.state === 'pending') || null;
    },
    current(slug) {
      const active = QUEUE.active(slug);
      return active && active.id ? QUEUE.find(slug, active.id) : null;
    },
    async addCodes(slug, rawText, clipboard=false) {
      const initial=recoverySnapshot(slug);
      if (competingEngine()||initial.blocked||initial.active||initial.held||APPCTL.busy||APPCTL.running||APPCTL.verifying||(APPCTL.waking&&(!clipboard||APPCTL.stopRequested))) return {inserted:0,queued:0,duplicates:0};
      const sourceLines = String(rawText || '').split(/\r?\n/);
      const candidates = [];
      for (const line of sourceLines) {
        const matches = line.match(/\b\d{30}\b/g) || [];
        candidates.push(...matches);
      }
      if (!candidates.length) {
        const one = extractBarcode(rawText);
        if (one) candidates.push(one);
      }

      const rows = QUEUE.load(slug);
      let inserted = 0;
      let queued = 0;
      let duplicates = 0;

      for (const code of candidates) {
        if (rows.length >= CFG.queueMax) break;
        const duplicateInQueue = rows.some(x => x && x.code === code && x.state !== 'error');
        const duplicateInHistory = await HIST.has(slug, code);
        const isDuplicate = duplicateInQueue || duplicateInHistory;
        rows.push({
          id: uid(),
          code,
          state: isDuplicate ? 'duplicate' : 'queued',
          note: isDuplicate ? (duplicateInHistory ? 'Already in redemption history' : 'Already in queue') : '',
          created: Date.now(),
          updated: Date.now()
        });
        inserted++;
        if (isDuplicate) duplicates++;
        else queued++;
      }

      if (competingEngine()||!unchangedRecovery(slug,initial)||APPCTL.busy||APPCTL.running||APPCTL.verifying||(APPCTL.waking&&(!clipboard||APPCTL.stopRequested))) return {inserted:0,queued:0,duplicates:0};
      QUEUE.save(slug, rows);
      return { inserted, queued, duplicates };
    },
    clear(slug) {
      STORE.remove(slug, 'queue');
      STORE.remove(slug, 'active');
      UI.counts();
    }
  };

  // ---------------------------------------------------------------------------
  // Cross-tab execution lock. Locks are also slug-scoped, so two different
  // promotions on the same origin do not falsely block each other.
  // ---------------------------------------------------------------------------
  const LOCK = {
    timer: null,
    tabId(slug) {
      const k = `${STORE_PREFIX}:${slug}:tab_session`;
      let id = '';
      try { id = sessionStorage.getItem(k) || ''; } catch (_) {}
      if (!id) {
        id = uid();
        try { sessionStorage.setItem(k, id); } catch (_) {}
      }
      return id;
    },
    read(slug) {
      return STORE.getJSON(slug, 'lock', null);
    },
    write(slug) {
      STORE.setJSON(slug, 'lock', { tab: LOCK.tabId(slug), ts: Date.now() });
    },
    acquire(slug) {
      const current = LOCK.read(slug);
      const mine = LOCK.tabId(slug);
      if (current && current.tab !== mine && Date.now() - Number(current.ts || 0) < CFG.lockStaleMs) return false;
      LOCK.write(slug);
      const verify = LOCK.read(slug);
      if (!verify || verify.tab !== mine) return false;
      clearInterval(LOCK.timer);
      LOCK.timer = setInterval(() => {
        if (ownsLegacy(slug)) LOCK.write(slug);
        else APPCTL.stop(false);
      }, CFG.lockHeartbeatMs);
      return true;
    },
    release(slug) {
      clearInterval(LOCK.timer);
      LOCK.timer = null;
      const current = LOCK.read(slug);
      if (current && current.tab === LOCK.tabId(slug)) STORE.remove(slug, 'lock');
    }
  };

  // ---------------------------------------------------------------------------
  // DOM adapter. Keep site-specific selectors concentrated here.
  // ---------------------------------------------------------------------------
  // Confirmation-specific visibility: do not change other v15 DOM actions.
  function successVisible(el) {
    if (!el?.isConnected || !el.getClientRects().length ||
        el.closest('[hidden],[inert],[aria-hidden="true"],input[type="hidden"]')) return false;
    for (let n=el; n && n.nodeType===1; n=n.parentElement) {
      const style=n.ownerDocument.defaultView.getComputedStyle(n);
      if (style.display==='none'||style.visibility==='hidden'||style.visibility==='collapse'||Number(style.opacity)===0) return false;
    }
    return true;
  }
  function successText(el,strict=false,join=' ') {
    if (!successVisible(el)) return '';
    const walker=el.ownerDocument.createTreeWalker(el,4),parts=[];
    let node,n=0;
    while ((node=walker.nextNode())) {
      if (++n>3000) throw Error('text-limit');
      if (successVisible(node.parentElement)) parts.push(node.nodeValue);
      else if (strict) throw Error('hidden-field-text');
    }
    return norm(parts.join(join));
  }

  const DOM = {
    form: () => PAGE.form(),
    activeStep() {
      return $('.step.step_active', PAGE.root() || document) || $('.step_active', PAGE.root() || document);
    },
    controls(root = DOM.activeStep() || PAGE.form() || document) {
      // v8 searched the active wizard step and included anchors for action links.
      return $$('input,button,a', root).filter(visible);
    },
    byLabel(label, root = DOM.activeStep() || PAGE.form() || document) {
      const wanted = upper(label);
      return DOM.controls(root).find(el => upper(el.value || el.textContent) === wanted) || null;
    },
    greeting() {
      return DOM.byLabel('GET MY BONUS');
    },
    codeInput() {
      // Preserve v8's target_codes lookup order. The field exists in the DOM while
      // loading/disabled, so callers must check editable() before writing to it.
      const active = DOM.activeStep();
      const scope = active || PAGE.form() || document;
      return $('#target_codes .serial-number_wrapper input:not([type="hidden"])', scope) ||
        $('#target_codes .serial-number_wrapper input', scope) ||
        $('#target_codes input:not([type="hidden"])', scope) ||
        $('.wizard-serial-number', scope) || null;
    },
    next() {
      return DOM.byLabel('NEXT');
    },
    email() {
      const scope = DOM.activeStep() || PAGE.form() || document;
      return [
        $('#workflow_data_email', scope),
        $('input[name="workflow_data[email]"]', scope),
        ...$$('input[type="email"]', scope)
      ].find(visible) || null;
    },
    emailConfirm() {
      const scope = DOM.activeStep() || PAGE.form() || document;
      return [
        $('#workflow_data_email_confirmation', scope),
        $('input[name="workflow_data[email_confirmation]"]', scope)
      ].find(visible) || null;
    },
    terms() {
      const scope = DOM.activeStep() || PAGE.form() || document;
      return [
        $('#workflow_data_terms_of_service', scope),
        $('input[name="workflow_data[terms_of_service]"][type="checkbox"]', scope)
      ].find(visible) || null;
    },
    submit() {
      // v8 resolved submit from the active step so hidden controls in later wizard
      // steps cannot be selected early.
      const scope = DOM.activeStep() || PAGE.form() || document;
      return $$('button,a,input', scope).find(el =>
        visible(el) && enabled(el) &&
        (upper(el.value || el.textContent) === 'SHOW & EMAIL CODE' || el.name === 'commit')
      ) || null;
    },
    successGiftCard() {
      const fail=reason=>({ok:false,reason});
      try {
        const page=PAGE.successRoot();
        if (!page||!PAGE.successFingerprintOK()||PAGE.slug()!==currentSlug) return fail('Unrecognized success');
        const roots=$$('.confirmation-block',page).filter(successVisible);
        if (roots.length!==1) return fail('Ambiguous confirmation');
        const root=roots[0],containers=$$('.codes-container',root).filter(successVisible);
        if (containers.length!==1) return fail('Ambiguous credential fields');
        const aliases={'BONUS CODE':'number','GIFT CARD NUMBER':'number','CARD NUMBER':'number','CODE':'number','PIN':'pin','GIFT CARD PIN':'pin','CARD PIN':'pin'};
        // Descendant order supports both flat and wrapped label/value layouts.
        // Every title is a boundary, including unknown labels; never borrow a
        // value across it or accept multiple/nested/hidden credential markers.
        const fields={};
        const markers=[...containers[0].querySelectorAll('.title,.text')];
        if(markers.length===2&&markers.every(m=>m.classList.contains('text')&&!m.classList.contains('title'))){
          // Text-only layout: each marker must carry its own visible label, or
          // have an exact, directly preceding visible label in the same parent.
          // Neither DOM order nor credential length/format determines the role.
          const role=label=>Object.hasOwn(aliases,label.toUpperCase())?aliases[label.toUpperCase()]:null;
          const meaningful=node=>node.nodeType!==8&&(node.nodeType!==3||!!norm(node.nodeValue));
          const labelNode=node=>{
            if(node.nodeType===3)return norm(node.nodeValue);
            if(node.nodeType!==1||!successVisible(node)||node.matches('.title,.text')||
              node.querySelector('.title,.text'))return '';
            return successText(node,true,'');
          };
          // Require a complete, unambiguous row sequence at each immediate
          // marker parent: inline marker OR exact separate label + marker.
          // Unpaired extra labels/content in that row are not authoritative.
          for(const parent of new Set(markers.map(m=>m.parentElement))){
            const nodes=[...parent.childNodes].filter(meaningful);
            let label=null;
            for(const node of nodes){
              if(!markers.includes(node)){
                const text=labelNode(node),separate=text.match(/^([^:]+):$/);
                if(label||!separate||!(label=role(separate[1].trim())))return fail('Ambiguous credential fields');
                continue;
              }
              if(!successVisible(node)||node.parentElement.closest('.title,.text')||
                node.querySelector('.title,.text'))return fail('Ambiguous credential fields');
              const raw=successText(node,true,''),inline=raw.match(/^([^:]+):\s*([^:]+)$/);
              if(inline&&label)return fail('Ambiguous credential fields');
              const key=inline?role(inline[1].trim()):label,value=norm(inline?inline[2]:raw);
              if(!key||!value||value.includes(':')||Object.hasOwn(fields,key))return fail('Ambiguous credential fields');
              fields[key]=value;
              label=null;
            }
            if(label)return fail('Ambiguous credential fields');
          }
        }else{
          let field=null,hasTitle=false;
          for(const marker of markers){
            if(!successVisible(marker)||marker.parentElement.closest('.title,.text')||
              marker.classList.contains('title')===marker.classList.contains('text'))return fail('Ambiguous credential fields');
            if(marker.classList.contains('title')){
              hasTitle=true;
              const label=successText(marker,true).replace(/:$/,'').trim().toUpperCase();
              if(!label)return fail('Ambiguous credential fields');
              field=Object.hasOwn(aliases,label)?aliases[label]:null;
              if(field){
                if(Object.hasOwn(fields,field))return fail('Ambiguous credential fields');
                fields[field]='';
              }
            }else{
              if(!hasTitle)return fail('Ambiguous credential fields');
              if(!field)continue;
              if(fields[field])return fail('Ambiguous credential fields');
              const value=successText(marker,true,'');
              if(!value)return fail('Incomplete reward');
              fields[field]=value;
            }
          }
        }
        const product=successText($('.h5',root));
        const merchant=product.replace(/\s+E?GIFT\s*CARD.*$/i,'').trim()||norm(document.body?.dataset?.project);
        const amounts=[...successText($('h3',root)).matchAll(/\$\s*(\d+(?:\.\d{1,2})?)(?![\d.])/g)];
        const amount=amounts.length===1?Number(amounts[0][1]):NaN;
        const form=root.closest('.redemption-form'),context=form&&page.contains(form)?form:page;
        const contextText=successText(context);
        const labels=[...contextText.matchAll(/\bEligible\s+Card\s*:/gi)];
        const matches=[...contextText.matchAll(/\bEligible\s+Card\s*:\s*(\d{30})\b/gi)];
        if (labels.length!==1||matches.length!==1) return fail('Missing or ambiguous Eligible Card');
        const card={cardMerchant:merchant,valueRecent:Number.isFinite(amount)?amount.toFixed(2):'',
          gcNumber:fields.number||'',gcPin:fields.pin||'',sourceRedemptionCode:matches[0][1]};
        if (!GIFTS.valid(card)||amount<=0||merchant.length>200||card.gcNumber.length>512||card.gcPin.length>128) return fail('Incomplete reward');
        return {ok:true,card};
      } catch (_) { return fail('Unreadable success'); }
    },
    claimAnother() {
      const root = PAGE.root() || PAGE.successRoot() || document;
      return $('.btn-claim-another-code', root) ||
        DOM.controls(root).find(el => /CLAIM\s+ANOTHER/i.test(upper(el.value || el.textContent))) || null;
    },
    done() {
      const root = PAGE.root() || PAGE.successRoot() || document;
      const confirmation = $('.confirmation-block', root);
      if (confirmation && visible(confirmation)) return true;
      const claim = DOM.claimAnother();
      return !!(claim && visible(claim));
    },
    errorText() {
      const root = PAGE.root() || document;
      const candidates = [
        ...$$('#target_errors .form-error-inner, #target_errors .alert, #target_errors .error, .form-error-inner', root)
      ];
      const visibleTexts = candidates.filter(visible).map(x => norm(x.textContent)).filter(Boolean);
      return visibleTexts.join(' | ');
    },
    signature() {
      // v8 used a lightweight wizard signature after clicks instead of assuming a
      // fixed transition delay. Keep that behavior for dynamic InComm steps.
      const step = DOM.activeStep() || document;
      const next = DOM.next();
      return [
        location.href,
        step === document ? 'doc' : (step.id || step.className || 'step'),
        norm(step.textContent).slice(0, 140),
        DOM.email() ? 1 : 0,
        DOM.done() ? 1 : 0,
        next ? +!!next.disabled : -1
      ].join('|');
    },
    fireValueEvents(el,guard=()=>true) {
      if (!el||el.matches(':disabled')||APPCTL.stopRequested||!ownsLegacy(currentSlug)||!guard()) return;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      if (el.matches(':disabled')||APPCTL.stopRequested||!ownsLegacy(currentSlug)||!guard()) return;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    },
    pressEnter(el,guard=()=>true) {
      if (!el) return;
      for (const type of ['keydown', 'keypress', 'keyup']) {
        if (el.matches(':disabled')||APPCTL.stopRequested||!ownsLegacy(currentSlug)||!guard()) return;
        el.dispatchEvent(new KeyboardEvent(type, {
          key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true
        }));
      }
    },
    setValue(el, value, { enter = false, before=()=>true, guard=()=>true } = {}) {
      if (!el||el.matches(":disabled")||APPCTL.stopRequested||!ownsLegacy(currentSlug)||!before()) return;
      el.focus();
      if (APPCTL.stopRequested||!ownsLegacy(currentSlug)||!el.isConnected||el.matches(":disabled")||!before()) return;
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
      const setter = descriptor && descriptor.set;
      if (setter) setter.call(el, value);
      else el.value = value;
      DOM.fireValueEvents(el,guard);
      if (enter) DOM.pressEnter(el,guard);
    },
    click(el,guard=()=>true) {
      if (APPCTL.stopRequested||!ownsLegacy(currentSlug)||!guard()||!actionable(el)) return false;
      el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      if (APPCTL.stopRequested||!ownsLegacy(currentSlug)||!guard()||!actionable(el)) return false;
      el.click();
      return true;
    }
  };

  // ---------------------------------------------------------------------------
  // CAPTCHA watcher. It never attempts to solve/bypass reCAPTCHA; it only waits
  // for a visible challenge to disappear after normal site interaction.
  // ---------------------------------------------------------------------------
  const CAP = {
    challengeVisible() {
      // Match v8 exactly: a dormant reCAPTCHA bframe can retain dimensions while
      // its challenge container is hidden. Computed visibility/opacity must win.
      return $$('iframe[src*="/recaptcha/api2/bframe"],iframe[title*="recaptcha challenge" i]')
        .some(frame => {
          if (!frame) return false;
          const rect = frame.getBoundingClientRect();
          const style = getComputedStyle(frame);
          return !!(rect.width && rect.height && style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0');
        });
    },
    async waitIfNeeded() {
      if (!CAP.challengeVisible()) return true;
      UI.status('CAPTCHA challenge detected — complete it in the page', 'pending');
      const start = Date.now();
      while (APPCTL.running && Date.now() - start < CFG.captchaTimeoutMs) {
        if (!CAP.challengeVisible()) return true;
        await sleep(CFG.pollMs);
      }
      return !CAP.challengeVisible();
    }
  };

  // ---------------------------------------------------------------------------
  // UI. viewSlug is intentionally UI-only. Any live action calls ensureCurrentView
  // before touching queue/settings so there is no path where a dropdown selection
  // can redirect a redemption into the wrong promotion cache.
  // ---------------------------------------------------------------------------
  const UI = {
    viewSlug: currentSlug,
    historyTab: 'redemptions',
    historyReveal: null,
    giftReveal: null,
    root: null,
    style: null,
    docPanelHandler: null,
    keyPanelHandler: null,
    resizePanelHandler: null,

    mount() {
      if ($('#bsp')) {
        UI.root = $('#bsp');
        UI.renderAll();
        return;
      }

      const style = document.createElement('style');
      style.id = 'bsstyle';
      style.textContent = `
#bsp{--bg:rgba(18,20,23,.82);--surface:rgba(27,30,35,.82);--surface2:rgba(35,39,46,.80);--line:rgba(84,92,105,.72);--text:#f4f6f8;--muted:#a8b0bc;--dim:#747d89;--blue:#4c8dff;--green:#35c76f;--amber:#e6ae3a;--red:#f05b61;position:fixed;top:18px;right:18px;width:460px;max-height:calc(100vh - 36px);overflow:visible;z-index:2147483647;color:var(--text);font:12px/1.35 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
#bsp *{box-sizing:border-box}
#bsm{position:relative;overflow:hidden;border:1px solid var(--line);border-radius:12px;background:var(--bg);box-shadow:0 18px 55px rgba(0,0,0,.48);backdrop-filter:saturate(115%) blur(4px);-webkit-backdrop-filter:saturate(115%) blur(4px)}
#bshead{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px;border-bottom:1px solid var(--line);background:rgba(27,30,35,.78)}
#bstitle{font-weight:700;font-size:13px;letter-spacing:.1px}
#bsslugtools{display:flex;align-items:center;gap:6px;min-width:0}
#bsslugselect{min-width:165px;max-width:220px;height:28px;border:1px solid var(--line);border-radius:7px;background:rgba(12,14,17,.75);color:var(--text);font:11px/1.2 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;padding:0 24px 0 8px;outline:none}
#bsclearcache{height:28px;padding:0 8px;border:1px solid rgba(240,91,97,.55);border-radius:7px;background:rgba(240,91,97,.10);color:#ffb8bb;font-size:11px;cursor:pointer}
#bsclearcache:hover{background:rgba(240,91,97,.18)}
#bsviewnote{padding:6px 10px;border-bottom:1px solid var(--line);background:rgba(15,17,20,.58);color:var(--muted);font-size:11px}
#bsviewnote.cached{color:#ffd783;background:rgba(110,77,16,.22)}
#bsbody{padding:10px}
#bsinput{width:100%;height:110px;resize:vertical;min-height:72px;max-height:220px;border:1px solid var(--line);border-radius:9px;background:rgba(12,14,17,.70);color:var(--text);outline:none;padding:9px 10px;white-space:pre;overflow:auto;font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
#bsinput:focus,#bsemail:focus,#bsslugselect:focus{border-color:rgba(76,141,255,.85);box-shadow:0 0 0 2px rgba(76,141,255,.12)}
.bsrow{display:flex;align-items:center;gap:8px;margin-top:8px}
.bsbtn{height:32px;border:1px solid var(--line);border-radius:8px;background:var(--surface2);color:var(--text);padding:0 10px;cursor:pointer;font-weight:600}
.bsbtn:hover{filter:brightness(1.08)}
.bsbtn:disabled{opacity:.45;cursor:not-allowed}
#bsactions{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px}
#bsauto.on{background:rgba(53,199,111,.22);border-color:rgba(53,199,111,.62);color:#bff3d0}
#bsadd{background:rgba(76,141,255,.28);border-color:rgba(76,141,255,.70);color:#dce9ff}
#bsemail{flex:1;height:32px;min-width:0;border:1px solid var(--line);border-radius:8px;background:rgba(12,14,17,.70);color:var(--text);padding:0 9px;outline:none}
#bsclip{min-width:104px}
#bsclip.on{background:rgba(76,141,255,.18);border-color:rgba(76,141,255,.48)}
#bsplay{width:100%;height:34px;background:rgba(76,141,255,.22);border-color:rgba(76,141,255,.58)}
#bsplay,#bsstep{min-height:40px;border-radius:20px;line-height:1.25}
#bsplay{flex:1;min-width:0}
#bsstep{flex:none;color:#dce9ff;border-color:#89aff4;padding:0 16px}
#bsstep:focus-visible,#bsplay:focus-visible{outline:3px solid #c6dcff;outline-offset:2px}
#bsplay.running{background:rgba(230,174,58,.22);border-color:rgba(230,174,58,.65);color:#ffe2a1}
#bsstatus{min-height:30px;margin-top:8px;padding:7px 9px;border:1px solid var(--line);border-radius:8px;background:rgba(15,17,20,.60);color:var(--muted);font:11px/1.35 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow-wrap:anywhere}
#bsstatus.ok{color:#bff3d0;border-color:rgba(53,199,111,.36)}
#bsstatus.pending{color:#ffe2a1;border-color:rgba(230,174,58,.40)}
#bsstatus.error{color:#ffc1c4;border-color:rgba(240,91,97,.40)}
#bsfoot{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 10px;border-top:1px solid var(--line);background:rgba(27,30,35,.76)}
#bscredit{opacity:1;color:var(--text);font-size:10px}
#bscounts{display:flex;align-items:center;gap:5px;color:var(--muted);font:10px/1 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.bscounter{border:0;background:transparent;color:inherit;padding:2px 1px;cursor:pointer;font:inherit}
.bscounter:hover{color:var(--text);text-decoration:underline}
#bssep{color:var(--dim)}
#bsdrawer{position:absolute;left:0;right:0;top:calc(100% + 6px);z-index:4;border:1px solid var(--line);border-radius:10px;background:rgba(20,23,27,.82);box-shadow:0 12px 30px rgba(0,0,0,.48);display:flex;flex-direction:column;min-height:0;overflow:hidden;backdrop-filter:saturate(115%) blur(3px);-webkit-backdrop-filter:saturate(115%) blur(3px)}
#bsdrawer[data-side="above"]{top:auto;bottom:calc(100% + 6px)}
#bsdrawer[hidden]{display:none}
#bsdrawerhead{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 10px;border-bottom:1px solid var(--line);background:rgba(27,30,35,.80)}
#bsfilter:not([hidden]){display:flex;align-items:center;gap:9px;padding:0 12px;min-height:40px;cursor:pointer;color:var(--text);background:#202837;border-bottom:1px solid var(--line)}
#bsfilter input{appearance:auto;width:18px;height:18px;accent-color:#a7c8ff;margin:0}
#bsfilter:focus-within{outline:2px solid #a7c8ff;outline-offset:-3px}
#bsdrawertitle{font-weight:700}
#bsdrawercount{color:var(--muted);font:10px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
#bsdrawertabs{display:grid;grid-template-columns:1fr 1fr;gap:6px;padding:7px 8px;border-bottom:1px solid var(--line);background:rgba(27,30,35,.74)}
#bsdrawertabs[hidden]{display:none}
.bstab{height:27px;border:1px solid var(--line);border-radius:7px;background:rgba(12,14,17,.52);color:var(--muted);cursor:pointer;font-size:10px;font-weight:600}
.bstab.active{background:rgba(76,141,255,.20);border-color:rgba(76,141,255,.55);color:var(--text)}
#bsdrawerlist{overflow:auto;max-height:${CFG.visibleDrawerRows * CFG.rowHeightPx}px;background:rgba(15,17,20,.72);overscroll-behavior:contain}
.bsdraweritem{display:grid;grid-template-columns:14px 1fr auto;align-items:center;gap:7px;min-height:${CFG.rowHeightPx}px;padding:4px 9px;border-bottom:1px solid rgba(84,92,105,.32);font:10px/1.2 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.bsdraweritem:last-child{border-bottom:0}
.bsdraweritem.clickable{cursor:pointer}
.bsdraweritem.clickable:hover{background:rgba(255,255,255,.04)}
.bsdraweritem .code{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bsdraweritem .meta{color:var(--muted);white-space:nowrap}
.bsdot{font-size:10px}.s-queued{color:#87919e}.s-processing,.s-pending{color:var(--amber)}.s-complete{color:var(--green)}.s-duplicate,.s-error{color:var(--red)}
#bsdrawerempty{padding:18px 10px;text-align:center;color:var(--muted)}
#bsdraweractions{display:grid;grid-template-columns:1fr;gap:6px;padding:8px;border-top:1px solid var(--line);background:rgba(27,30,35,.80)}
#bsdraweractions.gifts{grid-template-columns:1fr 1fr 1.25fr}
#bsdrawercopy,#bsdrawercsv{font-size:10px}
#bsdrawerclear{width:100%;color:#ffc1c4;border-color:rgba(240,91,97,.45);background:rgba(240,91,97,.10);font-size:10px}
#bsconfirm{position:absolute;left:0;right:0;top:calc(100% + 6px);z-index:5;border:1px solid var(--line);border-radius:10px;padding:10px 9px;background:rgba(27,30,35,.84);box-shadow:0 12px 30px rgba(0,0,0,.48);backdrop-filter:saturate(115%) blur(3px);-webkit-backdrop-filter:saturate(115%) blur(3px)}
#bsconfirm[data-side="above"]{top:auto;bottom:calc(100% + 6px)}
#bsconfirm[hidden]{display:none}
#bsconfirmtitle{font-weight:700;margin-bottom:5px}
#bsconfirmmsg{color:var(--muted);margin-bottom:9px}
#bsconfirmactions{display:grid;grid-template-columns:1fr 1fr;gap:8px}
#bsconfirmok{background:rgba(240,91,97,.20);border-color:rgba(240,91,97,.55);color:#ffc1c4}
@media(max-width:520px){#bsp{left:8px;right:8px;top:8px;width:auto;max-height:calc(100vh - 16px)}#bsslugselect{min-width:130px}}
#bsp[hidden]{display:none!important}
#bsp{max-height:calc(100dvh - 110px);overflow:auto;overscroll-behavior:contain}
#bsp #bsdrawer{position:relative;top:4px}
#bsfab{all:initial;box-sizing:border-box;position:fixed;right:max(16px,env(safe-area-inset-right));bottom:max(16px,env(safe-area-inset-bottom));width:56px;height:56px;display:grid;place-items:center;border-radius:16px;cursor:pointer;background:#d6e4ff;color:#102e58;box-shadow:0 2px 7px #001a3d44;z-index:2147483646}
#bsfab:focus-visible{outline:3px solid #315da8;outline-offset:3px}
#bsfab::after{content:"";position:absolute;top:-2px;right:-2px;display:grid;place-items:center;width:16px;height:16px;border:2px solid white;border-radius:50%;background:#245bab;color:white;font:bold 13px system-ui}
#bsfab[data-state=Running]::after{background:#17683e;content:"▶";font-size:9px}
#bsfab[data-state=Attention]::after{background:#935400;content:"!"}
#bsfab[data-state=Error]::after{background:#b3261e;content:"×"}
#bsfab[data-state=Complete]::after{background:#17683e;content:"✓"}
      `;
      document.documentElement.appendChild(style);
      UI.style = style;

      const host = document.createElement('div');
      host.id = 'bsp';
      host.innerHTML = `
<div id="bsm">
  <div id="bshead">
    <div id="bstitle">Rewards Redemption</div>
    <div id="bsslugtools">
      <select id="bsslugselect" aria-label="Cached promotion"></select>
      <button id="bsclearcache" type="button" title="Clear all cached data for selected promotion">Clear cache</button>
    </div>
  </div>
  <div id="bsviewnote"></div>
  <div id="bsbody">
    <textarea id="bsinput" spellcheck="false" wrap="off" placeholder="Paste 30-digit codes, one per line"></textarea>
    <div id="bsactions">
      <button id="bsauto" class="bsbtn" type="button">Auto-Redeem: OFF</button>
      <button id="bsadd" class="bsbtn" type="button">Add to Queue</button>
    </div>
    <div class="bsrow">
      <input id="bsemail" type="email" autocomplete="email" placeholder="Email for current promotion">
      <button id="bsclip" class="bsbtn" type="button">Clipboard: OFF</button>
    </div>
    <div class="bsrow"><button id="bsplay" class="bsbtn" type="button">▶ Start / Resume</button><button id="bsstep" class="bsbtn" type="button" aria-describedby="bsstatus">Next Step</button></div>
    <div class="bsrow"><button id="bsaside" class="bsbtn" type="button" hidden>Set aside unknown item</button><button id="bsflagverify" class="bsbtn" type="button" hidden>Verify flagged reward</button></div>
    <div id="bsstatus" role="status">Ready</div>
  </div>
  <div id="bsfoot">
    <span id="bscredit">courtesy of dotsthewarlock • v${SCRIPT_VERSION}</span>
    <span id="bscounts">
      <button id="bscountq" class="bscounter" type="button" title="View queue">queue 0/999</button>
      <span id="bssep">•</span>
      <button id="bscounth" class="bscounter" type="button" title="View redemption history">history 0/999</button>
    </span>
  </div>
</div>
<div id="bsdrawer" hidden>
  <div id="bsdrawerhead"><span id="bsdrawertitle"></span><span id="bsdrawercount"></span></div>
  <label id="bsfilter" hidden><input type="checkbox" id="bshidedup" checked><span id="bsfiltertext">Hide duplicates</span></label>
  <div id="bsdrawertabs" hidden>
    <button id="bstabredemptions" class="bstab active" type="button">Redemption Codes</button>
    <button id="bstabgifts" class="bstab" type="button">Gift Cards</button>
  </div>
  <div id="bsdrawerlist"></div>
  <div id="bsdraweractions">
    <button id="bsdrawercopy" class="bsbtn" type="button" hidden>Copy</button>
    <button id="bsdrawercsv" class="bsbtn" type="button" hidden>CSV</button>
    <button id="bsdrawerclear" class="bsbtn" type="button"></button>
  </div>
</div>
<div id="bsconfirm" hidden>
  <div id="bsconfirmtitle"></div><div id="bsconfirmmsg"></div>
  <div id="bsconfirmactions"><button id="bsconfirmcancel" class="bsbtn" type="button">Cancel</button><button id="bsconfirmok" class="bsbtn" type="button">Clear</button></div>
</div>`;
      document.body.appendChild(host);
      UI.root = host;
      host.addEventListener('click',e=>{if(!e.isTrusted){e.preventDefault();e.stopImmediatePropagation();}},true);

      $('#bsslugselect').addEventListener('change', e => {
        const slug = upper(e.target.value);
        if (!PAGE.slugOK(slug) || !SLUGS.load().includes(slug)) return;
        UI.viewSlug = slug;
        UI.historyReveal = null;
        UI.giftReveal = null;
        UI.closePanel();
        UI.closeClear();
        UI.renderAll();
      });

      $('#bsclearcache').addEventListener('click', () => UI.openClear('all'));

      $('#bsadd').addEventListener('click', async () => {
        UI.ensureCurrentView('queue action');
        const result = await QUEUE.addCodes(currentSlug, $('#bsinput').value);
        if (result.inserted) $('#bsinput').value = '';
        else if (recoverySnapshot(currentSlug).blocked||recoverySnapshot(currentSlug).held||APPCTL.busy||APPCTL.waking) {
          UI.status('Import held — queue evidence and draft preserved','pending'); return;
        }
        UI.status(`Added ${result.queued} queued${result.duplicates ? ` • ${result.duplicates} duplicate` : ''}`, result.duplicates ? 'pending' : 'ok');
        attempted=null;startup();
        UI.counts();
      });

      $('#bsauto').addEventListener('click', () => {
        if (competingEngine()) return;
        UI.ensureCurrentView('Auto-Redeem setting');
        SETTINGS.setAuto(currentSlug, !SETTINGS.auto(currentSlug));
        UI.auto();
        if (SETTINGS.auto(currentSlug)) { if(pause(false)){attempted=null;startup();} }
        else APPCTL.stop(false);
      });

      $('#bsclip').addEventListener('click', () => {
        if (competingEngine()) return;
        UI.ensureCurrentView('clipboard setting');
        SETTINGS.setClipboard(currentSlug, !SETTINGS.clipboard(currentSlug));
        UI.clip();
      });

      $('#bsemail').addEventListener('focus', () => UI.ensureCurrentView('email setting'));
      $('#bsemail').addEventListener('change', e => {
        if (competingEngine()) return;
        UI.ensureCurrentView('email setting');
        SETTINGS.setEmail(currentSlug, e.target.value);
      });

      let stepAfter=0;
      $('#bsstep').addEventListener('click',e=>{
        if (!e.isTrusted||e.detail>1||performance.now()<stepAfter||APPCTL.busy||APPCTL.verifying||APPCTL.running||APPCTL.waking) return;
        stepAfter=performance.now()+900;
        UI.ensureCurrentView('redemption action');
        APPCTL.run(true,true);
      });
      $('#bsplay').addEventListener('click', e => {
        if (!e.isTrusted) return;
        if (timer) {APPCTL.stop(false);return;}
        UI.ensureCurrentView('redemption action');
        if (APPCTL.verifying) APPCTL.stopRequested=true;
        else if (APPCTL.waking||APPCTL.busy||APPCTL.running) APPCTL.stop(false);
        else if (e.isTrusted&&recoverySnapshot(currentSlug).blocked) APPCTL.verifyPending();
        else if (pause(false)) APPCTL.run(true);
      });

      $('#bsaside').addEventListener('click',e=>{if(e.isTrusted) APPCTL.setAside();});
      $('#bsflagverify').addEventListener('click',e=>{if(e.isTrusted) APPCTL.verifyPending(true);});
      $('#bscountq').addEventListener('click', e => { e.stopPropagation(); UI.togglePanel('queue'); });
      $('#bshidedup').addEventListener('change',e=>{
        if (!e.isTrusted) return;
        const slug=UI.viewSlug,hide=e.target.checked;
        if (!STORE.setBool(slug,'hideDuplicates',hide)||STORE.getBool(slug,'hideDuplicates',true)!==hide)
          UI.status('Filter preference could not be saved','pending');
        $('#bsdrawerlist').scrollTop=0;
        UI.counts();
      });
      $('#bscounth').addEventListener('click', e => { e.stopPropagation(); UI.togglePanel('history'); });
      $('#bstabredemptions').addEventListener('click', () => {
        UI.historyTab = 'redemptions';
        UI.historyReveal = null;
        UI.giftReveal = null;
        UI.renderPanel();
      });
      $('#bstabgifts').addEventListener('click', () => {
        UI.historyTab = 'gifts';
        UI.historyReveal = null;
        UI.giftReveal = null;
        UI.renderPanel();
      });
      $('#bsdrawercopy').addEventListener('click', () => UI.copyGiftCards());
      $('#bsdrawercsv').addEventListener('click', () => UI.exportGiftCardsCSV());
      $('#bsdrawerclear').addEventListener('click', () => {
        const type = $('#bsdrawerclear').dataset.clearType || $('#bsdrawer').dataset.type;
        UI.openClear(type);
      });
      $('#bsconfirmcancel').addEventListener('click', () => UI.closeClear());
      $('#bsconfirmok').addEventListener('click', () => UI.confirmClear());

      UI.docPanelHandler = event => {
        const drawer = $('#bsdrawer');
        const confirm = $('#bsconfirm');
        if (drawer && !drawer.hidden && !drawer.contains(event.target) && !$('#bscountq').contains(event.target) && !$('#bscounth').contains(event.target)) UI.closePanel();
        if (confirm && !confirm.hidden && !confirm.contains(event.target) && !$('#bsclearcache').contains(event.target)) UI.closeClear();
      };
      UI.keyPanelHandler = event => {
        if (event.key === 'Escape') {
          UI.closePanel();
          UI.closeClear();
        }
      };
      UI.resizePanelHandler = () => {
        const drawer = $('#bsdrawer');
        const confirm = $('#bsconfirm');
        if (drawer && !drawer.hidden) UI.placeFloat(drawer, true);
        if (confirm && !confirm.hidden) UI.placeFloat(confirm, false);
      };
      document.addEventListener('pointerdown', UI.docPanelHandler, true);
      document.addEventListener('keydown', UI.keyPanelHandler, true);
      window.addEventListener('resize', UI.resizePanelHandler);

      UI.renderAll();
    },

    renderSlugs() {
      SLUGS.touch(currentSlug);
      const select = $('#bsslugselect');
      if (!select) return;
      const slugs = SLUGS.load();
      if (!slugs.includes(UI.viewSlug)) UI.viewSlug = currentSlug;
      slugs.sort((a, b) => a === currentSlug ? -1 : b === currentSlug ? 1 : a.localeCompare(b));
      select.innerHTML = slugs.map(slug => `<option value="${esc(slug)}">${esc(slug)}${slug === currentSlug ? ' (current)' : ''}</option>`).join('');
      select.value = UI.viewSlug;
    },

    renderViewNote() {
      const el = $('#bsviewnote');
      if (!el) return;
      if (UI.viewSlug === currentSlug) {
        el.className = '';
        el.textContent = `Current promotion: ${currentSlug} • live actions and cache are aligned`;
      } else {
        el.className = 'cached';
        el.textContent = `Cached data only: ${UI.viewSlug} • live actions still target ${currentSlug}`;
      }
    },

    ensureCurrentView() {
      if (UI.viewSlug !== currentSlug) {
        UI.viewSlug = currentSlug;
        UI.historyReveal = null;
        UI.giftReveal = null;
        UI.closePanel();
        UI.closeClear();
      }
      UI.renderSlugs();
      UI.renderViewNote();
      UI.counts();
    },

    renderAll() {
      UI.renderSlugs();
      UI.renderViewNote();
      const email = $('#bsemail');
      if (email && document.activeElement !== email) email.value = SETTINGS.email(currentSlug);
      UI.auto();
      UI.clip();
      UI.play();
      UI.counts();
      const drawer = $('#bsdrawer');
      if (drawer && !drawer.hidden) UI.renderPanel();
    },

    auto() {
      const btn = $('#bsauto');
      if (!btn) return;
      const on = SETTINGS.auto(currentSlug);
      btn.textContent = `Auto-Redeem: ${on ? 'ON' : 'OFF'}`;
      btn.classList.toggle('on', on);
    },

    clip() {
      const btn = $('#bsclip');
      if (!btn) return;
      const on = SETTINGS.clipboard(currentSlug);
      btn.textContent = `Clipboard: ${on ? 'ON' : 'OFF'}`;
      btn.classList.toggle('on', on);
    },

    play() {
      const btn = $('#bsplay');
      if (!btn) return;
      btn.textContent = APPCTL.verifying ? 'Cancel verification' : (timer||APPCTL.busy||APPCTL.waking) ? (APPCTL.stopRequested?'Stopping…':'Ⅱ Pause / Stop') : recoverySnapshot(currentSlug).blocked ? 'Verify pending' : '▶ Start / Resume';
      btn.classList.toggle('running', APPCTL.running);
      const state=recoverySnapshot(currentSlug),idle=!APPCTL.waking&&!APPCTL.busy&&!APPCTL.verifying;
      $('#bsstep').disabled=!!timer||!idle||APPCTL.running;
      const aside=$('#bsaside'),verify=$('#bsflagverify');
      if (aside) { aside.hidden=!(idle&&(state.partial||state.target?.state==='pending')&&!DOM.done()); aside.textContent=state.partial?'Finish checked flag':'Set aside unknown item'; }
      if (verify) verify.hidden=!(idle&&!state.blocked&&state.flags?.some(r=>r.v154Flag.kind==='unknown'));

      // While live processing is active, cache browsing is intentionally locked to
      // currentSlug. This enforces the currentSlug/viewSlug invariant visually as
      // well as in storage logic and prevents confusing mid-run cache switching.
      const select = $('#bsslugselect');
      const clearCache = $('#bsclearcache');
      if (select) select.disabled = APPCTL.waking||APPCTL.busy||APPCTL.verifying;
      if (clearCache) clearCache.disabled = APPCTL.waking||APPCTL.busy||APPCTL.verifying;
    },

    status(message, kind = '') {
      const el = $('#bsstatus');
      if (!el) return;
      el.className = kind || '';
      el.textContent = message;
      badge(message,kind);
    },
    queueView(slug) {
      const all=QUEUE.load(slug),hide=STORE.getBool(slug,'hideDuplicates',true);
      // A manual exclusion shares the legacy duplicate state. Keep its evidence visible.
      const visibleRows=all.filter(row=>row?.state!=='duplicate'||row.v154Flag);
      return {all,hide,duplicates:all.length-visibleRows.length,rows:hide?visibleRows:all};
    },

    counts() {
      const slug = UI.viewSlug || currentSlug;
      const view=UI.queueView(slug),q=view.all.length;
      const h = HIST.load(slug).length;
      const qEl = $('#bscountq');
      const hEl = $('#bscounth');
      if (qEl) { const count=view.all.filter(flagged).length; qEl.textContent = `queue ${view.rows.length}/${q}${count?' · '+count+' flagged':''}`; qEl.title=`${view.rows.length} visible / ${q} total · capacity ${CFG.queueMax}`; }
      if (hEl) hEl.textContent = `history ${h}/${CFG.historyMax}`;
      const drawer = $('#bsdrawer');
      if (drawer && !drawer.hidden) UI.renderPanel();
    },

    placeFloat(el, withList = false) {
      if (!el || el.hidden) return;
      const host = $('#bsp');
      if (!host) return;
      const r = host.getBoundingClientRect();
      const gap = 6;
      const below = Math.max(0, innerHeight - r.bottom - gap - 8);
      const above = Math.max(0, r.top - gap - 8);
      const maxList = CFG.visibleDrawerRows * CFG.rowHeightPx;
      const desired = withList ? maxList + 96 : 170;
      const useAbove = below < Math.min(desired, above) && above > below;
      el.dataset.side = useAbove ? 'above' : 'below';
      if (withList) {
        const list = $('#bsdrawerlist');
        if (list) {
          const available = useAbove ? above : below;
          const chrome = 96;
          list.style.maxHeight = `${Math.max(CFG.rowHeightPx * 2, Math.min(maxList, available - chrome))}px`;
        }
      }
    },

    togglePanel(type) {
      UI.closeClear();
      const panel = $('#bsdrawer');
      if (!panel) return;
      if (!panel.hidden && panel.dataset.type === type) {
        UI.closePanel();
        return;
      }
      panel.dataset.type = type;
      panel.hidden = false;
      UI.renderPanel();
      UI.placeFloat(panel, true);
    },

    closePanel() {
      const panel = $('#bsdrawer');
      if (panel) {
        panel.hidden = true;
        delete panel.dataset.type;
        delete panel.dataset.side;
      }
      const list = $('#bsdrawerlist');
      if (list) list.style.maxHeight = '';
      UI.historyReveal = null;
      UI.giftReveal = null;
    },

    async copyGiftCards() {
      const slug = UI.viewSlug;
      const text = GIFTS.tsv(slug);
      if (!text) {
        UI.status(`No gift cards cached for ${slug}`, 'pending');
        return;
      }
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(text);
        } else {
          const temp = document.createElement('textarea');
          temp.value = text;
          temp.style.position = 'fixed';
          temp.style.opacity = '0';
          document.body.appendChild(temp);
          temp.select();
          document.execCommand('copy');
          temp.remove();
        }
        UI.status(`Copied ${GIFTS.load(slug).length} gift card${GIFTS.load(slug).length === 1 ? '' : 's'} as TSV`, 'ok');
      } catch (error) {
        UI.status(`Copy failed: ${error.message}`, 'error');
      }
    },

    exportGiftCardsCSV() {
      const slug = UI.viewSlug;
      const rows = GIFTS.load(slug);
      if (!rows.length) {
        UI.status(`No gift cards cached for ${slug}`, 'pending');
        return;
      }
      try {
        const blob = new Blob(['\uFEFF', GIFTS.csv(slug)], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const day = new Date().toISOString().slice(0, 10);
        a.href = url;
        a.download = `gift_cards_${slug}_${day}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        UI.status(`Exported ${rows.length} gift card${rows.length === 1 ? '' : 's'} as CSV`, 'ok');
      } catch (error) {
        UI.status(`CSV export failed: ${error.message}`, 'error');
      }
    },

    renderPanel() {
      const panel = $('#bsdrawer');
      const list = $('#bsdrawerlist');
      const title = $('#bsdrawertitle');
      const count = $('#bsdrawercount');
      const tabs = $('#bsdrawertabs');
      const redTab = $('#bstabredemptions');
      const giftTab = $('#bstabgifts');
      const actions = $('#bsdraweractions');
      const copy = $('#bsdrawercopy');
      const csv = $('#bsdrawercsv');
      const clear = $('#bsdrawerclear');
      if (!panel || panel.hidden || !list) return;
      const slug = UI.viewSlug;
      const type = panel.dataset.type;
      $('#bsfilter').hidden=type!=='queue';

      if (type === 'history') {
        tabs.hidden = false;
        redTab.classList.toggle('active', UI.historyTab === 'redemptions');
        giftTab.classList.toggle('active', UI.historyTab === 'gifts');

        if (UI.historyTab === 'gifts') {
          const rows = GIFTS.load(slug).slice().reverse();
          title.textContent = `Gift Cards — ${slug}`;
          count.textContent = `${rows.length}/${CFG.giftCardMax}`;
          actions.classList.add('gifts');
          copy.hidden = false;
          csv.hidden = false;
          clear.textContent = 'Clear Gift Cards';
          clear.dataset.clearType = 'giftcards';

          if (!rows.length) {
            list.innerHTML = '<div id="bsdrawerempty">No cached gift cards</div>';
            UI.placeFloat(panel, true);
            return;
          }

          list.innerHTML = rows.map((row, i) => {
            const id = `${slug}:${row.key || row.ts || i}`;
            const revealed = UI.giftReveal === id;
            const number = norm(row.gcNumber);
            const pin = norm(row.gcPin);
            const last4 = number.slice(-4) || '----';
            const value = norm(row.valueRecent) || '0.00';
            const merchant = norm(row.cardMerchant) || 'Gift Card';
            const display = revealed
              ? `${esc(merchant)} • $${esc(value)} • ${esc(number)} • PIN ${esc(pin)}`
              : `${esc(merchant)} • $${esc(value)} • •••• ${esc(last4)}`;
            const when = row.ts ? new Date(row.ts).toLocaleString() : '';
            const titleText = revealed ? 'Click to hide gift-card credentials' : 'Click to reveal gift-card credentials';
            return `<div class="bsdraweritem clickable" data-gift-id="${esc(id)}" title="${esc(titleText)}"><span class="bsdot s-complete">●</span><span class="code">${display}</span><span class="meta">${esc(when)}</span></div>`;
          }).join('');

          $$('.bsdraweritem[data-gift-id]', list).forEach(el => el.addEventListener('click', () => {
            UI.giftReveal = UI.giftReveal === el.dataset.giftId ? null : el.dataset.giftId;
            UI.renderPanel();
          }));
        } else {
          const rows = HIST.load(slug).slice().reverse();
          title.textContent = `Redemption Codes — ${slug}`;
          count.textContent = `${rows.length}/${CFG.historyMax}`;
          actions.classList.remove('gifts');
          copy.hidden = true;
          csv.hidden = true;
          clear.textContent = 'Clear Redemption Codes';
          clear.dataset.clearType = 'history';
          if (!rows.length) {
            list.innerHTML = '<div id="bsdrawerempty">No cached redemption history</div>';
            UI.placeFloat(panel, true);
            return;
          }
          list.innerHTML = rows.map((row, i) => {
            const id = `${slug}:${row.h || row.ts || i}`;
            const canReveal = /^\d{30}$/.test(String(row.code || ''));
            const revealed = UI.historyReveal === id;
            const display = revealed && canReveal ? row.code : `•••• ${esc(row.last4 || String(row.code || '').slice(-4) || '----')}`;
            const when = row.ts ? new Date(row.ts).toLocaleString() : '';
            return `<div class="bsdraweritem ${canReveal ? 'clickable' : ''}" data-history-id="${esc(id)}" data-can-reveal="${canReveal ? '1' : '0'}" title="${canReveal ? 'Click to show/hide full code' : 'Full code unavailable for this legacy history entry'}"><span class="bsdot s-complete">●</span><span class="code">${display}</span><span class="meta">${esc(when)}</span></div>`;
          }).join('');
          $$('.bsdraweritem[data-history-id]', list).forEach(el => el.addEventListener('click', () => {
            if (el.dataset.canReveal !== '1') {
              UI.status('Full code unavailable for this legacy history entry', 'pending');
              return;
            }
            UI.historyReveal = UI.historyReveal === el.dataset.historyId ? null : el.dataset.historyId;
            UI.renderPanel();
          }));
        }
      } else {
        const {all,hide,duplicates,rows}=UI.queueView(slug);
        $('#bshidedup').checked=hide;
        $('#bsfiltertext').textContent='Hide duplicates ('+duplicates+')';
        const labels = { queued: 'queued', processing: 'processing', pending: 'pending', complete: 'complete', duplicate: 'duplicate', error: 'error' };
        tabs.hidden = true;
        actions.classList.remove('gifts');
        copy.hidden = true;
        csv.hidden = true;
        title.textContent = `Queue — ${slug}`;
        count.textContent = `${rows.length} visible / ${all.length} total`;
        clear.textContent = 'Clear Queue';
        clear.dataset.clearType = 'queue';
        if (!rows.length) {
          list.innerHTML = '<div id="bsdrawerempty">'+(all.length?'All duplicate rows hidden':'Queue empty')+'</div>';
          UI.placeFloat(panel, true);
          return;
        }
        list.innerHTML = rows.map(row => `<div class="bsdraweritem" title="${esc(row.note || '')}"><span class="bsdot s-${esc(row.state)}">●</span><span class="code">${esc(row.code || '')}</span><span class="meta">${esc(flagged(row)?(row.v154Flag.kind==='unknown'?'set aside':'flagged'):(labels[row.state] || row.state || ''))}</span></div>`).join('');
      }
      UI.placeFloat(panel, true);
    },

    openClear(type) {
      UI.closePanel();
      const panel = $('#bsconfirm');
      if (!panel) return;
      const slug = UI.viewSlug;
      panel.dataset.type = type;
      panel.dataset.slug = slug;
      const title = $('#bsconfirmtitle');
      const msg = $('#bsconfirmmsg');
      const ok = $('#bsconfirmok');
      if (type === 'history') {
        title.textContent = `Clear history for ${slug}?`;
        msg.textContent = 'This permanently removes cached redemption-history records for the selected promotion.';
        ok.textContent = 'Clear History';
      } else if (type === 'queue') {
        title.textContent = `Clear queue for ${slug}?`;
        msg.textContent = 'This removes all queue records, including hidden duplicates for the selected promotion.';
        ok.textContent = 'Clear Queue';
      } else if (type === 'giftcards') {
        title.textContent = `Clear gift cards for ${slug}?`;
        msg.textContent = 'This permanently removes cached gift-card numbers and PINs for the selected promotion.';
        ok.textContent = 'Clear Gift Cards';
      } else {
        title.textContent = `Clear all cache for ${slug}?`;
        msg.textContent = 'This removes queue, redemption history, gift cards, pending state, email, clipboard preference, Auto-Redeem preference, and lock state for the selected promotion.';
        ok.textContent = 'Clear Cache';
      }
      panel.hidden = false;
      UI.placeFloat(panel, false);
      ok.focus();
    },

    closeClear() {
      const panel = $('#bsconfirm');
      if (!panel) return;
      panel.hidden = true;
      delete panel.dataset.type;
      delete panel.dataset.slug;
      delete panel.dataset.side;
    },

    confirmClear() {
      const panel = $('#bsconfirm');
      if (!panel || panel.hidden) return;
      const type = panel.dataset.type;
      const slug = panel.dataset.slug;
      if (!PAGE.slugOK(slug)) return UI.closeClear();
      const state=recoverySnapshot(slug);
      if (competingEngine()||state.flags?.length||state.blocked||state.active||state.held||state.rows?.some(row=>row.state==='processing')||STORE.getText(slug,'lock')||APPCTL.waking||APPCTL.busy||APPCTL.verifying||APPCTL.running) {
        UI.closeClear();
        UI.status('Clear blocked: preserve unresolved transaction evidence','pending');
        return;
      }

      if (type === 'history') HIST.clear(slug);
      else if (type === 'giftcards') GIFTS.clear(slug);
      else if (type === 'queue') QUEUE.clear(slug);
      else {
        // If the current promotion is actively running, clearing its cache mid-run
        // would break state invariants. Stop first, then clear.
        if (slug === currentSlug && APPCTL.running) APPCTL.stop(false);
        STORE.clearSlug(slug);
        if (slug !== currentSlug) {
          SLUGS.remove(slug);
          UI.viewSlug = currentSlug;
        } else {
          SLUGS.touch(currentSlug);
        }
      }

      UI.closeClear();
      UI.renderAll();
      UI.status(`Cleared ${type === 'all' ? 'cache' : type} for ${slug}`, 'ok');
    }
  };

  // ---------------------------------------------------------------------------
  // Clipboard import is opt-in and always seeds the CURRENT promotion queue.
  // Browsers may reject readText() unless the bookmarklet invocation counts as a
  // user gesture; failure is non-fatal and does not interrupt manual operation.
  // ---------------------------------------------------------------------------
  const CLIP = {
    async importOnce() {
      if (competingEngine()||!SETTINGS.clipboard(currentSlug)) return;
      if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') return;
      try {
        const text = await navigator.clipboard.readText();
        if (competingEngine()||APPCTL.stopRequested||PAGE.slug()!==currentSlug||!extractBarcode(text)) return;
        UI.ensureCurrentView();
        const result = await QUEUE.addCodes(currentSlug, text,true);
        if (result.queued || result.duplicates) UI.status(`Clipboard: ${result.queued} queued${result.duplicates ? ` • ${result.duplicates} duplicate` : ''}`, result.duplicates ? 'pending' : 'ok');
      } catch (_) {
        // Clipboard permission failures are expected on some browser/page states.
      }
    }
  };

  // ---------------------------------------------------------------------------
  // Workflow helper. v8 waited on a changing active-step signature after clicks;
  // this avoids racing the site's dynamic wizard with a fixed delay.
  // ---------------------------------------------------------------------------
  async function waitForActionChange(preSignature) {
    const start = Date.now();
    while (APPCTL.running && Date.now() - start < CFG.actionTimeoutMs) {
      if (CAP.challengeVisible()) return 'captcha';
      if (DOM.errorText()) return 'error';
      if (DOM.signature() !== preSignature) return 'change';
      await sleep(CFG.pollMs);
    }
    return 'timeout';
  }

  // Claim Another is a transaction boundary. The old success DOM can remain alive
  // briefly while navigation starts, so never let the queue select another item
  // until the success page is gone and the redemption-entry fingerprint is ready.
  // Observe a real reversible pre-final transition: the same Next control
  // becomes unavailable and then ready again, without a different wizard stage.
  // No plain timeout, arbitrary merchant message, or final click qualifies.
  async function waitForBoundNext(next,binding) {
    const start=Date.now();
    let unavailable=false;
    while (APPCTL.running&&!APPCTL.stopRequested&&ownsLegacy(currentSlug)&&Date.now()-start<CFG.actionTimeoutMs) {
      if (!recoveryIdentity(binding,true)) return 'identity';
      if (CAP.challengeVisible()) return 'captcha';
      if (DOM.errorText()) return 'error';
      if (DOM.email()||DOM.submit()) return 'change';
      if (DOM.next()!==next) return 'identity';
      if (!actionable(next)) unavailable=true;
      else if (unavailable) return 'ready-again';
      await sleep(CFG.pollMs);
    }
    return 'timeout';
  }

  async function waitForEligibleEntry() {
    const start=Date.now();
    while (APPCTL.running&&!APPCTL.stopRequested&&ownsLegacy(currentSlug)&&Date.now()-start<CFG.actionTimeoutMs) {
      if (CAP.challengeVisible()||rateRestriction(DOM.errorText())) return false;
      if (recoveryEntry(QUEUE.next(currentSlug))) return true;
      await sleep(CFG.pollMs);
    }
    return false;
  }

  async function waitForFreshRedemptionPage() {
    const start = Date.now();
    while (!APPCTL.stopRequested && Date.now() - start < CFG.actionTimeoutMs) {
      if (!DOM.done() && PAGE.redemptionFingerprintOK()) return true;
      await sleep(CFG.pollMs);
    }
    return !DOM.done() && PAGE.redemptionFingerprintOK();
  }

  // ---------------------------------------------------------------------------
  // Application controller.
  // ---------------------------------------------------------------------------
  // Only confirmation capture and existing cached-success repair use strict
  // snapshots/readback. Ordinary v15 queue/settings storage is unchanged.
  function readyEntryPage() {
    if (competingEngine()||DOM.done()||DOM.errorText()||CAP.challengeVisible()||
        document.visibilityState!=='visible'||window.top!==window||location.protocol!=='https:'||
        PAGE.slug()!==currentSlug||!PAGE.redemptionFingerprintOK()) return false;
    const root=PAGE.root(),form=PAGE.form(),step=DOM.activeStep();
    return !!(root&&form&&step&&form.contains(step)&&successVisible(step)&&
      $$('.bcr-redemption').length===1&&$$('form#new_workflow_data',root).length===1&&
      $$('.wizard-serial-number',form).length===1&&$$('.step_active',form).length===1&&
      !DOM.email()&&!DOM.submit()&&(DOM.greeting()&&successVisible(DOM.greeting())||
        DOM.codeInput()&&successVisible(DOM.codeInput())&&editable(DOM.codeInput())&&DOM.codeInput().value===''));
  }

  function recoveryEntry(item,retained=false) {
    if (!item||competingEngine()||DOM.done()||DOM.errorText()||CAP.challengeVisible()||document.visibilityState!=='visible') return null;
    const root=PAGE.root(),form=PAGE.form(),serial=PAGE.serial(),step=DOM.activeStep();
    if (!root||!form||!serial||!step||!successVisible(step)||!form.contains(step)||!step.contains(serial)||
        $$('.bcr-redemption').length!==1||$$('form#new_workflow_data',root).length!==1||
        $$('.wizard-serial-number',form).length!==1||$$('.step_active',form).length!==1||
        !(serial instanceof HTMLInputElement)||!successVisible(serial)||!((editable(serial)&&!serial.matches(":disabled"))||(retained&&serial.disabled&&!serial.readOnly&&serial.type==='text'))||serial.value!==(retained?item.code:'')||
        DOM.email()||DOM.submit()||DOM.greeting()||DOM.codeInput()!==serial) return null;
    return {root,form,serial,step,url:location.href,id:item.id,code:item.code,bound:retained};
  }

  // Exact read-only evidence permits only a classified non-submitting control.
  function stepContext() {
    return window.top===window&&location.protocol==='https:'&&document.visibilityState==='visible'&&
      ['getmybonus.ca','cardreward.ca','prepaidrewards.ca','bonusrewards.ca','cardbonuses.com'].includes(location.host)&&
      location.pathname.split('/')[1]===currentSlug&&PAGE.slug()===currentSlug&&
      !competingEngine()&&!CAP.challengeVisible()&&!DOM.errorText()&&!DOM.done();
  }
  function stepButton(el,label) {
    const step=DOM.activeStep();
    return stepContext()&&step&&step.contains(el)&&el?.type==='button'&&el.form===PAGE.form()&&
      !el.matches(':disabled')&&enabled(el)&&successVisible(el)&&!DOM.email()&&!DOM.submit()&&!DOM.terms()&&
      !step.querySelector('input[type=checkbox],input[type=email],input[type=submit],button[type=submit],[name=commit]')&&
      DOM.controls(step).filter(c=>successVisible(c)&&upper(c.value||c.textContent)===label).length===1&&
      upper(el.value||el.textContent)===label;
  }
  const stepSent=new WeakMap();
  function stepStatus(sent) {
    UI.status(sent?'Next Step completed — awaiting merchant response':'Step changed or unavailable — queue preserved','pending');
  }
  function entryReason() {
    if (CAP.challengeVisible()) return 'Waiting for manual verification';
    if (DOM.errorText()) return 'Merchant error — check the page';
    if (PAGE.form()&&$$('.step_active',PAGE.form()).length>1) return 'Multiple active steps detected';
    if (DOM.email()||DOM.terms()||DOM.submit()) return 'Review and complete this step manually — no submission';
    if (DOM.next()&&!enabled(DOM.next())&&PAGE.serial()?.value) return 'Waiting for merchant Next to become enabled';
    return '';
  }
  async function waitAfterChallenge(binding,item) {
    const snap=recoverySnapshot(currentSlug);
    const valid=()=>APPCTL.running&&!APPCTL.stopRequested&&ownsLegacy(currentSlug)&&
      !snap.blocked&&snap.active?.id===item.id&&snap.active.phase==='processing'&&
      snap.active.code===item.code&&unchangedRecovery(currentSlug,snap)&&recoveryIdentity(binding)&&!DOM.errorText();
    UI.status('Waiting for manual verification','pending');
    const until=Date.now()+CFG.captchaTimeoutMs;
    while (valid()&&Date.now()<until) {
      if (!CAP.challengeVisible()&&stepContext()&&(!binding.bound||retainedEntry(item)?.serial===binding.serial)) return true;
      await sleep(CFG.pollMs);
    }
    UI.status(entryReason()||'Entry changed or paused — review before resuming','pending');
    return false;
  }
  // A populated field is not authority by itself. Only an exact, recognized,
  // enabled pre-final Next with a checked existing lineage can be reviewed.
  function retainedEntry(item) {
    if (!item||!/^\d{30}$/.test(item.code)||window.top!==window||location.protocol!=='https:'||PAGE.slug()!==currentSlug) return null;
    const b=recoveryEntry(item,true);
    if (!b) return null;
    const controls=DOM.controls(b.step).filter(successVisible);
    const nexts=controls.filter(el=>upper(el.value||el.textContent)==='NEXT');
    if (nexts.length!==1||!stepButton(nexts[0],'NEXT')||DOM.next()!==nexts[0]||
        controls.some(el=>el.name==='commit'||upper(el.value||el.textContent)==='SHOW & EMAIL CODE')) return null;
    return {...b,next:nexts[0],retained:true};
  }

  function retainedReady(b) {
    const now=retainedEntry(b);
    return !!(now&&now.root===b.root&&now.form===b.form&&now.step===b.step&&now.serial===b.serial&&now.next===b.next&&now.url===b.url);
  }

  function retainedLineage(state,item) {
    if (!item||state.blocked||item.submitted!=null||item.v154Retry||item.v154Flag||
        state.rows.filter(r=>r.code===item.code&&r.state!=='duplicate').length!==1) return false;
    if (item.state==='processing') return state.active?.phase==='processing'&&state.active.id===item.id&&state.active.code===item.code;
    return item.state==='queued'&&!state.active&&item.note===RESTRICTION_HOLD;
  }

  function retainedStopReason(state,item) {
    if (CAP.challengeVisible()) return 'Complete the merchant challenge manually; queue preserved';
    if (DOM.errorText()) return 'Merchant error or restriction remains; queue preserved';
    if (!item) return 'No exact eligible queue item; queue preserved';
    if (item.v154Retry) return 'Retry budget already consumed — use a genuine fresh entry to flag this item without retry';
    if (!retainedLineage(state,item)) return 'Populated entry lacks verified pre-submit lineage — return to a genuine fresh entry; do not clear queue/cache';
    const serial=PAGE.serial();
    if (serial&&successVisible(serial)&&serial.value!==item.code) return 'Visible barcode does not match the intended item — queue preserved';
    return entryReason()||'No unique eligible barcode and Next control — queue preserved';
  }

  // Only the same bound field in Walmart's preceding panel may become invisible.
  function walmartEmail(b,step) {
    return currentSlug==='CA1226VANW'&&location.host==='getmybonus.ca'&&
      location.pathname==='/'+currentSlug&&b.nextSent&&b.bound&&b.serial.disabled&&
      b.step.matches('.step[data-step="3"]:not(.step_active)')&&b.step.contains(b.serial)&&
      b.step.closest('form')===b.form&&b.serial.form===b.form&&b.serial.value===b.code&&
      step?.matches('.step_active[data-step="4"]')&&step.parentElement===b.step.parentElement&&
      b.form.action===location.origin+'/'+currentSlug&&!!DOM.email();
  }

  function automaticNext(s) {
    if (!automated()||!stepContext()||s.held||s.active?.phase!=='processing') return null;
    const item=s.rows?.find(r=>r.id===s.active.id);
    return item?.state==='processing'&&retainedLineage(s,item)?retainedEntry(item):null;
  }

  function recoveryIdentity(binding,exact=false) {
    if (!binding) return true;
    const {root,form,serial,url,code}=binding;
    const step=DOM.activeStep();
    if (competingEngine()||APPCTL.stopRequested||document.visibilityState!=='visible'||location.href!==url||
        PAGE.slug()!==currentSlug||PAGE.root()!==root||PAGE.form()!==form||PAGE.serial()!==serial||
        $$('.bcr-redemption').length!==1||$$('form#new_workflow_data',root).length!==1||
        $$('.wizard-serial-number',form).length!==1||$$('.step_active',form).length!==1||
        !step||!form.contains(step)||!successVisible(step)||(!successVisible(serial)&&!walmartEmail(binding,step))||DOM.done()||
        (!(binding.nextSent&&DOM.email())&&(!step.contains(serial)||DOM.codeInput()!==serial))) return false;
    if (binding.bound||exact) return binding.bound&&serial.value===code;
    return serial.value===''&&editable(serial)&&DOM.codeInput()===serial&&DOM.activeStep()?.contains(serial)&&!DOM.email()&&!DOM.submit()&&!DOM.greeting();
  }

  // Success-only selection. Do not widen retry, set-aside or submission eligibility.
  function successTarget(s,code) {
    if (!s.raw||!s.rows||s.partial) return null;
    const linked=s.rows.filter(r=>r.code===code&&(r.state!=='duplicate'||r.v154Flag));
    if (linked.length!==1||linked[0].v154Flag) return null;
    const row=linked[0];
    if (row.state==='pending') return s.target===row?row:null;
    if (s.blocked) return null;
    if (row.state==='complete') return !s.active?row:null;
    return row.state==='processing'&&row.submitted==null&&s.active?.phase==='processing'&&
      s.active.id===row.id&&s.active.code===row.code?row:null;
  }

  async function persistCapture(card,item,contextValid,cachedOnly=false,explicitRecovery=false) {
    const fail=reason=>({ok:false,reason});
    const slug=currentSlug,code=card.sourceRedemptionCode;
    const names=['giftcards','history','queue','active'];
    try {
      if (!GIFTS.valid(card)||!/^\d{30}$/.test(code)||(item&&item.code!==code)) return fail('Result identity mismatch');
      const raw=Object.fromEntries(names.map(name=>[name,localStorage.getItem(keyFor(slug,name))]));
      const rows=(name,max)=>{
        const value=raw[name]===null?[]:JSON.parse(raw[name]);
        if (!Array.isArray(value)||value.length>max||value.some(row=>!row||typeof row!=='object'||Array.isArray(row))) throw Error('invalid-cache');
        return value;
      };
      const gifts=rows('giftcards',CFG.giftCardMax),history=rows('history',CFG.historyMax),queue=rows('queue',CFG.queueMax);
      const active=JSON.parse(raw.active||'null');
      if (active!==null&&(!active||typeof active!=='object'||Array.isArray(active)||!['submitted','processing'].includes(active.phase))) return fail('Invalid active record');
      const targets=queue.filter(row=>row.code===code&&(row.state!=='duplicate'||flagged(row)));
      if (targets.some(flagged)&&(!explicitRecovery||targets.some(r=>flagged(r)&&r.v154Flag.kind!=='unknown'))) return fail('Flagged item requires explicit verification');
      if (targets.length>1) return fail('Queue conflict');
      const target=targets[0]||null;
      if ((target&&(!target.id||queue.filter(row=>row.id===target.id).length!==1))||
          (item&&(!target||target.id!==item.id))||
          (active&&(!target||active.schema||active.id!==target.id||active.code!==code))||
          queue.some(row=>row!==target&&['pending','processing'].includes(row.state))) return fail('Queue identity mismatch');
      const k=GIFTS.dedupeKey(card),sameGift=gifts.filter(row=>GIFTS.dedupeKey(row)===k),
        sameSource=gifts.filter(row=>row.sourceRedemptionCode===code);
      if (sameGift.length>1||sameSource.length>1||
          gifts.some(row=>row.key===k&&GIFTS.dedupeKey(row)!==k)||
          sameGift.some(row=>!GIFTS.valid(row)||row.sourceRedemptionCode!==code||row.slug!==slug||
            (row.key&&row.key!==k)||upper(row.cardMerchant)!==upper(card.cardMerchant)||row.valueRecent!==card.valueRecent)||
          sameSource.some(row=>GIFTS.dedupeKey(row)!==k)) return fail('Reward linkage conflict');
      const hash=await HIST.hash(code);
      const fallback=HIST.fallback(code);
      const matched=history.filter(row=>row.code===code||row.h===hash||row.h===fallback);
      if (matched.length>1||matched.some(row=>row.giftKey!==k||(row.code&&row.code!==code)||(row.h&&row.h!==hash&&row.h!==fallback))||
          history.some(row=>row.giftKey===k&&!matched.includes(row))) return fail('History linkage conflict');
      if ((cachedOnly||target?.state==='complete')&&(!sameGift.length||!matched.length)) return fail('Incomplete cached capture');
      if ((!sameGift.length&&gifts.length>=CFG.giftCardMax)||(!matched.length&&history.length>=CFG.historyMax)) return fail('Cache capacity reached');
      const current=()=>!APPCTL.stopRequested&&PAGE.slug()===slug&&ownsLegacy(slug)&&
        contextValid()&&names.every(name=>localStorage.getItem(keyFor(slug,name))===raw[name]);
      const write=(name,value)=>{
        if (!current()) throw Error('context-changed');
        const key=keyFor(slug,name),next=value===null?null:JSON.stringify(value);
        if (next===null) localStorage.removeItem(key); else localStorage.setItem(key,next);
        if (localStorage.getItem(key)!==next) throw Error('readback-failed');
        raw[name]=next;
      };
      if (!current()) return fail('Capture context changed');
      const ts=Date.now();
      const reward=sameGift[0]||{key:k,cardMerchant:norm(card.cardMerchant),valueRecent:String(card.valueRecent),
        gcNumber:norm(card.gcNumber),gcPin:norm(card.gcPin),sourceRedemptionCode:code,slug,ts};
      if (!sameGift.length) write('giftcards',[...gifts,reward]);
      if (!matched.length) write('history',[...history,{h:hash,code,last4:code.slice(-4),ts,giftKey:k}]);
      if (target&&(target.state!=='complete'||(explicitRecovery&&target.note!==RECOVERY_VERIFIED))) write('queue',queue.map(row=>row===target?
        {...row,state:'complete',note:explicitRecovery?RECOVERY_VERIFIED:'Confirmed redemption success + gift card captured',updated:ts}:row));
      if (active) write('active',null);
      if (!current()) return fail('Capture persistence uncertain');
      return {ok:true,card,successCode:code,giftResult:{ok:true,added:!sameGift.length,row:reward},target,reconciled:!!target};
    } catch (_) { return fail('Capture persistence uncertain'); }
  }

  const APPCTL = {
    running: false,
    stopRequested: false,
    verifying: false,
    busy: false,
    waking: false,

    // Explicit capture-only verification; never navigates or starts a queue.
    async verifyPending(fromFlag=false) {
      if (competingEngine()||APPCTL.waking||APPCTL.busy||APPCTL.running||APPCTL.verifying) return;
      const slug=currentSlug,initial=recoverySnapshot(slug);
      let target=initial.target;
      const refuse=()=>UI.status('Pending outcome unresolved — preserve queue; check merchant confirmation, email or support. No retry.','pending');
      if (fromFlag&&initial.blocked) return refuse();
      if (fromFlag&&!initial.blocked) {
        const scraped=DOM.done()?DOM.successGiftCard():null;
        const candidates=initial.flags.filter(r=>r.v154Flag.kind==='unknown'&&(scraped?.ok?scraped.card.sourceRedemptionCode===r.code:GIFTS.load(slug).some(g=>g.sourceRedemptionCode===r.code&&GIFTS.valid(g))));
        target=candidates.length===1?candidates[0]:null;
      }
      if (!target||window.top!==window||location.protocol!=='https:'||document.visibilityState!=='visible'||!navigator.locks) return refuse();
      const url=location.href,visibleSuccess=DOM.done(),root=visibleSuccess?PAGE.successRoot():PAGE.form();
      const scraped=visibleSuccess?DOM.successGiftCard():null;
      if (visibleSuccess&&(!scraped?.ok||scraped.card.sourceRedemptionCode!==target.code)) return refuse();
      const cached=visibleSuccess?[]:GIFTS.load(slug).filter(row=>row?.sourceRedemptionCode===target.code&&GIFTS.valid(row));
      const card=visibleSuccess?scraped.card:cached.length===1?cached[0]:null;
      if (!card||!root||(!visibleSuccess&&(!PAGE.redemptionFingerprintOK()||DOM.errorText()||CAP.challengeVisible()))) return refuse();
      const fingerprint=JSON.stringify(card);
      if (!confirm('Verify exact linked reward for pending item …'+target.code.slice(-4)+'? This only records verified success; no redemption or queue advance.')) return;
      APPCTL.verifying=true; APPCTL.stopRequested=false; UI.play();
      let acquired=false;
      try {
        await navigator.locks.request(SHARED_LOCK,{mode:'exclusive',ifAvailable:true},async lock=>{
          if (!lock||competingEngine()||localStorage.getItem(keyFor(slug,'lock'))!==null||!unchangedRecovery(slug,initial)) return refuse();
          const valid=()=>{
            if (competingEngine()||APPCTL.stopRequested||CAP.challengeVisible()||document.visibilityState!=='visible'||location.href!==url||PAGE.slug()!==slug) return false;
            if (visibleSuccess) {
              const now=DOM.successGiftCard();
              return PAGE.successRoot()===root&&now.ok&&JSON.stringify(now.card)===fingerprint;
            }
            return PAGE.form()===root&&PAGE.redemptionFingerprintOK()&&!DOM.done()&&!DOM.errorText()&&!CAP.challengeVisible();
          };
          if (!valid()||!LOCK.acquire(slug)) return refuse();
          acquired=true;
          if (!unchangedRecovery(slug,initial)||!valid()) return refuse();
          const result=await persistCapture(card,target,valid,!visibleSuccess,true);
          if (!result.ok) return refuse();
          UI.status('Exact reward verified. Queue preserved — use Start / Resume only when ready.','ok');
        });
      } catch (_) { refuse(); }
      finally {
        if (acquired) LOCK.release(slug);
        APPCTL.verifying=false; UI.play(); UI.counts();
      }
    },

    async setAside() {
      if (APPCTL.waking||APPCTL.busy||APPCTL.running||APPCTL.verifying||!navigator.locks||!readyEntryPage()) {
        UI.status('Set aside requires a ready welcome/code-entry page and exclusive ownership','pending'); return;
      }
      const slug=currentSlug,initial=recoverySnapshot(slug),target=initial.partial||initial.target;
      if (!target||(target.state!=='pending'&&!initial.partial)) { UI.status('No unique unresolved item to set aside','pending');return; }
      // Do not conceal existing exact or partial capture evidence.
      if (!initial.partial&&(GIFTS.load(slug).some(r=>r.sourceRedemptionCode===target.code)||await HIST.has(slug,target.code))) {
        UI.status('Linked evidence exists — use Verify pending or merchant confirmation','pending');return;
      }
      if (!readyEntryPage()||!unchangedRecovery(slug,initial)) return;
      const root=PAGE.root(),form=PAGE.form(),step=DOM.activeStep(),url=location.href;
      const kind=initial.partial?target.v154Flag.kind:'unknown';
      if (!confirm(initial.partial?'Finish recording the existing flag for item …'+target.code.slice(-4)+'? Exact evidence remains retained; no merchant action.':'Set aside item …'+target.code.slice(-4)+'? Outcome remains UNKNOWN. Its exact evidence is retained and it cannot be selected or reimported. No claim will be sent. Continue other items separately when ready.')) return;
      APPCTL.verifying=true;APPCTL.stopRequested=false;UI.play();
      let acquired=false;
      const valid=()=>!APPCTL.stopRequested&&readyEntryPage()&&PAGE.root()===root&&PAGE.form()===form&&DOM.activeStep()===step&&location.href===url;
      try {
        await navigator.locks.request(SHARED_LOCK,{mode:'exclusive',ifAvailable:true},async lock=>{
          if (!lock||!valid()||!unchangedRecovery(slug,initial)||localStorage.getItem(keyFor(slug,'lock'))!==null||!LOCK.acquire(slug)) return;
          acquired=true;
          if (!valid()||!unchangedRecovery(slug,initial)||!flagItem(target,kind,valid)) {
            UI.status('Set aside not fully verified — queue halted; preserve evidence','pending');return;
          }
          UI.status((kind==='unknown'?'Unknown item set aside':'Item flag verified')+'; evidence retained. Select Start / Resume on a ready entry page.','pending');
        });
      } catch (_) { UI.status('Set aside interrupted — evidence preserved','pending'); }
      finally { if (acquired) LOCK.release(slug);APPCTL.verifying=false;UI.play();UI.counts(); }
    },

    async invoke() { startup(); },

    async prepareItem(binding=null) {
      const slug=currentSlug,initial=recoverySnapshot(slug);
      if (initial.blocked||initial.active||!initial.raw||APPCTL.stopRequested||!ownsLegacy(slug)||!recoveryIdentity(binding)) {
        UI.status('Pending verification — queue halted','pending'); return null;
      }
      try {
        const gifts=initial.raw.giftcards===null?[]:JSON.parse(initial.raw.giftcards);
        const history=initial.raw.history===null?[]:JSON.parse(initial.raw.history);
        if (!Array.isArray(gifts)||!Array.isArray(history)||initial.rows.some(row=>row.state==='queued'&&gifts.some(gift=>gift?.sourceRedemptionCode===row.code))) return null;
        const rows=initial.rows.map(row=>({...row}));
        for (const row of rows) {
          if (row.state==='queued'&&await HIST.has(slug,row.code)) {
            row.state='duplicate'; row.note='Already in redemption history'; row.updated=Date.now();
          }
        }
        const item=rows.find(row=>row.state==='queued');
        if (item&&(item.v154Retry===1||rows.filter(row=>row.code===item.code&&row.state!=='duplicate').length!==1)) return null;
        if (binding&&(!item||item.id!==binding.id||item.code!==binding.code)) return null;
        const current=()=>!APPCTL.stopRequested&&ownsLegacy(slug)&&PAGE.slug()===slug&&recoveryIdentity(binding)&&unchangedRecovery(slug,initial);
        const write=(name,value)=>{
          if (!current()) throw Error('context changed');
          const key=keyFor(slug,name),next=JSON.stringify(value);
          localStorage.setItem(key,next);
          if (localStorage.getItem(key)!==next) throw Error('readback failed');
          initial.raw[name]=next;
        };
        if (item) { item.state='processing'; item.updated=Date.now(); if (item.note!==RESTRICTION_HOLD) item.note=''; }
        if (JSON.stringify(rows)!==JSON.stringify(initial.rows)) write('queue',rows);
        if (!item) return null;
        write('active',{id:item.id,code:item.code,phase:'processing',ts:Date.now()});
        return current()?item:null;
      } catch (_) { UI.status('Queue preparation uncertain — stopped','pending'); return null; }
    },

    async captureSuccess(item = null) {
      // Re-read durable intent even when called directly from the submission loop.
      const state=recoverySnapshot(currentSlug),scraped=DOM.successGiftCard();
      const target=scraped.ok&&successTarget(state,scraped.card.sourceRedemptionCode);
      const match=target&&
        (!item||(item.id===target.id&&item.code===target.code));

      const allowed=()=>!competingEngine()&&!CAP.challengeVisible()&&!DOM.errorText()&&
        document.visibilityState==='visible'&&window.top===window&&location.protocol==='https:'&&
        ['getmybonus.ca','cardreward.ca','prepaidrewards.ca','bonusrewards.ca','cardbonuses.com'].includes(location.host)&&
        location.pathname.split('/')[1]===currentSlug&&PAGE.slug()===currentSlug&&DOM.done()&&
        $$('.confirmation-block').filter(successVisible).length===1;
      if (!allowed()||!match) {
        UI.status(scraped.ok?'Eligible Card mismatch or unresolved item — queue preserved':'Reward credentials incomplete or ambiguous — queue preserved','pending');
        return {ok:false};
      }
      UI.status('Reward detected — reconciling…','pending');
      let result=scraped;
      if (scraped.ok) {
        const card=scraped.card,url=location.href,root=PAGE.successRoot(),fingerprint=JSON.stringify(card);
        const product=successText($('.confirmation-block .h5',root));
        const walmart=currentSlug==='CA1226VANW'&&location.hostname==='getmybonus.ca';
        if (!product||!Number(card.valueRecent)||!unchangedRecovery(currentSlug,state)||
            (walmart&&(!/^Walmart$/i.test(card.cardMerchant)||card.valueRecent!=='15.00'||
              !/^\d{16}$/.test(card.gcNumber)||!/^\d{4}$/.test(card.gcPin)))||
            (card.sourceRedemptionCode!==target.code)) {
          UI.status('Reward evidence mismatch — queue preserved','pending');
          return {ok:false};
        }
        result=await persistCapture(card,target,()=>{
          if (!allowed()) return false;
          if (location.href!==url||PAGE.successRoot()!==root) return false;
          const now=DOM.successGiftCard();
          return now.ok&&JSON.stringify(now.card)===fingerprint;
        });
      }
      if (!result.ok) {
        UI.status('Success detected, but capture not confirmed — '+result.reason+'. Queue halted.','pending');
        return result;
      }
      // A saved result may still need its navigation. Never repeat a submission.
      result.advance=!state.held&&(target.state==='processing'||!state.explicit);
      result.url=location.href;
      result.root=PAGE.successRoot();
      UI.status(target.state==='complete'?'Reward already recorded':'Reward recorded','ok');
      UI.counts();
      return result;
    },

    async openNextRedemption(captured) {
      const state=recoverySnapshot(currentSlug);
      const next=state.rows?.find(row=>row.state==='queued');
      const permitted=()=>APPCTL.running&&!APPCTL.stopRequested&&ownsLegacy(currentSlug)&&
        !competingEngine()&&!CAP.challengeVisible()&&!DOM.errorText()&&document.visibilityState==='visible'&&
        PAGE.slug()===currentSlug&&automated()&&unchangedRecovery(currentSlug,state);
      if (captured.advance&&!next&&!state.blocked&&!state.active&&!state.held&&!state.explicit) {
        UI.status('Queue complete — '+UI.queueView(currentSlug).duplicates+' duplicates skipped','ok');
        return false;
      }
      if (!captured.advance||!next||state.blocked||state.active||state.held||state.explicit||
          next.submitted!=null||next.v154Flag||next.v154Retry||!permitted()) return false;
      if (state.rows.filter(row=>row.code===next.code&&row.state!=='duplicate').length!==1||
          JSON.parse(state.raw.giftcards||'[]').some(g=>g.sourceRedemptionCode===next.code)||
          await HIST.has(currentSlug,next.code)) return false;
      const marker=keyFor(currentSlug,'lastContinuation');
      const id=captured.target?.id;
      if (!id||localStorage.getItem(marker)===String(id)) return false;
      if (captured.target.state==='complete'&&JSON.parse(state.raw.history||'[]').at(-1)?.code!==captured.successCode) return false;
      const another=nextLink();
      const valid=()=>{
        if (!permitted()||location.href!==captured.url||PAGE.successRoot()!==captured.root||
            nextLink()!==another||!DOM.done()) return false;
        const now=DOM.successGiftCard();
        return now.ok&&JSON.stringify(now.card)===JSON.stringify(captured.card);
      };
      if (!another||!valid()) {
        UI.status('Reward saved — next entry unavailable','pending');
        return false;
      }
      UI.status('Reward recorded — opening next redemption…','ok');
      if (!DOM.click(another,valid)) return false;
      localStorage.setItem(marker,String(id));
      const ready=await waitForFreshRedemptionPage();
      if (ready&&permitted()&&readyEntryPage()&&location.pathname==='/'+currentSlug) return true;

      // A normal anchor navigation usually unloads this script before the wait
      // finishes. If it does not, stop here with later queue items untouched.
      UI.status('Success captured — waiting for the next redemption page', 'pending');
      return false;
    },

    async redeem(item,binding=null) {
      /*
       * Navigation is intentionally v8-shaped: inspect the ACTIVE step on every
       * pass, act on exactly one visible control, then re-resolve the DOM. Do not
       * precompute a route through the wizard; inactive steps remain in the DOM
       * and the barcode input exists while disabled/loading.
       */
      const cur = item.code;
      // New retry/flag paths require a proven fresh binding even during an
      // otherwise ordinary legacy run. Do not infer one from a final step.
      if (!binding) binding=recoveryEntry(item);
      const identity=exact=>foreground()&&recoveryIdentity(binding,exact);
      const lineage=()=>!binding?.reviewed||unchangedRecovery(currentSlug,binding.reviewed);
      const effectIdentity=exact=>identity(exact)&&lineage()&&(!binding?.reviewed||!CAP.challengeVisible()&&!DOM.errorText());
      const refuseIdentity=()=>{UI.status('Recovery source identity unavailable — queue preserved; return to fresh code entry','pending');return false;};
      UI.status(`Processing …${cur.slice(-4)}`, 'pending');

      const requeuePreSubmit = note => {
        const row = QUEUE.find(currentSlug, item.id);
        if (row && row.state === 'processing') checkedTransition(item,'processing','queued','processing',null,row.note===RESTRICTION_HOLD?RESTRICTION_HOLD:note,null);
      };

      while (APPCTL.running&&!APPCTL.stopRequested&&ownsLegacy(currentSlug)) {
        // Server-confirmed success is authoritative and must be captured before
        // any pending-state gate or navigation away from the credential page.
        if (DOM.done()) {
          const captured = await APPCTL.captureSuccess(item);
          if (!captured.ok) return false;
          const ready = await APPCTL.openNextRedemption(captured);
          if (!ready) return false;

          // If this success belongs to an already-finished prior barcode, the old
          // success DOM was stale. Keep the current item and restart it on the now
          // confirmed fresh redemption page instead of advancing the queue.
          if (captured.successCode !== cur) {
            UI.status(`Previous success reconciled — resuming …${cur.slice(-4)}`, 'pending');
            continue;
          }
          return true;
        }
        if (binding?.retained&&!retainedReady(binding)) return refuseIdentity();
        if (!binding) binding=recoveryEntry(item);
        if (!binding&&!DOM.greeting()&&!DOM.done()) return refuseIdentity();
        if (!identity(false)||!lineage()) return refuseIdentity();
        if (CAP.challengeVisible()) {
          if (binding) {
            if (!(await waitAfterChallenge(binding,item))||!lineage()) return false;
            continue;
          }
          if (!(await CAP.waitIfNeeded())) {
            requeuePreSubmit('CAPTCHA incomplete before submission; safe to retry');
            UI.status(`CAPTCHA incomplete before submission — …${cur.slice(-4)} requeued`, 'pending');
            return false;
          }
          continue;
        }

        const pageError = DOM.errorText();
        if (pageError) {
          const row = QUEUE.find(currentSlug, item.id);
          if (row && row.state === 'pending') {
            UI.status(`Page error after submission …${cur.slice(-4)} — verify outcome before continuing`, 'pending');
          } else if (rateRestriction(pageError)) {
            const held=checkedTransition(item,'processing','queued','processing',null,RESTRICTION_HOLD,null,()=>identity(false));
            UI.status(held?'Merchant restriction — queue preserved; wait for readiness, then explicitly resume.':'Pre-submit hold uncertain — queue halted','pending');
          } else if (binding?.bound&&identity(true)&&DOM.next()&&!DOM.email()&&!DOM.submit()&&invalidBarcode(pageError)) {
            if (flagItem(item,'invalid',()=>identity(true)&&!CAP.challengeVisible()&&DOM.errorText()===pageError)) {
              UI.status('Barcode rejected before final submission — flagged; waiting for fresh entry','pending');
              return await waitForEligibleEntry();
            }
          } else {
            // Unknown error may be global; retain the item and do not advance.
            UI.status('Merchant error before final submission — queue preserved','pending');
          }
          return false;
        }

        // Step 1: v8 resolved Get My Bonus from the current active step and
        // clicked it as soon as it was visible/enabled.
        const greeting = DOM.greeting();
        if (greeting && visible(greeting)) {
          if (!enabled(greeting)) {
            UI.status('Waiting for Get My Bonus…', 'pending');
            await sleep(CFG.pollMs);
            continue;
          }
          const pre = DOM.signature();
          if (!DOM.click(greeting,()=>stepButton(greeting,'GET MY BONUS')&&DOM.greeting()===greeting)) {
            await sleep(CFG.pollMs);
            continue;
          }
          UI.status(`Clicked Get My Bonus …${cur.slice(-4)}`, 'pending');
          await sleep(jitter());
          const state = await waitForActionChange(pre);
          if (state === 'captcha' && !(await CAP.waitIfNeeded())) {
            requeuePreSubmit('CAPTCHA incomplete before submission; safe to retry');
            return false;
          }
          continue;
        }

        // Steps 2/3: preserve v8's Next-first logic. If Next is disabled, wait
        // for the barcode field to become editable before writing or nudging it.
        const next = DOM.next();
        const codeInput = DOM.codeInput();
        if (next && visible(next)) {
          if (binding?.reviewedNextSent) return refuseIdentity();
          if (binding&&!binding.bound) {
            if (!identity(false)) return refuseIdentity();
            DOM.setValue(binding.serial,cur,{enter:true,before:()=>identity(false),guard:()=>{binding.bound=true;return identity(true);}});
            if (!identity(true)) return refuseIdentity();
            await sleep(jitter()); continue;
          }
          if (binding&&(!identity(true)||codeInput!==binding.serial)) return refuseIdentity();
          const serial = extractBarcode(codeInput && codeInput.value);

          if (enabled(next)) {
            const pageCode = serial || cur;
            if (pageCode && pageCode !== cur) {
              UI.status(`Page contains a different barcode …${pageCode.slice(-4)} — stopped`, 'error');
              return false;
            }
            const pre = DOM.signature();
            const snapshot=recoverySnapshot(currentSlug);
            const active=snapshot.active;
            const eligible=snapshot.rows?.filter(r=>r.code===cur&&r.state!=='duplicate');
            if (snapshot.blocked||active?.phase!=='processing'||active.id!==item.id||active.code!==cur||
                eligible?.length!==1||eligible[0].id!==item.id||eligible[0].state!=='processing'||eligible[0].submitted!=null||
                JSON.parse(snapshot.raw.giftcards||'[]').some(g=>g.sourceRedemptionCode===cur)||await HIST.has(currentSlug,cur)) {
              UI.status('Transaction identity changed or linked evidence exists — queue preserved','pending');return false;
            }
            if (!binding) return refuseIdentity();
            binding.action=binding.form.action;
            const safeNext=()=>(!binding.autoNext||automated())&&binding.form.action===binding.action&&unchangedRecovery(currentSlug,snapshot)&&stepButton(next,'NEXT')&&!!codeInput&&codeInput.value===cur&&
              (!codeInput.disabled||(!!binding?.bound&&retainedEntry(item)?.next===next));
            if (!safeNext()) { UI.status(entryReason()||'Next is not a unique eligible pre-submit control','pending');return false; }
            if (!DOM.click(next,()=>safeNext()&&effectIdentity(true)&&(!binding||DOM.next()===next)&&(!binding?.retained||retainedReady(binding)))) {
              return refuseIdentity();
            }
            if (binding) binding.nextSent=true;
            if (binding?.retained) { binding.retained=false; binding.reviewedNextSent=true; }
            UI.status(`Clicked Next …${cur.slice(-4)}`, 'pending');
            let state=binding?await waitForBoundNext(next,binding):(await sleep(jitter()),await waitForActionChange(pre));
            if (state==='captcha'&&binding) {
              if (binding.reviewedNextSent||!(await waitAfterChallenge(binding,item))||!lineage()) return false;
              state='ready-again';
            }
            if (state === 'captcha' && !(await CAP.waitIfNeeded())) {
              requeuePreSubmit('CAPTCHA incomplete before submission; safe to retry');
              return false;
            }
            if (state==='timeout'||state==='identity') return false;
            if (state==='ready-again') {
              // Observed restored readiness of the exact pre-final Next action.
              // Never retry Submit or an unclassified timeout.
              const ready=()=>APPCTL.running&&identity(true)&&!!binding?.bound&&DOM.next()===next&&
                actionable(next)&&!DOM.email()&&!DOM.submit()&&!DOM.errorText()&&!CAP.challengeVisible();
              if (!ready()||!lineage()) return false;
              const row=QUEUE.find(currentSlug,item.id);
              if (row?.v154Retry===1) {
                if (!flagItem(item,'repeat',ready)) return false;
                UI.status('Pre-submit step stalled twice — flagged; waiting for fresh entry','pending');
                return await waitForEligibleEntry();
              }
              if (!consumeRetry(item,ready)||!ready()) return false;
              UI.status('One bounded pre-submit retry','pending');
              // Budget consumed and exact same control checked before another action.
            }
            continue;
          }

          if (binding?.retained) return refuseIdentity();
          if (!editable(codeInput)) {
            UI.status('Waiting for merchant Next to become enabled', 'pending');
            await sleep(CFG.pollMs);
            continue;
          }

          if (serial && serial !== cur) {
            UI.status(`Barcode field already contains another code …${serial.slice(-4)} — stopped`, 'error');
            return false;
          }

          if (!serial) {
            DOM.setValue(codeInput, cur, { enter: true });
            UI.status(`Loaded barcode …${cur.slice(-4)}`, 'pending');
          } else {
            codeInput.focus();
            DOM.fireValueEvents(codeInput,()=>identity(true));
            DOM.pressEnter(codeInput,()=>identity(true));
          }
          await sleep(jitter());
          continue;
        }

        // Step 4: fill email/confirmation/terms only when the active email step
        // is visible. Pending is created only immediately before a real submit.
        const emailInput = DOM.email();
        if (emailInput) {
          if (!lineage()||!effectIdentity(true)||!(await finishEntry(binding,item))) return false;

          UI.status(`Submitted …${cur.slice(-4)} — waiting for confirmation…`, 'pending');
          let deadline = Date.now() + CFG.submitTimeoutMs;
          while (APPCTL.running&&!APPCTL.stopRequested&&ownsLegacy(currentSlug)&&Date.now()<deadline) {
            if (DOM.done()) {
              const captured = await APPCTL.captureSuccess(item);
              if (!captured.ok) return false;
              const ready = await APPCTL.openNextRedemption(captured);
              if (!ready) return false;

              // A mismatched success is stale prior-page state, not evidence that
              // this current submission failed. Leave this item pending/current so
              // the next invocation preserves the unresolved item without replay.
              if (captured.successCode !== cur) {
                UI.status(`Previous success reconciled — current outcome unresolved …${cur.slice(-4)}`, 'pending');
                return false;
              }
              return true;
            }

            const error = DOM.errorText();
            if (error) {
              // A post-submit error is not proof of non-submission. Keep the
              // current item pending; refresh/reinvoke cannot authorize replay.
              // Keep exact durable intent bytes; visible error is not outcome evidence.
              UI.status(`Page error after submission …${cur.slice(-4)} — verify outcome before continuing`, 'pending');
              return false;
            }

            if (CAP.challengeVisible()) {
              if (!(await CAP.waitIfNeeded())) break;
              deadline = Date.now() + CFG.submitTimeoutMs;
              continue;
            }
            await sleep(CFG.pollMs);
          }

          // Retain exact durable intent on timeout or cancellation.
          UI.status(`Pending verification: …${cur.slice(-4)} — queue halted`, 'pending');
          return false;
        }

        // v8 fallback: if an editable barcode field exists without a visible Next,
        // keep the field/event state synchronized until the wizard renders controls.
        if (codeInput && editable(codeInput)) {
          if (binding?.bound) return refuseIdentity();
          if (binding&&!binding.bound) {
            if (!identity(false)) return refuseIdentity();
            DOM.setValue(binding.serial,cur,{enter:true,before:()=>identity(false),guard:()=>{binding.bound=true;return identity(true);}});
            if (!identity(true)) return refuseIdentity();
            await sleep(jitter()); continue;
          }
          if (binding&&(!identity(true)||codeInput!==binding.serial)) return refuseIdentity();
          const serial = extractBarcode(codeInput.value);
          if (serial && serial !== cur) {
            UI.status(`Barcode field already contains another code …${serial.slice(-4)} — stopped`, 'error');
            return false;
          }
          if (!serial) DOM.setValue(codeInput, cur, { enter: true });
          else {
            codeInput.focus();
            DOM.fireValueEvents(codeInput,()=>identity(true));
            DOM.pressEnter(codeInput,()=>identity(true));
          }
          await sleep(jitter());
          continue;
        }

        UI.status('Waiting for page…', 'pending');
        await sleep(CFG.pollMs);
      }

      return false;
    },

    async run(explicit=false,single=false,autoEntry=null) {
      if (competingEngine()||APPCTL.waking||APPCTL.busy||APPCTL.running||APPCTL.verifying) return;
      if (!foreground()||(!explicit&&!autoEntry&&!DOM.done()&&(!automated()||!readyEntryPage()))) return;
      UI.ensureCurrentView();
      const state=recoverySnapshot(currentSlug);
      if (autoEntry&&(!retainedReady(autoEntry)||automaticNext(state)?.next!==autoEntry.next)) return;
      if (single&&DOM.done()&&automated()) single=false;
      if (single&&DOM.done()) {
        UI.status('Reward page — use Start / Resume to recheck the result','pending');return;
      }
      if (single&&(state.blocked||!stepContext()||entryReason())) {
        UI.status(state.blocked?'Transaction outcome unresolved — verification required':entryReason()||'Not on an eligible entry page','pending');return;
      }
      const reconcile=DOM.done();
      if (reconcile) {
        const proof=DOM.successGiftCard();
        if (!proof.ok||!successTarget(state,proof.card.sourceRedemptionCode)) {
          UI.status(proof.ok?'Eligible Card mismatch or unresolved item — queue preserved':'Reward credentials incomplete or ambiguous — queue preserved','pending');return;
        }
      }
      if (state.blocked&&!reconcile) {
        UI.play();
        UI.status('Pending verification — verify exact success or explicitly set aside the unknown item on a ready entry page.','pending');
        return;
      }
      if (!reconcile&&(state.held||state.explicit)&&!explicit&&!autoEntry) {
        UI.status('Queue preserved — explicitly Start / Resume when merchant is ready.','pending');
        return;
      }
      const recovering=!reconcile&&(single||state.held||state.explicit);
      const intended=state.rows.find(r=>r.state==='queued'||(state.active?.phase==='processing'&&r.id===state.active.id));
      if (single&&(!intended||intended.submitted!=null||intended.v154Retry||intended.v154Flag||
        (state.active&&state.active.id!==intended.id)||state.rows.filter(r=>r.code===intended.code&&r.state!=='duplicate').length!==1)) {
        UI.status(intended?.v154Retry?'Retry allowance already used — queue preserved':'No unique eligible pre-submit item','pending');return;
      }
      let binding=recovering&&(!state.active||state.active.id===intended?.id)?recoveryEntry(intended):null;
      // A retained field is read-only. Automatic recovery requires an exact active row.
      const retained=autoEntry||(recovering&&explicit&&!binding&&retainedLineage(state,intended)?retainedEntry(intended):null);
      if (autoEntry&&intended?.id!==autoEntry.id) return;
      if (retained) {
        if (!autoEntry&&!confirm('Resume the exact pre-submit item …'+intended.code.slice(-4)+' using the populated merchant entry? Confirm manual verification is complete and no final submission was made. This uses the remaining retry allowance; no barcode reset or bypass.')) return;
        if (!retainedReady(retained)||!unchangedRecovery(currentSlug,state)) {
          UI.status('Recovery context changed during review — queue preserved','pending'); return;
        }
        binding=retained;
      }
      const welcome=recovering&&!binding&&intended&&(!state.active||state.active.id===intended.id)&&readyEntryPage()&&DOM.greeting();
      const welcomeRoot=welcome?PAGE.root():null,welcomeForm=welcome?PAGE.form():null,welcomeURL=location.href;
      const welcomeValid=()=>!!welcome&&readyEntryPage()&&PAGE.root()===welcomeRoot&&PAGE.form()===welcomeForm&&location.href===welcomeURL&&DOM.greeting()===welcome;
        if (recovering&&entryReason()) { UI.status(entryReason(),'pending');return; }
      if ((recovering&&!binding&&!welcome)||DOM.errorText()||CAP.challengeVisible()) {
        UI.status(recovering&&PAGE.serial()?.value?retainedStopReason(state,intended):recovering?'Recovery requires fresh visible empty code entry — queue preserved':'Merchant not ready — queue preserved','pending'); return;
      }
      if (!navigator.locks||window.top!==window||location.protocol!=='https:'||document.visibilityState!=='visible') {
        UI.status('Safe execution context unavailable — queue preserved','pending'); return;
      }
      APPCTL.busy=true; APPCTL.running=true; APPCTL.stopRequested=false; UI.play();
      let acquired=false;
      try {
        await navigator.locks.request(SHARED_LOCK,{mode:'exclusive',ifAvailable:true},async lock=>{
          if (!lock||competingEngine()||APPCTL.stopRequested||!unchangedRecovery(currentSlug,state)||localStorage.getItem(keyFor(currentSlug,'lock'))!==null||
              DOM.errorText()||CAP.challengeVisible()||PAGE.slug()!==currentSlug||(recovering&&!(binding?recoveryIdentity(binding)&&(!retained||retainedReady(retained)):welcomeValid()))||!LOCK.acquire(currentSlug)) {
            UI.status('Execution ownership or merchant readiness unavailable — queue preserved','pending'); return;
          }
          acquired=true;
          try {
            if (single) {
              const linked=JSON.parse(state.raw.giftcards||'[]').some(g=>g.sourceRedemptionCode===intended.code)||await HIST.has(currentSlug,intended.code);
              if (linked||!stepContext()||!unchangedRecovery(currentSlug,state)||!ownsLegacy(currentSlug)||APPCTL.stopRequested) {
                UI.status('Linked evidence or entry changed — queue preserved','pending');return;
              }
              if (welcome) {
                const safe=()=>welcomeValid()&&unchangedRecovery(currentSlug,state)&&stepButton(welcome,'GET MY BONUS')&&stepSent.get(welcome)!==intended.id;
                const sent=safe()&&DOM.click(welcome,safe);
                if (sent) stepSent.set(welcome,intended.id);
                stepStatus(sent);return;
              }
            }
            if (welcome) {
              if (!welcomeValid()||!DOM.click(welcome,welcomeValid)) return;
              const until=Date.now()+CFG.actionTimeoutMs;
              while (APPCTL.running&&!APPCTL.stopRequested&&ownsLegacy(currentSlug)&&Date.now()<until) {
                if (DOM.errorText()||CAP.challengeVisible()||!unchangedRecovery(currentSlug,state)) return;
                binding=recoveryEntry(intended);
                if (binding) break;
                await sleep(CFG.pollMs);
              }
            }
            if (recovering&&(!binding||!recoveryIdentity(binding)||!unchangedRecovery(currentSlug,state))) return;
            if (retained) {
              const linked=JSON.parse(state.raw.giftcards||'[]').some(g=>g.sourceRedemptionCode===intended.code)||await HIST.has(currentSlug,intended.code);
              if (linked||!ownsLegacy(currentSlug)||APPCTL.stopRequested||!retainedReady(retained)||!unchangedRecovery(currentSlug,state)) {
                UI.status('Linked evidence or recovery context changed — no merchant action','pending'); return;
              }
            }
            // A reload cannot grant a second retry. Preserve the consumed budget
            // and exclude the exact interrupted pre-submit item on explicit resume.
            if (!reconcile&&intended?.v154Retry===1) {
              if (!explicit||!binding||!flagItem(intended,'exhausted',()=>recoveryIdentity(binding))) return;
              binding=recoveryEntry(QUEUE.next(currentSlug));
              if (!binding) return;
            }
            if (!reconcile&&!retained&&state.active?.phase==='processing'&&intended?.v154Retry!==1) {
              const row=state.rows.find(r=>r.id===state.active.id);
              if (!explicit||!checkedTransition(row,'processing','queued','processing',null,RESTRICTION_HOLD,null,()=>recoveryIdentity(binding))) {
                UI.status('Pre-submit recovery uncertain — queue preserved','pending'); return;
              }
            }
            if ((single&&DOM.done())||(reconcile&&!DOM.done())) return;
            if (DOM.done()) {
              const captured=await APPCTL.captureSuccess(null);
              if (!captured.ok||APPCTL.stopRequested||!(await APPCTL.openNextRedemption(captured))) return;
            }
            UI.status('Running '+currentSlug,'pending');
            let currentBinding=binding, existing=retained&&state.active?.phase==='processing'?intended:null;
            while (APPCTL.running&&!APPCTL.stopRequested&&ownsLegacy(currentSlug)) {
              const item=existing||await APPCTL.prepareItem(currentBinding);
              existing=null;
              if (!item||APPCTL.stopRequested||!ownsLegacy(currentSlug)||!recoveryIdentity(currentBinding)) break;
              if (currentBinding?.retained) {
                const ready=()=>(!autoEntry||automated())&&retainedReady(currentBinding)&&recoveryIdentity(currentBinding,true);
                // Treat the reviewed repeated pre-final action conservatively as
                // consumption of the one existing retry budget, not a reset.
                if (!ready()||!consumeRetry(item,ready)||!ready()) {
                  UI.status('Retained entry or retry allowance not verified — no merchant action','pending'); break;
                }
                const verified=recoverySnapshot(currentSlug),row=verified.rows?.find(r=>r.id===item.id&&r.code===item.code);
                if (verified.blocked||!row||row.state!=='processing'||row.v154Retry!==1||row.submitted!=null||
                    verified.active?.id!==row.id||verified.active.code!==row.code||verified.active.phase!=='processing'||!ready()) break;
                currentBinding.reviewed=verified;
              }
              if (single) {
                const b=currentBinding,s=recoverySnapshot(currentSlug);
                const valid=()=>stepContext()&&!s.blocked&&s.active?.phase==='processing'&&s.active.id===item.id&&
                  s.active.code===item.code&&unchangedRecovery(currentSlug,s)&&ownsLegacy(currentSlug)&&!APPCTL.stopRequested&&
                  APPCTL.running&&recoveryIdentity(b)&&!DOM.terms()&&!DOM.email()&&!DOM.submit();
                if (!b||!valid()) { stepStatus(false);return; }
                if (b.retained) {
                  const ok=()=>valid()&&retainedReady(b);
                  const sent=ok()&&DOM.click(b.next,ok);
                  stepStatus(sent);
                } else {
                  const empty=()=>valid()&&editable(b.serial)&&!b.serial.matches(':disabled')&&b.serial.type==='text'&&!b.serial.value;
                  DOM.setValue(b.serial,item.code,{before:empty,guard:()=>{
                    b.bound=true;
                    return valid()&&editable(b.serial)&&!b.serial.matches(':disabled');
                  }});
                  stepStatus(b.bound&&b.serial.value===item.code);
                }
                return;
              }

              if (!(await APPCTL.redeem(item,currentBinding))) break;
              await sleep(jitter());
              if (!SETTINGS.auto(currentSlug)||!readyEntryPage()||location.pathname!=='/'+currentSlug) break;
              if (recovering||recoverySnapshot(currentSlug).flags?.length) {
                currentBinding=recoveryEntry(QUEUE.next(currentSlug));
                if (!currentBinding) break;
              }
            }
            if (!recoverySnapshot(currentSlug).blocked&&!QUEUE.next(currentSlug)&&!QUEUE.active(currentSlug)&&!APPCTL.stopRequested)
              UI.status('Queue complete / no eligible items','ok');
          } finally { LOCK.release(currentSlug); acquired=false; }
        });
      } catch (_) { UI.status('Execution interrupted — queue evidence preserved','pending'); }
      finally {
        if (acquired) LOCK.release(currentSlug);
        APPCTL.running=false; APPCTL.busy=false; UI.play(); UI.counts();
        const status=$('#bsstatus');
        if (status) badge(status.textContent,status.className);

      }
    },

    stop(emergency = false) {
      pause(true);
      APPCTL.stopRequested=true;
      APPCTL.running=false;
      if (emergency&&!competingEngine()) SETTINGS.setAuto(currentSlug,false);
      // Only the in-flight owner releases after asynchronous work unwinds.
      UI.auto(); UI.play(); UI.counts();
      if (!emergency) UI.status('Paused — queue evidence preserved','pending');
    }
  };

  // Only recover the promotion represented by the current page. Other slug caches
  // are inspection-only until that promotion is actually opened in a page.
  window.__BS_REWARDS__ = {
    invoke: () => APPCTL.invoke(),
    run: () => startup(),
    stop: () => APPCTL.stop(false),
    currentSlug,
    get viewSlug() { return UI.viewSlug; },
    queue: {
      current: () => QUEUE.load(currentSlug),
      view: () => QUEUE.load(UI.viewSlug)
    },
    history: {
      current: () => HIST.load(currentSlug),
      view: () => HIST.load(UI.viewSlug)
    },
    giftCards: {
      current: () => GIFTS.load(currentSlug),
      view: () => GIFTS.load(UI.viewSlug)
    },
    version: SCRIPT_VERSION
  };

  // Carry the verified barcode and form through the native panel change.
  async function finishEntry(b,item) {
    const slug=currentSlug, step=DOM.activeStep(), first=DOM.email(), second=DOM.emailConfirm(), terms=DOM.terms();
    const email=SETTINGS.email(slug), before=recoverySnapshot(slug);
    const halt=()=>{UI.status('Review merchant details — no automatic submission','pending');return false;};
    const row=before.rows?.find(r=>r.id===item.id);
    if (!b?.nextSent||!b.bound||!step||!first||!second||first===second||!terms||
        !/^\S+@[^\s@]+\.\S+$/.test(email)||before.blocked||before.active?.id!==item.id||
        before.active.code!==item.code||before.active.phase!=='processing'||row?.state!=='processing'||
        row.code!==item.code||row.submitted!=null||row.v154Flag||
        before.rows.filter(r=>r.code===item.code&&r.state!=='duplicate').length!==1||
        JSON.parse(before.raw.giftcards||'[]').some(g=>g.sourceRedemptionCode===item.code)||
        await HIST.has(slug,item.code)) return halt();
    const label=terms.labels?.[0];
    const agreement='I have read and agree to all terms, privacy and usage policies posted on this site';
    const agreementOK=()=>{
      if (label) return terms.labels.length===1&&terms.labels[0]===label&&successVisible(label)&&
        successText(label)===agreement&&$$('a',label).length===1&&$('a',label).href===location.origin+'/'+slug+'/terms';
      const box=terms.parentElement,link=terms.nextElementSibling;
      return walmartEmail(b,step)&&terms.labels?.length===0&&terms.required&&
        terms.id==='workflow_data_terms_of_service'&&terms.name==='workflow_data[terms_of_service]'&&
        box.matches('#target_agree_checkbox .accept-terms')&&$$('a',box).length===1&&
        link?.matches('a.terms-agreement-link')&&link.href===location.origin+'/'+slug+'/terms'&&
        successText(box,true)===agreement&&successText(link,true)===agreement;
    };
    const approved=()=>automated()&&stepContext()&&APPCTL.running&&!APPCTL.stopRequested&&ownsLegacy(slug)&&
      recoveryIdentity(b,true)&&DOM.activeStep()===step&&SETTINGS.email(slug)===email&&
      DOM.email()===first&&DOM.emailConfirm()===second&&DOM.terms()===terms&&
      [first,second,terms].every(el=>el.form===b.form&&successVisible(el)&&editable(el)&&!el.matches(':disabled'))&&
      first.type==='email'&&second.type==='email'&&$$('input[type=email]',step).length===2&&
      terms.type==='checkbox'&&$$('input[type=checkbox]',step).length===1&&agreementOK()&&
      b.form.method==='post'&&b.form.action===b.action&&new URL(b.action).origin===location.origin&&
      new URL(b.action).pathname.split('/')[1]===slug;
    const unchanged=()=>approved()&&unchangedRecovery(slug,before);
    if (!unchanged()||[first,second].some(el=>el.value&&el.value!==email)) return halt();
    for (const field of [first,second]) {
      if (!field.value) DOM.setValue(field,email,{before:()=>unchanged()&&!field.value,guard:()=>unchanged()&&field.value===email});
      if (!unchanged()||field.value!==email) return halt();
    }
    const recipients=()=>first.value===email&&second.value===email;
    if (!terms.checked&&unchanged()&&recipients()) terms.click();
    if (!unchanged()||!terms.checked||!recipients()) return halt();
    await sleep(jitter());
    const until=Date.now()+CFG.actionTimeoutMs;
    while (!DOM.submit()&&unchanged()&&terms.checked&&recipients()&&Date.now()<until) await sleep(CFG.pollMs);
    const submit=DOM.submit();
    const valid=()=>approved()&&recipients()&&terms.checked&&submit&&DOM.submit()===submit&&
      submit.form===b.form&&submit.type==='submit'&&!submit.hasAttribute('formaction')&&!submit.hasAttribute('formmethod')&&
      !submit.matches(':disabled')&&successVisible(submit)&&upper(submit.value||submit.textContent)==='SHOW & EMAIL CODE'&&
      $$('input[type=submit],button[type=submit],[name=commit]',step).length===1;
    if (!valid()||!unchanged()) return halt();
    const ts=Date.now();
    if (!checkedTransition(item,'processing','pending','processing','submitted','Submission intent recorded; awaiting confirmation',ts,valid)) return halt();
    const fence=recoverySnapshot(slug);
    const sent=()=>fence.target?.id===item.id&&fence.target.code===item.code&&fence.target.state==='pending'&&
      fence.active?.phase==='submitted'&&fence.active.ts===ts&&fence.target.submitted===ts&&
      unchangedRecovery(slug,fence)&&valid();
    if (!sent()||!DOM.click(submit,sent)) {
      UI.status('Pending verification — no automatic retry','pending');return false;
    }
    return true;
  }
  // Timing and pause are distinct from the persistent Auto preference.
  const pauseKey=keyFor(currentSlug,'tsPaused');
  let ended=false, timer=0, attempted=null, forcedPause=false;
  const paused=()=>{try{return forcedPause||localStorage.getItem(pauseKey)!==null;}catch{return true;}};
  function pause(value) {
    clearTimeout(timer);timer=0;
    forcedPause=true;
    try {
      if (value) localStorage.setItem(pauseKey,'1'); else localStorage.removeItem(pauseKey);
      forcedPause=value;
      if (paused()!==value) throw Error();
      return true;
    } catch { SETTINGS.setAuto(currentSlug,false); UI.status('Pause storage unavailable — stopped','error');return false; }
  }
  const foreground=()=>!ended&&document.visibilityState==='visible'&&window.top===window&&
    location.protocol==='https:'&&location.pathname.split('/')[1]===currentSlug&&PAGE.slug()===currentSlug&&
    !competingEngine()&&UI.root?.isConnected;
  const automated=()=>foreground()&&!paused()&&SETTINGS.auto(currentSlug);
  function badge(message='',kind='') {
    const fab=$('#bsfab');
    if (!fab) return;
    const state=kind==='error'?'Error':/challenge|manual|failed|unavailable|halt|unresolved|verification|paused|uncertain|stop|mismatch|preserved|review/i.test(message)?'Attention':
      /Queue complete/.test(message)?'Complete':APPCTL.running||timer?'Running':'Ready';
    fab.dataset.state=state;
    fab.setAttribute('aria-label','Rewards Companion · '+state);
    fab.title='Rewards Companion · '+state;
  }
  function mountFab() {
    const fab=document.createElement('button');
    fab.id='bsfab';fab.type='button';
    fab.setAttribute('aria-controls','bsp');
    fab.setAttribute('aria-expanded','false');
    fab.innerHTML='<svg aria-hidden="true" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><rect x="2" y="5" width="20" height="15" rx="3"/><path d="M2 11h20M10 5v15M10 11C1 2 6 1 10 5C14 1 19 2 10 11Z"/></svg>';
    const panel=UI.root;
    panel.hidden=true;
    document.body.append(fab);
    const toggle=()=>{
      panel.hidden=!panel.hidden;
      fab.setAttribute('aria-expanded',String(!panel.hidden));
      if (panel.hidden) {UI.closePanel();UI.closeClear();fab.focus({preventScroll:true});}
      else {UI.renderAll();$('#bsplay').focus({preventScroll:true});}
    };
    fab.addEventListener('click',e=>{if(e.isTrusted)toggle();});
    panel.addEventListener('keydown',e=>{if(e.key==='Escape'&&!e.defaultPrevented&&!panel.hidden)toggle();});
    badge();
  }
  function startup() {
    if (!foreground()||APPCTL.busy||APPCTL.waking||APPCTL.verifying||timer) return;
    const result=DOM.done(), page=result?PAGE.successRoot():PAGE.form();
    if (!page||result&&page===attempted) return;
    const state=recoverySnapshot(currentSlug);
    if (result) {
      const proof=DOM.successGiftCard();
      if (!proof.ok) {UI.status('Reward credentials incomplete or ambiguous — queue preserved','pending');return;}
      attempted=page;
      APPCTL.run();
      return;
    }
    const retained=automaticNext(state);
    if (retained) {
      attempted=page;
      retained.autoNext=true;
      APPCTL.run(false,false,retained);
      return;
    }
    if (page===attempted) return;
    if (state.blocked||state.explicit||state.held||paused()) {
      UI.status(state.blocked?'Pending verification — queue preserved':'Paused — use Start / Resume','pending');return;
    }
    if (!automated()||!state.rows.some(r=>r.state==='queued')) return;
    if (!readyEntryPage()) {UI.status(entryReason()||'Waiting for fresh entry','pending');return;}
    const href=location.href;
    attempted=page;
    timer=setTimeout(()=>{
      timer=0;UI.play();
      if (automated()&&href===location.href&&PAGE.form()===page&&readyEntryPage()&&unchangedRecovery(currentSlug,state))
        APPCTL.run();
      else UI.status('Startup cancelled — queue preserved','pending');
    },2000);
    UI.play();UI.status('Auto-Redeem starts in 2 seconds — Pause to cancel','pending');
  }
  function observe() {
    let scheduled=false;
    const refresh=()=>{
      if (ended||scheduled) return;
      scheduled=true;
      setTimeout(()=>{scheduled=false;startup();},100);
    };
    const watcher=new MutationObserver(changes=>{
      if (changes.some(c=>!UI.root.contains(c.target)&&c.target.id!=='bsfab')) refresh();
    });
    watcher.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['class','disabled','data-slug']});
    document.addEventListener('visibilitychange',()=>{
      if (document.hidden&&(timer||APPCTL.running)) {clearTimeout(timer);timer=0;APPCTL.running=false;APPCTL.stopRequested=true;UI.play();UI.status('Paused — page hidden','pending');}
      else if (!document.hidden) refresh();
    });
    window.addEventListener('storage',e=>{
      if ((e.key===pauseKey||e.key===keyFor(currentSlug,'auto')||!e.key)&&!automated()&&(timer||APPCTL.running)) APPCTL.stop(false);
    });
    window.addEventListener('pagehide',()=>{
      ended=true;watcher.disconnect();clearTimeout(timer);APPCTL.stopRequested=true;
      if (LOCK.timer!==null&&ownsLegacy(currentSlug)) LOCK.release(currentSlug);
    },{once:true});
    startup();
  }
  UI.mount();
  mountFab();observe();
})();
