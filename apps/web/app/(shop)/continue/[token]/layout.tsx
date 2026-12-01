import type { Metadata } from 'next';

// The address carries a private token: never indexed, never sent on as a referrer.
export const metadata: Metadata = {
  title: 'Continue your order',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default function ContinueLayout({ children }: { children: React.ReactNode }) {
  return children;
}
