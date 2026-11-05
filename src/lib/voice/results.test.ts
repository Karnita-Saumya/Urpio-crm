import { describe, expect, it } from 'vitest';

import { normalizeCallPhone, parseVoiceResult } from './results';

describe('normalizeCallPhone', () => {
  it.each([
    ['9876543210', '+919876543210'],
    ['09876543210', '+919876543210'],
    ['919876543210', '+919876543210'],
    ['+91 98765-43210', '+919876543210'],
    ['+14155550123', '+14155550123'],
  ])('%s becomes %s', (raw, want) => {
    expect(normalizeCallPhone(raw)).toBe(want);
  });

  it.each(['', '12345', '4155550123', undefined])('rejects %s', (raw) => {
    expect(normalizeCallPhone(raw)).toBeNull();
  });
});

describe('parseVoiceResult', () => {
  const base = { call_id: '1', phone: '9876543210' };

  it('needs a call id and a phone', () => {
    expect(parseVoiceResult({ phone: '9876543210' })).toBeNull();
    expect(parseVoiceResult({ call_id: '1' })).toBeNull();
  });

  it('survives missing and bad values', () => {
    const call = parseVoiceResult({ ...base, duration: 'abc', called_at: 'never' });
    expect(call).toMatchObject({ durationSeconds: 0, tags: [], disposition: null });
    expect(Number.isNaN(Date.parse(call!.calledAt))).toBe(false);
  });

  it('keeps extracted answers but not the fixed fields', () => {
    const call = parseVoiceResult({
      ...base,
      run_name: 'run',
      call_tags: '["a"]',
      outcome: 'wants demo',
      empty: ' ',
    });
    expect(call!.results).toEqual({ outcome: 'wants demo' });
  });
});

describe('parseVoiceResult with a lead report', () => {
  const lead = {
    event: 'lead.completed',
    lead_id: 'lead-1',
    campaign: 'Meta leads',
    phone: '+919876543210',
    name: 'Asha',
    status: 'reached',
    outcome: 'demo_booked',
    fields: { name: 'Asha', phone: '+919876543210', product_name: 'Bags', description_orig: 'raw' },
    result: {
      call_tags: ['user_qualified'],
      call_disposition: 'end_call',
      outcome: 'demo_booked',
      summary: 'Wants a demo',
      score: 'hot',
      email: '',
      team_size: 'unknown',
      demo_slot: '',
      objections: ['price', 'time'],
      daily_enquiries: 12,
    },
    call_id: 77,
    finished_at: '2026-11-05T10:00:00Z',
  };

  it('uses the outcome, nested answers and call id', () => {
    expect(parseVoiceResult(lead)).toMatchObject({
      callId: '77',
      disposition: 'demo_booked',
      tags: ['user_qualified'],
      calledAt: '2026-11-05T10:00:00.000Z',
      results: {
        summary: 'Wants a demo',
        score: 'hot',
        objections: 'price, time',
        daily_enquiries: '12',
        product_name: 'Bags',
        campaign: 'Meta leads',
      },
    });
  });

  it('drops blanks, unknowns and bookkeeping', () => {
    const { results, email } = parseVoiceResult(lead)!;
    for (const key of ['email', 'team_size', 'demo_slot', 'outcome', 'call_tags', 'description_orig', 'phone']) {
      expect(results).not.toHaveProperty(key);
    }
    expect(email).toBeUndefined();
  });

  it('keeps a captured email for the contact', () => {
    const call = parseVoiceResult({ ...lead, result: { email: 'a@b.co' } });
    expect(call!.email).toBe('a@b.co');
  });

  it('stores a lead that was never dialled, under the lead id', () => {
    const call = parseVoiceResult({ ...lead, call_id: null, outcome: 'not_reached', status: 'not_reached', result: {} });
    expect(call).toMatchObject({ callId: 'lead:lead-1', disposition: 'not_reached' });
  });

  it('needs some id', () => {
    expect(parseVoiceResult({ ...lead, call_id: null, lead_id: null })).toBeNull();
  });
});
