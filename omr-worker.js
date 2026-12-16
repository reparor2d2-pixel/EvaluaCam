// Web Worker para detección OMR en tiempo real sin congelar la cámara
importScripts('./sheet-geometry.js?v=6.0.2', './omr-core.js?v=6.0.2');

self.onmessage = (event) => {
  const { id, type, buffer, width, height, options } = event.data || {};
  if (type === 'detect') {
    try {
      const rgba = new Uint8ClampedArray(buffer);
      const result = self.EvaluaCamOMRCore.detectSheetFromImageData(rgba, width, height, options);
      self.postMessage({ id, ok: true, result });
    } catch (err) {
      self.postMessage({ id, ok: false, error: String(err?.message || err) });
    }
  }
};
