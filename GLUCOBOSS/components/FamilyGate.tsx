'use client';

import { FormEvent, ReactNode, useEffect, useRef, useState } from 'react';
import { getSession, signIn, signOut, signUp, verifyFamilyMember, requestPasswordReset, resetPassword, requestEmailSignIn, acceptEmailSignIn, verifyEmailLink } from '../lib/glucoboss-cloud';

type GateStatus = 'checking' | 'signed-out' | 'allowed' | 'unapproved' | 'recovery' | 'link-confirm';

export default function FamilyGate({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<GateStatus>('checking');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [createAccount, setCreateAccount] = useState(false);
  const [passwordMode, setPasswordMode] = useState(false);
  const [linkSent, setLinkSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [signedInEmail, setSignedInEmail] = useState('');
  const [forgotPassword, setForgotPassword] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [success, setSuccess] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const directLink = useRef<string | null>(null);
  const emailArrival = useRef<Promise<Awaited<ReturnType<typeof acceptEmailSignIn>>> | null>(null);
  const recovery = useRef<{ token: string; error: boolean } | null>(null);

  useEffect(() => {
    let active = true;
    if (!recovery.current) {
      const fragment = new URLSearchParams(window.location.hash.slice(1));
      const query = new URLSearchParams(window.location.search);
      const isRecovery = fragment.get('type') === 'recovery';
      const tokenHash = fragment.get('token_hash') || '';
      if (tokenHash && fragment.get('type') === 'email') {
        directLink.current = tokenHash;
        window.history.replaceState(null, '', window.location.pathname);
      }
      if (!isRecovery && fragment.get('access_token') && fragment.get('refresh_token') && !emailArrival.current) {
        const access = fragment.get('access_token') || '';
        const refresh = fragment.get('refresh_token') || '';
        const expires = Number(fragment.get('expires_in')) || Math.max(0, Number(fragment.get('expires_at')) - Math.floor(Date.now() / 1000)) || 3600;
        window.history.replaceState(null, '', window.location.pathname);
        emailArrival.current = acceptEmailSignIn(access, refresh, expires);
      }
      const hasError = fragment.has('error') || query.has('error');
      if (isRecovery || hasError) {
        recovery.current = { token: isRecovery ? fragment.get('access_token') || '' : '', error: hasError };
        // Credentials must not remain in the browser address bar or history.
        window.history.replaceState(null, '', window.location.pathname);
      }
    }
    if (directLink.current) {
      setStatus('link-confirm');
      return;
    }
    if (recovery.current) {
      if (recovery.current.token && !recovery.current.error) {
        setStatus('recovery');
      } else {
        setForgotPassword(true);
        setNotice('That reset link is invalid or expired. Request a fresh link below.');
        setStatus('signed-out');
      }
      return;
    }
    (async () => {
      try {
        const session = emailArrival.current ? await emailArrival.current : await getSession();
        if (!active) return;
        if (!session) { setStatus('signed-out'); return; }
        setSignedInEmail(session.user?.email || '');
        const approved = await verifyFamilyMember();
        if (active) setStatus(approved ? 'allowed' : 'unapproved');
      } catch (error) {
        if (active) { setNotice(emailArrival.current ? 'This sign-in link could not be used. Request a fresh link or contact the administrator.' : error instanceof Error ? error.message : 'Could not verify family access.'); setStatus('signed-out'); }
      }
    })();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    function onAuthHashChange() {
      const p = new URLSearchParams(window.location.hash.slice(1));
      if (p.has('access_token') || p.has('token_hash') || p.has('error')) window.location.reload();
    }
    window.addEventListener('hashchange', onAuthHashChange);
    return () => window.removeEventListener('hashchange', onAuthHashChange);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setNotice('');
    try {
      if (createAccount) {
        const session = await signUp(email, password);
        if (!session) {
          setNotice('Check your email to confirm your account, then return here and sign in. If the link opens elsewhere, return to this page.');
          setCreateAccount(false);
          return;
        }
      } else {
        await signIn(email, password);
      }
      setSignedInEmail(email.trim().toLowerCase());
      const approved = await verifyFamilyMember();
      setStatus(approved ? 'allowed' : 'unapproved');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to sign in.');
    } finally {
      setBusy(false);
    }
  }

  async function confirmDirectLink() {
    if (!directLink.current || busy) return;
    setBusy(true);
    setNotice('');
    try {
      const session = await verifyEmailLink(directLink.current);
      directLink.current = null;
      setSignedInEmail(session.user?.email || '');
      const approved = await verifyFamilyMember();
      setStatus(approved ? 'allowed' : 'unapproved');
    } catch (error) {
      setNotice('This link is no longer available or the connection failed. Contact the GLUCOBOSS administrator for a fresh link.');
    } finally { setBusy(false); }
  }

  async function sendSignInLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setNotice('');
    setLinkSent(false);
    try {
      await requestEmailSignIn(email);
      setLinkSent(true);
    } catch (error) {
      const e = error as { status?: number };
      setNotice(e.status === 429 ? 'Wait a minute before requesting another link.' : 'Unable to send a sign-in link. Contact the GLUCOBOSS administrator.');
    } finally { setBusy(false); }
  }

  async function sendReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setNotice('');
    setResetSent(false);
    try {
      await requestPasswordReset(email);
      setResetSent(true);
    } catch (error) {
      const e = error as { status?: number };
      setNotice(e.status === 429
        ? 'Please wait a minute before requesting another reset link.'
        : 'Unable to send a reset link right now. Please try again later or contact the GLUCOBOSS administrator.');
    } finally { setBusy(false); }
  }

  async function saveNewPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password !== confirmPassword) { setNotice('The passwords do not match.'); return; }
    if (!recovery.current?.token) { setNotice('Request a new password reset link.'); return; }
    setBusy(true);
    setNotice('');
    try {
      await resetPassword(recovery.current.token, password);
      recovery.current = null;
      signOut();
      setPassword('');
      setConfirmPassword('');
      setForgotPassword(false);
      setCreateAccount(false);
      setSuccess('Password updated. Sign in with your new password.');
      setStatus('signed-out');
    } catch (error) {
      const e = error as { status?: number; code?: string };
      if (e.status === 401 || e.status === 403 || e.code === 'session_not_found' || e.code === 'bad_jwt') {
        recovery.current = null;
        setPassword('');
        setConfirmPassword('');
        setForgotPassword(true);
        setStatus('signed-out');
        setNotice('That reset link has expired. Request a fresh link below.');
      } else {
        setNotice(error instanceof Error ? error.message : 'Unable to update your password. Please try again.');
      }
    } finally { setBusy(false); }
  }

  function logout() {
    signOut();
    setPassword('');
    setStatus('signed-out');
    setNotice('');
  }

  if (status === 'checking') {
    return <main style={{ maxWidth: 480, margin: '15vh auto', padding: 24, textAlign: 'center', fontFamily: 'system-ui' }}>Verifying GLUCOBOSS family access…</main>;
  }

  if (status === 'unapproved') {
    return <main style={{ maxWidth: 480, margin: '12vh auto', padding: 28, fontFamily: 'system-ui', background: '#fff', borderRadius: 20, boxShadow: '0 12px 38px #10232f18' }}>
      <h1 style={{ color: '#10232f' }}>Family access pending</h1>
      <p>The account <strong>{signedInEmail}</strong> is signed in but has not been approved for Jazz's private GLUCOBOSS data.</p>
      <p>Ask the GLUCOBOSS administrator to add this email to the approved family list.</p>
      <button type="button" onClick={logout} style={buttonStyle}>Sign out</button>
    </main>;
  }

  if (status === 'link-confirm') {
    return <main style={authCardStyle}>
      <div style={{ fontSize: 26, fontWeight: 900, color: '#10232f' }}>GLUCO<span style={{ color: '#00a889' }}>BOSS</span></div>
      <h1 style={{ fontSize: 24, color: '#10232f' }}>Your secure sign-in link</h1>
      <p style={{ color: '#60727b', fontSize: 14 }}>Tap below to open GLUCOBOSS. No password needed.</p>
      {notice && <p role="alert" style={errorStyle}>{notice}</p>}
      <button type="button" onClick={confirmDirectLink} disabled={busy || !directLink.current} style={{ ...buttonStyle, width: '100%', marginTop: 16 }}>{busy ? 'Signing in…' : 'Continue to GLUCOBOSS'}</button>
      <button type="button" disabled={busy} onClick={() => { directLink.current = null; setNotice(''); setStatus('signed-out'); }} style={linkStyle}>Back to sign in</button>
    </main>;
  }

  if (status === 'recovery') {
    return <main style={authCardStyle}>
      <div style={{ fontSize: 26, fontWeight: 900, color: '#10232f' }}>GLUCO<span style={{ color: '#00a889' }}>BOSS</span></div>
      <h1 style={{ fontSize: 24, color: '#10232f' }}>Choose a new password</h1>
      <p style={{ color: '#60727b', fontSize: 14 }}>Use at least 8 characters and choose a password you do not use elsewhere.</p>
      <form onSubmit={saveNewPassword}>
        <label htmlFor="newPassword" style={labelStyle}>New password</label>
        <input id="newPassword" type="password" autoComplete="new-password" minLength={8} required value={password} onChange={e => setPassword(e.target.value)} style={inputStyle} />
        <label htmlFor="confirmPassword" style={labelStyle}>Confirm new password</label>
        <input id="confirmPassword" type="password" autoComplete="new-password" minLength={8} required value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} style={inputStyle} />
        {notice && <p role="alert" style={errorStyle}>{notice}</p>}
        <button type="submit" disabled={busy} style={{ ...buttonStyle, width: '100%', marginTop: 16 }}>{busy ? 'Updating…' : 'Update password'}</button>
      </form>
      <button type="button" disabled={busy} onClick={() => { recovery.current = null; setPassword(''); setConfirmPassword(''); setNotice(''); setForgotPassword(true); setStatus('signed-out'); }} style={linkStyle}>Request a new reset link</button>
    </main>;
  }

  if (status === 'signed-out' && forgotPassword) {
    return <main style={authCardStyle}>
      <div style={{ fontSize: 26, fontWeight: 900, color: '#10232f' }}>GLUCO<span style={{ color: '#00a889' }}>BOSS</span></div>
      <h1 style={{ fontSize: 24, color: '#10232f' }}>Reset your password</h1>
      <p style={{ color: '#60727b', fontSize: 14 }}>Enter your GLUCOBOSS account email and we will send a secure password reset link.</p>
      <form onSubmit={sendReset}>
        <label htmlFor="resetEmail" style={labelStyle}>Email address</label>
        <input id="resetEmail" type="email" autoComplete="email" required value={email} onChange={e => { setEmail(e.target.value); setResetSent(false); }} style={inputStyle} />
        {notice && <p role="alert" style={errorStyle}>{notice}</p>}
        {resetSent && <p role="status" style={{ color: '#087c70', fontSize: 14 }}>If an account exists for this address, check your inbox and spam folder for a reset link.</p>}
        <button type="submit" disabled={busy || resetSent} style={{ ...buttonStyle, width: '100%', marginTop: 16, opacity: busy || resetSent ? .6 : 1 }}>{busy ? 'Sending…' : resetSent ? 'Request submitted' : 'Send reset link'}</button>
      </form>
      <button type="button" disabled={busy} onClick={() => { setForgotPassword(false); setResetSent(false); setNotice(''); setPassword(''); }} style={linkStyle}>Back to sign in</button>
    </main>;
  }

  if (status === 'signed-out' && !passwordMode && !createAccount) {
    return <main style={authCardStyle}>
      <div style={{ fontSize: 26, fontWeight: 900, color: '#10232f' }}>GLUCO<span style={{ color: '#00a889' }}>BOSS</span></div>
      <p style={{ color: '#60727b', marginTop: 4 }}>Private family access</p>
      <h1 style={{ fontSize: 24, color: '#10232f' }}>Sign in to GLUCOBOSS</h1>
      <p style={{ color: '#60727b', fontSize: 14 }}>Enter your approved family email to receive a secure sign-in link. No password needed.</p>
      <form onSubmit={sendSignInLink}>
        <label htmlFor="linkEmail" style={labelStyle}>Email address</label>
        <input id="linkEmail" type="email" autoComplete="email" required value={email} onChange={e => { setEmail(e.target.value); setLinkSent(false); }} style={inputStyle} />
        {notice && <p role="alert" style={errorStyle}>{notice}</p>}
        {success && <p role="status" style={{ color: '#087c70', fontSize: 14 }}>{success}</p>}
        {linkSent && <p role="status" style={{ color: '#087c70', fontSize: 14 }}>If your account exists, check your inbox and spam folder for a sign-in link.</p>}
        <button type="submit" disabled={busy || linkSent} style={{ ...buttonStyle, width: '100%', marginTop: 16, opacity: busy || linkSent ? .6 : 1 }}>{busy ? 'Sending…' : linkSent ? 'Link requested' : 'Email me a sign-in link'}</button>
      </form>
      <button type="button" disabled={busy} onClick={() => { setPasswordMode(true); setNotice(''); setLinkSent(false); }} style={linkStyle}>Sign in with a password instead</button>
    </main>;
  }

  if (status === 'signed-out') {
    return <main style={{ maxWidth: 440, margin: '8vh auto', padding: '32px 26px', fontFamily: 'system-ui', background: '#fff', borderRadius: 22, boxShadow: '0 12px 38px #10232f18' }}>
      <div style={{ fontSize: 26, fontWeight: 900, color: '#10232f' }}>GLUCO<span style={{ color: '#00a889' }}>BOSS</span></div>
      <p style={{ color: '#60727b', marginTop: 4 }}>Private family access</p>
      <h1 style={{ fontSize: 24, color: '#10232f', marginTop: 26 }}>{createAccount ? 'Create the family account' : 'Sign in to GLUCOBOSS'}</h1>
      <p style={{ color: '#60727b', fontSize: 14 }}>Use the approved family email. Insulin, food and CGM data are private to approved accounts.</p>
      {success && <p role="status" style={{ color: '#087c70', fontSize: 14 }}>{success}</p>}
      <form onSubmit={submit}>
        <label htmlFor="familyEmail" style={labelStyle}>Email address</label>
        <input id="familyEmail" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} style={inputStyle} />
        <label htmlFor="familyPassword" style={labelStyle}>Password</label>
        <input id="familyPassword" type="password" autoComplete={createAccount ? 'new-password' : 'current-password'} required minLength={6} value={password} onChange={e => setPassword(e.target.value)} style={inputStyle} />
        {notice && <p role="alert" style={{ fontSize: 14, color: '#a43a1c', lineHeight: 1.5 }}>{notice}</p>}
        <button type="submit" disabled={busy} style={{ ...buttonStyle, opacity: busy ? .6 : 1, width: '100%', marginTop: 16 }}>{busy ? 'Please wait…' : createAccount ? 'Create account' : 'Sign in'}</button>
      </form>
      {!createAccount && <button type="button" disabled={busy} onClick={() => { setPasswordMode(false); setPassword(''); setNotice(''); }} style={{ ...linkStyle, display: 'block' }}>Sign in without a password</button>}
      {!createAccount && <button type="button" disabled={busy} onClick={() => { setForgotPassword(true); setPassword(''); setNotice(''); setSuccess(''); }} style={{ ...linkStyle, display: 'block' }}>Forgotten password?</button>}
      <button type="button" onClick={() => { setCreateAccount(!createAccount); setNotice(''); setSuccess(''); }} style={{ border: 0, background: 'transparent', color: '#087c70', cursor: 'pointer', marginTop: 18, fontWeight: 700 }}>
        {createAccount ? 'Already have an account? Sign in' : 'First time? Create the family account'}
      </button>
      <p style={{ fontSize: 12, color: '#71818a', marginTop: 24 }}>GLUCOBOSS is a prototype, not a replacement for CGM alarms or your diabetes care plan.</p>
    </main>;
  }

  return <>
    <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 12, padding: '7px 18px', fontSize: 12, color: '#526873', background: '#eaf3f5' }}>
      <span>Family account {signedInEmail ? `· ${signedInEmail}` : ''}</span>
      <button type="button" onClick={logout} style={{ background: 'transparent', border: 0, textDecoration: 'underline', cursor: 'pointer', color: '#10232f' }}>Sign out</button>
    </div>
    {children}
  </>;
}

const labelStyle = { display: 'block', fontWeight: 700, color: '#10232f', marginTop: 15, marginBottom: 6, fontSize: 14 };
const inputStyle = { width: '100%', boxSizing: 'border-box' as const, padding: '13px 12px', border: '1px solid #b8c9d1', borderRadius: 10, fontSize: 16 };
const buttonStyle = { background: '#10232f', color: '#fff', padding: '13px 18px', border: 0, borderRadius: 12, fontSize: 15, fontWeight: 800, cursor: 'pointer' as const };

const authCardStyle = { maxWidth: 440, margin: '8vh auto', padding: '32px 26px', fontFamily: 'system-ui', background: '#fff', borderRadius: 22, boxShadow: '0 12px 38px #10232f18' };
const linkStyle = { border: 0, background: 'transparent', color: '#087c70', cursor: 'pointer', marginTop: 18, fontWeight: 700 };
const errorStyle = { color: '#a43a1c', fontSize: 14, lineHeight: 1.5 };
