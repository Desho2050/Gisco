(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GatePassAttachments = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const BUCKET = 'gate-pass-attachments';
  const MAX_BYTES = 10 * 1024 * 1024;
  const TYPES = {
    jpg: ['image/jpeg'], jpeg: ['image/jpeg'], png: ['image/png'],
    webp: ['image/webp'], gif: ['image/gif'], bmp: ['image/bmp'],
    tif: ['image/tiff'], tiff: ['image/tiff'],
    heic: ['image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence'],
    avif: ['image/avif'], pdf: ['application/pdf']
  };
  const FILE_PATTERN = /^(front|back)\.(jpg|jpeg|png|webp|gif|bmp|tif|tiff|heic|avif|pdf)$/;

  function extension(file) {
    return String(file.name || '').toLowerCase().split('.').pop();
  }

  function mimeType(file) {
    const type = String(file.type || '').toLowerCase();
    if (type === 'image/jpg') return 'image/jpeg';
    if (!type || type === 'application/octet-stream') {
      const types = TYPES[extension(file)];
      return types ? types[0] : type;
    }
    return type;
  }

  function validateFile(file) {
    if (!file || !file.size) return 'Please select a non-empty file.';
    if (file.size > MAX_BYTES) return 'The attachment must be 10 MB or smaller.';
    const ext = extension(file);
    if (!Object.hasOwn(TYPES, ext) || !TYPES[ext].includes(mimeType(file))) {
      return 'Only common image formats or PDF attachments are allowed.';
    }
    return null;
  }

  function filePath(employeeId, side, file) {
    return `${employeeId}/${side}.${extension(file)}`;
  }

  async function upload(client, employeeId, side, file) {
    const error = validateFile(file);
    if (error) return { data: null, error: { message: error } };
    const bucket = client.storage.from(BUCKET);
    const path = filePath(employeeId, side, file);
    const result = await bucket.upload(path, file, {
      contentType: mimeType(file),
      upsert: true,
      cacheControl: '3600'
    });
    if (result.error) return result;
    const currentPath = `${employeeId}/${side}.${extension(file)}`;
    const previousPaths = Object.keys(TYPES)
      .map(ext => `${employeeId}/${side}.${ext}`)
      .filter(path => path !== currentPath);
    const removed = await bucket.remove(previousPaths);
    if (removed.error) return { data: result.data, error: removed.error };
    return result;
  }

  async function list(client, employeeId) {
    return client.storage.from(BUCKET).list(String(employeeId), {
      limit: 2,
      sortBy: { column: 'name', order: 'asc' }
    });
  }

  async function view(client, employeeId) {
    const listed = await list(client, employeeId);
    if (listed.error) return { error: listed.error };
    const files = (listed.data || []).filter(item => FILE_PATTERN.test(item.name));
    if (!files.length) return [];
    const paths = files.map(item => `${employeeId}/${item.name}`);
    const signed = await client.storage.from(BUCKET).createSignedUrls(paths, 300);
    if (signed.error) return { error: signed.error };
    return signed.data.map(item => ({
      side: item.path.split('/').pop().split('.')[0],
      path: item.path,
      url: item.signedUrl,
      type: TYPES[item.path.toLowerCase().split('.').pop()][0]
    }));
  }

  return { validateFile, filePath, upload, list, view };
});
