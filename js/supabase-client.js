// ============================================================================
// CONFIGURAZIONE CLIENT SUPABASE (SOLO CHIAVE PUBBLICA ANON)
// ============================================================================
const SUPABASE_URL = 'https://ihqoubopflylalkdrllv.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_Jl4QEtIGe3WeSrZNzAaG4w_o_Zp1JdB';

window.sbClient = window.supabase
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;
window.getSupabaseClient = function getSupabaseClient() {
  if (window.sbClient) return window.sbClient;
  if (window.supabase && typeof window.supabase.createClient === 'function' && window.SUPABASE_URL && window.SUPABASE_ANON_KEY) {
    window.sbClient = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY);
    return window.sbClient;
  }
  return null;
};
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

  createClientIfAvailable();

  window.getSupabaseClient = getSupabaseClient;
  window.mapSupabaseErrorToItalian = mapSupabaseErrorToItalian;
  window.translateSupabaseError = mapSupabaseErrorToItalian;
  window.runGuardedAction = runGuardedAction;
})();
