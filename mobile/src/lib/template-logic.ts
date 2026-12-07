// WhatsApp template + 24-hour window rules (import-free, unit-tested).
//
// Mirrors the web app so mobile behaves identically:
//  - variables:  src/lib/whatsapp/template-validators.ts (extractTemplateVariables)
//  - rendering:  src/lib/whatsapp/template-body.ts (renderTemplateBody) and the
//                picker preview in src/components/inbox/template-picker.tsx
//  - inputs:     template-picker.tsx collectVariableSlots (body vars, a text-
//                header var, dynamic URL-button suffixes) and its canConfirm
//  - payload:    message-thread.tsx handleSendTemplate (same request body)
//  - window:     message-thread.tsx sessionInfo (24h since the last customer
//                message; none → closed) and inbox-filters.ts (2h "expiring")

export interface TemplateButton {
  type?: string;
  text?: string;
  url?: string;
}

export interface MessageTemplate {
  id: string;
  name: string;
  language?: string | null;
  category?: string | null;
  status?: string | null;
  body_text: string;
  footer_text?: string | null;
  header_type?: string | null;
  header_content?: string | null;
  buttons?: TemplateButton[] | null;
}

// ---- Variables & rendering -------------------------------------------------

function variableIndices(text: string): number[] {
  const set = new Set<number>();
  for (const m of text.matchAll(/\{\{(\d+)\}\}/g)) {
    const n = Number(m[1]);
    if (Number.isFinite(n) && n >= 1) set.add(n);
  }
  return [...set].sort((a, b) => a - b);
}

/** Variable keys in send order: numeric `{{1}}…` ascending, else named keys A→Z. */
export function extractTemplateVariables(text: string): string[] {
  const keys = new Set<string>();
  for (const m of text.matchAll(/\{\{([A-Za-z0-9_]+)\}\}/g)) keys.add(m[1]);
  const all = [...keys];
  if (all.length > 0 && all.every((k) => /^\d+$/.test(k))) return variableIndices(text).map(String);
  return all.filter((k) => !/^\d+$/.test(k)).sort((a, b) => a.localeCompare(b));
}

/**
 * Substitute placeholders with `params` (in extractTemplateVariables order).
 * Missing or blank values keep the visible `{{n}}`, as the web preview does.
 */
export function renderTemplateBody(body: string, params: readonly string[]): string {
  const keys = extractTemplateVariables(body);
  return body.replace(/\{\{([A-Za-z0-9_]+)\}\}/g, (match, key: string) => {
    const value = params[keys.indexOf(key)];
    return value && value.trim().length > 0 ? value : match;
  });
}

export interface UrlButtonSlot {
  index: number;
  text: string;
  url: string;
}

export interface TemplateSlots {
  bodyVars: string[];
  headerVar: string | null;
  urlButtonSlots: UrlButtonSlot[];
}

/** Every value a template needs before it can be sent. */
export function collectVariableSlots(template: MessageTemplate): TemplateSlots {
  const bodyVars = extractTemplateVariables(template.body_text);
  const headerVar =
    template.header_type === 'text' && template.header_content
      ? (extractTemplateVariables(template.header_content)[0] ?? null)
      : null;
  const urlButtonSlots: UrlButtonSlot[] = [];
  (template.buttons ?? []).forEach((b, i) => {
    if (b?.type === 'URL' && typeof b.url === 'string' && variableIndices(b.url).length > 0) {
      urlButtonSlots.push({ index: i, text: b.text ?? 'Link', url: b.url });
    }
  });
  return { bodyVars, headerVar, urlButtonSlots };
}

export interface TemplateValues {
  body: string[];
  headerText?: string;
  buttonParams?: Record<number, string>;
}

/** True when every required slot has a non-blank value. */
export function canSendTemplate(slots: TemplateSlots, values: TemplateValues): boolean {
  return (
    slots.bodyVars.every((_, i) => (values.body[i] ?? '').trim().length > 0) &&
    (slots.headerVar === null || (values.headerText ?? '').trim().length > 0) &&
    slots.urlButtonSlots.every((s) => (values.buttonParams?.[s.index] ?? '').trim().length > 0)
  );
}

export interface TemplateSendPayload {
  message_type: 'template';
  template_name: string;
  template_language: string;
  template_message_params: { body: string[]; headerText?: string; buttonParams?: Record<number, string> };
  template_params: string[];
  content_text: string;
}

/** Same request body the web composer posts to /api/whatsapp/send. */
export function buildTemplatePayload(template: MessageTemplate, values: TemplateValues): TemplateSendPayload {
  const body = values.body.map((v) => v.trim());
  const params: TemplateSendPayload['template_message_params'] = { body };
  if (values.headerText?.trim()) params.headerText = values.headerText.trim();
  const buttons = Object.entries(values.buttonParams ?? {}).filter(([, v]) => v.trim());
  if (buttons.length) params.buttonParams = Object.fromEntries(buttons.map(([k, v]) => [Number(k), v.trim()]));
  return {
    message_type: 'template',
    template_name: template.name,
    template_language: template.language || 'en_US',
    template_message_params: params,
    template_params: body,
    content_text: renderTemplateBody(template.body_text, body),
  };
}

/** Only APPROVED templates may be offered (PENDING, REJECTED, PAUSED… may not). */
export function isSendableTemplate(template: Pick<MessageTemplate, 'status'>): boolean {
  return template.status === 'APPROVED';
}

// ---- 24-hour customer-service window ---------------------------------------

const HOUR_MS = 60 * 60 * 1000;
export const WINDOW_MS = 24 * HOUR_MS;
const EXPIRING_WITHIN_MS = 2 * HOUR_MS;

export type WindowState =
  | { kind: 'unknown' }
  | { kind: 'closed'; reason: 'expired' | 'never' }
  | { kind: 'open'; msLeft: number; expiringSoon: boolean };

/** Latest of several ISO timestamps (ignores missing/invalid ones). */
export function latestTimestamp(...values: (string | null | undefined)[]): string | null {
  let best: number | null = null;
  for (const v of values) {
    if (!v) continue;
    const t = new Date(v).getTime();
    if (Number.isFinite(t) && (best === null || t > best)) best = t;
  }
  return best === null ? null : new Date(best).toISOString();
}

/**
 * Whether free-form messages may be sent. `lastCustomerAt` is the newest
 * inbound (customer) message time; `loaded` says whether that is known yet.
 * Matches the web: closed after 24 full hours, or if the customer never wrote.
 */
export function windowState(lastCustomerAt: string | null, loaded: boolean, now: number = Date.now()): WindowState {
  if (!loaded) return { kind: 'unknown' };
  if (!lastCustomerAt) return { kind: 'closed', reason: 'never' };
  const elapsed = now - new Date(lastCustomerAt).getTime();
  if (!Number.isFinite(elapsed)) return { kind: 'closed', reason: 'never' };
  const msLeft = WINDOW_MS - Math.max(0, elapsed);
  // Web: differenceInHours(now, last) >= 24 → expired (whole hours).
  if (Math.floor(Math.max(0, elapsed) / HOUR_MS) >= 24) return { kind: 'closed', reason: 'expired' };
  return { kind: 'open', msLeft, expiringSoon: msLeft <= EXPIRING_WITHIN_MS };
}

/** "18h left" / "45m left", same rounding as the web session timer (floor). */
export function formatWindowRemaining(msLeft: number): string {
  const hours = msLeft / HOUR_MS;
  return hours >= 1 ? `${Math.floor(hours)}h left` : `${Math.max(0, Math.floor(hours * 60))}m left`;
}
