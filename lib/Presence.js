'use strict';

// One tracker per Homey device. No identity tracking or cross-room inference.
class Presence {
  constructor(settings = {}) {
    this.window = 1000 * (settings.transition_seconds || 12);
    this.delay = 60000 * (settings.ghost_minutes || 20);
    this.ttl = 60000 * (settings.reference_minutes || 5);
    this.refs = new Map();
    this.count = 0;
  }

  evidence(source, value, now) {
    if (value === 'unknown') this.refs.delete(source);
    else this.refs.set(source, { active: value === 'yes', expires: now + this.ttl });
  }

  reset() {
    this.refs.clear();
    this.last = this.gap = this.signature = this.disagree = null;
  }

  sample(zones, occupied, now) {
    const active = zones.filter(z => z.occupied === true).map(z => z.id).sort();
    const known = zones.every(z => typeof z.occupied === 'boolean');
    let transition;
    if (!known || active.length > 1) {
      this.last = this.gap = null;
    } else if (active.length === 0) {
      if (this.last && this.gap == null) this.gap = now;
    } else {
      if (this.last && this.last !== active[0] && (this.gap == null || now - this.gap <= this.window)) {
        transition = { from: this.last, to: active[0] };
        this.count++;
      }
      this.last = active[0];
      this.gap = null;
    }
    const signature = active.join(',');
    const refs = [...this.refs.values()].filter(r => now < r.expires);
    const yes = refs.some(r => r.active);
    const no = refs.some(r => !r.active);
    const conflict = occupied ? no : yes;
    if (!known || !occupied || yes || !no || signature !== this.signature ||
        now >= (this.coveredUntil || 0)) this.disagree = null;
    this.signature = signature;
    this.coveredUntil = Math.max(0, ...refs.filter(r => !r.active).map(r => r.expires));
    if (known && occupied && no && !yes && this.disagree == null) this.disagree = now;
    return {
      transition, count: this.count, zones: known ? active.length : null,
      reference: refs.length > 0, conflict, confirmed: occupied && yes,
      suspect: this.disagree != null && now - this.disagree >= this.delay
    };
  }
}
module.exports = Presence;
