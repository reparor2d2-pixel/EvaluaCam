(() => {
  const G = window.EvaluaCamGeometry;
  const OMR = window.EvaluaCamOMRCore;
  const LETTERS = G.LETTERS;
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const currentYear = new Date().getFullYear();

  let storageOwner = 'guest';
  const storageKey = k => (storageOwner === 'guest' ? k : `${k}_${storageOwner}`);
  const readStored = (k, fallback) => {
    try { return JSON.parse(localStorage.getItem(storageKey(k)) || fallback); }
    catch { return JSON.parse(fallback); }
  };

  const state = {
    courses: readStored('ec_courses', '[]'),
    exams: readStored('ec_exams', '[]'),
    results: readStored('ec_results', '[]'),
    settings: readStored('ec_settings', '{"minGrade":1,"maxGrade":7,"passGrade":4,"print":{}}'),
    currentKey: [],
    stream: null,
    deferredPrompt: null,
    selectedResultId: null,
    scanCopies: null,
    scanSessionCount: 0,
    // Estado del bucle rápido de escaneo
    autoScanTimer: null,
    autoScanBusy: false,
    scanBusySince: 0,
    autoScanLocked: false,
    autoScanStable: 0,
    autoScanLost: 0,
    autoScanLast: null,
    autoScanLastGood: null,
    scanStableSince: 0,
    scanStartedAt: 0,
    scanPaused: false,
    awaitingNextSheet: false,
    nextSheetLostFrames: 0,
    scanProbeCanvas: null,
    lastScanCaptureDataUrl: '',
    lastStudentNameCropDataUrl: '',
    lastReadDiagnostics: null
  };
  window.state = state;

  const feedbackCaptureCache = new Map();
  const feedbackCapturePending = new Map();
  const titles = {
    dashboard: ['Inicio', 'Siga los 4 pasos simples para evaluar a su curso.'],
    exam: ['Paso 1 · Pruebas y clave', 'Cree su evaluación y marque las respuestas correctas.'],
    sheet: ['Paso 2 · Imprimir hojas', 'Imprima o descargue sus hojas de respuesta listas para escanear.'],
    scan: ['Paso 3 · Corregir con cámara', 'Apunte a cada hoja para corregir en segundos.'],
    results: ['Paso 4 · Notas y resultados', 'Revise notas, retroalimentación y exporte a Excel.'],
    courses: ['Mis cursos', 'Organice sus evaluaciones por curso y año escolar.'],
    settings: ['Ajustes', 'Escala de notas, sincronización y administración.']
  };

  const esc = v => String(v ?? '').replace(/[&<>'"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c]));

  let toastTimer = null;
  function toast(msg) {
    const t = $('#toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2500);
  }

  // Sonido suave de confirmación (Web Audio API, sin archivos externos)
  let audioCtx = null;
  function playScanChime(ok = true) {
    if ($('#scanSoundEnabled')?.checked === false) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(ok ? 880 : 420, now);
      if (ok) osc.frequency.exponentialRampToValueAtTime(1320, now + 0.09);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.14, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.17);
    } catch (_) {}
  }

  // ---------- Almacenamiento local y cambio de usuario ----------
  function saveLocalOnly() {
    const resultsForStorage = state.results.map(r => {
      const copy = { ...r };
      if (copy.cloudStatus === 'saved' && copy.nameImageDataUrl) {
        window.EvaluaCamResultImages?.remember?.(copy.id, copy.nameImageDataUrl);
        delete copy.nameImageDataUrl;
      }
      return copy;
    });
    localStorage.setItem(storageKey('ec_courses'), JSON.stringify(state.courses));
    localStorage.setItem(storageKey('ec_exams'), JSON.stringify(state.exams));
    localStorage.setItem(storageKey('ec_results'), JSON.stringify(resultsForStorage));
    localStorage.setItem(storageKey('ec_settings'), JSON.stringify(state.settings));
  }
  window.saveLocalOnly = saveLocalOnly;

  function save() {
    saveLocalOnly();
    window.EvaluaCamCloud?.queueStateSync?.();
  }

  window.switchEvaluaCamUser = function (uid) {
    storageOwner = uid || 'guest';
    state.courses = readStored('ec_courses', '[]');
    state.exams = readStored('ec_exams', '[]');
    state.results = readStored('ec_results', '[]');
    state.settings = readStored('ec_settings', '{"minGrade":1,"maxGrade":7,"passGrade":4,"print":{}}');
    migrateData();
    refreshCourseSelects();
    refreshExamSelects();
    renderCourses();
    renderStats();
    renderResults();
    renderSheet();
    loadSettingsUI();
  };

  function migrateData() {
    let changed = false;
    state.exams.forEach(exam => {
      if (!exam.courseId) {
        const name = (exam.course || 'Sin curso').trim() || 'Sin curso';
        let course = state.courses.find(c => c.name.toLowerCase() === name.toLowerCase());
        if (!course) {
          course = { id: crypto.randomUUID(), name, year: new Date(exam.created || Date.now()).getFullYear() || currentYear, created: new Date().toISOString() };
          state.courses.push(course);
        }
        exam.courseId = course.id;
        exam.course = course.name;
        changed = true;
      }
    });
    state.results.forEach(r => {
      const e = state.exams.find(x => x.id === r.examId);
      if (e && !r.courseId) { r.courseId = e.courseId; changed = true; }
    });
    const print = state.settings.print || (state.settings.print = {});
    if (![1, 2, 3, 4].includes(+print.copies)) { print.copies = 3; changed = true; }
    if (![1, 2].includes(+print.feedbackLayout)) { print.feedbackLayout = 2; changed = true; }
    if (changed) saveLocalOnly();
  }

  // ---------- Navegación ----------
  function closeMenu() {
    $('.sidebar')?.classList.remove('open');
    document.body.classList.remove('menu-open');
    $('#menuBtn')?.setAttribute('aria-expanded', 'false');
  }

  function toggleMenu() {
    const open = !$('.sidebar')?.classList.contains('open');
    $('.sidebar')?.classList.toggle('open', open);
    document.body.classList.toggle('menu-open', open);
    $('#menuBtn')?.setAttribute('aria-expanded', String(open));
  }

  function go(view) {
    if (!titles[view]) view = 'dashboard';
    if (view !== 'scan' && state.stream) stopCamera(false);
    $$('.view').forEach(v => v.classList.toggle('active', v.id === view));
    $$('.nav-item, .tab-item').forEach(b => b.classList.toggle('active', b.dataset.view === view));
    $('#viewTitle').textContent = titles[view][0];
    $('#viewSubtitle').textContent = titles[view][1];
    closeMenu();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (view === 'courses') renderCourses();
    if (view === 'sheet') renderSheet();
    if (view === 'scan') prepareScanScreen();
    if (view === 'results') renderResults();
    if (view === 'dashboard') renderStats();
    if (view === 'settings') loadSettingsUI();
  }

  $$('.nav-item, .tab-item').forEach(b => b.addEventListener('click', () => go(b.dataset.view)));
  $$('[data-go]').forEach(b => b.addEventListener('click', () => go(b.dataset.go)));
  $('#menuBtn')?.addEventListener('click', toggleMenu);
  $('#menuBackdrop')?.addEventListener('click', closeMenu);
  window.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });

  // ---------- Cursos ----------
  function courseName(id) {
    return state.courses.find(c => c.id === id)?.name || 'Sin curso';
  }

  function refreshCourseSelects() {
    const sorted = state.courses.slice().sort((a, b) => b.year - a.year || a.name.localeCompare(b.name, 'es'));
    const options = sorted.length
      ? sorted.map(c => `<option value="${c.id}">${esc(c.name)} · ${c.year}</option>`).join('')
      : '<option value="">Cree su primer curso con "+ Curso"</option>';

    const examSel = $('#examCourseSelect');
    const prevExamCourse = examSel?.value || '';
    if (examSel) {
      examSel.innerHTML = options;
      if (sorted.some(c => c.id === prevExamCourse)) examSel.value = prevExamCourse;
    }

    const resSel = $('#resultsCourseFilter');
    const prevResCourse = resSel?.value || '';
    if (resSel) {
      resSel.innerHTML = '<option value="">Todos los cursos</option>' + (sorted.length ? options : '');
      if ([...resSel.options].some(o => o.value === prevResCourse)) resSel.value = prevResCourse;
    }
  }
  window.refreshCourseSelects = refreshCourseSelects;

  function createCourse(rawName, rawYear = currentYear) {
    const name = String(rawName || '').trim();
    const year = +rawYear || currentYear;
    if (!name) { toast('Escriba el nombre del curso.'); return null; }
    const existing = state.courses.find(c => c.name.toLowerCase() === name.toLowerCase() && +c.year === year);
    if (existing) { toast('Ese curso ya existe para ese año.'); return existing; }
    const now = new Date().toISOString();
    const course = { id: crypto.randomUUID(), name, year, created: now, updatedAt: now, revision: 1 };
    state.courses.push(course);
    save();
    refreshCourseSelects();
    renderCourses();
    renderStats();
    toast(`Curso "${name}" creado.`);
    return course;
  }

  $('#courseYear').value = currentYear;
  $('#saveCourseBtn').onclick = () => {
    const c = createCourse($('#courseName').value, $('#courseYear').value);
    if (c) $('#courseName').value = '';
  };

  // Creación rápida de curso desde Paso 1 (Pruebas)
  $('#quickAddCourseBtn').onclick = () => {
    $('#quickCourseBox').classList.toggle('hidden');
    if (!$('#quickCourseBox').classList.contains('hidden')) $('#quickCourseName').focus();
  };
  $('#quickCourseCancelBtn').onclick = () => {
    $('#quickCourseBox').classList.add('hidden');
    $('#quickCourseName').value = '';
  };
  $('#quickCourseSaveBtn').onclick = () => {
    const c = createCourse($('#quickCourseName').value, currentYear);
    if (c) {
      $('#examCourseSelect').value = c.id;
      $('#quickCourseName').value = '';
      $('#quickCourseBox').classList.add('hidden');
    }
  };

  function renderCourses() {
    const box = $('#coursesList');
    if (!box) return;
    if (!state.courses.length) {
      box.innerHTML = '<div class="empty-state">Aún no hay cursos creados. Cree uno para empezar.</div>';
      return;
    }
    box.innerHTML = state.courses
      .slice()
      .sort((a, b) => b.year - a.year || a.name.localeCompare(b.name, 'es'))
      .map(c => {
        const exams = state.exams.filter(e => e.courseId === c.id);
        const results = state.results.filter(r => r.courseId === c.id);
        return `
          <article class="course-card">
            <div>
              <span class="course-year">${c.year}</span>
              <h3>${esc(c.name)}</h3>
              <p>${exams.length} prueba(s) · ${results.length} nota(s)</p>
            </div>
            <div class="course-exams">
              ${exams.length
                ? exams.map(e => `<button class="exam-chip" type="button" data-course-exam="${e.id}">${esc(e.name)} (${state.results.filter(r => r.examId === e.id).length})</button>`).join('')
                : '<span class="muted">Sin pruebas todavía.</span>'}
            </div>
            <button class="btn ghost compact" style="color:var(--danger);align-self:flex-start;" type="button" data-delete-course="${c.id}">Eliminar curso</button>
          </article>`;
      }).join('');

    $$('[data-course-exam]').forEach(b => b.onclick = () => {
      const ex = state.exams.find(e => e.id === b.dataset.courseExam);
      go('results');
      $('#resultsCourseFilter').value = ex?.courseId || '';
      refreshResultsExamFilter(ex?.id);
      renderResults();
    });
    $$('[data-delete-course]').forEach(b => b.onclick = () => requestDeleteCourse(b.dataset.deleteCourse));
  }
  window.renderCourses = renderCourses;

  async function requestDeleteCourse(id) {
    const course = state.courses.find(c => c.id === id);
    if (!course) return;
    const exams = state.exams.filter(e => e.courseId === id);
    const results = state.results.filter(r => r.courseId === id);
    const dialog = document.createElement('div');
    dialog.className = 'pin-dialog';
    dialog.innerHTML = `
      <div class="pin-dialog-card">
        <h3>Eliminar ${esc(course.name)}</h3>
        <p>Se eliminarán ${exams.length} prueba(s) y ${results.length} calificación(es). Esta acción no se puede deshacer.</p>
        <label class="field"><span>Escriba el nombre exacto del curso</span><input id="confirmCourseName" type="text" autocomplete="off"></label>
        <label class="field"><span>PIN de seguridad</span><input id="confirmDeletePin" type="password" inputmode="numeric" maxlength="8"></label>
        <div class="actions">
          <button id="cancelDeleteCourse" class="btn secondary compact" type="button">Cancelar</button>
          <button id="confirmDeleteCourse" class="btn danger compact" type="button">Eliminar definitivamente</button>
        </div>
      </div>`;
    document.body.appendChild(dialog);
    dialog.querySelector('#cancelDeleteCourse').onclick = () => dialog.remove();
    dialog.querySelector('#confirmDeleteCourse').onclick = async () => {
      const name = dialog.querySelector('#confirmCourseName').value.trim();
      const pin = dialog.querySelector('#confirmDeletePin').value;
      const expected = localStorage.getItem('ec_admin_delete_pin') || '1234';
      if (name !== course.name) return toast('El nombre del curso no coincide.');
      if (pin !== expected) return toast('PIN incorrecto.');
      state.results = state.results.filter(r => r.courseId !== id);
      state.exams = state.exams.filter(e => e.courseId !== id);
      state.courses = state.courses.filter(c => c.id !== id);
      save();
      dialog.remove();
      refreshCourseSelects();
      refreshExamSelects();
      renderCourses();
      renderStats();
      try { await window.EvaluaCamCloud?.request?.('deleteCourse', { courseId: id, pin }); }
      catch (_) { toast('Eliminado localmente; revise la sincronización con Google.'); }
    };
  }

  // ---------- Paso 1: Crear Prueba y Clave Automática ----------
  for (let i = 5; i <= 100; i += 5) {
    $('#questionCount').insertAdjacentHTML('beforeend', `<option value="${i}" ${i === 20 ? 'selected' : ''}>${i} preguntas</option>`);
  }

  function updateKeyProgress() {
    const filled = state.currentKey.filter(Boolean).length;
    const total = state.currentKey.length;
    const el = $('#keyProgressText');
    if (el) el.textContent = filled === total && total > 0
      ? `✓ Clave completa (${filled} de ${total} preguntas).`
      : `Completadas: ${filled} de ${total} preguntas.`;
  }

  function buildAnswerKeyGrid(preserve = true) {
    const n = +$('#questionCount').value || 20;
    const o = +$('#optionCount').value || 4;
    const prev = preserve ? state.currentKey.slice() : [];
    state.currentKey = Array.from({ length: n }, (_, i) => (prev[i] && LETTERS.slice(0, o).includes(prev[i]) ? prev[i] : ''));

    const box = $('#answerKey');
    box.innerHTML = '';
    for (let i = 0; i < n; i++) {
      const row = document.createElement('div');
      row.className = 'answer-row' + (state.currentKey[i] ? ' filled' : '');
      row.innerHTML = `<strong>${i + 1}.</strong>` + LETTERS.slice(0, o).map(l => `
        <label class="bubble-choice">
          <input type="radio" name="q${i}" value="${l}" ${state.currentKey[i] === l ? 'checked' : ''}>
          <span>${l}</span>
        </label>`).join('');
      row.onchange = e => {
        state.currentKey[i] = e.target.value;
        row.classList.add('filled');
        updateKeyProgress();
      };
      box.appendChild(row);
    }
    updateKeyProgress();
  }

  $('#questionCount').onchange = () => buildAnswerKeyGrid(true);
  $('#optionCount').onchange = () => buildAnswerKeyGrid(true);
  $('#clearKeyBtn').onclick = () => buildAnswerKeyGrid(false);
  buildAnswerKeyGrid(false);

  $('#saveExamBtn').onclick = () => {
    const name = $('#examName').value.trim();
    const courseId = $('#examCourseSelect').value;
    if (!courseId) return toast('Primero cree o seleccione un curso.');
    if (!name) return toast('Escriba el nombre de la prueba.');
    if (!state.currentKey.length || state.currentKey.some(x => !x)) {
      const firstEmpty = state.currentKey.findIndex(x => !x) + 1;
      return toast(`Falta marcar la respuesta correcta de la pregunta ${firstEmpty}.`);
    }
    const now = new Date().toISOString();
    const exam = {
      id: crypto.randomUUID(),
      name,
      courseId,
      course: courseName(courseId),
      subject: $('#examSubject').value.trim(),
      version: $('#examVersion').value || 'A',
      studentIdMode: $('#studentIdMode').value || 'name',
      questions: +$('#questionCount').value,
      options: +$('#optionCount').value,
      threshold: Math.max(1, Math.min(100, +$('#passThreshold').value || 60)),
      key: [...state.currentKey],
      created: now,
      updatedAt: now,
      revision: 1,
      code: String(Math.floor(1000 + Math.random() * 9000))
    };
    state.exams.unshift(exam);
    save();
    refreshExamSelects(exam.id);
    renderStats();
    $('#examName').value = '';
    buildAnswerKeyGrid(false);
    toast('Prueba guardada. Ahora puede imprimir sus hojas.');
    go('sheet');
  };

  function rememberedScanExam() { return localStorage.getItem(storageKey('ec_scan_exam')) || ''; }
  function rememberScanExam(id) {
    if (id) localStorage.setItem(storageKey('ec_scan_exam'), String(id));
    else localStorage.removeItem(storageKey('ec_scan_exam'));
  }

  function refreshExamSelects(forceSelectId = '') {
    const sheetCurrent = forceSelectId || $('#sheetExamSelect')?.value || '';
    const scanCurrent = forceSelectId || $('#scanExamSelect')?.value || rememberedScanExam();
    const html = state.exams.length
      ? state.exams.map(e => `<option value="${e.id}">${esc(courseName(e.courseId))} · ${esc(e.name)} (${e.questions} preg.)</option>`).join('')
      : '<option value="">Aún no hay pruebas creadas</option>';

    if ($('#sheetExamSelect')) {
      $('#sheetExamSelect').innerHTML = html;
      if (state.exams.some(e => e.id === sheetCurrent)) $('#sheetExamSelect').value = sheetCurrent;
      else if (state.exams[0]) $('#sheetExamSelect').value = state.exams[0].id;
    }
    if ($('#scanExamSelect')) {
      $('#scanExamSelect').innerHTML = html;
      if (state.exams.some(e => e.id === scanCurrent)) $('#scanExamSelect').value = scanCurrent;
      else if (state.exams[0]) $('#scanExamSelect').value = state.exams[0].id;
      rememberScanExam($('#scanExamSelect').value);
    }
    refreshResultsExamFilter();
  }
  window.refreshExamSelects = refreshExamSelects;

  // ---------- Paso 2: Hojas de Respuesta e Impresión ----------
  const printProfiles = {
    auto: { black: 125, contrast: 130, sharp: 125, stroke: 145, size: 124, marker: 145 },
    laser: { black: 118, contrast: 122, sharp: 120, stroke: 138, size: 122, marker: 140 },
    ink: { black: 128, contrast: 134, sharp: 128, stroke: 148, size: 124, marker: 148 },
    copy: { black: 135, contrast: 145, sharp: 135, stroke: 155, size: 126, marker: 155 },
    max: { black: 138, contrast: 148, sharp: 150, stroke: 160, size: 128, marker: 160 }
  };

  function optimizerValues() {
    return {
      black: +($('#blackLevel')?.value || 125),
      contrast: +($('#contrast')?.value || 130),
      sharp: +($('#sharpness')?.value || 125),
      stroke: +($('#bubbleStroke')?.value || 145),
      size: +($('#bubbleSize')?.value || 124),
      marker: +($('#markerDarkness')?.value || 145),
      text: +(state.settings.print?.text || 140)
    };
  }

  function applyProfile(name) {
    const p = printProfiles[name] || printProfiles.auto;
    if ($('#blackLevel')) $('#blackLevel').value = p.black;
    if ($('#contrast')) $('#contrast').value = p.contrast;
    if ($('#sharpness')) $('#sharpness').value = p.sharp;
    if ($('#bubbleStroke')) $('#bubbleStroke').value = p.stroke;
    if ($('#bubbleSize')) $('#bubbleSize').value = p.size;
    if ($('#markerDarkness')) $('#markerDarkness').value = p.marker;
    updateOptimizerOutputs();
    renderSheet();
  }

  function updateOptimizerOutputs() {
    const v = optimizerValues();
    [['blackLevelOut', v.black], ['contrastOut', v.contrast], ['sharpnessOut', v.sharp], ['bubbleStrokeOut', v.stroke], ['bubbleSizeOut', v.size], ['markerDarknessOut', v.marker]]
      .forEach(([id, val]) => { const el = $('#' + id); if (el) el.textContent = val + '%'; });
  }

  function selectedSheetExam() {
    const id = $('#sheetExamSelect')?.value;
    return state.exams.find(x => x.id === id) || state.exams[0] || null;
  }

  function renderSheet() {
    const host = $('#sheetCanvasPreview');
    if (!host) return;
    const exam = selectedSheetExam();
    if (!exam) {
      host.innerHTML = '<div class="empty-state">Cree una prueba en el Paso 1 para ver y imprimir la hoja de respuestas.</div>';
      return;
    }
    const copies = +($('#copiesPerPage')?.value || 3);
    const canvas = G.createLetterSheetCanvas(exam, copies, 1275, optimizerValues());
    canvas.className = 'sheet-page-preview-canvas';
    canvas.setAttribute('aria-label', `Vista previa de ${copies} hojas por página Carta`);
    host.innerHTML = '';
    host.appendChild(canvas);

    const layout = G.answerGridForQuestions(exam.questions, copies);
    const notice = $('#sheetLayoutNotice');
    if (notice) {
      const warn = copies === 4 && exam.questions > 20 ? ' · Aviso: para más de 20 preguntas recomendamos 1, 2 o 3 hojas por página.' : '';
      notice.textContent = `${exam.name} · ${copies} hoja(s) por página Carta · ${layout.cols} columna(s) × ${layout.rows} fila(s). Compatible con EvalúaCam 1 y 2.${warn}`;
    }
  }
  window.renderSheet = renderSheet;

  $('#sheetExamSelect').onchange = renderSheet;
  $('#copiesPerPage').onchange = () => {
    state.settings.print = { ...(state.settings.print || {}), copies: +$('#copiesPerPage').value || 3 };
    saveLocalOnly();
    renderSheet();
  };
  $('#printPreset').onchange = e => { if (e.target.value !== 'custom') applyProfile(e.target.value); };
  $('#autoOptimizeBtn').onclick = () => { applyProfile('auto'); $('#printPreset').value = 'auto'; toast('Ajustes de impresión restaurados.'); };
  ['blackLevel', 'contrast', 'sharpness', 'bubbleStroke', 'bubbleSize', 'markerDarkness'].forEach(id => {
    $('#' + id)?.addEventListener('input', () => {
      $('#printPreset').value = 'custom';
      updateOptimizerOutputs();
      renderSheet();
    });
  });

  function setSheetPageStyle(copies) {
    let style = $('#sheetPageStyle');
    if (!style) { style = document.createElement('style'); style.id = 'sheetPageStyle'; document.head.appendChild(style); }
    const landscape = +copies === 2;
    style.textContent = `@page { size: Letter ${landscape ? 'landscape' : 'portrait'}; margin: 0; }`;
    document.body.style.setProperty('--sheet-page-w', landscape ? '279.4mm' : '215.9mm');
    document.body.style.setProperty('--sheet-page-h', landscape ? '215.9mm' : '279.4mm');
  }

  $('#printSheetBtn').onclick = () => {
    const exam = selectedSheetExam();
    if (!exam) return toast('Primero seleccione o cree una prueba.');
    const copies = +$('#copiesPerPage').value || 3;
    const pages = $('#printPages');
    pages.innerHTML = '';
    const canvas = G.createLetterSheetCanvas(exam, copies, 2550, optimizerValues());
    const img = document.createElement('img');
    img.className = 'canonical-print-image';
    img.alt = 'Hoja de respuestas lista para imprimir';
    img.src = canvas.toDataURL('image/png');
    const page = document.createElement('div');
    page.className = 'print-page canonical-page';
    page.appendChild(img);
    pages.appendChild(page);
    setSheetPageStyle(copies);
    document.body.classList.add('printing-sheets');
    requestAnimationFrame(() => setTimeout(() => window.print(), 60));
  };

  $('#downloadSheetImageBtn').onclick = () => {
    const exam = selectedSheetExam();
    if (!exam) return toast('Primero seleccione o cree una prueba.');
    const copies = +$('#copiesPerPage').value || 3;
    const canvas = G.createLetterSheetCanvas(exam, copies, 2550, optimizerValues());
    canvas.toBlob(blob => {
      if (!blob) return toast('No fue posible generar la imagen.');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `hoja_${exam.name.replace(/[^a-z0-9áéíóúñ]+/gi, '_')}_${copies}xCarta.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      toast('Imagen PNG lista para imprimir.');
    }, 'image/png');
  };

  window.addEventListener('afterprint', () => {
    document.body.classList.remove('printing-sheets', 'printing-feedback');
    $('#feedbackPrintPages')?.replaceChildren();
    $('#sheetPageStyle')?.remove();
    $('#feedbackPageStyle')?.remove();
  });

  // ---------- Paso 3: Escáner Rápido con Web Worker ----------
  let omrWorker = null;
  let workerBusy = false;
  let workerReqId = 0;

  function initOmrWorker() {
    if (omrWorker || typeof Worker === 'undefined') return;
    try {
      omrWorker = new Worker('./omr-worker.js?v=6.0.6');
      omrWorker.onerror = () => { omrWorker = null; };
    } catch (_) {
      omrWorker = null;
    }
  }
  initOmrWorker();

  function detectInWorkerOrMain(rgbaData, width, height, options) {
    if (omrWorker && !workerBusy) {
      return new Promise(resolve => {
        workerBusy = true;
        const reqId = ++workerReqId;
        const onMsg = ev => {
          if (ev.data?.id !== reqId) return;
          omrWorker.removeEventListener('message', onMsg);
          workerBusy = false;
          resolve(ev.data.ok ? ev.data.result : null);
        };
        omrWorker.addEventListener('message', onMsg);
        const copy = new Uint8ClampedArray(rgbaData);
        omrWorker.postMessage({ id: reqId, type: 'detect', buffer: copy.buffer, width, height, options }, [copy.buffer]);
      });
    }
    return Promise.resolve(OMR.detectSheetFromImageData(rgbaData, width, height, options));
  }

  function activeScanExam() {
    const id = $('#scanExamSelect')?.value;
    return state.exams.find(x => x.id === id) || state.exams[0] || null;
  }

  function currentScanCopies() {
    const raw = Number(state.scanCopies ?? state.settings.scanCopies ?? 0);
    return [0, 1, 2, 3, 4].includes(raw) ? raw : 0;
  }

  function batchScanEnabled() { return $('#batchScanMode')?.checked !== false; }

  function setScanGuide(status, message) {
    const pill = $('#scanGuidePill');
    const label = $('#scanGuideLabel');
    const livePill = $('#scanLivePill');
    if (pill) {
      pill.classList.remove('scan-searching', 'scan-adjust', 'scan-ready', 'scan-capturing');
      pill.classList.add('scan-' + status);
    }
    if (label) label.textContent = message;
    if (livePill) {
      livePill.classList.toggle('is-ready', status === 'ready');
      livePill.classList.toggle('is-capturing', status === 'capturing');
      const sp = livePill.querySelector('span');
      if (sp) sp.textContent = status === 'ready' ? 'Lista' : status === 'capturing' ? 'Leyendo…' : 'Buscando';
    }
  }

  function resizeScanOverlay() {
    const stage = $('#cameraStage'), overlay = $('#scanOverlay');
    if (!stage || !overlay) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, stage.clientWidth), h = Math.max(1, stage.clientHeight);
    if (overlay.width !== Math.round(w * dpr) || overlay.height !== Math.round(h * dpr)) {
      overlay.width = Math.round(w * dpr);
      overlay.height = Math.round(h * dpr);
    }
  }

  function clearScanOverlay() {
    const overlay = $('#scanOverlay');
    if (!overlay) return;
    resizeScanOverlay();
    overlay.getContext('2d').clearRect(0, 0, overlay.width, overlay.height);
  }

  function videoNormalizedToStage(point) {
    const stage = $('#cameraStage'), video = $('#video');
    if (!stage || !video?.videoWidth) return null;
    const sw = stage.clientWidth, sh = stage.clientHeight;
    const vw = video.videoWidth, vh = video.videoHeight;
    const scale = Math.max(sw / vw, sh / vh);
    const ox = (sw - vw * scale) / 2, oy = (sh - vh * scale) / 2;
    return { x: ox + point.x * vw * scale, y: oy + point.y * vh * scale };
  }

  function drawScanOverlay(detection) {
    const overlay = $('#scanOverlay');
    if (!overlay) return;
    resizeScanOverlay();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const ctx = overlay.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!detection?.corners?.length) return;

    const corners = detection.corners.map(videoNormalizedToStage);
    if (corners.some(p => !p)) return;
    const ready = detection.captureReady;
    const color = ready ? '#22c55e' : '#f59e0b';

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.fillStyle = ready ? 'rgba(34, 197, 94, 0.14)' : 'rgba(245, 158, 11, 0.10)';
    ctx.beginPath();
    corners.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    ctx.stroke();

    (detection.markers || []).filter(Boolean).forEach(p => {
      const q = videoNormalizedToStage(p);
      if (!q) return;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(q.x, q.y, 7, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  function prepareScanScreen() {
    const select = $('#scanTemplateCopies');
    const examSelect = $('#scanExamSelect');
    const remembered = rememberedScanExam();
    if (examSelect && state.exams.some(e => e.id === remembered)) examSelect.value = remembered;
    if (select) {
      const wanted = String(currentScanCopies());
      select.value = [...select.options].some(o => o.value === wanted) ? wanted : '0';
      state.scanCopies = Number(select.value);
    }
    const ex = activeScanExam();
    if ($('#scanLiveExamName')) $('#scanLiveExamName').textContent = ex ? ex.name : 'Escáner Rápido';
    if ($('#scanLiveCounter')) $('#scanLiveCounter').textContent = `${state.scanSessionCount} hoja(s) en esta sesión`;
  }

  function drawVideoFrame(video, canvas, targetLong = 640) {
    if (!video?.videoWidth || !video?.videoHeight) return false;
    const vw = video.videoWidth, vh = video.videoHeight;
    const scale = Math.min(1, targetLong / Math.max(vw, vh));
    canvas.width = Math.max(280, Math.round(vw * scale));
    canvas.height = Math.max(200, Math.round(vh * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(video, 0, 0, vw, vh, 0, 0, canvas.width, canvas.height);
    return true;
  }

  function resetAutoScan() {
    state.autoScanLocked = false;
    state.autoScanStable = 0;
    state.autoScanLost = 0;
    state.autoScanLast = null;
    state.autoScanBusy = false;
    state.scanBusySince = 0;
    state.autoScanLastGood = null;
    state.scanStableSince = 0;
    clearScanOverlay();
  }

  function stopCamera(showMessage = false) {
    if (state.autoScanTimer) { clearTimeout(state.autoScanTimer); state.autoScanTimer = null; }
    if (state.stream) { state.stream.getTracks().forEach(t => t.stop()); state.stream = null; }
    state.scanPaused = false;
    state.awaitingNextSheet = false;
    state.nextSheetLostFrames = 0;
    resetAutoScan();
    document.body.classList.remove('scan-live');
    $('#cameraStage')?.classList.remove('is-live');
    $('.scan-live-toolbar')?.setAttribute('aria-hidden', 'true');
    $('.scan-hud-bottom')?.setAttribute('aria-hidden', 'true');
    if ($('#video')) $('#video').srcObject = null;
    $('#cameraPlaceholder')?.classList.remove('hidden');
    if ($('#captureBtn')) $('#captureBtn').disabled = true;
    if (showMessage) toast('Cámara cerrada.');
  }

  function scheduleAutoScan(delay = 75) {
    if (state.autoScanTimer) clearTimeout(state.autoScanTimer);
    if (state.stream) state.autoScanTimer = setTimeout(autoScanStep, delay);
  }

  async function autoScanStep() {
    const video = $('#video');
    if (!state.stream || !video?.videoWidth) return;
    if (state.autoScanBusy) { scheduleAutoScan(70); return; }

    const probe = state.scanProbeCanvas || (state.scanProbeCanvas = document.createElement('canvas'));
    // 760px en preview: excelente precisión en las 6 esquinas manteniendo alta velocidad en Worker
    if (!drawVideoFrame(video, probe, 760)) { scheduleAutoScan(120); return; }

    const pctx = probe.getContext('2d', { willReadFrequently: true });
    const img = pctx.getImageData(0, 0, probe.width, probe.height);
    const exam = activeScanExam();
    const d = await detectInWorkerOrMain(img.data, probe.width, probe.height, {
      scanCopies: currentScanCopies(),
      timingPattern: G.timingPatternForExam(exam)
    });

    if (!state.stream) return;
    if (!d) { scheduleAutoScan(90); return; }
    d.timestamp = Date.now();
    drawScanOverlay(d.ok ? d : null);

    if (state.scanPaused) { scheduleAutoScan(100); return; }

    if (state.awaitingNextSheet) {
      if (!d.ok) {
        state.nextSheetLostFrames = (state.nextSheetLostFrames || 0) + 1;
        if (state.nextSheetLostFrames >= 3) {
          state.awaitingNextSheet = false;
          state.nextSheetLostFrames = 0;
          state.autoScanLocked = false;
          state.autoScanStable = 0;
          state.scanStableSince = 0;
          state.autoScanLast = null;
          setScanGuide('searching', 'Lista para la siguiente hoja');
          if ($('#captureBtn')) $('#captureBtn').disabled = false;
        }
      } else {
        state.nextSheetLostFrames = 0;
        setScanGuide('ready', '✓ Guardada. Retire la hoja para seguir…');
      }
      scheduleAutoScan(90);
      return;
    }

    if (!d.ok) {
      state.autoScanStable = 0;
      state.scanStableSince = 0;
      state.autoScanLast = null;
      state.autoScanLost++;
      const msg = !d.frameQuality.lightOk ? 'Falta luz: ilumine un poco más la hoja'
        : !d.frameQuality.contrastOk ? 'Ponga la hoja sobre una mesa con contraste'
        : d.candidateCount ? 'Muestre las 4 esquinas de la hoja'
        : 'Apunte a la hoja completa…';
      setScanGuide('searching', msg);
      if (state.autoScanLost >= 2) state.autoScanLocked = false;
      scheduleAutoScan(95);
      return;
    }

    state.autoScanLost = 0;
    state.autoScanLastGood = d;

    let movement = 1;
    if (state.autoScanLast) {
      movement = Math.max(...d.corners.map((p, i) => Math.hypot(p.x - state.autoScanLast[i].x, p.y - state.autoScanLast[i].y)));
    }
    state.autoScanLast = d.corners.map(p => ({ ...p }));

    const sharpEnough = d.frameQuality.sharpness > 1.35;
    // Permite captura con 4, 5 o 6 marcadores y firma verificada o confianza alta
    const geometryReady = d.captureReady && d.confidence > 0.40 && d.coverage > 0.032 && d.markerCount >= 4 && d.paperEvidence && (d.timingVerified || d.timingSignature > 0.30);
    const stableEnough = movement < 0.036;

    if (!geometryReady || !sharpEnough || !stableEnough) {
      state.autoScanStable = 0;
      state.scanStableSince = 0;
      const msg = !sharpEnough ? 'Enfocando… mantenga un instante'
        : d.coverage <= 0.032 ? 'Acerque un poco la cámara a la hoja'
        : !stableEnough ? 'Hoja detectada · mantenga quieto'
        : 'Ajuste levemente para ver la hoja completa';
      setScanGuide('adjust', msg);
      scheduleAutoScan(80);
      return;
    }

    const now = Date.now();
    if (!state.scanStableSince) state.scanStableSince = now;
    state.autoScanStable++;
    const stableMs = now - state.scanStableSince;

    // Captura ultra rápida: solo 300-420ms y 3 frames consistentes (antes 1200ms + 950-1350ms + 220ms)
    const requiredMs = d.confidence > 0.58 ? 280 : 420;
    const requiredFrames = d.confidence > 0.58 ? 2 : 3;
    const ready = stableMs >= requiredMs && state.autoScanStable >= requiredFrames && (now - state.scanStartedAt) > 350;

    setScanGuide('ready', ready ? '¡Lista! Leyendo respuestas…' : 'Hoja detectada · no se mueva');
    if ($('#autoCaptureScan')?.checked !== false && !state.autoScanLocked && ready) {
      state.autoScanLocked = true;
      navigator.vibrate?.(30);
      captureCurrentVideo(true);
      return;
    }
    scheduleAutoScan(70);
  }

  function warpCanvasByHomography(source, H, outW, outH) {
    const sw = source.width, sh = source.height;
    const sctx = source.getContext('2d', { willReadFrequently: true });
    const sd = sctx.getImageData(0, 0, sw, sh).data;
    const out = document.createElement('canvas');
    out.width = outW;
    out.height = outH;
    const octx = out.getContext('2d');
    const od = octx.createImageData(outW, outH);
    const dst = od.data;

    for (let y = 0; y < outH; y++) {
      const v = y / (outH - 1);
      for (let x = 0; x < outW; x++) {
        const u = x / (outW - 1);
        const p = OMR.mapHomography(H, u, v);
        const di = (y * outW + x) * 4;
        if (!p) { dst[di] = dst[di + 1] = dst[di + 2] = 255; dst[di + 3] = 255; continue; }
        const sx = Math.max(0, Math.min(sw - 1.001, p.x));
        const sy = Math.max(0, Math.min(sh - 1.001, p.y));
        const x0 = sx | 0, y0 = sy | 0;
        const x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1);
        const fx = sx - x0, fy = sy - y0;
        const i00 = (y0 * sw + x0) * 4, i10 = (y0 * sw + x1) * 4;
        const i01 = (y1 * sw + x0) * 4, i11 = (y1 * sw + x1) * 4;
        for (let c = 0; c < 3; c++) {
          const top = sd[i00 + c] * (1 - fx) + sd[i10 + c] * fx;
          const bottom = sd[i01 + c] * (1 - fx) + sd[i11 + c] * fx;
          dst[di + c] = top * (1 - fy) + bottom * fy;
        }
        dst[di + 3] = 255;
      }
    }
    octx.putImageData(od, 0, 0);
    return out;
  }

  function rectifyFromDetection(canvas, detected, exam) {
    if (!detected?.ok || !detected.canonicalSources?.length) return null;
    const canonical = detected.canonicalSources.map(p => ({ x: p.u, y: p.v }));
    const source = detected.canonicalSources.map(p => ({ x: p.x * canvas.width, y: p.y * canvas.height }));
    const H = OMR.homographyLeastSquares(canonical, source);
    if (!H) return null;

    const outW = 920;
    const outH = Math.max(620, Math.min(1900, Math.round(outW / detected.aspect)));
    const out = warpCanvasByHomography(canvas, H, outW, outH);
    const octx = out.getContext('2d', { willReadFrequently: true });
    const oimg = octx.getImageData(0, 0, outW, outH);
    const gray = OMR.imageDataToGray(oimg.data, outW, outH);
    const identity = [outW, 0, 0, 0, outH, 0, 0, 0];
    const timing = OMR.orientationEvidence(gray, outW, outH, identity, G.timingPatternForExam(exam), detected.copies, 158);
    const timingVerified = timing.signature > 0.30 || (timing.raw > 0.095 && timing.expected > 0.095);

    if (detected.paperEvidence === false || timing.expected < 0.035 || timing.raw < 0.014 || !timingVerified) {
      toast('La hoja no coincide con la prueba seleccionada o está borrosa.');
      return null;
    }
    return {
      canvas: out,
      imageData: oimg,
      quality: detected.confidence,
      markers: detected.markers,
      markerCount: detected.markerCount || detected.canonicalSources.length,
      copies: detected.copies,
      aspect: detected.aspect,
      timing
    };
  }

  function downscaleCanvas(source, maxW = 900, maxH = 1200) {
    const scale = Math.min(1, maxW / source.width, maxH / source.height);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(source.width * scale));
    c.height = Math.max(1, Math.round(source.height * scale));
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, c.width, c.height);
    return c;
  }

  function cropStudentNameRegion(rectifiedCanvas, exam, copies = 1) {
    if (!rectifiedCanvas?.width || !rectifiedCanvas?.height || exam?.studentIdMode === 'code') return '';
    const w = rectifiedCanvas.width, h = rectifiedCanvas.height;
    const g = G.sheetGeometryForCopies(copies);
    const x = Math.max(0, Math.round(w * (g.safeLeft - 0.006)));
    const y = Math.max(0, Math.round(h * (g.fieldTop - 0.035)));
    const cropW = Math.min(w - x, Math.round(w * (g.safeRight - g.safeLeft + 0.012) * 0.68));
    const cropH = Math.min(h - y, Math.round(h * (g.fieldHeight + 0.055)));
    // Resolución compacta (360px) en escala de grises con alto contraste: ~5-8 KB y muy legible
    const targetW = Math.min(360, Math.max(240, cropW));
    const targetH = Math.max(56, Math.round((targetW * cropH) / Math.max(1, cropW)));
    const out = document.createElement('canvas');
    out.width = targetW;
    out.height = targetH;
    const oc = out.getContext('2d', { willReadFrequently: true });
    oc.imageSmoothingEnabled = true;
    oc.imageSmoothingQuality = 'high';
    oc.fillStyle = '#fff';
    oc.fillRect(0, 0, targetW, targetH);
    oc.drawImage(rectifiedCanvas, x, y, cropW, cropH, 0, 0, targetW, targetH);
    try {
      const img = oc.getImageData(0, 0, targetW, targetH);
      const d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        let gVal = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
        gVal = gVal > 195 ? 255 : Math.max(0, Math.round((gVal - 30) * 1.35));
        d[i] = d[i + 1] = d[i + 2] = gVal;
      }
      oc.putImageData(img, 0, 0);
      return out.toDataURL('image/jpeg', 0.58);
    } catch (_) { return ''; }
  }

  function processImage(canvas, hint = null) {
    const exam = activeScanExam();
    if (!exam) { toast('Primero seleccione una prueba.'); return false; }

    let rectified = null;
    const hintFresh = hint?.ok && (Date.now() - (hint.timestamp || 0) < 900)
      && Math.abs((canvas.width / canvas.height) - (hint.sourceAspect || canvas.width / canvas.height)) < 0.08;
    if (hintFresh) rectified = rectifyFromDetection(canvas, hint, exam);

    if (!rectified) {
      const scaled = downscaleCanvas(canvas, 920, 1240);
      const sctx = scaled.getContext('2d', { willReadFrequently: true });
      const simg = sctx.getImageData(0, 0, scaled.width, scaled.height);
      const detected = OMR.detectSheetFromImageData(simg.data, scaled.width, scaled.height, {
        scanCopies: currentScanCopies(),
        timingPattern: G.timingPatternForExam(exam)
      });
      rectified = rectifyFromDetection(canvas, detected, exam);
    }

    if (!rectified) {
      setScanGuide('adjust', 'No se pudo leer la hoja · muestre las 4 esquinas');
      return false;
    }

    const reading = OMR.readAnswersFromRectifiedRgba(
      rectified.imageData.data,
      rectified.canvas.width,
      rectified.canvas.height,
      rectified.copies,
      exam,
      { sensitivity: $('#scanSensitivity')?.value || 'normal', bubbleSize: state.settings.print?.bubble || 124 }
    );

    try {
      // JPEG 0.72 reduce el tamaño ~55% manteniendo excelente nitidez para retroalimentación y Drive
      state.lastScanCaptureDataUrl = rectified.canvas.toDataURL('image/jpeg', 0.72);
      state.lastStudentNameCropDataUrl = cropStudentNameRegion(rectified.canvas, exam, rectified.copies);
    } catch (_) {
      state.lastScanCaptureDataUrl = '';
      state.lastStudentNameCropDataUrl = '';
    }

    state.lastReadDiagnostics = {
      ambiguous: reading.ambiguous,
      alignment: rectified.quality,
      copies: rectified.copies,
      markerCount: rectified.markerCount,
      scores: reading.scores
    };

    playScanChime(true);
    showScanResult(exam, reading.answers, rectified.markerCount);
    return true;
  }

  function captureCurrentVideo(auto = false) {
    const video = $('#video'), canvas = $('#captureCanvas');
    if (!video?.videoWidth) return;
    if (state.autoScanBusy) {
      const stale = Date.now() - (state.scanBusySince || 0) > 3000;
      if (!stale) return;
      state.autoScanBusy = false;
      state.autoScanLocked = false;
    }
    state.autoScanBusy = true;
    state.scanBusySince = Date.now();
    if ($('#captureBtn')) $('#captureBtn').disabled = true;
    setScanGuide('capturing', auto ? 'Leyendo respuestas…' : 'Procesando captura…');

    if (!drawVideoFrame(video, canvas, 2000)) {
      state.autoScanBusy = false;
      if ($('#captureBtn')) $('#captureBtn').disabled = false;
      return;
    }

    let ok = false;
    try { ok = processImage(canvas, state.autoScanLastGood) === true; }
    catch (err) { console.error(err); toast('Error al procesar la captura.'); ok = false; }

    if (ok) {
      state.autoScanBusy = false;
      state.scanBusySince = 0;
      if (batchScanEnabled() && state.stream) {
        state.scanPaused = true;
        setScanGuide('ready', 'Hoja corregida. Guardando…');
      } else {
        setTimeout(() => stopCamera(false), 250);
      }
    } else {
      setTimeout(() => {
        state.autoScanBusy = false;
        state.scanBusySince = 0;
        state.autoScanLocked = false;
        state.autoScanStable = 0;
        if ($('#captureBtn')) $('#captureBtn').disabled = false;
        setScanGuide('searching', 'Muestre la hoja completa');
        scheduleAutoScan(90);
      }, 320);
    }
  }

  async function startCamera() {
    if (!activeScanExam()) return toast('Primero cree o seleccione una prueba.');
    try {
      stopCamera(false);
      state.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30, min: 15 } },
        audio: false
      });
      const video = $('#video');
      video.srcObject = state.stream;
      await video.play();

      const track = state.stream.getVideoTracks()[0];
      try {
        const caps = track.getCapabilities?.() || {};
        const adv = {};
        if (caps.focusMode?.includes('continuous')) adv.focusMode = 'continuous';
        if (caps.exposureMode?.includes('continuous')) adv.exposureMode = 'continuous';
        if (caps.whiteBalanceMode?.includes('continuous')) adv.whiteBalanceMode = 'continuous';
        if (Object.keys(adv).length) await track.applyConstraints({ advanced: [adv] });
      } catch (_) {}

      $('#cameraPlaceholder')?.classList.add('hidden');
      if ($('#captureBtn')) $('#captureBtn').disabled = false;
      document.body.classList.add('scan-live');
      $('#cameraStage')?.classList.add('is-live');
      $('.scan-live-toolbar')?.setAttribute('aria-hidden', 'false');
      $('.scan-hud-bottom')?.setAttribute('aria-hidden', 'false');

      state.scanPaused = false;
      state.awaitingNextSheet = false;
      state.nextSheetLostFrames = 0;
      resetAutoScan();
      state.scanStartedAt = Date.now();
      prepareScanScreen();
      setScanGuide('searching', 'Apunte a la hoja completa…');
      requestAnimationFrame(() => { resizeScanOverlay(); scheduleAutoScan(60); });
    } catch (err) {
      console.error(err);
      stopCamera(false);
      toast('No se pudo abrir la cámara. Verifique los permisos del navegador.');
    }
  }

  $('#startCameraBtn').onclick = startCamera;
  $('#startCameraHeroBtn').onclick = startCamera;
  $('#captureBtn').onclick = () => captureCurrentVideo(false);
  $('#liveManualCaptureBtn').onclick = () => captureCurrentVideo(false);
  $('#exitCameraBtn').onclick = () => stopCamera(true);
  $('#scanExamSelect').onchange = e => {
    rememberScanExam(e.target.value);
    resetAutoScan();
    prepareScanScreen();
    if (state.stream) scheduleAutoScan(70);
  };
  $('#scanTemplateCopies').onchange = e => {
    state.scanCopies = Number(e.target.value);
    state.settings.scanCopies = state.scanCopies;
    saveLocalOnly();
    resetAutoScan();
  };
  $('#imageUpload').onchange = e => {
    const file = e.target.files[0];
    if (!file) return;
    const img = new Image();
    img.onload = () => {
      const c = $('#captureCanvas');
      c.width = img.width;
      c.height = img.height;
      c.getContext('2d').drawImage(img, 0, 0);
      processImage(c, null);
      URL.revokeObjectURL(img.src);
      e.target.value = '';
    };
    img.src = URL.createObjectURL(file);
  };
  document.addEventListener('visibilitychange', () => { if (document.hidden && state.stream) stopCamera(false); });

  // ---------- Cálculo de notas y revisión de lectura (corregido bug de nombre borrado) ----------
  function gradeFromPercent(p, e) {
    const min = +state.settings.minGrade || 1;
    const max = +state.settings.maxGrade || 7;
    const pass = +state.settings.passGrade || 4;
    const thr = Math.max(0.01, Math.min(0.99, (+e.threshold || 60) / 100));
    if (p <= thr) return min + (pass - min) * (p / thr);
    return pass + (max - pass) * ((p - thr) / (1 - thr));
  }

  function questionConfidencePct(d) {
    if (!d) return 0;
    const gap = Math.max(0, +d.confidence || 0);
    const relative = Math.max(0, +d.relative || 0);
    const best = Math.max(1, +d.bestScore || 1);
    return Math.max(0, Math.min(100, Math.round(((gap / Math.max(10, best * 0.32)) * 0.62 + (relative / 32) * 0.38) * 100)));
  }

  // Cola en segundo plano para subir capturas a Google Drive sin frenar el escáner
  const uploadQueue = [];
  let uploadWorkerActive = false;

  function updateScanLiveCounter() {
    const el = $('#scanLiveCounter');
    if (!el) return;
    const pendingUploads = uploadQueue.length + (uploadWorkerActive ? 1 : 0);
    el.textContent = pendingUploads > 0
      ? `${state.scanSessionCount} hoja(s) · subiendo ${pendingUploads} a Drive…`
      : `${state.scanSessionCount} hoja(s) en esta sesión`;
  }

  async function processUploadQueue() {
    if (uploadWorkerActive || !uploadQueue.length) return;
    uploadWorkerActive = true;
    updateScanLiveCounter();
    while (uploadQueue.length) {
      const job = uploadQueue.shift();
      const { saved, captureDataUrl, nameImageDataUrl } = job;
      try {
        const remote = await window.EvaluaCamCloud?.saveResult?.(saved, captureDataUrl, nameImageDataUrl);
        if (remote?.ok) {
          saved.captureUrl = remote.captureUrl || '';
          saved.captureId = remote.captureId || '';
          saved.nameImageUrl = remote.nameImageUrl || '';
          saved.nameImageId = remote.nameImageId || '';
          saved.cloudStatus = 'saved';
          window.EvaluaCamResultImages?.remember?.(saved.id, nameImageDataUrl);
          saved.nameImageDataUrl = '';
          saveLocalOnly();
        } else if (window.EvaluaCamCloud?.isConfigured?.()) {
          saved.cloudStatus = 'pending';
          saveLocalOnly();
        }
      } catch (_) {
        saved.cloudStatus = 'pending';
        saveLocalOnly();
      }
      updateScanLiveCounter();
    }
    uploadWorkerActive = false;
    updateScanLiveCounter();
  }

  function enqueueCloudResultUpload(saved, captureDataUrl, nameImageDataUrl) {
    if (!window.EvaluaCamCloud?.isConfigured?.()) return;
    uploadQueue.push({ saved, captureDataUrl, nameImageDataUrl });
    processUploadQueue();
  }

  function showScanResult(e, answers, markerCount = 6) {
    const reviewed = [...answers];
    const diagnostics = state.lastReadDiagnostics?.scores || [];
    const needsManual = new Set(diagnostics.map((d, i) => (d?.uncertain || !answers[i] || answers[i] === '*') ? i : null).filter(i => i !== null));
    const confirmedManual = new Set();
    const result = $('#scanResult');
    result.classList.remove('empty-state');

    let studentNameDraft = '';
    let saving = false;
    let autoSaveScheduled = false;
    let showAllQuestions = needsManual.size === 0;

    const calculate = () => {
      let correct = 0, blank = 0, multiple = 0;
      reviewed.forEach((a, i) => {
        if (!a) blank++;
        else if (a === '*') multiple++;
        if (a === e.key[i]) correct++;
      });
      const pct = Math.round((correct / e.questions) * 100);
      const grade = gradeFromPercent(correct / e.questions, e).toFixed(1);
      return { correct, blank, multiple, pct, grade };
    };

    const unresolved = () => [...needsManual].filter(i => !confirmedManual.has(i));

    const saveResult = async continueScanning => {
      if (saving) return;
      const pendingNow = unresolved();
      if (pendingNow.length) {
        state.scanPaused = true;
        return toast(`Confirme las ${pendingNow.length} respuesta(s) marcada(s) en amarillo antes de guardar.`);
      }
      saving = true;
      $$('.scan-result-actions button').forEach(b => (b.disabled = true));

      const current = calculate();
      const qConf = diagnostics.length ? Math.round(diagnostics.reduce((s, d) => s + questionConfidencePct(d), 0) / diagnostics.length) : 100;
      const alignPct = Math.round((state.lastReadDiagnostics?.alignment || 0.85) * 100);
      const overallConfidence = Math.round(alignPct * 0.55 + qConf * 0.45);
      const student = (studentNameDraft || $('#studentNameScan')?.value || '').trim() || 'Sin nombre';
      const now = new Date().toISOString();

      const saved = {
        id: crypto.randomUUID(),
        examId: e.id,
        examName: e.name,
        courseId: e.courseId,
        student,
        correct: current.correct,
        total: e.questions,
        pct: current.pct,
        grade: current.grade,
        date: now,
        updatedAt: now,
        revision: 1,
        answers: [...reviewed],
        scanConfidence: alignPct,
        omrConfidence: overallConfidence,
        uncertainCount: needsManual.size,
        markerCount: state.lastReadDiagnostics?.markerCount || markerCount,
        templateCopies: state.lastReadDiagnostics?.copies || 3,
        nameImageDataUrl: state.lastStudentNameCropDataUrl || '',
        cloudStatus: 'saving'
      };

      const captureDataUrl = state.lastScanCaptureDataUrl || '';
      const nameImageDataUrl = state.lastStudentNameCropDataUrl || '';
      state.lastScanCaptureDataUrl = '';
      state.lastStudentNameCropDataUrl = '';

      state.results.unshift(saved);
      state.selectedResultId = saved.id;
      state.scanSessionCount++;
      window.EvaluaCamResultImages?.remember?.(saved.id, saved.nameImageDataUrl);
      saveLocalOnly();
      renderStats();
      toast(`✓ Nota ${saved.grade} (${saved.correct}/${saved.total}) guardada.`);

      // Subida en segundo plano a Google Drive: la cámara queda libre de inmediato
      enqueueCloudResultUpload(saved, captureDataUrl, nameImageDataUrl);
      updateScanLiveCounter();

      if (continueScanning) {
        result.className = 'empty-state';
        result.textContent = `✓ Guardada (${saved.grade} · ${saved.correct}/${saved.total}). Retire esta hoja y coloque la siguiente.`;
        if (batchScanEnabled() && state.stream) {
          state.scanPaused = false;
          state.awaitingNextSheet = true;
          state.nextSheetLostFrames = 0;
          state.autoScanBusy = false;
          state.autoScanLocked = true;
          setScanGuide('ready', `✓ Nota ${saved.grade} guardada · retire la hoja`);
          scheduleAutoScan(70);
        } else {
          setTimeout(() => startCamera(), 200);
        }
      } else {
        state.scanPaused = false;
        stopCamera(false);
        go('results');
        $('#resultsCourseFilter').value = e.courseId;
        refreshResultsExamFilter(e.id);
        renderResults();
      }
    };

    const render = () => {
      const m = calculate();
      const pending = unresolved();
      const qConf = diagnostics.length ? Math.round(diagnostics.reduce((s, d) => s + questionConfidencePct(d), 0) / diagnostics.length) : 100;
      const alignPct = Math.round((state.lastReadDiagnostics?.alignment || 0.85) * 100);
      const overallConfidence = Math.round(alignPct * 0.55 + qConf * 0.45);

      const indicesToShow = showAllQuestions
        ? reviewed.map((_, i) => i)
        : [...needsManual].sort((a, b) => a - b);

      const rows = indicesToShow.map(i => {
        const a = reviewed[i];
        const requires = needsManual.has(i) && !confirmedManual.has(i);
        return `
          <div class="scan-review-row ${requires ? 'needs-review' : ''}">
            <strong>P${i + 1}</strong>
            <div class="scan-review-options">
              ${LETTERS.slice(0, e.options).map(l => `<button type="button" data-review-q="${i}" data-review-a="${l}" class="${a === l ? 'selected' : ''}">${l}</button>`).join('')}
              <button type="button" data-review-q="${i}" data-review-a="" class="${!a ? 'selected' : ''}" title="En blanco">—</button>
            </div>
            <span class="scan-review-status">${requires ? 'Confirmar' : 'OK'}</span>
          </div>`;
      }).join('');

      result.innerHTML = `
        <div class="result-summary">
          <div class="result-hero-row">
            <div class="result-hero-meta">
              <strong>${m.correct} de ${e.questions} correctas (${m.pct}%)</strong>
              <span>${esc(courseName(e.courseId))} · ${esc(e.name)}</span>
            </div>
            <div class="grade-big">${m.grade}</div>
          </div>

          ${state.lastStudentNameCropDataUrl ? `<div class="scan-name-crop"><span>Nombre escrito en la hoja</span><img src="${state.lastStudentNameCropDataUrl}" alt="Nombre del estudiante"></div>` : ''}

          <label class="field">
            <span>Nombre del estudiante (opcional para buscar después)</span>
            <input id="studentNameScan" type="text" placeholder="Ej.: Sofía Morales" autocomplete="off" value="${esc(studentNameDraft)}">
          </label>

          <div class="scan-alert ${pending.length ? 'warn' : 'ok'}">
            ${pending.length
              ? `Hay ${pending.length} pregunta(s) dudosa(s). Toque la alternativa marcada por el estudiante para confirmar.`
              : `Lectura clara (${overallConfidence}%). Lista para guardar.`}
          </div>

          <div class="scan-review-list">${rows}</div>

          ${!showAllQuestions ? `<button id="toggleAllReviewBtn" class="btn ghost compact" type="button">Ver las ${e.questions} preguntas</button>` : ''}

          <div class="scan-result-actions">
            <button id="saveNextScanBtn" class="btn primary lg" type="button" ${pending.length ? 'disabled' : ''}>Guardar y seguir escaneando</button>
            <div class="row-2">
              <button id="saveScanBtn" class="btn secondary" type="button" ${pending.length ? 'disabled' : ''}>Guardar y ver notas</button>
              <button id="rescanBtn" class="btn ghost" type="button">Repetir foto</button>
            </div>
          </div>
        </div>`;

      const nameInput = $('#studentNameScan');
      if (nameInput) nameInput.oninput = ev => { studentNameDraft = ev.target.value; };

      $$('[data-review-q]').forEach(b => b.onclick = () => {
        const i = +b.dataset.reviewQ;
        reviewed[i] = b.dataset.reviewA;
        if (needsManual.has(i)) confirmedManual.add(i);
        render();
      });

      const toggleBtn = $('#toggleAllReviewBtn');
      if (toggleBtn) toggleBtn.onclick = () => { showAllQuestions = true; render(); };

      $('#saveNextScanBtn').onclick = () => saveResult(true);
      $('#saveScanBtn').onclick = () => saveResult(false);
      $('#rescanBtn').onclick = () => {
        state.scanPaused = false;
        result.className = 'empty-state';
        result.textContent = 'Listo para volver a escanear.';
        if (state.stream) {
          state.awaitingNextSheet = true;
          state.nextSheetLostFrames = 0;
          setScanGuide('searching', 'Retire y vuelva a mostrar la hoja…');
          scheduleAutoScan(90);
        } else {
          startCamera();
        }
      };

      // En modo continuo con cámara activa: si no hay dudas, guarda al instante en segundo plano; si hay dudas, sale a pantalla de revisión
      if (batchScanEnabled() && state.stream && needsManual.size === 0 && !autoSaveScheduled) {
        autoSaveScheduled = true;
        setTimeout(() => saveResult(true), 120);
      } else if (state.stream) {
        stopCamera(false);
      }
    };

    render();
  }

  // ---------- Paso 4: Resultados, Análisis y Retroalimentación ----------
  function refreshResultsExamFilter(preselect) {
    const courseId = $('#resultsCourseFilter')?.value || '';
    const exams = state.exams.filter(e => !courseId || e.courseId === courseId);
    const current = preselect || $('#resultsExamFilter')?.value || '';
    const sel = $('#resultsExamFilter');
    if (!sel) return;
    sel.innerHTML = '<option value="">Todas las evaluaciones</option>' + exams.map(e => `<option value="${e.id}">${esc(e.name)}</option>`).join('');
    if (exams.some(e => e.id === current)) sel.value = current;
  }

  $('#resultsCourseFilter').onchange = () => { refreshResultsExamFilter(); state.selectedResultId = null; renderResults(); };
  $('#resultsExamFilter').onchange = () => { state.selectedResultId = null; renderResults(); };

  function filteredResults() {
    const c = $('#resultsCourseFilter')?.value || '';
    const e = $('#resultsExamFilter')?.value || '';
    return state.results.filter(r => (!c || r.courseId === c) && (!e || r.examId === e));
  }

  function setResultsView(mode) {
    const isDetail = mode === 'detail';
    const layout = $('#resultsLayout');
    layout?.classList.toggle('list-mode', !isDetail);
    layout?.classList.toggle('detail-mode', isDetail);
    $('#resultsListTab')?.classList.toggle('active', !isDetail);
    $('#resultsDetailTab')?.classList.toggle('active', isDetail);
  }
  $('#resultsListTab').onclick = () => setResultsView('list');
  $('#resultsDetailTab').onclick = () => { if (!state.selectedResultId) return toast('Seleccione un estudiante.'); setResultsView('detail'); };
  $('#backToResultsList').onclick = () => setResultsView('list');

  function resultNameImageMarkup(r, detail = false) {
    const cache = window.EvaluaCamResultImages?.source?.(r) || r.nameImageDataUrl || '';
    const hasRemote = !!r.nameImageId;
    const cls = detail ? 'detail-name-crop' : 'student-name-thumb';
    const alt = `Nombre de ${esc(r.student)}`;
    if (cache) {
      const inner = `<img class="${cls}" src="${esc(cache)}" alt="${alt}" data-name-result-id="${esc(r.id)}">`;
      return r.nameImageUrl ? `<a href="${esc(r.nameImageUrl)}" target="_blank" rel="noopener">${inner}</a>` : inner;
    }
    if (hasRemote) {
      const img = `<img class="${cls}" data-name-result-id="${esc(r.id)}" alt="${alt}" hidden>`;
      const ph = `<span class="name-image-loading" data-name-placeholder="${esc(r.id)}">Cargando…</span>`;
      return r.nameImageUrl ? `<a href="${esc(r.nameImageUrl)}" target="_blank" rel="noopener">${ph}${img}</a>` : `${ph}${img}`;
    }
    return '';
  }

  function renderResults() {
    refreshResultsExamFilter();
    const rows = filteredResults();
    const body = $('#resultsBody');
    const courseId = $('#resultsCourseFilter')?.value || '';
    const examId = $('#resultsExamFilter')?.value || '';

    $('#resultsContext').textContent = [
      courseId ? courseName(courseId) : 'Todos los cursos',
      examId ? state.exams.find(e => e.id === examId)?.name : 'Todas las evaluaciones',
      `${rows.length} estudiante(s)`
    ].filter(Boolean).join(' · ');

    // Resumen del filtro
    const strip = $('#resultsSummaryStrip');
    if (strip) {
      const passGrade = +state.settings.passGrade || 4;
      const avgGrade = rows.length ? (rows.reduce((s, r) => s + (+r.grade || 0), 0) / rows.length).toFixed(1) : '—';
      const avgPct = rows.length ? Math.round(rows.reduce((s, r) => s + (+r.pct || 0), 0) / rows.length) + '%' : '—';
      const passed = rows.filter(r => (+r.grade || 0) >= passGrade).length;
      strip.innerHTML = `
        <div class="mini-stat"><span>Evaluados</span><strong>${rows.length}</strong></div>
        <div class="mini-stat"><span>Nota promedio</span><strong>${avgGrade}</strong></div>
        <div class="mini-stat"><span>Logro promedio</span><strong>${avgPct}</strong></div>
        <div class="mini-stat"><span>Aprobados (≥ ${passGrade.toFixed(1)})</span><strong>${rows.length ? `${passed} (${Math.round((passed / rows.length) * 100)}%)` : '—'}</strong></div>`;
    }

    const passGrade = +state.settings.passGrade || 4;
    body.innerHTML = rows.length
      ? rows.map(r => `
        <tr>
          <td><div class="student-result-cell">${resultNameImageMarkup(r)}<strong>${esc(r.student)}</strong></div></td>
          <td>${r.correct}/${r.total}</td>
          <td>${r.pct}%</td>
          <td><span class="grade-pill ${+r.grade >= passGrade ? 'pass' : 'fail'}">${r.grade}</span></td>
          <td>${new Date(r.date).toLocaleDateString('es-CL')}</td>
          <td>
            <button class="btn secondary compact" type="button" data-detail="${r.id}">Ver</button>
            <button class="btn ghost compact" type="button" data-del="${r.id}" style="color:var(--danger)">Borrar</button>
          </td>
        </tr>`).join('')
      : '<tr><td colspan="6" class="empty-state">No hay resultados para esta selección.</td></tr>';

    $$('[data-detail]').forEach(b => b.onclick = () => {
      state.selectedResultId = b.dataset.detail;
      renderAnswerDetail();
      setResultsView('detail');
    });

    $$('[data-del]').forEach(b => b.onclick = async () => {
      const id = b.dataset.del;
      window.EvaluaCamResultImages?.forget?.(id);
      state.results = state.results.filter(r => r.id !== id);
      if (state.selectedResultId === id) state.selectedResultId = null;
      save();
      renderResults();
      renderStats();
      try {
        if (window.EvaluaCamCloud?.isConfigured?.()) await window.EvaluaCamCloud.request('deleteResult', { resultId: id });
      } catch (_) {
        toast('Eliminado localmente; revise la conexión con Google.');
      }
    });

    window.EvaluaCamResultImages?.hydrate?.(document);
    if (state.selectedResultId && !rows.some(r => r.id === state.selectedResultId)) {
      state.selectedResultId = null;
      setResultsView('list');
    }
    renderAnswerDetail();
    renderQuestionAnalytics(rows);
  }
  window.renderResults = renderResults;

  function renderQuestionAnalytics(rows) {
    const box = $('#questionAnalytics');
    const examId = $('#resultsExamFilter')?.value;
    const e = state.exams.find(x => x.id === examId);
    if (!e || !rows.length) { box.innerHTML = ''; return; }
    const stats = e.key.map((correct, i) => {
      const ok = rows.filter(r => r.answers?.[i] === correct).length;
      return { q: i + 1, pct: Math.round((ok / rows.length) * 100) };
    });
    box.innerHTML = `
      <h3>Logro por pregunta</h3>
      <p class="muted" style="font-size:13px;">En rojo las preguntas con menor porcentaje de acierto (&lt;40%).</p>
      <div class="analytics-grid">
        ${stats.map(s => `<div class="analytic-item ${s.pct < 40 ? 'hard' : s.pct > 80 ? 'easy' : ''}"><span>P${s.q}</span><strong>${s.pct}%</strong></div>`).join('')}
      </div>`;
  }

  function renderAnswerDetail() {
    const box = $('#answerDetail');
    const r = state.results.find(x => x.id === state.selectedResultId);
    if (!r) {
      box.className = 'empty-state';
      box.innerHTML = 'Seleccione un estudiante de la lista para ver el detalle de sus respuestas.';
      return;
    }
    const e = state.exams.find(x => x.id === r.examId);
    if (!e) { box.className = 'empty-state'; box.textContent = 'No se encontró la evaluación asociada.'; return; }

    const items = e.key.map((correct, i) => {
      const answer = r.answers?.[i] || '';
      const status = answer === correct ? 'correct' : answer ? 'wrong' : 'blank';
      const shown = answer === '*' ? 'Múlt.' : (answer || '—');
      const label = status === 'correct' ? 'Correcta' : status === 'wrong' ? 'Incorrecta' : 'En blanco';
      return `<tr class="${status}"><td>${i + 1}</td><td><span class="answer-pill">${shown}</span></td><td><span class="answer-pill">${correct}</span></td><td>${label}</td></tr>`;
    }).join('');

    box.className = '';
    box.innerHTML = `
      <div class="detail-header">
        <div>
          <span class="eyebrow">HOJA CORREGIDA</span>
          <h2>${esc(r.student)}</h2>
          ${resultNameImageMarkup(r, true)}
          <p class="muted" style="margin:0;font-size:13px;">${esc(courseName(r.courseId))} · ${esc(e.name)}</p>
        </div>
        <div class="detail-score">
          <strong>${r.grade}</strong>
          <span>${r.correct}/${r.total} · ${r.pct}%</span>
        </div>
      </div>
      <div class="table-wrap answer-comparison">
        <table>
          <thead><tr><th>#</th><th>Marcó</th><th>Correcta</th><th>Estado</th></tr></thead>
          <tbody>${items}</tbody>
        </table>
      </div>
      <div class="actions-row" style="margin-top:14px;">
        <button id="printCorrectedBtn" class="btn secondary compact" type="button">🖨️ Imprimir hoja corregida</button>
        ${r.captureUrl ? `<a class="btn ghost compact" href="${esc(r.captureUrl)}" target="_blank" rel="noopener">Ver captura en Drive</a>` : ''}
      </div>`;
    window.EvaluaCamResultImages?.hydrate?.(box);
    $('#printCorrectedBtn').onclick = () => printFeedbackResults([r], { single: true });
  }

  // ---------- Impresión de retroalimentación ----------
  async function ensureFeedbackCapture(result) {
    if (!result?.id) return '';
    const cached = feedbackCaptureCache.get(result.id) || result.captureDataUrl || '';
    if (cached) return cached;
    if (!result.captureId) return '';
    if (feedbackCapturePending.has(result.id)) return feedbackCapturePending.get(result.id);
    const job = (window.EvaluaCamCloud?.request?.('getCaptureImage', { resultId: result.id }) || Promise.resolve({ dataUrl: '' }))
      .then(data => { const url = String(data?.dataUrl || ''); if (url) feedbackCaptureCache.set(result.id, url); return url; })
      .catch(() => '')
      .finally(() => feedbackCapturePending.delete(result.id));
    feedbackCapturePending.set(result.id, job);
    return job;
  }

  function feedbackOverlayHtml(result, exam) {
    if (!exam) return '';
    const w = 920;
    const copies = Math.max(1, Math.min(4, +(result?.templateCopies || 1)));
    const aspect = G.responseSheetAspectForCopies(copies);
    const h = Math.round(w / aspect);
    const g = G.sheetGeometryForCopies(copies);
    const { cols, rows } = G.answerGridForQuestions(exam.questions, copies);
    const left = w * g.safeLeft, right = w * g.safeRight, usable = right - left;
    const top = h * g.answerTop, bottom = h * g.answerBottom, colW = usable / cols;
    const availableH = bottom - top;
    const targetPitch = G.physicalPx(copies === 1 ? 14.0 : copies === 2 ? 11.0 : 7.4, copies, w);
    const rowH = Math.min(availableH / rows, targetPitch);
    const startY = top + Math.max(0, (availableH - rowH * rows) * 0.14);
    const bubbleScale = Math.max(0.80, Math.min(1.35, (+state.settings.print?.bubble || 124) / 124));

    let html = '';
    for (let q = 0; q < exam.questions; q++) {
      const col = Math.floor(q / rows), row = q % rows;
      const baseX = left + col * colW, cy = startY + row * rowH + rowH * 0.50;
      const bm = G.responseBubbleMetrics(copies, exam.questions, cols, rowH, colW, w, exam.options);
      const optionStart = baseX + colW * bm.optionStartRatio, optionGap = bm.optionGap;
      const ring = Math.max(7, bm.radius * bubbleScale * 0.96) * 2.06;
      const answer = String(result.answers?.[q] || ''), correct = String(exam.key?.[q] || '');
      const badgeX = baseX + colW * (bm.numberOffset * 0.56);
      const badgeW = Math.max(30, rowH * 0.44), badgeH = Math.max(24, rowH * 0.34);

      const ringMarkup = (letter, kind) => {
        const idx = LETTERS.indexOf(letter);
        if (idx < 0 || idx >= exam.options) return '';
        const cx = optionStart + idx * optionGap;
        return `<span class="feedback-mark ${kind}" style="left:${((cx - ring / 2) / w) * 100}%;top:${((cy - ring / 2) / h) * 100}%;width:${(ring / w) * 100}%;height:${(ring / h) * 100}%;"></span>`;
      };
      const badgeMarkup = (kind, text) => `<span class="feedback-badge ${kind}" style="left:${((badgeX - badgeW * 0.42) / w) * 100}%;top:${((cy - badgeH / 2) / h) * 100}%;min-width:${(badgeW / w) * 100}%;height:${(badgeH / h) * 100}%;">${text}</span>`;

      if (answer && answer !== '*') {
        html += ringMarkup(answer, answer === correct ? 'correct' : 'wrong');
        if (answer !== correct && correct) html += ringMarkup(correct, 'correct');
      } else if (answer === '*') {
        if (correct) html += ringMarkup(correct, 'correct');
        html += badgeMarkup('multiple', 'M');
      } else {
        html += badgeMarkup('blank', '—');
      }
    }
    return html;
  }

  async function printFeedbackResults(results, { perPage = +($('#feedbackPrintLayout')?.value || 2), single = false } = {}) {
    const selected = (results || []).filter(Boolean);
    if (!selected.length) return toast('No hay resultados para imprimir.');
    toast(`Preparando ${selected.length} hoja(s) corregida(s)…`);

    await Promise.all(selected.map(async r => {
      const src = await ensureFeedbackCapture(r);
      if (src) r.captureDataUrl = src;
    }));
    const ready = selected.filter(r => feedbackCaptureCache.get(r.id) || r.captureDataUrl);
    if (!ready.length) return toast('No se encontraron capturas disponibles en Drive para imprimir.');

    const host = $('#feedbackPrintPages');
    host.innerHTML = '';
    const count = single ? 1 : perPage;
    for (let i = 0; i < ready.length; i += count) {
      const page = document.createElement('div');
      page.className = `feedback-print-page mode-${count}`;
      ready.slice(i, i + count).forEach(r => {
        const exam = state.exams.find(x => x.id === r.examId);
        const copies = Math.max(1, Math.min(4, +(r.templateCopies || 1)));
        const src = feedbackCaptureCache.get(r.id) || r.captureDataUrl || '';
        const item = document.createElement('article');
        item.className = 'feedback-sheet';
        item.innerHTML = `<div class="feedback-stage" style="--feedback-aspect:${G.responseSheetAspectForCopies(copies)};"><img class="feedback-base-image" src="${esc(src)}" alt="Hoja de ${esc(r.student)}"><div class="feedback-overlay">${feedbackOverlayHtml(r, exam)}</div></div>`;
        page.appendChild(item);
      });
      host.appendChild(page);
    }

    let style = $('#feedbackPageStyle');
    if (!style) { style = document.createElement('style'); style.id = 'feedbackPageStyle'; document.head.appendChild(style); }
    style.textContent = count === 2 ? '@page { size: Letter landscape; margin: 0; }' : '@page { size: Letter portrait; margin: 0; }';
    document.body.classList.add('printing-feedback');

    const imgs = [...host.querySelectorAll('img')];
    await Promise.all(imgs.map(img => (img.complete ? Promise.resolve() : new Promise(res => { img.onload = img.onerror = res; }))));
    requestAnimationFrame(() => setTimeout(() => window.print(), 80));
  }

  $('#printFeedbackBtn').onclick = () => printFeedbackResults(filteredResults());

  $('#exportCsvBtn').onclick = () => {
    const data = filteredResults();
    if (!data.length) return toast('No hay resultados para exportar.');
    const maxQ = Math.max(...data.map(r => r.total || 0));
    const qHeaders = Array.from({ length: maxQ }, (_, i) => `P${i + 1}`);
    const rows = [
      ['Curso', 'Evaluación', 'Fecha', 'Estudiante', 'Correctas', 'Total', 'Porcentaje', 'Nota', ...qHeaders],
      ...data.map(r => [
        courseName(r.courseId), r.examName, new Date(r.date).toLocaleString('es-CL'),
        r.student, r.correct, r.total, r.pct, r.grade,
        ...Array.from({ length: maxQ }, (_, i) => r.answers?.[i] || '')
      ])
    ];
    const csv = rows.map(row => row.map(v => `"${String(v).replaceAll('"', '""')}"`).join(';')).join('\n');
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'notas_evaluacam.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('Planilla CSV descargada para Excel.');
  };

  // Corregido: ahora borra también en Apps Script para que no reaparezcan a los 45s
  $('#clearResultsBtn').onclick = async () => {
    if (!window.EvaluaCamAuth?.isAdmin?.()) return toast('Solo el administrador puede borrar todos los resultados.');
    const pin = prompt('Ingrese el PIN de seguridad:');
    if (pin !== (localStorage.getItem('ec_admin_delete_pin') || '1234')) return toast('PIN incorrecto.');
    const targets = filteredResults();
    if (!targets.length) return toast('No hay resultados en el filtro actual.');
    if (!confirm(`¿Borrar ${targets.length} resultado(s) tanto de este equipo como de Google Drive?`)) return;

    const ids = targets.map(r => r.id);
    const idSet = new Set(ids);
    state.results = state.results.filter(r => !idSet.has(r.id));
    state.selectedResultId = null;
    saveLocalOnly();
    renderResults();
    renderStats();
    toast('Eliminando resultados en Google…');
    const res = await window.EvaluaCamCloud?.deleteResultsBatch?.(ids);
    toast(res?.failed ? `Eliminados ${res.deleted}; ${res.failed} fallaron en la nube.` : 'Resultados eliminados correctamente.');
  };

  // ---------- Resumen (Inicio) ----------
  function renderStats() {
    const avg = state.results.length ? Math.round(state.results.reduce((a, b) => a + (+b.pct || 0), 0) / state.results.length) : null;
    $('#statExams').textContent = state.exams.length;
    $('#statScans').textContent = state.results.length;
    $('#statAverage').textContent = avg === null ? '—' : avg + '%';
    $('#statLast').textContent = state.exams[0]?.name || '—';

    const box = $('#dashboardCourses');
    if (!box) return;
    if (!state.courses.length) {
      box.innerHTML = '<div class="empty-state">Aún no tiene cursos. Toque "Paso 1: Crear prueba" para comenzar.</div>';
      return;
    }
    box.innerHTML = state.courses
      .slice()
      .sort((a, b) => b.year - a.year || a.name.localeCompare(b.name, 'es'))
      .map(c => {
        const exams = state.exams.filter(e => e.courseId === c.id);
        return `
          <article class="dashboard-course">
            <div class="dashboard-course-head">
              <div>
                <h4>${esc(c.name)}</h4>
                <small>${c.year} · ${exams.length} prueba(s)</small>
              </div>
            </div>
            <div class="dashboard-exams">
              ${exams.length
                ? exams.map(e => {
                    const n = state.results.filter(r => r.examId === e.id).length;
                    return `
                      <div class="dashboard-exam">
                        <div><strong>${esc(e.name)}</strong> <small class="muted">(${n} corregida(s))</small></div>
                        <div class="dashboard-exam-actions">
                          <button class="btn secondary compact" type="button" data-quick-sheet="${e.id}">Imprimir</button>
                          <button class="btn primary compact" type="button" data-quick-scan="${e.id}">Escanear</button>
                          <button class="btn ghost compact" type="button" data-quick-results="${e.id}">Notas</button>
                        </div>
                      </div>`;
                  }).join('')
                : '<span class="muted" style="font-size:13px;">Sin pruebas en este curso todavía.</span>'}
            </div>
          </article>`;
      }).join('');

    $$('[data-quick-sheet]').forEach(b => b.onclick = () => {
      $('#sheetExamSelect').value = b.dataset.quickSheet;
      go('sheet');
    });
    $$('[data-quick-scan]').forEach(b => b.onclick = () => {
      $('#scanExamSelect').value = b.dataset.quickScan;
      rememberScanExam(b.dataset.quickScan);
      go('scan');
    });
    $$('[data-quick-results]').forEach(b => b.onclick = () => {
      const e = state.exams.find(x => x.id === b.dataset.quickResults);
      go('results');
      $('#resultsCourseFilter').value = e?.courseId || '';
      refreshResultsExamFilter(e?.id);
      renderResults();
    });
  }
  window.renderStats = renderStats;

  // ---------- Ajustes ----------
  function loadSettingsUI() {
    if ($('#minGrade')) $('#minGrade').value = state.settings.minGrade ?? 1.0;
    if ($('#maxGrade')) $('#maxGrade').value = state.settings.maxGrade ?? 7.0;
    if ($('#passGrade')) $('#passGrade').value = state.settings.passGrade ?? 4.0;
    if ($('#copiesPerPage')) $('#copiesPerPage').value = String(state.settings.print?.copies || 3);
    if ($('#adminDeletePin')) $('#adminDeletePin').value = localStorage.getItem('ec_admin_delete_pin') || '1234';
  }

  $('#saveSettingsBtn').onclick = () => {
    state.settings = {
      ...state.settings,
      minGrade: +$('#minGrade').value || 1.0,
      maxGrade: +$('#maxGrade').value || 7.0,
      passGrade: +$('#passGrade').value || 4.0
    };
    save();
    toast('Escala de calificación guardada.');
  };

  $('#saveAdminPinBtn')?.addEventListener('click', () => {
    if (!window.EvaluaCamAuth?.isAdmin?.()) return toast('Acceso restringido.');
    const value = $('#adminDeletePin').value.trim();
    if (!/^\d{4,8}$/.test(value)) return toast('Use un PIN numérico de 4 a 8 dígitos.');
    localStorage.setItem('ec_admin_delete_pin', value);
    toast('PIN administrativo actualizado.');
  });

  // ---------- PWA Install & Service Worker ----------
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    state.deferredPrompt = e;
    $('#installBtn')?.classList.remove('hidden');
  });
  $('#installBtn')?.addEventListener('click', async () => {
    if (!state.deferredPrompt) return;
    state.deferredPrompt.prompt();
    await state.deferredPrompt.userChoice;
    state.deferredPrompt = null;
    $('#installBtn')?.classList.add('hidden');
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(reg => reg.update()).catch(() => {});
  }

  // Inicialización
  migrateData();
  loadSettingsUI();
  updateOptimizerOutputs();
  refreshCourseSelects();
  refreshExamSelects();
  renderCourses();
  renderStats();
  renderResults();
  renderSheet();
})();
