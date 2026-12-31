'use strict';

const Presence = require('../../lib/Presence');
const Homey = require('homey');

const LEGACY_ZONE_PREFIX = 'alarm_motion.zone_';

/**
 * One class for both kinds of devices:
 *  - main FP2 (data { id }): overall presence (any zone occupied) and light level
 *  - zone (data { id, zone }): presence in one zone set up in the Aqara Home app
 * All devices of the same FP2 share one connection (Fp2Hub).
 */
class Fp2Device extends Homey.Device {

  get fp2Id() {
    return this.getData().id;
  }

  get zoneId() {
    return this.getData().zone || null;
  }

  async onInit() {
    await this._syncKeys();
    if (!this.zoneId) await this._migrateFromV1();

    this.hub = this.homey.app.getHub(this.fp2Id);
    this.tracker = new Presence(this.getSettings());
    const metrics = ['alarm_reference_active', 'alarm_confirmed', 'alarm_disagreement', 'alarm_ghost_presence', 'measure_presence_duration', 'measure_absence_duration'];
    if (!this.zoneId) {
      metrics.push('measure_occupied_zones', 'measure_transitions', 'measure_last_sync_age', 'measure_reconnections', 'measure_corrections', 'alarm_stale');
      this.globalId = (this.getSetting('global_id') || '').trim();
      this.hub.schedule(this.getSetting('sync_seconds'));
    }
    for (const key of metrics) if (!this.hasCapability(key)) await this.addCapability(key);
    this.tick = this.homey.setInterval(() => this._metrics(), 15000);
    this._handlers = {
      sync: () => this._metrics(),
      connected: (state) => this._onConnected(state),
      disconnected: () => this._offline(this.homey.__('error.reconnecting')).catch(this.error),
      unpaired: () => this._offline(this.homey.__('error.not_paired')).catch(this.error),
      zone: (zone) => this._onZone(zone),
      light: (lux) => this._setValue('measure_luminance', lux),
    };
    for (const [event, handler] of Object.entries(this._handlers)) this.hub.on(event, handler);

    if (!this.homey.app.getKeys(this.fp2Id)) {
      this.log('No pairing keys: this FP2 was never paired with Homey');
      await this.setUnavailable(this.homey.__('error.no_keys')).catch(this.error);
    } else if (this.hub.connected) {
      this._onConnected(this.hub.state);
    }
    this.log(`Init ${this.zoneId ? `zone ${this.zoneId} of` : 'main'} ${this.fp2Id}`);
  }

  /** Keep the app's keys and this device's mirror in step; whichever exists wins. */
  async _syncKeys() {
    const appKeys = this.homey.app.getKeys(this.fp2Id);
    const ownKeys = this.getStoreValue('pairingData');
    if (appKeys && !ownKeys) {
      await this.setStoreValue('pairingData', appKeys);
    } else if (ownKeys && !appKeys) {
      this.homey.app.setKeys(this.fp2Id, ownKeys);
      this.log('Restored pairing keys from device store');
    } else if (appKeys && ownKeys && JSON.stringify(appKeys) !== JSON.stringify(ownKeys)) {
      await this.setStoreValue('pairingData', appKeys); // the app's copy is the newest (repair)
    }
  }

  /** Version 1.x kept every zone as a sub-capability on this device. Zones are now devices. */
  async _migrateFromV1() {
    for (const capabilityId of this.getCapabilities()) {
      if (capabilityId.startsWith(LEGACY_ZONE_PREFIX)) {
        await this.removeCapability(capabilityId).catch(this.error);
      }
    }
    if (!this.hasCapability('measure_luminance')) {
      await this.addCapability('measure_luminance').catch(this.error);
    }
    // 'zoneNames' is kept on purpose: pairing uses it as default names for zone devices.
    for (const key of ['zoneTitles', 'zones']) {
      if (this.getStoreValue(key) !== undefined) await this.unsetStoreValue(key).catch(this.error);
    }
  }

  // ---------- Discovery: every device of this FP2 gets the same result ----------

  onDiscoveryResult(result) {
    return result.id === this.fp2Id;
  }

  async onDiscoveryAvailable(result) {
    this.hub.setTarget(result.address, result.port, result.fullname);
    try {
      const state = await this.hub.ensureConnected();
      this._onConnected(state);
    } catch (err) {
      this.error('Startup failed:', err.message);
      if (!this.zoneId) {
        this.homey.app.diag.error('device', 'Startup failed', err.cause || err, { id: this.fp2Id, result: err.i18nKey });
      }
      if (err.i18nKey === 'error.not_paired' && !this.homey.app.getKeys(this.fp2Id)) {
        throw new Error(this.homey.__('error.no_keys'));
      }
      throw new Error(this.homey.__(err.i18nKey || 'error.unreachable'));
    }
  }

  onDiscoveryAddressChanged(result) {
    this.hub.setTarget(result.address, result.port, result.fullname);
  }

  onDiscoveryLastSeenChanged(result) {
    this.hub.setTarget(result.address, result.port, result.fullname);
    if (!this.hub.connected) this.hub.ensureConnected().catch(() => {});
  }

  // ---------- State ----------

