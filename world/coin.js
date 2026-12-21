'use strict';
// One coin's holders, and how long each has held.
const FORGET_MS = 10 * 60000;   // a wallet gone this long starts over if it comes back

// records: wallet -> { since, gone }
function createCoin(records = new Map()) {
  let holders = [];
  // list: every holder as { w, units }, biggest first. mint: { decimals, supply }.
  function update(list, mint, now = Date.now()) {
    const unit = 10 ** mint.decimals, supply = Number(mint.supply), present = new Set();
    holders = list.map((h, i) => {
      present.add(h.w);
      let r = records.get(h.w);
      if (!r || (r.gone && now - r.gone > FORGET_MS)) records.set(h.w, (r = { since: now, gone: 0 }));
      r.gone = 0;
      return { w: h.w, bal: Number(h.units) / unit, pct: supply ? +((Number(h.units) / supply) * 100).toFixed(4) : 0, rank: i + 1, since: r.since };
    });
    for (const [w, r] of records) {
      if (present.has(w)) continue;
      if (!r.gone) r.gone = now;
      else if (now - r.gone > FORGET_MS) records.delete(w);
    }
  }
  return { records, update, holders: () => holders, find: (w) => holders.find((h) => h.w === w) || null };
}

module.exports = { createCoin };
