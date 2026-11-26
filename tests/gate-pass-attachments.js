const test = require('node:test');
const assert = require('node:assert/strict');
const attachments = require('../gate-pass-attachments.js');

const MAX_SIZE = 10 * 1024 * 1024;

function file(name, type, size = 4, bytes = [0xff, 0xd8, 0xff, 0xe0]) {
  const value = new File([new Uint8Array(bytes)], name, { type });
  Object.defineProperty(value, 'size', { value: size });
  return value;
}

const FORMATS = [
  ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'], ['png', 'image/png'],
  ['webp', 'image/webp'], ['gif', 'image/gif'], ['bmp', 'image/bmp'],
  ['tif', 'image/tiff'], ['tiff', 'image/tiff'], ['heic', 'image/heic'],
  ['avif', 'image/avif'], ['pdf', 'application/pdf']
];

test('accepts every common image format and PDF within the size limit', () => {
  for (const [extension, type] of FORMATS) {
    assert.equal(attachments.validateFile(file(`front.${extension}`, type)), null, extension);
  }
  assert.equal(attachments.validateFile(file('back.pdf', 'application/pdf', MAX_SIZE)), null);
});

test('accepts known extensions when the browser omits or genericizes the MIME type', () => {
  for (const [extension] of FORMATS) {
    assert.equal(attachments.validateFile(file(`front.${extension}`, '')), null, `${extension} without MIME`);
    assert.equal(attachments.validateFile(file(`front.${extension}`, 'application/octet-stream')), null, `${extension} with generic MIME`);
  }
});

test('rejects unsupported or mismatched types even when renamed', () => {
  assert.match(attachments.validateFile(file('front.svg', 'image/svg+xml')), /image formats or PDF/);
  assert.match(attachments.validateFile(file('front.jpg', 'image/png')), /image formats or PDF/);
  assert.match(attachments.validateFile(file('front.exe', 'application/pdf')), /image formats or PDF/);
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

test('infers the storage MIME type for known extensions with generic browser metadata', async () => {
  const calls = [];
  const storage = {
    from() {
      return {
        upload: async (path, body, options) => {
          calls.push([path, options]);
          return { data: { path }, error: null };
        },
        remove: async () => ({ data: [], error: null })
      };
    }
  };
  const heic = file('scan.heic', '');
  const result = await attachments.upload({ storage }, 'employee-42', 'front', heic);
  assert.equal(result.error, null);
  assert.deepEqual(calls[0], ['employee-42/front.heic', { contentType: 'image/heic', upsert: true, cacheControl: '3600' }]);
});

test('preserves each uploaded image extension in its storage path', () => {
  for (const [extension, type] of FORMATS) {
    assert.equal(attachments.filePath('employee-42', 'front', file(`scan.${extension}`, type)), `employee-42/front.${extension}`);
  }
});

test('removes every previous format when a side is replaced', async () => {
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
  assert.deepEqual(removed, ['employee-42/front.jpg', 'employee-42/front.jpeg', 'employee-42/front.png', 'employee-42/front.webp', 'employee-42/front.gif', 'employee-42/front.bmp', 'employee-42/front.tif', 'employee-42/front.tiff', 'employee-42/front.heic', 'employee-42/front.avif']);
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

test('reports the correct MIME type for every supported preview', async () => {
  const storage = {
    from: () => ({
      list: async () => ({ data: [{ name: 'back.png' }], error: null }),
      createSignedUrls: async paths => ({ data: paths.map(path => ({ path, signedUrl: 'https://example.test/file' })), error: null })
    })
  };
  const png = await attachments.view({ storage }, 'employee-42');
  assert.equal(png[0].type, 'image/png');
  storage.from = () => ({
    list: async () => ({ data: [{ name: 'back.heic' }], error: null }),
    createSignedUrls: async paths => ({ data: paths.map(path => ({ path, signedUrl: 'https://example.test/file' })), error: null })
  });
  const heic = await attachments.view({ storage }, 'employee-42');
  assert.equal(heic[0].type, 'image/heic');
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
