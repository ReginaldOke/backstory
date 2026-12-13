import { test } from 'node:test';
import assert from 'node:assert/strict';
import { painTypes, defaultPainType, addPainType, removePainType, findPainType, cleanType, typesInUse, DEFAULT_PAIN_TYPES } from '../web/lib/pain-types.js';

test('starts with five common words, Ache first', () => {
  assert.deepEqual(painTypes({}), DEFAULT_PAIN_TYPES);
  assert.equal(DEFAULT_PAIN_TYPES.length, 5);
  assert.equal(defaultPainType({}), 'Ache');
});

test('the user order wins and the top word is the default', () => {
  const s = { painTypes: ['Shooting', 'Ache', 'Stiff'] };
  assert.deepEqual(painTypes(s), ['Shooting', 'Ache', 'Stiff']);
  assert.equal(defaultPainType(s), 'Shooting');
});

test('blanks and repeats in any case drop out; an empty list comes back as the starters', () => {
  assert.deepEqual(painTypes({ painTypes: ['  sharp ', 'Sharp', '', null, 'pins and   needles'] }), ['Sharp', 'Pins and needles']);
  assert.deepEqual(painTypes({ painTypes: [] }), DEFAULT_PAIN_TYPES);
  assert.deepEqual(painTypes({ painTypes: 'nope' }), DEFAULT_PAIN_TYPES);
});

test('adding a word: tidied, added at the end, never twice', () => {
  const list = ['Ache', 'Stiff'];
  assert.deepEqual(addPainType(list, ' tight '), ['Ache', 'Stiff', 'Tight']);
  assert.equal(addPainType(list, 'STIFF'), list);
  assert.equal(addPainType(list, '   '), list);
  assert.equal(cleanType('x'.repeat(60)).length, 24);
});

test('removing a word, but never the last one', () => {
  assert.deepEqual(removePainType(['Ache', 'Stiff'], 'stiff'), ['Ache']);
  assert.deepEqual(removePainType(['Ache'], 'Ache'), ['Ache']);
});

test('a typed word finds the saved one whatever its case', () => {
  assert.equal(findPainType(['Ache', 'Sharp'], 'sharp'), 'Sharp');
  assert.equal(findPainType(['Ache'], 'burning'), null);
});

test('pain type only counts as information once two different words were used', () => {
  assert.equal(typesInUse([{ painType: 'Ache' }, { painType: 'ache' }, {}]), false);
  assert.equal(typesInUse([{ painType: 'Ache' }, { painType: 'Sharp' }]), true);
});
