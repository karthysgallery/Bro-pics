'use client';

import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';

type Status = 'opted_in' | 'not_opted_in' | 'opted_out';

/**
 * Unticked box: "Send me order reminders and offers on WhatsApp". The choice is saved the moment it is ticked or
 * unticked, for the customer's verified sign-in number. Customers who already said yes just see a short note.
 */
export function WhatsAppUpdatesOptIn({ user }: { user: User }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [available, setAvailable] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [alreadyOn, setAlreadyOn] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const token = await user.getIdToken();
        const res = await fetch('/api/account/whatsapp-updates', { headers: { Authorization: `Bearer ${token}` } });
        if (!res.ok) return;
        const data = (await res.json()) as { status: Status; available: boolean };
        if (cancelled) return;
        setStatus(data.status);
        setAvailable(data.available);
        setAlreadyOn(data.status === 'opted_in');
      } catch {
        /* the box is optional: if it cannot load, checkout goes on without it */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  if (!available || status === null) return null;
  if (alreadyOn && status === 'opted_in') {
    return <p className="mt-3 text-2xs text-ink/55">You get order reminders and offers on WhatsApp. Reply STOP there anytime to stop.</p>;
  }

  const change = async (optIn: boolean) => {
    setSaving(true);
    setError(null);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/account/whatsapp-updates', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ optIn }) });
      if (!res.ok) throw new Error();
      setStatus(optIn ? 'opted_in' : 'opted_out');
    } catch {
      setError('Could not save this choice. You can still place your order.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-3">
      <label className="flex cursor-pointer items-start gap-2.5 text-xs leading-snug text-ink/75">
        <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-ink" checked={status === 'opted_in'} disabled={saving} onChange={(e) => change(e.target.checked)} />
        <span>Send me order reminders and offers on WhatsApp. Reply STOP anytime to stop.</span>
      </label>
      {error && <p className="mt-1 text-2xs text-alert">{error}</p>}
    </div>
  );
}
