import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import vm from 'node:vm';
import '../extension/core/identity.js';
import '../extension/core/registry.js';
import '../extension/discovery/core.js';
import '../extension/core/workspace-contract.js';
const I=globalThis.RewardsIdentity,D=globalThis.RewardsDiscovery,R=globalThis.RewardsCampaigns;
const origin='https://getmybonus.ca',nov='CA1126VANW',dec='CA1226VANW';
const form={querySelector:()=>({}),isConnected:false};
const root={querySelector:()=>form,querySelectorAll:()=>[]};
function doc(slug,path=slug){
 return {location:{href:origin+'/'+path+'/en'},body:{dataset:{slug}},querySelector:s=>s==='.bcr-redemption'?root:null};
}
test('exact baseline conflict and backward compatible snapshots',()=>{
 const ctx=vm.createContext({URL});
 for(const path of ['core/identity.js','discovery/core.js']){
  vm.runInContext(execFileSync('git',['show','1713e98e643e7fcdb7e9856e3b1a2f1791e9566b:companion/extension/'+path],{encoding:'utf8'}),ctx);
 }
 const old=ctx.RewardsDiscovery;
 assert.equal(old.identity(doc(dec)).status,'conflict');
 const historical=JSON.parse(JSON.stringify(old.report(doc(nov))));
 assert.deepEqual(D.validate(historical,origin),historical);
 assert.deepEqual(D.report(doc(nov)),historical);
});
test('six exact memberships, metadata and existing discovery-only identity',()=>{
 const ids=Object.values(I.origins).flat();
 assert.equal(ids.length,6);assert.equal(new Set(ids).size,6);
 assert.deepEqual(R.campaigns.map(c=>c.id).sort(),ids.filter(x=>x!=='CA1026CK1').sort());
 for(const [host,slugs] of Object.entries(I.origins))for(const id of slugs){
  for(const other of Object.keys(I.origins))assert.equal(I.isRegisteredCampaign(other,id),host===other);
  assert.equal(D.identity({...doc(id),location:{href:host+'/'+id}}).status,'recognized');
 }
 for(const c of R.campaigns)assert.ok(I.isRegisteredCampaign(c.origin,c.id));
 assert.equal(R.singleChoice('CA1026CK1','https://cardreward.ca'),null);
 assert.deepEqual(R.singleChoice(dec,origin),R.singleChoice(nov,origin));
 assert.equal(R.byId(dec).deadline,'Dec 18, 2026');
});
test('membership alone cannot bind a target; mismatched and malformed paths blocked',()=>{
 for(const [b,p] of [[dec,nov],[nov,dec],[dec,'en/'+nov],[dec,dec+'/'+nov],[dec,'CA9999ABC'],['CA9999ABC',dec],[dec,'CA1226%56ANW'],[dec,dec.toLowerCase()],[dec,'CA1126PKIZ']]){
  const r=D.report(doc(b,p)); assert.equal(r.status,'conflict');assert.equal(r.campaign,null);
 }
 assert.equal(D.identity(doc('',dec)).status,'candidate');
 assert.equal(D.identity({...doc(dec),querySelector:()=>null}).status,'candidate');
 for(const id of [nov,dec]){
  const r=D.report(doc(id));assert.equal(r.status,'recognized');assert.equal(r.campaign,id);
  assert.deepEqual(D.validate(r,origin),r);
  assert.equal(D.identity({...doc(id),location:{href:origin+'/en'}}).status,'recognized');
 }
 const epoch=globalThis.RewardsWorkspaceContract.contextEpoch(()=>crypto.randomUUID());
 epoch.sync(D.identity(doc(nov)));const prior=epoch.token;
 assert.ok(epoch.sync(D.identity(doc(dec))));assert.notEqual(prior,epoch.token);
});

test('form actions honor exact campaign and reject encoded ambiguity',()=>{
 const target={origin,campaign:dec};
 for(const action of ['/synthetic-only','/'+dec+'/en'])assert.ok(D.allowedAction(doc(dec),{action},target));
 for(const action of ['/'+nov,'/en/'+nov,'/%43A1126VANW','/x%2F'+nov,'/%','/CA9999ABC','https://example.invalid/'])
  assert.equal(D.allowedAction(doc(dec),{action},target),false);
});
