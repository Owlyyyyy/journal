// Photos are redrawn before they are saved: smaller, the right way up, and
// without hidden data such as where they were taken.
window.shrinkPicture = async file => {
  if (file.type === 'image/gif') return file;
  const img = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const k = Math.min(1, 2000 / Math.max(img.width, img.height));
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  const out = await new Promise(r => c.toBlob(r, file.type, .88));
  return new File([out], file.name || 'picture', { type: out.type });
};
