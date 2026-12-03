// Offline static checks of the bronze lifecycle Terraform: node --test, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(here, p), 'utf8');

// The block that starts at `start` and ends at its matching closing brace.
function block(text, start) {
  const i = text.indexOf(start);
  assert.ok(i >= 0, `${start} not found`);
  const open = text.indexOf('{', i);
  let depth = 0;
  for (let j = open; j < text.length; j++) {
    if (text[j] === '{') depth++;
    if (text[j] === '}' && --depth === 0) return text.slice(i, j + 1);
  }
  assert.fail(`${start} is not closed`);
}

const lifecycle = () =>
  block(read('main.tf'), 'resource "aws_s3_bucket_lifecycle_configuration" "bronze"');
const variable = (name) => block(read('variables.tf'), `variable "${name}"`);
const listDefault = (name) => {
  const m = variable(name).match(/default\s*=\s*\[([^\]]*)\]/);
  assert.ok(m, `${name} default list not found`);
  return [...m[1].matchAll(/"([^"]*)"/g)].map((x) => x[1]);
};

test('the transition-to-ia rule is kept with an empty filter', () => {
  const rule = block(lifecycle(), '  rule {');
  assert.match(rule, /id\s*=\s*"transition-to-ia"/);
  assert.match(rule, /filter\s*{\s*}/);
  assert.match(rule, /transition\s*{/);
});

test('the expiry rule has a non-empty prefix filter', () => {
  const rule = block(lifecycle(), '  dynamic "rule"');
  assert.match(rule, /filter\s*{\s*prefix\s*=\s*rule\.value\s*}/);
  assert.match(rule, /id\s*=\s*"expire-noncurrent-/);
  assert.match(rule, /noncurrent_version_expiration\s*{/);
});

test('the generated prefixes default to exactly the two rebuildable ones', () => {
  assert.deepEqual(listDefault('bronze_generated_prefixes'), ['payments_bulk/', 'downloads_bulk/']);
});

test('the prefix validation is an allowlist that ends with a slash', () => {
  const v = variable('bronze_generated_prefixes');
  assert.match(v, /length\(p\)\s*>\s*1\s*&&\s*endswith\(p,\s*"\/"\)/);
  assert.match(
    v,
    /for p in var\.bronze_generated_prefixes\s*:\s*startswith\(p,\s*"payments_bulk\/"\)\s*\|\|\s*startswith\(p,\s*"downloads_bulk\/"\)\s*\]\)/,
  );
  // No blocklist form: nothing may be allowed by negation.
  assert.doesNotMatch(v, /!contains\(/);
  assert.match(v, /payments\//);
  assert.match(v, /downloads_cdn\//);
});

test('the expiry rule takes its days from the validated variable', () => {
  const rule = block(lifecycle(), '  dynamic "rule"');
  const nve = block(rule, 'noncurrent_version_expiration');
  assert.match(nve, /noncurrent_days\s*=\s*var\.bronze_noncurrent_expiry_days\b/);
});

test('the expiry days default is at least 1 and validated', () => {
  const v = variable('bronze_noncurrent_expiry_days');
  const d = v.match(/default\s*=\s*(\d+)/);
  assert.ok(d && Number(d[1]) >= 1, 'default below 1');
  assert.match(v, />=\s*1/);
});

test('no rule expires current objects by days or date', () => {
  const text = lifecycle();
  const found = [...text.matchAll(/(^|\s)expiration\s*{([^}]*)}/g)];
  assert.ok(found.length > 0);
  for (const m of found) {
    assert.match(m[2], /expired_object_delete_marker\s*=\s*true/);
    assert.doesNotMatch(m[2], /\b(days|date)\b/);
  }
});
