# EvalúaCam 2.0 (`Escan2`)

Versión modernizada y paralela de **EvalúaCam** diseñada para docentes, manteniendo **100% de compatibilidad** con:
- El mismo **Google Apps Script (`/exec`)** y las carpetas de **Google Drive** ya en uso.
- El mismo **Google OAuth Client ID** (`@nsmquilpue.cl`), sin necesidad de reconfigurar Google Cloud siempre que se publique bajo el mismo usuario de GitHub Pages (`https://reparor2d2-pixel.github.io/Escan2/`).
- Las **hojas de respuesta ya impresas** en `Escan1` (misma geometría de 6 marcadores y firma temporal).

## Principales mejoras frente a `Escan1`
1. **Flujo guiado en 4 pasos** para docentes sin manejo técnico: `1. Pruebas y clave → 2. Imprimir hojas → 3. Corregir con cámara → 4. Notas y resultados`.
2. **Interfaz limpia y móvil-first**: barra inferior para usar con una sola mano, creación rápida de cursos sin salir de la pantalla, clave generada automáticamente y sliders técnicos guardados en paneles avanzados.
3. **Motor OMR mucho más rápido y tolerante**:
   - Corre en un **Web Worker** (`omr-worker.js`) para que la cámara no se congele.
   - Captura en ~300–420 ms de estabilidad (en lugar de ~1.5–2.5 s).
   - Funciona con **4, 5 o 6 marcadores** visibles (no se bloquea si un dedo tapa un marcador central).
   - **Normalización local de iluminación** (imagen integral) para leer correctamente incluso con sombras del aula o de la mano.
4. **Corrección de bugs**:
   - Ya no se borra el nombre del estudiante al corregir manualmente una respuesta dudosa.
   - Renovación de sesión no destructiva al vencer el token de Google (1 hora).
   - "Borrar todo" elimina los resultados también en Google Drive.
   - Caché del Service Worker (`v6.0.0`) alineada con todos los assets.

## Cómo publicar en paralelo sin tocar `Escan1`
1. Crea un repositorio nuevo en GitHub llamado `Escan2` (en la misma cuenta `reparor2d2-pixel`).
2. Sube todo el contenido de esta carpeta `Escan2/` a la rama `main`.
3. En **Settings → Pages**, activa GitHub Pages desde la rama `main` (`/root`).
4. Abre `https://reparor2d2-pixel.github.io/Escan2/` — funcionará en paralelo con tu app actual (`Escan1`) usando el mismo inicio de sesión y los mismos datos en Drive.
