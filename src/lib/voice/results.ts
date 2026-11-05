// Maps the portal's two result reports onto this CRM. A call outside a campaign
// arrives flat (markos-projects/src/lib/forward.ts). A campaign lead arrives once,
// when finished, as `event: lead.completed` with nested answers (leadReport in
// markos-projects/src/lib/engine.ts).
import { createHmac, timingSafeEqual } from 'node:crypto';

const FIXED_KEYS = new Set([
  'call_id',
  'run_name',
  'workflow_id',
  'agent',
  'called_at',
  'phone',
  'name',
  'disposition',
  'tags',
  'call_tags',
  'duration',
  'recording_url',
  'transcript_url',
]);

/** Portal bookkeeping in a lead report's `result` and `fields`, not answers. */
const LEAD_INTERNAL_KEYS = new Set([
  'name',
  'phone',
  'email',
  'outcome',
  'call_id',
  'call_tags',
  'call_disposition',
  'mapped_call_disposition',
  'description_orig',
  'callbacks',
  'callback_said',
  'recall_round',
  'followup_reason',
  'missed_demo',
]);

/** Same "nothing captured" values the portal's Responses page hides. */
const EMPTY_VALUES = new Set(['', '-', '—', 'none', 'null', 'undefined', 'unknown', 'n/a', 'na']);

export interface VoiceResult {
  callId: string;
  phone: string;
  name?: string;
  email?: string;
  agentName: string | null;
  disposition: string | null;
  tags: string[];
  durationSeconds: number;
  recordingUrl: string | null;
  transcriptUrl: string | null;
  calledAt: string;
  results: Record<string, string>;
}

export function isValidSignature(raw: string, header: string | null, secret: string): boolean {
  if (!header) return false;
  const want = Buffer.from('sha256=' + createHmac('sha256', secret).update(raw).digest('hex'));
  const got = Buffer.from(header);
  return got.length === want.length && timingSafeEqual(got, want);
}

/** Returns +E.164, treating bare Indian numbers as +91. Null if unusable. */
export function normalizeCallPhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const compact = raw.trim().replace(/[\s().-]/g, '');
  if (compact.startsWith('+')) return compact;
  if (/^0?[6-9]\d{9}$/.test(compact)) return `+91${compact.slice(-10)}`;
  if (/^91[6-9]\d{9}$/.test(compact)) return `+${compact}`;
  return null;
}

const text = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() ? v.trim() : null;

// These become links in the UI, so nothing but http(s) may get through.
function webUrl(v: unknown): string | null {
  const value = text(v);
  if (!value) return null;
  try {
    const { protocol } = new URL(value);
    return protocol === 'https:' || protocol === 'http:' ? value : null;
  } catch {
    return null;
  }
}

function answerText(value: unknown): string | null {
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) {
    const parts = value.map(answerText).filter(Boolean);
    return parts.length ? parts.join(', ') : null;
  }
  const kept = text(value);
  return kept && !EMPTY_VALUES.has(kept.toLowerCase()) ? kept : null;
}

function answersFrom(source: unknown, skip: Set<string>): Record<string, string> {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return {};
  const answers: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    const kept = skip.has(key) ? null : answerText(value);
    if (kept) answers[key] = kept;
  }
  return answers;
}

const seconds = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
};

const isoOrNow = (value: unknown) => {
  const parsed = Date.parse(String(value));
  return new Date(Number.isNaN(parsed) ? Date.now() : parsed).toISOString();
};

function parseLeadReport(body: Record<string, unknown>, phone: string): VoiceResult | null {
  const leadId = text(body.lead_id);
  // A lead that was never dialled has no call id, but is still one finished lead.
  const runId = typeof body.call_id === 'number' ? String(body.call_id) : text(body.call_id);
  const callId = runId ?? (leadId ? `lead:${leadId}` : null);
  if (!callId) return null;

  const answers = (body.result ?? {}) as Record<string, unknown>;
  const email = text(answers.email);
  const campaign = answerText(body.campaign);
  return {
    callId,
    phone,
    name: text(body.name) ?? undefined,
    email: email?.includes('@') ? email : undefined,
    agentName: text(body.agent),
    disposition: text(body.outcome) ?? text(answers.call_disposition) ?? text(body.status),
    tags: Array.isArray(answers.call_tags) ? answers.call_tags.map(String) : [],
    durationSeconds: seconds(body.duration),
    recordingUrl: webUrl(body.recording_url),
    transcriptUrl: webUrl(body.transcript_url),
    calledAt: isoOrNow(body.finished_at ?? body.received_at),
    results: {
      ...answersFrom(body.fields, LEAD_INTERNAL_KEYS),
      ...answersFrom(answers, LEAD_INTERNAL_KEYS),
      ...(campaign ? { campaign } : {}),
    },
  };
}

/** Null when the call can't be stored: no call id or no usable phone number. */
export function parseVoiceResult(body: Record<string, unknown>): VoiceResult | null {
  const phone = normalizeCallPhone(body.phone);
  if (!phone) return null;
  if (body.event === 'lead.completed') return parseLeadReport(body, phone);

  const callId = text(body.call_id);
  if (!callId) return null;

  return {
    callId,
    phone,
    name: text(body.name) ?? undefined,
    agentName: text(body.agent),
    disposition: text(body.disposition),
    tags: Array.isArray(body.tags) ? body.tags.map(String) : [],
    durationSeconds: seconds(body.duration),
    recordingUrl: webUrl(body.recording_url),
    transcriptUrl: webUrl(body.transcript_url),
    calledAt: isoOrNow(body.called_at),
    results: answersFrom(body, FIXED_KEYS),
  };
}
