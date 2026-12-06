import * as SecureStore from 'expo-secure-store';

// Supabase session storage backed by the device keystore (expo-secure-store)
// rather than plain AsyncStorage, so the refresh token is encrypted at rest.
//
// SecureStore has two limits this adapter works around:
//  - keys may only contain [A-Za-z0-9._-], so other characters are replaced;
//  - values much over ~2 KB are unreliable on some Android devices, and a
//    Supabase session (two JWTs plus the user object) can exceed that. Values
//    are therefore split into chunks, with the chunk count stored under the
//    key itself.

const CHUNK_SIZE = 1800;
const COUNT_PREFIX = 'chunks:';

function safeKey(key: string): string {
  return key.replace(/[^A-Za-z0-9._-]/g, '_');
}

function chunkKey(key: string, index: number): string {
  return `${key}.${index}`;
}

async function removeChunks(key: string, count: number): Promise<void> {
  await Promise.all(
    Array.from({ length: count }, (_, i) => SecureStore.deleteItemAsync(chunkKey(key, i))),
  );
}

async function storedChunkCount(key: string): Promise<number> {
  const head = await SecureStore.getItemAsync(key);
  if (!head?.startsWith(COUNT_PREFIX)) return 0;
  const count = Number.parseInt(head.slice(COUNT_PREFIX.length), 10);
  return Number.isFinite(count) && count > 0 ? count : 0;
}

export const secureSessionStorage = {
  async getItem(rawKey: string): Promise<string | null> {
    const key = safeKey(rawKey);
    const head = await SecureStore.getItemAsync(key);
    if (head === null) return null;
    if (!head.startsWith(COUNT_PREFIX)) return head;

    const count = await storedChunkCount(key);
    const parts = await Promise.all(
      Array.from({ length: count }, (_, i) => SecureStore.getItemAsync(chunkKey(key, i))),
    );
    // A missing chunk means a half-written value: treat it as no session
    // rather than handing Supabase corrupt JSON.
    if (parts.some((p) => p === null)) return null;
    return parts.join('');
  },

  async setItem(rawKey: string, value: string): Promise<void> {
    const key = safeKey(rawKey);
    const previous = await storedChunkCount(key);

    if (value.length <= CHUNK_SIZE) {
      await SecureStore.setItemAsync(key, value);
      if (previous) await removeChunks(key, previous);
      return;
    }

    const chunks: string[] = [];
    for (let i = 0; i < value.length; i += CHUNK_SIZE) chunks.push(value.slice(i, i + CHUNK_SIZE));
    await Promise.all(chunks.map((c, i) => SecureStore.setItemAsync(chunkKey(key, i), c)));
    await SecureStore.setItemAsync(key, `${COUNT_PREFIX}${chunks.length}`);
    if (previous > chunks.length) {
      await Promise.all(
        Array.from({ length: previous - chunks.length }, (_, i) =>
          SecureStore.deleteItemAsync(chunkKey(key, chunks.length + i)),
        ),
      );
    }
  },

  async removeItem(rawKey: string): Promise<void> {
    const key = safeKey(rawKey);
    const count = await storedChunkCount(key);
    await SecureStore.deleteItemAsync(key);
    if (count) await removeChunks(key, count);
  },
};
