// Geometría unificada de hojas EvalúaCam OMR Pro
// 100% compatible con hojas impresas desde Escan1 y Escan2.
// Funciona tanto en window como dentro de un Web Worker (self).
((root) => {
  const LETTERS = ['A', 'B', 'C', 'D', 'E'];
  const LETTER_SHORT_PX = 2550;
  const LETTER_LONG_PX = 3300;
  const PX_PER_MM = 300 / 25.4;

  function answerGridForQuestions(total, copies = 1) {
    const n = Math.max(1, +total || 1);
    const c = Math.max(1, +copies || 1);
    let cols;
    if (c >= 3) cols = n <= 24 ? 2 : n <= 66 ? 3 : 4;
    else if (c === 2) cols = n <= 40 ? 2 : n <= 75 ? 3 : 4;
    else cols = n <= 12 ? 1 : n <= 40 ? 2 : n <= 60 ? 3 : 4;
    cols = Math.min(cols, n);
    return { cols, rows: Math.ceil(n / cols) };
  }

  function pageGridForCopies(copies) {
    copies = +copies || 1;
    if (copies === 2) return { cols: 2, rows: 1, landscape: true };
    if (copies === 3 || copies === 4) return { cols: 2, rows: 2, landscape: false };
    return { cols: 1, rows: 1, landscape: false };
  }

  function pageLayoutMetrics(copies, shortSide = LETTER_SHORT_PX) {
    copies = +copies || 1;
    const scale = shortSide / LETTER_SHORT_PX;
    const grid = pageGridForCopies(copies);
    const width = grid.landscape ? Math.round(LETTER_LONG_PX * scale) : shortSide;
    const height = grid.landscape ? shortSide : Math.round(LETTER_LONG_PX * scale);
    let mx, my, gx, gy;
    if (copies === 1) { mx = 94 * scale; my = 96 * scale; gx = gy = 0; }
    else if (copies === 2) { mx = 92 * scale; my = 104 * scale; gx = 72 * scale; gy = 0; }
    else { mx = 82 * scale; my = 82 * scale; gx = 62 * scale; gy = 62 * scale; }
    const cellW = (width - mx * 2 - gx * (grid.cols - 1)) / grid.cols;
    const cellH = (height - my * 2 - gy * (grid.rows - 1)) / grid.rows;
    return { width, height, grid, mx, my, gx, gy, cellW, cellH, aspect: cellW / cellH };
  }

  function responseSheetAspectForCopies(copies) {
    return pageLayoutMetrics(+copies || 1, LETTER_SHORT_PX).aspect;
  }

  function sheetGeometryForCopies(copies = 1) {
    copies = Math.max(1, Math.min(4, +copies || 1));
    const ref = pageLayoutMetrics(copies, LETTER_SHORT_PX);
    const xmm = mm => (mm * PX_PER_MM) / ref.cellW;
    const ymm = mm => (mm * PX_PER_MM) / ref.cellH;
    const compact = copies >= 3;
    const markerMm = copies === 1 ? 8.2 : copies === 2 ? 7.8 : 7.0;
    const safeLeftMm = compact ? 14.5 : 16.5;
    // Margen derecho estrictamente libre del marcador lateral + su borde blanco (3.6 + markerMm + 2.0)
    const safeRightMm = copies === 1 ? 15.2 : copies === 2 ? 14.8 : 14.0;
    return {
      markerX: xmm(3.6),
      markerTop: ymm(3.6),
      markerMid: 0.515,
      markerBottom: 1 - ymm(3.6),
      marker: xmm(markerMm),
      markerMoat: xmm(2.0),
      safeLeft: xmm(safeLeftMm),
      safeRight: 1 - xmm(safeRightMm),
      titleY: ymm(compact ? 9.0 : 10.0),
      fieldTop: ymm(compact ? 17.5 : 20.5),
      fieldHeight: ymm(compact ? 9.5 : 12.0),
      instructionY: ymm(compact ? 33.8 : 39.5),
      answerTop: ymm(compact ? 38.5 : 46.5),
      answerBottom: 1 - ymm(compact ? 13.5 : 15.5),
      footerY: 1 - ymm(6.4),
      timingX: xmm(3.8),
      timingTop: compact ? 0.555 : 0.575,
      timingStep: ymm(compact ? 4.45 : 5.35),
      timingBarH: ymm(compact ? 1.85 : 2.05),
      refCellW: ref.cellW,
      refCellH: ref.cellH,
      compact
    };
  }

  function hash32(text) {
    let h = 2166136261 >>> 0;
    for (const ch of String(text || '')) {
      h ^= ch.charCodeAt(0);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  function examIdentity(exam) {
    const seed = hash32(`${exam?.id || ''}|${exam?.code || ''}|${exam?.courseId || ''}|${exam?.version || 'A'}|${exam?.questions || 0}`);
    return seed.toString(36).toUpperCase().padStart(7, '0').slice(-7);
  }

  function timingPatternForExam(exam) {
    let n = hash32(examIdentity(exam));
    const out = [];
    for (let i = 0; i < 10; i++) {
      n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
      out.push(0.38 + (((n >>> 24) & 255) / 255) * 0.58);
    }
    return out;
  }

  function physicalPx(mm, copies, w) {
    const ref = pageLayoutMetrics(copies, LETTER_SHORT_PX);
    return mm * PX_PER_MM * (w / ref.cellW);
  }

  function responseBubbleMetrics(copies, questions, cols, rowH, colW, w, options) {
    copies = Math.max(1, Math.min(4, +copies || 1));
    options = Math.max(2, +options || 4);
    const compact = copies >= 3;
    const diameterMm = copies === 1 ? 7.0 : copies === 2 ? 6.4 : copies === 3 ? 5.6 : 5.4;
    const desiredGapMm = copies === 1 ? 2.0 : copies === 2 ? 1.7 : 1.3;
    const minGapMm = compact ? 0.55 : 0.85;

    const desiredR = physicalPx(diameterMm / 2, copies, w);
    const desiredEdgeGap = physicalPx(desiredGapMm, copies, w);
    const minEdgeGap = physicalPx(minGapMm, copies, w);

    // Espacio reservado para el número de pregunta (hasta 3 dígitos) y margen derecho de columna
    const digits = questions >= 100 ? 3 : 2;
    const leftPad = Math.min(colW * 0.04, physicalPx(compact ? 1.0 : 1.6, copies, w));
    const rightPad = Math.max(physicalPx(compact ? 1.4 : 2.0, copies, w), colW * 0.045);
    const numSpace = Math.min(colW * (digits === 3 ? 0.27 : 0.23), physicalPx(compact ? (digits === 3 ? 5.4 : 4.6) : (digits === 3 ? 8.0 : 6.8), copies, w));
    const numToBubbleGap = Math.max(physicalPx(compact ? 1.0 : 1.6, copies, w), colW * 0.035);

    const numberX = leftPad + numSpace;
    const bubbleZoneLeft = numberX + numToBubbleGap;
    const bubbleZoneWidth = Math.max(10, colW - rightPad - bubbleZoneLeft);

    // Radio máximo garantizado sin superposición horizontal ni vertical
    const maxRVert = rowH * 0.38;
    const maxRHoriz = (bubbleZoneWidth - (options - 1) * minEdgeGap) / (2 * options);
    const radius = Math.max(3.5, Math.min(desiredR, maxRVert, maxRHoriz));

    const optionStart = bubbleZoneLeft + radius;
    const availableCenterSpan = Math.max(0, (colW - rightPad - radius) - optionStart);
    const desiredStep = radius * 2 + desiredEdgeGap;
    const maxStep = options > 1 ? availableCenterSpan / (options - 1) : 0;
    const actualGap = options > 1 ? Math.min(desiredStep, maxStep) : 0;

    return {
      numberOffset: numberX / colW,
      optionStartRatio: optionStart / colW,
      optionBand: actualGap * (options - 1),
      optionGap: actualGap,
      radius,
      maxSafeRadius: Math.max(3.5, Math.min(maxRVert, maxRHoriz))
    };
  }

  function markerSpecsForAspect(aspect, copies = 1) {
    const g = sheetGeometryForCopies(copies);
    const xLeft = g.markerX + g.marker / 2;
    const xRight = 1 - xLeft;
    const top = g.markerTop + (g.marker * aspect) / 2;
    const mid = g.markerMid;
    const bottom = g.markerBottom - (g.marker * aspect) / 2;
    return [
      { id: 'tl', x: xLeft, y: top },
      { id: 'tr', x: xRight, y: top },
      { id: 'ml', x: xLeft, y: mid },
      { id: 'mr', x: xRight, y: mid },
      { id: 'bl', x: xLeft, y: bottom },
      { id: 'br', x: xRight, y: bottom }
    ];
  }

  function drawSquareMarker(ctx, mx, my, size, moat) {
    ctx.fillStyle = '#fff';
    ctx.fillRect(mx - moat, my - moat, size + moat * 2, size + moat * 2);
    ctx.fillStyle = '#000';
    ctx.fillRect(mx, my, size, size);
  }

  function drawTimingSignature(ctx, w, h, mark, exam, copies) {
    const g = sheetGeometryForCopies(copies);
    const pattern = timingPatternForExam(exam);
    const x = w * g.timingX;
    const y0 = h * g.timingTop;
    const step = h * g.timingStep;
    const barH = Math.max(2, h * g.timingBarH);
    ctx.fillStyle = '#000';
    pattern.forEach((factor, i) => ctx.fillRect(x, y0 + i * step, mark * factor, barH));
  }

  function drawFieldBox(ctx, label, x, y, width, height, fontSize, lineWidth) {
    ctx.fillStyle = '#000';
    ctx.font = `700 ${fontSize}px Arial`;
    ctx.textAlign = 'left';
    ctx.fillText(label, x, y - fontSize * 0.38);
    ctx.strokeStyle = '#000';
    ctx.lineWidth = lineWidth;
    ctx.strokeRect(x, y, width, height);
  }

  function drawExamEdgeLabel(ctx, e, w, h, copies, g, mark, moat, rightX, topY, midY) {
    const raw = String(e?.name || 'Evaluación').trim() || 'Evaluación';
    const suffix = e?.version ? ` · ${e.version}` : '';
    let label = raw + suffix;
    const safeTop = topY + mark + moat * 1.55;
    const safeBottom = midY - moat * 1.55;
    const available = Math.max(0, safeBottom - safeTop);
    if (available < 20) return;
    ctx.save();
    let font = Math.max(8, physicalPx(copies >= 3 ? 2.2 : 2.55, copies, w));
    ctx.font = `700 ${font}px Arial`;
    const maxText = available * 0.88;
    while (font > 6 && ctx.measureText(label).width > maxText) {
      font -= 0.5;
      ctx.font = `700 ${font}px Arial`;
    }
    if (ctx.measureText(label).width > maxText) {
      while (label.length > 6 && ctx.measureText(label + '…').width > maxText) label = label.slice(0, -1);
      label += '…';
    }
    const x = rightX + mark * 0.50;
    const y = (safeTop + safeBottom) / 2;
    ctx.translate(x, y);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgb(35,35,35)';
    ctx.fillText(label, 0, 0);
    ctx.restore();
  }

  function drawResponseSheet(ctx, e, x, y, w, h, copies = 1, opt = {}) {
    const v = {
      black: opt.black ?? 125,
      stroke: opt.stroke ?? 145,
      size: opt.size ?? 124,
      text: opt.text ?? 140
    };
    const g = sheetGeometryForCopies(copies);
    const ink = Math.max(0, Math.min(16, Math.round((140 - v.black) * 0.24)));
    const dark = `rgb(${ink},${ink},${ink})`;

    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);

    const mark = w * g.marker;
    const moat = w * g.markerMoat;
    const leftX = w * g.markerX;
    const rightX = w * (1 - g.markerX) - mark;
    const topY = h * g.markerTop;
    const midY = h * g.markerMid - mark / 2;
    const bottomY = h * g.markerBottom - mark;

    [[leftX, topY], [rightX, topY], [leftX, midY], [rightX, midY], [leftX, bottomY], [rightX, bottomY]]
      .forEach(([mx, my]) => drawSquareMarker(ctx, mx, my, mark, moat));

    drawTimingSignature(ctx, w, h, mark, e, copies);

    const left = w * g.safeLeft;
    const right = w * g.safeRight;
    const usable = right - left;
    drawExamEdgeLabel(ctx, e, w, h, copies, g, mark, moat, rightX, topY, midY);

    ctx.fillStyle = dark;
    ctx.textAlign = 'left';
    const fy = h * g.fieldTop;
    const boxH = h * g.fieldHeight;
    const labelFont = Math.max(11, physicalPx(copies >= 3 ? 3.0 : 3.4, copies, w));
    const lineW = Math.max(1.4, physicalPx(0.38, copies, w));
    const gap = usable * 0.045;

    if (e.studentIdMode === 'both') {
      const nw = usable * 0.52;
      const cw = usable * 0.18;
      drawFieldBox(ctx, 'Nombre', left, fy, nw, boxH, labelFont, lineW);
      drawFieldBox(ctx, 'Código', left + nw + gap, fy, cw, boxH, labelFont * 0.92, lineW);
      drawFieldBox(ctx, 'Curso', left + nw + gap + cw + gap, fy, usable - nw - cw - gap * 2, boxH, labelFont * 0.92, lineW);
    } else if (e.studentIdMode === 'code') {
      const codeW = usable * 0.64;
      drawFieldBox(ctx, 'Código del estudiante', left, fy, codeW, boxH, labelFont * 0.92, lineW);
      drawFieldBox(ctx, 'Curso', left + codeW + gap, fy, usable - codeW - gap, boxH, labelFont, lineW);
    } else {
      const nameW = usable * 0.64;
      drawFieldBox(ctx, 'Nombre del estudiante', left, fy, nameW, boxH, labelFont, lineW);
      drawFieldBox(ctx, 'Curso / Grupo', left + nameW + gap, fy, usable - nameW - gap, boxH, labelFont, lineW);
    }

    ctx.strokeStyle = 'rgb(125,125,125)';
    ctx.lineWidth = Math.max(1, physicalPx(0.18, copies, w));
    const sepY = fy + boxH + physicalPx(copies >= 3 ? 2.6 : 3.6, copies, w);
    ctx.beginPath();
    ctx.moveTo(left, sepY);
    ctx.lineTo(right, sepY);
    ctx.stroke();

    ctx.fillStyle = dark;
    ctx.textAlign = 'center';
    const instrText = 'Marque solo una alternativa por pregunta. Rellene completamente el círculo.';
    let instrFont = Math.max(8, physicalPx(copies >= 3 ? 2.25 : 2.65, copies, w));
    ctx.font = `600 ${instrFont}px Arial`;
    while (instrFont > 6.5 && ctx.measureText(instrText).width > usable * 0.98) {
      instrFont -= 0.4;
      ctx.font = `600 ${instrFont}px Arial`;
    }
    ctx.fillText(instrText, (left + right) / 2, h * g.instructionY);

    const grid = answerGridForQuestions(e.questions, copies);
    const cols = grid.cols;
    const rows = grid.rows;
    const top = h * g.answerTop;
    const bottom = h * g.answerBottom;
    const colW = usable / cols;
    const availableH = bottom - top;
    const targetPitch = physicalPx(copies === 1 ? 14.0 : copies === 2 ? 11.0 : 7.4, copies, w);
    const rowH = Math.min(availableH / rows, targetPitch);
    const blockH = rowH * rows;
    const startY = top + Math.max(0, (availableH - blockH) * 0.14);

    for (let c = 1; c < cols; c++) {
      const dx = left + c * colW;
      ctx.strokeStyle = 'rgb(205,205,205)';
      ctx.lineWidth = Math.max(1, physicalPx(0.16, copies, w));
      ctx.beginPath();
      ctx.moveTo(dx, startY);
      ctx.lineTo(dx, startY + blockH);
      ctx.stroke();
    }

    const bm = responseBubbleMetrics(copies, e.questions, cols, rowH, colW, w, e.options);
    const maxNumFont = Math.min(physicalPx(copies >= 3 ? 3.1 : 3.6, copies, w), rowH * 0.56);
    const numFont = Math.max(7.5, maxNumFont);
    const visualR = Math.min(bm.maxSafeRadius, bm.radius * (v.size / 124));

    for (let q = 0; q < e.questions; q++) {
      const col = Math.floor(q / rows);
      const row = q % rows;
      const baseX = left + col * colW;
      const cy = startY + row * rowH + rowH * 0.50;
      ctx.fillStyle = dark;
      ctx.font = `700 ${numFont}px Arial`;
      ctx.textAlign = 'right';
      ctx.fillText(String(q + 1), baseX + colW * bm.numberOffset, cy + numFont * 0.35);

      const optionStart = baseX + colW * bm.optionStartRatio;
      const optionGap = bm.optionGap;
      const r = visualR;
      for (let o = 0; o < e.options; o++) {
        const cx = optionStart + o * optionGap;
        ctx.strokeStyle = 'rgb(120,120,120)';
        ctx.lineWidth = Math.max(1.0, (physicalPx(0.32, copies, w) * v.stroke) / 145);
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = 'rgb(80,80,80)';
        ctx.font = `500 ${Math.max(6.5, r * 0.90 * Math.min(1.15, v.text / 140))}px Arial`;
        ctx.textAlign = 'center';
        ctx.fillText(LETTERS[o], cx, cy + r * 0.34);
      }
    }

    ctx.fillStyle = 'rgb(70,70,70)';
    ctx.textAlign = 'center';
    ctx.font = `600 ${Math.max(7, physicalPx(copies >= 3 ? 1.9 : 2.15, copies, w))}px Arial`;
    ctx.fillText('EvalúaCam · No cubra los cuadrados ni las barras', w / 2, h * g.footerY);
    ctx.restore();
  }

  function createLetterSheetCanvas(exam, copies, width = 1275, opt = {}) {
    const m = pageLayoutMetrics(copies, width);
    const canvas = document.createElement('canvas');
    canvas.width = m.width;
    canvas.height = m.height;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const slots = [];
    if (copies === 3) slots.push([0, 0], [1, 0], [0.5, 1]);
    else for (let i = 0; i < copies; i++) slots.push([i % m.grid.cols, Math.floor(i / m.grid.cols)]);

    slots.forEach(([col, row]) => {
      const sx = copies === 3 && col === 0.5 ? (m.width - m.cellW) / 2 : m.mx + col * (m.cellW + m.gx);
      const sy = m.my + row * (m.cellH + m.gy);
      drawResponseSheet(ctx, exam, sx, sy, m.cellW, m.cellH, copies, opt);
    });
    return canvas;
  }

  root.EvaluaCamGeometry = {
    LETTERS,
    LETTER_SHORT_PX,
    LETTER_LONG_PX,
    PX_PER_MM,
    answerGridForQuestions,
    pageGridForCopies,
    pageLayoutMetrics,
    responseSheetAspectForCopies,
    sheetGeometryForCopies,
    hash32,
    examIdentity,
    timingPatternForExam,
    physicalPx,
    responseBubbleMetrics,
    markerSpecsForAspect,
    drawResponseSheet,
    createLetterSheetCanvas
  };
})(typeof self !== 'undefined' ? self : window);
