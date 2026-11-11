import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { crmRoleFor, isPassFresh, isPassSigned, readPass } from './portal-sso';

const SECRET = 'test-secret';
const ACCOUNT = '11111111-2222-4333-8444-555555555555';

function makePass(overrides: Record<string, unknown> = {}, secret = SECRET) {
  const payload = {
    v: 1,
    account_id: ACCOUNT,
    email: 'Owner@Example.com',
    name: 'Owner',
    role: 'owner',
    issued_at: new Date().toISOString(),
    nonce: 'n'.repeat(32),
    next: '/dashboard',
    ...overrides,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

describe('portal sign-in pass', () => {
  it('reads a good pass and lowercases the email', () => {
    const read = readPass(makePass());
    expect(read?.pass.email).toBe('owner@example.com');
    expect(read && isPassSigned(read.body, read.sig, SECRET)).toBe(true);
  });

  it('rejects a pass signed with another secret', () => {
    const read = readPass(makePass({}, 'other'));
    expect(read && isPassSigned(read.body, read.sig, SECRET)).toBe(false);
  });

  it('rejects a pass whose body was changed after signing', () => {
    const [, sig] = makePass().split('.');
    const forged = Buffer.from(JSON.stringify({ v: 1, account_id: ACCOUNT, email: 'x@y.z', name: '', role: 'owner', issued_at: new Date().toISOString(), nonce: 'm'.repeat(32), next: '/' })).toString('base64url');
    const read = readPass(`${forged}.${sig}`);
    expect(read && isPassSigned(read.body, read.sig, SECRET)).toBe(false);
  });

  it('rejects malformed passes', () => {
    expect(readPass(null)).toBeNull();
    expect(readPass('abc')).toBeNull();
    expect(readPass(makePass({ role: 'superuser' }))).toBeNull();
    expect(readPass(makePass({ account_id: 'not-a-uuid' }))).toBeNull();
    expect(readPass(makePass({ nonce: 'short' }))).toBeNull();
  });

  it('only accepts a pass for one minute', () => {
    const now = Date.now();
    expect(isPassFresh(new Date(now - 30_000).toISOString(), now)).toBe(true);
    expect(isPassFresh(new Date(now - 61_000).toISOString(), now)).toBe(false);
    expect(isPassFresh(new Date(now + 60_000).toISOString(), now)).toBe(false);
    expect(isPassFresh('garbage', now)).toBe(false);
  });

  it('never makes a second owner', () => {
    expect(crmRoleFor('owner')).toBe('admin');
    expect(crmRoleFor('admin')).toBe('admin');
    expect(crmRoleFor('member')).toBe('agent');
  });
});
