'use client';

import { useEffect } from 'react';

// Supabase may use the configured site URL when the requested redirect is not allowlisted.
export default function RecoveryRedirect() {
  useEffect(() => {
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    const query = new URLSearchParams(window.location.search);
    if (fragment.get('type') === 'recovery' || fragment.has('error') || query.has('error')) {
      window.location.replace('/dashboard' + window.location.search + window.location.hash);
    }
  }, []);
  return null;
}
