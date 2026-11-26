const test = require('node:test');
const assert = require('node:assert/strict');
const attachments = require('../gate-pass-attachments.js');

const MAX_SIZE = 10 * 1024 * 1024;

function file(name, type, size = 4, bytes = [0xff, 0xd8, 0xff, 0xe0]) {
  const value = new File([new Uint8Array(bytes)], name, { type });
  Object.defineProperty(value, 'size', { value: size });
  return value;
}

test('accepts JPG and PDF files within the size limit', () => {
  assert.equal(attachments.validateFile(file('front.jpg', 'image/jpeg')), null);
  assert.equal(attachments.validateFile(file('back.pdf', 'application/pdf', MAX_SIZE, [0x25, 0x50, 0x44, 0x46])), null);
});

test('rejects unsupported types even when renamed', () => {
  assert.match(attachments.validateFile(file('front.png', 'image/png')), /JPG or PDF/);
  assert.match(attachments.validateFile(file('front.jpg', 'image/png')), /JPG or PDF/);
  assert.match(attachments.validateFile(file('front.exe', 'application/pdf')), /JPG or PDF/);
});

test('rejects empty and oversized attachments', () => {
  assert.match(attachments.validateFile(file('front.jpg', 'image/jpeg', 0)), /empty/);
  assert.match(attachments.validateFile(file('front.jpg', 'image/jpeg', MAX_SIZE + 1)), /10 MB/);
});

test('derives stable side-specific storage paths', () => {
  assert.equal(attachments.filePath('employee-42', 'front', file('scan.jpg', 'image/jpeg')), 'employee-42/front.jpg');
  assert.equal(attachments.filePath('employee-42', 'back', file('scan.pdf', 'application/pdf', 4, [0x25, 0x50, 0x44, 0x46])), 'employee-42/back.pdf');
});

test('uploads with the correct MIME type and overwrites the selected side', async () => {
  const calls = [];
  const storage = {
    from(bucket) {
      calls.push(['bucket', bucket]);
      return {
        async upload(path, body, options) {
          calls.push(['upload', path, body, options]);
          return { data: { path }, error: null };
        },
        remove: async () => ({ data: [], error: null })
      };
    }
  };
  const scan = file('front.jpg', 'image/jpeg');
  const result = await attachments.upload({ storage }, 'employee-42', 'front', scan);
  assert.deepEqual(result, { data: { path: 'employee-42/front.jpg' }, error: null });
  assert.equal(calls[0][1], 'gate-pass-attachments');
  assert.deepEqual(calls[1].slice(1), ['employee-42/front.jpg', scan, { contentType: 'image/jpeg', upsert: true, cacheControl: '3600' }]);
});

test('removes the old file when a side changes between JPG and PDF', async () => {
  const removed = [];
  const storage = {
    from() {
      return {
        upload: async () => ({ data: { path: 'employee-42/front.pdf' }, error: null }),
        remove: async paths => { removed.push(...paths); return { data: [], error: null }; }
      };
    }
  };
  const scan = file('front.pdf', 'application/pdf', 4, [0x25, 0x50, 0x44, 0x46]);
  const result = await attachments.upload({ storage }, 'employee-42', 'front', scan);
  assert.equal(result.error, null);
  assert.deepEqual(removed, ['employee-42/front.jpg']);
});

test('returns storage upload errors without pretending the file was saved', async () => {
  const failure = { message: 'storage unavailable' };
  const storage = { from: () => ({ upload: async () => ({ data: null, error: failure }) }) };
  const result = await attachments.upload({ storage }, 'employee-42', 'front', file('front.jpg', 'image/jpeg'));
  assert.equal(result.error, failure);
  assert.equal(result.data, null);
});

test('lists only the requested employee files', async () => {
  let receivedPath;
  const storage = {
    from(bucket) {
      assert.equal(bucket, 'gate-pass-attachments');
      return {
        async list(path, options) {
          receivedPath = [path, options];
          return { data: [{ name: 'front.jpg' }, { name: 'back.pdf' }], error: null };
        }
      };
    }
  };
  const result = await attachments.list({ storage }, 'employee-42');
  assert.deepEqual(receivedPath, ['employee-42', { limit: 2, sortBy: { column: 'name', order: 'asc' } }]);
  assert.deepEqual(result.data.map(item => item.name), ['front.jpg', 'back.pdf']);
});

test('creates short-lived private URLs for existing sides only', async () => {
  const calls = [];
  const storage = {
    from() {
      return {
        list: async () => ({ data: [{ name: 'front.jpg' }], error: null }),
        async createSignedUrls(paths, expiresIn) {
          calls.push([paths, expiresIn]);
          return { data: [{ path: 'employee-42/front.jpg', signedUrl: 'https://example.test/private-front' }], error: null };
        }
      };
    }
  };
  const result = await attachments.view({ storage }, 'employee-42');
  assert.deepEqual(calls, [[['employee-42/front.jpg'], 300]]);
  assert.deepEqual(result, [{ side: 'front', path: 'employee-42/front.jpg', url: 'https://example.test/private-front', type: 'image/jpeg' }]);
});

test('returns an empty viewer when no attachments exist', async () => {
  const storage = { from: () => ({ list: async () => ({ data: [], error: null }) }) };
  assert.deepEqual(await attachments.view({ storage }, 'employee-42'), []);
});

test('surfaces signed URL failures', async () => {
  const failure = { message: 'signing denied' };
  const storage = {
    from: () => ({
      list: async () => ({ data: [{ name: 'back.pdf' }], error: null }),
      createSignedUrls: async () => ({ data: null, error: failure })
    })
  };
  const result = await attachments.view({ storage }, 'employee-42');
  assert.equal(result.error, failure);
});
