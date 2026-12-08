import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.unmock('@/lib/account-features');

import { FeatureDisabledError, getAccountFeatures, requireWhatsApp } from './features';

function fakeDb(row: unknown, error: unknown = null) {
  return {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error }) }) }),
    }),
  } as never;
}

describe('account features', () => {
  it('reads the add-ons', async () => {
    expect(await getAccountFeatures(fakeDb({ whatsapp: true, imart: false }), 'a')).toEqual({
      whatsapp: true,
      imart: false,
    });
  });

  it('treats a missing row or a failed read as no add-ons', async () => {
    expect(await getAccountFeatures(fakeDb(null), 'a')).toEqual({ whatsapp: false, imart: false });
    expect(await getAccountFeatures(fakeDb(null, new Error('down')), 'a')).toEqual({
      whatsapp: false,
      imart: false,
    });
  });

  it('blocks WhatsApp with a 403 when the add-on is off', async () => {
    await expect(requireWhatsApp(fakeDb({ whatsapp: true }), 'a')).resolves.toBeUndefined();
    const err = await requireWhatsApp(fakeDb({ whatsapp: false }), 'a').catch((e) => e);
    expect(err).toBeInstanceOf(FeatureDisabledError);
    expect(err.status).toBe(403);
  });
});

// Anything that loads the WhatsApp credentials could send. Each such file must check the
// add-on, or be listed here with the reason it only reads.
const READ_ONLY: Record<string, string> = {
  'src/app/api/whatsapp/webhook/route.ts': 'stores inbound messages; replies go through guarded senders',
  'src/app/api/whatsapp/health/route.ts': 'shows number status',
  'src/app/api/whatsapp/config/verify-registration/route.ts': 'shows registration status',
  'src/app/api/whatsapp/media/[mediaId]/route.ts': 'opens media in existing chats',
  'src/app/(dashboard)/inbox/page.tsx': 'checks whether a number is connected',
  'src/components/settings/settings-overview.tsx': 'shows the connection',
  'src/components/settings/whatsapp-config.tsx': 'shows the connection; saving goes through the guarded config route',
  'src/lib/api/v1/contacts.ts': 'only reads the owner id for audit columns',
  'src/lib/whatsapp/template-webhook.ts': 'records template status changes from Meta',
  'src/lib/whatsapp/resolve-conversation.ts': 'checks a number exists; the send that follows is guarded',
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('WhatsApp add-on guard', () => {
  it('every file that loads WhatsApp credentials checks the add-on', () => {
    const root = process.cwd();
    const unguarded = sourceFiles(join(root, 'src'))
      .map((path) => ({ file: relative(root, path).replaceAll('\\', '/'), code: readFileSync(path, 'utf8') }))
      .filter(({ code }) => /from\(\s*['"]whatsapp_config['"]\s*\)/.test(code))
      .filter(({ code }) => !code.includes('requireWhatsApp('))
      .map(({ file }) => file)
      .filter((file) => !(file in READ_ONLY));
    expect(unguarded).toEqual([]);
  });
});
