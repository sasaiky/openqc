'use strict';

function createPhotoLibrary({ esc, imageSource, photosInDocument, zoom, confirmRemoval, cancelRemoval }) {
 const entries = [];
 const byData = new Map();
 let refreshOpenGallery;
 let generation = 0;

 async function importFiles(files) {
  const started = generation;
  const photos = [], failures = [];
  for (const file of files) {
   try {
    if (!['image/png','image/jpeg'].includes(file.type)) throw Error('请使用 JPG 或 PNG');
    const image = await createImageBitmap(file);
    image.close();
    const url = await new Promise((resolve, reject) => {
     const reader = new FileReader();
     reader.onload = () => resolve(reader.result);
     reader.onerror = reject;
     reader.readAsDataURL(file);
    });
    if (started !== generation) return { photos:[], failures:[] };
    const photo = { data:url.split(',')[1], name:file.name, caption:'' };
    let index = byData.get(photo.data);
    if (index === undefined) {
     index = entries.push(photo) - 1;
     byData.set(photo.data, index);
    }
    photos.push({ index, photo });
   } catch (error) {
    failures.push(file.name + '：' + (error.message || '无法读取图片'));
   }
  }
  refreshOpenGallery?.();
  return { photos, failures };
 }

 function open(onSelect) {
  const dialog = document.createElement('dialog');
  dialog.className = 'photo-library-dialog';
  dialog.setAttribute('aria-labelledby','photo-library-title');
  dialog.innerHTML = `
   <header class="photo-library-header">
    <h2 id="photo-library-title">临时图库</h2>
    <button type="button" class="catalog-action" data-gallery-import>导入图片</button>
    <button type="button" class="catalog-action" data-gallery-clear>清空图库</button>
    <button type="button" class="catalog-action" data-gallery-close>关闭</button>
    <input type="file" accept="image/jpeg,image/png" multiple hidden>
   </header>
   <div class="photo-library-grid" tabindex="0" aria-label="图片"></div>
   <footer class="photo-library-footer">
    <small data-gallery-status role="status">可将图片拖入图库</small>
    ${onSelect ? '<button type="button" class="catalog-action" data-gallery-confirm disabled>添加所选图片</button>' : ''}
   </footer>`;
  const grid = dialog.querySelector('.photo-library-grid');
  const input = dialog.querySelector('input');
  const status = dialog.querySelector('[data-gallery-status]');
  const importButton = dialog.querySelector('[data-gallery-import]');
  const clearButton = dialog.querySelector('[data-gallery-clear]');
  const confirm = dialog.querySelector('[data-gallery-confirm]');
  const selected = new Set();
  let importing = false;

  function showSelection() {
   clearButton.disabled = importing || !entries.length;
   if (!confirm) return;
   const position = new Map([...selected].map((index, order) => [index, order + 1]));
   for (const button of grid.querySelectorAll('[data-gallery-select]')) {
    const order = position.get(Number(button.dataset.gallerySelect));
    button.setAttribute('aria-pressed', String(Boolean(order)));
    button.querySelector('.photo-library-order').textContent = order ?? '';
   }
   confirm.disabled = importing || !selected.size;
   confirm.textContent = '添加所选图片' + (selected.size ? '（' + selected.size + '）' : '');
  }

  function render() {
   const top = grid.scrollTop;
   const usage = new Map();
   for (const photo of photosInDocument()) usage.set(photo.data, (usage.get(photo.data) || 0) + 1);
   grid.innerHTML = entries.map((photo, index) => {
    const name = esc(photo.name), count = usage.get(photo.data) || 0;
    const image = `<img src="${imageSource(photo)}" alt="${name}" loading="lazy" draggable="false">`;
    const thumbnail = onSelect
     ? `<button type="button" class="photo-library-thumb" data-gallery-select="${index}" aria-label="选取 ${name}">${image}<span class="photo-library-order" aria-hidden="true"></span></button>`
     : `<div class="photo-library-thumb">${image}</div>`;
    return `<figure class="photo-library-item">
     ${thumbnail}
     <button type="button" class="photo-library-zoom" aria-label="放大 ${name}">放大</button>
     <span class="photo-library-usage" title="当前报告中的使用次数">已用 ${count} 次</span>
     <figcaption title="${name}">${name}</figcaption>
    </figure>`;
   }).join('') || '<p class="photo-library-empty">拖入图片，或点击「导入图片」</p>';
   grid.scrollTop = top;
   showSelection();
  }

  async function addFiles(files) {
   if (!files.length || importing) return;
   const size = entries.length;
   importing = true;
   importButton.disabled = true;
   showSelection();
   status.textContent = '正在导入图片…';
   const { photos, failures } = await importFiles(files);
   if (!dialog.open) return;
   if (onSelect) for (const { index } of photos) selected.add(index);
   importing = false;
   importButton.disabled = false;
   if (entries.length > size) grid.scrollTop = grid.scrollHeight;
   status.textContent = failures.length ? failures.join('\n') : '可将图片拖入图库';
   showSelection();
  }

  importButton.onclick = () => input.click();
  clearButton.onclick = event => {
   if (!confirmRemoval(clearButton, '确认清空', event)) return;
   generation++;
   entries.length = 0;
   byData.clear();
   selected.clear();
   status.textContent = '可将图片拖入图库';
   render();
  };
  input.onchange = () => {
   const files = [...input.files];
   input.value = '';
   void addFiles(files);
  };
  dialog.querySelector('[data-gallery-close]').onclick = () => dialog.close();
  dialog.addEventListener('click', event => cancelRemoval(event.target.closest('button')));
  grid.onclick = event => {
   const choice = event.target.closest('[data-gallery-select]');
   if (choice) {
    const index = Number(choice.dataset.gallerySelect);
    if (!selected.delete(index)) selected.add(index);
    showSelection();
    return;
   }
   const zoomButton = event.target.closest('.photo-library-zoom');
   if (zoomButton) zoom(zoomButton, zoomButton.closest('figure').querySelector('img'));
  };
  if (confirm) confirm.onclick = () => {
   const photos = [...selected].map(index => entries[index]);
   dialog.close();
   onSelect(photos);
  };
  dialog.ondragover = event => {
   if (!event.dataTransfer.types.includes('Files')) return;
   event.preventDefault();
   event.stopPropagation();
   grid.classList.add('drop-ready');
  };
  dialog.ondragleave = event => {
   if (!dialog.contains(event.relatedTarget)) grid.classList.remove('drop-ready');
  };
  dialog.ondrop = event => {
   event.preventDefault();
   event.stopPropagation();
   grid.classList.remove('drop-ready');
   void addFiles([...event.dataTransfer.files]);
  };
  dialog.addEventListener('close', () => {
   cancelRemoval();
   if (refreshOpenGallery === render) refreshOpenGallery = undefined;
   dialog.remove();
  }, { once:true });
  document.body.append(dialog);
  refreshOpenGallery = render;
  render();
  dialog.showModal();
 }

 return { open, importFiles };
}
