import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FORM_NOTES, formNotes } from '../web/lib/form-notes.js';
import { ROUTINE_LIBRARY } from '../web/lib/routine-library.js';
import { ALL_MOVES } from '../web/views/figure.js';
import { CALM } from '../web/lib/calm.js';

test('every move with a figure or a calm guide has form notes, under every name it goes by', () => {
  for (const m of [...ALL_MOVES, ...CALM]) for (const name of m.names) assert.ok(formNotes(name), name);
});

test('every move in the library routines has form notes', () => {
  for (const r of ROUTINE_LIBRARY) for (const it of r.items) assert.ok(formNotes(it.name), `${r.id}: ${it.name}`);
});

test('variations get their own notes', () => {
  assert.match(formNotes('Goblet squat')[0], /chest/);
  assert.match(formNotes('Romanian deadlift').join(' '), /thighs/);
  assert.match(formNotes('Kettlebell swing').join(' '), /football/);
  assert.match(formNotes('Curl-up').join(' '), /lower back/);
  assert.match(formNotes('Pelvic curl').join(' '), /one section at a time/);
  assert.equal(formNotes('Some move nobody has heard of'), null);
});

test('short, plain dot points', () => {
  const names = new Set(), bad = [];
  for (const e of FORM_NOTES) {
    for (const a of e.names) { if (names.has(a)) bad.push(`${a} is listed twice`); names.add(a); }
    if (e.notes.length < 3 || e.notes.length > 5) bad.push(`${e.names[0]}: ${e.notes.length} points`);
    for (const line of e.notes) {
      if (line.length > 110) bad.push(`too long: ${line}`);
      if (!/^[A-Z].*[.!]$/.test(line)) bad.push(`not a sentence: ${line}`);
      if (/[—–]|\bdiary\b/i.test(line)) bad.push(`dash or diary: ${line}`);
      // Everyday words for the body, not a clinic's or a gym's
      if (/\b(glute|quad|hamstring|lumbar|thoracic|spine|spinal|pelvis|scapula|lat|delt|core|neutral|engage|ensure|flex(ed|ion)?|extension|abduct\w*|hinge|tricep|bicep|pec)s?\b/i.test(line)) bad.push(`jargon: ${line}`);
    }
  }
  assert.deepEqual(bad, []);
});
