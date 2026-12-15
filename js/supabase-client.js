// ============================================================================
// CONFIGURAZIONE CLIENT SUPABASE (SOLO CHIAVE PUBBLICA)
// ============================================================================
(function () {
  const SUPABASE_URL = 'https://ihqoubopflylalkdrllv.supabase.co';
  const SUPABASE_ANON_KEY = 'sb_publishable_Jl4QEtIGe3WeSrZNzAaG4w_o_Zp1JdB';

  window.SUPABASE_URL = SUPABASE_URL;
  window.SUPABASE_ANON_KEY = SUPABASE_ANON_KEY;

  let clientInstance = null;
  let syncInFlight = null;

  function createClientIfAvailable() {
    if (clientInstance) return clientInstance;
    if (window.sbClient) {
      clientInstance = window.sbClient;
      return clientInstance;
    }

    const sdk = window.supabase;
    if (!sdk || typeof sdk.createClient !== 'function') {
      return null;
    }

    clientInstance = sdk.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    });

    window.sbClient = clientInstance;
    return clientInstance;
  }

  function getSupabaseClient() {
    const sb = createClientIfAvailable();
    if (!sb) {
      throw new Error('SDK Supabase non caricato o configurazione mancante in js/supabase-client.js.');
    }
    return sb;
  }

  async function syncAgencyUserProfile(desiredRole = 'agency_admin', agencyId = null) {
    const sb = getSupabaseClient();
    const { data: { user }, error: authErr } = await sb.auth.getUser();
    if (authErr || !user) return null;

    if (syncInFlight) {
      return await syncInFlight;
    }

    syncInFlight = (async () => {
      try {
        const { data: profile, error: readErr } = await sb
          .from('profiles')
          .select('id, role, agency_id, is_active, email, full_name, phone, whatsapp, avatar_url')
          .eq('id', user.id)
          .maybeSingle();

        if (readErr) throw readErr;

        const metaPhone = user.user_metadata?.admin_phone || user.user_metadata?.phone || null;

        if (profile) {
          const updates = {};
          if (profile.is_active !== true) updates.is_active = true;
          if (agencyId && !profile.agency_id) updates.agency_id = agencyId;
          if (!profile.role && desiredRole) updates.role = desiredRole;
          if (!profile.phone && metaPhone) updates.phone = metaPhone;

          if (Object.keys(updates).length > 0) {
            const { data: updated, error: updErr } = await sb
              .from('profiles')
              .update(updates)
              .eq('id', user.id)
              .select('id, role, agency_id, is_active, email, full_name, phone, whatsapp, avatar_url')
              .single();
            if (updErr) throw updErr;
            return updated;
          }
          return profile;
        }

        const newProfile = {
          id: user.id,
          email: (user.email || '').toLowerCase(),
          full_name: user.user_metadata?.full_name || user.email?.split('@')[0] || 'Agenzia',
          role: user.user_metadata?.role || desiredRole,
          phone: metaPhone,
          is_active: true
        };
        if (agencyId) {
          newProfile.agency_id = agencyId;
        }

        const { data: inserted, error: insErr } = await sb
          .from('profiles')
          .insert(newProfile)
          .select('id, role, agency_id, is_active, email, full_name, phone, whatsapp, avatar_url')
          .single();

        if (insErr) throw insErr;
        return inserted;
      } finally {
        syncInFlight = null;
      }
    })();

    return await syncInFlight;
  }

  function mapSupabaseErrorToItalian(err) {
    if (!err) return 'Si è verificato un errore imprevisto.';
    const raw = typeof err === 'string' ? err : (err.message || err.error_description || '');
    const msg = raw.toLowerCase();

    if (msg.includes('invalid login credentials') || msg.includes('invalid_credentials')) {
      return 'Email o password non corretti.';
    }
    if (msg.includes('email not confirmed')) {
      return 'Conferma il tuo indirizzo email tramite il link ricevuto prima di accedere.';
    }
    if (msg.includes('user already registered') || msg.includes('already exists')) {
      return 'Questo indirizzo email è già registrato.';
    }
    if (msg.includes('password should be at least')) {
      return 'La password non rispetta i requisiti minimi di sicurezza.';
    }
    if (msg.includes('row-level security') || msg.includes('permission denied') || msg.includes('42501')) {
      return 'Operazione non consentita dai permessi di sicurezza (RLS) su Supabase.';
    }
    if (msg.includes('uq_agency_brands_agency_lower_name')) {
      return 'Esiste già un marchio con questo nome (confronto maiuscole/minuscole).';
    }
    if (msg.includes('duplicate key') || msg.includes('23505')) {
      return 'Esiste già un record con questi dati univoci.';
    }
    if (msg.includes('foreign key') || msg.includes('23503')) {
      return 'Impossibile completare l’operazione: dato collegato mancante o non valido.';
    }
    if (msg.includes('network') || msg.includes('failed to fetch')) {
      return 'Errore di rete durante la comunicazione con Supabase.';
    }

    return raw || 'Errore durante l’operazione su Supabase.';
  }

  async function runGuardedAction(btn, fn, loadingLabel) {
    const originalText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      if (loadingLabel) btn.textContent = loadingLabel;
    }
    try {
      return await fn();
    } finally {
      if (btn) {
        btn.disabled = false;
        if (loadingLabel && originalText) btn.textContent = originalText;
      }
    }
  }

  const sb = createClientIfAvailable();
  if (sb && sb.auth && typeof sb.auth.onAuthStateChange === 'function') {
    sb.auth.onAuthStateChange((event, session) => {
      if ((event === 'SIGNED_IN' || event === 'INITIAL_SESSION') && session?.user) {
        syncAgencyUserProfile().catch((err) => {
          console.warn('[SupabaseClient] Sincronizzazione profilo non completata:', err?.message || err);
        });
      }
    });
  }

  window.getSupabaseClient = getSupabaseClient;
  window.syncAgencyUserProfile = syncAgencyUserProfile;
  window.mapSupabaseErrorToItalian = mapSupabaseErrorToItalian;
  window.translateSupabaseError = mapSupabaseErrorToItalian;
  window.runGuardedAction = runGuardedAction;
})();
