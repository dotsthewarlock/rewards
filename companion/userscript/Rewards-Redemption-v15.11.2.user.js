// ==UserScript==
// @name         Rewards Redemption (Testing)
// @namespace    https://github.com/dotsthewarlock/rewards
// @version      15.11.2
// @description  Open the v15.11 workspace from Tampermonkey's menu. Testing only.
// @match        https://getmybonus.ca/*
// @match        https://cardreward.ca/*
// @match        https://prepaidrewards.ca/*
// @match        https://bonusrewards.ca/*
// @match        https://cardbonuses.com/*
// @noframes
// @run-at       document-idle
// @sandbox      DOM
// @grant        GM_registerMenuCommand
// @updateURL    none
// @downloadURL  none
// ==/UserScript==

(() => {
  'use strict';
  const origins = new Set(['https://getmybonus.ca', 'https://cardreward.ca',
    'https://prepaidrewards.ca', 'https://bonusrewards.ca', 'https://cardbonuses.com']);
  const eligible = () => window.top === window && origins.has(location.origin);
  if (!eligible()) return;
  let owner, panel;
  GM_registerMenuCommand('Open Rewards Redemption 15.11.2', () => {
    if (!eligible() || document.visibilityState !== 'visible' || !document.body) return;
    const active = window.__BS_REWARDS__;
    const host = document.getElementById('bsp');
    if (document.getElementById('rewards-companion-dev') ||
        (owner ? active !== owner || !panel || host !== panel ||
          owner.currentSlug !== (document.body.dataset.slug || '').trim().toUpperCase()
          : active || host)) {
      alert('Rewards workspace conflict. Keep the existing session and resolve unfinished claims before switching.');
      return;
    }
    if (owner) return owner.invoke();
    // v15.11 with stop diagnostics starts here. No execution before deliberate menu activation.
(() => {
  'use strict';

  const SCRIPT_VERSION = '15.11';

  /*
   * ============================================================================
   * AI MAINTENANCE NOTES
   * ============================================================================
   *
   * VERSION
   * -------
   * 15.11 — direct merchant handoff and eligible delayed continuation; derived from v15.10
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
    if (EXISTING.version === SCRIPT_VERSION) EXISTING.invoke();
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
  const enabled = el => !!el && !el.disabled && !el.matches(':disabled') && el.getAttribute('aria-disabled') !== 'true';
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
      return !!(confirmation && codes && claim);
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
      const history=raw.history===null?[]:JSON.parse(raw.history),gifts=raw.giftcards===null?[]:JSON.parse(raw.giftcards);
      for (const name of ['history','giftcards']) {
        const list=name==='history'?history:gifts;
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
      // Fully linked completed recovery is historical evidence, not an
      // outstanding resume requirement. Preserve incomplete/conflicting evidence.
      const reconciled=row=>{
        if (active?.id===row.id||rows.filter(r=>r.code===row.code&&r.state!=='duplicate').length!==1) return false;
        const linked=gifts.filter(g=>g.sourceRedemptionCode===row.code);
        if (linked.length!==1||!GIFTS.valid(linked[0])||linked[0].slug!==slug) return false;
        const key=GIFTS.dedupeKey(linked[0]);
        if ((linked[0].key&&linked[0].key!==key)||gifts.filter(g=>g.key===key||GIFTS.dedupeKey(g)===key).length!==1) return false;
        const records=history.filter(h=>h.code===row.code||h.h===HIST.fallback(row.code)||h.giftKey===key);
        return records.length===1&&records[0].code===row.code&&records[0].giftKey===key;
      };
      return {raw,rows,active,blocked:!!partial||!!invalid||unresolved.length>0,target:eligible?target:null,
        partial,flags,held:rows.some(row=>['queued','processing'].includes(row.state)&&row.note===RESTRICTION_HOLD),
        explicit:processing.length>0||flags.length>0||rows.some(row=>row.state==='complete'&&row.note===RECOVERY_VERIFIED&&!reconciled(row)||row.state==='queued'&&row.v154Retry===1)};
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
        if (roots.length!==1||$$('.confirmation-block').filter(successVisible).length!==1) return fail('Ambiguous confirmation');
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
      // A retained entry root must not mask a distinct visible confirmation.
      // Recognition routes to the strict parser; it is not proof of success.
      const roots=[PAGE.successRoot(),PAGE.root()].filter(Boolean);
      if (roots.some(root=>$$('.confirmation-block,.btn-claim-another-code',root).some(successVisible))) return true;
      return false;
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
      if (!editable(el)||APPCTL.stopRequested||!ownsLegacy(currentSlug)||!guard()) return;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      if (!editable(el)||APPCTL.stopRequested||!ownsLegacy(currentSlug)||!guard()) return;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    },
    pressEnter(el,guard=()=>true) {
      if (!el) return;
      for (const type of ['keydown', 'keypress', 'keyup']) {
        if (!editable(el)||APPCTL.stopRequested||!ownsLegacy(currentSlug)||!guard()) return;
        el.dispatchEvent(new KeyboardEvent(type, {
          key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true
        }));
      }
    },
    setValue(el, value, { enter = false, before=()=>true, guard=()=>true } = {}) {
      if (!editable(el)||APPCTL.stopRequested||!ownsLegacy(currentSlug)||!before()) return;
      el.focus();
      if (!editable(el)||APPCTL.stopRequested||!ownsLegacy(currentSlug)||!el.isConnected||!before()) return;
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
#bsp.manual-stage{width: min(300px, calc(100vw - 36px));top:auto;bottom:18px}
#bsp.manual-stage #bsslugtools,#bsp.manual-stage #bsinput,#bsp.manual-stage #bsactions,#bsp.manual-stage #bsemail,#bsp.manual-stage #bsclip{display:none}
#bsp.manual-stage #bsbody>.bsrow:has(#bsemail){display:none}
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
    <div class="bsrow"><button id="bsplay" class="bsbtn" type="button">▶ Start / Resume</button></div>
    <div class="bsrow"><button id="bsaside" class="bsbtn" type="button" hidden>Set aside unknown item</button><button id="bsflagverify" class="bsbtn" type="button" hidden>Verify flagged reward</button></div>
    <div id="bsstatus" role="status" aria-live="polite">Ready</div>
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
        UI.counts();
      });

      $('#bsauto').addEventListener('click', e => {
        if (!e.isTrusted||competingEngine()) return;
        UI.ensureCurrentView('Auto-Redeem setting');
        SETTINGS.setAuto(currentSlug, !SETTINGS.auto(currentSlug));
        UI.auto();
        if (!SETTINGS.auto(currentSlug)&&(APPCTL.waking||APPCTL.running||APPCTL.busy)) APPCTL.stop(false);
        else if (SETTINGS.auto(currentSlug)&&!APPCTL.busy&&!APPCTL.verifying&&!APPCTL.waking) UI.status('Auto-Redeem on — starts after 2 seconds on next eligible invocation.','ok');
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

      $('#bsplay').addEventListener('click', e => {
        UI.ensureCurrentView('redemption action');
        if (!e.isTrusted) return;
        if (APPCTL.verifying) APPCTL.stopRequested=true;
        else if (APPCTL.waking||APPCTL.busy||APPCTL.running) APPCTL.stop(false);
        else if (e.isTrusted&&$('#bsplay').textContent==='Continue') APPCTL.continueOrCapture(true);
        else if (e.isTrusted&&DOM.done()) APPCTL.observeConfirmation(true);
        else if (e.isTrusted&&recoverySnapshot(currentSlug).blocked) APPCTL.verifyPending();
        else if (e.isTrusted) APPCTL.run(true);
      });

      $('#bsaside').addEventListener('click',e=>{if(e.isTrusted) APPCTL.setAside();});
      $('#bsflagverify').addEventListener('click',e=>{if(e.isTrusted) APPCTL.verifyPending(true);});
      $('#bscountq').addEventListener('click', e => { e.stopPropagation(); UI.togglePanel('queue'); });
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
      const stage=merchantStage(),manual=!APPCTL.waking&&!APPCTL.busy&&!APPCTL.verifying&&(stage==='email'||stage==='challenge');
      UI.root.classList.toggle('manual-stage',manual);
      btn.textContent = APPCTL.verifying ? 'Cancel verification' : (APPCTL.busy||APPCTL.waking) ? (APPCTL.stopRequested?'Stopping…':'Ⅱ Pause / Stop') : DOM.done() ? (completedConfirmation()?(canContinue()?'Continue':'Complete'):'Retry capture') : recoverySnapshot(currentSlug).blocked ? 'Verify pending' : stage==='email'?'Finish on merchant page':stage==='challenge'?'Complete merchant challenge':'▶ Start / Resume';
      btn.disabled=['Complete','Finish on merchant page','Complete merchant challenge'].includes(btn.textContent);
      btn.classList.toggle('running', APPCTL.running||APPCTL.startupTimer!==null);
      const state=recoverySnapshot(currentSlug),idle=!APPCTL.waking&&!APPCTL.busy&&!APPCTL.verifying;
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
    },

    counts() {
      const slug = UI.viewSlug || currentSlug;
      const q = QUEUE.load(slug).length;
      const h = HIST.load(slug).length;
      const qEl = $('#bscountq');
      const hEl = $('#bscounth');
      if (qEl) { const count=QUEUE.load(slug).filter(flagged).length; qEl.textContent = `queue ${q}/${CFG.queueMax}${count?' · '+count+' flagged':''}`; }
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
        const rows = QUEUE.load(slug);
        const labels = { queued: 'queued', processing: 'processing', pending: 'pending', complete: 'complete', duplicate: 'duplicate', error: 'error' };
        tabs.hidden = true;
        actions.classList.remove('gifts');
        copy.hidden = true;
        csv.hidden = true;
        title.textContent = `Queue — ${slug}`;
        count.textContent = `${rows.length}/${CFG.queueMax}`;
        clear.textContent = 'Clear Queue';
        clear.dataset.clearType = 'queue';
        if (!rows.length) {
          list.innerHTML = '<div id="bsdrawerempty">Queue empty</div>';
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
        msg.textContent = 'This removes queued, processing, and pending cache records for the selected promotion.';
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
      const stage=merchantStage();
      if (stage==='challenge') return 'captcha';
      if (stage==='error') return 'error';
      if (stage==='confirmation') return 'change';
      if (stage==='email') {
        const email=DOM.email(),step=DOM.activeStep();
        if (!email||!step||!successVisible(email)) { manualStageStop(); return 'identity'; }
        binding.emailStep=step; binding.emailNode=email;
        if (!recoveryIdentity(binding,true)) { manualStageStop(); return 'identity'; }
        return 'change';
      }
      if (!recoveryIdentity(binding,true)) return 'identity';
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

  async function waitForFreshRedemptionPage(ready=()=>!DOM.done()&&PAGE.redemptionFingerprintOK()) {
    const start = Date.now();
    while (!APPCTL.stopRequested && Date.now() - start < CFG.actionTimeoutMs) {
      if (ready()) return true;
      await sleep(CFG.pollMs);
    }
    return !APPCTL.stopRequested&&ready();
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
        !(serial instanceof HTMLInputElement)||!successVisible(serial)||(!editable(serial)&&!(retained&&!enabled(serial)))||serial.value!==(retained?item.code:'')||
        DOM.email()||DOM.submit()||DOM.greeting()||DOM.codeInput()!==serial) return null;
    return {root,form,serial,step,url:location.href,id:item.id,code:item.code,bound:retained};
  }

  // A populated field is not authority by itself. Only an exact, recognized,
  // enabled pre-final Next with a checked existing lineage can be reviewed.
  function retainedEntry(item) {
    if (!item||!/^\d{30}$/.test(item.code)||window.top!==window||location.protocol!=='https:'||PAGE.slug()!==currentSlug) return null;
    const b=recoveryEntry(item,true);
    if (!b) return null;
    const controls=DOM.controls(b.step).filter(successVisible);
    const nexts=controls.filter(el=>upper(el.value||el.textContent)==='NEXT');
    if (nexts.length!==1||!actionable(nexts[0])||DOM.next()!==nexts[0]||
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
    if (!retainedLineage(state,item)) return 'Entry is not linked to a reviewed item. Use ordinary merchant controls if appropriate; exact success will be recorded.';
    const serial=PAGE.serial();
    if (serial&&successVisible(serial)&&serial.value!==item.code) return 'Visible barcode does not match the intended item — queue preserved';
    if (serial&&!enabled(serial)) return actionable(DOM.next())?'Merchant barcode is locked. Use the enabled merchant Next manually; success will be recorded.':'Merchant barcode is locked. Wait for merchant Next or finish the challenge manually.';
    return 'Wait for the merchant entry and enabled Next, or continue manually. Queue preserved.';
  }

  // Stage is a merchant observation, not proof of a transaction or permission.
  function merchantStage() {
    if (DOM.done()) return 'confirmation';
    if (CAP.challengeVisible()) return 'challenge';
    if (DOM.errorText()) return 'error';
    if (DOM.email()||DOM.submit()) return 'email';
    if (DOM.next()||DOM.codeInput()) return 'entry';
    if (DOM.greeting()) return 'welcome';
    return 'unknown';
  }

  // A visible legitimate confirmation may establish exact source identity even
  // without script-issued final intent. Never synthesize intent or select by suffix.
  function confirmationTarget(state,code) {
    if (!state.raw||!/^\d{30}$/.test(code)) return null;
    const candidates=state.rows.filter(r=>r.code===code&&(r.state!=='duplicate'||flagged(r)));
    if (candidates.length!==1) return null;
    const target=candidates[0],active=state.active;
    // A real exact confirmation supersedes prior workflow state for this row,
    // but never contradictory identity or another row's unresolved intent.
    if (active&&(active.id===target.id||active.code===code)&&
        (active.id!==target.id||active.code!==code)) return null;
    return target;
  }

  // Display completion only after the existing checked capture succeeds.
  // Continue still revalidates the exact current snapshot at the effect boundary.
  function completedConfirmation(state=recoverySnapshot(currentSlug)) {
    const last=APPCTL.lastConfirmation;
    if (!state.raw||!last?.evidence||last.root!==PAGE.successRoot()||
        last.evidence.giftcards!==state.raw.giftcards||last.evidence.history!==state.raw.history) return null;
    const scraped=DOM.successGiftCard();
    if (!scraped.ok||JSON.stringify(scraped.card)!==last.fingerprint) return null;
    const card=scraped.card,target=confirmationTarget(state,card.sourceRedemptionCode);
    return target?.state==='complete'&&target.id===last.targetId&&state.active?.id!==target.id?{card,target}:null;
  }

  const canContinue=()=>{const state=recoverySnapshot(currentSlug);return !state.blocked&&!state.active&&!!QUEUE.next(currentSlug);};
  const captureStatus=()=>UI.status(canContinue()?'Exact reward recorded — Continue when ready.':
    recoverySnapshot(currentSlug).blocked||recoverySnapshot(currentSlug).active?'Exact reward recorded — other unresolved item preserved.':'Exact reward recorded — queue complete.','ok');
  const manualStageStop=()=>{UI.status('Email step — review email, personally accept required merchant terms, then use the enabled merchant submit. Exact success is recorded automatically.','pending');UI.play();};
  const finalSource=b=>!!(b?.emailStep&&enabled(b.serial)&&successVisible(b.serial)&&(b.emailStep.contains(b.serial)?DOM.codeInput()===b.serial:b.serial.readOnly));

  function recoveryIdentity(binding,exact=false) {
    if (!binding) return true;
    const {root,form,serial,url,code}=binding;
    const step=DOM.activeStep();
    if (competingEngine()||APPCTL.stopRequested||document.visibilityState!=='visible'||location.href!==url||
        PAGE.slug()!==currentSlug||PAGE.root()!==root||PAGE.form()!==form||PAGE.serial()!==serial||
        $$('.bcr-redemption').length!==1||$$('form#new_workflow_data',root).length!==1||
        $$('.wizard-serial-number',form).length!==1||$$('.step_active',form).length!==1||
        !step||!form.contains(step)||!successVisible(step)||DOM.done()) return false;
    // An observed exact Next transition binds the email step for assistance.
    // The original serial may be hidden, but must remain unchanged in this form.
    if (binding.emailStep) {
      return binding.bound&&step===binding.emailStep&&DOM.email()===binding.emailNode&&
        !DOM.next()&&serial.value===code&&
        (step.contains(serial)?DOM.codeInput()===serial:true);
    }
    if (!successVisible(serial)||!step.contains(serial)||DOM.codeInput()!==serial) return false;
    if (binding.bound||exact) return binding.bound&&serial.value===code;
    return serial.value===''&&editable(serial)&&DOM.codeInput()===serial&&DOM.activeStep()?.contains(serial)&&!DOM.email()&&!DOM.submit()&&!DOM.greeting();
  }

  async function persistCapture(card,item,contextValid,cachedOnly=false,explicitRecovery=false,visibleRecovery=false) {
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
      if (!visibleRecovery&&targets.some(flagged)&&(!explicitRecovery||targets.some(r=>flagged(r)&&r.v154Flag.kind!=='unknown'))) return fail('Flagged item requires explicit verification');
      if (targets.length>1) return fail('Queue conflict');
      const target=targets[0]||null;
      if ((target&&(!target.id||queue.filter(row=>row.id===target.id).length!==1))||
          (item&&(!target||target.id!==item.id))||
          (active&&(!target||active.schema||(visibleRecovery?
            ((active.id===target.id||active.code===code)&&(active.id!==target.id||active.code!==code)):
            active.id!==target.id||active.code!==code)))||
          (!visibleRecovery&&queue.some(row=>row!==target&&(['pending','processing'].includes(row.state)||
            (!['complete','duplicate'].includes(row.state)&&row.submitted))))) return fail('Queue identity mismatch');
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
      if ((cachedOnly||(!visibleRecovery&&target?.state==='complete'))&&(!sameGift.length||!matched.length)) return fail('Incomplete cached capture');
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
      if (target&&(target.state!=='complete'||(!visibleRecovery&&explicitRecovery&&target.note!==RECOVERY_VERIFIED))) write('queue',queue.map(row=>row===target?
        {...row,state:'complete',note:explicitRecovery?RECOVERY_VERIFIED:'Confirmed redemption success + gift card captured',updated:ts}:row));
      if (active&&(!visibleRecovery||active.id===target?.id)) write('active',null);
      if (!current()) return fail('Capture persistence uncertain');
      return {ok:true,card,successCode:code,giftResult:{ok:true,added:!sameGift.length,row:reward},target,reconciled:!!target,evidence:{giftcards:raw.giftcards,history:raw.history}};
    } catch (_) { return fail('Capture persistence uncertain'); }
  }

  const APPCTL = {
    running: false,
    stopRequested: false,
    verifying: false,
    busy: false,
    waking: false,
    startupTimer:null,

    // Observe the existing merchant DOM, not workspace changes. One automatic
    // attempt per recognized result; a failed capture remains explicitly retryable.
    lastConfirmation:null,
    async observeConfirmation(retry=false) {
      if (competingEngine()||APPCTL.waking||APPCTL.busy||APPCTL.running||APPCTL.verifying) return;
      if (!DOM.done()) {
        if (APPCTL.lastConfirmation) APPCTL.lastConfirmation=null;
        UI.play();
        return;
      }
      if (document.visibilityState!=='visible') return;
      const scraped=DOM.successGiftCard();
      if (!scraped.ok) { UI.play(); return; }
      const root=PAGE.successRoot(),fingerprint=JSON.stringify(scraped.card),last=APPCTL.lastConfirmation;
      if (!retry&&last?.root===root&&last.fingerprint===fingerprint) return;
      return APPCTL.verifyPending();
    },

    // Continuation is a distinct trusted action, never a capture side effect.
    async continueOrCapture(wasContinue=false) {
      if (competingEngine()||APPCTL.waking||APPCTL.busy||APPCTL.running||APPCTL.verifying) return;
      const slug=currentSlug,initial=recoverySnapshot(slug),completed=completedConfirmation(initial);
      if (!completed&&!wasContinue) return APPCTL.observeConfirmation(true);
      const refuse=()=>UI.status('Cannot continue — exact captured result, ownership or merchant readiness unavailable. Queue preserved.','pending');
      if (!completed||!canContinue()||window.top!==window||location.protocol!=='https:'||document.visibilityState!=='visible'||!navigator.locks) {
        refuse(); UI.play(); return;
      }
      const {card,target}=completed,root=PAGE.successRoot(),url=location.href,fingerprint=JSON.stringify(card);
      const controls=()=>$$('.btn-claim-another-code',root).filter(successVisible);
      const another=controls().length===1?controls()[0]:null;
      const valid=()=>{
        const now=DOM.successGiftCard();
        return !competingEngine()&&!APPCTL.stopRequested&&!CAP.challengeVisible()&&!DOM.errorText()&&
          document.visibilityState==='visible'&&location.href===url&&PAGE.slug()===slug&&PAGE.successRoot()===root&&
          now.ok&&JSON.stringify(now.card)===fingerprint&&controls().length===1&&controls()[0]===another&&
          actionable(another)&&unchangedRecovery(slug,initial);
      };
      if (!another) return refuse();
      APPCTL.busy=true; APPCTL.stopRequested=false; UI.play();
      let acquired=false,freshReady=false;
      const release=()=>{if(acquired){LOCK.release(slug);acquired=false;}};
      try {
        await navigator.locks.request(SHARED_LOCK,{mode:'exclusive',ifAvailable:true},async lock=>{
          if (!lock||!valid()||localStorage.getItem(keyFor(slug,'lock'))!==null||!LOCK.acquire(slug)) return refuse();
          acquired=true;
          // Complete + cachedOnly + no active + explicitRecovery=false means
          // validation/readback only: no reward, history, queue or active writes.
          const checked=await persistCapture(card,target,valid,true,false);
          if (!checked.ok||!valid()||!ownsLegacy(slug)) return refuse();
          // Normal document unload must not strand our legacy lock. In-document
          // transitions retain both locks until the fresh-entry wait settles.
          window.addEventListener('pagehide',release,{once:true});
          const ready=await APPCTL.openNextRedemption(valid,another,()=>readyEntryPage()&&unchangedRecovery(slug,initial));
          if (ready) { freshReady=true; UI.status('Fresh redemption ready — Start / Resume when ready.','ok'); }
        });
      } catch (_) { refuse(); }
      finally {
        window.removeEventListener('pagehide',release);
        release(); APPCTL.busy=false; UI.play(); UI.counts();
      }
      if (freshReady&&!APPCTL.stopRequested&&unchangedRecovery(slug,initial)) APPCTL.scheduleStartup();
    },

    // Visible exact success records automatically; cached-only repair remains explicit.
    async verifyPending(fromFlag=false) {
      if (competingEngine()||APPCTL.waking||APPCTL.busy||APPCTL.running||APPCTL.verifying) return;
      const slug=currentSlug,initial=recoverySnapshot(slug);
      const url=location.href,visibleSuccess=merchantStage()==='confirmation',root=visibleSuccess?PAGE.successRoot():PAGE.form();
      const scraped=visibleSuccess?DOM.successGiftCard():null;
      let target=initial.target;
      const refuse=(reason)=>{UI.status((visibleSuccess?'Confirmation not captured — '+(reason||'exact identity, ownership or context unavailable')+'. Queue preserved; no claim retry.':'Pending outcome unresolved — preserve queue; check merchant confirmation, email or support. No retry.'),'pending');UI.play();};
      if (visibleSuccess) {
        if (!scraped?.ok) return refuse(scraped?.reason||'unrecognized result');
        APPCTL.lastConfirmation={root,fingerprint:JSON.stringify(scraped.card)};
        target=confirmationTarget(initial,scraped.card.sourceRedemptionCode);
      } else if (fromFlag) {
        if (initial.blocked||!initial.raw) return refuse();
        const candidates=initial.flags.filter(r=>r.v154Flag.kind==='unknown'&&GIFTS.load(slug).some(g=>g.sourceRedemptionCode===r.code&&GIFTS.valid(g)));
        target=candidates.length===1?candidates[0]:null;
      }
      if (!target||window.top!==window||location.protocol!=='https:'||document.visibilityState!=='visible'||!navigator.locks) return refuse();
      const cached=visibleSuccess?[]:GIFTS.load(slug).filter(row=>row?.sourceRedemptionCode===target.code&&GIFTS.valid(row));
      const card=visibleSuccess?scraped.card:cached.length===1?cached[0]:null;
      if (!card||!root||(!visibleSuccess&&(!PAGE.redemptionFingerprintOK()||DOM.errorText()||CAP.challengeVisible()))) return refuse();
      const fingerprint=JSON.stringify(card);
      if (!visibleSuccess&&!confirm('Capture / verify exact linked reward for item …'+target.code.slice(-4)+'? This only records verified success; no redemption or queue advance.')) return;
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
          const result=await persistCapture(card,target,valid,!visibleSuccess,true,visibleSuccess);
          if (!result.ok) return refuse(result.reason);
          if (visibleSuccess) { Object.assign(APPCTL.lastConfirmation,{evidence:result.evidence,targetId:target.id}); captureStatus(); }
          else UI.status('Exact reward verified. Queue preserved — use Start / Resume only when ready.','ok');
        });
      } catch (_) { refuse(); }
      finally {
        if (acquired) LOCK.release(slug);
        APPCTL.verifying=false; UI.play(); UI.counts();
        await APPCTL.observeConfirmation();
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

    async invoke() {
      if (competingEngine()) return;
      UI.mount();
      if (APPCTL.verifying) return;
      if (APPCTL.waking||APPCTL.busy||APPCTL.running) return APPCTL.stop(false);
      UI.ensureCurrentView();
      if (DOM.done()) return APPCTL.observeConfirmation(true);
      const stage=merchantStage(),state=recoverySnapshot(currentSlug);
      if (stage==='email') return manualStageStop();
      if (state.blocked||state.held||state.explicit||state.active||!state.raw||!readyEntryPage()) {
        UI.status(state.blocked?'Pending outcome — resolve exact success before resuming.':
          stage==='challenge'?'Complete the merchant challenge manually.':
          stage==='error'?'Merchant restriction or error — wait or use ordinary controls.':
          stage==='entry'?retainedStopReason(state,state.rows?.find(r=>r.id===state.active?.id)||QUEUE.next(currentSlug)):
          'Queue preserved — explicitly Start / Resume when ready.','pending');
        return;
      }
      APPCTL.stopRequested=false;
      if (SETTINGS.clipboard(currentSlug)) {
        APPCTL.waking=true; UI.play();
        try { await CLIP.importOnce(); }
        finally { APPCTL.waking=false; UI.play(); }
        if (APPCTL.stopRequested) return;
      }
      if (DOM.done()) return APPCTL.observeConfirmation();
      APPCTL.scheduleStartup();
    },

    scheduleStartup() {
      if (APPCTL.waking||APPCTL.busy||APPCTL.running||APPCTL.verifying||APPCTL.stopRequested||!SETTINGS.auto(currentSlug)||!QUEUE.next(currentSlug)) return;
      const initial=recoverySnapshot(currentSlug),root=PAGE.root(),form=PAGE.form(),step=DOM.activeStep(),url=location.href;
      const ready=()=>SETTINGS.auto(currentSlug)&&!APPCTL.stopRequested&&readyEntryPage()&&
        location.href===url&&PAGE.root()===root&&PAGE.form()===form&&DOM.activeStep()===step&&
        !initial.blocked&&!initial.held&&!initial.explicit&&!initial.active&&unchangedRecovery(currentSlug,initial)&&
        localStorage.getItem(keyFor(currentSlug,'lock'))===null&&!!navigator.locks;
      if (!ready()) return;
      APPCTL.waking=true;
      APPCTL.startupTimer=setTimeout(()=>{
        APPCTL.startupTimer=null; APPCTL.waking=false; UI.play();
        if (ready()) APPCTL.run(false);
        else { UI.status('Startup cancelled — merchant context changed or no longer ready.','pending'); APPCTL.observeConfirmation(); }
      },2000);
      UI.play(); UI.status('Auto-Redeem starting in 2 seconds — Pause to cancel.','pending');
    },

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

    async openNextRedemption(guard=()=>true,another=DOM.claimAnother(),fresh) {
      if (APPCTL.stopRequested||!ownsLegacy(currentSlug)||!actionable(another)) {
        UI.status('Claim Another Bonus unavailable', 'pending');
        return false;
      }
      UI.status('Success captured — opening next redemption…', 'ok');
      if (!DOM.click(another,guard)) return false;

      const ready = await waitForFreshRedemptionPage(fresh);
      if (ready) return true;

      // A normal anchor navigation usually unloads this script before the wait
      // finishes. If it does not, stop here with later queue items untouched.
      UI.status('Success captured — waiting for the next redemption page', 'pending');
      return false;
    },

    async redeem(item,binding=null,allowFinal=false) {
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
      const identity=exact=>recoveryIdentity(binding,exact);
      const lineage=()=>!binding?.reviewed||unchangedRecovery(currentSlug,binding.reviewed);
      const effectIdentity=exact=>identity(exact)&&lineage()&&(!binding?.reviewed||!CAP.challengeVisible()&&!DOM.errorText());
      // Only sample after a refusal. Never use observations to authorize action.
      const refusalState=()=>{
        if (!binding) return 'no entry link';
        if (competingEngine()||APPCTL.stopRequested) return 'interrupted';
        if (document.visibilityState!=='visible') return 'tab inactive';
        if (location.href!==binding.url) return 'address changed';
        if (PAGE.slug()!==currentSlug) return 'campaign changed';
        if (PAGE.root()!==binding.root||PAGE.form()!==binding.form) return 'form changed';
        const {root,form,serial}=binding;
        if ($$('.bcr-redemption').length!==1||$$('form#new_workflow_data',root).length!==1||
            $$('.wizard-serial-number',form).length!==1||$$('.step_active',form).length!==1)
          return 'ambiguous form or step';
        if (PAGE.serial()!==serial) return 'field replaced';
        const step=DOM.activeStep();
        if (!step||!form.contains(step)||!successVisible(step)) return 'step unavailable';
        if (binding.bound&&serial.value!==binding.code) return 'barcode mismatch';
        if (binding.emailStep) return 'email handoff';
        if (!successVisible(serial)) return 'field hidden';
        if (!step.contains(serial)||DOM.codeInput()!==serial) return 'entry target changed';
        if (!binding.bound) return 'entry unconfirmed';
        return 'transition unverified';
      };
      const refuseIdentity=site=>{
        let reason='check unavailable';
        try { reason=refusalState(); } catch {}
        UI.status('Identity stop ['+site+']: '+reason+' — queue preserved. Verify before resuming.','pending');
        return false;
      };
      UI.status(`Processing …${cur.slice(-4)}`, 'pending');

      const requeuePreSubmit = note => {
        const row = QUEUE.find(currentSlug, item.id);
        if (row && row.state === 'processing') checkedTransition(item,'processing','queued','processing',null,row.note===RESTRICTION_HOLD?RESTRICTION_HOLD:note,null);
      };

      while (APPCTL.running&&!APPCTL.stopRequested&&ownsLegacy(currentSlug)) {
        // Release execution ownership before the common exact capture path.
        if (DOM.done()) return false;
        if (binding?.retained&&!retainedReady(binding)) return refuseIdentity('retained');
        if (!binding) binding=recoveryEntry(item);
        if (merchantStage()==='email'&&!binding) { manualStageStop(); return false; }
        if (!identity(false)||!lineage()) {
          if (merchantStage()==='email') { manualStageStop(); return false; }
          return refuseIdentity('loop');
        }

        if (CAP.challengeVisible()) {
          if (binding) { UI.status('Merchant challenge — queue preserved','pending'); return false; }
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
          if (!DOM.click(greeting)) {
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
          if (!binding) { UI.status('Merchant entry is not writable or linked. Use enabled Next manually when appropriate.','pending'); return false; }
          if (binding?.reviewedNextSent) return refuseIdentity('next-repeat');
          if (binding&&!binding.bound) {
            if (!identity(false)) return refuseIdentity('before-fill');
            DOM.setValue(binding.serial,cur,{enter:true,before:()=>identity(false),guard:()=>{binding.bound=true;return identity(true);}});
            if (!identity(true)) return refuseIdentity('after-fill');
            await sleep(jitter()); continue;
          }
          if (binding&&(!identity(true)||codeInput!==binding.serial)) return refuseIdentity('next-entry');
          const serial = extractBarcode(codeInput && codeInput.value);

          if (enabled(next)) {
            const pageCode = serial || cur;
            if (pageCode && pageCode !== cur) {
              UI.status(`Page contains a different barcode …${pageCode.slice(-4)} — stopped`, 'error');
              return false;
            }
            const pre = DOM.signature();
            if (!DOM.click(next,()=>effectIdentity(true)&&(!binding||DOM.next()===next)&&(!binding?.retained||retainedReady(binding)))) {
              if (binding?.retained) return refuseIdentity('next-click');
              await sleep(CFG.pollMs);
              continue;
            }
            if (binding?.retained) { binding.retained=false; binding.reviewedNextSent=true; }
            UI.status(`Clicked Next …${cur.slice(-4)}`, 'pending');
            const state=binding?await waitForBoundNext(next,binding):(await sleep(jitter()),await waitForActionChange(pre));
            if (state==='captcha'&&binding) { UI.status('Complete the merchant challenge manually; use ordinary merchant controls.','pending'); return false; }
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

          if (binding?.retained) return refuseIdentity('next-disabled');
          if (!editable(codeInput)) {
            UI.status('Preparing barcode input…', 'pending');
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
          if (!effectIdentity(true)||!editable(emailInput)) { manualStageStop(); return false; }
          const email = SETTINGS.email(currentSlug);
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            UI.status('Enter a valid email before redemption', 'error');
            return false;
          }

          DOM.setValue(emailInput,email,{before:()=>effectIdentity(true)&&DOM.email()===emailInput,guard:()=>effectIdentity(true)&&DOM.email()===emailInput});
          if (!effectIdentity(true)||!ownsLegacy(currentSlug)) return refuseIdentity('email');
          const confirm = DOM.emailConfirm();
          if (confirm&&editable(confirm)) DOM.setValue(confirm,email,{before:()=>effectIdentity(true)&&DOM.emailConfirm()===confirm,guard:()=>effectIdentity(true)&&DOM.emailConfirm()===confirm});
          if (!effectIdentity(true)||!ownsLegacy(currentSlug)) return refuseIdentity('confirm');
          // Hidden source is enough for bound email assistance, not a new final
          // authorization. Preserve the existing visible-source final boundary.
          if (!allowFinal||!finalSource(binding)||(confirm&&confirm.value!==email)||emailInput.value!==email) {
            manualStageStop(); return false;
          }
          const terms = DOM.terms();
          if (terms&&!terms.checked) { manualStageStop(); return false; }

          const duplicate=await HIST.has(currentSlug,cur);
          if (!effectIdentity(true)||!ownsLegacy(currentSlug)||APPCTL.stopRequested) return refuseIdentity('terms');
          if (duplicate) {
            const ok=checkedTransition(item,'processing','duplicate','processing',null,'Became duplicate before submission',null);
            UI.status('Duplicate detected before submission — stopped','pending');
            return ok;
          }

          UI.status(`Preparing submission …${cur.slice(-4)}…`, 'pending');
          await sleep(jitter());
          if (!APPCTL.running||APPCTL.stopRequested||!ownsLegacy(currentSlug)) return false;
          if (!identity(true)||!lineage()||!allowFinal||!finalSource(binding)) return refuseIdentity('final');
          if (CAP.challengeVisible()) continue;

          const submit = DOM.submit();
          if (!actionable(submit)||DOM.terms()!==terms||(terms&&!terms.checked)) { manualStageStop(); return false; }

          // Recheck errors that appeared during the final pre-submit delay.
          const beforeSubmitError=DOM.errorText();
          if (beforeSubmitError) {
            if (rateRestriction(beforeSubmitError)) checkedTransition(item,'processing','queued','processing',null,RESTRICTION_HOLD,null,()=>identity(true));
            UI.status('Merchant error before submission — stopped without final click','pending');
            return false;
          }
          if (!lineage()) return refuseIdentity('lineage');
          const submittedAt = Date.now();
          if (!checkedTransition(item,'processing','pending','processing','submitted','Submission intent recorded; awaiting confirmation',submittedAt,()=>identity(true))) {
            UI.status('Submission intent not durably verified — no final click','pending');
            return false;
          }

          const intent=recoverySnapshot(currentSlug);
          const finalReady=()=>intent.target?.id===item.id&&intent.target.code===cur&&
            intent.active?.phase==='submitted'&&intent.active.ts===submittedAt&&
            intent.target.submitted===submittedAt&&unchangedRecovery(currentSlug,intent)&&
            !APPCTL.stopRequested&&ownsLegacy(currentSlug)&&identity(true)&&allowFinal&&finalSource(binding)&&DOM.submit()===submit&&
            DOM.email()===emailInput&&emailInput.value===email&&DOM.emailConfirm()===confirm&&(!confirm||confirm.value===email)&&DOM.terms()===terms&&(!terms||terms.checked)&&
            !DOM.errorText()&&!CAP.challengeVisible();
          if (!finalReady()||!DOM.click(submit,finalReady)) {
            UI.status('Final submission boundary interrupted — verify pending before continuing','pending');
            return false;
          }

          UI.status(`Submitted …${cur.slice(-4)} — waiting for confirmation…`, 'pending');
          let deadline = Date.now() + CFG.submitTimeoutMs;
          while (APPCTL.running&&!APPCTL.stopRequested&&ownsLegacy(currentSlug)&&Date.now()<deadline) {
            if (DOM.done()) return false;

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
          if (binding?.bound) return refuseIdentity('fallback-bound');
          if (binding&&!binding.bound) {
            if (!identity(false)) return refuseIdentity('fallback-before');
            DOM.setValue(binding.serial,cur,{enter:true,before:()=>identity(false),guard:()=>{binding.bound=true;return identity(true);}});
            if (!identity(true)) return refuseIdentity('fallback-after');
            await sleep(jitter()); continue;
          }
          if (binding&&(!identity(true)||codeInput!==binding.serial)) return refuseIdentity('fallback-entry');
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

    async run(explicit=false) {
      if (competingEngine()||APPCTL.waking||APPCTL.busy||APPCTL.running||APPCTL.verifying) return;
      UI.ensureCurrentView();
      const stage=merchantStage();
      if (stage==='confirmation') {
        UI.play();
        return APPCTL.observeConfirmation(explicit);
      }
      const state=recoverySnapshot(currentSlug);
      if (state.blocked) {
        UI.play();
        UI.status('Pending verification — verify exact success or explicitly set aside the unknown item on a ready entry page.','pending');
        return;
      }
      if (stage==='email') { manualStageStop(); return; }
      if ((state.held||state.explicit)&&!explicit) {
        UI.status('Queue preserved — explicitly Start / Resume when merchant is ready.','pending');
        return;
      }
      const recovering=state.held||state.explicit;
      const intended=state.rows.find(r=>r.state==='queued'||(state.active?.phase==='processing'&&r.id===state.active.id));
      let binding=recovering&&(!state.active||state.active.id===intended?.id)?recoveryEntry(intended):null;
      // A retained recovery can be genuinely uncertain. Use the merchant's
      // enabled controls personally instead of another script confirmation or retry.
      if (recovering&&!binding&&retainedLineage(state,intended)&&retainedEntry(intended)) {
        UI.status('Retained entry — verify the outcome and complete any merchant challenge personally. If no final submission occurred, use enabled merchant Next. No script retry.','pending');
        return;
      }
      const welcome=recovering&&!binding&&intended&&(!state.active||state.active.id===intended.id)&&readyEntryPage()&&DOM.greeting();
      const welcomeRoot=welcome?PAGE.root():null,welcomeForm=welcome?PAGE.form():null,welcomeURL=location.href;
      const welcomeValid=()=>!!welcome&&readyEntryPage()&&PAGE.root()===welcomeRoot&&PAGE.form()===welcomeForm&&location.href===welcomeURL&&DOM.greeting()===welcome;
      if ((recovering&&!binding&&!welcome)||(!recovering&&!readyEntryPage())||DOM.errorText()||CAP.challengeVisible()) {
        UI.status(CAP.challengeVisible()?'Complete the merchant challenge manually.':DOM.errorText()?'Merchant restriction or error — queue preserved.':stage==='entry'?retainedStopReason(state,intended):'Merchant not ready — use ordinary controls; queue preserved.','pending'); return;
      }
      if (!navigator.locks||window.top!==window||location.protocol!=='https:'||document.visibilityState!=='visible') {
        UI.status('Safe execution context unavailable — queue preserved','pending'); return;
      }
      APPCTL.busy=true; APPCTL.running=true; APPCTL.stopRequested=false; UI.play();
      let acquired=false;
      try {
        await navigator.locks.request(SHARED_LOCK,{mode:'exclusive',ifAvailable:true},async lock=>{
          if (!lock||competingEngine()||APPCTL.stopRequested||!unchangedRecovery(currentSlug,state)||localStorage.getItem(keyFor(currentSlug,'lock'))!==null||
              DOM.errorText()||CAP.challengeVisible()||PAGE.slug()!==currentSlug||(recovering&&!(binding?recoveryIdentity(binding):welcomeValid()))||!LOCK.acquire(currentSlug)) {
            UI.status('Execution ownership or merchant readiness unavailable — queue preserved','pending'); return;
          }
          acquired=true;
          try {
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
            // A reload cannot grant a second retry. Preserve the consumed budget
            // and exclude the exact interrupted pre-submit item on explicit resume.
            if (intended?.v154Retry===1) {
              if (!explicit||!binding||!flagItem(intended,'exhausted',()=>recoveryIdentity(binding))) return;
              binding=recoveryEntry(QUEUE.next(currentSlug));
              if (!binding) return;
            }
            if (state.active?.phase==='processing'&&intended?.v154Retry!==1) {
              const row=state.rows.find(r=>r.id===state.active.id);
              if (!explicit||!checkedTransition(row,'processing','queued','processing',null,RESTRICTION_HOLD,null,()=>recoveryIdentity(binding))) {
                UI.status('Pre-submit recovery uncertain — queue preserved','pending'); return;
              }
            }
            if (DOM.done()) return;
            UI.status('Running '+currentSlug,'pending');
            let currentBinding=binding;
            while (APPCTL.running&&!APPCTL.stopRequested&&ownsLegacy(currentSlug)) {
              const item=await APPCTL.prepareItem(currentBinding);
              if (!item||APPCTL.stopRequested||!ownsLegacy(currentSlug)||!recoveryIdentity(currentBinding)) break;
              if (!(await APPCTL.redeem(item,currentBinding,explicit))) break;
              await sleep(jitter());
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
        await APPCTL.observeConfirmation();
      }
    },

    stop(emergency = false) {
      if (APPCTL.startupTimer!==null) { clearTimeout(APPCTL.startupTimer); APPCTL.startupTimer=null; APPCTL.waking=false; }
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
    run: () => APPCTL.invoke(),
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

  UI.mount();
  const observe=()=>{
    if (!APPCTL.waking&&!APPCTL.running&&!APPCTL.busy&&!APPCTL.verifying&&merchantStage()==='email'&&!recoverySnapshot(currentSlug).blocked) manualStageStop();
    if (APPCTL.startupTimer!==null&&(document.visibilityState!=='visible'||DOM.done()||DOM.errorText()||CAP.challengeVisible()||competingEngine())) APPCTL.stop(false);
    APPCTL.observeConfirmation();
  };
  new MutationObserver(records=>{
    if (records.some(r=>!UI.root.contains(r.target))) observe();
  }).observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['class','hidden','style','aria-hidden','data-slug']});
  document.addEventListener('visibilitychange',observe);
  APPCTL.invoke();
})();

    // End v15.11.
    owner = window.__BS_REWARDS__;
    panel = document.getElementById('bsp');
  });
})();
