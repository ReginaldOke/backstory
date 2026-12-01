import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = fileURLToPath(new URL('../web/', import.meta.url));

// Each page's security policy only runs inline scripts it has the fingerprint of; an edit to one without
// updating its fingerprint silently stops it running (the import map included)
test('every inline script is allowed by its page\'s security policy', () => {
  for (const name of readdirSync(web).filter(f => f.endsWith('.html'))) {
    const html = readFileSync(join(web, name), 'utf8');
    const policy = html.match(/Content-Security-Policy" content="([^"]*)"/)?.[1];
    if (!policy) continue;
    for (const [, attrs, body] of html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
      if (/\bsrc=/.test(attrs)) continue;
      const hash = createHash('sha256').update(body).digest('base64');
      assert.ok(policy.includes(`'sha256-${hash}'`), `${name}: add 'sha256-${hash}' to its Content-Security-Policy`);
    }
  }
});
