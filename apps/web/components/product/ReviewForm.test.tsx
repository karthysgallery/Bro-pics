import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ReviewForm } from './ReviewForm';
import { useAuth } from '../../lib/auth-context';

vi.mock('../../lib/auth-context', () => ({ useAuth: vi.fn() }));

const mockGetIdToken = vi.fn().mockResolvedValue('fake-token');
const mockFetch = vi.fn();
global.fetch = mockFetch as unknown as typeof fetch;

const signedIn = () =>
  vi.mocked(useAuth).mockReturnValue({ user: { uid: 'user_1', getIdToken: mockGetIdToken }, loading: false } as unknown as ReturnType<typeof useAuth>);

const fillAndSubmit = () => {
  fireEvent.click(screen.getByRole('button', { name: /write a review/i }));
  fireEvent.click(screen.getByRole('radio', { name: '5 stars' }));
  fireEvent.change(screen.getByLabelText(/your name/i), { target: { value: 'Priya' } });
  fireEvent.change(screen.getByLabelText(/your review/i), { target: { value: 'Really happy with it' } });
  fireEvent.click(screen.getByRole('button', { name: /submit review/i }));
};

describe('ReviewForm', () => {
  beforeEach(() => vi.clearAllMocks());

  it('asks a signed-out visitor to sign in', () => {
    vi.mocked(useAuth).mockReturnValue({ user: null, loading: false } as unknown as ReturnType<typeof useAuth>);
    render(<ReviewForm productId="prod_1" />);
    expect(screen.getByText(/to write a review/i)).toBeInTheDocument();
  });

  it('renders nothing while auth is still loading', () => {
    vi.mocked(useAuth).mockReturnValue({ user: null, loading: true } as unknown as ReturnType<typeof useAuth>);
    const { container } = render(<ReviewForm productId="prod_1" />);
    expect(container.textContent).toBe('');
  });

  it('sends stars, name, optional title and review, then says it awaits approval', async () => {
    signedIn();
    mockFetch.mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ id: 'review_1', status: 'pending' }) });
    render(<ReviewForm productId="prod_1" />);
    fillAndSubmit();
    await waitFor(() => expect(screen.getByText(/will appear here once it is approved/i)).toBeInTheDocument());
    const sent = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(sent).toMatchObject({ productId: 'prod_1', rating: 5, authorName: 'Priya', title: '', body: 'Really happy with it', media: [] });
  });

  it('asks for a star rating and a review before sending', () => {
    signedIn();
    render(<ReviewForm productId="prod_1" />);
    fireEvent.click(screen.getByRole('button', { name: /write a review/i }));
    fireEvent.click(screen.getByRole('button', { name: /submit review/i }));
    expect(screen.getByRole('alert').textContent).toMatch(/star rating/i);
    fireEvent.click(screen.getByRole('radio', { name: '4 stars' }));
    fireEvent.click(screen.getByRole('button', { name: /submit review/i }));
    expect(screen.getByRole('alert').textContent).toMatch(/few words/i);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('shows the duplicate message on a 409', async () => {
    signedIn();
    mockFetch.mockResolvedValueOnce({ ok: false, status: 409, json: () => Promise.resolve({}) });
    render(<ReviewForm productId="prod_1" />);
    fillAndSubmit();
    await waitFor(() => expect(screen.getByText(/already reviewed/i)).toBeInTheDocument());
  });

  it('sends once even when Submit is pressed twice quickly', async () => {
    signedIn();
    let resolve!: (v: unknown) => void;
    mockFetch.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    render(<ReviewForm productId="prod_1" />);
    fillAndSubmit();
    fireEvent.click(screen.getByRole('button', { name: /sending/i }));
    resolve({ ok: true, status: 200, json: () => Promise.resolve({}) });
    await waitFor(() => expect(screen.getByText(/once it is approved/i)).toBeInTheDocument());
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('recovers from a network failure with a message', async () => {
    signedIn();
    mockFetch.mockRejectedValueOnce(new Error('offline'));
    render(<ReviewForm productId="prod_1" />);
    fillAndSubmit();
    await waitFor(() => expect(screen.getByText(/check your connection/i)).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /submit review/i })).not.toBeDisabled();
  });
});
