const test = require('node:test');
const assert = require('node:assert');
const { cleanLink } = require('../world/link');

test('only plain https addresses on a real domain are accepted', () => {
  assert.strictEqual(cleanLink('https://example.com/a?b=1'), 'https://example.com/a?b=1');
  assert.strictEqual(cleanLink('example.com'), 'https://example.com/');
  for (const bad of ['', 'http://example.com', 'javascript:alert(1)', 'https://user:pw@example.com', 'https://localhost', 'https://127.0.0.1', 'https://10.0.0.5/x', 'https://intranet', 'ftp://example.com', 'https://' + 'a'.repeat(300) + '.com'])
    assert.strictEqual(cleanLink(bad), null, bad);
});
