(() => {
  const cfg = window.EVALUACAM_CONFIG || {};
  const domain = String(cfg.institutionalDomain || 'nsmquilpue.cl').toLowerCase();
  const adminEmail = String(cfg.adminEmail || 'c.cari@nsmquilpue.cl').toLowerCase();
  const TOKEN_KEY = 'ec_google_id_token';
  const USER_KEY = 'ec_google_user';

  let currentUser = null;
  let idToken = '';
  let googleInitialized = false;
  let readySettled = false;
  let readyResolve;
  const ready = new Promise(resolve => { readyResolve = resolve; });
  const $ = selector => document.querySelector(selector);

  function settleReady() {
    if (!readySettled) {
      readySettled = true;
      readyResolve();
    }
  }

  function setMessage(message, bad = false) {
    const el = $('#authMessage');
    if (!el) return;
    el.textContent = message || '';
    el.classList.toggle('error', !!bad);
  }

  function showRetry(show = true) {
    const btn = $('#retryGoogleBtn');
    if (btn) btn.hidden = !show;
  }

  function showRenewBanner(show) {
    const banner = $('#sessionRenewBanner');
    if (banner) banner.hidden = !show;
  }

  function decodeJwt(token) {
    try {
      const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      const json = decodeURIComponent(atob(part).split('').map(c => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2)).join(''));
      return JSON.parse(json);
    } catch (_) {
      return null;
    }
  }

  function isConfigured() {
    return !!cfg.googleClientId && !String(cfg.googleClientId).startsWith('PEGAR_');
  }

  function validClaims(claims) {
    if (!claims) return false;
    const email = String(claims.email || '').toLowerCase();
    const hostedDomain = String(claims.hd || '').toLowerCase();
    const audience = String(claims.aud || '');
    const unexpired = Number(claims.exp || 0) * 1000 > Date.now() + 30000;
    return unexpired && claims.email_verified !== false && audience === cfg.googleClientId && hostedDomain === domain && email.endsWith('@' + domain);
  }

  function applyRole(user) {
    currentUser = user || null;
    const admin = !!user && String(user.email || '').toLowerCase() === adminEmail;
    document.body.classList.toggle('is-admin', admin);
    document.body.classList.toggle('is-authenticated', !!user);
    document.querySelectorAll('[data-admin-only]').forEach(el => { el.hidden = !admin; });

    const name = $('#currentUserName');
    const role = $('#currentUserRole');
    const top = $('#topbarAccount');
    if (name) name.textContent = user ? (user.name || user.email) : 'Docente';
    if (role) role.textContent = user ? (admin ? 'Administrador' : 'Docente') : 'Cuenta institucional';
    if (top) top.textContent = user ? user.email : 'Cuenta institucional';

    window.switchEvaluaCamUser?.(user?.uid || 'guest');
    if (user) window.EvaluaCamCloud?.pullInitialData?.();
  }

  function clearSession(showGate = true) {
    idToken = '';
    currentUser = null;
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    applyRole(null);
    showRenewBanner(false);
    const gate = $('#authGate');
    if (gate && showGate) gate.hidden = false;
  }

  function acceptCredential(credential) {
    const claims = decodeJwt(credential);
    if (!validClaims(claims)) {
      clearSession(true);
      setMessage(`La cuenta debe pertenecer al dominio @${domain}.`, true);
      return false;
    }
    idToken = credential;
    const user = {
      uid: String(claims.sub || claims.email),
      email: String(claims.email || '').toLowerCase(),
      name: String(claims.name || claims.email || ''),
      picture: String(claims.picture || '')
    };
    localStorage.setItem(TOKEN_KEY, credential);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
    applyRole(user);
    const gate = $('#authGate');
    if (gate) gate.hidden = true;
    showRenewBanner(false);
    setMessage('');
    showRetry(false);
    return true;
  }

  function handleCredential(response) {
    if (!response || !response.credential) {
      setMessage('Google no entregó una credencial válida.', true);
      return;
    }
    acceptCredential(response.credential);
  }

  function renderGoogleButton() {
    const host = $('#googleSignInButton');
    if (!host || !window.google?.accounts?.id) return false;
    host.replaceChildren();
    google.accounts.id.renderButton(host, {
      type: 'standard',
      theme: 'outline',
      size: 'large',
      text: 'continue_with',
      shape: 'rectangular',
      width: Math.min(340, Math.max(260, host.clientWidth || 320)),
      logo_alignment: 'left',
      locale: 'es'
    });
    return true;
  }

  function initializeGoogle() {
    if (googleInitialized) return true;
    if (!isConfigured()) {
      setMessage('El administrador debe completar google-config.js antes de publicar.', true);
      showRetry(false);
      settleReady();
      return false;
    }
    if (!window.google?.accounts?.id) return false;
    google.accounts.id.initialize({
      client_id: cfg.googleClientId,
      callback: handleCredential,
      auto_select: false,
      cancel_on_tap_outside: false,
      hd: domain,
      context: 'signin',
      ux_mode: 'popup'
    });
    googleInitialized = true;
    renderGoogleButton();
    showRetry(false);
    const saved = localStorage.getItem(TOKEN_KEY) || '';
    if (saved) acceptCredential(saved);
    settleReady();
    return true;
  }

  async function waitForGoogleLibrary(timeoutMs = 15000) {
    if (initializeGoogle()) return true;
    setMessage('Cargando acceso de Google…');
    showRetry(false);
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      await new Promise(resolve => setTimeout(resolve, 250));
      if (initializeGoogle()) return true;
    }
    setMessage('No fue posible cargar el acceso de Google. Recargue la página o desactive bloqueadores para este sitio.', true);
    showRetry(true);
    settleReady();
    return false;
  }

  async function retryGoogle() {
    googleInitialized = false;
    setMessage('Reintentando conexión con Google…');
    showRetry(false);
    const old = document.querySelector('script[data-evaluacam-gsi]');
    if (old) old.remove();
    if (!window.google?.accounts?.id) {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client?hl=es-419';
      script.async = true;
      script.defer = true;
      script.dataset.evaluacamGsi = '1';
      script.onload = () => initializeGoogle();
      script.onerror = () => {
        setMessage('No se pudo conectar con accounts.google.com. Revise su conexión o bloqueadores.', true);
        showRetry(true);
      };
      document.head.appendChild(script);
    }
    await waitForGoogleLibrary(15000);
  }

  // Manejo no destructivo de expiración de token (~1 hora): no bota al docente en medio de un escaneo
  async function getIdToken({ silent = false } = {}) {
    const claims = decodeJwt(idToken);
    if (idToken && validClaims(claims)) {
      showRenewBanner(false);
      return idToken;
    }
    if (currentUser) {
      showRenewBanner(true);
      if (!silent) {
        const gate = $('#authGate');
        if (gate) gate.hidden = false;
        setMessage('Su sesión venció. Ingrese nuevamente con Google para sincronizar.', false);
      }
      return '';
    }
    clearSession(true);
    setMessage('Ingrese con su cuenta institucional de Google.', true);
    return '';
  }

  function openRenewGate() {
    const gate = $('#authGate');
    if (gate) gate.hidden = false;
    renderGoogleButton();
    setMessage('Toque el botón de Google para renovar su acceso sin perder sus datos.');
  }

  function signOut() {
    const email = currentUser?.email || '';
    clearSession(true);
    try {
      google.accounts.id.disableAutoSelect();
      if (email) google.accounts.id.revoke(email, () => {});
    } catch (_) {}
  }

  window.EvaluaCamAuth = {
    ready,
    getIdToken,
    openRenewGate,
    currentUser: () => currentUser,
    isAdmin: () => String(currentUser?.email || '').toLowerCase() === adminEmail,
    signOut
  };
  window.onGoogleLibraryLoad = initializeGoogle;

  window.addEventListener('DOMContentLoaded', () => {
    $('#logoutBtn')?.addEventListener('click', signOut);
    $('#retryGoogleBtn')?.addEventListener('click', retryGoogle);
    $('#renewSessionBtn')?.addEventListener('click', openRenewGate);
    waitForGoogleLibrary();
  });

  window.addEventListener('resize', () => {
    const host = $('#googleSignInButton');
    if (host && googleInitialized && window.google?.accounts?.id) renderGoogleButton();
  });
})();
