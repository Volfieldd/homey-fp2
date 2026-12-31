const test = require('node:test');
const assert = require('node:assert/strict');
const {Fp2Client} = require('../lib/Fp2Client');
for (const [value, expected] of [['0',false],['1',true],[null,null],[undefined,null],[2,null],[false,false]]) {
  test('presence ' + String(value), () => {
    const client = new Fp2Client({});
    client._parseAccessories([{aid:1,services:[{type:'86',iid:2,characteristics:[{iid:3,type:'71',value}]}]}]);
    assert.equal(client.getState().zones[0].occupied, expected);
    client._applyValues([{aid:1,iid:3,value:1},{aid:1,iid:3,value}]);
    assert.equal(client.getState().zones[0].occupied, expected);
  });
}
const Module = require('node:module');
const load = Module._load;
Module._load = function(name,...args) {
  return name === 'homey' ? {Device:class {getData(){return {id:'test'};}}} : load.call(this,name,...args);
};
const Device = require('../drivers/fp2/device');
Module._load = load;
for (const fail of [true,false]) test('unpair failure = '+fail, async () => {
  let deleted = false;
  const noop = () => {};
  const device = Object.assign(new Device(), {
    log:noop,error:noop,hub:{unpair:async()=>{if(fail) throw Error('offline');return true;}},
    homey:{app:{getDevicesOf:()=>[],diag:{add:noop,error:noop},deleteKeys:()=>{deleted=true;},removeHub:noop}}
  });
  await device.onDeleted();
  assert.equal(deleted,!fail);
});
test('unknown never clears occupancy', () => {
  let value = true, available = true;
  const device = Object.assign(new Device(), {
    homey:{__:key=>key},getAvailable:()=>available,
    setAvailable:async()=>{available=true;},setUnavailable:async()=>{available=false;},
    _setValue:(_,v)=>{value=v;}
  });
  for (const [states,a,v] of [[[false,null],false,true],[[true,null],true,true],[[false,false],true,false]]) {
    device._onConnected({zones:states.map(occupied=>({occupied})),light:null});
    assert.deepEqual([available,value],[a,v]);
  }
});

function sensor() {
  const c = new Fp2Client({});
  c.zones.set('1.3',{id:'1_2',occupied:true});
  c.zones.set('1.5',{id:'1_4',occupied:false});
  return c;
}
test('batch transition never emits transient empty room',()=>{
  const c=sensor();
  const states=[];
  c.on('zone',()=>states.push(c.getState().zones.some(z=>z.occupied)));
  c._applyValues([{aid:1,iid:3,value:0},{aid:1,iid:5,value:1}]);
  assert.deepEqual(states,[true,true]);
});
test('incomplete read cannot clear occupancy',async()=>{
  const c=sensor();
  c.client={getCharacteristics:async()=>({characteristics:[{aid:1,iid:3,value:0}]})};
  await assert.rejects(c.poll());
  assert.equal(c.getState().zones[0].occupied,true);
});
test('corrected zones counted once',async()=>{
  const c=sensor();
  c.client={getCharacteristics:async()=>({characteristics:[{aid:1,iid:3,value:0},{aid:1,iid:5,value:1}]})};
  assert.equal(await c.poll(),2);
  assert.equal(await c.poll(),0);
});
test('global id and duration reset',()=>{
  const values={};
  const d=Object.assign(new Device(),{globalId:'1_4',hub:{connected:true,lastSync:Date.now(),interval:60000},
    getAvailable:()=>true,_setValue:(k,v)=>{values[k]=v;}});
  d._onConnected(sensor().getState());
  assert.equal(values.alarm_motion,false);
  d.since-=121000;
  d._metrics();
  assert.equal(values.measure_absence_duration,2);
  d.globalId='';
  d._onConnected(sensor().getState());
  assert.equal(values.measure_absence_duration,0);
  assert.equal(values.alarm_motion,true);
});
test('poll interval bounds and no overlapping reads',async()=>{
  const Hub=require('../lib/Fp2Hub');
  const h=new Hub({app:{homey:{setInterval:()=>1,clearInterval(){},setTimeout,clearTimeout}}});
  let calls=0;
  h.client={poll:async()=>{calls++;return 1;}};
  h.schedule(5);assert.equal(h.interval,30000);
  h.schedule(500);assert.equal(h.interval,300000);
  h.diag=()=>{};
  await Promise.all([h._poll(),h._poll()]);
  assert.equal(calls,1);
  assert.equal(h.corrections,1);
});
