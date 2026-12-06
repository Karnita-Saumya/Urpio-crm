// Run: npm test   (node --test src/lib)
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { filterQuickReplies, insertIntoDraft, isInsertable, isSlashTrigger } from './quick-reply-logic.ts';

const replies = [
  { id: '1', title: 'Opening hours', kind: 'text' as const, content_text: 'We are open 9am–6pm, Monday to Friday.' },
  { id: '2', title: 'Shipping', kind: 'text' as const, content_text: 'Orders ship within 2 business days.' },
  { id: '3', title: 'Menu buttons', kind: 'interactive' as const, content_text: null },
];

describe('isInsertable', () => {
  it('accepts non-empty text snippets only', () => {
    assert.equal(isInsertable(replies[0]), true);
    assert.equal(isInsertable(replies[2]), false); // interactive: web only
    assert.equal(isInsertable({ kind: 'text', content_text: '   ' }), false);
    assert.equal(isInsertable({ kind: 'text', content_text: null }), false);
  });
});

describe('filterQuickReplies', () => {
  it('returns everything for an empty or blank query', () => {
    assert.equal(filterQuickReplies(replies, '').length, 3);
    assert.equal(filterQuickReplies(replies, '   ').length, 3);
  });
  it('matches title or text, case-insensitively', () => {
    assert.deepEqual(filterQuickReplies(replies, 'SHIP').map((r) => r.id), ['2']);
    assert.deepEqual(filterQuickReplies(replies, 'monday').map((r) => r.id), ['1']);
  });
  it('requires every word to match', () => {
    assert.deepEqual(filterQuickReplies(replies, 'orders days').map((r) => r.id), ['2']);
    assert.deepEqual(filterQuickReplies(replies, 'orders monday'), []);
  });
  it('does not mutate the input', () => {
    const copy = [...replies];
    filterQuickReplies(replies, 'ship');
    assert.deepEqual(replies, copy);
  });
});

describe('insertIntoDraft', () => {
  it('replaces an empty or whitespace-only draft', () => {
    assert.equal(insertIntoDraft('', 'Hello'), 'Hello');
    assert.equal(insertIntoDraft('  ', 'Hello'), 'Hello');
  });
  it('appends after one space, or directly after trailing whitespace', () => {
    assert.equal(insertIntoDraft('Hi Priya,', 'Hello'), 'Hi Priya, Hello');
    assert.equal(insertIntoDraft('Hi Priya,\n', 'Hello'), 'Hi Priya,\nHello');
    assert.equal(insertIntoDraft('Hi ', 'Hello'), 'Hi Hello');
  });
});

describe('isSlashTrigger', () => {
  it('fires only for "/" typed into an empty composer', () => {
    assert.equal(isSlashTrigger('', '/'), true);
    assert.equal(isSlashTrigger('a', 'a/'), false);
    assert.equal(isSlashTrigger('', 'a'), false);
    assert.equal(isSlashTrigger('/', '//'), false);
  });
});
