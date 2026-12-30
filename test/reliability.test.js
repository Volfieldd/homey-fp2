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
