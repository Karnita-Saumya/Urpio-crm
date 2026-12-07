// Run: npm test   (node --test src/lib)
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ALLOWED_MIME,
  buildMediaPath,
  fileNameFromUrl,
  formatBytes,
  kindForMime,
  mediaContentText,
  pickedFromDocumentAsset,
  pickedFromImageAsset,
  MEDIA_MAX_BYTES,
  MEDIA_MAX_BYTES_BY_KIND,
  resolveMediaSource,
  resolveMime,
  validateAttachment,
} from './media-logic.ts';

const MB = 1024 * 1024;
const cfg = { apiUrl: 'http://192.168.1.8:3000', supabaseUrl: 'http://192.168.1.8:54321' };

describe('limits mirror the web and the bucket', () => {
  it('uses the 16 MB bucket cap and the 5 MB image cap', () => {
    assert.equal(MEDIA_MAX_BYTES, 16 * MB);
    assert.equal(MEDIA_MAX_BYTES_BY_KIND.image, 5 * MB);
    assert.equal(MEDIA_MAX_BYTES_BY_KIND.video, 16 * MB);
    assert.equal(MEDIA_MAX_BYTES_BY_KIND.document, 16 * MB);
  });
  it('never allows anything larger than the bucket', () => {
    for (const max of Object.values(MEDIA_MAX_BYTES_BY_KIND)) assert.ok(max <= MEDIA_MAX_BYTES);
  });
});

describe('resolveMime / kindForMime', () => {
  it('prefers the picker MIME, normalising image/jpg and parameters', () => {
    assert.equal(resolveMime('image/JPEG', 'x.png'), 'image/jpeg');
    assert.equal(resolveMime('image/jpg', 'x'), 'image/jpeg');
    assert.equal(resolveMime('text/plain; charset=utf-8', 'a.txt'), 'text/plain');
  });
  it('falls back to the extension when the MIME is missing or generic', () => {
    assert.equal(resolveMime(undefined, 'Report.PDF'), 'application/pdf');
    assert.equal(resolveMime('application/octet-stream', 'clip.mp4'), 'video/mp4');
    assert.equal(resolveMime(null, 'unknown.xyz'), 'application/octet-stream');
  });
  it('classifies kinds', () => {
    assert.equal(kindForMime('image/webp'), 'image');
    assert.equal(kindForMime('video/3gpp'), 'video');
    assert.equal(kindForMime('audio/ogg'), 'audio');
    assert.equal(kindForMime('application/pdf'), 'document');
  });
});

