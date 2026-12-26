const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const verifier=path.join(__dirname,'verify-results.cjs');
// Independently enumerate registered literal test titles from the current fixture suite.
const specs=fs.readdirSync(path.join(__dirname,'specs')).filter(f=>f.endsWith('.spec.cjs')).flatMap(file=>{
 const source=fs.readFileSync(path.join(__dirname,'specs',file),'utf8');
 return [...source.matchAll(/\btest\(['"]([^'"]+)['"],/g)].map(m=>({file,title:m[1],ok:true,tests:[{expectedStatus:'passed',status:'expected',results:[{status:'passed'}]}]}));
});
function report(){return {errors:[],suites:[{specs:structuredClone(specs)}],stats:{skipped:0,unexpected:0,flaky:0,expected:specs.length}};}
function verify(r){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pos-report-'));try{const file=path.join(dir,'report.json');fs.writeFileSync(file,JSON.stringify(r));return spawnSync(process.execPath,[verifier,file],{encoding:'utf8'});}finally{fs.rmSync(dir,{recursive:true,force:true});}}
test('accepts complete successful inventory',()=>{const r=verify(report());assert.equal(r.status,0,r.stderr);});
test('rejects missing historical invoice scenario',()=>{const r=report();r.suites[0].specs=r.suites[0].specs.filter(s=>!s.title.startsWith('viewer cannot open invoice'));r.stats.expected--;assert.notEqual(verify(r).status,0);});
test('rejects missing mobile accessibility scenario',()=>{const r=report();r.suites[0].specs=r.suites[0].specs.filter(s=>!s.title.startsWith('POS workspace fits narrow'));r.stats.expected--;assert.notEqual(verify(r).status,0);});
test('rejects skipped or retried scenarios',()=>{const r=report();r.suites[0].specs[0].tests[0].results.push({status:'passed'});assert.notEqual(verify(r).status,0);r.suites[0].specs[0].tests[0].results.pop();r.stats.skipped=1;assert.notEqual(verify(r).status,0);});
test('rejects unexpected scenario inventory',()=>{const r=report();r.suites[0].specs.push({...structuredClone(specs[0]),title:'Unreviewed scenario'});r.stats.expected++;assert.notEqual(verify(r).status,0);});
