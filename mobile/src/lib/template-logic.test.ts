// Run: npm test   (node --test src/lib)
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildTemplatePayload,
  canSendTemplate,
  collectVariableSlots,
  extractTemplateVariables,
  formatWindowRemaining,
  isSendableTemplate,
  latestTimestamp,
  renderTemplateBody,
  windowState,
  type MessageTemplate,
} from './template-logic.ts';

const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-07T12:00:00Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();

const orderReady: MessageTemplate = {
  id: 't1',
  name: 'test_order_ready',
  language: 'en_US',
  status: 'APPROVED',
  body_text: 'Hi {{1}}, your order {{2}} is ready for pickup.',
};

describe('extractTemplateVariables (mirrors web template-validators)', () => {
  it('orders numeric variables ascending and de-duplicates', () => {
    assert.deepEqual(extractTemplateVariables('{{2}} then {{1}} and {{2}}'), ['1', '2']);
  });
  it('sorts named variables alphabetically and ignores mixed numerics', () => {
    assert.deepEqual(extractTemplateVariables('{{name}} {{city}}'), ['city', 'name']);
    assert.deepEqual(extractTemplateVariables('{{name}} {{1}}'), ['name']);
  });
  it('returns [] without variables', () => {
    assert.deepEqual(extractTemplateVariables('Hello there'), []);
  });
});

describe('renderTemplateBody (mirrors web render + preview)', () => {
  it('substitutes values in variable order', () => {
    assert.equal(renderTemplateBody(orderReady.body_text, ['Priya', 'A-1042']), 'Hi Priya, your order A-1042 is ready for pickup.');
  });
  it('keeps the placeholder for missing or blank values', () => {
    assert.equal(renderTemplateBody('Hi {{1}}, code {{2}}', ['Sam']), 'Hi Sam, code {{2}}');
    assert.equal(renderTemplateBody('Hi {{1}}', ['  ']), 'Hi {{1}}');
  });
  it('fills repeated placeholders with the same value', () => {
    assert.equal(renderTemplateBody('{{1}} and {{1}}', ['twice']), 'twice and twice');
  });
});

describe('collectVariableSlots / canSendTemplate (mirrors web picker)', () => {
  const full: MessageTemplate = {
    ...orderReady,
    header_type: 'text',
    header_content: 'Order {{1}}',
    buttons: [
      { type: 'URL', text: 'Track', url: 'https://example.test/track/{{1}}' },
      { type: 'URL', text: 'Help', url: 'https://example.test/help' },
      { type: 'QUICK_REPLY', text: 'Thanks' },
    ],
  };
  it('finds body vars, a text-header var and only dynamic URL buttons', () => {
    const slots = collectVariableSlots(full);
    assert.deepEqual(slots.bodyVars, ['1', '2']);
    assert.equal(slots.headerVar, '1');
    assert.deepEqual(slots.urlButtonSlots.map((s) => s.index), [0]);
  });
  it('needs nothing for a plain template, and ignores media headers', () => {
    const slots = collectVariableSlots({ id: 'x', name: 'n', body_text: 'Hello', header_type: 'image', header_content: 'https://x' });
    assert.deepEqual(slots, { bodyVars: [], headerVar: null, urlButtonSlots: [] });
    assert.equal(canSendTemplate(slots, { body: [] }), true);
  });
  it('requires every slot to be non-blank', () => {
    const slots = collectVariableSlots(full);
    assert.equal(canSendTemplate(slots, { body: ['Priya', 'A1'], headerText: 'A1', buttonParams: { 0: 'A1' } }), true);
    assert.equal(canSendTemplate(slots, { body: ['Priya', ' '], headerText: 'A1', buttonParams: { 0: 'A1' } }), false);
    assert.equal(canSendTemplate(slots, { body: ['Priya', 'A1'], buttonParams: { 0: 'A1' } }), false);
    assert.equal(canSendTemplate(slots, { body: ['Priya', 'A1'], headerText: 'A1' }), false);
  });
});

describe('buildTemplatePayload (same body as the web composer)', () => {
  it('builds the send request with trimmed values and the rendered body', () => {
    assert.deepEqual(buildTemplatePayload(orderReady, { body: [' Priya ', 'A-1042'] }), {
      message_type: 'template',
      template_name: 'test_order_ready',
      template_language: 'en_US',
      template_message_params: { body: ['Priya', 'A-1042'] },
      template_params: ['Priya', 'A-1042'],
      content_text: 'Hi Priya, your order A-1042 is ready for pickup.',
    });
  });
  it('includes header text and button params only when given; defaults language', () => {
    const p = buildTemplatePayload({ ...orderReady, language: null }, { body: ['a', 'b'], headerText: ' H ', buttonParams: { 0: ' x ', 1: ' ' } });
    assert.equal(p.template_language, 'en_US');
    assert.deepEqual(p.template_message_params, { body: ['a', 'b'], headerText: 'H', buttonParams: { 0: 'x' } });
  });
});

describe('isSendableTemplate', () => {
  it('offers APPROVED only', () => {
    assert.equal(isSendableTemplate({ status: 'APPROVED' }), true);
    for (const s of ['PENDING', 'REJECTED', 'PAUSED', 'DRAFT', 'Approved', null]) assert.equal(isSendableTemplate({ status: s }), false);
  });
});

describe('24-hour window (mirrors web session timer)', () => {
  it('is unknown until the data is loaded', () => {
    assert.deepEqual(windowState(ago(HOUR), false, NOW), { kind: 'unknown' });
  });
  it('is closed when the customer never wrote', () => {
    assert.deepEqual(windowState(null, true, NOW), { kind: 'closed', reason: 'never' });
  });
  it('is open inside 24h and flags the last 2h as expiring', () => {
    const open = windowState(ago(5 * HOUR), true, NOW);
    assert.equal(open.kind, 'open');
    assert.equal(open.kind === 'open' && open.expiringSoon, false);
    const late = windowState(ago(23 * HOUR), true, NOW);
    assert.equal(late.kind === 'open' && late.expiringSoon, true);
  });
  it('closes after 24 full hours, like differenceInHours >= 24', () => {
    assert.equal(windowState(ago(24 * HOUR - 1), true, NOW).kind, 'open');
    assert.deepEqual(windowState(ago(24 * HOUR), true, NOW), { kind: 'closed', reason: 'expired' });
    assert.deepEqual(windowState(ago(30 * HOUR), true, NOW), { kind: 'closed', reason: 'expired' });
  });
  it('formats the remaining time like the web (floored hours, then minutes)', () => {
    assert.equal(formatWindowRemaining(19.9 * HOUR), '19h left');
    assert.equal(formatWindowRemaining(0.75 * HOUR), '45m left');
  });
  it('latestTimestamp picks the newest valid value', () => {
    assert.equal(latestTimestamp(null, ago(5 * HOUR), ago(2 * HOUR), 'nope'), ago(2 * HOUR));
    assert.equal(latestTimestamp(null, undefined), null);
  });
});
