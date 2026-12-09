// ==UserScript==
// @name         OTR Redemption Companion
// @namespace    https://github.com/dotsthewarlock/labs
// @version      0.6.0
// @description  Local OTR claim preparation and Zift balance tracking with guarded email assistance.
// @match        https://prepaidrewards.ca/*
// @match        https://zillionsgift.ca/*
// @grant        GM_getValue
// @grant        GM_setValue
// @run-at       document-idle
// @noframes
// ==/UserScript==
(() => {
    'use strict';
    const VERSION = '0.6.0';
    // One explicitly supported campaign. Keep the deployed identity and storage contract.
    const OTR = Object.freeze({
        id: 'CA1126PKIZ', name: 'On the Run', origin: 'https://prepaidrewards.ca',
        key: 'otr:CA1126PKIZ:v1', activationKey: 'otr:activation:v1',
        barcode: /^\d{30}$/, serial: /^\d{15}$/, rewardOrigin: 'https://zillionsgift.ca',
        rewardValue: 15, rewardName: 'Zift',
        eligiblePattern: /\bEligible\s+Card\s*:\s*(\d{30})\b/gi,
        serialPattern: /\bBonus\s+Serial\s+Number\s*:\s*(\d{15})\b/gi,
        successPattern: /Congratulations!/i, rewardPattern: /\$15\s+Zift\s+Zillions\s+of\s+Gifts/i,
        selectors: Object.freeze({ success: '.confirmation-block', form: '.bcr-redemption form#new_workflow_data', wizard: '.wizard-serial-number', errors: '#target_errors .form-error-inner,#target_errors .alert,.form-error-inner', step: '.step.step_active,.step_active', barcode: '#target_codes input:not([type=hidden]),input.wizard-serial-number', modal: '.modal.show,.modal.in' }),
        labels: Object.freeze({ welcome: 'GET MY BONUS', save: 'SAVE', next: 'NEXT', submit: 'SUBMIT', showEmail: 'SHOW & EMAIL CODE', reward: 'VIEW NOW', another: 'CLAIM ANOTHER BONUS' })
    });
    const CAMPAIGN = OTR.id;
    const KEY = OTR.key;
    const campaignMatches = (origin, path, slug) => origin === OTR.origin && (path.split('/')[1] === OTR.id || path === '/' && slug === OTR.id) && (!slug || slug === OTR.id);
    const bonusPath = path => path.startsWith('/' + OTR.id + '/bonuses/');
    const LIMIT = 1000;
    const DIAG_KEY = KEY + ':diagnostics';
    const states = ['queued', 'prepared', 'unresolved', 'claimed', 'received'];
    const events = ['INIT', 'RESTORE', 'IMPORT', 'PAGE_SCAN', 'NAVIGATE', 'FILL', 'SUBMIT', 'CAPTURE', 'STOP', 'SETTINGS', 'BACKUP', 'CLEAR', 'RECEIVED', 'CONTROL', 'ACTION', 'MUTATION', 'PERSIST', 'SCAN'];
    const stages = ['welcome', 'barcode', 'email', 'verification', 'product', 'success', 'unknown', 'error'];
    const reasons = ['MANUAL_REQUIRED', 'AMBIGUOUS', 'NATIVE_ERROR', 'UNSUPPORTED', 'FIELD_CONFLICT', 'STORAGE_FAILURE', 'LOCK_UNAVAILABLE', 'CRYPTO_UNAVAILABLE', 'INVALID_IMPORT', 'MISMATCH', 'TIMEOUT', 'NO_QUEUE', 'EMAIL_REQUIRED', 'UNRESOLVED', 'SAVE_NOT_CONFIRMED', 'NEXT_UNAVAILABLE', 'CONTROL_AMBIGUOUS', 'MANUAL_RECONCILIATION', 'REWARD_CONFLICT', 'SUCCESS_INCOMPLETE', 'DUPLICATE_IMPORT', 'EMPTY_IMPORT', 'INVALID_FORMAT', 'DUPLICATE_REWARD', 'CAMERA_UNSUPPORTED', 'CAMERA_DENIED', 'CAMERA_ERROR', 'SCAN_CANCELLED', 'SCAN_WRONG_LENGTH', 'SCAN_NON_NUMERIC', 'SCAN_MULTIPLE', 'STALE_WRITE', 'ACTIVE_CONFLICT', 'DIAGNOSTIC_FAILURE'];
    const profiles = ['errors', 'standard', 'aggressive'];
    const roles = ['save', 'next', 'barcode', 'email', 'welcome', 'submit'];
    const viewDefaults = () => ({ mode:'compact', tab:'queue', width:'compact' });
    const cleanView = v => ({mode:['compact','wide','closed'].includes(v?.mode)?v.mode:'compact', tab:v?.tab==='results'?'results':'queue', width:v?.width==='wide'?'wide':'compact'});
    const blank = () => ({ schemaVersion: 1, campaign: CAMPAIGN, revision: 0, email: '', autoPrepare: false, diagnosticLevel: 'standard', rows: [], current: null, rewards: [], events: [], view:viewDefaults() });
    const scanFormats = ['code_128','code_39','code_93','itf','codabar','qr_code','data_matrix','pdf417','aztec','ean_13','ean_8','upc_a','upc_e','unknown'];
    const safeScanFormat = x => scanFormats.includes(x) ? x : 'unknown';
    const codeOK = x => typeof x === 'string' && OTR.barcode.test(x);
    const hashOK = x => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x);
    const emailOK = x => typeof x === 'string' && x.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x);
    async function digest(code) {
        const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(CAMPAIGN + ':' + code));
        return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
    }
    function diagnosticEnvironment() { return {browser:/Firefox\//.test(navigator.userAgent)?'Firefox':/Chrome\//.test(navigator.userAgent)?'Chromium':'Other',locks:!!navigator.locks,clipboard:!!navigator.clipboard,camera:!!navigator.mediaDevices?.getUserMedia,nativeDecoder:typeof Reflect.get(window,'BarcodeDetector')==='function'}; }
    function boundedStructures(rows,limit=20) {
        let seen=0;return rows.slice().reverse().map(e=>{if(e.structure&&++seen>limit){const {structure,...rest}=e;return rest;}return e;}).reverse();
    }
    function diagnosticSummary(events,limit) {
        const versions={},types={};for(const e of events){versions[e.version]=(versions[e.version]||0)+1;types[e.event]=(types[e.event]||0)+1;}
        return {eventCount:events.length,limit,retentionAtCapacity:events.length>=limit,firstAt:events[0]?.at??null,lastAt:events.at(-1)?.at??null,versions,types};
    }
    function diagnosticExtras(e) {
        const out={};
        for(const k of ['alertCandidates','visibleAlerts','emptyMessages','matchingMessages','conflictingMessages','duplicateMessages','durationMs','storageMs','droppedEvents','suppressedEvents']){if(Number.isSafeInteger(e[k])&&e[k]>=0&&e[k]<=1000000){out[k]=e[k];}}
        for(const k of ['identityMatched','zeroObserved','headerVisible','bindingChanged','lockAcquired']){if(typeof e[k]==='boolean'){out[k]=e[k];}}
        if(['verified','unchanged','blocked','failed'].includes(e.balanceWrite)){out.balanceWrite=e.balanceWrite;}
        if(['verified','unchanged','blocked','failed'].includes(e.storageReadback)){out.storageReadback=e.storageReadback;}if(['blocked','failed'].includes(e.previousStorage)){out.previousStorage=e.previousStorage;}
        for(const k of ['correlation','workflow']){if(typeof e[k]==='string'&&/^[a-f0-9-]{36}$/i.test(e[k])){out[k]=e[k];}}
        if(e.structure&&typeof e.structure==='object'){
            const n=x=>Number.isSafeInteger(x)&&x>=0&&x<=100000?x:0;
            out.structure={nativeAlertRoots:n(e.structure.nativeAlertRoots),nativeErrorLeaves:n(e.structure.nativeErrorLeaves),emptyAlertRoots:n(e.structure.emptyAlertRoots),nestedCandidates:n(e.structure.nestedCandidates),headerSerials:n(e.structure.headerSerials),headerBalances:n(e.structure.headerBalances),emailFields:n(e.structure.emailFields),confirmationFields:n(e.structure.confirmationFields),saveCandidates:n(e.structure.saveCandidates),nextCandidates:n(e.structure.nextCandidates),enabledSave:n(e.structure.enabledSave),enabledNext:n(e.structure.enabledNext)};
        }
        return out;
    }
    function cleanEvent(e) {
        return { ...diagnosticExtras(e), version: typeof e.version === 'string' && /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(e.version) ? e.version : 'legacy', event: e.event, at: e.at, seq: e.seq, session: e.session, stage: e.stage, outcome: e.outcome,
            ...(roles.includes(e.role) ? { role: e.role } : {}),
            ...(['manual', 'automatic', 'observer'].includes(e.source) ? { source: e.source } : {}),
            ...Object.fromEntries(['visible', 'enabled', 'nativeDisabled', 'nativeEnabled', 'recognitionRejected', 'queued', 'unresolved', 'mutations'].filter(k => Number.isSafeInteger(e[k]) && e[k] >= 0 && e[k] <= 100000).map(k => [k, e[k]])),
            ...(reasons.includes(e.reason) ? { reason: e.reason } : {}),
            ...(e.event === 'SCAN' && scanFormats.includes(e.format) ? { format: e.format } : {}),
            ...Object.fromEntries(e.event === 'SCAN' ? ['decodedLength','digitCount'].filter(k => Number.isSafeInteger(e[k]) && e[k] >= 0 && e[k] <= 4096).map(k => [k, e[k]]) : []),
            ...(stages.includes(e.from) ? { from: e.from } : {}),
            ...(Number.isSafeInteger(e.matches) && e.matches >= 0 ? { matches: e.matches } : {}),
            ...(Number.isSafeInteger(e.durationMs) && e.durationMs >= 0 ? { durationMs: e.durationMs } : {}) };
    }
    // Reward credentials are private workspace data, never diagnostic data.
    function rewardURL(value) {
        try {
            if (typeof value !== 'string') { return false; }
            const u = new URL(value);
            return u.origin === OTR.rewardOrigin && !u.username && !u.password && u.pathname !== '/' && !!u.search && value.length <= 4096;
        } catch { return false; }
    }
    function validateRewards(rows, rewards = []) {
        if (!Array.isArray(rewards) || rewards.length > 5000) { throw Error('INVALID_IMPORT'); }
        const serials = new Set(), ids = new Set();
        return rewards.map(r => {
            if (!r || typeof r.serial !== 'string' || !OTR.serial.test(r.serial) || !hashOK(r.id) || !rows.some(x => x.id === r.id && ['claimed','received'].includes(x.state)) || serials.has(r.serial) || ids.has(r.id) || !rewardURL(r.url) || r.value !== OTR.rewardValue || !Number.isSafeInteger(r.at) || r.at < 0) { throw Error('INVALID_IMPORT'); }
            serials.add(r.serial); ids.add(r.id);
            return { id:r.id, serial:r.serial, url:r.url, value:OTR.rewardValue, at:r.at, used:r.used === true };
        });
    }
    function rewardEvidence(text, links) {
        const cards = [...text.matchAll(OTR.eligiblePattern)];
        const serials = [...text.matchAll(OTR.serialPattern)];
        if (!OTR.successPattern.test(text) || !OTR.rewardPattern.test(text) || cards.length !== 1 || serials.length !== 1 || links.length !== 1 || !rewardURL(links[0])) { return null; }
        return { code:cards[0][1], serial:serials[0][1], url:links[0] };
    }
    async function reconcileReward(workspace, evidence, at) {
        if (!codeOK(evidence?.code) || typeof evidence.serial !== 'string' || !OTR.serial.test(evidence.serial) || !rewardURL(evidence.url)) { throw Error('INVALID_IMPORT'); }
        const id = await digest(evidence.code);
        const prior = workspace.rows.find(r => r.id === id);
        if (prior && prior.last4 !== evidence.code.slice(-4)) { throw Error('REWARD_CONFLICT'); }
        const existing = workspace.rewards.find(r => r.id === id || r.serial === evidence.serial);
        if (existing) {
            if (existing.id !== id || existing.serial !== evidence.serial) { throw Error('REWARD_CONFLICT'); }
            return null; // Keep the original credential, including its parameters.
        }
        const rows = workspace.rows.filter(r => r.id !== id);
        rows.push({ id, last4:evidence.code.slice(-4), state:prior?.state === 'received' ? 'received' : 'claimed', at });
        const other = rows.find(r => r.state === 'prepared' || r.state === 'unresolved');
        return validate({ ...workspace, rows, current:workspace.current || other?.id || id, rewards:[...workspace.rewards,{ id, serial:evidence.serial, url:evidence.url, value:OTR.rewardValue, at }] });
    }
    function validate(w) {
        if (!w || w.schemaVersion !== 1 || w.campaign !== CAMPAIGN || !Number.isSafeInteger(w.revision) || w.revision < 0 || typeof w.autoPrepare !== 'boolean' || !(w.email === '' || emailOK(w.email)) || !Array.isArray(w.rows) || w.rows.length > 5000 || !Array.isArray(w.events) || w.events.length > LIMIT) {
            throw Error('INVALID_IMPORT');
        }
        const seen = new Set(), codes = new Set();
        for (const r of w.rows) {
            if (!r || !hashOK(r.id) || seen.has(r.id) || typeof r.last4 !== 'string' || !/^\d{4}$/.test(r.last4) || !states.includes(r.state) || !Number.isSafeInteger(r.at) || r.at < 0 || (['claimed', 'received'].includes(r.state) ? r.code !== undefined : !codeOK(r.code) || r.code.slice(-4) !== r.last4)) {
                throw Error('INVALID_IMPORT');
            }
            if (r.code && codes.has(r.code)) { throw Error('REWARD_CONFLICT'); }
            if (r.code) { codes.add(r.code); }
            seen.add(r.id);
        }
        const prepared = w.rows.filter(r => r.state === 'prepared');
        if (prepared.length > 1 || (prepared.length === 1 && (w.current !== prepared[0].id || w.rows.some(r => r.state === 'unresolved')))) { throw Error('ACTIVE_CONFLICT'); }
        if (w.current !== null && !seen.has(w.current)) {
            throw Error('INVALID_IMPORT');
        }
        validateEvents(w.events);
        return { schemaVersion: 1, campaign: CAMPAIGN, revision: w.revision, email: w.email, autoPrepare: w.autoPrepare, diagnosticLevel: profiles.includes(w.diagnosticLevel) ? w.diagnosticLevel : 'standard', current: w.current, view:cleanView(w.view),
            rows: w.rows.map(r => ({ id: r.id, last4: r.last4, state: r.state, at: r.at, ...(r.code ? { code: r.code } : {}) })), rewards: validateRewards(w.rows, w.rewards), events: w.events.map(cleanEvent) };
    }
    function validateEvents(entries) {
        if (!Array.isArray(entries) || entries.length > LIMIT) { throw Error('INVALID_IMPORT'); }
        let seq = 0;
        for (const e of entries) {
            if (!e || !events.includes(e.event) || !stages.includes(e.stage) || !['ok', 'stop', 'observed'].includes(e.outcome) || !Number.isSafeInteger(e.at) || e.at < 0 || !Number.isSafeInteger(e.seq) || e.seq <= seq || typeof e.session !== 'string' || !/^[a-f0-9-]{36}$/.test(e.session)) {
                throw Error('INVALID_IMPORT');
            }
            seq = e.seq;
        }
        return entries.map(cleanEvent);
    }
    async function verifyRows(w) {
        for (const r of w.rows) {
            if (r.code && await digest(r.code) !== r.id) {
                throw Error('INVALID_IMPORT');
            }
        }
        return w;
    }
    function merge(old, incoming) {
        old = validate(old); incoming = validate(incoming);
        const rows = new Map(old.rows.map(r => [r.id, r]));
        for (const r of incoming.rows) {
            const prev = rows.get(r.id);
            if (prev && (prev.last4 !== r.last4 || (prev.code && r.code && prev.code !== r.code))) { throw Error('REWARD_CONFLICT'); }
            if (!prev || states.indexOf(r.state) > states.indexOf(prev.state)) {
                rows.set(r.id, r);
            }
        }
        const rewards = [...old.rewards || []];
        for (const r of incoming.rewards || []) {
            const prev = rewards.find(x => x.id === r.id || x.serial === r.serial);
            if (prev && (prev.id !== r.id || prev.serial !== r.serial)) { throw Error('REWARD_CONFLICT'); }
            if (!prev) { rewards.push(r); }
        }
        const prepared = [...rows.values()].filter(r => r.state === 'prepared');
        if (prepared.length > 1) { throw Error('ACTIVE_CONFLICT'); }
        return validate({ ...old, rewards, rows: [...rows.values()], current: prepared[0]?.id || old.current || incoming.current, email: old.email || incoming.email, autoPrepare: old.rows.length ? old.autoPrepare : incoming.autoPrepare, diagnosticLevel: old.rows.length ? old.diagnosticLevel : incoming.diagnosticLevel, view:old.rows.length ? old.view : incoming.view });
    }
    function createStore({ read, write, owns }) {
        let expected = null, loaded = false, revision = 0;
        function assertFresh() {
            if (!owns() || !loaded) { throw Error('LOCK_UNAVAILABLE'); }
            if (read(KEY, null) !== expected) { throw Error('STALE_WRITE'); }
        }
        return {
            async load() {
                if (!owns()) { throw Error('LOCK_UNAVAILABLE'); }
                const raw = read(KEY, null);
                const value = raw === null ? blank() : await verifyRows(validate(JSON.parse(raw)));
                if (!owns() || read(KEY, null) !== raw) { throw Error('STALE_WRITE'); }
                expected = raw; revision = value.revision; loaded = true;
                return value;
            },
            assertFresh,
            commit(next, entries) {
                assertFresh();
                if (next.revision !== revision || revision >= Number.MAX_SAFE_INTEGER) { throw Error('STALE_WRITE'); }
                const candidate = validate({...next, revision:revision+1, events:[]});
                const serialized = JSON.stringify(candidate);
                write(KEY, serialized);
                if (!owns() || read(KEY, null) !== serialized) { throw Error('STORAGE_FAILURE'); }
                expected = serialized; revision = candidate.revision;
                return {...candidate, events:entries};
            }
        };
    }
    // Keep the legacy event field readable; migrate to a distinct bounded sidecar before stripping it.
    function combineEvents(legacy, stored) {
        const seen = new Set();
        const combined = [...validateEvents(legacy), ...validateEvents(stored)].filter(e => {
            const {seq, ...rest} = e;
            const key = JSON.stringify(rest);
            if (seen.has(key)) { return false; }
            seen.add(key); return true;
        });
        combined.sort((a,b) => a.at-b.at || a.seq-b.seq);
        return combined.slice(-LIMIT).map((e,i)=>({...e,seq:i+1}));
    }
    function createDiagnostics({read,write,owns}) {
        let raw = null, ready = false, entries = [];
        function persist(next) {
            if (!owns() || read(DIAG_KEY,null) !== raw) { throw Error('DIAGNOSTIC_FAILURE'); }
            const serialized = JSON.stringify({schemaVersion:1,campaign:CAMPAIGN,events:validateEvents(next)});
            write(DIAG_KEY,serialized);
            if (read(DIAG_KEY,null) !== serialized) { throw Error('DIAGNOSTIC_FAILURE'); }
            raw = serialized; entries = next;
        }
        return {
            load(legacy) {
                raw = read(DIAG_KEY,null);
                let stored = [];
                if (raw !== null) {
                    const data = JSON.parse(raw);
                    if (data.schemaVersion !== 1 || data.campaign !== CAMPAIGN) { throw Error('DIAGNOSTIC_FAILURE'); }
                    stored = validateEvents(data.events);
                }
                entries = legacy.length ? combineEvents(legacy,stored) : stored;
                if (legacy.length) { persist(entries); }
                ready = true; return entries;
            },
            append(pending) {
                if (!ready) { throw Error('DIAGNOSTIC_FAILURE'); }
                let seq = entries.at(-1)?.seq || 0;
                const next = boundedStructures([...entries,...pending.map(e=>cleanEvent({...e,seq:++seq}))].slice(-LIMIT));
                persist(next); return entries;
            }
        };
    }
    function clearCandidate(workspace) {
        if (workspace.rows.some(r=>['prepared','unresolved'].includes(r.state))) { throw Error('ACTIVE_CONFLICT'); }
        return {...blank(),revision:workspace.revision};
    }
    async function appendCodes(workspace, codes, active = () => true) {
        if (!codes.length || codes.some(code => !codeOK(code))) { throw Error('INVALID_FORMAT'); }
        const rows = [...workspace.rows], seen = new Set(rows.map(r => r.id));
        let added = 0;
        for (const code of codes) {
            const id = await digest(code);
            if (!active()) { return null; }
            if (!seen.has(id)) { seen.add(id); rows.push({ id, code, last4: code.slice(-4), state: 'queued', at: Date.now() }); added++; }
        }
        return { rows, added };
    }
    // Report structural evidence only; never return the decoded credential.
    function scanEvidence(result) {
        const value = typeof result?.rawValue === 'string' ? result.rawValue : '';
        const decodedLength = Math.min(value.length,4096);
        const digitCount = Math.min((value.match(/[0-9]/g) || []).length,4096);
        const format = safeScanFormat(result?.format);
        const reason = /^[0-9]+$/.test(value) ? 'SCAN_WRONG_LENGTH' : 'SCAN_NON_NUMERIC';
        return { reason, format, decodedLength, digitCount };
    }
    function scanMessage(e) {
        const length = e.decodedLength === 4096 ? '4096+' : String(e.decodedLength);
        const digits = e.digitCount === 4096 ? '4096+' : String(e.digitCount);
        return e.reason === 'SCAN_WRONG_LENGTH'
            ? `Detected ${length} digits (${e.format}); expected 30. Aim at the eligible card barcode.`
            : `Detected ${length} characters (${digits} digits, ${e.format}); expected exactly 30 digits.`;
    }
    // Scanner: one session, no storage or native-form access. Late permission grants are stopped.
    function createScanner({ acquire, decoder, video, show, hide, report, accept, schedule, evidence = () => {}, unschedule, delay, timeout = 60000 }) {
        let current = null;
        const stopTracks = stream => { for (const track of stream?.getTracks() || []) { track.stop(); } };
        function finish(run, reason) {
            if (current !== run) { return; }
            current = null;
            unschedule(run.timer); stopTracks(run.stream); video.srcObject = null; hide(); run.resolve(reason);
        }
        async function execute(run) {
            const active = () => current === run;
            try {
                const detect = await decoder();
                if (!active()) { return; }
                const stream = await acquire();
                if (!active()) { stopTracks(stream); return; }
                run.stream = stream; video.srcObject = stream; await video.play();
                while (active()) {
                    const results = await detect(video);
                    if (!active()) { return; }
                    const codes = [...new Set(results.map(r => r.rawValue).filter(codeOK))];
                    const note = info => {
                        const key = JSON.stringify(info);
                        if (run.seen.has(key) || run.seen.size >= 8) { return; }
                        run.seen.add(key); evidence(info);
                    };
                    if (codes.length > 1) { report('Show only one barcode.'); note({reason:'SCAN_MULTIPLE',matches:codes.length}); }
                    else if (codes.length === 1 && codes[0] !== run.last) {
                        run.last = codes[0];
                        const accepted = await accept(codes[0], active);
                        if (!active()) { return; }
                        if (accepted) { finish(run, 'ok'); return; }
                        report('Barcode already known. Show a different barcode.');
                    } else if (!codes.length && results.length) {
                        const info = scanEvidence(results[0]);
                        report(scanMessage(info)); note(info);
                    }
                    await delay(180);
                }
            } catch (error) {
                finish(run, error.message === 'CAMERA_UNSUPPORTED' ? 'CAMERA_UNSUPPORTED' : ['NotAllowedError','SecurityError'].includes(error.name) ? 'CAMERA_DENIED' : 'CAMERA_ERROR');
            }
        }
        return {
            start() {
                if (current) { return Promise.resolve('SCAN_CANCELLED'); }
                return new Promise(resolve => {
                    const run = { resolve, stream:null, last:null, timer:null, seen:new Set() }; current = run;
                    show(); run.timer = schedule(() => finish(run, 'TIMEOUT'), timeout); void execute(run);
                });
            },
            cancel() { if (current) { finish(current, 'SCAN_CANCELLED'); } }
        };
    }
    // Browser adapter. The model above is independently exercised by the test harness.
    if (location.origin === OTR.rewardOrigin) { void startZiftAdapter().catch(()=>{}); return; }
    const campaignOK = () => campaignMatches(location.origin, location.pathname, document.body.dataset.slug);
    if (!campaignOK()) {
        // Separate, non-operational startup record: never read or write claim workspace.
        GM_setValue(OTR.activationKey, JSON.stringify({ version: VERSION, outcome: 'UNSUPPORTED', at: Date.now() }));
        return;
    }
    const $ = (s, root = document) => root.querySelector(s);
    const all = (s, root = document) => [...root.querySelectorAll(s)];
    const visible = e => !!e && e.isConnected && e.getClientRects().length > 0 && getComputedStyle(e).visibility === 'visible' && !e.closest('[hidden],[aria-hidden="true"]');
    const editable = e => visible(e) && !e.disabled && !e.readOnly;
    const unique = items => items.length === 1 ? items[0] : null;
    const label = e => (e.value || e.textContent || '').trim().toUpperCase();
    function page() {
        if (!campaignOK()) {
            return { stage: 'unknown' };
        }
        const success = $(OTR.selectors.success);
        if (visible(success)) {
            return { stage: 'success', success };
        }
        const successScope = $('main') || document.body;
        if (bonusPath(location.pathname) && OTR.successPattern.test(successScope.innerText || '')) {
            return { stage: 'success', success:successScope };
        }
        const form = $(OTR.selectors.form);
        if (!form || !$(OTR.selectors.wizard, form)) {
            return { stage: 'unknown' };
        }
        if (all(OTR.selectors.errors, form).some(e => visible(e) && e.textContent.trim())) {
            return { stage: 'error', form };
        }
        const scope = $(OTR.selectors.step, form) || form;
        const controls = all('button,input,a', scope).filter(visible);
        const welcome = unique(controls.filter(e => label(e) === OTR.labels.welcome && !e.disabled));
        const barcode = unique(all(OTR.selectors.barcode, scope).filter(e => visible(e) && ['text','tel','number'].includes(e.type)));
        const emails = all('input[type=email]', scope).filter(visible);
        const next = unique(controls.filter(e => label(e) === OTR.labels.next && !e.disabled && !e.matches(':disabled') && e.getAttribute('aria-disabled') !== 'true'));
        const saveControls = controls.filter(e => label(e) === OTR.labels.save);
        // Recognize the native Save for observation only, including default-submit buttons.
        const nativeSave = unique(saveControls.filter(e => !e.disabled && !e.matches(':disabled') && e.getAttribute('aria-disabled') !== 'true'));
        const nextControls=controls.filter(e=>label(e)===OTR.labels.next);
        const nativeEnabled=e=>!e.disabled&&!e.matches(':disabled')&&e.getAttribute('aria-disabled')!=='true';
        const evidence = { save: saveControls.length, next: nextControls.length, nativeSave: nativeSave ? 1 : 0, nextEnabled: next ? 1 : 0,
            saveNativeEnabled:saveControls.filter(nativeEnabled).length,nextNativeEnabled:nextControls.filter(nativeEnabled).length };
        const submit = unique(controls.filter(e => label(e) === OTR.labels.submit || label(e) === OTR.labels.showEmail || e.name === 'commit'));
        if (welcome) {
            return { stage: 'welcome', form, welcome };
        }
        if (visible($(OTR.selectors.modal)) && /which product did you purchase/i.test($(OTR.selectors.modal).textContent)) {
            return { stage: 'product', form };
        }
        if (emails.length === 2) {
            return { stage: 'email', form, emails, submit };
        }
        if (barcode) {
            return { stage: 'barcode', form, scope, barcode, next, nativeSave, evidence };
        }
        return { stage: 'unknown', form };
    }
    let w = blank();
    let held = false, fatal = false, busy = false, paused = false;
    let rowSignature = '', pendingView = null, actionIntent = 'native', viewReady = false;
    const effectiveView = () => cleanView({...w.view,...pendingView});
    let contextBuffer = [];
    let progression = null, autoDispatch = null;
    let lastControlSignature = '', captureChecked = false, successReady = false;
    let captureAttempts = 0, captureStarted = 0, captureDirty = true, captureLast = 0;
    let mutationCount = 0, lastMutationLog = 0;
    let bound = null, lastStage = 'unknown', autoKey = '', release;
    const owned = new WeakMap();
    const session = crypto.randomUUID();
    const owns = () => held && !fatal && campaignOK();
    const store = createStore({read:GM_getValue,write:GM_setValue,owns});
    const diagnostics = createDiagnostics({read:GM_getValue,write:GM_setValue,owns});
    let diagnosticFailed = false;
    const host = document.createElement('div');
    // View: isolated markup, local DOM rendering, named controller actions.
    host.style.cssText = 'position:fixed;right:0;top:0;z-index:2147483646;pointer-events:none';
    document.body.append(host);
    const ui = host.attachShadow({ mode: 'closed' });
    // Trusted local SVG paths only; never interpolate workspace values into SVG markup.
    const Icons = sharedIconDefinitions();
    const svgIcon = name => `<svg class="svgIcon" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${Icons[name] || Icons.info}</svg>`;
    const iconLabel = (node,label,name) => {
        if(node.dataset.iconLabel===label+'|'+name){return;}
        node.textContent=label;
        if(name){node.insertAdjacentHTML('afterbegin',svgIcon(name));}
        node.dataset.iconLabel=label+'|'+name;
    };
    ui.innerHTML = `<style>
      :host{font:14px/1.45 system-ui,sans-serif;color:#17212a;--surface:#f8fafc;--tonal:#e7eef6;--ink:#17212a;--muted:#4b5d70;--primary:#244e78;--line:#ccd7e2;--space:8px}
      *{box-sizing:border-box} [hidden]{display:none!important}
      section{pointer-events:auto;width:min(340px,100vw);height:100dvh;overflow:auto;overscroll-behavior:contain;background:var(--surface);border-left:1px solid var(--line);padding:0;box-shadow:-4px 0 20px #0002;transition:transform .18s ease}
      :host([data-mode=wide]) section{width:min(720px,100vw)}
      :host([data-mode=closed]) section{transform:translateX(100%);visibility:hidden;pointer-events:none;transition:transform .18s ease,visibility 0s .18s}
      #edge{display:none;pointer-events:auto;position:fixed;right:0;top:clamp(0px,96px,calc(100dvh - 48px));width:48px;height:48px;padding:0;border-radius:14px 0 0 14px;background:var(--primary);color:white;box-shadow:0 2px 8px #0003;align-items:center;justify-content:center}
      :host([data-mode=closed]) #edge{display:flex}
      #edgeCount,#edgeAttention{position:absolute;min-width:18px;height:18px;line-height:18px;border-radius:10px;font-size:11px;font-weight:700;text-align:center;background:#fff;color:var(--primary);padding:0 3px;box-shadow:0 0 0 1px var(--primary)}#edgeCount{right:2px;bottom:2px}#edgeAttention{top:2px;right:2px;background:#ffe3a3;color:#603d00}
      .svgIcon{flex:none;vertical-align:middle;display:inline-block;width:20px;height:20px;pointer-events:none}#edge>.svgIcon,.iconButton>.svgIcon{width:24px;height:24px}.brand{display:flex;align-items:center;gap:8px;min-width:0}.brandMark{display:grid;place-items:center;background:var(--primary);color:white;width:36px;height:36px;border-radius:10px;flex:none}.brandText{min-width:0}.brandText strong{display:block;line-height:1.2;overflow-wrap:normal}.brandMark .svgIcon{width:24px;height:24px}button:has(>.svgIcon){display:inline-flex;align-items:center;justify-content:center;gap:6px}button[hidden]{display:none!important}.menuActions button:has(>.svgIcon){justify-content:flex-start}.menuActions .svgIcon{width:18px;height:18px}.item .itemText{display:flex;flex-direction:column;justify-content:center}.empty>.svgIcon{width:28px;height:28px;margin-bottom:6px;color:var(--primary)}#status{display:flex;align-items:flex-start;gap:8px}#status>.svgIcon{margin-top:1px}#status[data-tone=success]{background:#e5f3e9;color:#215d36}#status[data-tone=warning]{background:#fff0d5;color:#714600}.group>summary .svgIcon{margin-right:6px}
      @media(max-width:360px){.brandMark{width:30px;height:30px}.brandMark .svgIcon{width:20px;height:20px}.brand{gap:6px}.itemActions>button>.svgIcon{width:16px;height:16px}}
      @media(prefers-reduced-motion:reduce){section,:host([data-mode=closed]) section{transition:none}}
      header,.toolbar,.item,.tabs,.headerActions{display:flex;align-items:center;gap:8px}header{justify-content:space-between;margin:0;padding:12px 16px;position:sticky;top:0;z-index:5;background:var(--surface);box-shadow:0 1px 0 var(--line)} .content{padding:16px}header strong{font-size:15px;font-weight:650}header small{margin-top:2px}.headerActions{gap:4px;flex-shrink:0}
      button,input,textarea,select{font:inherit;color:inherit}button{min-height:48px;padding:8px 12px;border:0;border-radius:22px;background:var(--tonal);color:var(--ink);cursor:pointer;font-weight:550;overflow-wrap:anywhere}button:disabled{opacity:.5;cursor:default}button:focus-visible,summary:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible{outline:3px solid #476e99;outline-offset:2px}
      .iconButton{width:48px;flex:none;padding:4px;font-size:19px;background:transparent}.toolbar{flex-wrap:wrap;margin-top:8px}.toolbar button{flex:1 1 auto}.primary{width:100%;min-height:48px;background:var(--primary);color:white;font-weight:650}.secondary{background:transparent;color:var(--primary)}
      small,.muted{display:block;color:var(--muted);font-size:13px}#status{margin:12px 0;overflow-wrap:anywhere;padding:10px 12px;background:#eef3f8;border-radius:12px}#counts{display:grid;grid-template-columns:1fr 1fr;gap:8px}.metric{background:var(--tonal);border-radius:14px;padding:12px;min-width:0}.metric strong{display:block;font-size:24px;line-height:1.2;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}.metric small{margin-top:4px}
      .tabs{margin:16px 0 12px;background:#e7eef6;border-radius:24px;padding:4px}.tabs button{flex:1;background:transparent;min-width:0}.tabs button[aria-pressed=true],button[aria-pressed=true]{background:var(--primary);color:white}.item{align-items:center;justify-content:space-between;border-bottom:1px solid var(--line);padding:12px 0;min-width:0}.item .itemText{flex:1;min-width:0;overflow-wrap:anywhere}.item strong{display:block;font-weight:650}.item .menu{flex:none;position:relative}.item .menu summary{width:48px;min-height:48px;display:grid;place-items:center;padding:0;border-radius:22px;background:var(--tonal);font-size:20px;list-style:none}.item .menu summary::-webkit-details-marker{display:none}.menuActions{position:absolute;right:0;top:100%;z-index:4;display:grid;min-width:156px;max-width:calc(100vw - 48px);padding:4px;background:var(--surface);border:1px solid var(--line);border-radius:12px;box-shadow:0 4px 16px #0003}.menu[data-above] .menuActions{top:auto;bottom:100%}.menuActions button{background:transparent;text-align:left;border-radius:8px}.menuActions button:hover{background:var(--tonal)}.itemActions{display:flex;align-items:center;gap:4px;flex:none}.itemActions>button{padding:8px 8px;max-width:124px}.item{gap:4px}.itemText small{font-size:13px}
      textarea,input[type=email],select{width:100%;max-width:100%;padding:10px;border:1px solid #8497aa;border-radius:8px;background:white;margin-top:6px}textarea{min-height:96px;resize:vertical}label{display:block}input[type=checkbox]{width:18px;height:18px;accent-color:var(--primary);vertical-align:middle}.field{margin:12px 0}details.group{margin-top:8px}details.group>summary{color:var(--primary)}.settingsSection{padding:12px;background:var(--tonal);border-radius:12px;margin:12px 0}.settingsSection button:not(.danger){background:var(--surface)}.settingsSection h3{font-size:14px;margin:0 0 8px}.panelTools{display:flex;flex-wrap:wrap;align-items:center;gap:8px}.panelTools>details{flex-basis:100%}.addForm{padding:12px;background:var(--tonal);border-radius:12px;margin:12px 0}.addForm>summary,.addForm:not([open]){display:none}.workspacePanel .empty{padding:16px 8px}.workspacePanel .listArea{margin-bottom:8px}summary{cursor:pointer;padding:12px 0;min-height:48px;font-weight:600}.groupContent{padding-bottom:8px}.empty{color:var(--muted);padding:20px 8px;text-align:center;line-height:1.5}.empty strong{display:block;color:var(--ink);margin-bottom:4px}.danger{color:#9b2323;background:#fbe9e9}#settings{margin-top:24px}.notice{font-size:13px;color:var(--muted);margin:12px 0 0}.actionArea{margin:12px 0}.actionArea:has(>button[hidden]){display:none}.panelTools{min-width:0}.listArea{min-width:0}
      @media(min-width:640px){:host([data-mode=wide]) .workspacePanel .listArea{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}:host([data-mode=wide]) .listArea:has(> :only-child){grid-template-columns:1fr}:host([data-mode=wide]) .item{padding:12px;background:var(--tonal);border-radius:12px;border:0}:host([data-mode=wide]) .panelTools{justify-content:flex-start}:host([data-mode=wide]) .addForm{max-width:520px}}
      @media(max-width:360px){.content{padding:12px}header{margin:0;padding:8px 12px;top:0}.headerActions{gap:0}header strong{font-size:15px}.toolbar button{flex-basis:100%}.itemActions>button{max-width:90px;padding:6px}.item .menu summary{width:48px}}
      #scanDialog{pointer-events:auto;position:fixed;inset:0;width:min(480px,calc(100vw - 24px));max-height:90dvh;overflow:auto;border:1px solid #789;border-radius:16px;padding:16px;background:#f8fafc;color:#17212a} #scanDialog::backdrop{background:#0009} #scanVideo{width:100%;max-height:55dvh;background:#111;border-radius:8px} #scanStatus{min-height:2em;overflow-wrap:anywhere}
      ${sharedPresentationCSS()}
      .content{padding:12px}.item{padding:8px 0}.itemActions>button{font-size:13px;min-height:48px}.item strong{font-variant-numeric:tabular-nums}.tabs{margin:8px 0}
      :host([data-mode=wide]) .workspacePanel .listArea{display:block!important}.addForm{margin-top:4px}
      @media(max-width:360px){.content{padding:10px}.rrControls .iconButton{width:48px}.itemActions>button{max-width:90px}}
    </style>
    <button id="edge" aria-label="Open Reward Redemption" title="Open Reward Redemption" aria-controls="tray" aria-expanded="false">${svgIcon('gift')}<span id="edgeCount" hidden></span><span id="edgeAttention" hidden aria-hidden="true">!</span></button>
    <section id="tray" aria-label="Reward Redemption workspace">
      <header class="rrHeader"><div class="rrTitle"><span class="brandMark">${svgIcon('gift')}</span><div class="brandText"><strong>Reward Redemption</strong><small>${OTR.name} · Claim rewards</small></div></div>
      <div class="rrControls"><button id="addCards" class="rrImport" aria-controls="addPanel" aria-expanded="false">Import</button><button class="iconButton" id="settingsOpen" aria-label="Settings" aria-controls="settings" aria-expanded="false">${svgIcon('settings')}</button><button class="iconButton" id="side" aria-label="Move drawer">↔</button><button class="iconButton" id="compact" aria-label="Expand tray width" title="Expand tray width">${svgIcon('expand')}</button><button class="iconButton" id="minimize" aria-label="Minimize tray" title="Minimize tray">${svgIcon('close')}</button></div>
      <div class="rrBalance"><div class="rrBalanceLine"><small>Verified remaining</small><strong id="rewardTotal">—</strong></div><small id="claimCount">0 verified · 0 unverified</small><small><span id="queueCount">0</span> waiting · <span id="reviewCount">None need review</span></small></div></header>
      <div class="content"><div id="claimPhase" class="rrState" role="status">Initializing…</div>
      <div id="status" role="status">Initializing…</div>
      <div class="actionArea"><button id="action" class="primary" disabled>Initializing</button></div>
      <nav class="tabs" aria-label="Workspace views"><button id="queueTab" aria-controls="queuePanel">Queue</button><button id="resultsTab" aria-controls="resultsPanel">Rewards</button></nav>
      <div id="queuePanel" class="workspacePanel"><details class="addForm" id="addPanel"><summary>Add cards</summary><label for="paste">Barcodes <small>One 30-digit barcode per line</small></label><textarea id="paste" placeholder="Paste barcodes here" spellcheck="false" autocomplete="off"></textarea><div class="toolbar"><button id="import">${svgIcon('plus')}Add to queue</button><button id="scan">${svgIcon('scan')}Scan barcode</button><button id="queueFileButton">${svgIcon('upload')}Import file</button></div><input id="queueFile" type="file" accept=".txt,.csv,.tsv" hidden></details><div id="rows" class="listArea"></div><div class="panelTools"><button id="queueExport" class="secondary" hidden>${svgIcon('download')}Export queue</button></div></div>
      <div id="resultsPanel" class="workspacePanel" hidden><div id="rewardRows" class="listArea"></div><div class="panelTools"><details class="group" id="rewardExportPanel"><summary>${svgIcon('download')}Export rewards</summary><div class="toolbar"><button id="rewards">JSON</button><button id="rewardCSV">CSV</button></div><p class="notice">Contains private reward links.</p></details><button id="rewardImport" class="secondary">${svgIcon('upload')}Import rewards</button><input id="rewardFile" type="file" accept=".json,.csv,.tsv" hidden></div></div>
      <details id="settings" class="group"><summary>${svgIcon('settings')}Settings</summary><div class="groupContent"><label class="field"><input id="auto" type="checkbox"> Automatically prepare fields</label><label class="field">Reward email<input id="email" type="email" autocomplete="off"></label><button id="save">Save email</button><div id="recoveryPanel" class="settingsSection" hidden><h3>Claim recovery</h3><p id="recoveryHint"></p><button id="received">Confirm reward received</button><p class="notice">Only confirm a reward you received independently.</p></div><div class="settingsSection"><h3>Private backup &amp; restore</h3><div class="toolbar"><button id="backup">${svgIcon('download')}Back up all records</button><button id="restore">${svgIcon('upload')}Restore / merge</button><button id="legacyBackup">${svgIcon('download')}Workspace-only backup</button><input id="file" type="file" accept=".json" hidden></div><p class="notice">Keep backup files private.</p></div><details class="group"><summary>Advanced tools</summary><label>Diagnostic detail<select id="level"><option value="errors">Errors only</option><option value="standard">Standard</option><option value="aggressive">Aggressive</option></select></label><div class="toolbar"><button id="diag">${svgIcon('download')}Export diagnostics</button></div><p class="notice">Version ${VERSION} · Technical logs exclude reward credentials.</p><div class="settingsSection"><h3>Reset workspace</h3><button id="clear" class="danger">${svgIcon('trash')}Clear workspace</button></div></details></div></details>
      <p class="notice">Private, local workspace · Verification, terms and submission remain manual.</p></div>
    </section><dialog id="scanDialog" aria-labelledby="scanTitle"><h2 id="scanTitle">Scan one barcode</h2><video id="scanVideo" autoplay muted playsinline></video><p id="scanStatus" role="status">Point the camera at the 30-digit barcode.</p><button id="scanCancel">Cancel</button></dialog>`;
    const el = id => ui.getElementById(id);
    const displayMessage = text => ({'Zift reward already captured.':'Your reward is saved in Rewards.', 'Zift reward captured. Private reward export available.':'Your reward has been saved.', 'Capture stopped: TIMEOUT':'No barcode captured. Try again or paste the barcode.', 'Capture stopped: CAMERA_DENIED':'Camera permission was denied. Allow access or paste the barcode.', 'Capture stopped: CAMERA_ERROR':'Camera unavailable. Try another camera or paste the barcode.', 'Native barcode decoding unavailable. Paste or import a barcode instead.':'This browser cannot scan barcodes. Paste or import a barcode instead.', 'All barcodes already known.':'These cards are already in your workspace.', 'Review imported file, then click Import.':'Review the barcodes, then choose Add to queue.'}[text] || text);
    const status = text => {
        const msg=displayMessage(text)+(diagnosticFailed?' (Technical logs could not be saved.)':'');
        const tone=diagnosticFailed||/failed|unavailable|could not|stopped|denied|timeout|do not resubmit|needs review|cannot scan|no barcode captured|conflict/i.test(msg)?'warning':/reward (?:is saved|has been saved)|imported|preference saved|receipt recorded|link copied|records merged|backup merged/i.test(msg)?'success':'info';
        el('status').dataset.tone=tone;iconLabel(el('status'),msg,tone==='success'?'check':tone==='warning'?'warning':'info');
    };
    const stateLabel = state => ({queued:'Waiting',prepared:'In progress',unresolved:'Needs review',claimed:'Claimed',received:'Received'})[state] || 'Unknown';
    const View = {
        button(label, action, disabled=false) {
            const b=document.createElement('button'); b.type='button'; iconLabel(b,label,({'Open reward':'external','Copy private link':'copy','Move up':'up','Move down':'down','Remove card':'trash','Mark used':'check','Mark unused':'info'})[label]); b.disabled=disabled; b.onclick=action; return b;
        },
        menu(label, buttons) {
            const d=document.createElement('details'), summary=document.createElement('summary'), body=document.createElement('div');
            d.className='menu'; summary.innerHTML=svgIcon('more'); summary.setAttribute('aria-label',label); body.className='menuActions'; body.append(...buttons); d.append(summary,body);
            d.addEventListener('toggle',()=>{if(d.open&&d.isConnected){for(const other of ui.querySelectorAll('.menu[open]')){if(other!==d){other.open=false;}}d.toggleAttribute('data-above',summary.getBoundingClientRect().bottom+body.offsetHeight>window.innerHeight-8);}});
            for(const button of buttons){button.addEventListener('click',()=>{d.open=false;summary.focus();});}return d;
        },
        item(title, detail) {
            const d=document.createElement('div'), t=document.createElement('div'), strong=document.createElement('strong'), sub=document.createElement('small');
            d.className='item'; t.className='itemText'; strong.textContent=title; sub.textContent=detail; t.append(strong,sub); d.append(t); return d;
        },
        list(id, signature, build) {
            const root=el(id);
            if(root.dataset.signature===signature){return;}
            const focused=ui.activeElement, row=focused&&root.contains(focused)?focused.closest('[data-row]'):null;
            const key=row?.dataset.row, index=row?Array.from(row.querySelectorAll('button,summary')).indexOf(focused):-1;
            const opened=Array.from(root.querySelectorAll('[data-row]')).find(d=>d.querySelector('.menu[open]'))?.dataset.row;
            root.replaceChildren(...build());root.dataset.signature=signature;
            for(const d of root.querySelectorAll('[data-row]')){
                if(d.dataset.row===opened){const menu=d.querySelector('.menu');if(menu){menu.open=true;}}
                if(d.dataset.row===key){const group=d.closest('details.group');if(group){group.open=true;}const target=d.querySelectorAll('button,summary')[index];(target&&!target.disabled?target:d.querySelector('summary'))?.focus();}
            }
            if(key&&!Array.from(root.querySelectorAll('[data-row]')).some(d=>d.dataset.row===key)){el(id==='rows'?'addCards':'resultsTab').focus();}
        },
        render(model, actions) {
            host.dataset.mode=model.view.mode;
            el('tray').inert=model.view.mode==='closed';
            el('edge').setAttribute('aria-expanded',String(model.view.mode!=='closed'));
            const edgeLabel='Open Reward Redemption'+(model.queued?', '+model.queued+' cards waiting':'')+(model.unresolved?', claims need review':'');
            el('edge').setAttribute('aria-label',edgeLabel);el('edge').title=edgeLabel;
            el('edgeCount').hidden=!model.queued;el('edgeCount').textContent=model.queued>99?'99+':String(model.queued);
            el('edgeAttention').hidden=!model.unresolved;
            const widthLabel=model.view.width==='wide'?'Use compact width':'Expand tray width';el('compact').setAttribute('aria-label',widthLabel);el('compact').title=widthLabel;iconLabel(el('compact'),'',model.view.width==='wide'?'compact':'expand');
            el('queuePanel').hidden=model.view.tab!=='queue'; el('resultsPanel').hidden=model.view.tab!=='results';
            el('queueTab').setAttribute('aria-pressed',String(model.view.tab==='queue')); el('resultsTab').setAttribute('aria-pressed',String(model.view.tab==='results'));
            el('queueTab').textContent='Queue'; el('resultsTab').textContent='Rewards';
            el('queueCount').textContent=String(model.queued); el('reviewCount').textContent=model.unresolved?model.unresolved+' need review':'None need review';
            const summary=balanceSummary(model.balances||[],model.rewards.length);el('rewardTotal').textContent=summary.amount;el('claimCount').textContent=summary.detail+' · $'+(model.rewards.length*OTR.rewardValue)+' face value';
            this.list('rows',JSON.stringify([model.rows,model.current,model.disabled]),()=>model.rows.filter(x=>!['claimed','received'].includes(x.state)).map(x=>{
                const d=this.item('Card •••• '+x.last4,stateLabel(x.state)+(x.id===model.current?' · Selected':''));
                const disabled=model.disabled||x.state!=='queued'||model.rows.some(y=>['prepared','unresolved'].includes(y.state));
                const select=this.button('Select',()=>actions.select(x.id),disabled); select.setAttribute('aria-pressed',String(x.id===model.current));
                const i=model.rows.indexOf(x), controls=document.createElement('div'); controls.className='itemActions';d.dataset.row=x.id;controls.append(select,this.menu('More actions for card ending '+x.last4,[this.button('Move up',()=>actions.move(x.id,-1),disabled||model.rows[i-1]?.state!=='queued'),this.button('Move down',()=>actions.move(x.id,1),disabled||model.rows[i+1]?.state!=='queued'),this.button('Remove card',()=>actions.remove(x.id),disabled)]));d.append(controls); return d;
            }));
            this.list('rewardRows',JSON.stringify([model.rows,model.rewards,model.balances,model.disabled]),()=>{const completed=[],active=[];for(const x of model.rows.filter(x=>['claimed','received'].includes(x.state))){
                const r=model.rewards.find(y=>y.id===x.id),balance=(model.balances||[]).find(b=>b.id===x.id),d=this.item(r?(balance&&balance.cents!==null?'$'+(balance.cents/100).toFixed(2)+(['Balance needs review','Zero needs confirmation'].includes(balance.status)?' last confirmed':' remaining'):'Balance not verified'):stateLabel(x.state),'Card •••• '+x.last4+(r?(balance?.status==='Fully redeemed'?'':r.used?' · Manually marked used':''):' · No saved link'));
                if (r&&balance) { const detail=document.createElement('small');detail.textContent=balance.status+' · $'+OTR.rewardValue+' original'+(balance.cents===null?'':' · observed '+new Date(balance.at).toLocaleString());d.children[0].append(detail);if(balance.status==='Fully redeemed'&&balance.recordedCents<OTR.rewardValue*100){const note=document.createElement('small');note.textContent='Purchase history incomplete';d.children[0].append(note);}if(balance.orders?.length){const group=document.createElement('details'),summary=document.createElement('summary');summary.textContent='Orders ('+balance.orders.length+')';group.append(summary);for(const order of balance.orders){const item=document.createElement('small');item.textContent='$'+(order.total/100).toFixed(2)+' · '+order.merchant+' · '+new Date(order.at).toLocaleDateString()+' · Order ending '+order.last4;group.append(item);}d.children[0].append(group);} }
                d.dataset.row=x.id;if(r){const controls=document.createElement('div');controls.className='itemActions';const open=this.button('Open reward',()=>actions.open(r.id),model.disabled),more=[this.button('Copy private link',()=>actions.copy(r.id),model.disabled),this.button(r.used?'Mark unused':'Mark used',()=>actions.used(r.id),model.disabled)];if(balance?.status==='Fully redeemed'){more.unshift(open);}else{controls.append(open);}controls.append(this.menu('More actions for reward ending '+x.last4,more));d.append(controls);} (balance?.status==='Fully redeemed'?completed:active).push(d);
            }if(completed.length){const group=document.createElement('details'),summary=document.createElement('summary');group.className='group';summary.textContent='Completed rewards ('+completed.length+')';group.append(summary,...completed);try{group.open=sessionStorage.getItem('rr:otr-history-open')==='true';group.addEventListener('toggle',()=>sessionStorage.setItem('rr:otr-history-open',String(group.open)));}catch{/* optional preference */}active.push(group);}return active;});
            for (const [id,title,message] of [['rows','No cards waiting','Add a purchased card to claim your next reward.'],['rewardRows','No saved rewards','Rewards appear here after a successful claim.']]) {
                if (!el(id).children.length) { const empty=document.createElement('div'), heading=document.createElement('strong'), text=document.createElement('div'); empty.className='empty'; heading.textContent=title; text.textContent=message; empty.append(heading,text); empty.insertAdjacentHTML('afterbegin',svgIcon(id==='rows'?'scan':'gift')); el(id).append(empty); }
            }
        }
    };
    const recoveryMessages = Object.freeze({
        AMBIGUOUS:'The claim could not be matched safely. Review the barcode on the website.',
        INVALID_IMPORT:'This file or value could not be imported. Check its format and try again.',
        INVALID_FORMAT:'Use one 30-digit barcode per line, or a supported export file.',
        EMPTY_IMPORT:'Add at least one barcode first.', DUPLICATE_IMPORT:'These cards are already in your workspace.',
        EMAIL_REQUIRED:'Enter and save your reward email in Settings.', NO_QUEUE:'Add a purchased card first.',
        UNRESOLVED:'Review the previous claim before starting another.', ACTIVE_CONFLICT:'Finish or reconcile the current claim before changing the workspace.',
        REWARD_CONFLICT:'The imported reward conflicts with an existing record. Nothing was merged.',
        SAVE_NOT_CONFIRMED:'The website has not confirmed Save. Review its barcode step before continuing.', NEXT_UNAVAILABLE:'The website is not ready to continue.', CONTROL_AMBIGUOUS:'More than one matching control was found. Continue on the website.',
        FIELD_CONFLICT:'A website field already contains a different value. Review it before continuing.', MISMATCH:'The website value did not match the selected card. Review the barcode.',
        TIMEOUT:'The website did not respond in time. Review the current step; do not resubmit.', MANUAL_RECONCILIATION:'Review the existing claim before retrying a step.',
        STALE_WRITE:'The workspace changed in another session. Reload before editing.', LOCK_UNAVAILABLE:'Close other companion tabs, then reload.', STORAGE_FAILURE:'The workspace could not be saved. Back up your data before reloading.',
        DIAGNOSTIC_FAILURE:'Technical logs could not be saved. Your private backup is available.', UNSUPPORTED:'This page is not supported. Continue only on the matching campaign.', NATIVE_ERROR:'Review the error shown on the website.',
        MANUAL_REQUIRED:'Complete this step on the website.', CRYPTO_UNAVAILABLE:'This browser cannot safely identify cards.'
    });
    const recoveryMessage = reason => recoveryMessages[reason] || 'This action could not be completed safely. Review the current page.';
    function checkFresh() {
        try { store.assertFresh(); }
        catch (error) { fatal = true; throw error; }
    }
    function save(next) {
        checkFresh();
        // Validate before the write; rejected domain candidates must not poison the workspace.
        try { const started=performance.now();w = store.commit(next, w.events);log('PERSIST',page().stage,'ok',{storageReadback:'verified',storageMs:Math.round(performance.now()-started)}); }
        catch (error) {
            if (!['INVALID_IMPORT','ACTIVE_CONFLICT','REWARD_CONFLICT'].includes(error.message)) { fatal = true; }
            throw error;
        }
    }
    function log(event, stage, outcome = 'ok', extra = {}) {
        const entry = { version:VERSION, event, stage, outcome, at: Date.now(), session, correlation:session, ...extra };
        if (w.diagnosticLevel === 'errors' && outcome !== 'stop') {
            contextBuffer = [...contextBuffer, entry].slice(-20);
            return;
        }
        const pending = [...contextBuffer, entry];
        contextBuffer = [];
        if (!diagnosticFailed) {
            try { w = {...w,events:diagnostics.append(pending)}; return; }
            catch { diagnosticFailed = true; status('Diagnostic persistence failed.'); }
        }
        let seq = w.events.at(-1)?.seq || 0;
        w = {...w,events:[...w.events,...pending.map(e=>cleanEvent({...e,seq:++seq}))].slice(-LIMIT)};
    }
    function controlsLog(p, source) {
        if (!p.evidence) { return; }
        const sig = JSON.stringify(p.evidence);
        if (sig === lastControlSignature) { return; }
        lastControlSignature = sig;
        for (const role of ['save', 'next']) {
            log('CONTROL', p.stage, 'observed', { role, source, matches: p.evidence[role], visible: p.evidence[role], enabled: role === 'save' ? p.evidence.nativeSave : p.evidence.nextEnabled, nativeEnabled:p.evidence[role+'NativeEnabled'], nativeDisabled:p.evidence[role]-p.evidence[role+'NativeEnabled'], recognitionRejected:Math.max(0,p.evidence[role+'NativeEnabled']-(role==='save'?p.evidence.nativeSave:p.evidence.nextEnabled)), ...(w.diagnosticLevel==='aggressive'?{structure:{saveCandidates:p.evidence.save,nextCandidates:p.evidence.next,enabledSave:p.evidence.nativeSave,enabledNext:p.evidence.nextEnabled}}:{}) });
        }
    }
    const current = () => w.rows.find(r => r.id === w.current);
    const nextRow = () => w.rows.find(r => r.state === 'unresolved') || (['queued', 'prepared'].includes(current()?.state) ? current() : w.rows.find(r => ['queued', 'prepared'].includes(r.state)));
    function updateRow(id, state) {
        save({ ...w, current: id, rows: w.rows.map(r => {
            if (r.id !== id) {
                return r;
            }
            const updated = { ...r, state, at: Date.now() };
            if (['claimed', 'received'].includes(state)) {
                delete updated.code;
            }
            return updated;
        }) });
    }
    function fill(e, value) {
        if (!editable(e) || (e.value && e.value !== value && owned.get(e) !== e.value)) {
            throw Error('FIELD_CONFLICT');
        }
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, value);
        e.dispatchEvent(new Event('input', { bubbles: true }));
        e.dispatchEvent(new Event('change', { bubbles: true }));
        if (e.value !== value) {
            throw Error('MISMATCH');
        }
        owned.set(e, value);
    }
    function render() {
        const p = page(), r = nextRow();
        const view=effectiveView();
        const model={view,rows:w.rows.map(({id,last4,state})=>({id,last4,state})),rewards:w.rewards.map(({id,used})=>({id,used})),balances:readRewardBalances(w),current:w.current,queued:w.rows.filter(x=>['queued','prepared'].includes(x.state)).length,claimed:w.rows.filter(x=>['claimed','received'].includes(x.state)).length,unresolved:w.rows.filter(x=>x.state==='unresolved').length,disabled:!held||fatal||busy||!viewReady};
        const signature=JSON.stringify(model);
        if(signature!==rowSignature){ rowSignature=signature; View.render(model,Actions); }
        let action = 'Review the website', enabled = false; actionIntent='native';
        if (r?.state === 'unresolved' || r?.state==='prepared' && bound!==r.id && p.stage!=='barcode') {
            action = 'Review previous claim'; enabled=true;actionIntent='recovery';
        } else if (p.stage === 'success') {
            action = 'Claim next reward';
            enabled = !!r && successReady && !w.rows.some(x=>['prepared','unresolved'].includes(x.state)) && !!claimAnother();
        } else if (r && p.stage === 'welcome') {
            action = 'Claim next reward'; enabled = true;
        } else if (r && p.stage === 'barcode') {
            action = progression ? 'Preparing claim…' : r.state === 'prepared' && p.barcode.value === r.code ? 'Review native Save / Next' : 'Prepare barcode'; enabled = !progression;
        } else if (r && p.stage === 'email') {
            if(!emailOK(w.email)){action='Set reward email';enabled=true;actionIntent='email';}else if(p.emails.every(e=>e.value===w.email)){action='Review terms and submit on website';enabled=true;actionIntent='handoff';}else{action='Populate email';enabled=r.state==='prepared';}
        } else if (p.stage === 'verification') {
            action = 'Continue on website';enabled=true;actionIntent='handoff';
        } else if (p.stage === 'product') {
            action = 'Confirm product on website';enabled=true;actionIntent='handoff';
        }
        const add = !r && ['welcome','barcode','success'].includes(p.stage) && held && !fatal && !busy && viewReady;
        el('addCards').className='rrImport';
        el('addCards').disabled=!held||fatal||busy||!viewReady;
        iconLabel(el('addCards'),el('addPanel').open&&view.tab==='queue'?'Close import':'Import',el('addPanel').open&&view.tab==='queue'?'up':'plus');
        const phase=fatal?'Storage unavailable':r?.state==='unresolved'?'Claim needs review':p.stage==='error'?'Provider error — review website':progression?'Provider processing — waiting for Save / Next':p.stage==='email'?'User action required — verification, terms and submission':p.stage==='success'?(successReady?'Reward saved':'Waiting for reward confirmation'):p.stage==='barcode'?(r?'Prepare barcode':'Import cards to begin'):p.stage==='welcome'?(r?'Ready to claim':'Import cards to begin'):p.stage==='product'?'Confirm product on website':!r?'Import cards or review rewards':'Review native page';
        setStatusLabel(el('claimPhase'),phase,fatal||p.stage==='error'||r?.state==='unresolved'?'warning':p.stage==='success'&&successReady?'success':'info');
        el('addCards').setAttribute('aria-expanded',String(el('addPanel').open));
        el('action').hidden = add || view.tab === 'results' && !r;
        iconLabel(el('action'),action,actionIntent==='handoff'?'external':actionIntent==='recovery'?'warning':actionIntent==='email'?'settings':undefined);
        el('action').disabled = !enabled || (actionIntent==='native' && (!held || fatal || busy || !viewReady));
        for (const id of ['import','scan','save','auto','level','received','rewards','backup','restore','clear','queueExport','queueFileButton','rewardCSV','rewardImport']) {
            el(id).disabled = !held || fatal || busy || !viewReady;
        }
        el('queueExport').hidden=!w.rows.some(x=>x.state==='queued');
        el('rewardExportPanel').hidden=!w.rewards.length;
        const unresolved=w.rows.filter(x=>x.state==='unresolved'), prepared=w.rows.some(x=>x.state==='prepared');
        const receipt=unresolved.length===1?unresolved[0]:unresolved.length===0?current():null;
        el('recoveryPanel').hidden=!unresolved.length&&!prepared&&receipt?.state!=='claimed';
        el('recoveryHint').textContent=unresolved.length>1?'More than one claim needs review. Keep a private backup and check your confirmation emails before making changes.':prepared?'Review the current claim on the website. If you already submitted, check your confirmation email before doing anything else.':unresolved.length?'Check your confirmation email or existing success page. Do not submit again.':'Confirm only if you received this reward independently.';
        el('received').disabled=!held||fatal||busy||!viewReady||prepared||!receipt||!['claimed','unresolved'].includes(receipt.state);
        el('backup').disabled = busy;el('legacyBackup').disabled=busy;
        el('clear').disabled = !held || fatal || busy || !viewReady || w.rows.some(x=>['prepared','unresolved'].includes(x.state));
    }
    async function guard(fn) {
        if (!held || fatal || busy || !viewReady) {
            return;
        }
        busy = true;
        try {
            checkFresh();
            await fn();
        } catch (e) {
            paused = true;
            const reason = reasons.includes(e.message) ? e.message : 'AMBIGUOUS';
            status(recoveryMessage(reason));
            if (!fatal) {
                try { controlsLog(page(), 'observer'); log('STOP', page().stage, 'stop', { reason, queued: w.rows.filter(r => r.state === 'queued').length, unresolved: w.rows.filter(r => r.state === 'unresolved').length }); } catch { status('Storage failure. Stopped.'); }
            }
        } finally {
            busy = false;
            flushView();
            render();
        }
    }
    async function prepare(p, automatic = false) {
        const source = automatic ? 'automatic' : 'manual';
        const r = nextRow();
        if (!r) { throw Error('NO_QUEUE'); }
        if (r.state === 'unresolved') { throw Error('UNRESOLVED'); }
        checkFresh();
        if (p.stage === 'welcome' && !automatic) {
            log('NAVIGATE', p.stage, 'observed', { role: 'welcome', source }); p.welcome.click(); return;
        }
        if (p.stage === 'barcode') {
            // Only a fresh prepared claim may arm one bounded intermediate sequence.
            const fresh = r.state === 'queued';
            if (!editable(p.barcode) || (p.barcode.value && p.barcode.value !== r.code && owned.get(p.barcode) !== p.barcode.value)) {
                bound = null; throw Error('FIELD_CONFLICT');
            }
            if (r.state !== 'prepared') { updateRow(r.id, 'prepared'); }
            if (p.barcode.value !== r.code) {
                const start = performance.now();
                fill(p.barcode, r.code);
                log('FILL', p.stage, 'ok', { role: 'barcode', source, matches: 1, durationMs: Math.round(performance.now() - start) });
            }
            p = page();
            controlsLog(p, source);
            if (p.stage !== 'barcode' || p.barcode.value !== r.code) { bound = null; throw Error('MISMATCH'); }
            checkFresh();
            if (!w.rows.some(x=>x.id===r.id && x.state==='prepared')) { bound = null; throw Error('MISMATCH'); }
            bound = r.id;
            if (fresh && p.scope.matches('.step.step_active[data-step="3"]') && p.barcode.closest('#target_codes')) {
                progression = {id:r.id, form:p.form, phase:'ready', until:performance.now()+30000, automatic};
                status('Barcode prepared. Waiting for native Save and Next.');
            } else {
                status('Barcode prepared. Continue on the website.');
            }
        } else if (p.stage === 'email') {
            if (!emailOK(w.email)) { throw Error('EMAIL_REQUIRED'); }
            if (r.state !== 'prepared' || !emailOK(w.email) || bound !== r.id) {
                throw Error('AMBIGUOUS');
            }
            bound = r.id;
            for (const e of p.emails) { fill(e, w.email); }
            log('FILL', p.stage, 'ok', { role: 'email', source, matches: 2 });
            status('Email prepared. Complete verification, terms and submission manually.');
        }
    }
    // Native intermediate handoff only. No submit(), requestSubmit(), synthetic Enter,
    // CAPTCHA interaction, forced enablement, or retry of uncertain actions.
    function stopProgress(reason, message) {
        progression=null; paused=true;
        log('STOP',page().stage,'stop',{reason,source:'automatic'});
        status(message);
    }
    function intermediateClick(control, form, role) {
        checkFresh();
        // The provider Save has implicit submit type. Let its native click handlers
        // run, but never permit an unhandled default form submission.
        const dispatch={form,blocked:false};
        autoDispatch=dispatch;
        const preventDefault=event=>{if(event.target===control){event.preventDefault();}};
        window.addEventListener('click',preventDefault);
        try {
            log('ACTION','barcode','observed',{role,source:'automatic'});
            control.click();
        } finally {
            window.removeEventListener('click',preventDefault);
            autoDispatch=null;
        }
        return !dispatch.blocked;
    }
    function advanceBarcode(p) {
        const a=progression;
        if(!a){return;}
        if(paused||document.hidden||a.automatic&&!w.autoPrepare){progression=null;return;}
        if(p.stage==='email'||p.stage==='product'){progression=null;return;}
        if(p.stage==='error'){stopProgress('NATIVE_ERROR','Website rejected the barcode. Review the native message.');return;}
        if(performance.now()>=a.until){stopProgress(a.phase==='ready'?'NEXT_UNAVAILABLE':'SAVE_NOT_CONFIRMED','Native progression not confirmed. Continue manually; no automatic retry.');return;}
        if(p.stage!=='barcode'){return;}
        const r=w.rows.find(x=>x.id===a.id&&x.state==='prepared');
        if(!r||bound!==r.id||p.form!==a.form||!p.scope.matches('.step.step_active[data-step="3"]')||!p.barcode.closest('#target_codes')){
            stopProgress('MISMATCH','Claim context changed. Continue manually.');return;
        }
        const records=all('input[type=hidden][name="workflow_data[serial_number][]"]',p.scope).map(e=>e.value).filter(Boolean);
        const exact=records.length===1&&records[0]===r.code;
        if(records.some(code=>code!==r.code)||records.length>1||(p.barcode.value&&p.barcode.value!==r.code)){
            stopProgress('MISMATCH','Native barcode association changed. Review before continuing.');return;
        }
        if(a.phase==='ready'){
            if(p.barcode.value!==r.code){stopProgress('MISMATCH','Barcode changed. Continue manually.');return;}
            const save=p.nativeSave;
            if(p.evidence.save!==1||!save){return;}
            if(!save.matches('#target_codes .serial-number_container .action > button')||save.form!==a.form){stopProgress('CONTROL_AMBIGUOUS','Native Save differs from supported structure. Continue manually.');return;}
            a.phase='saved'; a.until=performance.now()+30000;
            if(!intermediateClick(save,a.form,'save')){stopProgress('MANUAL_REQUIRED','Native Save requires manual interaction. No automatic retry.');}
            return;
        }
        // Do not infer acceptance from a click, disappearance, or elapsed time.
        // The provider must expose its own enabled Next and exactly one matching
        // saved-code record. Save may legitimately remain visible.
        if(a.phase==='saved'&&exact&&p.evidence.next===1&&p.next?.matches('input[type="button"]')&&p.next.form===a.form){
            a.phase='next'; a.until=performance.now()+30000;
            if(!intermediateClick(p.next,a.form,'next')){stopProgress('MANUAL_REQUIRED','Native Next requires manual interaction. No automatic retry.');}
        }
    }
    function observe(e) {
        if(autoDispatch&&e.type==='submit'&&e.target===autoDispatch.form){
            autoDispatch.blocked=true; e.preventDefault(); e.stopImmediatePropagation(); return;
        }
        if (!held || fatal || !e.isTrusted) { return; }
        const p = page();
        const r = w.rows.find(x => x.state === 'prepared');
        if (!p.form || !r) { return; }
        if (p.stage === 'barcode') {
            // Trusted native controls may be buttons (including implicit submit),
            // links or inputs. Do not infer that Save succeeded from a click.
            const save=p.evidence.save===1?p.nativeSave:null;
            const next=p.evidence.next===1?p.next:null;
            const click=e.type==='click'&&(save?.contains(e.target)||next?.contains(e.target));
            const enter=e.type==='keydown'&&e.key==='Enter'&&!e.isComposing&&e.target===p.barcode;
            const formSubmit=e.type==='submit'&&e.target===p.form;
            if (formSubmit && !(e.submitter&&(e.submitter===save||e.submitter===next))) {
                // Implicit Enter must not accidentally activate the final claim submitter.
                e.preventDefault(); e.stopImmediatePropagation(); paused=true;
                status('Use the visible Save or Next button on the website.'); return;
            }
            if (click||enter||formSubmit) {
                progression=null; // trusted native interaction owns the remainder of this stage
                try { checkFresh(); bound=p.barcode.value===r.code?r.id:null; }
                catch { bound=null; paused=true; if(formSubmit){e.preventDefault();e.stopImmediatePropagation();} status('Workspace changed. Review the current claim before continuing.'); }
            }
            return;
        }
        const submit = p.stage === 'email' && (e.type === 'submit' ? e.target === p.form : e.type === 'click' && p.submit?.contains(e.target));
        if (submit) {
            try {
                if (bound !== r.id) {
                    paused = true;
                    log('SUBMIT',p.stage,'stop',{role:'submit',source:'manual',reason:'AMBIGUOUS'});
                    e.preventDefault(); e.stopImmediatePropagation();
                    status('Unassociated submission stopped. Verify the barcode in the native flow before submitting.');
                    return; // No guessed association or automatic retry.
                }
                checkFresh();
                updateRow(r.id, 'unresolved');
                log('SUBMIT', p.stage, 'observed', { role:'submit', source:'manual' });
                paused = true;
                status('Submission observed; awaiting confirmation.');
            } catch {
                e.preventDefault(); e.stopImmediatePropagation();
                status('Storage failure. Submission stopped.');
            }
        }
    }
    function invalidateBinding(e) {
        if (!bound) { return; }
        const p = page();
        const r = w.rows.find(x=>x.id===bound && x.state==='prepared');
        if (!autoDispatch && p.stage==='barcode' && e.target===p.barcode && (!r || p.barcode.value!==r.code) && !(progression?.phase==='saved' && !e.isTrusted && !p.barcode.value)) { progression=null; bound = null; paused = true; }
    }
    document.addEventListener('input', invalidateBinding, true);
    document.addEventListener('change', invalidateBinding, true);
    document.addEventListener('keydown', observe, true);
    document.addEventListener('click', observe, true);
    document.addEventListener('submit', observe, true);
    // Success adapter: only the exact campaign's visible reward result is authoritative.
    async function capture(p) {
        const root = bonusPath(location.pathname) ? document.body : (p.success.closest('main,.redemption-form') || p.success);
        const links = all('a[href]', root).filter(a => visible(a) && (label(a) === OTR.labels.reward || all('input,button', a).some(e => visible(e) && label(e) === OTR.labels.reward))).map(a => a.getAttribute('href'));
        const evidence = rewardEvidence(root.innerText || root.textContent, links);
        if (!evidence) {
            if (captureAttempts === 1 || captureAttempts >= 12 || Date.now()-captureStarted >= 30000) {
                log('STOP', 'success', 'stop', { reason:'SUCCESS_INCOMPLETE', matches:links.length });
                status('Reward result not fully recognized. Do not resubmit.');
            }
            return;
        }
        const candidate = await reconcileReward(w, evidence, Date.now());
        if (candidate) {
            save(candidate);
            log('CAPTURE', 'success', 'ok', { matches:1 });
            status('Zift reward captured. Private reward export available.');
        } else { log('CAPTURE','success','observed',{reason:'DUPLICATE_REWARD'}); status('Zift reward already captured.'); }
        captureChecked = true; successReady = true;
        if (!w.rows.some(r=>r.state==='prepared')) { bound = null; }
    }
    function claimAnother() {
        return unique(all('a[href]', document).filter(a => visible(a) && label(a) === OTR.labels.another && (() => {
            try { const u = new URL(a.href); return u.origin === location.origin && u.pathname === '/' + CAMPAIGN; } catch { return false; }
        })()));
    }
    function download(name, data) {
        const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
        const a = document.createElement('a'); a.href = url; a.download = name; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    // Controller commands: UI never receives raw credentials.
    function queueChange(workspace,id,operation,delta=0) {
        const rows=[...workspace.rows], i=rows.findIndex(r=>r.id===id);
        if(i<0 || rows[i].state!=='queued' || rows.some(r=>['prepared','unresolved'].includes(r.state))) { throw Error('AMBIGUOUS'); }
        if(operation==='select') { return validate({...workspace,current:id}); }
        if(operation==='remove') { rows.splice(i,1); return validate({...workspace,rows,current:workspace.current===id?null:workspace.current}); }
        const j=i+delta;
        if(j>=0 && j<rows.length && rows[j].state==='queued') { [rows[i],rows[j]]=[rows[j],rows[i]]; }
        return validate({...workspace,rows});
    }
    function flushView() {
        if(!pendingView||busy||!held||fatal||!viewReady){return;}
        const patch=pendingView;
        try { save({...w,view:cleanView({...w.view,...patch})}); pendingView=null; }
        catch(error){status(recoveryMessage(error.message));}
    }
    const Actions={
        select:id=>guard(()=>{if(bound){throw Error('AMBIGUOUS');}save(queueChange(w,id,'select'));paused=true;}),
        move:(id,delta)=>guard(()=>{if(bound){throw Error('AMBIGUOUS');}save(queueChange(w,id,'move',delta));}),
        remove:id=>guard(()=>{if(bound){throw Error('AMBIGUOUS');}if(confirm('Remove queued barcode?')){save(queueChange(w,id,'remove'));}}),
        open:id=>guard(()=>{
            const r=w.rewards.find(x=>x.id===id);
            if(!r||!rewardURL(r.url)){return;}
            if(w.rows.some(x=>['prepared','unresolved'].includes(x.state))&&!window.confirm('Open this reward in the current tab? Your unfinished claim will require review when you return.')){return;}
            checkFresh();
            progression=null;paused=true;
            window.open(r.url,'_self','noopener,noreferrer');
        }),
        copy:id=>guard(async()=>{const r=w.rewards.find(x=>x.id===id);if(r){await navigator.clipboard.writeText(r.url);status('Private reward link copied.');}}),
        used:id=>guard(()=>save({...w,rewards:w.rewards.map(r=>r.id===id?{...r,used:!r.used}:r)})),
        view:patch=>{pendingView={...pendingView,...patch};flushView();render();}
    };
    el('compact').onclick=()=>{const mode=effectiveView().width==='wide'?'compact':'wide';Actions.view({mode,width:mode});};
    el('minimize').onclick=()=>{Actions.view({mode:'closed'});el('edge').focus();};
    el('edge').onclick=()=>{Actions.view({mode:effectiveView().width});el('minimize').focus();};
    installDrawerSide(host,el('side'),'rr:otr-side');
    el('settingsOpen').onclick=()=>{el('settings').open=!el('settings').open;if(el('settings').open){el('settings').querySelector('summary').focus();el('settings').scrollIntoView({block:'nearest'});}};
    el('settings').addEventListener('toggle',()=>el('settingsOpen').setAttribute('aria-expanded',String(el('settings').open)));
    el('addCards').onclick=()=>{const opening=effectiveView().tab!=='queue'||!el('addPanel').open;Actions.view({tab:'queue'});el('addPanel').open=opening;if(opening){el('paste').focus();el('addPanel').scrollIntoView({block:'nearest'});}render();};
    el('addPanel').addEventListener('toggle',()=>render());
    el('queueTab').onclick=()=>Actions.view({tab:'queue'});
    el('resultsTab').onclick=()=>Actions.view({tab:'results'});
    ui.addEventListener('click',event=>{for(const menu of ui.querySelectorAll('.menu[open]')){if(!event.composedPath().includes(menu)){menu.open=false;}}});
    document.addEventListener('click',event=>{if(!event.composedPath().includes(host)){for(const menu of ui.querySelectorAll('.menu[open]')){menu.open=false;}}});
    ui.addEventListener('keydown',event=>{if(event.key==='Escape'){const menu=ui.querySelector('.menu[open]');if(menu){menu.open=false;menu.querySelector('summary').focus();event.preventDefault();}}});
    function showGuidance(intent) {
        if(intent==='handoff'){status('Review native fields and complete verification, terms and submission yourself. Move or minimize the drawer if it covers the website.');return;}
        el('settings').open=true;
        const target=el(intent==='email'?'email':'recoveryPanel');
        if(intent==='recovery'){target.hidden=false;target.setAttribute('tabindex','-1');}
        target.focus();target.scrollIntoView({block:'nearest'});
    }
    // Transfer contract: strict fixed-column text files; no spreadsheet execution or URL rewriting.
    function csvText(rows,separator=',') { return rows.map(row=>row.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(separator)).join('\r\n'); }
    function parseTable(text) {
        const sep=text.split(/\r?\n/,1)[0].includes('\t')?'\t':','; const rows=[];
        for(const line of text.trim().split(/\r?\n/)) {
            const cells=[]; let i=0;
            while(i<=line.length){
                if(line[i]==='"'){let v='';i++;let closed=false;while(i<line.length){if(line[i]==='"'){if(line[i+1]==='"'){v+='"';i+=2;continue;}i++;closed=true;break;}v+=line[i++];}if(!closed||(i<line.length&&line[i]!==sep)){throw Error('INVALID_FORMAT');}cells.push(v);}
                else {let j=line.indexOf(sep,i);if(j<0){j=line.length;}cells.push(line.slice(i,j));i=j;}
                if(i===line.length){break;}i++;
            }
            rows.push(cells);
        } return rows;
    }
    const rewardHeader=['id','last4','serial','url','value','at','used'];
    function rewardTransfer(workspace) { return workspace.rewards.map(r=>({...r,last4:workspace.rows.find(x=>x.id===r.id).last4})); }
    function importRewards(workspace,items) {
        if (workspace.rows.some(r=>r.state==='prepared')) { throw Error('ACTIVE_CONFLICT'); }
        if(!Array.isArray(items)||items.length>5000){throw Error('INVALID_IMPORT');}
        for(const r of items){const prior=workspace.rows.find(x=>x.id===r.id);if(prior&&prior.last4!==r.last4){throw Error('REWARD_CONFLICT');}}
        const incoming=blank();incoming.rows=items.map(r=>({id:r.id,last4:r.last4,state:'claimed',at:r.at}));incoming.rewards=items;
        return merge(workspace,validate(incoming));
    }
    function downloadText(name,text,type='text/csv;charset=utf-8') { const url=URL.createObjectURL(new Blob([text],{type}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000); }
    el('queueExport').onclick=()=>guard(()=>{if(confirm('Export queued barcodes only? Prepared/unresolved records require workspace backup.')){downloadText('otr-private-queue.csv',csvText([['barcode','state'],...w.rows.filter(r=>r.state==='queued').map(r=>[r.code,r.state])]));}});
    el('queueFileButton').onclick=()=>el('queueFile').click();
    el('queueFile').onchange=()=>guard(async()=>{const f=el('queueFile').files[0];el('queueFile').value='';if(!f||f.size>5000000){throw Error('INVALID_IMPORT');}const text=await f.text();const rows=parseTable(text);if(rows[0][0]==='barcode'){if(rows.slice(1).some(r=>r[1]&&r[1]!=='queued')){throw Error('UNRESOLVED');}el('paste').value=rows.slice(1).map(r=>r[0]).join('\n');}else{el('paste').value=text;}status('Review imported file, then click Import.');});
    el('rewardCSV').onclick=()=>guard(()=>{if(confirm('Export private reward credentials?')){downloadText('otr-private-rewards.csv',csvText([rewardHeader,...rewardTransfer(w).map(r=>rewardHeader.map(k=>r[k]))]));}});
    el('rewardImport').onclick=()=>el('rewardFile').click();
    el('rewardFile').onchange=()=>guard(async()=>{const f=el('rewardFile').files[0];el('rewardFile').value='';if(!f||f.size>5000000){throw Error('INVALID_IMPORT');}const text=await f.text();let items;if(f.name.endsWith('.json')){items=JSON.parse(text);}else{const [header,...rows]=parseTable(text);if(JSON.stringify(header)!==JSON.stringify(rewardHeader)||rows.some(r=>r.length!==header.length||!['true','false'].includes(r[6]))){throw Error('INVALID_FORMAT');}items=rows.map(r=>({...Object.fromEntries(header.map((k,i)=>[k,r[i]])),value:Number(r[4]),at:Number(r[5]),used:r[6]==='true'}));}save(importRewards(w,items));log('IMPORT',page().stage);status('Reward records merged.');});
    el('action').onclick = () => {if(actionIntent!=='native'){showGuidance(actionIntent);return;}return guard(() => {
        paused = false;
        const p = page();
        if (p.stage === 'success' && successReady && !w.rows.some(r => ['prepared','unresolved'].includes(r.state))) {
            const a = claimAnother();
            if (!visible(a)) { throw Error('AMBIGUOUS'); }
            bound = null; log('NAVIGATE', p.stage, 'observed'); a.click(); return;
        }
        return prepare(p);
    });};
    el('import').onclick = () => guard(async () => {
        const lines = el('paste').value.trim().split(/\r?\n/).map(s => s.trim()).filter(Boolean);
        if (!lines.length) { throw Error('EMPTY_IMPORT'); }
        if (lines.some(x => !codeOK(x))) { throw Error('INVALID_FORMAT'); }
        const {rows,added} = await appendCodes(w,lines);
        if (!added) { log('IMPORT',page().stage,'observed',{reason:'DUPLICATE_IMPORT',matches:lines.length}); status('All barcodes already known.'); return; }
        save({ ...w, rows }); el('paste').value = ''; el('addPanel').open=false; log('IMPORT', page().stage); status(`Imported ${added}; duplicates ${lines.length - added}.`);
    });
    const Scanner = createScanner({
        acquire: () => navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'}}}),
        decoder: async () => {
            const Native = Reflect.get(window,'BarcodeDetector');
            if (!navigator.mediaDevices?.getUserMedia || !Native) { throw Error('CAMERA_UNSUPPORTED'); }
            const formats = await Native.getSupportedFormats();
            const selected = ['code_128','code_39','code_93','itf','codabar','qr_code','data_matrix','pdf417','aztec'].filter(f=>formats.includes(f));
            if (!selected.length) { throw Error('CAMERA_UNSUPPORTED'); }
            const detector = new Native({formats:selected}); return video=>detector.detect(video);
        },
        video:el('scanVideo'), show:()=>{el('scanStatus').textContent='Point the camera at the 30-digit barcode.';el('scanDialog').showModal();},
        hide:()=>el('scanDialog').close(), report:text=>{el('scanStatus').textContent=text;},
        evidence:info=>{if (held && !fatal) { log('SCAN',page().stage,'observed',info); }},
        accept:async(code,active)=>{
            const result=await appendCodes(w,[code],active);
            if (!result || !active() || !held || fatal) { return false; }
            if (!result.added) { log('SCAN',page().stage,'observed',{reason:'DUPLICATE_IMPORT'}); return false; }
            save({...w,rows:result.rows}); return true;
        },
        schedule:setTimeout,unschedule:clearTimeout,delay:ms=>new Promise(resolve=>setTimeout(resolve,ms))
    });
    el('scan').onclick=()=>guard(async()=>{
        render();
        const result=await Scanner.start();
        if (!held || fatal) { return; }
        if (result==='ok') { log('SCAN',page().stage,'ok',{matches:1});status('One barcode imported.'); }
        else { log('SCAN',page().stage,result==='SCAN_CANCELLED'?'observed':'stop',{reason:result});status(result==='CAMERA_UNSUPPORTED'?'Native barcode decoding unavailable. Paste or import a barcode instead.':result==='SCAN_CANCELLED'?'Capture cancelled.':'Capture stopped: '+result); }
    });
    el('scanCancel').onclick=()=>Scanner.cancel();
    el('scanDialog').addEventListener('cancel',event=>{event.preventDefault();Scanner.cancel();});
    document.addEventListener('visibilitychange',()=>{if(document.hidden){progression=null;Scanner.cancel();}});
    el('save').onclick = () => guard(() => {
        const email = el('email').value.trim();
        if (email && !emailOK(email)) { throw Error('INVALID_IMPORT'); }
        save({ ...w, email }); log('SETTINGS', page().stage); status('Email preference saved.');
    });
    el('auto').onchange = () => guard(() => {
        save({ ...w, autoPrepare: el('auto').checked }); autoKey = ''; paused = w.rows.some(r=>r.state==='unresolved' || (r.state==='prepared' && bound!==r.id)); log('SETTINGS', page().stage);
    });
    el('level').onchange = () => guard(() => {
        save({ ...w, diagnosticLevel: el('level').value });
        log('SETTINGS', page().stage);
    });
    el('received').onclick = () => guard(() => {
        if (w.rows.some(x=>x.state==='prepared')) { throw Error('ACTIVE_CONFLICT'); }
        const unresolved = w.rows.filter(x=>x.state==='unresolved');
        const r = unresolved.length === 1 ? unresolved[0] : unresolved.length === 0 ? current() : null;
        if (!r || !['claimed','unresolved'].includes(r.state)) { throw Error('AMBIGUOUS'); }
        if (confirm('Confirm you independently received the reward for barcode ending ' + r.last4 + '.')) {
            updateRow(r.id, 'received'); log('RECEIVED', page().stage); status('Receipt recorded.');
        }
    });
    el('diag').onclick = () => {
        const events=boundedStructures(w.events.slice(-500).map(cleanEvent));const data={schemaVersion:1,version:VERSION,campaign:CAMPAIGN,settings:{persist:true,autoPrepare:w.autoPrepare,diagnosticLevel:w.diagnosticLevel},environment:diagnosticEnvironment(),events,summary:diagnosticSummary(events,500)};
        while(JSON.stringify(data,null,2).length>900000&&events.length){events.shift();}data.summary={...diagnosticSummary(events,500),exportDropped:w.events.length-events.length};download('otr-diagnostics.json',data);
    };
    el('rewards').onclick = () => guard(() => {
        if (confirm('Export private Zift redemption links? Keep this file private.')) { download('otr-private-rewards.json', rewardTransfer(w)); }
    });
    el('backup').onclick = () => {
        if (!confirm('Complete private backup contains pending barcodes, email, reward links, balances and order references. Keep it private. Export?')) { return; }
        if (held && !fatal) {
            void guard(()=>{ log('BACKUP',page().stage); download('reward-redemption-private-backup.json',privateBundle(w)); });
        } else {
            // Read-only rescue of exact stored data, even when legacy validation or ownership fails.
            try {
                const raw = GM_getValue(KEY,null);
                if (typeof raw === 'string') { downloadText('otr-private-recovery.json',raw,'application/json'); }
                else { status('No readable stored workspace.'); }
            } catch { status('Workspace backup unavailable.'); }
        }
    };
    el('legacyBackup').onclick=()=>{if(confirm('Export private workspace only for older script versions? Keep it private.')){try{const raw=GM_getValue(KEY,null);if(typeof raw!=='string'){throw Error('INVALID_IMPORT');}downloadText('otr-private-workspace.json',raw,'application/json');}catch{status('Workspace backup unavailable.');}}};
    el('restore').onclick = () => el('file').click();
    el('file').onchange = () => guard(async () => {
        const f = el('file').files[0]; el('file').value = '';
        if (!f || f.size > 15000000) { throw Error('INVALID_IMPORT'); }
        if (w.rows.some(r=>r.state==='prepared')) { throw Error('ACTIVE_CONFLICT'); }
        const data=JSON.parse(await f.text()),bundle=data?.format==='reward-redemption-private'?validateBundle(data):null;
        const incoming = await verifyRows(bundle?bundle.workspace:validate(data));
        save(merge(w, incoming)); paused = w.rows.some(r=>['prepared','unresolved'].includes(r.state)); bound = null; el('email').value = w.email; el('auto').checked = w.autoPrepare; el('level').value = w.diagnosticLevel; log('RESTORE', page().stage); status(bundle?'Workspace merged. On Zift, restore evidence using the same private backup.':'Backup merged.');
    });
    el('clear').onclick = () => guard(() => {
        const candidate = clearCandidate(w);
        if (confirm('Delete progress, private reward links, preferences and duplicate history?')) { save(candidate); log('CLEAR',page().stage); el('email').value = ''; el('auto').checked = false; el('level').value = w.diagnosticLevel; el('paste').value = ''; bound = null; successReady = false; status('Workspace cleared.'); }
    });
    async function tick() {
        await guard(async () => {
            const p = page();
            if (w.diagnosticLevel === 'aggressive' && Date.now() - lastMutationLog >= 30000 && mutationCount) {
                log('MUTATION', p.stage, 'observed', { mutations: Math.min(mutationCount, 100000) });
                controlsLog(p, 'observer'); mutationCount = 0; lastMutationLog = Date.now();
            }
            if (p.stage !== lastStage) {
                log('PAGE_SCAN', p.stage, 'observed', { from: lastStage, matches: p.emails?.length || (p.barcode ? 1 : 0) });
                if (p.stage === 'welcome') { bound = null; }
                lastControlSignature = ''; captureChecked = false; successReady = false;
                captureAttempts = 0; captureStarted = Date.now(); captureDirty = true; captureLast = 0;
                controlsLog(p, 'observer');
                lastStage = p.stage; autoKey = '';
            }
            if (p.stage === 'success' && !captureChecked) {
                const now = Date.now();
                if (captureAttempts >= 12 || now-captureStarted >= 30000) { captureChecked = true; }
                else if (captureDirty && now-captureLast >= 1000) {
                    captureDirty = false; captureLast = now; captureAttempts++;
                    try { await capture(p); }
                    catch (error) { captureChecked = true; throw error; }
                }
            }
            if (p.stage === 'barcode') { controlsLog(p, 'observer'); }
            if (progression) { advanceBarcode(p); return; }
            if (p.stage === 'unknown' && bound) { return; }
            if (p.stage === 'error' || p.stage === 'unknown') {
                if (!paused) { log('STOP', p.stage, 'stop', { reason: p.stage === 'error' ? 'NATIVE_ERROR' : 'UNSUPPORTED' }); }
                paused = true; return;
            }
            const r = nextRow();
            if (w.autoPrepare && !paused && r && r.state !== 'unresolved' && (p.stage === 'barcode' || p.stage === 'email' && bound === r.id)) {
                const key = p.stage + ':' + r.id;
                if (key !== autoKey) { autoKey = key; await prepare(p, true); }
            }
        });
    }
    async function init() {
        if (!navigator.locks || !crypto.subtle) { status('Required browser lock or crypto unavailable.'); return; }
        await navigator.locks.request(KEY, { ifAvailable: true }, async lock => {
            if (!lock) { status('Another OTR tab owns the workspace. Close it and reload.'); return; }
            held = true;
            try {
                const raw = GM_getValue(KEY, null);
                w = await store.load();
                // Migrate before any workspace write can remove legacy diagnostics.
                w = {...w,events:diagnostics.load(w.events)};
                paused = w.rows.some(r => r.state === 'prepared' || r.state === 'unresolved');
                // A prepared claim restored mid-wizard requires manual reconciliation before fill.
                el('email').value = w.email; el('auto').checked = w.autoPrepare; el('level').value = w.diagnosticLevel;
                log('INIT', page().stage); if (raw) { log('RESTORE', page().stage); }
                el('settings').open = false; log('PERSIST',page().stage,'observed');
                viewReady=true;status('Ready. Review native form before submission.'); flushView(); render();
                const observer = new MutationObserver(records => {
                    const external = records.filter(r=>r.target!==host && !host.contains(r.target));
                    if (w.diagnosticLevel === 'aggressive') { mutationCount = Math.min(100000,mutationCount+external.length); }
                    if (lastStage === 'success' && !captureChecked) {
                        const p = page();
                        const root = bonusPath(location.pathname) ? document.body : (p.success?.closest('main,.redemption-form') || p.success);
                        if (root && external.some(r=>root.contains(r.target) || r.target.contains(root))) { captureDirty = true; }
                    }
                });
                observer.observe(document.body, { childList: true, subtree: true, characterData:true, attributes: true, attributeFilter: ['disabled', 'hidden', 'aria-hidden', 'aria-disabled', 'class','href','value'] });
                const timer = setInterval(tick, 500);
                await new Promise(resolve => { release = resolve; }); clearInterval(timer); observer.disconnect();
            } catch (error) {
                fatal = true;
                status('Workspace could not be opened safely. '+recoveryMessage(error.message)+' Private backup remains available.');
            }
            finally { held = false; render(); }
        });
    }
    render();
    window.addEventListener('pagehide', () => { progression=null; held = false; Scanner.cancel(); release?.(); });
    // Restored BFCache documents cannot resume old ownership or in-flight callbacks.
    window.addEventListener('pageshow', event => { if (event.persisted) { location.reload(); } });
    init().catch(() => {status('Initialization failed. Stopped.');render();});
    // Shared display projection only; no financial model or storage changes.
    function balanceSummary(items,total){
        const known=items.filter(x=>Number.isSafeInteger(x.cents)&&x.cents>=0&&['Available','Partially redeemed','Fully redeemed'].includes(x.status));
        const n=known.length,unknown=Math.max(0,total-n);
        return {amount:n?'$'+(known.reduce((sum,x)=>sum+x.cents,0)/100).toFixed(2):'—',detail:n+' verified · '+unknown+' unverified'+(unknown?' (partial total)':'')};
    }
    function sharedPresentationCSS(){return `
      :host{color-scheme:light;--surface:#f8fafc;--tonal:#e7eef6;--ink:#17212a;--muted:#4b5d70;--primary:#244e78;--line:#ccd7e2;color:var(--ink)}
      header.rrHeader{display:block;position:sticky;top:0;z-index:5;padding:8px 12px;background:var(--surface);border-bottom:1px solid var(--line);box-shadow:none}
      .rrTitle{display:flex;align-items:center;gap:8px;min-width:0}.rrTitle>div{min-width:0;flex:1}
      .rrControls{display:flex;align-items:center;gap:0;flex-wrap:wrap;margin-top:4px}
      .rrControls button{background:transparent;color:var(--primary);min-width:48px;min-height:48px;border-radius:24px;flex:0 0 auto}
      .rrControls button.rrImport{flex:1 1 auto;padding:8px;white-space:normal}
      .rrBalance{padding:8px 4px 4px;border-top:1px solid var(--line);margin-top:4px}
      .rrBalanceLine{display:flex;align-items:baseline;justify-content:space-between;gap:8px;flex-wrap:wrap}
      .rrBalanceLine strong{font-size:22px;font-weight:650;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
      .rrBalance small{font-size:12px;color:var(--muted);overflow-wrap:anywhere}
      .rrState{font-size:13px;font-weight:600;color:var(--primary);min-height:24px;overflow-wrap:anywhere}
      .rrState[data-tone=warning]{color:#714600}.rrState[data-tone=success]{color:#215d36}
      button:not(:disabled):hover{filter:brightness(.96)}button:not(:disabled):active{filter:brightness(.91)}
      button:focus-visible,summary:focus-visible,a:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible{outline:3px solid #476e99;outline-offset:2px}
      .rrRow{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:start;gap:4px 8px;padding:10px 0;border-bottom:1px solid var(--line);min-width:0}
      .rrRow>small,.rrRow>details{grid-column:1/-1;min-width:0}.rrRow>strong{font-size:16px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
      .rrRow button{min-height:48px;max-width:100%;white-space:normal;overflow-wrap:anywhere}.rrRow>.rrOpen{width:auto;max-width:140px;background:var(--tonal);color:var(--primary);font-size:13px;padding:8px;min-width:48px}
      .rrNav{display:flex;gap:4px;margin:8px 0;flex-wrap:wrap}.rrNav button{flex:1 1 80px}
      :host([data-side=left]) #edge,:host([data-side=left]) #zEdge{left:0;right:auto;border-radius:0 14px 14px 0}
      :host([data-side=left][data-mode=closed]) section{transform:translateX(-100%)}
      @media(max-width:360px){.rrControls button.rrImport{flex-basis:72px}.rrBalanceLine strong{font-size:20px}.rrRow>.rrOpen{max-width:118px}}
      @media(prefers-reduced-motion:reduce){section,:host([data-mode=closed]) section{transition:none}}
    `;}
    function installDrawerSide(host,button,key){
        let left=false;try{left=sessionStorage.getItem(key)==='left';}catch{}
        const render=()=>{host.dataset.side=left?'left':'right';host.style.left=left?'0':'auto';host.style.right=left?'auto':'0';button.setAttribute('aria-label',left?'Move drawer to right':'Move drawer to left');button.title=button.getAttribute('aria-label');};
        button.onclick=()=>{left=!left;render();try{sessionStorage.setItem(key,left?'left':'right');}catch{}};
        render();
    }
    function setStatusLabel(node,label,tone='info'){if(node.textContent!==label){node.textContent=label;}node.dataset.tone=tone;}
    function sharedIconDefinitions() {
        return Object.freeze({
        gift:'<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v9h14v-9M12 8v13M12 8H7a3 3 0 1 1 3-3l2 3 2-3a3 3 0 1 1 3 3z"/>',
        expand:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16M11 9l-3 3 3 3"/>',
        compact:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16M7 9l3 3-3 3"/>',
        close:'<path d="m9 6 6 6-6 6M4 6l6 6-6 6M20 4v16"/>',
        more:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
        plus:'<path d="M12 5v14M5 12h14"/>',
        scan:'<path d="M4 8V4h4m8 0h4v4m0 8v4h-4m-8 0H4v-4M8 8v8m3-8v8m3-8v8m3-8v8"/>',
        upload:'<path d="M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4"/>',
        download:'<path d="M12 4v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
        external:'<path d="M14 4h6v6m0-6-9 9M10 5H5v14h14v-5"/>',
        settings:'<path d="M4 7h16M4 12h16M4 17h16"/><circle cx="9" cy="7" r="2" fill="currentColor"/><circle cx="15" cy="12" r="2" fill="currentColor"/><circle cx="10" cy="17" r="2" fill="currentColor"/>',
        check:'<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
        info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
        warning:'<path d="M12 3 2 21h20L12 3zM12 10v4m0 3h.01"/>',
        copy:'<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 4H4v12"/>',
        up:'<path d="m6 14 6-6 6 6"/>', down:'<path d="m6 10 6 6 6-6"/>',
        trash:'<path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/>'
    });
    }
    // Read-only projection. Private binding is never included in exported diagnostics.
    function orderKey() { return KEY+':zift-orders:v1'; }
    function orderTTL() { return 30*60*1000; }
    function validTime(x) { return Number.isSafeInteger(x)&&x>=0&&x<=Date.now()+60000; }
    function validMoney(x) { return Number.isSafeInteger(x)&&x>=0&&x<=OTR.rewardValue*100; }
    function validOrder(x) { return typeof x==='string'&&/^\d{6,20}$/.test(x); }
    function validNonce(x) { return typeof x==='string'&&/^[a-f0-9-]{36}$/i.test(x); }
    function orderItems(items,total) {
        if (!Array.isArray(items)||items.length<1||items.length>30||!validMoney(total)||total===0) { throw Error('ORDER_ITEMS'); }
        const rows=items.map(i=>{
            if (!i||typeof i.merchant!=='string'||i.merchant.length>100||!i.merchant.trim()||!/^[-\p{L}\p{N} .&'’®™()!+]+$/u.test(i.merchant)||/\d{6,}/.test(i.merchant)||!Number.isSafeInteger(i.quantity)||i.quantity<1||i.quantity>100||!validMoney(i.unitCents)||i.unitCents===0) { throw Error('ORDER_ITEMS'); }
            return {merchant:i.merchant.trim(),quantity:i.quantity,unitCents:i.unitCents};
        });
        if (rows.reduce((n,i)=>n+i.quantity*i.unitCents,0)!==total) { throw Error('ORDER_TOTAL'); }
        return rows;
    }
    function cleanOrder(r) {
        if (!r||!validOrder(r.order)||!hashOK(r.rewardId)||!validTime(r.rewardAt)||!validTime(r.at)||r.at<r.rewardAt||r.currency!=='CAD'||!validMoney(r.before)||!validMoney(r.total)||r.before<r.total||!['associated','recovered'].includes(r.provenance)||![null,0].includes(r.after)||r.after===0&&r.before!==r.total) { throw Error('ORDER_RECORD'); }
        return {order:r.order,rewardId:r.rewardId,rewardAt:r.rewardAt,at:r.at,currency:'CAD',before:r.before,total:r.total,items:orderItems(r.items,r.total),after:r.after,provenance:r.provenance};
    }
    function cleanActive(a) {
        if (a===null) { return null; }
        if (!a||!validNonce(a.tab)||!hashOK(a.rewardId)||!validTime(a.rewardAt)||!validTime(a.at)||!validMoney(a.before)||a.before===0||!Number.isSafeInteger(a.revision)||a.revision<0) { throw Error('ORDER_CONTEXT'); }
        let snapshot=null;
        if (a.snapshot!==null) {
            const c=a.snapshot;
            if (!c||!validNonce(c.page)||!validTime(c.at)||c.at<a.at||!validMoney(c.total)||c.total>a.before||!(c.submitted===null||validTime(c.submitted)&&c.submitted>=c.at)) { throw Error('ORDER_SNAPSHOT'); }
            snapshot={page:c.page,at:c.at,total:c.total,items:orderItems(c.items,c.total),submitted:c.submitted};
        }
        return {tab:a.tab,rewardId:a.rewardId,rewardAt:a.rewardAt,revision:a.revision,before:a.before,at:a.at,snapshot};
    }
    function readOrderStore(raw) {
        if (raw===null) { return {schemaVersion:1,orders:[],active:null,blockedUntil:0}; }
        if (typeof raw!=='string'||raw.length>4000000) { throw Error('ORDER_STORAGE'); }
        const v=JSON.parse(raw);
        if (v.schemaVersion!==1||!Array.isArray(v.orders)||v.orders.length>5000||!Number.isSafeInteger(v.blockedUntil)||v.blockedUntil<0||v.blockedUntil>Date.now()+orderTTL()+60000) { throw Error('ORDER_STORAGE'); }
        const orders=v.orders.map(cleanOrder);
        if (new Set(orders.map(r=>r.order)).size!==orders.length) { throw Error('ORDER_DUPLICATE'); }
        checkOrderGroups(orders);
        return {schemaVersion:1,orders,active:cleanActive(v.active),blockedUntil:v.blockedUntil};
    }
    function getOrders() { const raw=GM_getValue(orderKey(),null);if(getOrders.cached&&getOrders.raw===raw){return getOrders.cached;}const parsed=readOrderStore(raw);getOrders.raw=raw;getOrders.cached=parsed;return parsed; }
    function sameBinding(r,a) { return !!r&&!!a&&r.id===a.rewardId&&r.at===a.rewardAt; }
    function freshActive(store,tab,w,now,proofs=[]) {
        const a=store.active;
        return store.blockedUntil<=now&&a&&a.tab===tab&&a.at<=now&&now-a.at<=orderTTL()&&a.revision<=w?.revision&&w.rewards.some(r=>sameBinding(r,a))&&!proofs.some(p=>p.rewardId===a.rewardId&&p.rewardAt===a.rewardAt&&w.rewards.some(r=>proofMatches(p,r,w)))&&!store.orders.some(r=>r.rewardId===a.rewardId&&r.rewardAt===a.rewardAt&&r.after===0)?a:null;
    }
    function checkOrderGroups(orders) {
        const groups=new Map();
        for(const r of orders){const k=r.rewardId+':'+r.rewardAt;const list=groups.get(k)||[];list.push(r);groups.set(k,list);}
        for(const rows of groups.values()){
            rows.sort((a,b)=>a.at-b.at);let spent=0,last=null;
            for(const r of rows){if(last&&(last.after===0||r.before>last.before-last.total)||r.before+spent>OTR.rewardValue*100){throw Error('ORDER_CONFLICT');}spent+=r.total;last=r;}
            if(spent>OTR.rewardValue*100){throw Error('ORDER_CONFLICT');}
        }
    }
    function mergeOrder(store,record) {
        const r=cleanOrder(record),old=store.orders.find(x=>x.order===r.order);
        if (old) {
            // Repeated success reload is idempotent, even if observation timestamps differ.
            if (JSON.stringify({...old,at:0})!==JSON.stringify({...r,at:0})) { throw Error('ORDER_CONFLICT'); }
            return store;
        }
        if (store.orders.length>=5000) { throw Error('ORDER_LIMIT'); }
        const orders=[...store.orders,r];checkOrderGroups(orders);return {...store,orders};
    }
    // Independent provider evidence survives diagnostic rotation and older readers.
    function proofKey() { return KEY+':zift-exhaustion:v1'; }
    function cleanProof(p) {
        if (!p||!hashOK(p.rewardId)||typeof p.rewardSerial!=='string'||!OTR.serial.test(p.rewardSerial)||!validTime(p.rewardAt)||!validTime(p.at)||p.at<p.rewardAt||!Number.isSafeInteger(p.revision)||p.revision<0||!['confirmed','review'].includes(p.state)||p.source!=='native-exhaustion') { throw Error('PROOF_RECORD'); }
        return {rewardId:p.rewardId,rewardSerial:p.rewardSerial,rewardAt:p.rewardAt,revision:p.revision,at:p.at,state:p.state,source:p.source};
    }
    function readProofStore(raw) {
        if (raw===null) { return []; }
        if (typeof raw!=='string'||raw.length>2000000) { throw Error('PROOF_STORAGE'); }
        const v=JSON.parse(raw);
        if (v.schemaVersion!==1||!Array.isArray(v.proofs)||v.proofs.length>5000) { throw Error('PROOF_STORAGE'); }
        const rows=v.proofs.map(cleanProof);
        if (new Set(rows.map(p=>p.rewardId+':'+p.rewardAt+':'+p.rewardSerial)).size!==rows.length) { throw Error('PROOF_DUPLICATE'); }
        return rows;
    }
    function getProofs() {
        const raw=GM_getValue(proofKey(),null);
        if (getProofs.cached&&getProofs.raw===raw) { return getProofs.cached; }
        const rows=readProofStore(raw);getProofs.raw=raw;getProofs.cached=rows;return rows;
    }
    function proofMatches(p,r,w) { return sameBinding(r,p)&&p.rewardSerial===r.serial&&p.revision<=w.revision; }
    function mergeProof(rows,e,w,at,confirmed) {
        const r=w?.rewards.find(r=>sameBinding(r,e)&&r.serial===e.rewardSerial);
        if (!r||e.identity!=='matched'||e.matches!==1||e.revision!==w.revision) { return rows; }
        const old=rows.find(p=>proofMatches(p,r,w));
        if (old&&(old.state==='review'||old.at>=at)) { return rows; }
        if (confirmed&&e.cents===0&&e.readiness==='zero-unconfirmed') {
            if (old) { return rows; }
            if (rows.length>=5000) { throw Error('PROOF_LIMIT'); }
            return [...rows,cleanProof({...e,at,state:'confirmed',source:'native-exhaustion'})];
        }
        if (old&&(e.readiness==='positive'||['conflict','invalid'].includes(e.readiness))) { return rows.map(p=>p===old?cleanProof({...p,at,state:'review'}):p); }
        return rows;
    }
    function rewardBalanceView(reward, workspace, observations, orders=[], proofs=[]) {
        let last=null, review=false, zero=false;
        const eligible=observations.filter(o=>o && o.identity==='matched' && o.rewardId===reward.id && o.rewardSerial===reward.serial && o.rewardAt===reward.at && Number.isSafeInteger(o.revision) && o.revision>=0 && o.revision<=workspace.revision && Number.isSafeInteger(o.at) && o.at>=reward.at && o.at<=Date.now()+60000 && o.currency==='CAD'&&['home','catalogue','product','cart','checkout','confirmation-candidate'].includes(o.stage)).sort((a,b)=>a.at-b.at);
        for (const o of eligible) {
            if (o.readiness==='positive'&&eligible.some(other=>other.at===o.at&&other.readiness==='positive'&&other.cents!==o.cents)) { review=true;continue; }
            if (o.readiness==='zero-unconfirmed') { zero=true; continue; }
            if (o.readiness==='conflict'||o.readiness==='invalid') { review=true; continue; }
            if (o.readiness!=='positive'||!Number.isSafeInteger(o.cents)||o.cents<=0||o.cents>reward.value*100) { continue; }
            if (last && (o.at===last.at && o.cents!==last.cents || o.cents>last.cents)) { review=true; continue; }
            last=o;zero=false;
        }
        const proof=proofs.find(p=>proofMatches(p,reward,workspace));
        const exhausted=orders.filter(r=>sameBinding(reward,r)&&r.after===0&&r.total===r.before).sort((a,b)=>b.at-a.at)[0];
        if (proof) {
            const laterConflict=eligible.some(o=>o.at>=proof.at&&(o.readiness==='positive'||['conflict','invalid'].includes(o.readiness)));
            if (proof.state==='review'||laterConflict) { return {cents:last?.cents??null,at:last?.at??null,status:'Balance needs review'}; }
            return {cents:0,at:proof.at,status:'Fully redeemed'};
        }
        if (exhausted) {
            if (review||last&&last.at>exhausted.at&&last.cents>0) { return {cents:last?.cents??null,at:last?.at??null,status:'Balance needs review'}; }
            return {cents:0,at:exhausted.at,status:'Fully redeemed'};
        }
        if (!last) { return {cents:null,at:null,status:zero?'Zero needs confirmation':review?'Balance needs review':'Balance not verified'}; }
        return {cents:last.cents,at:last.at,status:review?'Balance needs review':zero?'Zero needs confirmation':last.cents<reward.value*100?'Partially redeemed':'Available'};
    }
    // Durable evidence is separate from diagnostic retention. Preserve the accepted
    // minimum positive observation, latest contradiction and pending zero per binding.
    function balanceKey() { return KEY+':zift-balances:v1'; }
    function cleanBalanceEvidence(o) {
        if (!o||!hashOK(o.rewardId)||typeof o.rewardSerial!=='string'||!OTR.serial.test(o.rewardSerial)||!validTime(o.rewardAt)||!validTime(o.at)||o.at<o.rewardAt||!Number.isSafeInteger(o.revision)||o.revision<0||!['positive','zero-unconfirmed','conflict','invalid'].includes(o.readiness)||!['home','catalogue','product','cart','checkout','confirmation-candidate'].includes(o.stage)||o.identity!=='matched'||o.currency!=='CAD'||(o.readiness==='positive'?(!validMoney(o.cents)||o.cents===0):o.readiness==='zero-unconfirmed'?o.cents!==0:o.cents!==null)) { throw Error('BALANCE_RECORD'); }
        return {rewardId:o.rewardId,rewardSerial:o.rewardSerial,rewardAt:o.rewardAt,revision:o.revision,at:o.at,stage:o.stage,identity:'matched',currency:'CAD',readiness:o.readiness,cents:o.cents};
    }
    function balanceBinding(o) { return o.rewardId+':'+o.rewardAt+':'+o.rewardSerial; }
    function readBalanceStore(raw) {
        if(raw===null){return [];}
        if(typeof raw!=='string'||raw.length>6000000){throw Error('BALANCE_STORAGE');}
        const v=JSON.parse(raw);
        if(v.schemaVersion!==1||!Array.isArray(v.evidence)||v.evidence.length>15000){throw Error('BALANCE_STORAGE');}
        const rows=v.evidence.map(cleanBalanceEvidence),keys=rows.map(o=>balanceBinding(o)+':'+(['invalid','conflict'].includes(o.readiness)?'conflict':o.readiness));
        if(new Set(keys).size!==keys.length){throw Error('BALANCE_STORAGE');}return rows;
    }
    function getBalanceEvidence() {
        const raw=GM_getValue(balanceKey(),null);
        if(getBalanceEvidence.raw===raw&&getBalanceEvidence.cached){return getBalanceEvidence.cached;}
        const rows=readBalanceStore(raw);getBalanceEvidence.raw=raw;getBalanceEvidence.cached=rows;return rows;
    }
    function compactBalances(w,retained,incoming) {
        const groups=new Map(),orphans=[];
        const bindings=new Set((w?.rewards||[]).map(r=>r.id+':'+r.at+':'+r.serial));
        const matches=o=>bindings.has(balanceBinding(o))&&o.revision<=w.revision;
        for(const o of retained){if(!matches(o)){orphans.push(o);continue;}const k=balanceBinding(o),list=groups.get(k)||[];list.push(o);groups.set(k,list);}
        for(const o of incoming){
            if(!o||!matches(o)||o.identity!=='matched'||!['positive','zero-unconfirmed','conflict','invalid'].includes(o.readiness)){continue;}
            let row;try{row=cleanBalanceEvidence(o);}catch{continue;}
            const k=balanceBinding(row),list=groups.get(k)||[];list.push(row);groups.set(k,list);
        }
        const out=[...orphans];
        for(const list of groups.values()){
            list.sort((a,b)=>a.at-b.at);let positive=null,zero=null,conflict=null;
            for(const o of list){
                if(o.readiness==='positive'){
                    if(list.some(x=>x.at===o.at&&x.readiness==='positive'&&x.cents!==o.cents)||positive&&o.cents>positive.cents){if(!positive&&retained.some(x=>x===o)){positive=o;}conflict={...o,readiness:'conflict',cents:null};continue;}
                    if(!positive||o.cents<positive.cents||zero&&o.at>=zero.at){positive=o;}
                    if(zero&&o.at>=zero.at){zero=null;}
                }else if(o.readiness==='zero-unconfirmed'){if(!zero){zero=o;}}
                else{conflict=o;}
            }
            out.push(...[positive,zero,conflict].filter(Boolean));
        }
        if(out.length>15000){throw Error('BALANCE_LIMIT');}return out.sort((a,b)=>balanceBinding(a).localeCompare(balanceBinding(b))||a.at-b.at||a.readiness.localeCompare(b.readiness));
    }
    function retainedHistory(observations,w) {
        // Existing projection can consume this evidence without a new financial rule.
        const saved=getBalanceEvidence().filter(o=>w?.rewards.some(r=>sameBinding(r,o)&&r.serial===o.rewardSerial&&o.revision<=w.revision));
        return [...saved,...observations];
    }
    function retainBalances(w,observations) {
        const raw=GM_getValue(balanceKey(),null),old=readBalanceStore(raw),next=compactBalances(w,old,observations);
        if(JSON.stringify(old)===JSON.stringify(next)){return 'unchanged';}
        const encoded=JSON.stringify({schemaVersion:1,evidence:next});readBalanceStore(encoded);
        if(GM_getValue(balanceKey(),null)!==raw){throw Error('BALANCE_CONFLICT');}
        GM_setValue(balanceKey(),encoded);if(GM_getValue(balanceKey(),null)!==encoded){throw Error('BALANCE_STORAGE');}return 'verified';
    }
    function privateBundle(workspace) {
        const keys=[KEY,KEY+':zift-observations:v1',balanceKey(),orderKey(),proofKey()],raw=keys.map(k=>GM_getValue(k,null));
        const w=raw[0]===null?validate(workspace):validate(JSON.parse(raw[0]));
        const legacy=raw[1]===null?[]:JSON.parse(raw[1]).observations;
        if(!Array.isArray(legacy)||legacy.length>250){throw Error('BALANCE_STORAGE');}
        const balances=compactBalances(w,readBalanceStore(raw[2]),legacy),orders=readOrderStore(raw[3]).orders,proofs=readProofStore(raw[4]);
        if(keys.some((k,i)=>GM_getValue(k,null)!==raw[i])){throw Error('STALE_WRITE');}
        const bound=o=>w.rewards.some(r=>sameBinding(r,o)&&(!o.rewardSerial||r.serial===o.rewardSerial));
        return {format:'reward-redemption-private',schemaVersion:1,workspace:{...w,events:[]},balances:balances.filter(bound),orders:orders.filter(bound),proofs:proofs.filter(bound),archive:{balances:balances.filter(o=>!bound(o)),orders:orders.filter(o=>!bound(o)),proofs:proofs.filter(o=>!bound(o))}};
    }
    function validateBundle(v) {
        if(v?.format!=='reward-redemption-private'||v.schemaVersion!==1){throw Error('INVALID_IMPORT');}
        const workspace=validate(v.workspace),balances=readBalanceStore(JSON.stringify({schemaVersion:1,evidence:v.balances})),orders=readOrderStore(JSON.stringify({schemaVersion:1,orders:v.orders,active:null,blockedUntil:0})).orders,proofs=readProofStore(JSON.stringify({schemaVersion:1,proofs:v.proofs}));
        if([...balances,...orders,...proofs].some(o=>!workspace.rewards.some(r=>sameBinding(r,o)&&(!o.rewardSerial||r.serial===o.rewardSerial))||('revision'in o&&o.revision>workspace.revision))){throw Error('INVALID_IMPORT');}
        const archive=v.archive||{balances:[],orders:[],proofs:[]};
        const archived={balances:readBalanceStore(JSON.stringify({schemaVersion:1,evidence:archive.balances})),orders:readOrderStore(JSON.stringify({schemaVersion:1,orders:archive.orders,active:null,blockedUntil:0})).orders,proofs:readProofStore(JSON.stringify({schemaVersion:1,proofs:archive.proofs}))};
        return {workspace,balances,orders,proofs,archive:archived};
    }
    function planEvidenceRestore(bundle,w,raw) {
        const exact=r=>w.rewards.some(x=>sameBinding(x,r)&&(!r.rewardSerial||x.serial===r.rewardSerial));
        if([...bundle.balances,...bundle.orders,...bundle.proofs].some(r=>!exact(r))){throw Error('REWARD_CONFLICT');}
        const oldOrders=readOrderStore(raw[0]);if(oldOrders.active&&Date.now()-oldOrders.active.at<=orderTTL()){throw Error('ACTIVE_CONFLICT');}
        let nextOrders=oldOrders;for(const r of [...bundle.orders,...(bundle.archive?.orders||[]).filter(exact)]){nextOrders=mergeOrder(nextOrders,r);}
        const balances=readBalanceStore(raw[1]),incoming=[...bundle.balances,...(bundle.archive?.balances||[]).filter(exact)].map(o=>({...o,revision:w.revision}));
        // Existing newer evidence must not be silently contradicted by imports.
        for(const o of incoming){const current=balances.find(x=>balanceBinding(x)===balanceBinding(o)&&x.readiness==='positive');if(current&&o.readiness==='positive'&&(o.at>=current.at&&o.cents>current.cents||o.at<current.at&&o.cents<current.cents)){throw Error('REWARD_CONFLICT');}}
        const nextBalances=compactBalances(w,balances,incoming),proofs=readProofStore(raw[2]),nextProofs=[...proofs];
        for(const p of [...bundle.proofs,...(bundle.archive?.proofs||[]).filter(exact)]){const candidate={...p,revision:w.revision},old=proofs.find(o=>balanceBinding(o)===balanceBinding(p));if(old){if(old.state!==p.state||old.at!==p.at){throw Error('REWARD_CONFLICT');}}else{nextProofs.push(candidate);}}
        const encoded=[JSON.stringify(nextOrders),JSON.stringify({schemaVersion:1,evidence:nextBalances}),JSON.stringify({schemaVersion:1,proofs:nextProofs})];
        readOrderStore(encoded[0]);readBalanceStore(encoded[1]);readProofStore(encoded[2]);return encoded;
    }
    function orderSummaries(reward,orders) {
        return orders.filter(o=>sameBinding(reward,o)).sort((a,b)=>b.at-a.at).map(o=>({at:o.at,total:o.total,merchant:o.items.map(i=>i.merchant+' × '+i.quantity).join(', '),last4:o.order.slice(-4),provenance:o.provenance}));
    }
    function readRewardBalances(workspace) {
        try {
            const raw=GM_getValue(KEY+':zift-observations:v1',null), store=raw===null?null:JSON.parse(raw);
            if (store&&(store.schemaVersion!==1||!Array.isArray(store.observations)||store.observations.length>250)) { return []; }
            let orders=[];try { orders=getOrders().orders; } catch { /* order store unavailable */ }
            const proofs=getProofs();const history=retainedHistory(store?.observations||[],workspace);return workspace.rewards.map(r=>({id:r.id,...rewardBalanceView(r,workspace,history,orders,proofs),orders:orderSummaries(r,orders),orderCount:orders.filter(o=>sameBinding(r,o)).length,recordedCents:orders.filter(o=>sameBinding(r,o)).reduce((n,o)=>n+o.total,0)}));
        } catch { return []; }
    }
    function startZiftAdapter() {
    // Zift observation adapter. No claim controller, native clicks, or workspace writes.
    const Zift = Object.freeze({
        origin:'https://zillionsgift.ca', key:KEY+':zift-observations:v1', limit:250,
        selectors:Object.freeze({ serial:'.card-serial-item .card-serial', balance:'.card-balance-item .card-balance', signout:'[data-role="card-signout-link"]', header:'.page-header,.nav-sections-mobile' })
    });
    const zStages = ['home','catalogue','product','cart','checkout','confirmation-candidate','validating','unknown'];
    const zIdentity = ['matched','unmatched','ambiguous','pending','signed-out','header-unavailable','workspace-unavailable'];
    const zReadiness = ['positive','zero-unconfirmed','missing','conflict','invalid','pending'];
    const zEventNames = ['ZIFT_INIT','ZIFT_IDENTITY','ZIFT_BALANCE','ZIFT_STAGE','ZIFT_CONFLICT','ZIFT_OBSERVATION','ZIFT_SIGNOUT','ZIFT_STRUCTURE','ZIFT_ROUTE','ZIFT_SESSION','ZIFT_EMAIL_FIELDS','ZIFT_EMAIL_FILL','ZIFT_CHECKOUT','ZIFT_CONFIRMATION','ZIFT_RECONCILE','ZIFT_ZERO'];
    function ziftStage(classes,path='') {
        const rules = [['checkout-complete-index','confirmation-candidate'],['checkout-onepage-success','confirmation-candidate'],['checkout-cart-index','cart'],['checkout-index-index','checkout'],['catalog-product-view','product'],['catalog-category-view','catalogue']];
        const matches=rules.filter(([cls])=>classes.includes(cls));
        if (!matches.length && /^\/(?:en\/|fr\/)?loginDetails\/?$/i.test(path)) { return 'validating'; }
        return matches.length===1?matches[0][1]:matches.length===0&&(/^\/(?:en|fr)\/?$/.test(path)||path==='/')?'home':'unknown';
    }
    function ziftRoute(origin,path) { return origin===Zift.origin && typeof path==='string' && path.startsWith('/'); }
    function ziftCents(value) {
        // Exact CAD display formats; no currency conversion or fallback to zero.
        const t=String(value??'').trim().replace(/\u00a0|\u202f/g,' ');
        let m=t.match(/^\$\s*(\d{1,5})\.(\d{2})$/);
        if (!m) { m=t.match(/^(\d{1,5}),(\d{2})\s*\$$/); }
        return m?Number(m[1])*100+Number(m[2]):null;
    }
    function ziftEvidence({serials,balances,signout,stage,workspace,signedOut=false}) {
        const result={stage:zStages.includes(stage)?stage:'unknown',identity:'pending',readiness:'pending',cents:null,matches:0,serialCount:serials.length,balanceCount:balances.length,signoutCount:signout,rewardId:null,revision:null};
        if (result.stage==='validating') { return result; }
        if (!signout) { return {...result,identity:signedOut?'signed-out':'header-unavailable'}; }
        const ss=[...new Set(serials.map(x=>String(x).trim()))];
        if (ss.length>1) { return {...result,identity:'ambiguous',readiness:'conflict'}; }
        if (ss.length!==1 || !OTR.serial.test(ss[0]) || /^0+$/.test(ss[0])) { return result; }
        const found=workspace?.rewards.filter(r=>r.serial===ss[0])||[];
        result.matches=found.length;
        result.identity=!workspace?'workspace-unavailable':found.length===1?'matched':found.length>1?'ambiguous':'unmatched';
        if (found.length===1) { result.rewardId=found[0].id;result.revision=workspace.revision;result.rewardSerial=found[0].serial;result.rewardAt=found[0].at; }
        if (found.length>1) { return {...result,readiness:'conflict'}; }
        if (!balances.length || balances.every(x=>!String(x).trim())) { return {...result,readiness:'missing'}; }
        const amounts=balances.map(ziftCents);
        if (amounts.some(x=>x===null)) { return {...result,readiness:'invalid'}; }
        if (new Set(amounts).size!==1) { return {...result,readiness:'conflict'}; }
        const cents=amounts[0];
        if (found.length===1 && cents>found[0].value*100) { return {...result,readiness:'conflict'}; }
        return {...result,cents,readiness:cents===0?'zero-unconfirmed':'positive'};
    }
    function ziftEmailFields(doc,stage) {
        const result={state:'not-applicable',emailCount:0,confirmCount:0,pair:[]};
        if (stage==='checkout') {
            const containers=[...doc.querySelectorAll('#customer-email-fieldset')],fields=[...doc.querySelectorAll('#customer-email')];
            result.emailCount=fields.length;
            if (containers.length>1||fields.length>1) { return {...result,state:'ambiguous'}; }
            if (containers.length!==1||fields.length!==1) { return {...result,state:'missing'}; }
            const f=fields[0],container=containers[0];
            if (container.tagName!=='FIELDSET'||f.tagName!=='INPUT'||f.type!=='email'||f.name!=='username'||!container.contains(f)||!f.form||!f.form.contains(container)||f.form.getAttribute('data-role')!=='email-with-possible-login') { return {...result,state:'ambiguous'}; }
            if (!f.isConnected||!f.getClientRects().length||f.closest('[hidden],[aria-hidden="true"],[inert]')||getComputedStyle(f).visibility!=='visible'||f.disabled||f.readOnly||f.matches(':disabled')||f.getAttribute('aria-disabled')==='true') { return {...result,state:'unavailable'}; }
            return {...result,state:'ready',pair:[f]};
        }
        if (stage!=='product') { return result; }
        const forms=[...doc.querySelectorAll('#product_addtocart_form')];
        const email=[...doc.querySelectorAll('#giftcard_recipient_email')],confirm=[...doc.querySelectorAll('#giftcard_recipient_email_reenter')];
        result.emailCount=email.length;result.confirmCount=confirm.length;
        if (forms.length>1||email.length>1||confirm.length>1) { return {...result,state:'ambiguous'}; }
        if (forms.length!==1||email.length!==1||confirm.length!==1) { return {...result,state:'missing'}; }
        const pair=[email[0],confirm[0]],form=forms[0];
        if (form.tagName!=='FORM'||pair.some((f,i)=>f.tagName!=='INPUT'||f.type!=='email'||f.form!==form||!form.contains(f)||f.name!==['giftcard_recipient_email','giftcard_recipient_email_reenter'][i])) { return {...result,state:'ambiguous'}; }
        if (pair.some(f=>!f.isConnected||!f.getClientRects().length||f.closest('[hidden],[aria-hidden="true"],[inert]')||getComputedStyle(f).visibility!=='visible'||f.disabled||f.readOnly||f.matches(':disabled')||f.getAttribute('aria-disabled')==='true')) { return {...result,state:'unavailable'}; }
        return {...result,state:'ready',pair};
    }
    function ziftFieldsValid(fields) {
        return fields.pair.every(f=>f.validity.valid&&f.getAttribute('aria-invalid')!=='true');
    }
    function ziftFillEmail(doc,fields,email,stage,authorized) {
        if (!emailOK(email)||fields.state!=='ready'||fields.pair.some(f=>f.value&&f.value!==email)) { return 'conflict'; }
        for (const field of fields.pair) {
            const fresh=ziftEmailFields(doc,stage());
            if (!authorized()||fresh.state!=='ready'||fresh.pair.some((f,i)=>f!==fields.pair[i]||f.value&&f.value!==email)) { return 'rejected'; }
            if (field.value===email) { continue; }
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,email);
            field.dispatchEvent(new Event('input',{bubbles:true}));field.dispatchEvent(new Event('change',{bubbles:true}));
            if (field.value!==email) { return 'rejected'; }
        }
        const fresh=ziftEmailFields(doc,stage());
        return authorized()&&fresh.state==='ready'&&fresh.pair.every((f,i)=>f===fields.pair[i]&&f.value===email)&&ziftFieldsValid(fresh)?'filled':'rejected';
    }
    // Only non-secret inventory metadata is rendered; credential is resolved again at click time.
    function ziftInventory(workspace,history,orders=[],proofs=[]) {
        return (workspace?.rewards||[]).map(r=>{
            const balance=rewardBalanceView(r,workspace,history,orders,proofs);
            return {id:r.id,last4:r.serial.slice(-4),value:r.value,used:r.used,...balance,history:balance.status==='Fully redeemed'||r.used&&balance.cents===null&&balance.status==='Balance not verified'};
        }).sort((a,b)=>Number(a.history)-Number(b.history)||Number(b.cents!==null)-Number(a.cents!==null)||(b.at??0)-(a.at??0));
    }
    function ziftNavigationReward(workspace,id,expected) {
        const r=workspace?.rewards.find(x=>x.id===id);
        return r&&expected&&r.serial===expected.serial&&r.at===expected.at&&r.url===expected.url&&rewardURL(r.url)?r:null;
    }
    function ziftSafe(e) {
        const count=x=>Number.isSafeInteger(x)&&x>=0&&x<=100000?x:0;
        return {...diagnosticExtras(e),stage:zStages.includes(e.stage)?e.stage:'unknown',identity:zIdentity.includes(e.identity)?e.identity:'pending',readiness:zReadiness.includes(e.readiness)?e.readiness:'pending',cents:Number.isSafeInteger(e.cents)&&e.cents>=0&&e.cents<=9999999?e.cents:null,currency:'CAD',matches:count(e.matches),serialCount:count(e.serialCount),balanceCount:count(e.balanceCount),signoutCount:count(e.signoutCount),emailCount:count(e.emailCount),confirmCount:count(e.confirmCount),emailState:['not-applicable','missing','ambiguous','ready','filled','already-filled','conflict','unavailable','rejected','attempted','user-edited'].includes(e.emailState)?e.emailState:'not-applicable',fillSource:['manual','automatic'].includes(e.fillSource)?e.fillSource:null,reconcile:['available','partial','review','unknown','exhausted'].includes(e.reconcile)?e.reconcile:'unknown',navigation:['requested','rejected','cancelled'].includes(e.navigation)?e.navigation:null,...(e.orderState&&['waiting','cart-ready','cart-unknown','submitted','confirmed','recovery-required','conflict','storage-unavailable'].includes(e.orderState)?{orderState:e.orderState}:{}),...( ['persisted','recovered','duplicate','restored','exhaustion-confirmed','conflict','storage-unavailable','rejected'].includes(e.orderOutcome)?{orderOutcome:e.orderOutcome}:{}),...(['native-alert','none','conflict','unverified'].includes(e.providerSignal)?{providerSignal:e.providerSignal}:{}),...(['provider-confirmed','provider-conflict','passive-confirmed','passive-inconclusive','manual-requested','storage-unavailable'].includes(e.verification)?{verification:e.verification}:{}),...([0,1].includes(e.verificationAttempts)?{verificationAttempts:e.verificationAttempts}:{}),...(['no-verified-balance','manual-cancelled','storage-unavailable'].includes(e.verificationReason)?{verificationReason:e.verificationReason}:{}),...(['unsupported-stage','busy','missing','hidden','different-message','ambiguous','matched'].includes(e.alertState)?{alertState:e.alertState}:{}),...(typeof e.headerVisible==='boolean'?{headerVisible:e.headerVisible}:{}),...(typeof e.bindingChanged==='boolean'?{bindingChanged:e.bindingChanged}:{}),...('confirmedCents' in e?{confirmedCents:Number.isSafeInteger(e.confirmedCents)&&e.confirmedCents>=0&&e.confirmedCents<=9999999?e.confirmedCents:null}:{}),previousCents:Number.isSafeInteger(e.previousCents)&&e.previousCents>=0&&e.previousCents<=9999999?e.previousCents:null};
    }
    function ziftRecord(e,at,session) {
        return {...ziftSafe(e),version:VERSION,at,session,rewardId:e.identity==='matched'&&hashOK(e.rewardId)?e.rewardId:null,revision:e.identity==='matched'&&Number.isSafeInteger(e.revision)&&e.revision>=0?e.revision:null,rewardSerial:e.identity==='matched'&&typeof e.rewardSerial==='string'&&OTR.serial.test(e.rewardSerial)?e.rewardSerial:null,rewardAt:e.identity==='matched'&&Number.isSafeInteger(e.rewardAt)&&e.rewardAt>=0?e.rewardAt:null};
    }
    function ziftReadStore(raw) {
        if (raw===null) { return {schemaVersion:1,observations:[],events:[]}; }
        const v=JSON.parse(raw);
        if (v.schemaVersion!==1 || !Array.isArray(v.observations) || !Array.isArray(v.events) || v.observations.length>Zift.limit || v.events.length>Zift.limit) { throw Error('ZIFT_STORAGE'); }
        const validMeta=r=>r&&Number.isSafeInteger(r.at)&&r.at>=0&&typeof r.session==='string'&&/^[a-f0-9-]{36}$/.test(r.session)&&typeof r.version==='string'&&/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(r.version);
        if (!v.observations.every(validMeta)||!v.events.every(r=>validMeta(r)&&zEventNames.includes(r.event))) { throw Error('ZIFT_STORAGE'); }
        return {schemaVersion:1,observations:v.observations.map(r=>({...ziftRecord(r,r.at,r.session),version:r.version})),events:v.events.map(r=>({...ziftSafe(r),event:r.event,version:r.version,at:r.at,session:r.session}))};
    }
    function ziftAppend(store,e,at,session,profile,previous) {
        const r=ziftRecord(e,at,session), safe=ziftSafe(r);
        // Compare like-for-like sanitized records; absent optional fields must not look like transitions.
        previous=previous?ziftRecord(previous,at,session):null;
        const same=(a,b)=>JSON.stringify({...a,durationMs:null,storageMs:null,balanceWrite:null,storageReadback:null,lockAcquired:null,previousStorage:null,suppressedEvents:null})===JSON.stringify({...b,durationMs:null,storageMs:null,balanceWrite:null,storageReadback:null,lockAcquired:null,previousStorage:null,suppressedEvents:null});
        const prior=store.observations.at(-1);
        const duplicate=prior&&prior.session===session&&same(ziftSafe(prior),safe)&&prior.rewardId===r.rewardId&&prior.revision===r.revision&&prior.rewardSerial===r.rewardSerial&&prior.rewardAt===r.rewardAt;
        if (duplicate&&!r.previousStorage) { return store; }
        const names=[];
        if (!previous) { names.push('ZIFT_INIT'); }
        if (!previous||previous.stage!==r.stage) { names.push('ZIFT_STAGE','ZIFT_ROUTE');if(r.stage==='checkout'){names.push('ZIFT_CHECKOUT');}if(r.stage==='confirmation-candidate'){names.push('ZIFT_CONFIRMATION');} }
        if (!previous||previous.identity!==r.identity||previous.matches!==r.matches||previous.rewardId!==r.rewardId) { names.push('ZIFT_IDENTITY','ZIFT_SESSION'); }
        if (!previous||previous.readiness!==r.readiness||previous.cents!==r.cents) { names.push('ZIFT_BALANCE');if(r.readiness==='zero-unconfirmed'){names.push('ZIFT_ZERO');} }
        if (['product','checkout'].includes(r.stage)&&(!previous||['emailCount','confirmCount','emailState'].some(k=>previous[k]!==r[k]))) { names.push('ZIFT_EMAIL_FIELDS'); }
        if (r.fillSource&&(!previous||previous.emailState!==r.emailState||previous.fillSource!==r.fillSource)) { names.push('ZIFT_EMAIL_FILL'); }
        if (r.reconcile!=='unknown'&&(!previous||['reconcile','cents','confirmedCents','providerSignal','verification'].some(k=>previous[k]!==r[k]))) { names.push('ZIFT_RECONCILE'); }
        const fault=['ambiguous','unmatched','workspace-unavailable'].includes(r.identity)||(['conflict','invalid'].includes(r.readiness)||r.readiness==='zero-unconfirmed'&&r.reconcile!=='exhausted')||['ambiguous','conflict','rejected'].includes(r.emailState)||r.reconcile==='review'||r.navigation==='rejected';
        if ((fault||r.verification==='storage-unavailable'||r.verification==='provider-conflict'||r.orderState==='conflict'||r.orderState==='storage-unavailable'||['conflict','storage-unavailable','rejected'].includes(r.orderOutcome))&&(!previous||['identity','readiness','cents','reconcile','emailState','navigation','verification','orderState','orderOutcome','alertState','headerVisible','bindingChanged'].some(k=>previous[k]!==r[k]))) { names.push('ZIFT_CONFLICT'); }
        if(r.previousStorage){names.push('ZIFT_CONFLICT');}
        if (r.identity==='signed-out'&&previous?.identity!=='signed-out') { names.push('ZIFT_SIGNOUT'); }
        if (profile==='aggressive'&&(!previous||['serialCount','balanceCount','signoutCount','alertCandidates','visibleAlerts','emptyMessages','matchingMessages','conflictingMessages','duplicateMessages'].some(k=>previous[k]!==r[k]))) { names.push('ZIFT_STRUCTURE'); }
        if (!previous||['stage','identity','readiness','cents','matches','emailCount','confirmCount','emailState','fillSource','reconcile','navigation','orderState','orderOutcome','providerSignal','verification','alertState','headerVisible','bindingChanged','confirmedCents','correlation','rewardId','revision','rewardSerial','rewardAt'].some(k=>previous[k]!==r[k])) { names.push('ZIFT_OBSERVATION'); }
        const entries=[...new Set(names)].filter(n=>profile!=='errors'||n==='ZIFT_CONFLICT').map(event=>({...safe,event,version:VERSION,at,session}));
        if(profile==='errors'&&entries.length){
            const context=store.observations.slice(-10).filter(o=>o.session===session).map(o=>({...ziftSafe(o),event:'ZIFT_OBSERVATION',version:o.version,at:o.at,session:o.session}));
            entries.unshift(...context.filter(o=>!store.events.some(x=>x.at===o.at&&x.session===o.session&&x.event===o.event)));
        }
        const dropped=Math.max(0,store.events.length+entries.length-Zift.limit);if(entries.length&&dropped){entries[entries.length-1].droppedEvents=dropped+(store.events.at(-1)?.droppedEvents||0);}
        const bounded=boundedStructures([...store.events,...entries].slice(-Zift.limit));
        return {schemaVersion:1,observations:boundedStructures([...store.observations,r].slice(-Zift.limit)),events:bounded};
    }
    function ziftExport(store,profile) {
        const events=store.events.map(r=>({...ziftSafe(r),event:r.event,version:r.version,at:r.at,session:r.session}));let structures=0;
        for(let i=events.length-1;i>=0;i--){if(events[i].structure&&++structures>20){delete events[i].structure;}}
        const result={schemaVersion:1,version:VERSION,adapter:'zift-observation',diagnosticLevel:profile,summary:diagnosticSummary(events,Zift.limit),events};
        while(JSON.stringify(result,null,2).length>900000&&events.length){events.shift();}result.summary={...diagnosticSummary(events,Zift.limit),exportDropped:store.events.length-events.length,rotationDroppedLowerBound:Math.max(0,...store.events.map(e=>e.droppedEvents||0))};return result;
    }
    function successEvidence(doc,path) {
        if (path!=='/en/checkout/complete'&&path!=='/en/checkout/complete/') { return null; }
        if (!doc.body.classList.contains('checkout-complete-index')||doc.body.getAttribute('aria-busy')!=='false') { return null; }
        const roots=[...doc.querySelectorAll('.checkout-success')];
        if (roots.length!==1) { return null; }
        const ps=[...roots[0].querySelectorAll('p')].filter(p=>/^Your order number is:/i.test(p.textContent.trim()));
        if (ps.length!==1) { return null; }
        const m=ps[0].textContent.trim().match(/^Your order number is:\s*(\d{6,20})\.?$/i);
        if (!m||ps[0].querySelectorAll('strong').length!==1||ps[0].querySelector('strong').textContent.trim()!==m[1]) { return null; }
        const balances=[...doc.querySelectorAll('.card-balance-item .card-balance')];
        const amounts=balances.map(x=>ziftCents(x.textContent));
        // Only static, agreeing completion headers qualify. A dynamic fallback is not evidence.
        const zero=balances.length>0&&balances.some(visibleNative)&&amounts.every(x=>x===0)&&balances.every(x=>!x.hasAttribute('data-bind')&&!x.closest('[data-bind*="formattedBalance"]'));
        return {order:m[1],zero};
    }
    function recoveryPage(stage,path,completion) {
        return !!completion||['home','catalogue'].includes(stage)||/^\/en\/trackorder\/?$/.test(path);
    }
    function recoveredOrder(reward,workspace,history,orders,details,now) {
        if (!reward||!details.attested||!validOrder(details.order)||!validMoney(details.total)||!details.total||!validTime(details.at)||details.at>now||details.at<reward.at) { throw Error('RECOVERY'); }
        const prior=rewardBalanceView(reward,workspace,history.filter(o=>o.at<=details.at),orders.filter(o=>o.at<details.at));
        if (prior.cents===null||prior.cents<details.total||prior.status==='Balance needs review'||prior.status==='Fully redeemed') { throw Error('RECOVERY'); }
        return cleanOrder({order:details.order,rewardId:reward.id,rewardAt:reward.at,at:details.at,currency:'CAD',before:prior.cents,total:details.total,items:[{merchant:details.merchant,quantity:1,unitCents:details.total}],after:details.zeroAttested&&details.zeroEvidence&&prior.cents===details.total?0:null,provenance:'recovered'});
    }
    function eligibleZeroOrder(reward,workspace,history,orders) {
        if (!reward) { return null; }
        const last=orders.filter(r=>sameBinding(reward,r)).sort((a,b)=>b.at-a.at)[0];
        if (!last||last.after!==null||last.total!==last.before) { return null; }
        const view=rewardBalanceView(reward,workspace,history,orders);
        if (view.status!=='Zero needs confirmation'||view.cents!==last.before||view.at>last.at) { return null; }
        return last;
    }
    const visibleNative=f=>f.isConnected&&f.getClientRects().length>0&&!f.closest('[hidden],[aria-hidden="true"],[inert]')&&getComputedStyle(f).visibility==='visible';
    // Match the exact provider notice in a visible native message, not framework internals.
    function exhaustionAlert(doc,stage,detail=null) {
        if (!['home','catalogue'].includes(stage)) { return 'unsupported-stage'; }
        if (doc.body.getAttribute('aria-busy')==='true') { return 'busy'; }
        const expected="Looks like you've already redeemed the full balance of your card. Please check your email account for your order confirmation email from ZillionsGift.ca.";
        const nodes=[...doc.querySelectorAll('.page.messages .message-error,.page.messages [role="alert"],.messages .message-error,.messages [data-ui-id="message-error"],[role="alert"].message-error,[role="alert"][data-ui-id="message-error"],.page.messages .message.error')];
        if(detail){detail.alertCandidates=nodes.length;}if (!nodes.length) { return 'missing'; }
        const visible=nodes.filter(f=>visibleNative(f)&&!f.closest('template,script,style')&&[...ancestors(f)].every(x=>getComputedStyle(x).opacity!=='0'));
        if(detail){detail.visibleAlerts=visible.length;}if (!visible.length) { return 'hidden'; }
        // A parent alert may contain several messages. Prefer the innermost native message.
        const leaves=visible.filter(f=>!visible.some(other=>other!==f&&f.contains(other)));
        // Empty provider message slots are not contradictory evidence; identical notices agree.
        const messages=leaves.map(f=>(f.innerText||'').trim().replace(/\s+/g,' ')),texts=[...new Set(messages.filter(Boolean))];
        if(detail){detail.emptyMessages=messages.filter(x=>!x).length;detail.matchingMessages=messages.filter(x=>x===expected).length;detail.conflictingMessages=messages.filter(x=>x&&x!==expected).length;detail.duplicateMessages=messages.filter(Boolean).length-texts.length;
            if(detail.structure){Object.assign(detail.structure,{nativeAlertRoots:nodes.filter(x=>x.getAttribute('role')==='alert').length,nativeErrorLeaves:leaves.filter(x=>x.matches('.message-error,[data-ui-id="message-error"]')).length,emptyAlertRoots:leaves.filter((x,i)=>!messages[i]&&x.getAttribute('role')==='alert').length,nestedCandidates:visible.length-leaves.length});}}
        
        if (!texts.includes(expected)) { return 'different-message'; }
        return texts.every(t=>t===expected)?'matched':'ambiguous';
    }
    function* ancestors(f) { for(let x=f;x;x=x.parentElement) { yield x; } }
    function nativeExhaustion(doc,stage) { return exhaustionAlert(doc,stage)==='matched'; }
    function placeOrderControl(doc) {
        const found=[...doc.querySelectorAll('button,input[type="submit"]')].filter(f=>visibleNative(f)&&!f.disabled&&!f.matches(':disabled')&&f.getAttribute('aria-disabled')!=='true'&&/^place order$/i.test((f.tagName==='INPUT'?f.value:f.textContent).trim()));
        return found.length===1?found[0]:null;
    }
    function checkoutCart(doc) {
        // Screenshot-derived semantic contract; unknown markup fails closed to explicit recovery.
        const tables=[...doc.querySelectorAll('table')].filter(t=>visibleNative(t)&&[...t.querySelectorAll('thead th')].map(x=>x.textContent.trim().toLowerCase()).join('|')==='item|recipient(s) email|egift value');
        const summaries=[...doc.querySelectorAll('.opc-block-summary,#opc-sidebar')].filter(x=>visibleNative(x)&&/Order Summary/i.test(x.innerText)&&/Available Balance/i.test(x.innerText)&&/Order Total/i.test(x.innerText)&&/Remaining Balance/i.test(x.innerText));
        const roots=summaries.filter(x=>!summaries.some(y=>x!==y&&x.contains(y)));
        if (tables.length!==1||roots.length!==1) { return null; }
        const text=roots[0].innerText;
        const money=label=>{const m=[...text.matchAll(new RegExp(label+'\\s*(\\$\\s*\\d{1,5}\\.\\d{2})','gi'))];return m.length===1?ziftCents(m[0][1]):null;};
        const before=money('Available Balance'),total=money('Order Total'),remaining=money('Remaining Balance');
        if (!validMoney(before)||!validMoney(total)||!validMoney(remaining)||total===0||before-total!==remaining) { return null; }
        const items=[];
        for (const row of tables[0].querySelectorAll('tbody tr')) {
            if (!visibleNative(row)||row.cells.length!==3) { return null; }
            const merchant=(row.cells[0].querySelector('.product-item-name')?.textContent||row.cells[0].innerText).trim();
            const amount=ziftCents(row.cells[2].innerText);
            const blocks=[...roots[0].querySelectorAll('.product-item')].filter(x=>x.querySelector('.product-item-name')?.textContent.trim()===merchant);
            const q=blocks.length===1?blocks[0].innerText.match(/\bQty:\s*(\d{1,3})\b/i):null;
            const quantity=q?Number(q[1]):0;
            if (!quantity||amount===null||amount%quantity!==0) { return null; }
            items.push({merchant,quantity,unitCents:amount/quantity});
        }
        try { return {before,total,items:orderItems(items,total)}; } catch { return null; }
    }
    function associatedOrder(a,completion,now) {
        if (!a||!a.snapshot||a.snapshot.submitted===null||now<a.snapshot.submitted||now-a.snapshot.submitted>orderTTL()||!completion) { return null; }
        return cleanOrder({order:completion.order,rewardId:a.rewardId,rewardAt:a.rewardAt,at:now,currency:'CAD',before:a.before,total:a.snapshot.total,items:a.snapshot.items,after:completion.zero&&a.before===a.snapshot.total?0:null,provenance:'associated'});
    }
    async function runZift() {
        if (!ziftRoute(location.origin,location.pathname)) { return; }
        const roots=()=>[...document.querySelectorAll(Zift.selectors.header)];
        const elements=(selector)=>[...new Set(roots().flatMap(root=>[...root.querySelectorAll(selector)]))];
        const nativeProcessing=()=>[...document.querySelectorAll('main p,main div,.page-main p,.page-main div,[role="status"],[aria-busy="true"]')].some(node=>node.children.length===0&&visibleNative(node)&&/^Please wait while we validate your card details[.!…]*$/i.test(node.textContent.trim()));
        const stage=()=>nativeProcessing()?'validating':ziftStage([...document.body.classList],location.pathname);
        // Launcher presence is independent of recognition; only verified product fields may be filled.
        let stopped=false, busy=false, previous=null, candidate='', since=0, profile='standard', lastError='', pendingStorage=null, suppressed=0, suppressedSinceWrite=0;
        const session=crypto.randomUUID();
        const readWorkspace=()=>{
            try { const raw=GM_getValue(KEY,null);return raw===null?blank():validate(JSON.parse(raw)); } catch { return null; }
        };
        const workspace=readWorkspace();
        const Icons=sharedIconDefinitions();
        const icon=name=>`<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${Icons[name]||Icons.info}</svg>`;
        const host=document.createElement('div');host.style.cssText='position:fixed;right:0;top:0;z-index:2147483646;pointer-events:none';document.body.append(host);
        const root=host.attachShadow({mode:'closed'});
        root.innerHTML=`<style>:host{font:14px/1.45 system-ui,sans-serif;color:#17212a;--surface:#f8fafc;--tonal:#e7eef6;--primary:#244e78;--muted:#4b5d70;--line:#ccd7e2}*{box-sizing:border-box}[hidden]{display:none!important}section{pointer-events:auto;width:min(340px,100vw);height:100dvh;overflow:auto;background:var(--surface);box-shadow:-4px 0 20px #0002;transition:transform .18s ease} :host([data-mode=wide]) section{width:min(720px,100vw)}:host([data-mode=closed]) section{visibility:hidden;transform:translateX(100%);pointer-events:none;transition:transform .18s ease,visibility 0s .18s}header{position:sticky;top:0;display:flex;align-items:center;gap:8px;padding:12px 16px;background:var(--surface);border-bottom:1px solid var(--line);z-index:1}header div{flex:1;min-width:0}header strong,small{display:block}small{color:var(--muted);font-size:13px}button{font:inherit;color:inherit;background:var(--tonal);border:0;min-height:48px;border-radius:24px;padding:8px 12px;cursor:pointer}button:focus-visible,summary:focus-visible{outline:3px solid #476e99;outline-offset:2px}.icon{display:grid;place-items:center;width:48px;padding:0;background:transparent;flex:none}#zEdge{display:none;position:fixed;right:0;top:clamp(0px,96px,calc(100dvh - 48px));width:48px;height:48px;border-radius:14px 0 0 14px;background:var(--primary);color:white;pointer-events:auto;place-items:center;padding:0}:host([data-mode=closed]) #zEdge{display:grid}main{padding:16px}.metric{background:var(--tonal);border-radius:14px;padding:16px;margin:0 0 16px}.metric strong{display:block;font-size:28px;font-variant-numeric:tabular-nums}#zStatus{background:var(--tonal);padding:12px;border-radius:12px}#zStatus[data-tone=warning]{background:#fff0d5;color:#714600}details{margin-top:20px}summary{cursor:pointer;min-height:48px;display:flex;align-items:center;gap:8px}summary::after{content:'';width:7px;height:7px;border-right:2px solid currentColor;border-bottom:2px solid currentColor;transform:rotate(-45deg);margin-left:auto;margin-right:4px}details[open]>summary::after{transform:rotate(45deg)}#zExport,#zFill{width:100%}#zFill{background:var(--primary);color:white}button:disabled{opacity:.55;cursor:default}.zList{display:grid;gap:8px}.zReward{background:var(--tonal);border-radius:12px;padding:12px;display:grid;gap:4px;overflow-wrap:anywhere}.zReward button{background:var(--primary);color:white;width:100%;display:flex;gap:8px;align-items:center;justify-content:center}.zReward strong{font-size:18px}#zSaved{margin-top:16px}#zSaved h2{font-size:16px;margin:0 0 8px}#zHistory{margin-top:8px}#zEmail{margin-top:8px}#zStatus[data-tone=success]{background:#e3f1e8;color:#205b39}#zRecovery{display:grid;gap:8px}#zRecovery label{display:grid;gap:4px}#zRecovery input:not([type=checkbox]),#zRecovery select{width:100%;min-height:40px;font:inherit}#zOrders button{margin-top:8px;max-width:100%}.zOrderActions{display:flex;flex-wrap:wrap;gap:4px}.zOrderActions button{flex:1 1 110px;width:auto;background:var(--surface);color:var(--primary)}svg{flex:none;pointer-events:none} @media(max-width:360px){header{padding:8px 12px;gap:4px}main{padding:12px}}@media(prefers-reduced-motion:reduce){section,:host([data-mode=closed]) section{transition:none}}${sharedPresentationCSS()} .zList{gap:0}.zReward.rrRow{background:transparent;border-radius:0;padding:10px 0}.zReward.rrRow strong{font-size:16px}.zReward.rrRow>.rrOpen{background:var(--tonal);color:var(--primary);width:auto}.zReward.rrRow small{grid-column:1/-1}.zReward.rrRow details{grid-column:1/-1;margin:0}.zReward.rrRow>button:not(.rrOpen){grid-column:1/-1;background:transparent;color:var(--primary);justify-content:flex-start;width:auto}main{padding:12px}#zSaved,#zOrders{margin-top:8px}#zSettings{margin-top:16px}#zCurrent{padding:8px 0;border-bottom:1px solid var(--line)}#zBalance{font-variant-numeric:tabular-nums}#zStatus{margin:8px 0;padding:10px}#zEmail,#zInventoryHint{margin:4px 0}</style><button id="zEdge" type="button" aria-label="Open Reward Redemption" title="Open Reward Redemption">${icon('gift')}</button><section id="zTray" aria-label="Reward Redemption observation"><header class="rrHeader"><div class="rrTitle">${icon('gift')}<div><strong>Reward Redemption</strong><small>Zift · Redeem rewards</small></div></div><div class="rrControls"><button type="button" class="icon" id="zSettingsOpen" aria-label="Settings" aria-controls="zSettings" aria-expanded="false">${icon('settings')}</button><button type="button" class="icon" id="zSide" aria-label="Move drawer">↔</button><button type="button" class="icon" id="zWidth" aria-label="Expand tray">${icon('expand')}</button><button type="button" class="icon" id="zClose" aria-label="Minimize tray">${icon('close')}</button></div><div class="rrBalance"><div class="rrBalanceLine"><small>Verified remaining</small><strong id="zTotalAmount">—</strong></div><small id="zTotals">0 verified · 0 unverified</small></div></header><main><div id="zPhase" class="rrState" role="status">Reading native page…</div><div id="zCurrent"><small>Current card · observed balance</small><strong id="zBalance">—</strong><small id="zAssociation">Waiting for card data</small></div><p id="zStatus" role="status" aria-live="polite">Reading the Zift page.</p><p id="zManualHint">Continue on the Zift website. You review and place all orders yourself.</p><p id="zLast" hidden></p><button id="zFill" type="button" hidden>Fill email fields</button><small id="zEmail" hidden></small><div class="rrNav" aria-label="Workspace sections"><button type="button" id="zRewardsNav">Rewards</button><button type="button" id="zOrdersNav">Orders</button></div><div id="zSaved"><h2>Saved rewards</h2><small id="zInventoryHint">Last confirmed balances</small><p id="zNavigation" role="status" hidden></p><div id="zInventory" class="zList"></div><details id="zHistory" hidden><summary>Completed and marked-used rewards</summary><div id="zHistoryList" class="zList"></div></details></div><details id="zOrders"><summary>${icon('gift')}Redemption history</summary><div id="zOrderList" class="zList"></div><button id="zRecover" type="button" hidden>Recover completed order</button><div id="zRecovery" hidden><p>Use a completed receipt or native order lookup. Enter the actual order details and select the reward. Nothing is submitted to Zift.</p><label>Order number <input id="zRecoveryOrder" inputmode="numeric" maxlength="20" autocomplete="off"></label><label>Order date and time (optional)<input id="zRecoveryAt" type="datetime-local"><small>Use the receipt time for older orders; otherwise the recovery time is recorded.</small></label><label>Saved reward <select id="zRecoveryReward"></select></label><label>Merchant <input id="zRecoveryMerchant" maxlength="100"></label><label>Order total (CAD) <input id="zRecoveryAmount" inputmode="decimal" placeholder="5.00"></label><label><input type="checkbox" id="zRecoveryZero"> I verified this completed order and its association with the selected reward.</label><label><input type="checkbox" id="zRecoveryExhausted"> I independently verified the available balance is zero (not a projected cart balance).</label><button id="zRecoverySave" type="button">Save recovered order</button><button id="zRecoveryCancel" type="button">Cancel</button></div><button id="zConfirmZero" type="button" hidden>Confirm exhausted reward</button><p id="zOrderMessage" role="status"></p><button id="zTrack" type="button">${icon('external')} Track order on Zift</button></details><details id="zSettings"><summary>${icon('settings')}Settings &amp; data</summary><button id="zOrderBackup" type="button">Export private order history</button><button id="zOrderRestore" type="button">Restore order history</button><input id="zOrderFile" type="file" accept="application/json,.json" hidden><small>Order numbers are private. Keep exports safe.</small><details><summary>Complete private backup &amp; restore</summary><button id="zFullBackup" type="button">Back up all records</button><button id="zFullRestore" type="button">Restore balance and order evidence</button><input id="zFullFile" type="file" accept="application/json,.json" hidden><small>Restore the workspace on Prepaid Rewards first, then use the same file here. Existing conflicts are not overwritten.</small></details><details id="zDiagnostics"><summary>${icon('settings')}Diagnostics</summary><small id="zProfile"></small><button id="zExport" type="button">${icon('download')} Export Zift diagnostics</button><small>Technical observations exclude private reward credentials.</small></details></details></main></section>`;
        const el=id=>root.getElementById(id);
        let view=cleanView(workspace?.view);
        // Origin-local, non-sensitive UI preference only. Never write shared workspace preferences.
        try { const local=sessionStorage.getItem('reward-redemption:zift-view');if(local){view=cleanView(JSON.parse(local));} } catch { /* optional UI preference */ }
        function mode(m,focus=false) {
            view=cleanView({...view,mode:m,width:m==='closed'?view.width:m});host.dataset.mode=view.mode;
            el('zTray').inert=m==='closed';el('zTray').setAttribute('aria-hidden',String(m==='closed'));
            el('zWidth').setAttribute('aria-label',m==='wide'?'Compact tray':'Expand tray');el('zWidth').innerHTML=icon(m==='wide'?'compact':'expand');
            try { sessionStorage.setItem('reward-redemption:zift-view',JSON.stringify(view)); } catch { /* optional UI preference */ }
            if(focus){el(m==='closed'?'zEdge':'zClose').focus();}
        }
        try{el('zHistory').open=sessionStorage.getItem('rr:history-open')==='true';el('zHistory').addEventListener('toggle',()=>sessionStorage.setItem('rr:history-open',String(el('zHistory').open)));}catch{/* optional preference */}
        mode(view.mode);el('zEdge').onclick=()=>mode(view.width,true);el('zClose').onclick=()=>mode('closed',true);el('zWidth').onclick=()=>mode(view.mode==='wide'?'compact':'wide');
        installDrawerSide(host,el('zSide'),'rr:zift-side');
        el('zSettingsOpen').onclick=()=>{const d=el('zSettings');d.open=!d.open;if(d.open){d.querySelector('summary').focus();d.scrollIntoView({block:'nearest'});}};
        el('zSettings').addEventListener('toggle',()=>el('zSettingsOpen').setAttribute('aria-expanded',String(el('zSettings').open)));
        el('zRewardsNav').onclick=()=>{el('zSaved').scrollIntoView({block:'start'});};el('zOrdersNav').onclick=()=>{el('zOrders').open=true;el('zOrders').querySelector('summary').focus();el('zOrders').scrollIntoView({block:'nearest'});};
        function paint(e,msg='',warning=false) {
            setStatusLabel(el('zPhase'),e.stage==='validating'?'Provider processing — validating reward':e.stage==='checkout'?'User action required — place order on website':e.stage==='confirmation-candidate'?'Checking order confirmation':e.identity==='matched'&&e.readiness==='positive'?'Reward ready':e.readiness==='conflict'||e.readiness==='invalid'?'Balance needs review':e.readiness==='zero-unconfirmed'?'Balance verification required':'Choose a saved reward',warning||['conflict','invalid','zero-unconfirmed'].includes(e.readiness)?'warning':e.identity==='matched'&&e.readiness==='positive'?'success':'info');
            el('zBalance').textContent=e.readiness==='positive'&&e.cents!==null?'$'+(e.cents/100).toFixed(2):'—';
            el('zAssociation').textContent=({matched:'Matched saved reward · serial match',unmatched:'No matching saved reward',ambiguous:'Card identity needs review',pending:'Waiting for card data','signed-out':'Sign in on the Zift website','header-unavailable':'Card identity unavailable on this page','workspace-unavailable':'Saved inventory unavailable'})[e.identity];
            const status=msg||(e.stage==='validating'?'Validating your card. Wait for the website.':e.identity==='signed-out'?'Choose a saved reward to sign in.':({positive:'Balance observed.', 'zero-unconfirmed':'Zero displayed; balance is not verified.','missing':'Waiting for balance data.',conflict:'Conflicting page values. No reconciliation.',invalid:'Balance format not recognized.',pending:e.stage==='home'?'Choose a saved reward to open.':'Waiting for signed-in card data.'})[e.readiness]);
            el('zStatus').textContent=status;el('zStatus').dataset.tone=warning||['zero-unconfirmed','conflict','invalid'].includes(e.readiness)?'warning':e.readiness==='positive'?'success':'info';
            if(e.stage==='confirmation-candidate'&&!msg){
                const completion=successEvidence(document,location.pathname);
                if(completion){
                    let confirmed=null;try{confirmed=getOrders().orders.find(r=>r.order===completion.order);}catch{/* storage unavailable */}
                    const w=readWorkspace(),r=confirmed&&w?.rewards.find(x=>sameBinding(x,confirmed));
                    if(confirmed&&r){
                        let projection=null;try{projection=rewardBalanceView(r,w,retainedHistory(ziftReadStore(GM_getValue(Zift.key,null)).observations,w),getOrders().orders,getProofs());}catch{/* balance unavailable */}
                        el('zAssociation').textContent='Order linked to saved reward';
                        el('zStatus').textContent=projection?.status==='Fully redeemed'?'Order saved. Reward fully redeemed.':projection?.status==='Balance needs review'?'Order saved. Balance needs review.':'Order saved. Balance awaits verification.';
                        el('zStatus').dataset.tone=projection?.status==='Balance needs review'?'warning':'success';
                        if(projection?.status==='Fully redeemed'){el('zBalance').textContent='$0.00';}
                    }else{el('zStatus').textContent='Order confirmed. Recover it in Redemption history.';el('zStatus').dataset.tone='info';}
                }
            }
            if(e.reconcile==='exhausted'&&e.readiness!=='pending'&&!lastError&&e.verification!=='storage-unavailable'){el('zBalance').textContent='$0.00';el('zStatus').textContent=e.providerSignal==='native-alert'?'Provider confirmed: reward fully redeemed.':'Reward fully redeemed.';el('zStatus').dataset.tone='success';}
            el('zProfile').textContent='Detail: '+profile+' · Version '+VERSION;
        }
        let fillResult=null, manualFill=false, navigation=null, inventorySignature='',orderSignature=null,orderState='waiting',orderOutcome=null,verification=null,proofSignature='',proofSince=0,seenBinding=null,switchedBinding=false,passiveOrder=null;
        let tab=null,orderTrackingSuspended=false;
        // Random aliases live in GM storage, never in page-accessible storage.
        const correlationKey=KEY+':diagnostic-aliases:v1';
        function correlate(e,create=false){
            if(e.identity!=='matched'){return tab||session;}
            try{
                const raw=GM_getValue(correlationKey,null),rows=raw===null?[]:JSON.parse(raw);
                if(!Array.isArray(rows)||rows.length>5000){return tab||session;}
                const match=rows.find(x=>sameBinding({id:e.rewardId,at:e.rewardAt},x)&&validNonce(x.alias));if(match){return match.alias;}
                if(!create||rows.length>=5000){return tab||session;}
                const alias=crypto.randomUUID(),next=JSON.stringify([...rows,{rewardId:e.rewardId,rewardAt:e.rewardAt,alias}]);
                if(GM_getValue(correlationKey,null)!==raw){return tab||session;}GM_setValue(correlationKey,next);return GM_getValue(correlationKey,null)===next?alias:tab||session;
            }catch{return tab||session;}
        }
        try { const k='reward-redemption:zift-order-tab';tab=sessionStorage.getItem(k);if(!validNonce(tab)){tab=crypto.randomUUID();sessionStorage.setItem(k,tab);} } catch { tab=null; }
        async function writeOrders(change, navigationWrite=false) {
            if (!navigator.locks) { throw Error('ORDER_LOCK'); }
            let result=false;
            await navigator.locks.request(orderKey(),{ifAvailable:true},lock=>{
                if (!lock||stopped||orderTrackingSuspended&&!navigationWrite) { return; }
                const raw=GM_getValue(orderKey(),null),old=readOrderStore(raw),next=change(old);
                if (next!==old&&JSON.stringify(next)!==JSON.stringify(old)) {
                    const encoded=JSON.stringify(next);readOrderStore(encoded);
                    if (GM_getValue(orderKey(),null)!==raw) { throw Error('ORDER_CONFLICT'); }
                    GM_setValue(orderKey(),encoded);
                    if (GM_getValue(orderKey(),null)!==encoded) { throw Error('ORDER_STORAGE'); }
                }
                result=true;
            });
            return result;
        }
        function activeFor(w) { try { return tab?freshActive(getOrders(),tab,w,Date.now(),getProofs()):null; } catch { return null; } }
        async function trackOrder(w,e) {
            const now=Date.now(),stageNow=e.stage;
            if(stageNow==='checkout'&&!/^\/en\/checkout\/?$/.test(location.pathname)){orderState='cart-unknown';return;}
            if (!tab) { orderState='storage-unavailable';return; }
            if(orderTrackingSuspended){orderState='waiting';return;}
            const completion=successEvidence(document,location.pathname);
            const old=getOrders(),a=freshActive(old,tab,w,now,getProofs());
            if(old.active&&now-old.active.at>orderTTL()){
                await writeOrders(store=>store.active&&JSON.stringify(store.active)===JSON.stringify(old.active)?{...store,active:null}:store);orderState=completion?'recovery-required':'waiting';return;
            }
            if(old.active&&e.identity==='matched'&&(old.active.rewardId!==e.rewardId||old.active.rewardAt!==e.rewardAt||old.active.tab!==tab)){
                await writeOrders(store=>store.active&&JSON.stringify(store.active)===JSON.stringify(old.active)?{...store,active:null,blockedUntil:old.active.tab===tab?0:now+orderTTL()}:store);orderState='conflict';return;
            }
            if (completion) {
                const existing=old.orders.find(r=>r.order===completion.order);
                if (existing) {
                    orderState='confirmed';if(!orderOutcome){orderOutcome='duplicate';}
                    // Reuse the existing DOM observer; one delayed passive check, no navigation.
                    if (existing.provenance==='associated'&&existing.after===null&&now-existing.at>=5000&&now-existing.at<=orderTTL()&&passiveOrder!==existing.order) {
                        passiveOrder=existing.order;
                        const bound=w?.rewards.find(r=>sameBinding(r,existing));
                        if(existing.before>existing.total){verification=bound&&e.identity==='matched'&&sameBinding(bound,e)&&e.readiness==='positive'&&e.cents===existing.before-existing.total?'passive-confirmed':'passive-inconclusive';return;}
                        const safe=bound&&['matched','header-unavailable'].includes(e.identity)&& (e.identity!=='matched'||sameBinding(bound,e)&&e.cents===0)&&completion.zero;
                        if (!safe) { verification='passive-inconclusive';return; }
                        const saved=await writeOrders(store=>{
                            const live=store.orders.find(r=>r.order===existing.order),current=successEvidence(document,location.pathname),fresh=readWorkspace(),ev=evidence(fresh);
                            if (!live||JSON.stringify(live)!==JSON.stringify(existing)||!current?.zero||current.order!==existing.order||!fresh?.rewards.some(r=>sameBinding(r,existing))||!['matched','header-unavailable'].includes(ev.identity)||ev.identity==='matched'&&(!sameBinding(bound,ev)||ev.cents!==0)||store.active||store.blockedUntil>Date.now()) { return store; }
                            const orders=store.orders.map(r=>r===live?cleanOrder({...r,after:0}):r);checkOrderGroups(orders);return {...store,orders};
                        });
                        verification=saved&&getOrders().orders.some(r=>r.order===existing.order&&r.after===0)?'passive-confirmed':'passive-inconclusive';
                    }
                    return;
                }
                const record=associatedOrder(a,completion,now);
                if (!record||e.stage!=='confirmation-candidate'||['ambiguous','unmatched','signed-out','workspace-unavailable'].includes(e.identity)||e.identity==='matched'&&(e.rewardId!==a.rewardId||e.readiness==='positive')) { orderState='recovery-required';return; }
                const saved=await writeOrders(store=>{
                    const latest=freshActive(store,tab,readWorkspace(),Date.now(),getProofs()),current=successEvidence(document,location.pathname);
                    if (!latest||JSON.stringify(latest)!==JSON.stringify(a)||!current||current.order!==completion.order||current.zero!==completion.zero) { return store; }
                    return {...mergeOrder(store,record),active:null};
                });
                orderState=saved&&getOrders().orders.some(x=>JSON.stringify(x)===JSON.stringify(record))?'confirmed':'recovery-required';orderOutcome=orderState==='confirmed'?'persisted':saved?'conflict':'storage-unavailable';if(orderState==='confirmed'&&record.after===0){verification='passive-confirmed';}return;
            }
            if (['validating','unknown'].includes(stageNow)||e.identity==='signed-out'||e.identity==='ambiguous'||e.identity==='unmatched'||e.readiness==='conflict') {
                if (old.active&&(old.active.tab===tab||e.identity==='ambiguous'||e.identity==='unmatched'||stageNow==='validating')) { await writeOrders(store=>{if(!store.active||JSON.stringify(store.active)!==JSON.stringify(old.active)){return store;}return {...store,active:null,blockedUntil:store.active.tab!==tab?now+orderTTL():store.blockedUntil};}); }
                orderState='waiting';return;
            }
            if (e.identity==='matched'&&e.readiness==='positive'&&previous?.identity==='matched'&&previous.rewardId===e.rewardId&&previous.rewardAt===e.rewardAt&&previous.cents===e.cents&&['home','catalogue','product','cart','checkout'].includes(stageNow)) {
                if (!a||a.rewardId!==e.rewardId||a.rewardAt!==e.rewardAt||a.before!==e.cents) {
                    await writeOrders(store=>{
                        if (store.blockedUntil>now||getProofs().some(p=>sameBinding(w.rewards.find(r=>r.id===e.rewardId),p))) { return store; }
                        const live=store.active&&now-store.active.at<=orderTTL();
                        if (live&&store.active.tab!==tab) { return {...store,active:null,blockedUntil:now+orderTTL()}; }
                        return {...store,active:{tab,rewardId:e.rewardId,rewardAt:e.rewardAt,revision:w.revision,before:e.cents,at:now,snapshot:null}};
                    });
                }
            }
            if (stageNow!=='checkout') {
                if (a?.snapshot) { await writeOrders(store=>{const latest=freshActive(store,tab,w,now,getProofs());return latest?.snapshot?{...store,active:{...latest,snapshot:null}}:store;}); }
                orderState='waiting';return;
            }
            const live=activeFor(w),cart=live?checkoutCart(document):null;
            if (!live||!cart||cart.before!==live.before||!placeOrderControl(document)) {
                if(live?.snapshot&&!live.snapshot.submitted){await writeOrders(store=>{const current=freshActive(store,tab,w,now,getProofs());return current?.snapshot&&!current.snapshot.submitted?{...store,active:{...current,snapshot:null}}:store;});}
                orderState='cart-unknown';return;
            }
            if (live.snapshot?.submitted) { if(live.snapshot.total!==cart.total||JSON.stringify(live.snapshot.items)!==JSON.stringify(cart.items)){await writeOrders(store=>{const current=freshActive(store,tab,w,now,getProofs());return current&&JSON.stringify(current)===JSON.stringify(live)?{...store,active:null,blockedUntil:now+orderTTL()}:store;});orderState='conflict';return;}orderState='submitted';return; }
            if (live.snapshot&&live.snapshot.page!==session) { await writeOrders(store=>({...store,active:null,blockedUntil:now+orderTTL()}));orderState='conflict';return; }
            const snapshot={page:session,at:now,total:cart.total,items:cart.items,submitted:null};
            if (!live.snapshot||JSON.stringify({...live.snapshot,at:0})!==JSON.stringify({...snapshot,at:0})) {
                await writeOrders(store=>{const current=freshActive(store,tab,w,now,getProofs());return current&&JSON.stringify(current)===JSON.stringify(live)?{...store,active:{...current,snapshot}}:store;});
            }
            orderState=activeFor(w)?.snapshot?'cart-ready':'cart-unknown';
        }
        function observeOrder(event) {
            if (!event.isTrusted||stage()!=='checkout'||!/^\/en\/checkout\/?$/.test(location.pathname)||!tab) { return; }
            const control=placeOrderControl(document);
            if (!control||!(event.type==='click'&&event.composedPath().includes(control)||event.type==='submit'&&event.submitter===control)) { return; }
            const w=readWorkspace(),a=activeFor(w),cart=checkoutCart(document),now=Date.now(),e=evidence(w);
            if(orderTrackingSuspended||!a||!['matched','header-unavailable'].includes(e.identity)||e.identity==='matched'&&(e.rewardId!==a.rewardId||e.rewardAt!==a.rewardAt||e.cents!==a.before)){return;}
            if (!a?.snapshot||a.snapshot.page!==session||a.snapshot.submitted!==null||!cart||cart.before!==a.before||cart.total!==a.snapshot.total||JSON.stringify(cart.items)!==JSON.stringify(a.snapshot.items)) { return; }
            // Never delay, cancel or synthesize the native action. If the write loses the race, recover explicitly.
            void writeOrders(store=>{const current=freshActive(store,tab,readWorkspace(),now,getProofs());return current&&JSON.stringify(current)===JSON.stringify(a)?{...store,active:{...current,snapshot:{...current.snapshot,submitted:now}}}:store;}).catch(()=>{});
        }
        document.addEventListener('click',observeOrder,true);document.addEventListener('submit',observeOrder,true);
        function openTrack() {
            window.open('https://zillionsgift.ca/en/trackorder/','_blank','noopener,noreferrer');
        }
        el('zTrack').onclick=openTrack;
        function paintOrders(w,orders,completion) {
            if(orderSignature?.orders!==orders||orderSignature?.revision!==w?.revision){
                orderSignature={orders,revision:w?.revision};el('zOrderList').replaceChildren();
                const groups=new Map();for(const r of orders.slice().reverse()){const k=r.rewardId+':'+r.rewardAt,list=groups.get(k)||[];list.push(r);groups.set(k,list);}
                for(const list of groups.values()){
                    const reward=w?.rewards.find(x=>sameBinding(x,list[0])),group=document.createElement('div'),heading=document.createElement('strong');heading.textContent=reward?'Card ending '+reward.serial.slice(-4):'Reward not in current workspace';group.className='zList';group.dataset.reward=list[0].rewardId;heading.tabIndex=-1;group.append(heading);el('zOrderList').append(group);
                    for(const r of list){
                    const row=document.createElement('div');row.className='zReward';
                    const title=document.createElement('strong');title.textContent='$'+(r.total/100).toFixed(2)+' CAD';row.append(title);
                    const detail=document.createElement('small');detail.textContent=r.items.map(i=>i.merchant+' × '+i.quantity).join(', ')+' · '+(r.provenance==='recovered'?'Recovered':'Associated')+' · '+new Date(r.at).toLocaleDateString()+' · '+(w?.rewards.find(x=>sameBinding(x,r))?'Card ending '+w.rewards.find(x=>sameBinding(x,r)).serial.slice(-4):'Reward not in current workspace');row.append(detail);
                    const ref=document.createElement('small'),masked='Order ending '+r.order.slice(-4);ref.textContent=masked;row.append(ref);
                    const actions=document.createElement('div');actions.className='zOrderActions';
                    const reveal=document.createElement('button');reveal.type='button';reveal.textContent='Reveal order #';reveal.setAttribute('aria-expanded','false');
                    reveal.onclick=()=>{const show=reveal.getAttribute('aria-expanded')!=='true';ref.textContent=show?'Order '+r.order:masked;reveal.textContent=show?'Hide order #':'Reveal order #';reveal.setAttribute('aria-expanded',String(show));};
                    const copy=document.createElement('button');copy.type='button';copy.setAttribute('aria-label','Copy order #');copy.innerHTML=icon('copy');copy.append(document.createTextNode('Copy #'));
                    copy.onclick=async()=>{try{await navigator.clipboard.writeText(r.order);el('zOrderMessage').textContent='Order number copied.';}catch{ref.textContent='Order '+r.order;reveal.textContent='Hide order #';reveal.setAttribute('aria-expanded','true');el('zOrderMessage').textContent='Clipboard unavailable. Select the revealed order number to copy.';}};
                    const track=document.createElement('button');track.type='button';track.innerHTML=icon('external');track.append(document.createTextNode('Track order'));track.onclick=openTrack;
                    actions.append(reveal,copy,track);row.append(actions);group.append(row);
                    }
                }
                if(!orders.length){el('zOrderList').textContent='No recorded orders yet.';}
            }
            el('zRecover').hidden=!recoveryPage(stage(),location.pathname,completion)||!w?.rewards.length||!!completion&&orders.some(r=>r.order===completion.order);
            if(completion&&!el('zRecover').hidden&&!el('zOrders').dataset.offered){el('zOrders').open=true;el('zOrders').dataset.offered='yes';}
            if(el('zRecover').hidden){el('zRecovery').hidden=true;el('zRecoveryOrder').value='';}
        }
        el('zRecover').onclick=()=>{
            const w=readWorkspace(),c=successEvidence(document,location.pathname);el('zRecoveryReward').replaceChildren();
            const placeholder=document.createElement('option');placeholder.value='';placeholder.textContent='Choose reward';el('zRecoveryReward').append(placeholder);
            for(const r of w?.rewards||[]){const o=document.createElement('option');o.value=r.id;o.textContent='Card ending '+r.serial.slice(-4)+' · $'+r.value;el('zRecoveryReward').append(o);}
            el('zRecoveryOrder').value=c?.order||'';el('zRecoveryOrder').readOnly=!!c;el('zRecoveryAt').value='';el('zRecoveryZero').checked=false;el('zRecoveryExhausted').checked=false;el('zRecovery').hidden=false;el('zRecoveryReward').focus();
        };
        function zeroCandidate(w,history,orders,e) {
            if (!['home','catalogue'].includes(e.stage)||e.identity!=='matched'||e.readiness!=='zero-unconfirmed'||previous?.identity!=='matched'||previous.rewardId!==e.rewardId||previous.rewardAt!==e.rewardAt||previous.readiness!=='zero-unconfirmed') { return null; }
            return eligibleZeroOrder(w?.rewards.find(r=>r.id===e.rewardId&&r.at===e.rewardAt),w,history,orders);
        }
        el('zConfirmZero').onclick=async()=>{
            if(el('zConfirmZero').disabled){return;}el('zConfirmZero').disabled=true;
            try {
                const w=readWorkspace(),old=getOrders(),r=zeroCandidate(w,ziftReadStore(GM_getValue(Zift.key,null)).observations,old.orders,evidence(w));
                if(!r){throw Error('RECOVERY');}
                if(!window.confirm('Confirm that you independently verified this completed order and the card’s actual available balance is zero, not a projected or loading value?')){return;}
                const next=cleanOrder({...r,after:0});
                const ok=await writeOrders(store=>{
                    const fresh=readWorkspace(),current=zeroCandidate(fresh,ziftReadStore(GM_getValue(Zift.key,null)).observations,store.orders,evidence(fresh));
                    if(!current||JSON.stringify(current)!==JSON.stringify(r)||store.active&&Date.now()-store.active.at<=orderTTL()){throw Error('ORDER_CONFLICT');}
                    return {...store,orders:store.orders.map(x=>x.order===r.order?next:x)};
                });
                if(!ok||!getOrders().orders.some(x=>JSON.stringify(x)===JSON.stringify(next))){throw Error('ORDER_STORAGE');}
                orderOutcome='exhaustion-confirmed';el('zOrderMessage').textContent='Verified zero balance saved.';
            }catch(error){orderOutcome=error.message==='ORDER_CONFLICT'?'conflict':error.message==='ORDER_STORAGE'?'storage-unavailable':'rejected';el('zOrderMessage').textContent='Could not confirm zero safely. Existing history retained.';}
            finally{el('zConfirmZero').disabled=false;void sample();}
        };
        el('zRecoveryCancel').onclick=()=>{el('zRecovery').hidden=true;el('zRecoveryOrder').value='';el('zRecover').focus();};
        el('zRecoverySave').onclick=async()=>{
            if(el('zRecoverySave').disabled){return;}el('zRecoverySave').disabled=true;
            try {
                const w=readWorkspace(),r=w?.rewards.find(x=>x.id===el('zRecoveryReward').value),completion=successEvidence(document,location.pathname),now=Date.now();
                if(!r||!recoveryPage(stage(),location.pathname,completion)){throw Error('RECOVERY');}
                const receiptTime=el('zRecoveryAt').value,order=el('zRecoveryOrder').value.trim(),total=ziftCents('$'+el('zRecoveryAmount').value.trim()),merchant=el('zRecoveryMerchant').value.trim();
                if(completion&&order!==completion.order){throw Error('RECOVERY');}
                const details={order,total,merchant,at:receiptTime?new Date(receiptTime).getTime():now,attested:el('zRecoveryZero').checked,zeroAttested:el('zRecoveryExhausted').checked};
                const zeroEvidence=(fresh,c)=>{if(c){return c.zero;}const e=evidence(fresh);return e.identity==='matched'&&e.rewardId===r.id&&e.rewardAt===r.at&&e.readiness==='zero-unconfirmed'&&previous?.identity==='matched'&&previous.rewardId===r.id&&previous.rewardAt===r.at&&previous.readiness==='zero-unconfirmed';};
                details.zeroEvidence=zeroEvidence(w,completion);
                const history=retainedHistory(ziftReadStore(GM_getValue(Zift.key,null)).observations,w),old=getOrders();
                if(old.orders.some(x=>x.order===order)){orderOutcome='duplicate';throw Error('ORDER_DUPLICATE');}
                const record=recoveredOrder(r,w,history,old.orders,details,now);
                if(!window.confirm('Save this completed order for the selected reward? This cannot place or repeat an order.')){return;}
                const ok=await writeOrders(store=>{
                    const fresh=readWorkspace(),c=successEvidence(document,location.pathname),currentReward=fresh?.rewards.find(x=>sameBinding(x,record));
                    if(!currentReward||!recoveryPage(stage(),location.pathname,c)||c?.order!==completion?.order||c?.zero!==completion?.zero||details.zeroEvidence!==zeroEvidence(fresh,c)){throw Error('RECOVERY');}
                    if(store.active&&Date.now()-store.active.at<=orderTTL()&&(store.active.tab!==tab||!!store.active.snapshot&&store.active.snapshot.submitted!==null)){throw Error('ORDER_CONFLICT');}
                    if(store.orders.some(x=>x.order===order)){throw Error('ORDER_DUPLICATE');}
                    const verified=recoveredOrder(currentReward,fresh,retainedHistory(ziftReadStore(GM_getValue(Zift.key,null)).observations,fresh),store.orders,details,now);
                    if(JSON.stringify(verified)!==JSON.stringify(record)){throw Error('ORDER_CONFLICT');}
                    return {...mergeOrder(store,record),active:null};
                });
                if(!ok||!getOrders().orders.some(x=>JSON.stringify(x)===JSON.stringify(record))){throw Error('ORDER_STORAGE');}
                orderOutcome='recovered';orderState='confirmed';el('zRecovery').hidden=true;el('zRecoveryOrder').value='';el('zOrderMessage').textContent=record.after===0?'Completed order saved. Reward fully redeemed.':'Completed order saved. Balance awaits verification.';
            }catch(error){orderOutcome=error.message==='ORDER_DUPLICATE'?'duplicate':error.message==='ORDER_CONFLICT'?'conflict':error.message==='ORDER_STORAGE'||error.message==='ORDER_LOCK'?'storage-unavailable':'rejected';el('zOrderMessage').textContent=orderOutcome==='duplicate'?'Order already recorded. No duplicate saved.':'Could not save safely. Review the reward, receipt amount and last confirmed balance.';}
            finally{el('zRecoverySave').disabled=false;void sample();}
        };
        el('zFullBackup').onclick=()=>{try{if(!window.confirm('This private backup includes reward credentials. Keep it private.')){return;}const data=privateBundle(readWorkspace()),url=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='reward-redemption-private-backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch{el('zOrderMessage').textContent='Complete backup unavailable.';}};
        el('zFullRestore').onclick=()=>el('zFullFile').click();
        el('zFullFile').onchange=async()=>{
            const file=el('zFullFile').files?.[0];el('zFullFile').value='';if(!file){return;}
            try{
                if(file.size>15000000||!navigator.locks){throw Error('INVALID_IMPORT');}
                const bundle=validateBundle(JSON.parse(await file.text()));await verifyRows(bundle.workspace);
                if(!window.confirm('Merge private balance, order and exhaustion evidence? Restore the workspace first.')){return;}
                const locks=[Zift.key,orderKey(),proofKey()],keys=[orderKey(),balanceKey(),proofKey()];
                let saved=false;
                const acquire=async i=>{if(i<locks.length){await navigator.locks.request(locks[i],{ifAvailable:true},async lock=>{if(!lock||stopped){throw Error('ORDER_LOCK');}await acquire(i+1);});return;}
                    const workspaceRaw=GM_getValue(KEY,null),w=readWorkspace(),raw=keys.map(k=>GM_getValue(k,null));if(!w){throw Error('INVALID_IMPORT');}
                    const next=planEvidenceRestore(bundle,w,raw);if(GM_getValue(KEY,null)!==workspaceRaw||keys.some((k,j)=>GM_getValue(k,null)!==raw[j])){throw Error('STALE_WRITE');}
                    for(let j=0;j<keys.length;j++){if(GM_getValue(KEY,null)!==workspaceRaw||GM_getValue(keys[j],null)!==raw[j]){throw Error('STALE_WRITE');}if(next[j]!==raw[j]){GM_setValue(keys[j],next[j]);if(GM_getValue(keys[j],null)!==next[j]){throw Error('STORAGE_FAILURE');}}}saved=true;
                };await acquire(0);if(!saved){throw Error('STORAGE_FAILURE');}orderOutcome='restored';el('zOrderMessage').textContent='Private evidence merged. Unmatched archived records remain in your backup.';
            }catch{el('zOrderMessage').textContent='Restore not completed. Existing records retained; some verified merges may have saved. Review and retry with the same backup.';}finally{void sample();}
        };
        el('zOrderBackup').onclick=()=>{try{if(!window.confirm('Export private order numbers and purchase history? Keep this file private.')){return;}const url=URL.createObjectURL(new Blob([JSON.stringify({schemaVersion:1,orders:getOrders().orders},null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='reward-redemption-private-orders.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch{el('zOrderMessage').textContent='Order history unavailable.';}};
        el('zOrderRestore').onclick=()=>el('zOrderFile').click();
        el('zOrderFile').onchange=async()=>{try{const file=el('zOrderFile').files?.[0];if(!file||file.size>4000000){throw Error('ORDER_IMPORT');}const v=JSON.parse(await file.text());if(v.schemaVersion!==1||!Array.isArray(v.orders)||v.orders.length>5000){throw Error('ORDER_IMPORT');}const rows=v.orders.map(cleanOrder).sort((a,b)=>a.at-b.at);if(!window.confirm('Merge private order history? Existing conflicting records will not be replaced.')){return;}const ok=await writeOrders(store=>{const w=readWorkspace();if(!rows.every(r=>w?.rewards.some(x=>sameBinding(x,r)))){throw Error('ORDER_IMPORT');}return rows.reduce(mergeOrder,store);});if(!ok){throw Error('ORDER_STORAGE');}const persisted=getOrders().orders;if(!rows.every(r=>persisted.some(x=>x.order===r.order&&JSON.stringify({...x,at:0})===JSON.stringify({...r,at:0})))){throw Error('ORDER_STORAGE');}orderOutcome='restored';el('zOrderMessage').textContent='Order history merged.';}catch(error){orderOutcome=error.message==='ORDER_CONFLICT'?'conflict':error.message==='ORDER_STORAGE'?'storage-unavailable':'rejected';el('zOrderMessage').textContent='Restore stopped. Existing orders were not replaced.';}finally{el('zOrderFile').value='';void sample();}};

        const inventoryButtons=new WeakMap();
        const attempted=new WeakSet(),edited=new WeakSet();let automaticAttempts=0,checkoutAttempts=0;
        function recordEdit(event) {
            if (event.isTrusted&&['giftcard_recipient_email','giftcard_recipient_email_reenter','customer-email'].includes(event.target?.id)) { edited.add(event.target); }
        }
        document.addEventListener('input',recordEdit,true);document.addEventListener('change',recordEdit,true);
        const evidence=w=>{const ev=ziftEvidence({serials:elements(Zift.selectors.serial).map(f=>f.textContent.trim()),balances:elements(Zift.selectors.balance).map(f=>f.textContent.trim()),signout:elements(Zift.selectors.signout).filter(f=>!f.closest('[hidden],[aria-hidden="true"]')).length,stage:stage(),workspace:w,signedOut:elements('[data-role="card-signin-link"]').some(f=>f.getClientRects().length>0&&!f.closest('[hidden],[aria-hidden="true"]'))});if(ev.identity==='matched'&&ev.readiness==='positive'&&nativeExhaustion(document,ev.stage)){return {...ev,readiness:'conflict',cents:null};}return ev;};
        function alertReady(e) {
            return e.identity==='matched'&&e.matches===1&&e.readiness==='zero-unconfirmed'&&e.cents===0&&!switchedBinding&&e.signoutCount>0&&nativeExhaustion(document,e.stage)&&[Zift.selectors.serial,Zift.selectors.balance].every(selector=>elements(selector).some(visibleNative));
        }
        async function captureProof(w,e,now) {
            if (['unmatched','ambiguous'].includes(e.identity)) { switchedBinding=true; }
            if (e.identity==='matched') {
                const binding=e.rewardId+':'+e.rewardAt+':'+e.rewardSerial;
                if (seenBinding&&seenBinding!==binding) { switchedBinding=true; }
                seenBinding=binding;
            }
            const ready=alertReady(e);if(profile==='aggressive'){e.structure={headerSerials:e.serialCount,headerBalances:e.balanceCount};}const alert=exhaustionAlert(document,e.stage,e);e.identityMatched=e.identity==='matched'&&e.matches===1;e.zeroObserved=e.cents===0;
            e.alertState=alert;e.headerVisible=[Zift.selectors.serial,Zift.selectors.balance].every(selector=>elements(selector).some(visibleNative));e.bindingChanged=switchedBinding;
            e.providerSignal=ready?'native-alert':alert==='matched'?'conflict':'none';
            const path=location.pathname;const sig=JSON.stringify([path,e.identity,e.rewardId,e.rewardSerial,e.rewardAt,e.revision,e.readiness,e.cents,ready]);
            if (sig!==proofSignature) { proofSignature=sig;proofSince=now;return; }
            if (now-proofSince<700||!w||!['home','catalogue','product','cart'].includes(e.stage)||e.identity!=='matched') { return; }
            const old=getProofs(),next=mergeProof(old,e,w,now,ready);
            if (next===old) { return; }
            if (!navigator.locks) { verification='storage-unavailable';return; }
            await navigator.locks.request(proofKey(),{ifAvailable:true},lock=>{
                if (!lock||stopped) { verification='storage-unavailable';return; }
                const raw=GM_getValue(proofKey(),null),rows=readProofStore(raw),fresh=readWorkspace(),current=evidence(fresh);
                if (!fresh||location.pathname!==path||current.stage!==e.stage||JSON.stringify([current.identity,current.rewardId,current.rewardSerial,current.rewardAt,current.revision,current.readiness,current.cents])!==JSON.stringify([e.identity,e.rewardId,e.rewardSerial,e.rewardAt,e.revision,e.readiness,e.cents])||alertReady(current)!==ready) { return; }
                const updated=mergeProof(rows,current,fresh,now,ready);
                if (updated===rows) { return; }
                const encoded=JSON.stringify({schemaVersion:1,proofs:updated});readProofStore(encoded);
                if (GM_getValue(proofKey(),null)!==raw) { verification='storage-unavailable';return; }
                GM_setValue(proofKey(),encoded);
                if (GM_getValue(proofKey(),null)!==encoded) { throw Error('PROOF_STORAGE'); }
                verification=ready?'provider-confirmed':'provider-conflict';
            });
        }
        const identitySafe=(e,w,manual=false)=>e.stage==='product'&&e.identity==='matched'&&e.readiness==='positive'||e.stage==='checkout'&&/^\/en\/checkout\/?$/.test(location.pathname)&&(e.identity==='matched'&&e.readiness==='positive'||e.identity==='header-unavailable'&&(manual||!!activeFor(w)));
        async function openSaved(id,expected) {
            if(orderTrackingSuspended||stopped){return;}
            const w=readWorkspace(),r=ziftNavigationReward(w,id,expected),e=evidence(w);
            if (!r||e.stage==='validating') { navigation='rejected';el('zNavigation').hidden=false;el('zNavigation').textContent='Reward not available to open. Refresh or review your saved rewards.';void sample();return; }
            if ((['cart','checkout','product'].includes(e.stage)||e.identity==='matched'&&e.rewardId!==id)&&!window.confirm('Open this saved reward in the current tab? Your current Zift session or cart may change.')) { navigation='cancelled';el('zNavigation').hidden=false;el('zNavigation').textContent='Opening cancelled.';void sample();return; }
            // Stop outgoing-page order writes before any asynchronous cleanup.
            // Never put private links in DOM attributes, logs, or page storage.
            orderTrackingSuspended=true;
            try {
                const old=getOrders();
                if(old.active?.snapshot?.submitted!==null&&old.active?.snapshot?.submitted!==undefined){
                    throw Error('ORDER_PENDING');
                }
                if(old.active){
                    const ok=await writeOrders(store=>{
                        if(store.active&&JSON.stringify(store.active)!==JSON.stringify(old.active)){throw Error('ORDER_CONFLICT');}
                        if(!ziftNavigationReward(readWorkspace(),id,expected)){throw Error('ORDER_CONFLICT');}
                        return store.active?{...store,active:null}:store;
                    },true);
                    if(!ok){throw Error('ORDER_LOCK');}
                }
                const latest=ziftNavigationReward(readWorkspace(),id,expected);
                if(stopped||!latest||evidence(readWorkspace()).stage==='validating'){throw Error('ORDER_CONFLICT');}
                window.open(latest.url,'_self','noopener,noreferrer');navigation='requested';
            } catch(error) {
                orderTrackingSuspended=false;navigation='rejected';
                el('zNavigation').hidden=false;el('zNavigation').textContent=error.message==='ORDER_PENDING'?'An order is awaiting confirmation. Review it before switching rewards.':'Could not open reward.';
                void sample();return;
            }
            el('zNavigation').hidden=false;el('zNavigation').textContent='Opening reward in the current tab.';
        }
        function paintInventory(w,history,e,orders=[],proofs=[]) {
            const items=ziftInventory(w,history,orders,proofs),signature=JSON.stringify([w?.revision,items,orders.map(o=>[o.rewardId,o.rewardAt,o.total,o.at]),e.rewardId,e.stage==='validating']);
            const total=balanceSummary(items,w?.rewards.length||0);el('zTotalAmount').textContent=total.amount;el('zTotals').textContent=total.detail;
            el('zInventoryHint').textContent=w?'Last confirmed balances; open a reward to refresh.':'Saved inventory unavailable. Open the claim companion to review.';
            if(signature===inventorySignature){return;}inventorySignature=signature;
            const focused=root.activeElement,activeId=inventoryButtons.get(focused),openMenus=new Set([...root.querySelectorAll('.zReward details[open]')].map(x=>x.dataset.reward));
            el('zInventory').replaceChildren();el('zHistoryList').replaceChildren();
            let focusTarget=null;
            for(const item of items){
                const r=w.rewards.find(x=>x.id===item.id),row=document.createElement('div');row.className='zReward rrRow';
                const title=document.createElement('strong');title.textContent=item.cents===null?'Balance not verified':'$'+(item.cents/100).toFixed(2)+(['Balance needs review','Zero needs confirmation'].includes(item.status)?' last confirmed':' remaining');row.append(title);
                const detail=document.createElement('small');detail.textContent='$'+item.value.toFixed(2)+' original value · Card ending '+item.last4+' · '+item.status+(item.history&&item.cents===0?' · $0.00 remaining':'')+(item.used&&item.status!=='Fully redeemed'?' · Manually marked used':'');row.append(detail);
                if(item.at!==null){const date=document.createElement('small');date.textContent='Last confirmed '+new Date(item.at).toLocaleString();row.append(date);}
                const button=document.createElement('button');button.type='button';button.className='rrOpen';inventoryButtons.set(button,item.id);button.innerHTML=icon('external');button.append(document.createTextNode(item.status==='Zero needs confirmation'?'Verify balance':e.identity==='matched'&&e.rewardId===item.id?'Reopen reward':'Open reward'));button.disabled=e.stage==='validating';button.onclick=()=>{if(item.status==='Zero needs confirmation'){verification='manual-requested';}void openSaved(item.id,r);};if(item.history){const menu=document.createElement('details'),label=document.createElement('summary');label.textContent='More actions';menu.dataset.reward=item.id;menu.open=openMenus.has(item.id);inventoryButtons.set(label,item.id);menu.append(label,button);menu.style.marginTop='4px';row.append(menu);const info=document.createElement('small'),recorded=orders.filter(o=>sameBinding(r,o)).reduce((n,o)=>n+o.total,0);info.textContent=item.cents===0&&recorded<item.value*100?'Purchase history incomplete':'Recorded orders: '+orders.filter(o=>sameBinding(r,o)).length;row.append(info);const viewOrders=document.createElement('button');viewOrders.type='button';viewOrders.textContent=recorded?'View orders':'View or recover orders';viewOrders.onclick=()=>{el('zOrders').open=true;const group=[...el('zOrderList').children].find(x=>x.dataset.reward===item.id);if(group){group.querySelector('strong')?.focus();group.scrollIntoView({block:'nearest'});}else if(!el('zRecover').hidden){el('zRecover').click();el('zRecoveryReward').value=item.id;}else{el('zTrack').focus();}};row.append(viewOrders);}else{title.after(button);}
                el(item.history?'zHistoryList':'zInventory').append(row);if(activeId===item.id){focusTarget=item.history&&!button.closest('details')?.open?row.querySelector('summary'):button;}
            }
            el('zHistory').hidden=!items.some(x=>x.history);el('zHistory').querySelector('summary').textContent='Completed rewards ('+items.filter(x=>x.history).length+')';
            if(!items.some(x=>!x.history)){const empty=document.createElement('p');empty.textContent=w?'No available rewards.':'Saved rewards could not be loaded.';el('zInventory').append(empty);}
            if(focusTarget&&!focusTarget.disabled){focusTarget.focus();}
        }
        el('zFill').onclick=()=>{manualFill=true;void sample();};
        el('zExport').onclick=()=>{
            try {const data=ziftExport(ziftReadStore(GM_getValue(Zift.key,null)),profile);data.environment=diagnosticEnvironment();data.summary.suppressedSincePageStart=suppressed;data.summary.pendingStorage=pendingStorage;const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='reward-redemption-zift-diagnostics.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch{el('zStatus').textContent='Diagnostics unavailable.';}
        };
        async function sample() {
            if(stopped||busy){return;}
            if(!ziftRoute(location.origin,location.pathname)){host.hidden=true;return;}
            host.hidden=false;busy=true;const sampleStart=performance.now();
            try {
                const w=readWorkspace();profile=w?.diagnosticLevel||'standard';
                // Compare responsive header copies; observe independently of inventory navigation.
                const e=evidence(w);try { await trackOrder(w,e); } catch(error) { orderState=error.message==='ORDER_CONFLICT'?'conflict':'storage-unavailable';orderOutcome=orderState; }
                try { await captureProof(w,e,Date.now()); } catch { verification='storage-unavailable'; }
                e.verification=verification;if(verification){e.verificationAttempts=passiveOrder?1:0;e.verificationReason=verification==='passive-inconclusive'?'no-verified-balance':verification==='storage-unavailable'?'storage-unavailable':verification==='manual-requested'&&navigation==='cancelled'?'manual-cancelled':null;}e.orderState=orderState;e.orderOutcome=orderOutcome;const fields=ziftEmailFields(document,e.stage),safe=identitySafe(e,w,manualFill);
                e.navigation=navigation;e.correlation=correlate(e);e.workflow=tab||session;
                el('zFill').hidden=!['product','checkout'].includes(e.stage);el('zEmail').hidden=el('zFill').hidden;el('zFill').textContent=e.stage==='checkout'?'Fill checkout email':'Fill email fields';
                const conflict=fields.pair.some(f=>f.value&&f.value!==w?.email);
                el('zFill').disabled=fields.state!=='ready'||!emailOK(w?.email)||!identitySafe(e,w,true)||conflict;
                e.emailCount=fields.emailCount;e.confirmCount=fields.confirmCount;e.emailState=fields.state;if(e.structure){e.structure.emailFields=fields.emailCount;e.structure.confirmationFields=fields.confirmCount;}
                if (safe&&fields.state==='ready'&&emailOK(w?.email)) {
                    if (conflict) { e.emailState='conflict'; }
                    else if (fields.pair.every(f=>f.value===w.email)) { e.emailState=ziftFieldsValid(fields)?'already-filled':'rejected'; }
                    else if (manualFill||w.autoPrepare&&(e.stage==='checkout'?checkoutAttempts:automaticAttempts)<1&&!fields.pair.some(f=>attempted.has(f)||edited.has(f))) {
                        const source=manualFill?'manual':'automatic';if(source==='automatic'){if(e.stage==='checkout'){checkoutAttempts++;}else{automaticAttempts++;}}fields.pair.forEach(f=>attempted.add(f));
                        const authorized=()=>{const latest=readWorkspace(),current=evidence(latest);return identitySafe(current,latest,source==='manual')&&current.stage===e.stage&&current.rewardId===e.rewardId&&current.rewardSerial===e.rewardSerial&&current.rewardAt===e.rewardAt&&latest?.email===w.email&&(source==='manual'||latest.autoPrepare)&&!stopped;};
                        fillResult={pair:fields.pair,state:ziftFillEmail(document,fields,w.email,stage,authorized),source};
                    }
                    if (fillResult&&fields.pair.every((f,i)=>f===fillResult.pair[i])) {
                        if (fields.pair.every(f=>f.value===w.email)&&ziftFieldsValid(fields)&&fillResult.state==='filled') { e.emailState='filled';e.fillSource=fillResult.source; }
                        else if (fillResult.state==='rejected'&&e.emailState!=='conflict') { e.emailState='rejected';e.fillSource=fillResult.source; }
                        else if(e.emailState==='ready'){e.emailState='attempted';}
                    }
                    if(e.emailState==='ready'&&fields.pair.some(f=>edited.has(f))){e.emailState='user-edited';}
                } else { fillResult=null; }
                manualFill=false;
                el('zEmail').textContent=!safe?'Waiting for a matched card with a confirmed positive balance.':!emailOK(w?.email)?'Save your reward email in the claim companion first.':({ready:'Use Fill email fields or enter your email on the website.',filled:'Both email fields prepared. Review before adding to cart.','already-filled':'Both email fields match your saved email.',conflict:'Existing email differs. Review both fields on the website.',rejected:'Website validation did not confirm both fields. Enter them manually.',missing:'Waiting for both recipient email fields.',ambiguous:'Email fields could not be identified safely.',unavailable:'Email fields are not editable.',attempted:'Review email fields on the website.','user-edited':'Your edits have been retained. Fill email fields only if desired.'})[e.emailState]||'';
                if(e.stage==='checkout'){el('zEmail').textContent=!emailOK(w?.email)?'Save your reward email in the claim companion first.':e.emailState==='conflict'?'Existing email differs. Review it on the website.':e.emailState==='rejected'?'Website validation did not confirm the checkout email. Enter it manually.':['filled','already-filled'].includes(e.emailState)?'Checkout email prepared. Review and place your order manually.':fields.state==='ready'?'Use Fill checkout email if needed.': 'Waiting for the required checkout email field.';}
                const now=Date.now();
                let history=[];try { history=retainedHistory(ziftReadStore(GM_getValue(Zift.key,null)).observations,w); } catch { lastError='Balance history unavailable.'; }
                let orders=[];try{orders=getOrders().orders;}catch{/* fail closed */}
                const proofs=getProofs();paintInventory(w,history,e,orders,proofs);paintOrders(w,orders,successEvidence(document,location.pathname));el('zConfirmZero').hidden=!zeroCandidate(w,history,orders,e);
                if(e.stage==='checkout'){el('zOrderMessage').textContent=orderState==='cart-ready'?'Cart ready for order tracking. Submit only on the website.':orderState==='submitted'?'Waiting for order confirmation.':'Cart association unavailable; the completed order can be recovered manually.';}
                const completion=successEvidence(document,location.pathname),bound=completion&&orders.find(o=>o.order===completion.order);
                const reward=w?.rewards.find(r=>r.id===e.rewardId||e.identity==='header-unavailable'&&sameBinding(r,bound));
                const prior=reward?rewardBalanceView(reward,w,history,orders,proofs):null;
                const projection=reward?rewardBalanceView(reward,w,[...history,ziftRecord(e,now,session)],orders,proofs):null;
                e.previousCents=prior?.cents??null;e.confirmedCents=prior?.cents??null;if(reward&&prior?.status==='Fully redeemed'&&verification==='provider-confirmed'){e.previousCents=rewardBalanceView(reward,w,history,orders,[]).cents;}e.reconcile=projection?.status==='Fully redeemed'?'exhausted':projection?.status==='Partially redeemed'?'partial':projection?.status==='Available'?'available':projection&&['Balance needs review','Zero needs confirmation'].includes(projection.status)?'review':'unknown';
                const historical=!prior&&e.identity==='header-unavailable'&&w?w.rewards.map(r=>rewardBalanceView(r,w,history,orders,proofs)).filter(x=>x.cents!==null).sort((a,b)=>b.at-a.at)[0]:null;
                const display=prior||historical;el('zLast').hidden=!display||!prior||prior.status==='Fully redeemed';el('zManualHint').hidden=prior?.status==='Fully redeemed';el('zLast').textContent=display?((historical?'Previous saved reward, not linked to this page: ':'')+display.status+(display.cents===null?'':' · $'+(display.cents/100).toFixed(2)+' last confirmed · '+new Date(display.at).toLocaleString())):'';
                // Do not make the stability signature depend on the history we just wrote.
                const stable=x=>JSON.stringify({...x,previousCents:null,balanceWrite:null,storageReadback:null,previousStorage:null,suppressedEvents:null,storageMs:null,durationMs:null,lockAcquired:null,reconcile:x.reconcile==='exhausted'?'exhausted':null});
                const sig=stable(e);
                if(sig!==candidate){candidate=sig;since=now;paint({...e,cents:null,readiness:'pending'});return;}
                if(now-since<700){return;}
                paint(e,lastError||(e.readiness==='zero-unconfirmed'&&e.reconcile!=='exhausted'?'Zero displayed; balance is not verified. Last confirmed amount retained.':e.reconcile==='review'?'Balance needs review. Last confirmed amount retained.':''),!!lastError||e.reconcile==='review');
                if(!navigator.locks){lastError='Observation storage requires browser locking.';paint(e,lastError,true);return;}
                if(previous&&stable(previous)===sig&&!pendingStorage){suppressed++;suppressedSinceWrite++;return;}
                await navigator.locks.request(Zift.key,{ifAvailable:true},lock=>{
                    if(!lock||stopped){if(!stopped){pendingStorage='blocked';}return;}
                    const raw=GM_getValue(Zift.key,null),old=ziftReadStore(raw);
                    const fresh=readWorkspace();if(!fresh||fresh.revision!==w?.revision){return;}const current=evidence(fresh);if(['stage','identity','rewardId','rewardSerial','rewardAt','readiness','cents'].some(k=>current[k]!==e[k])){return;}
                    // Retain outgoing evidence before the bounded observation ring rotates.
                    const writeStart=performance.now();e.lockAcquired=true;e.correlation=correlate(e,true);e.balanceWrite=retainBalances(fresh,[...old.observations,ziftRecord(e,now,session)]);e.storageReadback=e.balanceWrite;if(pendingStorage){e.previousStorage=pendingStorage;pendingStorage=null;}e.suppressedEvents=Math.min(1000000,suppressedSinceWrite);e.storageMs=Math.round(performance.now()-writeStart);e.durationMs=Math.round(performance.now()-sampleStart);
                    const next=ziftAppend(old,e,now,session,profile,previous);
                    if(next!==old){if(GM_getValue(Zift.key,null)!==raw){throw Error('ZIFT_STORAGE');}const encoded=JSON.stringify(next);GM_setValue(Zift.key,encoded);if(GM_getValue(Zift.key,null)!==encoded){throw Error('ZIFT_STORAGE');}}
                    previous=e;suppressedSinceWrite=0;lastError='';paint(e,e.readiness==='zero-unconfirmed'&&e.reconcile!=='exhausted'?'Zero displayed; balance is not verified. Last confirmed amount retained.':e.reconcile==='review'?'Balance needs review. Last confirmed amount retained.':'',e.reconcile==='review');
                });
            }catch{pendingStorage='failed';lastError='Observation could not be saved safely.';el('zStatus').textContent=lastError;el('zStatus').dataset.tone='warning';}
            finally{busy=false;}
        }
        const timer=setInterval(()=>{void sample();},1000);void sample();
        window.addEventListener('pagehide',()=>{stopped=true;clearInterval(timer);document.removeEventListener('input',recordEdit,true);document.removeEventListener('change',recordEdit,true);document.removeEventListener('click',observeOrder,true);document.removeEventListener('submit',observeOrder,true);});
        window.addEventListener('pageshow',event=>{if(event.persisted){/* reload restores lifecycle and fresh evidence */location.reload();}});
    }
        return runZift();
    }
})();
