// ============================================================================
// js/auth.js – Autenticazione unificata, registrazione agenzia e ruoli
// ============================================================================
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
      .select('id, agency_id, full_name, email, role, is_active, created_at')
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
          is_active: true
        },
        { onConflict: 'id' }
      )
      .select('id, agency_id, full_name, email, role, is_active, created_at')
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
      .select('id, name, vat_number, address, phone, contact_email, status, can_order_default, max_agents, max_catalogs, created_at')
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
      .select('id, name, vat_number, address, phone, contact_email, status, can_order_default, max_agents, max_catalogs, created_at')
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
})();
