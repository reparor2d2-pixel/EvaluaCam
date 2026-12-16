(() => {
  const THUMB_CACHE = 'evaluacam-name-thumbs-v1';
  const memory = new Map();
  const pending = new Map();
  let observer = null;

  function cacheKey(resultId) {
    return `https://evaluacam.local/name-thumb/${encodeURIComponent(String(resultId))}`;
  }

  async function saveToPersistentCache(resultId, dataUrl) {
    if (!('caches' in window) || !resultId || !dataUrl) return;
    try {
      const cache = await caches.open(THUMB_CACHE);
      await cache.put(cacheKey(resultId), new Response(dataUrl, { headers: { 'Content-Type': 'text/plain;charset=utf-8' } }));
    } catch (_) {}
  }

  async function readFromPersistentCache(resultId) {
    if (!('caches' in window) || !resultId) return '';
    try {
      const cache = await caches.open(THUMB_CACHE);
      const res = await cache.match(cacheKey(resultId));
      if (!res) return '';
      const text = await res.text();
      if (/^data:image\//.test(text)) {
        memory.set(String(resultId), text);
        return text;
      }
    } catch (_) {}
    return '';
  }

  async function deleteFromPersistentCache(resultId) {
    if (!('caches' in window) || !resultId) return;
    try {
      const cache = await caches.open(THUMB_CACHE);
      await cache.delete(cacheKey(resultId));
    } catch (_) {}
  }

  function remember(resultId, dataUrl) {
    if (resultId && /^data:image\//.test(String(dataUrl || ''))) {
      const id = String(resultId);
      const url = String(dataUrl);
      memory.set(id, url);
      saveToPersistentCache(id, url);
    }
  }

  function source(result) {
    if (!result) return '';
    return String(result.nameImageDataUrl || memory.get(String(result.id)) || '');
  }

  function forget(resultId) {
    const id = String(resultId || '');
    memory.delete(id);
    pending.delete(id);
    deleteFromPersistentCache(id);
  }

  async function ensure(result) {
    if (!result) return '';
    const ready = source(result);
    if (ready) return ready;

    const id = String(result.id);
    // 1. Revisar caché local persistente (carga instantánea < 5 ms sin ir a Apps Script)
    const cached = await readFromPersistentCache(id);
    if (cached) return cached;

    // 2. Si no está en caché local, pedir a Google Apps Script / Drive
    if (!result.nameImageId || !window.EvaluaCamCloud?.request) return '';
    if (pending.has(id)) return pending.get(id);

    const job = window.EvaluaCamCloud.request('getNameImage', { resultId: id }, { silentAuth: true })
      .then(d => {
        const url = String(d?.dataUrl || '');
        if (url) remember(id, url);
        return url;
      })
      .catch(() => '')
      .finally(() => pending.delete(id));

    pending.set(id, job);
    return job;
  }

  async function loadNode(img) {
    if (!img?.isConnected || img.dataset.loaded === '1' || img.dataset.loading === '1') return;
    const id = img.dataset.nameResultId;
    if (!id) return;
    const result = window.state?.results?.find(r => String(r.id) === String(id));
    if (!result) return;

    img.dataset.loading = '1';
    const src = await ensure(result);
    // Puede haber varios placeholders con el mismo id (tabla + detalle)
    const targets = [...document.querySelectorAll(`img[data-name-result-id="${CSS.escape(id)}"]`)];
    const placeholders = [...document.querySelectorAll(`[data-name-placeholder="${CSS.escape(id)}"]`)];

    if (src) {
      targets.forEach(node => {
        node.src = src;
        node.hidden = false;
        node.dataset.loaded = '1';
        delete node.dataset.loading;
      });
      placeholders.forEach(ph => { ph.hidden = true; });
    } else {
      placeholders.forEach(ph => {
        ph.textContent = result.nameImageUrl ? 'Ver nombre' : 'Sin imagen';
        ph.classList.add('unavailable');
      });
      delete img.dataset.loading;
    }
  }

  function hydrate(root = document) {
    const nodes = [...root.querySelectorAll('img[data-name-result-id]')];
    if (!nodes.length) return;

    // Cargar de inmediato si ya está en memoria o sin IntersectionObserver
    const toObserve = [];
    for (const img of nodes) {
      if (img.dataset.loaded === '1') continue;
      const id = img.dataset.nameResultId;
      if (id && memory.has(id)) {
        loadNode(img);
      } else {
        toObserve.push(img);
      }
    }

    if (!toObserve.length) return;
    if (!('IntersectionObserver' in window)) {
      toObserve.slice(0, 30).forEach(loadNode);
      return;
    }

    if (!observer) {
      observer = new IntersectionObserver(entries => {
        entries.forEach(entry => {
          if (!entry.isIntersecting) return;
          const target = entry.target;
          observer.unobserve(target);
          const id = target.dataset.observeNameId;
          if (!id) return;
          const img = document.querySelector(`img[data-name-result-id="${CSS.escape(id)}"]`);
          if (img) loadNode(img);
        });
      }, { rootMargin: '400px 0px' });
    }

    // IMPORTANTE: observar el elemento VISIBLE (placeholder o contenedor padre),
    // nunca el <img> con hidden (display:none), porque IntersectionObserver no dispara sobre display:none.
    toObserve.forEach(img => {
      if (img.dataset.observed === '1') return;
      img.dataset.observed = '1';
      const id = img.dataset.nameResultId;
      const host = img.previousElementSibling || img.parentElement;
      if (host) {
        host.dataset.observeNameId = id;
        observer.observe(host);
      } else {
        loadNode(img);
      }
    });
  }

  window.EvaluaCamResultImages = { remember, source, ensure, hydrate, forget };
})();
