// ============================================================
// The WhatsApp settings screen's view of the account's whatsapp_config row.
//
// Since migration 063 a signed-in client cannot read the stored secrets
// (`access_token`, `verify_token`), so the screen asks for an explicit list
// of safe columns. Whether a webhook verify token is saved comes from the
// generated boolean `has_verify_token` (migration 063) — the screen never
// sees, and never needs, the token itself. The access token is never
// displayed either: the form only ever shows a mask for it.
//
// Pure — no I/O — so it can be unit-tested; the component runs the query.
// ============================================================

/**
 * The columns the settings screen reads. Every one is client-readable after
 * migration 063; none is a secret. Keep in sync with
 * `WhatsAppConfigSettingsRow`.
 */
export const WHATSAPP_CONFIG_SETTINGS_COLUMNS =
  'phone_number_id, waba_id, registered_at, last_registration_error, mirror_inbound_media, has_verify_token';

/** The row as `WHATSAPP_CONFIG_SETTINGS_COLUMNS` returns it. */
export interface WhatsAppConfigSettingsRow {
  phone_number_id: string;
  waba_id: string | null;
  registered_at: string | null;
  last_registration_error: string | null;
  /** NOT NULL DEFAULT TRUE since migration 039; tolerate absence anyway. */
  mirror_inbound_media: boolean | null;
  /** Generated: `verify_token IS NOT NULL` (migration 063). */
  has_verify_token: boolean | null;
}

/** The form fields the screen hydrates from the row. */
export interface WhatsAppConfigFormValues {
  phoneNumberId: string;
  wabaId: string;
  /** Always the mask when a config exists — the stored token is never shown. */
  accessToken: string;
  /** The mask when a verify token is saved, otherwise empty. */
  verifyToken: string;
  mirrorMedia: boolean;
}

/** Whether a webhook verify token is saved — from the safe boolean only. */
export function hasSavedVerifyToken(
  row: Pick<WhatsAppConfigSettingsRow, 'has_verify_token'> | null | undefined,
): boolean {
  return row?.has_verify_token === true;
}

/**
 * Form values for a loaded row, or the empty form when there is none.
 * Mirrors the screen's existing behaviour exactly: a mask (never a value)
 * for the access token whenever a config exists; a mask for the verify token
 * only when one is saved; inbound-media mirroring on unless explicitly off.
 */
export function formValuesFromRow(
  row: WhatsAppConfigSettingsRow | null,
  mask: string,
): WhatsAppConfigFormValues {
  if (!row) {
    return { phoneNumberId: '', wabaId: '', accessToken: '', verifyToken: '', mirrorMedia: true };
  }
  return {
    phoneNumberId: row.phone_number_id || '',
    wabaId: row.waba_id || '',
    accessToken: mask,
    verifyToken: hasSavedVerifyToken(row) ? mask : '',
    // Undefined on a row read before migration 039 — treat that as on,
    // matching the webhook's own default.
    mirrorMedia: row.mirror_inbound_media !== false,
  };
}