describe('validateAttachment', () => {
  it('accepts allowed types within the limit', () => {
    assert.equal(validateAttachment({ kind: 'image', mime: 'image/jpeg', size: 2 * MB }), null);
    assert.equal(validateAttachment({ kind: 'video', mime: 'video/mp4', size: 15 * MB }), null);
    assert.equal(validateAttachment({ kind: 'document', mime: 'application/pdf', size: undefined }), null);
  });
  it('rejects types outside the bucket allow-list', () => {
    assert.match(validateAttachment({ kind: 'image', mime: 'image/heic', size: 1 }) ?? '', /can't be sent/);
    assert.match(validateAttachment({ kind: 'video', mime: 'video/quicktime', size: 1 }) ?? '', /MP4 or 3GP/);
    assert.match(validateAttachment({ kind: 'document', mime: 'application/zip', size: 1 }) ?? '', /PDF/);
  });
  it('rejects files over the per-kind limit (boundary inclusive)', () => {
    assert.equal(validateAttachment({ kind: 'image', mime: 'image/png', size: 5 * MB }), null);
    assert.match(validateAttachment({ kind: 'image', mime: 'image/png', size: 5 * MB + 1 }) ?? '', /limit for images is 5 MB/);
    assert.match(validateAttachment({ kind: 'document', mime: 'application/pdf', size: 17 * MB }) ?? '', /16 MB/);
  });
  it('allow-lists match the web picker exactly', () => {
    assert.deepEqual([...ALLOWED_MIME.image], ['image/png', 'image/jpeg', 'image/webp']);
    assert.deepEqual([...ALLOWED_MIME.video], ['video/mp4', 'video/3gpp']);
    assert.equal(ALLOWED_MIME.document.length, 8);
  });
});

describe('buildMediaPath (mirrors web upload-media.ts)', () => {
  it('puts the object under account-<id> with a timestamped safe name', () => {
    assert.equal(buildMediaPath('acc-1', 'My Photo (1).JPG', 1700000000000), 'account-acc-1/1700000000000-My_Photo_1_.jpg');
  });
  it('falls back to bin / file and caps the base at 40 chars', () => {
    assert.equal(buildMediaPath('a', 'README', 1), 'account-a/1-README.bin');
    assert.equal(buildMediaPath('a', '.pdf', 1), 'account-a/1-file.pdf');
    assert.equal(buildMediaPath('a', `${'x'.repeat(60)}.pdf`, 1), `account-a/1-${'x'.repeat(40)}.pdf`);
  });
});

describe('mediaContentText (web caption rule)', () => {
  it('documents fall back to the filename; images/videos use the caption only', () => {
    assert.equal(mediaContentText('document', '', 'invoice.pdf'), 'invoice.pdf');
    assert.equal(mediaContentText('document', ' Here ', 'invoice.pdf'), 'Here');
    assert.equal(mediaContentText('image', '', 'a.jpg'), undefined);
    assert.equal(mediaContentText('video', 'Look', 'a.mp4'), 'Look');
    assert.equal(mediaContentText('audio', 'ignored', 'a.ogg'), undefined);
  });
});

describe('resolveMediaSource', () => {
  it('sends the token ONLY to the CRM media proxy', () => {
    assert.deepEqual(resolveMediaSource('/api/whatsapp/media/123', cfg), { uri: 'http://192.168.1.8:3000/api/whatsapp/media/123', auth: true });
    assert.equal(resolveMediaSource('https://evil.example/api/whatsapp/media/1', cfg)?.auth, false);
    assert.equal(resolveMediaSource('http://192.168.1.8:54321/storage/v1/object/public/chat-media/a.jpg', cfg)?.auth, false);
  });
  it('rebases loopback public-storage URLs onto the Supabase URL the phone uses', () => {
    assert.deepEqual(resolveMediaSource('http://127.0.0.1:54321/storage/v1/object/public/chat-media/account-x/1-a.jpg', cfg), {
      uri: 'http://192.168.1.8:54321/storage/v1/object/public/chat-media/account-x/1-a.jpg',
      auth: false,
    });
    assert.equal(
      resolveMediaSource('http://localhost:54321/storage/v1/object/public/chat-media/b.mp4?x=1', cfg)?.uri,
      'http://192.168.1.8:54321/storage/v1/object/public/chat-media/b.mp4?x=1',
    );
  });
  it('leaves other hosts and local files alone, rejects junk', () => {
    assert.equal(resolveMediaSource('https://cdn.example/x.jpg', cfg)?.uri, 'https://cdn.example/x.jpg');
    assert.deepEqual(resolveMediaSource('file:///data/x.jpg', cfg), { uri: 'file:///data/x.jpg', auth: false });
    assert.equal(resolveMediaSource('javascript:alert(1)', cfg), null);
    assert.equal(resolveMediaSource('not a url', cfg), null);
    assert.equal(resolveMediaSource(null, cfg), null);
    assert.equal(resolveMediaSource('/api/whatsapp/media/1', { apiUrl: '', supabaseUrl: '' }), null);
  });
});

describe('picker normalisation', () => {
  it('image-picker assets: photo vs video, with fallbacks for missing fields', () => {
    assert.deepEqual(
      pickedFromImageAsset({ uri: 'file:///c/IMG_1.jpg', type: 'image', fileName: 'IMG_1.jpg', mimeType: 'image/jpeg', fileSize: 1000 }),
      { uri: 'file:///c/IMG_1.jpg', name: 'IMG_1.jpg', mime: 'image/jpeg', size: 1000, kind: 'image' },
    );
    const v = pickedFromImageAsset({ uri: 'file:///c/abc.mp4', type: 'video', fileName: null, mimeType: null });
    assert.deepEqual([v.kind, v.name, v.mime, v.size], ['video', 'abc.mp4', 'video/mp4', undefined]);
    assert.equal(pickedFromImageAsset({ uri: 'content://media/123' }).name, 'photo.jpg');
  });
  it('document-picker assets keep their real kind (a PDF is a document, a JPEG an image)', () => {
    assert.equal(pickedFromDocumentAsset({ uri: 'file:///d/a.pdf', name: 'a.pdf', mimeType: 'application/pdf', size: 9 }).kind, 'document');
    assert.equal(pickedFromDocumentAsset({ uri: 'file:///d/p.jpg', name: 'p.jpg', mimeType: 'image/jpeg' }).kind, 'image');
    assert.equal(pickedFromDocumentAsset({ uri: 'file:///d/s.ogg', name: 's.ogg', mimeType: 'audio/ogg' }).kind, 'document');
    assert.equal(pickedFromDocumentAsset({ uri: 'file:///d/x.docx', name: null, mimeType: null }).mime,
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  });
});

describe('helpers', () => {
  it('formatBytes', () => {
    assert.equal(formatBytes(512), '512 B');
    assert.equal(formatBytes(2048), '2 KB');
    assert.equal(formatBytes(5.25 * MB), '5.3 MB');
  });
  it('fileNameFromUrl strips the timestamp prefix and query', () => {
    assert.equal(fileNameFromUrl('http://h/s/account-a/1700000000000-Price%20list.pdf?t=1'), 'Price list.pdf');
    assert.equal(fileNameFromUrl(null), 'Document');
  });
});
