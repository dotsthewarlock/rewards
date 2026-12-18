// ==UserScript==
// @name         Rewards Companion Launcher
// @namespace    https://github.com/dotsthewarlock/rewards/companion/launcher
// @version      1.1.0
// @description  Load the approved Rewards Companion v15 runtime on supported campaign pages.
// @match        https://getmybonus.ca/*
// @match        https://cardreward.ca/*
// @match        https://prepaidrewards.ca/*
// @match        https://bonusrewards.ca/*
// @match        https://cardbonuses.com/*
// @noframes
// @run-at       document-idle
// @sandbox      DOM
// @grant        GM_xmlhttpRequest
// @connect      api.github.com
// @connect      raw.githubusercontent.com
// @updateURL    none
// @downloadURL  none
// ==/UserScript==
(() => {
  'use strict';
  const repo='dotsthewarlock/rewards', dir='companion/userscript/permanent';
  const channel='ts-v15-approved', path=dir+'/channel.json';
  const approval='https://api.github.com/repos/'+repo+'/contents/'+path+'?ref='+channel;
  const hosts=['getmybonus.ca','cardreward.ca','prepaidrewards.ca','bonusrewards.ca','cardbonuses.com'];
  const occupied=()=>document.querySelector('#bsp,#bs-launch,#rewards-companion-dev');
  const slug=location.pathname.split('/')[1];
  if (self!==top||location.protocol!=='https:'||!hosts.includes(location.host)||
      !/^CA\d{4}[A-Z][A-Z0-9]*$/.test(slug)||occupied()) return;
  const supported=()=>document.body?.dataset.slug===slug&&location.pathname.split('/')[1]===slug&&
    !!document.querySelector('.bcr-redemption form#new_workflow_data .wizard-serial-number,main.value-add.wizard .confirmation-block .codes-container,#main .confirmation-block .codes-container');
  const mark=document.createElement('span');
  mark.id='bs-launch';mark.hidden=true;document.documentElement.append(mark);
  let ended=false;
  addEventListener('pagehide',()=>{ended=true;observer.disconnect();},{once:true});
  const fail=()=>{
    if (ended||!mark.isConnected) return;
    mark.hidden=false;mark.setAttribute('role','alert');
    mark.style.cssText='position:fixed;bottom:16px;right:16px;z-index:2147483646;background:#7d2326;color:white;padding:12px;border-radius:16px;font:14px system-ui;max-width:260px';
    mark.textContent='Rewards Companion unavailable. No automatic retry. Check the approved release before reloading.';
  };
  // Only these two fixed GitHub endpoints are reachable. No page-provided URL or credential.
  function read(url,limit) {
    return new Promise((ok,no)=>{
      const timer=setTimeout(()=>no(Error('timeout')),15000);
      GM_xmlhttpRequest({method:'GET',url,anonymous:true,redirect:'error',nocache:true,
        responseType:'arraybuffer',timeout:14000,onerror:no,onabort:no,ontimeout:no,
        onload:r=>{
          clearTimeout(timer);
          if (r.status!==200||r.finalUrl!==url||!r.response?.byteLength||r.response.byteLength>limit) return no(Error('delivery'));
          ok(new Uint8Array(r.response));
        }});
    });
  }
  const decode=b=>new TextDecoder('utf-8',{fatal:true}).decode(b);
  const valid=v=>typeof v==='string'&&/^15\.(?:[89]|[1-9]\d{1,3})(?:\.\d{1,4})?$/.test(v);
  async function start() {
    const record=JSON.parse(decode(await read(approval,16384)));
    if (record.type!=='file'||record.path!==path||record.encoding!=='base64') throw Error('approval');
    const m=JSON.parse(atob(record.content));
    if (Object.keys(m).sort().join()!=='api,previous,revision,sha256,version'||m.api!==1||
        !valid(m.version)||!(m.previous===null||valid(m.previous))||
        typeof m.revision!=='string'||!/^[a-f0-9]{40}$/.test(m.revision)||
        typeof m.sha256!=='string'||!/^[a-f0-9]{64}$/.test(m.sha256)) throw Error('contract');
    const url='https://raw.githubusercontent.com/'+repo+'/'+m.revision+'/'+dir+'/'+m.version+'.js';
    const bytes=await read(url,524288);
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
    if (digest!==m.sha256) throw Error('integrity');
    const source=decode(bytes);
    if (!source.startsWith("(() => {\n  'use strict';\n\n  const SCRIPT_VERSION = '"+m.version+"';")) throw Error('version');
    if (ended||!mark.isConnected||!supported()||document.querySelector('#bsp,#rewards-companion-dev')) return;
    // Isolate runtime from lexical request capabilities. Never fall back to unverified page injection.
    new Function('"use strict";\n'+source)();
    if (!document.querySelector('#bsfab')) throw Error('mount');
    mark.remove();
  }
  let launched=false;
  function check() {
    if (!ended&&!launched&&supported()) {
      launched=true;observer.disconnect();start().catch(fail);
    }
  }
  const observer=new MutationObserver(check);
  observer.observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['data-slug','class']});
  check();
})();
