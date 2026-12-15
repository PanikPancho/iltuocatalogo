// ============================================================================
// AUTENTICAZIONE SUPABASE AUTH, PROFILO & REGISTRAZIONE AGENZIA
// Dipendenze: js/supabase-client.js
// ============================================================================

var DB_TO_UI_STATUS = {
  'new': 'Nuovo',
  'in_progress': 'In preparazione',
  'completed': 'Completato',
  'cancelled': 'Annullato'
};

var PENDING_VERIFY_STORAGE_KEY = 'educatalogo_pending_verify_2026';

window.currentAuthContext = {
  user: null,
  profile: null,
  agency: null
};

var pendingVerificationState = null;

function showToast(msg) {
  var box = document.getElementById('toast-box');
  if (!box) return;
  box.textContent = msg;
  box.classList.remove('hidden');
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(function () {
    box.classList.add('hidden');
  }, 3000);
}

function closeModal(id) {
  var el = document.getElementById(id);
  if (el) el.classList.add('hidden');
}

function mapSupabaseErrorToItalian(err) {
  if (!err) return 'Si è verificato un errore imprevisto.';
  var raw = String(err.message || err.error_description || err.details || err || '');
  var msg = raw.toLowerCase();

  if (msg.indexOf('invalid login credentials') !== -1) {
    return 'Email o password non corretti. Verifica le credenziali e riprova.';
  }
  if (msg.indexOf('email not confirmed') !== -1) {
    return 'Indirizzo email non ancora confermato. Controlla la posta (anche Spam) e clicca sul link di attivazione.';
  }
  if (msg.indexOf('user already registered') !== -1 || msg.indexOf('already exists') !== -1 || msg.indexOf('duplicate key') !== -1) {
    if (msg.indexOf('uq_agency_brands_agency_lower_name') !== -1 || msg.indexOf('agency_brands') !== -1) {
      return 'Esiste già un marchio con questo nome (confronto maiuscole/minuscole).';
    }
    return 'Esiste già un account o una risorsa registrata con questi dati.';
  }
  if (msg.indexOf('password should be at least') !== -1) {
    return 'La password deve contenere almeno 6 caratteri.';
  }
  if (msg.indexOf('row-level security') !== -1 || msg.indexOf('permission denied') !== -1 || msg.indexOf('not allowed') !== -1 || msg.indexOf('42501') !== -1) {
    return 'Operazione non consentita dai permessi di sicurezza (RLS) per il tuo ruolo o agenzia.';
  }
  if (msg.indexOf('network') !== -1 || msg.indexOf('fetch') !== -1 || msg.indexOf('failed to fetch') !== -1) {
    return 'Errore di rete durante la comunicazione con Supabase. Controlla la connessione.';
  }
  if (msg.indexOf('jwt') !== -1 || msg.indexOf('session') !== -1 || msg.indexOf('not authenticated') !== -1) {
    return 'Sessione non valida o scaduta. Effettua nuovamente l’accesso.';
  }
  return raw || 'Errore durante l’operazione su Supabase.';
}

function savePendingVerificationToStorage(info) {
  try {
    if (info) {
      localStorage.setItem(PENDING_VERIFY_STORAGE_KEY, JSON.stringify(info));
    } else {
      localStorage.removeItem(PENDING_VERIFY_STORAGE_KEY);
    }
  } catch (_) {}
}

