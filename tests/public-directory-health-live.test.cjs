const {readFileSync}=require('node:fs');
const assert=require('node:assert/strict');
const {test}=require('node:test');
const vm=require('node:vm');
const path=require('node:path');
const source=readFileSync(path.join(__dirname,'../suenos-crm-part5.js'),'utf8');
const core=source.split('// BEGIN PUBLIC DIRECTORY HEALTH CORE:')[1].split('\n').slice(1).join('\n').split('// END PUBLIC DIRECTORY HEALTH CORE')[0];
const context=vm.createContext({URL,TextEncoder,TextDecoder,AbortController,setTimeout,clearTimeout});
const {loadDirectoryHealthLive,directoryHealthCanView}=vm.runInContext(core+'\n({loadDirectoryHealthLive,directoryHealthCanView})',context);
const payload={checkedAt:'2026-12-14T19:00:00Z',stores:[{id:'demo-missing-city',name:'Example Retailer',province:'BC',type:'Liquor Store',address:'10 Test Ave',phone:'250-555-0100',lat:48,lng:-123}]};
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json; charset=utf-8'}});

test('admin-only UI and fixed credential-free public read, with no storefront phone or address in diagnostics',async()=>{
  assert.equal(directoryHealthCanView({session:{},user:{role:'admin'}}),true);
  assert.equal(directoryHealthCanView({session:{},user:{role:'admin'},realUser:{role:'admin'}}),false);
  assert.equal(directoryHealthCanView({session:{},user:{role:'rep'}}),false);
  assert.equal(directoryHealthCanView({user:{role:'admin'}}),false);
  const report=await loadDirectoryHealthLive(async(url,opts)=>{
    assert.equal(url,'https://suenos.ca/api/public-stockists');
    assert.equal(opts.method,'GET');assert.equal(opts.credentials,'omit');assert.equal(opts.cache,'no-store');
    assert.equal(opts.redirect,'error');assert.equal(opts.referrerPolicy,'no-referrer');assert.ok(!opts.headers);
    return json(payload);
  });
  assert.equal(report.summary.publicRows,1);
  assert.equal(report.summary.missingCity,1);
  assert.ok(!JSON.stringify(report).includes('250-555-0100'));
  assert.ok(!JSON.stringify(report).includes('10 Test Ave'));
});

test('rejects upstream errors, auth HTML, private fields and oversized bodies',async()=>{
  await assert.rejects(loadDirectoryHealthLive(async()=>json({error:'unavailable'},503)),/unavailable/);
  await assert.rejects(loadDirectoryHealthLive(async()=>new Response('<html/>',{headers:{'Content-Type':'text/html'}})),/unavailable/);
  await assert.rejects(loadDirectoryHealthLive(async()=>json({...payload,stores:[{...payload.stores[0],privateNote:'sentinel'}]})),/non-public/);
  await assert.rejects(loadDirectoryHealthLive(async()=>new Response(' '.repeat(1024*1024+1),{headers:{'Content-Type':'application/json'}})),/size limit/);
});
