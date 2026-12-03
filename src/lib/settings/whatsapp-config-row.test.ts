import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  WHATSAPP_CONFIG_SETTINGS_COLUMNS,
  formValuesFromRow,
  hasSavedVerifyToken,
  type WhatsAppConfigSettingsRow,
} from './whatsapp-config-row';

const MASK = '••••••••••••••••';

const COLUMNS = WHATSAPP_CONFIG_SETTINGS_COLUMNS.split(',').map((c) => c.trim());

// ---- what the migrations say about whatsapp_config (read as text) ---------

const migrationsDir = join(process.cwd(), 'supabase', 'migrations');
const migrations = readdirSync(migrationsDir)
  .filter((name) => name.endsWith('.sql'))
  .sort()
  .map((name) =>
    readFileSync(join(migrationsDir, name), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/--[^\n]*/g, ' '),
  );

/** Every column any migration defines on whatsapp_config. */
function definedColumns(): Set<string> {
  const cols = new Set<string>();
  for (const sql of migrations) {
    const create = sql.match(/create table if not exists whatsapp_config\s*\(([\s\S]*?)\n\);/i);
    if (create) {
      for (const line of create[1].split('\n')) {
        const m = line.trim().match(/^([a-z_]+)\s+/i);
        if (m && !/^(unique|constraint|primary|check|foreign)$/i.test(m[1])) cols.add(m[1]);
      }
    }
    for (const statement of sql.split(';')) {
      if (!/alter\s+table\s+(public\.)?whatsapp_config\b/i.test(statement)) continue;
      for (const m of statement.matchAll(/add\s+column\s+(?:if\s+not\s+exists\s+)?([a-z_]+)/gi)) {
        cols.add(m[1]);
      }
    }
  }
  return cols;
}

/** The whatsapp_config columns migration 063 withholds from clients. */
function secretColumns(): string[] {
  const sql = migrations.join('\n');
  const m = sql.match(/\(\s*'whatsapp_config'\s*,\s*ARRAY\[([^\]]*)\]\s*\)/i);
  if (!m) throw new Error('migration 063 secret list for whatsapp_config not found');
  return m[1].split(',').map((s) => s.trim().replace(/^'|'$/g, ''));
}

describe('WHATSAPP_CONFIG_SETTINGS_COLUMNS', () => {
  it('is exactly the six columns the settings screen uses', () => {
    expect(COLUMNS).toEqual([
      'phone_number_id',
      'waba_id',
      'registered_at',
      'last_registration_error',
      'mirror_inbound_media',
      'has_verify_token',
    ]);
  });

  it('is an explicit list — no wildcard', () => {
    expect(WHATSAPP_CONFIG_SETTINGS_COLUMNS).not.toContain('*');
  });

  it('never names a secret column', () => {
    expect(COLUMNS).not.toContain('access_token');
    expect(COLUMNS).not.toContain('verify_token');
  });

  it('contains none of the columns migration 063 withholds from clients', () => {
    const secrets = secretColumns();
    expect(secrets).toEqual(['access_token', 'verify_token']);
    for (const column of COLUMNS) expect(secrets).not.toContain(column);
  });

  it('names only columns the migrations actually define (no guessed names)', () => {
    const defined = definedColumns();
    for (const column of COLUMNS) expect(defined, column).toContain(column);
  });

  it('reads presence from has_verify_token, which 063 generates from verify_token', () => {
    const sql = migrations.join('\n');
    expect(sql).toMatch(
      /add column if not exists has_verify_token boolean\s+generated always as \(verify_token is not null\) stored/i,
    );
  });
});

const ROW: WhatsAppConfigSettingsRow = {
  phone_number_id: '111222333',
  waba_id: '444555666',
  registered_at: '2026-01-01T00:00:00.000Z',
  last_registration_error: null,
  mirror_inbound_media: true,
  has_verify_token: true,
};

describe('hasSavedVerifyToken', () => {
  it('is true only when the safe boolean is true', () => {
    expect(hasSavedVerifyToken({ has_verify_token: true })).toBe(true);
    expect(hasSavedVerifyToken({ has_verify_token: false })).toBe(false);
    expect(hasSavedVerifyToken({ has_verify_token: null })).toBe(false);
    expect(hasSavedVerifyToken(null)).toBe(false);
    expect(hasSavedVerifyToken(undefined)).toBe(false);
  });

  it('ignores any stray token value — only the boolean counts', () => {
    const stray = { has_verify_token: false, verify_token: 'enc:abc' } as unknown as WhatsAppConfigSettingsRow;
    expect(hasSavedVerifyToken(stray)).toBe(false);
  });
});

describe('formValuesFromRow — the form the screen shows', () => {
  it('hydrates a saved config: ids, a mask for the access token, a mask for a saved verify token', () => {
    expect(formValuesFromRow(ROW, MASK)).toEqual({
      phoneNumberId: '111222333',
      wabaId: '444555666',
      accessToken: MASK,
      verifyToken: MASK,
      mirrorMedia: true,
    });
  });

  it('leaves the verify-token box empty when none is saved', () => {
    expect(formValuesFromRow({ ...ROW, has_verify_token: false }, MASK).verifyToken).toBe('');
    expect(formValuesFromRow({ ...ROW, has_verify_token: null }, MASK).verifyToken).toBe('');
  });

  it('shows an empty WABA id when none is stored', () => {
    expect(formValuesFromRow({ ...ROW, waba_id: null }, MASK).wabaId).toBe('');
  });

  it('keeps inbound-media mirroring on unless it is explicitly off', () => {
    expect(formValuesFromRow({ ...ROW, mirror_inbound_media: false }, MASK).mirrorMedia).toBe(false);
    expect(formValuesFromRow({ ...ROW, mirror_inbound_media: null }, MASK).mirrorMedia).toBe(true);
  });

  it('shows the empty form, mirroring on, when there is no config (or the load failed)', () => {
    expect(formValuesFromRow(null, MASK)).toEqual({
      phoneNumberId: '',
      wabaId: '',
      accessToken: '',
      verifyToken: '',
      mirrorMedia: true,
    });
  });

  it('never copies a stored secret into the form, even if one were present', () => {
    const leaked = {
      ...ROW,
      access_token: 'enc:access-ciphertext',
      verify_token: 'enc:verify-ciphertext',
    } as unknown as WhatsAppConfigSettingsRow;

    const text = JSON.stringify(formValuesFromRow(leaked, MASK));

    expect(text).not.toContain('enc:');
    expect(text).not.toContain('ciphertext');
  });
});
