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
/**
 * Traduce gli errori Supabase Auth, PostgREST e PostgreSQL/RLS in messaggi chiari in italiano.
 */
function mapSupabaseErrorToItalian(error) {
  if (!error) return 'Si è verificato un errore imprevisto.';
  const msg = String(error.message || '').toLowerCase();

  if (msg.includes('invalid login credentials')) {
    return 'Email o password non corretti.';
  }
  if (msg.includes('email not confirmed')) {
    return 'Conferma prima il tuo indirizzo email tramite il link ricevuto.';
  }
  if (msg.includes('user already registered')) {
    return 'Esiste già un account registrato con questa email.';
  }
  if (msg.includes('too many requests')) {
    return 'Troppi tentativi ravvicinati. Attendi qualche minuto e riprova.';
  }
  if (error.code === '42501') {
    return 'Permesso negato dalle regole di sicurezza (RLS) per questo ruolo.';
  }
  if (error.code === '23505') {
    return 'Esiste già un elemento con gli stessi dati univoci.';
  }
  if (error.code === '23503') {
    return 'Impossibile completare l’operazione: esistono dati collegati.';
  }
  return `Errore: ${error.message}`;
}

/**
 * Impedisce invii doppi durante le chiamate asincrone verso Supabase.
 */
async function runGuardedAction(buttonEl, asyncFn, loadingLabel = 'Attendere...') {
  if (buttonEl && buttonEl.dataset.submitting === 'true') return null;

  const originalText = buttonEl ? buttonEl.textContent : '';
  if (buttonEl) {
    buttonEl.dataset.submitting = 'true';
    buttonEl.disabled = true;
    buttonEl.textContent = loadingLabel;
  }

  try {
    return await asyncFn();
  } finally {
    if (buttonEl) {
      buttonEl.dataset.submitting = 'false';
      buttonEl.disabled = false;
      buttonEl.textContent = originalText;
    }
  }
}
