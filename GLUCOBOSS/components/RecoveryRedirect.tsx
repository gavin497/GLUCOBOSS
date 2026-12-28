'use client';

import { useEffect } from 'react';

// Supabase may use the configured site URL when the requested redirect is not allowlisted.
export default function RecoveryRedirect() {
  useEffect(() => {
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    const query = new URLSearchParams(window.location.search);
    if ((['recovery', 'magiclink', 'email', 'signup'].includes(fragment.get('type') || '') || fragment.has('access_token')) || fragment.has('error') || query.has('error')) {
      window.location.replace('/dashboard' + window.location.search + window.location.hash);
    }
  }, []);
  return null;
}
