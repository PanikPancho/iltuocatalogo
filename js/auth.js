// ============================================================================
// BLOCCO 2 – AUTENTICAZIONE SUPABASE, RUOLI & REGISTRAZIONE AGENZIA
// Dipendenze: js/supabase-client.js (window.sbClient, mapSupabaseErrorToItalian)
// ============================================================================

window.currentAuthContext = {
  user: null,
  profile: null,
  agency: null
};

/**
 * Carica il profilo (public.profiles) e l'agenzia collegata (public.agencies),
 * bloccando l'accesso se l'utente è disattivato o l'agenzia è suspended.
 */
async function loadAndValidateUserContext(user) {
  if (!window.sbClient || !user) return null;

  const { data: profile, error: profError } = await window.sbClient
    .from('profiles')
    .select('id, agency_id, full_name, email, role, is_active')
    .eq('id', user.id)
    .single();

  if (profError || !profile) {
    await window.sbClient.auth.signOut();
    throw new Error('Profilo utente non trovato nel database.');
  }

  if (!profile.is_active) {
    await window.sbClient.auth.signOut();
    throw new Error('Il tuo account è stato disattivato dall’amministratore.');
  }

  const allowedAppRoles = ['agency_admin', 'agent', 'warehouse'];
  if (!allowedAppRoles.includes(profile.role)) {
    await window.sbClient.auth.signOut();
    throw new Error('Questo account non è abilitato all’accesso nel portale operativo.');
  }

  let agency = null;
  if (profile.agency_id) {
    const { data: agData, error: agError } = await window.sbClient
      .from('agencies')
      .select('*')
      .eq('id', profile.agency_id)
      .single();

    if (agError || !agData) {
      await window.sbClient.auth.signOut();
      throw new Error('Agenzia associata non trovata.');
    }

    if (agData.status === 'suspended') {
      await window.sbClient.auth.signOut();
      throw new Error('L’account dell’agenzia è attualmente sospeso. Contatta il supporto.');
    }

    agency = agData;
  }

  window.currentAuthContext = { user, profile, agency };
  return window.currentAuthContext;
}

/**
 * Effettua il login con email e password su Supabase Auth.
 * Restituisce { user, profile, agency } se autorizzato.
 */
async function loginPortalUser(email, password) {
  if (!window.sbClient) {
    throw new Error('Client Supabase non inizializzato.');
  }

  const { data, error } = await window.sbClient.auth.signInWithPassword({
    email: String(email || '').trim(),
    password: String(password || '')
  });

  if (error) {
    throw new Error(mapSupabaseErrorToItalian(error));
  }

  return await loadAndValidateUserContext(data.user);
}

/**
 * Registra una nuova agenzia + account amministratore (agency_admin).
 * @param {Object} params
 * @param {string} params.agencyName
 * @param {string} [params.vatNumber]
 * @param {string} [params.address]
 * @param {string} [params.phone]
 * @param {string} params.fullName
 * @param {string} params.email
 * @param {string} params.password
 */
async function registerNewAgencyAccount({
  agencyName,
  vatNumber = null,
  address = null,
  phone = null,
  fullName,
  email,
  password
}) {
  if (!window.sbClient) {
    throw new Error('Client Supabase non inizializzato.');
  }

  const cleanEmail = String(email || '').trim();
  const cleanAgencyName = String(agencyName || '').trim();
  const cleanFullName = String(fullName || '').trim();
  const cleanVat = vatNumber ? String(vatNumber).trim().toUpperCase() : null;

  // 1. Crea utente in Supabase Auth
  const { data: signUpData, error: signUpError } = await window.sbClient.auth.signUp({
    email: cleanEmail,
    password: String(password || ''),
    options: {
      data: {
        full_name: cleanFullName,
        agency_name: cleanAgencyName,
        vat_number: cleanVat,
        role: 'agency_admin'
      }
    }
  });

  if (signUpError) {
    throw new Error(mapSupabaseErrorToItalian(signUpError));
  }

  const newUser = signUpData?.user;
  if (!newUser) {
    throw new Error('Registrazione non completata. Riprova.');
  }

  // Se la conferma email è attiva su Supabase, signUpData.session è null
  if (!signUpData.session) {
    return {
      requiresEmailConfirmation: true,
      user: newUser,
      profile: null,
      agency: null
    };
  }

  // 2. Crea il record in public.agencies con i nuovi campi
  const { data: createdAgency, error: agInsertError } = await window.sbClient
    .from('agencies')
    .insert({
      name: cleanAgencyName,
      vat_number: cleanVat,
      address: address ? String(address).trim() : null,
      phone: phone ? String(phone).trim() : null,
      contact_email: cleanEmail,
      status: 'trial',
      max_agents: 5,
      max_catalogs: 10,
      can_order_default: true
    })
    .select('*')
    .single();

  if (agInsertError) {
    throw new Error(mapSupabaseErrorToItalian(agInsertError));
  }

  // 3. Crea o aggiorna il profilo in public.profiles con ruolo agency_admin
  const { error: profUpsertError } = await window.sbClient
    .from('profiles')
    .upsert({
      id: newUser.id,
      agency_id: createdAgency.id,
      full_name: cleanFullName,
      email: cleanEmail,
      role: 'agency_admin',
      is_active: true
    });

  if (profUpsertError) {
    throw new Error(mapSupabaseErrorToItalian(profUpsertError));
  }

  const context = await loadAndValidateUserContext(newUser);
  return {
    requiresEmailConfirmation: false,
    ...context
  };
}

/**
 * Ripristina automaticamente la sessione attiva al ricaricamento della pagina.
 */
async function restorePortalSession() {
  if (!window.sbClient) return null;

  const { data: { session } } = await window.sbClient.auth.getSession();
  if (!session?.user) {
    window.currentAuthContext = { user: null, profile: null, agency: null };
    return null;
  }

  try {
    return await loadAndValidateUserContext(session.user);
  } catch (_) {
    window.currentAuthContext = { user: null, profile: null, agency: null };
    return null;
  }
}

/**
 * Disconnette l'utente corrente.
 */
async function logoutPortalUser() {
  if (window.sbClient) {
    await window.sbClient.auth.signOut().catch(() => {});
  }
  window.currentAuthContext = { user: null, profile: null, agency: null };
}
