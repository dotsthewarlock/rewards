// ==UserScript==
// @name         Rewards Companion Launcher
// @namespace    https://github.com/dotsthewarlock/rewards/companion/launcher
// @version      1.0.0
// @description  Testing only. Manually open the hosted Rewards Companion chooser. Do not run alongside another rewards tool.
// @match        https://getmybonus.ca/*
// @match        https://cardreward.ca/*
// @match        https://prepaidrewards.ca/*
// @match        https://bonusrewards.ca/*
// @match        https://cardbonuses.com/*
// @noframes
// @run-at       context-menu
// @grant        none
// @updateURL    none
// @downloadURL  none
// ==/UserScript==
javascript:(async()=>{const k=Symbol.for('rewards.companion.launcher');if(window[k])return;window[k]=true;try{const r=await fetch('https://dotsthewarlock.github.io/rewards/companion/launcher/loader.js',{cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('Loader HTTP '+r.status);await(0,eval)(await r.text())}catch(e){alert('Rewards Companion: '+e.message+'\nRetry or use the original v15 bookmark.')}finally{delete window[k]}})();
