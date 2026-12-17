import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { supabase, isSupabaseConfigured, authLink } from './supabaseClient.js';

const AuthContext = createContext(null);

// Ultimo profilo letto dal server: permette di usare l'app anche senza rete
// (invece di mostrare "account in attesa di approvazione").
const PROFILE_CACHE_KEY = 'turnio_profile_cache';
function readCachedProfile(userId) {
  try {
    const p = JSON.parse(localStorage.getItem(PROFILE_CACHE_KEY));
    return p && p.id === userId ? p : null;
  } catch { return null; }
}
function writeCachedProfile(profile) {
  try {
    if (profile) localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify(profile));
    else localStorage.removeItem(PROFILE_CACHE_KEY);
  } catch {}
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [recovery, setRecovery] = useState(authLink.recovery); // true = arrivato dal link "reimposta password"
  const [profile, setProfile] = useState(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState(false); // profilo non verificabile (es. senza rete)
  const profileFor = useRef(null); // id utente il cui profilo è già caricato (o in caricamento)

  // Supabase emette SIGNED_IN / TOKEN_REFRESHED a ogni ritorno in primo piano: il profilo
  // si ricarica solo se cambia utente (o su richiesta, force), altrimenti l'app verrebbe
  // smontata e rimontata ogni volta (moduli aperti persi, ritorno alla Home).
  const loadProfile = useCallback(async (userId, { force = false } = {}) => {
    if (!userId) { profileFor.current = null; setProfile(null); setProfileError(false); return; }
    if (!force && profileFor.current === userId) return;
    profileFor.current = userId;
    setProfile((cur) => (cur?.id === userId ? cur : readCachedProfile(userId)));
    setProfileLoading(true);
    try {
      const { data, error } = await supabase.from('profiles').select('id, email, role, approved').eq('id', userId).maybeSingle();
      if (error) throw error;
      if (profileFor.current !== userId) return;
      setProfile(data);
      setProfileError(false);
      writeCachedProfile(data);
    } catch (e) {
      // errore di rete: si tiene il profilo già noto, se c'è
      console.warn('Horarya: impossibile caricare il profilo', e);
      if (profileFor.current === userId) setProfileError(true);
    } finally {
      if (profileFor.current === userId) setProfileLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured) { setLoading(false); return; }

    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
      if (data.session?.user) loadProfile(data.session.user.id);
    }).catch((e) => {
      // Es. rete irraggiungibile: non restare bloccati sulla schermata di caricamento.
      console.warn('Horarya: impossibile recuperare la sessione', e);
      setLoading(false);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((event, sess) => {
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
      setSession(sess);
      setLoading(false);
      loadProfile(sess?.user?.id ?? null);
    });

    return () => sub.subscription.unsubscribe();
  }, [loadProfile]);

  // rete tornata dopo un profilo non verificabile: riprova da solo
  useEffect(() => {
    if (!profileError) return undefined;
    const retry = () => { if (profileFor.current) loadProfile(profileFor.current, { force: true }); };
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [profileError, loadProfile]);

  const signUp = useCallback(async (email, password) => {
    // il link di conferma nell'email riporta a questo indirizzo (non al "Site URL" di Supabase,
    // che se lasciato su localhost manderebbe a una pagina inesistente)
    const { data, error } = await supabase.auth.signUp({
      email, password, options: { emailRedirectTo: window.location.origin },
    });
    if (error) throw friendlyAuthError(error);
    return data;
  }, []);

  const signIn = useCallback(async (email, password) => {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw friendlyAuthError(error);
    return data;
  }, []);

  // Esce solo da questo dispositivo: senza scope 'local' Supabase chiude la sessione
  // su tutti i telefoni collegati allo stesso account.
  const signOut = useCallback(async () => {
    await supabase.auth.signOut({ scope: 'local' });
    profileFor.current = null;
    writeCachedProfile(null);
    setSession(null);
    setProfile(null);
  }, []);

  const sendPasswordReset = useCallback(async (email) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: window.location.origin,
    });
    if (error) throw friendlyAuthError(error);
  }, []);

  const updatePassword = useCallback(async (password) => {
    const { error } = await supabase.auth.updateUser({ password });
    if (error) throw friendlyAuthError(error);
    setRecovery(false);
  }, []);

  // Cancella definitivamente l'account e tutti i dati (righe collegate via ON DELETE CASCADE).
  const deleteAccount = useCallback(async () => {
    const { error } = await supabase.rpc('delete_own_account');
    if (error) throw friendlyAuthError(error);
    await supabase.auth.signOut({ scope: 'local' });
    profileFor.current = null;
    writeCachedProfile(null);
    setSession(null);
    setProfile(null);
  }, []);

  const userId = session?.user?.id;
  const refreshProfile = useCallback(() => {
    if (userId) return loadProfile(userId, { force: true });
  }, [userId, loadProfile]);

  const value = {
    configured: isSupabaseConfigured,
    session, user: session?.user ?? null,
    loading, recovery, setRecovery, linkError: authLink.linkError,
    profile, profileLoading, profileError, refreshProfile,
    isAdmin: profile?.role === 'admin',
    isApproved: !!profile?.approved || profile?.role === 'admin',
    signUp, signIn, signOut, sendPasswordReset, updatePassword, deleteAccount,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth deve essere usato dentro <AuthProvider>');
  return ctx;
}

function friendlyAuthError(error) {
  const msg = error?.message || '';
  if (/already registered/i.test(msg)) return new Error('Esiste già un account con questa email.');
  if (/invalid login credentials/i.test(msg)) return new Error('Email o password non corrette.');
  if (/password.*at least/i.test(msg) || /password should be/i.test(msg)) return new Error('La password deve avere almeno 6 caratteri.');
  if (/email not confirmed/i.test(msg)) return new Error('Devi confermare l\'email prima di accedere (controlla la posta).');
  if (/rate limit/i.test(msg)) return new Error('Troppi tentativi, riprova tra qualche minuto.');
  if (/invalid email/i.test(msg)) return new Error('Indirizzo email non valido.');
  return new Error(msg || 'Errore imprevisto.');
}
