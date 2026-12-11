// js/auth.js
// Autenticazione unificata, registrazione agenzia, controllo ruoli, stato account e UI auth

(function () {
  const ALLOWED_ROLES = ['agency_admin', 'agent', 'warehouse'];

  function resolveSupabaseClient() {
    if (typeof window.getSupabaseClient === 'function') {
      const client = window.getSupabaseClient();
      if (client) return client;
    }
    if (window.sbClient) {
      return window.sbClient;
    }
    throw new Error('Client Supabase non inizializzato. Controlla js/supabase-client.js.');
  }

  function formatError(err) {
    if (!err) return 'Errore sconosciuto';
    if (typeof window.translateSupabaseError === 'function') {
      return window.translateSupabaseError(err);
    }
    if (typeof window.mapSupabaseErrorToItalian === 'function') {
      return window.mapSupabaseErrorToItalian(err);
    }
    return err.message || String(err);
  }

  async function ensureAgencyAndProfileForUser(sb, user, meta = {}) {
    if (!user || !user.id) {
      throw new Error('Utente non valido.');
    }

    const { data: existingProfile, error: profSelectError } = await sb
      .from('profiles')
      .select('id, agency_id, full_name, email, role, is_active, avatar_url')
      .eq('id', user.id)
      .maybeSingle();

    if (profSelectError) {
      throw new Error('Errore durante la lettura del profilo: ' + formatError(profSelectError));
    }

    if (existingProfile && existingProfile.agency_id) {
      return existingProfile;
    }

    const email = (meta.email || user.email || '').trim().toLowerCase();
    const agencyName =
      (meta.agencyName || user.user_metadata?.agency_name || '').trim() ||
      (email ? `Agenzia ${email.split('@')[0]}` : 'Nuova Agenzia');
    const vatNumber = ((meta.vatNumber || user.user_metadata?.vat_number || '') + '').trim().toUpperCase() || null;
    const fullName =
      (meta.fullName || user.user_metadata?.full_name || '').trim() ||
      (email ? email.split('@')[0] : 'Referente Agenzia');

    const { data: agencyRow, error: agencyError } = await sb
      .from('agencies')
      .insert({
        name: agencyName,
        vat_number: vatNumber,
        contact_email: email,
        status: 'active'
      })
      .select('id')
      .single();

    if (agencyError) {
      throw new Error('Impossibile creare l’agenzia nel database: ' + formatError(agencyError));
    }

    const { data: profileRow, error: profileError } = await sb
      .from('profiles')
      .upsert(
        {
          id: user.id,
          agency_id: agencyRow.id,
          full_name: fullName,
          email,
          role: 'agency_admin',
          is_active: true,
          avatar_url: null
        },
        { onConflict: 'id' }
      )
      .select('id, agency_id, full_name, email, role, is_active, avatar_url')
      .single();

    if (profileError) {
      throw new Error('Impossibile creare il profilo utente nel database: ' + formatError(profileError));
    }

    return profileRow;
  }

  async function registerNewAgency({ agencyName, vatNumber, fullName, email, password, address, phone }) {
    const sb = resolveSupabaseClient();
    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanAgencyName = (agencyName || '').trim();
    const cleanVat = (vatNumber || '').trim().toUpperCase();
    const cleanFullName = (fullName || '').trim();

    if (!cleanAgencyName || !cleanFullName || !cleanEmail || !password) {
      throw new Error('Compila tutti i campi obbligatori per registrare l’agenzia.');
    }

    const { data: authData, error: authError } = await sb.auth.signUp({
      email: cleanEmail,
      password,
      options: {
        data: {
          role: 'agency_admin',
          agency_name: cleanAgencyName,
          vat_number: cleanVat,
          full_name: cleanFullName,
          address: (address || '').trim() || null,
          phone: (phone || '').trim() || null
        }
      }
    });

    if (authError) {
      throw new Error(formatError(authError));
    }

    const user = authData && authData.user ? authData.user : null;
    if (!user) {
      throw new Error('Registrazione non completata: utente non restituito da Supabase Auth.');
    }

    let profile = null;
    if (authData.session) {
      profile = await ensureAgencyAndProfileForUser(sb, user, {
        agencyName: cleanAgencyName,
        vatNumber: cleanVat,
        fullName: cleanFullName,
        email: cleanEmail
      });

      if ((address || phone) && profile && profile.agency_id) {
        const updatePayload = {};
        if (address) updatePayload.address = address.trim();
        if (phone) updatePayload.phone = phone.trim();
        if (Object.keys(updatePayload).length) {
          await sb.from('agencies').update(updatePayload).eq('id', profile.agency_id);
        }
      }
    }

    return {
      user,
      profile,
      requiresEmailConfirmation: !authData.session
    };
  }

  async function loginUser(email, password) {
    const sb = resolveSupabaseClient();
    const cleanEmail = (email || '').trim().toLowerCase();

    const { data: authData, error: authError } = await sb.auth.signInWithPassword({
      email: cleanEmail,
      password
    });

    if (authError) {
      throw new Error(formatError(authError));
    }

    const user = authData && authData.user ? authData.user : null;
    if (!user) {
      throw new Error('Sessione non valida dopo l’accesso.');
    }

    const profile = await ensureAgencyAndProfileForUser(sb, user, { email: cleanEmail });

    if (!ALLOWED_ROLES.includes(profile.role)) {
      await sb.auth.signOut();
      throw new Error('Ruolo account non autorizzato per questo portale.');
    }

    if (profile.is_active === false) {
      await sb.auth.signOut();
      throw new Error('Questo account è stato sospeso o disattivato dall’agenzia.');
    }

    const { data: agency, error: agencyError } = await sb
      .from('agencies')
      .select('id, name, vat_number, address, phone, contact_email, status, created_at')
      .eq('id', profile.agency_id)
      .single();

    if (agencyError || !agency) {
      await sb.auth.signOut();
      throw new Error('Agenzia associata al profilo non trovata nel database.');
    }

    if (agency.status && agency.status !== 'active') {
      await sb.auth.signOut();
      throw new Error('L’agenzia associata a questo account non è attualmente attiva.');
    }

    const context = {
      user,
      profile,
      agency,
      role: profile.role
    };

    window.currentAuthContext = context;
    return context;
  }

  async function getCurrentSessionContext() {
    const sb = resolveSupabaseClient();
    const { data, error } = await sb.auth.getSession();

    if (error || !data || !data.session || !data.session.user) {
      window.currentAuthContext = null;
      return null;
    }

    const user = data.session.user;
    const profile = await ensureAgencyAndProfileForUser(sb, user, { email: user.email });

    if (!ALLOWED_ROLES.includes(profile.role) || profile.is_active === false) {
      window.currentAuthContext = null;
      return null;
    }

    const { data: agency } = await sb
      .from('agencies')
      .select('id, name, vat_number, address, phone, contact_email, status, created_at')
      .eq('id', profile.agency_id)
      .maybeSingle();

    if (!agency || (agency.status && agency.status !== 'active')) {
      window.currentAuthContext = null;
      return null;
    }

    const context = {
      user,
      profile,
      agency,
      role: profile.role
    };

    window.currentAuthContext = context;
    return context;
  }

  async function logoutUser() {
    const sb = resolveSupabaseClient();
    const { error } = await sb.auth.signOut();
    window.currentAuthContext = null;
    if (error) {
      throw new Error(formatError(error));
    }
  }

  async function sendPasswordResetEmail(email) {
    const sb = resolveSupabaseClient();
    const cleanEmail = (email || '').trim().toLowerCase();
    const { error } = await sb.auth.resetPasswordForEmail(cleanEmail, {
      redirectTo: window.location.origin + window.location.pathname
    });

    if (error) {
      throw new Error(formatError(error));
    }
  }

  function switchAuthTab(tab) {
    const isLogin = tab === 'login';
    document.getElementById('auth-login-form')?.classList.toggle('hidden', !isLogin);
    document.getElementById('auth-register-form')?.classList.toggle('hidden', isLogin);
    document.getElementById('auth-verify-box')?.classList.add('hidden');

    const tabLogin = document.getElementById('auth-tab-login');
    const tabReg = document.getElementById('auth-tab-register');
    if (tabLogin) {
      tabLogin.className = isLogin
        ? 'py-2.5 rounded-xl text-xs font-extrabold transition bg-white text-ios-ink shadow-2xs'
        : 'py-2.5 rounded-xl text-xs font-extrabold transition text-ios-muted hover:text-ios-ink';
    }
    if (tabReg) {
      tabReg.className = !isLogin
        ? 'py-2.5 rounded-xl text-xs font-extrabold transition bg-white text-ios-ink shadow-2xs'
        : 'py-2.5 rounded-xl text-xs font-extrabold transition text-ios-muted hover:text-ios-ink';
    }
  }

  function loadRememberedCredentials() {
    try {
      const raw = localStorage.getItem(REMEMBER_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (data && data.email) {
        const emailEl = document.getElementById('login-email');
        const remEl = document.getElementById('login-remember');
        if (emailEl) emailEl.value = data.email;
        if (remEl) remEl.checked = true;
      }
    } catch (e) {}
  }

  function saveRememberedCredentials(email, remember) {
    try {
      if (remember) {
        localStorage.setItem(REMEMBER_KEY, JSON.stringify({ email }));
      } else {
        localStorage.removeItem(REMEMBER_KEY);
      }
    } catch (e) {}
  }

  async function applySupabaseSessionContext(sessionCtx) {
    if (!sessionCtx || !sessionCtx.profile) return null;
    const uiRole = sessionCtx.profile.role === 'agency_admin' ? 'admin' : sessionCtx.profile.role;
    appState.session = {
      role: uiRole,
      agencyId: sessionCtx.profile.agency_id,
      agentId: uiRole === 'agent' ? sessionCtx.profile.id : null
    };
    await syncWorkspaceIntoAppState();

    document.documentElement.classList.remove('is-public-share-boot');
    document.getElementById('view-public-welcome')?.classList.add('hidden');
    window.isPublicShareMode = false;
    window.publicShareAgentId = null;
    if (typeof isPublicShareMode !== 'undefined') isPublicShareMode = false;
    if (typeof publicShareAgentId !== 'undefined') publicShareAgentId = null;
    if (typeof isAdminCatalogPreview !== 'undefined') isAdminCatalogPreview = false;

    if (uiRole === 'agent') {
      openCatalogScreen();
    } else {
      openBackendScreen();
    }
    return sessionCtx;
  }

  async function restorePortalSession() {
    try {
      if (typeof getCurrentSessionContext === 'function') {
        return await getCurrentSessionContext();
      }
      if (!window.sbClient || !window.sbClient.auth) return null;
      const { data, error } = await window.sbClient.auth.getSession();
      if (error || !data?.session?.user) return null;
      const user = data.session.user;
      const { data: profile } = await window.sbClient
        .from('profiles')
        .select('id, agency_id, full_name, email, role, is_active, avatar_url')
        .eq('id', user.id)
        .maybeSingle();
      if (!profile || !profile.agency_id || profile.is_active === false) return null;
      return { user, profile, role: profile.role };
    } catch (err) {
      console.warn('Ripristino sessione non riuscito:', err);
      return null;
    }
  }

  async function handleLoginSubmit(e) {
    e.preventDefault();
    const btn = document.getElementById('btn-auth-login-submit');
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;
    const remember = document.getElementById('login-remember').checked;

    const runAction = typeof window.runGuardedAction === 'function' ? window.runGuardedAction : async (b, fn) => fn();

    await runAction(btn, async () => {
      try {
        const ctx = await loginUser(email, password);
        saveRememberedCredentials(email, remember);
        await applySupabaseSessionContext(ctx);
      } catch (err) {
        showToast(err.message || 'Errore durante l’accesso');
      }
    }, 'Accesso in corso...');
  }

  function openPasswordRecoveryModal() {
    document.getElementById('rec-email').value = document.getElementById('login-email').value || '';
    document.getElementById('rec-new-password').value = '';
    document.getElementById('modal-password-recovery').classList.remove('hidden');
  }

  async function handlePasswordRecoverySubmit(e) {
    e.preventDefault();
    const targetEmail = document.getElementById('rec-email').value.trim();
    if (!targetEmail || !window.sbClient) return;

    const { error } = await window.sbClient.auth.resetPasswordForEmail(targetEmail, {
      redirectTo: window.location.origin + window.location.pathname
    });
    if (error) {
      showToast(mapSupabaseErrorToItalian(error));
      return;
    }
    closeModal('modal-password-recovery');
    showToast('Email di reimpostazione password inviata a ' + targetEmail);
  }

  function updatePasswordStrengthIndicator(pwd) {
    const label = document.getElementById('reg-pwd-strength-label');
    const bar = document.getElementById('reg-pwd-strength-bar');
    if (!label || !bar) return;
    if (!pwd || pwd.length < 8) {
      label.textContent = 'Debole (minimo 8 caratteri)';
      label.className = 'font-extrabold text-ios-red';
      bar.className = 'h-full w-1/3 bg-ios-red transition-all duration-200';
      return;
    }
    const hasUpper = /[A-Z]/.test(pwd);
    const hasNum = /[0-9]/.test(pwd);
    const hasSpec = /[^A-Za-z0-9]/.test(pwd);
    const score = [pwd.length >= 10, hasUpper, hasNum, hasSpec].filter(Boolean).length;
    if (score >= 3) {
      label.textContent = 'Forte';
      label.className = 'font-extrabold text-ios-greenDark';
      bar.className = 'h-full w-full bg-ios-green transition-all duration-200';
    } else {
      label.textContent = 'Media';
      label.className = 'font-extrabold text-ios-orange';
      bar.className = 'h-full w-2/3 bg-ios-orange transition-all duration-200';
    }
  }

  async function handleRegisterAgency(e) {
    e.preventDefault();
    const btn = document.getElementById('btn-auth-register-submit');
    const name = document.getElementById('reg-ragione-sociale').value.trim();
    const pivaRaw = document.getElementById('reg-piva').value.trim().toUpperCase().replace(/\s+/g, '');
    const adminName = document.getElementById('reg-admin-fullname').value.trim();
    const adminEmail = document.getElementById('reg-admin-email').value.trim();
    const pwd = document.getElementById('reg-password').value;
    const pwdConf = document.getElementById('reg-password-confirm').value;

    if (!/^(IT)?\d{11}$/.test(pivaRaw)) {
      showToast('Inserisci una Partita IVA valida (11 cifre o IT + 11 cifre)');
      return;
    }
    if (pwd.length < 8) {
      showToast('La password deve contenere almeno 8 caratteri');
      return;
    }
    if (pwd !== pwdConf) {
      showToast('Le password non coincidono');
      return;
    }

    const runAction = typeof window.runGuardedAction === 'function' ? window.runGuardedAction : async (b, fn) => fn();

    await runAction(btn, async () => {
      try {
        const res = await registerNewAgency({
          agencyName: name,
          vatNumber: pivaRaw,
          fullName: adminName,
          email: adminEmail,
          password: pwd
        });

        if (res.requiresEmailConfirmation) {
          document.getElementById('verify-target-email').textContent = adminEmail;
          document.getElementById('verify-agency-name').textContent = name;
          document.getElementById('auth-register-form').classList.add('hidden');
          document.getElementById('auth-verify-box').classList.remove('hidden');
          return;
        }

        if (res.profile && res.profile.agency_id) {
          appState.session = {
            role: 'admin',
            agencyId: res.profile.agency_id,
            agentId: null
          };
        }
        await syncWorkspaceIntoAppState();
        openBackendScreen();
        showToast('Account Agenzia creato su Supabase! Ora crea il tuo primo catalogo.');
      } catch (err) {
        showToast(err.message || 'Errore durante la registrazione');
      }
    }, 'Creazione account...');
  }

  function cancelPendingVerification() {
    appState.pendingAgencyId = null;
    switchAuthTab('login');
  }

  async function logoutToAuth() {
    try {
      await logoutUser();
    } catch (err) {
      console.warn('Errore durante il logout:', err);
    }
    appState.session = null;
    appState.agencies = [];
    window.isPublicShareMode = false;
    window.publicShareAgentId = null;
    if (typeof isPublicShareMode !== 'undefined') isPublicShareMode = false;
    if (typeof publicShareAgentId !== 'undefined') publicShareAgentId = null;
    if (typeof isAdminCatalogPreview !== 'undefined') isAdminCatalogPreview = false;

    document.documentElement.classList.remove('is-public-share-boot');
    document.getElementById('view-backend')?.classList.add('hidden');
    document.getElementById('view-catalog')?.classList.add('hidden');
    document.getElementById('view-public-welcome')?.classList.add('hidden');
    document.getElementById('view-auth')?.classList.remove('hidden');
    loadRememberedCredentials();
  }

  const api = {
    registerNewAgency,
    ensureAgencyAndProfileForUser,
    loginUser,
    getCurrentSessionContext,
    logoutUser,
    sendPasswordResetEmail
  };

  window.authModule = api;
  window.registerNewAgency = registerNewAgency;
  window.loginUser = loginUser;
  window.getCurrentSessionContext = getCurrentSessionContext;
  window.logoutUser = logoutUser;
  window.sendPasswordResetEmail = sendPasswordResetEmail;

  window.switchAuthTab = switchAuthTab;
  window.loadRememberedCredentials = loadRememberedCredentials;
  window.saveRememberedCredentials = saveRememberedCredentials;
  window.applySupabaseSessionContext = applySupabaseSessionContext;
  window.restorePortalSession = restorePortalSession;
  window.handleLoginSubmit = handleLoginSubmit;
  window.openPasswordRecoveryModal = openPasswordRecoveryModal;
  window.handlePasswordRecoverySubmit = handlePasswordRecoverySubmit;
  window.updatePasswordStrengthIndicator = updatePasswordStrengthIndicator;
  window.handleRegisterAgency = handleRegisterAgency;
  window.cancelPendingVerification = cancelPendingVerification;
  window.logoutToAuth = logoutToAuth;
})();
