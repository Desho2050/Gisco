(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GatePassAttachments = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const BUCKET = 'gate-pass-attachments';
  const MAX_BYTES = 10 * 1024 * 1024;

  function validateFile(file) {
    if (!file || !file.size) return 'Please select a non-empty file.';
    if (file.size > MAX_BYTES) return 'The attachment must be 10 MB or smaller.';
    const name = String(file.name || '').toLowerCase();
    const isJpg = (file.type === 'image/jpeg' || file.type === 'image/jpg') && /\.jpe?g$/.test(name);
    const isPdf = file.type === 'application/pdf' && /\.pdf$/.test(name);
    if (!isJpg && !isPdf) return 'Only JPG or PDF attachments are allowed.';
    return null;
  }

  function extension(file) {
    return file.name.toLowerCase().endsWith('.pdf') ? 'pdf' : 'jpg';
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
      contentType: file.type === 'image/jpg' ? 'image/jpeg' : file.type,
      upsert: true,
      cacheControl: '3600'
    });
    if (result.error) return result;
    const previousPath = `${employeeId}/${side}.${extension(file) === 'pdf' ? 'jpg' : 'pdf'}`;
    const removed = await bucket.remove([previousPath]);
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
    const files = (listed.data || []).filter(item => /^(front|back)\.(jpg|pdf)$/.test(item.name));
    if (!files.length) return [];
    const paths = files.map(item => `${employeeId}/${item.name}`);
    const signed = await client.storage.from(BUCKET).createSignedUrls(paths, 300);
    if (signed.error) return { error: signed.error };
    return signed.data.map(item => ({
      side: item.path.split('/').pop().split('.')[0],
      path: item.path,
      url: item.signedUrl,
      type: item.path.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg'
    }));
  }

  return { validateFile, filePath, upload, list, view };
});
