import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The WhatsApp settings component (whatsapp-config.tsx) reads the account's
// whatsapp_config row straight from the browser. Since migration 063 a
// signed-in client cannot read the stored tokens, so the component must ask
// for explicit safe columns and learn "a verify token is saved" from the
// generated `has_verify_token` boolean.
//
// This repo's tests run in `node` without a DOM or React testing library, so
// the component is pinned at the source level here; its row → form logic is
// unit-tested in src/lib/settings/whatsapp-config-row.test.ts.

const source = readFileSync(
  join(process.cwd(), 'src', 'components', 'settings', 'whatsapp-config.tsx'),
  'utf8',
);
/** Comments stripped, whitespace collapsed. */
const code = source
  .replace(/\/\*[\s\S]*?\*\//g, ' ')
  .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ')
  .replace(/\s+/g, ' ');

describe('whatsapp-config.tsx — the settings query', () => {
  it('loads the row with the explicit safe column list, for the caller\'s account', () => {
    expect(code).toMatch(
      /\.from\('whatsapp_config'\) \.select\(WHATSAPP_CONFIG_SETTINGS_COLUMNS\) \.eq\('account_id', acctId\) \.maybeSingle<WhatsAppConfigSettingsRow>\(\)/,
    );
  });

  it('never selects everything', () => {
    expect(code).not.toMatch(/\.select\(\s*['"`]\*['"`]\s*\)/);
  });

  it('never reads a stored secret off the row or the config state', () => {
    expect(code).not.toMatch(/\b(data|config)\??\.(verify_token|access_token)\b/);
  });

  it('has exactly one whatsapp_config read, and its only write is the media-mirror toggle', () => {
    const reads = code.match(/\.from\('whatsapp_config'\) \.select\(/g) ?? [];
    const writes = code.match(/\.from\('whatsapp_config'\) \.(update|insert|upsert|delete)\(/g) ?? [];
    expect(reads).toHaveLength(1);
    expect(writes).toEqual([".from('whatsapp_config') .update("]);
    expect(code).toMatch(/\.update\(\{ mirror_inbound_media: next \}\) \.eq\('account_id', accountId\)/);
  });
});

describe('whatsapp-config.tsx — the verify-token indicator', () => {
  it('hydrates the form (incl. the verify-token mask) from the shared helper', () => {
    expect(code).toMatch(/formValuesFromRow\(data \?\? null, MASKED_TOKEN\)/);
    expect(code).toMatch(/setVerifyToken\(form\.verifyToken\)/);
  });

  it('shows the "saved" hint from the safe boolean, not from a token value', () => {
    expect(code).toMatch(/hasSavedVerifyToken\(config\) && !verifyEdited/);
  });

  it('keeps the existing load-failure handling: log, then fall through to the empty form', () => {
    expect(code).toMatch(/if \(error\) \{ console\.error\('Failed to load config row:', error\); \}/);
    expect(code).toMatch(/toast\.error\(t\('loadFailed'\)\)/);
    expect(code).toMatch(/finally \{ setLoading\(false\); \}/);
  });
});
