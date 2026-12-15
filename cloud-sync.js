(() => {
  const KEY_URL = 'ec_cloud_api_url';
  let timer = null;
  let syncing = false;
  let hydrated = false;
  let localDirty = false;
  let pullTimer = null;

  const cfg = () => ({
    url: String(window.EVALUACAM_CONFIG?.apiUrl || localStorage.getItem(KEY_URL) || '').trim()
  });

  function isConfigured() {
    return /^https:\/\/script\.google\.com\/macros\/s\/.+\/exec$/.test(cfg().url);
  }

  function setStatus(message, type = '') {
    const el = document.querySelector('#cloudStatus');
    if (el) {
      el.textContent = message;
      el.dataset.type = type;
    }
    const pill = document.querySelector('#sidebarSyncText');
    if (pill) {
      pill.textContent = type === 'syncing' ? 'Sincronizando…' : type === 'warn' ? 'Pendiente' : 'Sincronizado';
    }
    document.body.dataset.cloudStatus = type || '';
  }

  async function request(action, payload = {}, { silentAuth = false } = {}) {
    const c = cfg();
    if (!isConfigured()) throw new Error('Falta configurar la URL /exec de Apps Script en google-config.js.');
    const idToken = await window.EvaluaCamAuth?.getIdToken?.({ silent: silentAuth });
    if (!idToken) throw new Error('Sesión institucional expirada. Renueve su acceso con Google.');
    const response = await fetch(c.url, {
      method: 'POST',
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, idToken, payload })
    });
    const text = await response.text();
    let data;
    try { data = JSON.parse(text); }
    catch { throw new Error('La API devolvió una respuesta no válida. Revise la implementación de Apps Script.'); }
    if (!data.ok) throw new Error(data.error || 'Operación rechazada por la API.');
    return data;
  }

  function localSnapshot() {
    return {
      courses: window.state?.courses || [],
      exams: window.state?.exams || [],
      settings: window.state?.settings || {}
    };
  }

  function mergeResults(remoteResults) {
    const localById = new Map((window.state.results || []).map(r => [String(r.id), r]));
    const merged = (remoteResults || []).map(remote => {
      const local = localById.get(String(remote.id));
      if (local?.nameImageDataUrl) window.EvaluaCamResultImages?.remember?.(remote.id, local.nameImageDataUrl);
      localById.delete(String(remote.id));
      return {
        ...local,
        ...remote,
        nameImageDataUrl: local?.cloudStatus !== 'saved' ? (local?.nameImageDataUrl || '') : ''
      };
    });
    for (const local of localById.values()) {
      if (local.cloudStatus !== 'saved') merged.push(local);
    }
    return merged.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  }

  function applyRemote(remote) {
    if (!window.state) return;
    const r = remote || {};
    if (Array.isArray(r.courses)) window.state.courses = r.courses;
    if (Array.isArray(r.exams)) window.state.exams = r.exams;
    if (Array.isArray(r.results)) window.state.results = mergeResults(r.results);
    if (r.settings && Object.keys(r.settings).length) {
      window.state.settings = { ...window.state.settings, ...r.settings };
    }
    window.saveLocalOnly?.();
    window.refreshCourseSelects?.();
    window.refreshExamSelects?.();
    window.renderCourses?.();
    window.renderStats?.();
    window.renderResults?.();
    window.renderSheet?.();
  }

  async function saveResult(result, imageDataUrl, nameImageDataUrl = '') {
    return request('saveResult', { result, imageDataUrl, nameImageDataUrl });
  }

  async function deleteResultsBatch(resultIds = []) {
    if (!isConfigured() || !resultIds.length) return { deleted: 0, failed: 0 };
    let deleted = 0, failed = 0;
    for (const id of resultIds) {
      try {
        await request('deleteResult', { resultId: id });
        deleted++;
      } catch (_) {
        failed++;
      }
    }
    return { deleted, failed };
  }

  async function pullInitialData({ mergeLocal = true, silent = false } = {}) {
    if (!isConfigured() || !window.state || !window.EvaluaCamAuth?.currentUser?.()) return false;
    // Evita sobrescribir cambios locales pendientes que aún no se envían a Google
    if (!mergeLocal && (syncing || localDirty || timer)) return false;

    if (!silent) setStatus('Sincronizando con Google Drive…', 'syncing');
    try {
      const d = await request('getInitialData', {}, { silentAuth: silent });
      const remote = d.data || {};
      const hasRemote = (remote.courses?.length || 0) + (remote.exams?.length || 0) + (remote.results?.length || 0) > 0;
      const hasLocal = (window.state.courses?.length || 0) + (window.state.exams?.length || 0) + (window.state.results?.length || 0) > 0;

      if (!hasRemote && hasLocal && mergeLocal) {
        await request('syncState', localSnapshot(), { silentAuth: silent });
        for (const result of (window.state.results || [])) {
          try { await saveResult(result, '', result.nameImageDataUrl || ''); } catch (_) {}
        }
        const fresh = await request('getInitialData', {}, { silentAuth: silent });
        applyRemote(fresh.data || {});
      } else {
        applyRemote(remote);
      }
      hydrated = true;
      localDirty = false;
      setStatus('Datos sincronizados con Google Drive.', 'ok');
      return true;
    } catch (e) {
      hydrated = true;
      setStatus('Sin conexión o sesión vencida: ' + e.message, 'warn');
      return false;
    }
  }

  async function syncState() {
    if (!isConfigured() || syncing || !window.state || !window.EvaluaCamAuth?.currentUser?.()) return;
    if (!hydrated) { await pullInitialData(); return; }
    syncing = true;
    setStatus('Guardando cambios en Google…', 'syncing');
    try {
      const d = await request('syncState', localSnapshot(), { silentAuth: true });
      for (const result of (window.state.results || []).filter(r => r.cloudStatus === 'pending')) {
        try {
          const saved = await saveResult(result, '', result.nameImageDataUrl || '');
          window.EvaluaCamResultImages?.remember?.(result.id, result.nameImageDataUrl || '');
          Object.assign(result, {
            captureUrl: result.captureUrl || saved.captureUrl || '',
            captureId: result.captureId || saved.captureId || '',
            nameImageUrl: result.nameImageUrl || saved.nameImageUrl || '',
            nameImageId: result.nameImageId || saved.nameImageId || '',
            nameImageDataUrl: '',
            cloudStatus: 'saved'
          });
        } catch (_) {
          result.cloudStatus = 'pending';
          break;
        }
      }
      localDirty = false;
      if (d.data) applyRemote(d.data);
      else window.saveLocalOnly?.();
      setStatus('Todos los cambios están guardados en Google Drive.', 'ok');
    } catch (e) {
      setStatus('Guardado localmente (pendiente de subir): ' + e.message, 'warn');
    } finally {
      syncing = false;
    }
  }

  function queueStateSync() {
    if (!isConfigured()) return;
    localDirty = true;
    if (!hydrated) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      syncState();
    }, 350);
  }

  function bindUI() {
    const url = document.querySelector('#cloudApiUrl');
    if (url) url.value = cfg().url;

    const testBtn = document.querySelector('#cloudTestBtn');
    if (testBtn) {
      testBtn.onclick = async () => {
        try {
          const d = await request('ping');
          setStatus('Conexión correcta: ' + (d.spreadsheetName || 'EvalúaCam'), 'ok');
          await pullInitialData({ mergeLocal: true });
        } catch (e) {
          setStatus('Error de conexión: ' + e.message, 'warn');
        }
      };
    }

    const syncNowBtn = document.querySelector('#syncNowBtn');
    if (syncNowBtn) {
      syncNowBtn.onclick = async () => {
        if (localDirty) await syncState();
        else await pullInitialData({ mergeLocal: false });
      };
    }

    if (!isConfigured()) setStatus('Falta configurar la URL /exec en google-config.js.', 'warn');
  }

  function startPeriodicPull() {
    clearInterval(pullTimer);
    pullTimer = setInterval(() => {
      if (document.visibilityState === 'visible' && window.EvaluaCamAuth?.currentUser?.() && !document.body.classList.contains('scan-live')) {
        pullInitialData({ mergeLocal: false, silent: true });
      }
    }, 45000);
  }

  window.addEventListener('focus', () => {
    if (hydrated && !document.body.classList.contains('scan-live')) {
      pullInitialData({ mergeLocal: false, silent: true });
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && hydrated && !document.body.classList.contains('scan-live')) {
      pullInitialData({ mergeLocal: false, silent: true });
    }
  });

  window.EvaluaCamCloud = {
    request,
    saveResult,
    deleteResultsBatch,
    syncState,
    queueStateSync,
    pullInitialData,
    isConfigured
  };

  window.addEventListener('DOMContentLoaded', () => {
    bindUI();
    startPeriodicPull();
  });
})();
