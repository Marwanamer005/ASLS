import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { post, getSession, setSession } from './api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [session, setState] = useState(getSession());
  const [notice, setNotice] = useState(null);

  useEffect(() => {
    const onOut = (e) => { setState(null); setNotice(e.detail || 'Please sign in again.'); };
    window.addEventListener('asls:signed-out', onOut);
    return () => window.removeEventListener('asls:signed-out', onOut);
  }, []);

  const signIn = useCallback(async (email, password) => {
    const res = await post('/identity/auth/sign-in', { email, password });
    const s = { token: res.token, user: res.user, timeoutMin: res.timeoutMin };
    setSession(s); setState(s); setNotice(null);
    return s.user;
  }, []);

  const signOut = useCallback(async () => {
    try { await post('/identity/auth/sign-out'); } catch { /* already signed out */ }
    setSession(null); setState(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user: session?.user || null, token: session?.token, signIn, signOut, notice, setNotice }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
