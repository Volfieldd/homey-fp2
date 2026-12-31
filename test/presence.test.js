const test = require('node:test');
const assert = require('node:assert/strict');
const Presence = require('../lib/Presence');
const zone = (id,occupied=true) => ({id,occupied});
const a=zone('A'), b=zone('B');
test('direct, deduplicated and short gap transitions',()=>{
  const p=new Presence();
  p.sample([a],true,0);
  assert.deepEqual(p.sample([b],true,100).transition,{from:'A',to:'B'});
  assert.equal(p.sample([b],true,200).count,1);
  p.sample([],false,300);
  assert.equal(p.sample([a],true,12000).count,2);
});
for (const middle of [[],[a,b],[zone('C',null)]]) test('no inference after ambiguity '+JSON.stringify(middle),()=>{
  const p=new Presence();
  p.sample([a],true,0);
  p.sample(middle,true,100);
  assert.equal(p.sample([b],true,20000).count,0);
});
test('no external evidence never flags a stationary person',()=>{
  const p=new Presence();
  p.sample([a],true,0);
  assert.equal(p.sample([a],true,99999999).suspect,false);
});
test('continuous contradiction, confirmation, expiry and reset',()=>{
  const p=new Presence({ghost_minutes:1,reference_minutes:2});
  p.evidence('FP300','no',0);
  assert.equal(p.sample([a],true,0).conflict,true);
  assert.equal(p.sample([a],true,60000).suspect,true);
  p.evidence('PIR','yes',61000);
  assert.equal(p.sample([a],true,61000).suspect,false);
  assert.equal(p.sample([a],true,61000).confirmed,true);
  p.evidence('PIR','unknown',62000);
  assert.equal(p.sample([a],true,120000).conflict,false);
  p.reset();
  assert.equal(p.sample([b],true,130000).count,0);
});
test('expired evidence cannot bridge a gap',()=>{
  const p=new Presence({ghost_minutes:2,reference_minutes:1});
  for (const t of [0,61000,122000]) {
    p.evidence('ref','no',t);
    assert.equal(p.sample([a],true,t).suspect,false);
  }
});
test('renewal before expiry permits suspicion, movement clears it',()=>{
  const p=new Presence({ghost_minutes:2,reference_minutes:1});
  for (const t of [0,50000,100000]) {
    p.evidence('ref','no',t);
    p.sample([a],true,t);
  }
  assert.equal(p.sample([a],true,120000).suspect,true);
  assert.equal(p.sample([b],true,121000).suspect,false);
});
test('reference is valid only until expiry',()=>{
  const p=new Presence();
  p.evidence('B','no',0);
  assert.equal(p.sample([],false,1).reference,true);
  assert.equal(p.sample([],false,300000).reference,false);
});
