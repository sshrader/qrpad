'use strict';
// Saves the coin list, the team wallets, and when each holder was first seen, to one JSON file.
const fs = require('fs');
const path = require('path');

function createStore(dir) {
  const file = path.join(dir, 'qrpad.json');
  function load() {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return { coins: [], records: {}, team: [] }; throw e; }
    try {
      const data = JSON.parse(text);
      return { coins: data.coins || [], records: data.records || {}, team: data.team || [] };
    } catch (e) {   // keep the damaged file for repair instead of writing over it
      fs.renameSync(file, `${file}.damaged-${Date.now()}`);
      console.error('The saved data was unreadable and has been set aside. Starting empty.');
      return { coins: [], records: {}, team: [] };
    }
  }
  function save(data) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(data));
    fs.renameSync(file + '.tmp', file);   // replaced in one step, so a crash never leaves half a file
  }
  return { load, save };
}

module.exports = { createStore };