  async onSettings({ newSettings }) {
    const id = (newSettings.global_id || '').trim();
    if (id && this.hub.state && !this.hub.state.zones.some(z => z.id === id))
      throw new Error(this.homey.__('error.zone_missing'));
    this.tracker = new Presence(newSettings);
    if (this.zoneId) {
      this._metrics();
      return;
    }
    if (this.globalId !== id) this.since = null;
    this.globalId = id;
    this.hub.schedule(newSettings.sync_seconds);
    this._onConnected(this.hub.state);
  }

  _offline(reason) {
    this.since = null;
    this._metrics();
    return this.setUnavailable(reason);
  }

  _metrics() {
    if (!this.hub) return;
    const age = this.hub.lastSync ? Date.now() - this.hub.lastSync : null;
    if (!this.zoneId) {
      if (age !== null) this._setValue('measure_last_sync_age', Math.floor(age / 1000));
      this._setValue('measure_reconnections', this.hub.reconnections);
      this._setValue('measure_corrections', this.hub.corrections);
      this._setValue('alarm_stale', !this.hub.connected || age === null || age > this.hub.interval + 15000);
    }
    this._analyse(age);
    if (!this.since) return;
    const minutes = Math.floor((Date.now() - this.since) / 60000);
    this._setValue('measure_presence_duration', this.present ? minutes : 0);
    this._setValue('measure_absence_duration', this.present ? 0 : minutes);
  }

  reportEvidence(source, value) {
    const key = String(source || '').trim();
    if (!key || key.length > 80 || !['yes','no','unknown'].includes(value))
      throw new Error('Invalid source or observation');
    this.tracker.evidence(key, value, Date.now());
    this._metrics();
  }

  _analyse(age) {
    if (!this.tracker) return;
    const valid = this.since && this.hub.connected && this.hub.state &&
      age !== null && age <= this.hub.interval + 15000;
    let result;
    if (!valid) this.tracker.reset();
    else {
      const zones = this.hub.state.zones.filter(z => this.zoneId ? z.id === this.zoneId : z.id !== this.globalId);
      result = this.tracker.sample(zones, this.present, Date.now());
      if (!this.zoneId) {
        this._setValue('measure_occupied_zones', result.zones);
        this._setValue('measure_transitions', result.count);
        if (result.transition) this._trigger('fp2_transition', result.transition);
      }
    }
    const suspect = Boolean(result?.suspect);
    this._setValue('alarm_reference_active', Boolean(result?.reference));
    this._setValue('alarm_confirmed', Boolean(result?.confirmed));
    this._setValue('alarm_disagreement', Boolean(result?.conflict));
    this._setValue('alarm_ghost_presence', suspect);
    if (suspect && !this.suspect) this._trigger('fp2_suspect', {});
    this.suspect = suspect;
  }

  _trigger(id, tokens) {
    this.homey.flow.getDeviceTriggerCard(id).trigger(this, tokens).catch(this.error);
  }

  _onConnected(state) {
    if (!state) return;
    const id = this.zoneId || this.globalId;
    const zones = id ? state.zones.filter(z => z.id === id) : state.zones;
    const occupied = zones.some(z => z.occupied === true);
    if (!zones.length || (!occupied && zones.some(z => z.occupied !== false))) {
      this._offline(this.homey.__(zones.length ? 'error.reconnecting' : 'error.zone_missing')).catch(this.error);
      return;
    }
    if (!this.since || this.present !== occupied) this.since = Date.now();
    this.present = occupied;
    this._metrics();
    this._setValue('alarm_motion', occupied);
    if (!this.zoneId && state.light !== null) this._setValue('measure_luminance', state.light);
    if (!this.getAvailable()) this.setAvailable().catch(this.error);
  }

  _onZone({ id }) {
    if (!this.zoneId || this.zoneId === id) this._onConnected(this.hub.state);
  }

  _setValue(capabilityId, value) {
    if (!this.hasCapability(capabilityId)) return;
    if (this.getCapabilityValue(capabilityId) === value) return;
    this.setCapabilityValue(capabilityId, value).catch(this.error);
  }

  // ---------- Lifecycle ----------

  _detach() {
    if (this.tick) this.homey.clearInterval(this.tick);
    this.tick = null;
    if (!this.hub || !this._handlers) return;
    for (const [event, handler] of Object.entries(this._handlers)) this.hub.off(event, handler);
    this._handlers = null;
  }

  async onUninit() {
    this._detach();
  }

  async onDeleted() {
    this._detach();
    const remaining = this.homey.app.getDevicesOf(this.fp2Id, this);
    if (remaining.length > 0) return; // other devices still use this FP2

    // Last device of this FP2: release it so it can be added again without a reset.
    try {
      if (await this.hub.unpair()) {
        this.log('Pairing removed from FP2; it can be added again without a reset');
        this.homey.app.diag.add('delete', 'Pairing removed from FP2', { id: this.fp2Id });
      } else {
        this.log('Homey had no pairing with this FP2, so there was nothing to remove');
        this.homey.app.diag.add('delete', 'No pairing to remove', { id: this.fp2Id });
      }
      this.homey.app.deleteKeys(this.fp2Id);
    } catch (err) {
      this.error('Could not remove pairing from FP2, keys retained:', err.message);
      this.homey.app.diag.error('delete', 'Could not remove pairing, keys retained', err, { id: this.fp2Id });
    }
    await this.homey.app.removeHub(this.fp2Id);
  }

}

module.exports = Fp2Device;
