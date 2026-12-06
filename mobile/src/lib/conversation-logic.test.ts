// Run: node --test src/lib   (Node 22.18+/23.6+ strips TypeScript natively)
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  assigneeLabel,
  canManageConversations,
  isChannelDown,
  isLiveChannelStatus,
  patchById,
  resolveAssignment,
  shouldCatchUp,
  statusLabel,
} from './conversation-logic.ts';

describe('canManageConversations (mirrors conversations_update RLS: agent+)', () => {
  it('allows owner, admin and agent', () => {
    for (const role of ['owner', 'admin', 'agent']) assert.equal(canManageConversations(role), true);
  });
  it('denies viewer, unknown and missing roles', () => {
    for (const role of ['viewer', 'superuser', '', null, undefined]) assert.equal(canManageConversations(role), false);
  });
});

describe('resolveAssignment (mirrors web resolveAssignmentResult)', () => {
  it('accepts when the stored assignee is the requested one', () => {
    assert.deepEqual(resolveAssignment('u1', 'u1'), { assignedAgentId: 'u1', rejected: false });
  });
  it('accepts unassigning', () => {
    assert.deepEqual(resolveAssignment(null, null), { assignedAgentId: null, rejected: false });
  });
  it('flags a rejection when the database dropped the assignee', () => {
    assert.deepEqual(resolveAssignment('u2', null), { assignedAgentId: null, rejected: true });
    assert.deepEqual(resolveAssignment('u2', undefined), { assignedAgentId: null, rejected: true });
  });
});

describe('assigneeLabel', () => {
  const names = { u1: 'Ana Agent', u2: '  ' };
  it('handles unassigned, self, named and unnamed teammates', () => {
    assert.equal(assigneeLabel(null, 'me', names), 'Unassigned');
    assert.equal(assigneeLabel('me', 'me', names), 'You');
    assert.equal(assigneeLabel('u1', 'me', names), 'Ana Agent');
    assert.equal(assigneeLabel('u2', 'me', names), 'Teammate');
    assert.equal(assigneeLabel('unknown', 'me', names), 'Teammate');
  });
});

describe('statusLabel', () => {
  it('maps known statuses and defaults to Open', () => {
    assert.equal(statusLabel('pending'), 'Pending');
    assert.equal(statusLabel('closed'), 'Closed');
    assert.equal(statusLabel(undefined), 'Open');
  });
});

describe('patchById', () => {
  it('patches only the matching item and does not mutate the input', () => {
    const list = [
      { id: 'a', status: 'open' },
      { id: 'b', status: 'open' },
    ];
    const next = patchById(list, 'b', { status: 'closed' });
    assert.deepEqual(next, [
      { id: 'a', status: 'open' },
      { id: 'b', status: 'closed' },
    ]);
    assert.equal(list[1].status, 'open');
    assert.equal(next[0], list[0]);
  });
});

describe('realtime channel health', () => {
  it('treats only SUBSCRIBED as live', () => {
    assert.equal(isLiveChannelStatus('SUBSCRIBED'), true);
    for (const s of ['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED', null, undefined]) assert.equal(isLiveChannelStatus(s), false);
  });
  it('reports an outage only after the channel has reported a failure', () => {
    assert.equal(isChannelDown(null), false); // first connect in progress
    assert.equal(isChannelDown('SUBSCRIBED'), false);
    assert.equal(isChannelDown('CHANNEL_ERROR'), true);
    assert.equal(isChannelDown('TIMED_OUT'), true);
    assert.equal(isChannelDown('CLOSED'), true);
  });
  it('catches up only when reconnecting after an unhealthy state', () => {
    assert.equal(shouldCatchUp(null, 'SUBSCRIBED'), false); // first connect: initial load covers it
    assert.equal(shouldCatchUp('SUBSCRIBED', 'SUBSCRIBED'), false);
    assert.equal(shouldCatchUp('CHANNEL_ERROR', 'SUBSCRIBED'), true);
    assert.equal(shouldCatchUp('TIMED_OUT', 'SUBSCRIBED'), true);
    assert.equal(shouldCatchUp('SUBSCRIBED', 'CLOSED'), false);
  });
});