function loadPendingVerificationFromStorage() {
  try {
    var raw = localStorage.getItem(PENDING_VERIFY_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

function renderPendingVerificationBox(info) {
  if (!info || !info.email) return;
  pendingVerificationState = info;
  savePendingVerificationToStorage(info);

  var loginForm = document.getElementById('auth-login-form');
  var regForm = document.getElementById('auth-register-form');
  var verifyBox = document.getElementById('auth-verify-box');
  var emailEl = document.getElementById('verify-target-email');
  var agEl = document.getElementById('verify-agency-name');

  if (loginForm) loginForm.classList.add('hidden');
  if (regForm) regForm.classList.add('hidden');
  if (verifyBox) verifyBox.classList.remove('hidden');
  if (emailEl) emailEl.textContent = info.email;
  if (agEl) agEl.textContent = info.agencyName || info.email;

  if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
}

function cancelPendingVerification() {
  pendingVerificationState = null;
  savePendingVerificationToStorage(null);
  var verifyBox = document.getElementById('auth-verify-box');
  if (verifyBox) verifyBox.classList.add('hidden');
  switchAuthTab('login');
}

function switchAuthTab(tab) {
  var isLogin = tab === 'login';
  var tabLogin = document.getElementById('auth-tab-login');
  var tabReg = document.getElementById('auth-tab-register');
  var loginForm = document.getElementById('auth-login-form');
  var regForm = document.getElementById('auth-register-form');
  var verifyBox = document.getElementById('auth-verify-box');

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
  if (loginForm) loginForm.classList.toggle('hidden', !isLogin);
  if (regForm) regForm.classList.toggle('hidden', isLogin);
  if (verifyBox) verifyBox.classList.add('hidden');
}

function evaluatePasswordStrength(pwd) {
  var s = String(pwd || '');
  if (!s) return { score: 0, label: 'Inserisci almeno 8 caratteri', colorClass: 'bg-ios-red', textClass: 'text-ios-muted' };
  var score = 0;
  if (s.length >= 8) score++;
  if (s.length >= 12) score++;
  if (/[A-Z]/.test(s) && /[a-z]/.test(s)) score++;
  if (/\d/.test(s) || /[^A-Za-z0-9]/.test(s)) score++;

  if (s.length < 8 || score <= 1) {
    return { score: 25, label: 'Debole (min. 8 caratteri)', colorClass: 'bg-ios-red', textClass: 'text-ios-red' };
  }
  if (score === 2) {
    return { score: 50, label: 'Media', colorClass: 'bg-ios-orange', textClass: 'text-ios-orange' };
  }
  if (score === 3) {
    return { score: 75, label: 'Buona', colorClass: 'bg-ios-blue', textClass: 'text-ios-blue' };
  }
  return { score: 100, label: 'Ottima', colorClass: 'bg-ios-green', textClass: 'text-ios-greenDark' };
}

function updatePasswordStrengthIndicator(pwd) {
  var res = evaluatePasswordStrength(pwd);
  var bar = document.getElementById('reg-pwd-strength-bar');
  var lbl = document.getElementById('reg-pwd-strength-label');
  if (bar) {
    bar.style.width = res.score + '%';
    bar.className = 'h-full transition-all duration-200 ' + res.colorClass;
  }
  if (lbl) {
    lbl.textContent = res.label;
    lbl.className = 'font-extrabold ' + res.textClass;
  }
}

async function fetchUserProfileAndAgency(user) {
  if (!window.sbClient || !user) return null;

  var profRes = await window.sbClient
    .from('profiles')
    .select('id, agency_id, role, full_name, email, phone, whatsapp, avatar_url, is_active, created_at')
    .eq('id', user.id)
    .maybeSingle();

  if (profRes.error) {
    throw new Error(mapSupabaseErrorToItalian(profRes.error));
  }

  var profile = profRes.data;
  if (!profile) {
    var meta = user.user_metadata || {};
    var fallbackRole = meta.role || 'agency_admin';
    var fallbackAgencyId = meta.agency_id || null;
    var fallbackName = meta.full_name || (user.email ? user.email.split('@')[0] : 'Utente');
    var fallbackPhone = meta.admin_phone || meta.phone || null;

    var insRes = await window.sbClient
      .from('profiles')
      .upsert({
        id: user.id,
        agency_id: fallbackAgencyId,
        role: fallbackRole,
        full_name: fallbackName,
        email: user.email,
        phone: fallbackPhone,
        is_active: true
      }, { onConflict: 'id' })
      .select('id, agency_id, role, full_name, email, phone, whatsapp, avatar_url, is_active, created_at')
      .maybeSingle();

    if (insRes.data) {
      profile = insRes.data;
    } else {
      profile = {
        id: user.id,
        agency_id: fallbackAgencyId,
        role: fallbackRole,
        full_name: fallbackName,
        email: user.email,
        phone: fallbackPhone,
        whatsapp: null,
        avatar_url: null,
        is_active: true
      };
    }
  }

  if (profile.is_active === false) {
    throw new Error('Questo account è stato disattivato dall’amministratore dell’agenzia.');
  }

  var agency = null;
  if (profile.agency_id) {
    var agRes = await window.sbClient
      .from('agencies')
      .select('*')
      .eq('id', profile.agency_id)
      .maybeSingle();

    if (agRes.error) {
      throw new Error(mapSupabaseErrorToItalian(agRes.error));
    }
    agency = agRes.data || null;
  }

  if (!agency && profile.role === 'agency_admin') {
    var metaAg = user.user_metadata || {};
    var agName = metaAg.agency_name || metaAg.ragione_sociale || ('Agenzia ' + (profile.full_name || user.email));
    var agVat = metaAg.vat_number || metaAg.piva || ('PIVA-' + user.id.slice(0, 8).toUpperCase());
    var agPhone = metaAg.agency_phone || profile.phone || null;

    var createdAgRes = await window.sbClient
      .from('agencies')
      .insert({
        name: agName,
        vat_number: agVat,
        contact_email: user.email,
        phone: agPhone
      })
      .select('*')
      .single();

    if (!createdAgRes.error && createdAgRes.data) {
      agency = createdAgRes.data;
      profile.agency_id = agency.id;
      await window.sbClient
        .from('profiles')
        .update({ agency_id: agency.id, phone: profile.phone || agPhone })
        .eq('id', user.id);
    }
  }

  window.currentAuthContext = {
    user: user,
    profile: profile,
    agency: agency
  };

  return window.currentAuthContext;
}

async function handleLoginSubmit(e) {
  e.preventDefault();
  if (!window.sbClient) {
    showToast('Client Supabase non inizializzato.');
    return;
  }

  var emailInput = document.getElementById('login-email');
  var pwdInput = document.getElementById('login-password');
  var submitBtn = document.getElementById('btn-auth-login-submit');

  var email = (emailInput && emailInput.value ? emailInput.value : '').trim().toLowerCase();
  var password = pwdInput ? pwdInput.value : '';

  if (!email || !password) {
    showToast('Inserisci email e password.');
    return;
  }

  if (submitBtn) submitBtn.disabled = true;

  try {
    var signInRes = await window.sbClient.auth.signInWithPassword({
      email: email,
      password: password
    });

    if (signInRes.error) {
      throw new Error(mapSupabaseErrorToItalian(signInRes.error));
    }

    var user = signInRes.data && signInRes.data.user;
    if (!user) {
      throw new Error('Accesso non riuscito: utente non trovato.');
    }

    savePendingVerificationToStorage(null);
    pendingVerificationState = null;

    await fetchUserProfileAndAgency(user);
    await routeAuthenticatedUser(window.currentAuthContext);
  } catch (err) {
    showToast((err && err.message) || 'Errore durante l’accesso');
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
}

async function handleRegisterAgency(e) {
  e.preventDefault();
  if (!window.sbClient) {
    showToast('Client Supabase non inizializzato.');
    return;
  }

  var ragioneSociale = (document.getElementById('reg-ragione-sociale') && document.getElementById('reg-ragione-sociale').value || '').trim();
  var piva = (document.getElementById('reg-piva') && document.getElementById('reg-piva').value || '').trim().toUpperCase();
  var adminFullName = (document.getElementById('reg-admin-fullname') && document.getElementById('reg-admin-fullname').value || '').trim();
  var adminEmail = (document.getElementById('reg-admin-email') && document.getElementById('reg-admin-email').value || '').trim().toLowerCase();
  var agencyPhone = (document.getElementById('reg-agency-phone') && document.getElementById('reg-agency-phone').value || '').trim() || null;
  var adminPhone = (document.getElementById('reg-admin-phone') && document.getElementById('reg-admin-phone').value || '').trim() || null;
  var password = (document.getElementById('reg-password') && document.getElementById('reg-password').value) || '';
  var passwordConfirm = (document.getElementById('reg-password-confirm') && document.getElementById('reg-password-confirm').value) || '';
  var submitBtn = document.getElementById('btn-auth-register-submit');

  if (!ragioneSociale || !piva || !adminFullName || !adminEmail) {
    showToast('Compila tutti i campi obbligatori dell’agenzia.');
    return;
  }
  if (password.length < 8) {
    showToast('La password deve contenere almeno 8 caratteri.');
    return;
  }
  if (password !== passwordConfirm) {
    showToast('Le password inserite non coincidono.');
    return;
  }

  if (submitBtn) submitBtn.disabled = true;

  try {
    var signUpRes = await window.sbClient.auth.signUp({
      email: adminEmail,
      password: password,
      options: {
        emailRedirectTo: window.location.origin + window.location.pathname,
        data: {
          role: 'agency_admin',
          full_name: adminFullName,
          agency_name: ragioneSociale,
          vat_number: piva,
          agency_phone: agencyPhone,
          admin_phone: adminPhone,
          phone: adminPhone || agencyPhone
        }
      }
    });

    if (signUpRes.error) {
      throw new Error(mapSupabaseErrorToItalian(signUpRes.error));
    }

    var data = signUpRes.data;

    if (data && data.user && data.session) {
      var agInsertRes = await window.sbClient
        .from('agencies')
        .insert({
          name: ragioneSociale,
          vat_number: piva,
          contact_email: adminEmail,
          phone: agencyPhone
        })
        .select('*')
        .single();

      if (!agInsertRes.error && agInsertRes.data) {
        await window.sbClient
          .from('profiles')
          .upsert({
            id: data.user.id,
            agency_id: agInsertRes.data.id,
            role: 'agency_admin',
            full_name: adminFullName,
            email: adminEmail,
            phone: adminPhone || agencyPhone,
            is_active: true
          }, { onConflict: 'id' });
      }

      showToast('Account agenzia creato e attivato!');
      await fetchUserProfileAndAgency(data.user);
      await routeAuthenticatedUser(window.currentAuthContext);
      return;
    }

    renderPendingVerificationBox({
      email: adminEmail,
      agencyName: ragioneSociale,
      piva: piva,
      adminFullName: adminFullName,
      agencyPhone: agencyPhone,
      adminPhone: adminPhone
    });
    showToast('Registrazione inviata: conferma l’email per attivare l’account.');
  } catch (err) {
    showToast((err && err.message) || 'Errore durante la registrazione dell’agenzia');
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
}

function openPasswordRecoveryModal() {
  var loginEmail = (document.getElementById('login-email') && document.getElementById('login-email').value || '').trim();
  var recEmail = document.getElementById('rec-email');
  if (recEmail && loginEmail) recEmail.value = loginEmail;
  var modal = document.getElementById('modal-password-recovery');
  if (modal) modal.classList.remove('hidden');
}
function cleanNullableText(val) {
  var s = String(val == null ? '' : val).trim();
  return s ? s : null;
}
async function handlePasswordRecoverySubmit(e) {
  e.preventDefault();
  if (!window.sbClient) {
    showToast('Client Supabase non inizializzato.');
    return;
  }

  var email = (document.getElementById('rec-email') && document.getElementById('rec-email').value || '').trim().toLowerCase();
  if (!email) {
    showToast('Inserisci l’indirizzo email.');
    return;
  }

  try {
    var res = await window.sbClient.auth.resetPasswordForEmail(email, {
      redirectTo: window.location.origin + window.location.pathname
    });
    if (res.error) {
      throw new Error(mapSupabaseErrorToItalian(res.error));
    }
    closeModal('modal-password-recovery');
    showToast('Email di ripristino password inviata a ' + email);
  } catch (err) {
    showToast((err && err.message) || 'Errore durante l’invio del link di ripristino');
  }
}

async function logoutToAuth() {
  try {
    if (window.sbClient) {
      await window.sbClient.auth.signOut();
    }
  } catch (_) {}

  window.currentAuthContext = { user: null, profile: null, agency: null };
  window.currentWorkspaceData = null;
  if (typeof appState !== 'undefined') {
    appState.session = null;
  }
  if (typeof isAdminCatalogPreview !== 'undefined') {
    isAdminCatalogPreview = false;
  }

  var elBe = document.getElementById('view-backend');
  var elCat = document.getElementById('view-catalog');
  var elWelcome = document.getElementById('view-public-welcome');
  var elDetail = document.getElementById('product-detail-overlay');
  var elAuth = document.getElementById('view-auth');

  if (elBe) elBe.classList.add('hidden');
  if (elCat) elCat.classList.add('hidden');
  if (elWelcome) elWelcome.classList.add('hidden');
  if (elDetail) elDetail.classList.add('hidden');
  if (elAuth) elAuth.classList.remove('hidden');

  switchAuthTab('login');
  if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
}

window.DB_TO_UI_STATUS = DB_TO_UI_STATUS;
window.showToast = showToast;
window.closeModal = closeModal;
window.mapSupabaseErrorToItalian = mapSupabaseErrorToItalian;
window.switchAuthTab = switchAuthTab;
window.updatePasswordStrengthIndicator = updatePasswordStrengthIndicator;
window.handleLoginSubmit = handleLoginSubmit;
window.handleRegisterAgency = handleRegisterAgency;
window.openPasswordRecoveryModal = openPasswordRecoveryModal;
window.handlePasswordRecoverySubmit = handlePasswordRecoverySubmit;
window.logoutToAuth = logoutToAuth;
window.fetchUserProfileAndAgency = fetchUserProfileAndAgency;
window.renderPendingVerificationBox = renderPendingVerificationBox;
window.cancelPendingVerification = cancelPendingVerification;
