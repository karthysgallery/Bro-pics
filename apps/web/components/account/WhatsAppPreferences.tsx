'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../lib/auth-context';

interface Topic {
  topic: string;
  label: string;
  on: boolean;
}

/** The customer's WhatsApp switches, one per kind of promotional message. Order updates are not affected. */
export function WhatsAppPreferences() {
  const { user } = useAuth();
  const [topics, setTopics] = useState<Topic[] | null>(null);
  const [available, setAvailable] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user) return;
    const idToken = await user.getIdToken();
    const res = await fetch('/api/account/whatsapp-preferences', { headers: { Authorization: `Bearer ${idToken}` } });
    const body = (await res.json().catch(() => ({}))) as { available?: boolean; topics?: Topic[] };
    setAvailable(body.available !== false);
    setTopics(body.topics ?? []);
  }, [user]);

  useEffect(() => {
    void load().catch(() => setProblem('Could not load your WhatsApp choices.'));
  }, [load]);

  const toggle = async (t: Topic) => {
    if (!user) return;
    setBusy(t.topic);
    setProblem(null);
    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/account/whatsapp-preferences', {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic: t.topic, optIn: !t.on }),
      });
      if (!res.ok) throw new Error();
      await load();
    } catch {
      setProblem('Could not save. Please try again.');
    } finally {
      setBusy(null);
    }
  };

  if (!available) return null;
  return (
    <section className="rounded-3xl bg-paper border border-line p-6 shadow-sm" aria-labelledby="wa-prefs">
      <h2 id="wa-prefs" className="font-display text-base font-bold text-ink mb-1">WhatsApp messages</h2>
      <p className="text-xs text-ink/65 mb-4">Choose what we may send you on WhatsApp. Order and delivery updates always come, because they are part of your order. Reply STOP to any message to stop all promotions.</p>
      {topics === null ? (
        <div className="h-24 animate-pulse rounded-2xl bg-field" />
      ) : (
        <ul className="divide-y divide-line">
          {topics.map((t) => (
            <li key={t.topic} className="flex items-center justify-between gap-4 py-3">
              <span className="text-sm text-ink">{t.label}</span>
              <button
                type="button"
                role="switch"
                aria-checked={t.on}
                aria-label={t.label}
                disabled={busy !== null}
                onClick={() => toggle(t)}
                className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${t.on ? 'bg-ink' : 'bg-line'} disabled:opacity-50`}
              >
                <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-paper transition-all ${t.on ? 'left-[22px]' : 'left-0.5'}`} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {problem && <p role="alert" className="mt-2 text-xs text-alert">{problem}</p>}
    </section>
  );
}
