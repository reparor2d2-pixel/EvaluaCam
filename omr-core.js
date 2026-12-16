// Motor OMR acelerado y tolerante a sombras / inclinación para EvalúaCam 2.0
// Puede ejecutarse dentro de un Web Worker o directamente en el hilo principal.
((root) => {
  const G = root.EvaluaCamGeometry;
  const LETTERS = G.LETTERS;

  function clamp01(v) { return Math.max(0, Math.min(1, v)); }

  function imageDataToGray(data, width, height) {
    const n = width * height;
    const gray = new Uint8Array(n);
    for (let i = 0, j = 0; j < n; i += 4, j++) {
      gray[j] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
    }
    return gray;
  }

  function frameImageQuality(gray, w, h) {
    const step = Math.max(2, Math.round(Math.min(w, h) / 160));
    let n = 0, sum = 0, sum2 = 0, edges = 0, edgeN = 0;
    for (let y = step; y < h - step; y += step) {
      const row = y * w;
      const nextRow = (y + step) * w;
      for (let x = step; x < w - step; x += step) {
        const g = gray[row + x];
        const gr = gray[row + x + step];
        const gd = gray[nextRow + x];
        n++;
        sum += g;
        sum2 += g * g;
        edges += Math.abs(g - gr) + Math.abs(g - gd);
        edgeN += 2;
      }
    }
    const mean = sum / Math.max(1, n);
    const contrast = Math.sqrt(Math.max(0, sum2 / Math.max(1, n) - mean * mean));
    const sharpness = edges / Math.max(1, edgeN);
    return {
      mean,
      contrast,
      sharpness,
      lightOk: mean > 24 && mean < 252,
      contrastOk: contrast > 12,
      sharpOk: sharpness > 1.45
    };
  }

  function otsuThreshold(gray) {
    const hist = new Uint32Array(256);
    const step = gray.length > 260000 ? 2 : 1;
    let total = 0;
    for (let i = 0; i < gray.length; i += step) {
      hist[gray[i]]++;
      total++;
    }
    let sum = 0;
    for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sumB = 0, wB = 0, best = 115, bestVar = -1;
    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (!wB) continue;
      const wF = total - wB;
      if (!wF) break;
      sumB += t * hist[t];
      const mB = sumB / wB;
      const mF = (sum - sumB) / wF;
      const v = wB * wF * (mB - mF) * (mB - mF);
      if (v > bestVar) { bestVar = v; best = t; }
    }
    return best;
  }

  function componentMarkerCandidates(gray, w, h, threshold) {
    const n = w * h;
    const mask = new Uint8Array(n);
    const stack = new Int32Array(n);
    for (let i = 0; i < n; i++) if (gray[i] < threshold) mask[i] = 1;

    const minArea = Math.max(9, n * 0.000016);
    const maxArea = n * 0.022;
    const candidates = [];

    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const start = y * w + x;
        if (mask[start] !== 1) continue;

        let head = 0, tail = 0;
        stack[tail++] = start;
        mask[start] = 2;
        let count = 0, sumX = 0, sumY = 0, sumG = 0;
        let minX = x, maxX = x, minY = y, maxY = y;

        while (head < tail) {
          const p = stack[head++];
          const py = (p / w) | 0;
          const px = p - py * w;
          count++;
          sumX += px;
          sumY += py;
          sumG += gray[p];
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;

          const y0 = py > 0 ? py - 1 : 0;
          const y1 = py < h - 1 ? py + 1 : h - 1;
          const x0 = px > 0 ? px - 1 : 0;
          const x1 = px < w - 1 ? px + 1 : w - 1;
          for (let ny = y0; ny <= y1; ny++) {
            const row = ny * w;
            for (let nx = x0; nx <= x1; nx++) {
              const q = row + nx;
              if (mask[q] === 1) {
                mask[q] = 2;
                stack[tail++] = q;
              }
            }
          }
        }

        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;
        const boxArea = bw * bh;
        if (boxArea < minArea || boxArea > maxArea || bw < 5 || bh < 5) continue;
        const ratio = bw / bh;
        const fill = count / boxArea;
        if (ratio < 0.55 || ratio > 1.85 || fill < 0.50) continue;

        const pad = Math.max(2, Math.round(Math.max(bw, bh) * 0.7));
        const ox0 = Math.max(0, minX - pad);
        const ox1 = Math.min(w - 1, maxX + pad);
        const oy0 = Math.max(0, minY - pad);
        const oy1 = Math.min(h - 1, maxY + pad);
        let outerSum = 0, outerN = 0, lightN = 0;
        const sampleStep = Math.max(1, Math.floor(Math.max(bw, bh) / 10));

        for (let yy = oy0; yy <= oy1; yy += sampleStep) {
          const row = yy * w;
          for (let xx = ox0; xx <= ox1; xx += sampleStep) {
            if (xx >= minX && xx <= maxX && yy >= minY && yy <= maxY) continue;
            const value = gray[row + xx];
            outerSum += value;
            outerN++;
            if (value > threshold + 20) lightN++;
          }
        }

        const innerMean = sumG / count;
        const outerMean = outerSum / Math.max(1, outerN);
        const contrast = outerMean - innerMean;
        const isolation = lightN / Math.max(1, outerN);
        const square = Math.exp(-Math.abs(Math.log(ratio)) * 1.35);
        const quality = clamp01((fill - 0.34) / 0.56) * square * clamp01((contrast - 11) / 92) * (0.45 + 0.55 * isolation);
        if (contrast < 13 || quality < 0.075) continue;

        candidates.push({
          x: sumX / count,
          y: sumY / count,
          bw,
          bh,
          size: Math.sqrt(boxArea),
          fill,
          ratio,
          contrast,
          isolation,
          innerMean,
          outerMean,
          quality,
          score: Math.sqrt(boxArea) * quality,
          threshold
        });
      }
    }
    return candidates;
  }

  function mergeMarkerCandidates(list) {
    const merged = [];
    list.sort((a, b) => b.score - a.score);
    for (const c of list) {
      let hit = null;
      for (const m of merged) {
        const dist = Math.hypot(c.x - m.x, c.y - m.y);
        const limit = Math.max(3, Math.min(c.size, m.size) * 0.65);
        const ratio = Math.max(c.size, m.size) / Math.max(1, Math.min(c.size, m.size));
        if (dist < limit && ratio < 2.2) { hit = m; break; }
      }
      if (!hit) merged.push({ ...c });
      else if (c.score > hit.score) Object.assign(hit, c);
    }
    return merged.sort((a, b) => b.score - a.score).slice(0, 48);
  }

  function detectMarkerCandidates(gray, w, h) {
    const otsu = otsuThreshold(gray);
    // Dos umbrales complementarios (Otsu + Otsu+28) aceleran ~33% respecto a 3 pasadas
    const t1 = Math.max(62, Math.min(148, otsu));
    const t2 = Math.max(92, Math.min(182, otsu + 28));
    const thresholds = t1 === t2 ? [t1] : [t1, t2];
    const all = [];
    for (const t of thresholds) all.push(...componentMarkerCandidates(gray, w, h, t));
    return { candidates: mergeMarkerCandidates(all), otsu };
  }

  function pointDistance(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  function polygonArea(points) {
    let sum = 0;
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      sum += a.x * b.y - b.x * a.y;
    }
    return sum / 2;
  }

  function isConvexQuad(points) {
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const a = points[i], b = points[(i + 1) % 4], c = points[(i + 2) % 4];
      const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      if (Math.abs(cross) < 1e-5) return false;
      const s = Math.sign(cross);
      if (sign && s !== sign) return false;
      sign = s;
    }
    return true;
  }

  function findMiddleMarker(a, b, candidates, excluded) {
    const vx = b.x - a.x, vy = b.y - a.y;
    const len = Math.hypot(vx, vy), len2 = len * len;
    const tol = Math.max(3.5, len * 0.045);
    let best = null;
    for (const c of candidates) {
      if (excluded.has(c)) continue;
      const t = ((c.x - a.x) * vx + (c.y - a.y) * vy) / len2;
      // El marcador central siempre está cerca de la mitad exacta (~0.515)
      if (t < 0.38 || t > 0.62) continue;
      const perp = Math.abs(vy * (c.x - a.x) - vx * (c.y - a.y)) / len;
      if (perp > tol) continue;
      const sizeRatio = Math.max(c.size, (a.size + b.size) / 2) / Math.max(1, Math.min(c.size, (a.size + b.size) / 2));
      if (sizeRatio > 1.85) continue;
      const score = clamp01(1 - perp / tol) * 0.40
        + clamp01(1 - Math.abs(t - 0.5) / 0.14) * 0.30
        + clamp01(1 - Math.abs(Math.log(sizeRatio)) / 0.62) * 0.15
        + c.quality * 0.15;
      if (!best || score > best.score) best = { point: c, t, perp, score };
    }
    return best;
  }

  function buildSideHypotheses(candidates, w, h) {
    const points = candidates.slice(0, 38);
    const minLen = Math.min(w, h) * 0.13;
    const diag = Math.hypot(w, h);
    const sides = [];
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) {
        const a = points[i], b = points[j];
        const len = pointDistance(a, b);
        if (len < minLen || len > diag * 0.98) continue;
        const sizeRatio = Math.max(a.size, b.size) / Math.max(1, Math.min(a.size, b.size));
        if (sizeRatio > 3.0) continue;
        const mid = findMiddleMarker(a, b, points, new Set([a, b]));
        const score = (len / diag) * 0.34 + (a.quality + b.quality) * 0.22 + (mid ? mid.score * 0.34 : 0.06);
        sides.push({ a, b, mid: mid?.point || null, midScore: mid?.score || 0, len, score });
      }
    }
    return sides.sort((a, b) => b.score - a.score).slice(0, 150);
  }

  function solveLinear(A, b) {
    const n = b.length;
    for (let i = 0; i < n; i++) {
      let m = i;
      for (let j = i + 1; j < n; j++) if (Math.abs(A[j][i]) > Math.abs(A[m][i])) m = j;
      [A[i], A[m]] = [A[m], A[i]];
      [b[i], b[m]] = [b[m], b[i]];
      const p = A[i][i];
      if (Math.abs(p) < 1e-10) return null;
      for (let k = i; k < n; k++) A[i][k] /= p;
      b[i] /= p;
      for (let j = 0; j < n; j++) {
        if (j !== i) {
          const f = A[j][i];
          for (let k = i; k < n; k++) A[j][k] -= f * A[i][k];
          b[j] -= f * b[i];
        }
      }
    }
    return b;
  }

  function homographyLeastSquares(canonical, source) {
    if (canonical.length < 4 || canonical.length !== source.length) return null;
    const rows = [], values = [];
    for (let i = 0; i < canonical.length; i++) {
      const u = canonical[i].x, v = canonical[i].y, x = source[i].x, y = source[i].y;
      rows.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
      values.push(x);
      rows.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
      values.push(y);
    }
    const ata = Array.from({ length: 8 }, () => Array(8).fill(0));
    const atb = Array(8).fill(0);
    for (let r = 0; r < rows.length; r++) {
      for (let i = 0; i < 8; i++) {
        atb[i] += rows[r][i] * values[r];
        for (let j = 0; j < 8; j++) ata[i][j] += rows[r][i] * rows[r][j];
      }
    }
    return solveLinear(ata, atb);
  }

  function mapHomography(H, u, v) {
    const den = H[6] * u + H[7] * v + 1;
    if (Math.abs(den) < 1e-9) return null;
    return { x: (H[0] * u + H[1] * v + H[2]) / den, y: (H[3] * u + H[4] * v + H[5]) / den };
  }

  function sampleMappedDarkRatioGray(gray, w, h, H, u0, v0, u1, v1, cols = 14, rows = 44, thresh = 152) {
    let dark = 0, total = 0;
    for (let j = 0; j < rows; j++) {
      const v = v0 + ((v1 - v0) * (j + 0.5)) / rows;
      for (let i = 0; i < cols; i++) {
        const u = u0 + ((u1 - u0) * (i + 0.5)) / cols;
        const p = mapHomography(H, u, v);
        if (!p) continue;
        const x = Math.round(p.x), y = Math.round(p.y);
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        if (gray[y * w + x] < thresh) dark++;
        total++;
      }
    }
    return total ? dark / total : 0;
  }

  function timingSignatureEvidence(gray, w, h, H, timingPattern, copies = 1, thresh = 152) {
    const g = G.sheetGeometryForCopies(copies);
    const x = g.timingX, y0 = g.timingTop, step = g.timingStep, barH = g.timingBarH, mark = g.marker;
    let sum = 0, min = 1;
    for (let i = 0; i < timingPattern.length; i++) {
      const f = timingPattern[i];
      const y = y0 + i * step;
      const dark = sampleMappedDarkRatioGray(gray, w, h, H, x + mark * 0.03, y - barH * 0.10, x + mark * Math.max(0.14, f - 0.045), y + barH * 1.10, 12, 4, thresh);
      const tail = sampleMappedDarkRatioGray(gray, w, h, H, x + mark * Math.min(1.02, f + 0.06), y - barH * 0.10, x + mark * 1.12, y + barH * 1.10, 7, 4, thresh);
      const gap = sampleMappedDarkRatioGray(gray, w, h, H, x - mark * 0.03, y + barH * 1.20, x + mark * 1.12, y + step * 0.72, 9, 3, thresh);
      const darkScore = clamp01((dark - 0.12) / 0.52);
      const tailScore = clamp01((0.38 - tail) / 0.38);
      const gapScore = clamp01((0.33 - gap) / 0.33);
      const score = darkScore * (0.72 + 0.18 * tailScore + 0.10 * gapScore);
      sum += score;
      min = Math.min(min, score);
    }
    const average = sum / timingPattern.length;
    return { score: average * 0.90 + min * 0.10, average, min };
  }

  function orientationEvidence(gray, w, h, H, timingPattern, copies = 1, thresh = 152) {
    const g = G.sheetGeometryForCopies(copies);
    const y1 = Math.min(0.94, g.timingTop + g.timingStep * 10 + g.timingBarH);
    const x0 = Math.max(0.004, g.timingX - g.marker * 0.08);
    const x1 = Math.min(0.15, g.timingX + g.marker * 1.18);
    const rx0 = 1 - x1, rx1 = 1 - x0;
    const expected = sampleMappedDarkRatioGray(gray, w, h, H, x0, g.timingTop - g.timingBarH, x1, y1, 14, 44, thresh);
    const controls = [
      sampleMappedDarkRatioGray(gray, w, h, H, rx0, g.timingTop - g.timingBarH, rx1, y1, 12, 36, thresh),
      sampleMappedDarkRatioGray(gray, w, h, H, x0, 0.16, x1, 0.40, 10, 24, thresh),
      sampleMappedDarkRatioGray(gray, w, h, H, rx0, 0.16, rx1, 0.40, 10, 24, thresh)
    ];
    const other = Math.max(...controls);
    const raw = expected - other * 0.82;
    const signature = timingSignatureEvidence(gray, w, h, H, timingPattern, copies, thresh);
    const evidence = clamp01((raw - 0.010) / 0.14) * 0.35 + signature.score * 0.65;
    return { expected, other, raw, signature: signature.score, signatureMin: signature.min, evidence };
  }

  function orientationMappings(pattern, aspect, copies = 1) {
    const specs = G.markerSpecsForAspect(aspect, copies);
    const byId = Object.fromEntries(specs.map(p => [p.id, p]));
    const { a0, a1, am, b0, b1, bm } = pattern;
    const make = (lt, lm, lb, rt, rm, rb) => {
      const pairs = [];
      for (const [id, p] of [['tl', lt], ['tr', rt], ['ml', lm], ['mr', rm], ['bl', lb], ['br', rb]]) {
        if (p) pairs.push({ id, canonical: { x: byId[id].x, y: byId[id].y }, source: { x: p.x, y: p.y } });
      }
      return pairs;
    };
    return [
      make(a0, am, a1, b0, bm, b1),
      make(b0, bm, b1, a0, am, a1),
      make(a1, am, a0, b1, bm, b0),
      make(b1, bm, b0, a1, am, a0)
    ];
  }

  function findBestMarkerPattern(candidates, gray, w, h, aspectOptions, timingPattern, otsu) {
    const sides = buildSideHypotheses(candidates, w, h);
    const patterns = [];
    const sampleThresh = Math.max(125, Math.min(185, otsu + 24));

    for (let i = 0; i < sides.length; i++) {
      for (let j = i + 1; j < sides.length; j++) {
        const A = sides[i], B = sides[j];
        if (A.a === B.a || A.a === B.b || A.b === B.a || A.b === B.b) continue;
        let a0 = A.a, a1 = A.b, b0 = B.a, b1 = B.b, bm = B.mid;
        const same = pointDistance(a0, b0) + pointDistance(a1, b1);
        const flip = pointDistance(a0, b1) + pointDistance(a1, b0);
        if (flip < same) [b0, b1] = [b1, b0];

        const quad = [a0, b0, b1, a1];
        if (!isConvexQuad(quad)) continue;
        const area = Math.abs(polygonArea(quad));
        const coverage = area / (w * h);
        if (coverage < 0.020) continue;

        const lenA = pointDistance(a0, a1), lenB = pointDistance(b0, b1);
        const topW = pointDistance(a0, b0), bottomW = pointDistance(a1, b1);
        const avgH = (lenA + lenB) / 2, avgW = (topW + bottomW) / 2;
        if (Math.min(avgH, avgW) < Math.min(w, h) * 0.08) continue;

        const av = { x: (a1.x - a0.x) / lenA, y: (a1.y - a0.y) / lenA };
        const bv = { x: (b1.x - b0.x) / lenB, y: (b1.y - b0.y) / lenB };
        const dot = Math.max(-1, Math.min(1, av.x * bv.x + av.y * bv.y));
        const angle = Math.acos(dot);
        if (angle > 0.45) continue;

        // Verificar también que el borde superior y el inferior sean aproximadamente paralelos (evita trapecios falsos con burbujas)
        const tv = { x: (b0.x - a0.x) / Math.max(1, topW), y: (b0.y - a0.y) / Math.max(1, topW) };
        const mv = { x: (b1.x - a1.x) / Math.max(1, bottomW), y: (b1.y - a1.y) / Math.max(1, bottomW) };
        const tbDot = Math.max(-1, Math.min(1, tv.x * mv.x + tv.y * mv.y));
        const tbAngle = Math.acos(tbDot);
        if (tbAngle > 0.45) continue;

        const sideRatio = Math.max(lenA, lenB) / Math.max(1, Math.min(lenA, lenB));
        const widthRatio = Math.max(topW, bottomW) / Math.max(1, Math.min(topW, bottomW));
        if (sideRatio > 1.55 || widthRatio > 1.65) continue;

        const observedAspect = avgW / avgH;
        let bestFormat = null;
        for (const option of aspectOptions) {
          const err = Math.abs(Math.log(observedAspect / option.aspect));
          if (!bestFormat || err < bestFormat.error) bestFormat = { ...option, error: err };
        }
        if (!bestFormat || bestFormat.error > 0.72) continue;

        const midA = A.mid, midB = bm;
        const midCount = (midA ? 1 : 0) + (midB ? 1 : 0);
        const markerSet = [a0, a1, b0, b1, midA, midB].filter(Boolean);
        const sizes = markerSet.map(p => p.size);
        const allSizeRatio = Math.max(...sizes) / Math.max(1, Math.min(...sizes));
        if (allSizeRatio > 2.2) continue;
        const sizeScore = Math.exp(-Math.abs(Math.log(allSizeRatio)) * 1.65);
        const markerBackground = markerSet.reduce((s, p) => s + (p.outerMean || 0), 0) / markerSet.length;

        const coverageScore = clamp01((coverage - 0.025) / 0.38);
        const angleScore = clamp01(1 - Math.max(angle, tbAngle) / 0.45);
        const sideScore = clamp01(1 - Math.abs(Math.log(sideRatio)) / 0.45);
        const widthScore = clamp01(1 - Math.abs(Math.log(widthRatio)) / 0.50);
        const aspectScore = Math.exp(-bestFormat.error * 1.9);
        const markerQuality = markerSet.reduce((s, p) => s + p.quality, 0) / (4 + midCount);
        const midScore = midCount / 2;

        const geom = 0.20 * coverageScore + 0.14 * angleScore + 0.08 * sideScore
          + 0.08 * widthScore + 0.14 * aspectScore + 0.12 * markerQuality
          + 0.12 * midScore + 0.12 * sizeScore;

        patterns.push({
          a0, a1, am: midA, b0, b1, bm: midB,
          coverage, observedAspect, format: bestFormat,
          markerCount: 4 + midCount, markerBackground, geom, quad
        });
      }
    }

    patterns.sort((a, b) => b.geom - a.geom);
    let best = null;
    for (const p of patterns.slice(0, 14)) {
      const diag = Math.hypot(p.quad[0].x - p.quad[2].x, p.quad[0].y - p.quad[2].y);
      for (const mapping of orientationMappings(p, p.format.aspect, p.format.copies)) {
        const H = homographyLeastSquares(mapping.map(x => x.canonical), mapping.map(x => x.source));
        if (!H) continue;
        // Verificar error de reproyección cuando hay 5 o 6 marcadores (descarta falsos positivos)
        if (mapping.length >= 5) {
          let maxErr = 0;
          for (const pair of mapping) {
            const proj = mapHomography(H, pair.canonical.x, pair.canonical.y);
            if (!proj) { maxErr = Infinity; break; }
            const err = Math.hypot(proj.x - pair.source.x, proj.y - pair.source.y);
            if (err > maxErr) maxErr = err;
          }
          if (maxErr > Math.max(6, diag * 0.032)) continue;
        }
        const orientation = orientationEvidence(gray, w, h, H, timingPattern, p.format.copies, sampleThresh);
        const confidence = clamp01(p.geom * 0.72 + orientation.evidence * 0.23 + (p.markerCount / 6) * 0.05);
        const score = confidence + orientation.raw * 0.65;
        if (!best || score > best.score) {
          best = { ...p, mapping, H, orientation, confidence, score };
        }
      }
    }
    return best;
  }

  function detectSheetFromImageData(rgbaData, width, height, options = {}) {
    const mode = Number(options.scanCopies || 0);
    const timingPattern = options.timingPattern || [0.6, 0.5, 0.8, 0.4, 0.7, 0.5, 0.9, 0.6, 0.45, 0.75];
    const values = mode ? [mode] : [1, 2, 3, 4];
    const aspectOptions = values.map(copies => ({ copies, aspect: G.responseSheetAspectForCopies(copies) }));

    const gray = imageDataToGray(rgbaData, width, height);
    const frameQuality = frameImageQuality(gray, width, height);
    const markerData = detectMarkerCandidates(gray, width, height);
    const pattern = findBestMarkerPattern(markerData.candidates, gray, width, height, aspectOptions, timingPattern, markerData.otsu);

    if (!pattern) {
      return { ok: false, frameQuality, candidateCount: markerData.candidates.length, markerCount: 0, confidence: 0 };
    }

    const sourceById = Object.fromEntries(pattern.mapping.map(p => [p.id, p.source]));
    const normalize = p => p ? ({ x: p.x / width, y: p.y / height }) : null;
    const markers = ['tl', 'tr', 'ml', 'mr', 'bl', 'br'].map(id => normalize(sourceById[id]));
    const corners = [markers[0], markers[1], markers[5], markers[4]];
    const canonicalSources = pattern.mapping.map(p => ({
      id: p.id, u: p.canonical.x, v: p.canonical.y, x: p.source.x / width, y: p.source.y / height
    }));

    const paperEvidence = pattern.markerBackground > 180 || (pattern.markerBackground - frameQuality.mean) > 16;
    const timingVerified = pattern.orientation.signature > 0.34 || (pattern.orientation.raw > 0.11 && pattern.orientation.expected > 0.11);
    // Permite captura con 4, 5 o 6 marcadores (antes exigía 5 en el bucle en vivo)
    const captureReady = pattern.confidence > 0.32 && pattern.coverage > 0.025 && paperEvidence && pattern.markerCount >= 4;

    return {
      ok: pattern.confidence > 0.25,
      frameQuality,
      candidateCount: markerData.candidates.length,
      markers,
      corners,
      canonicalSources,
      markerCount: pattern.markerCount,
      confidence: pattern.confidence,
      coverage: pattern.coverage,
      markerBackground: pattern.markerBackground,
      paperEvidence,
      timingScore: pattern.orientation.raw,
      timingDensity: pattern.orientation.expected,
      timingSignature: pattern.orientation.signature,
      timingVerified,
      captureReady,
      copies: pattern.format.copies,
      aspect: pattern.format.aspect,
      sourceAspect: width / height
    };
  }

  // Normalización local de iluminación mediante imagen integral (elimina sombras de la mano o del aula)
  function normalizeLocalIllumination(gray, w, h, radius = 26) {
    const iw = w + 1;
    const integral = new Float64Array(iw * (h + 1));
    for (let y = 0; y < h; y++) {
      let rowSum = 0;
      const srcRow = y * w;
      const intRow = (y + 1) * iw;
      const prevRow = y * iw;
      for (let x = 0; x < w; x++) {
        rowSum += gray[srcRow + x];
        integral[intRow + x + 1] = integral[prevRow + x + 1] + rowSum;
      }
    }

    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(h - 1, y + radius);
      const row0 = y0 * iw;
      const row1 = (y1 + 1) * iw;
      const outRow = y * w;
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - radius);
        const x1 = Math.min(w - 1, x + radius);
        const area = (x1 - x0 + 1) * (y1 - y0 + 1);
        const localMean = (integral[row1 + x1 + 1] - integral[row0 + x1 + 1] - integral[row1 + x0] + integral[row0 + x0]) / area;
        const val = gray[outRow + x];
        // Normaliza respecto al fondo local para que un círculo marcado en sombra tenga igual contraste que uno iluminado
        const norm = (val / Math.max(32, localMean)) * 235;
        out[outRow + x] = norm < 0 ? 0 : norm > 255 ? 255 : norm | 0;
      }
    }
    return out;
  }

  function bubbleFillScoreGray(normGray, w, h, cx, cy, r) {
    let innerSum = 0, innerN = 0, innerDark = 0, bgSum = 0, bgN = 0;
    const step = Math.max(1, Math.floor(r / 7));
    const innerR = r * 0.74;
    const outer0 = r * 1.18;
    const outer1 = r * 1.52;

    for (let yy = -outer1; yy <= outer1; yy += step) {
      const py = Math.max(0, Math.min(h - 1, Math.round(cy + yy)));
      const row = py * w;
      for (let xx = -outer1; xx <= outer1; xx += step) {
        const rr = Math.hypot(xx, yy);
        const px = Math.max(0, Math.min(w - 1, Math.round(cx + xx)));
        const g = normGray[row + px];
        if (rr < innerR && !(Math.abs(xx) < r * 0.15 && Math.abs(yy) < r * 0.36)) {
          innerSum += g;
          innerN++;
        } else if (rr > outer0 && rr < outer1) {
          bgSum += g;
          bgN++;
        }
      }
    }

    const bg = bgSum / Math.max(1, bgN);
    const inner = innerSum / Math.max(1, innerN);
    for (let yy = -innerR; yy <= innerR; yy += step) {
      const py = Math.max(0, Math.min(h - 1, Math.round(cy + yy)));
      const row = py * w;
      for (let xx = -innerR; xx <= innerR; xx += step) {
        const rr = Math.hypot(xx, yy);
        if (rr >= innerR || (Math.abs(xx) < r * 0.15 && Math.abs(yy) < r * 0.36)) continue;
        const px = Math.max(0, Math.min(w - 1, Math.round(cx + xx)));
        if (normGray[row + px] < bg - 24) innerDark++;
      }
    }
    return Math.max(0, bg - inner) + (innerDark / Math.max(1, innerN)) * 70;
  }

  function robustBubbleScore(normGray, w, h, cx, cy, r) {
    const offsets = [[0, 0], [-0.11, 0], [0.11, 0], [0, -0.11], [0, 0.11]];
    const values = offsets.map(([ox, oy]) => bubbleFillScoreGray(normGray, w, h, cx + ox * r, cy + oy * r, r));
    values.sort((a, b) => a - b);
    return values[2] * 0.55 + values[3] * 0.30 + values[4] * 0.15;
  }

  function median(values) {
    const a = [...values].sort((x, y) => x - y);
    const m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }

  function readAnswersFromRectifiedRgba(rgbaData, w, h, copies, exam, options = {}) {
    const rawGray = imageDataToGray(rgbaData, w, h);
    const normGray = normalizeLocalIllumination(rawGray, w, h, Math.max(18, Math.round(w * 0.032)));

    const sens = options.sensitivity || 'normal';
    const minScore = sens === 'high' ? 20 : sens === 'low' ? 40 : 28;
    const minGap = sens === 'high' ? 5 : sens === 'low' ? 13 : 8;
    const bubbleScale = Math.max(0.80, Math.min(1.35, (+(options.bubbleSize || 124)) / 124));

    const g = G.sheetGeometryForCopies(copies);
    const grid = G.answerGridForQuestions(exam.questions, copies);
    const { cols, rows } = grid;
    const left = w * g.safeLeft;
    const right = w * g.safeRight;
    const usable = right - left;
    const top = h * g.answerTop;
    const bottom = h * g.answerBottom;
    const colW = usable / cols;
    const availableH = bottom - top;
    const targetPitch = G.physicalPx(copies === 1 ? 14.0 : copies === 2 ? 11.0 : 7.4, copies, w);
    const rowH = Math.min(availableH / rows, targetPitch);
    const blockH = rowH * rows;
    const startY = top + Math.max(0, (availableH - blockH) * 0.14);

    const answers = [];
    const scores = [];
    let ambiguous = 0;

    for (let q = 0; q < exam.questions; q++) {
      const col = Math.floor(q / rows);
      const row = q % rows;
      const baseX = left + col * colW;
      const cy = startY + row * rowH + rowH * 0.50;
      const bm = G.responseBubbleMetrics(copies, exam.questions, cols, rowH, colW, w, exam.options);
      const optionStart = baseX + colW * bm.optionStartRatio;
      const optionGap = bm.optionGap;
      const r = Math.max(7, bm.radius * bubbleScale * 0.86);

      let best = -1, bestScore = -1, second = -1;
      const optionScores = [];
      for (let o = 0; o < exam.options; o++) {
        const score = robustBubbleScore(normGray, w, h, optionStart + o * optionGap, cy, r);
        optionScores.push(score);
        if (score > bestScore) { second = bestScore; bestScore = score; best = o; }
        else if (score > second) second = score;
      }

      const baseline = median(optionScores);
      const confidence = bestScore - second;
      const relative = bestScore - baseline;
      const adaptiveMin = Math.max(minScore, baseline + 10);
      const adaptiveGap = Math.max(minGap, Math.min(18, relative * 0.34));
      const solidRead = bestScore >= adaptiveMin && confidence >= adaptiveGap && relative >= 12;
      const multiMarked = bestScore >= adaptiveMin && second >= adaptiveMin * 0.94 && confidence < adaptiveGap && relative >= 10;

      if (solidRead) answers.push(LETTERS[best]);
      else if (multiMarked) { answers.push('*'); ambiguous++; }
      else {
        answers.push('');
        if (bestScore >= adaptiveMin * 0.78 || relative >= 8) ambiguous++;
      }

      scores.push({
        best, bestScore, second, confidence, relative, baseline, optionScores,
        multiMarked, uncertain: !solidRead || multiMarked
      });
    }

    return { answers, ambiguous, scores };
  }

  root.EvaluaCamOMRCore = {
    imageDataToGray,
    homographyLeastSquares,
    mapHomography,
    orientationEvidence,
    detectSheetFromImageData,
    readAnswersFromRectifiedRgba
  };
})(typeof self !== 'undefined' ? self : window);
