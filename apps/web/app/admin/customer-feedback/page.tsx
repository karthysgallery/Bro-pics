'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Product } from '@bro-pics/shared';
import { useAuth } from '../../../lib/auth-context';
import { AdminDrawer } from '../../../components/admin/AdminDrawer';
import { FormField } from '../../../components/admin/AdminForm';
import { useToast } from '../../../components/ui/Toast';
import { FeedbackImageEditor } from '../../../components/admin/feedback/FeedbackImageEditor';
import {
  FEEDBACK_CATEGORIES,
  FEEDBACK_IMAGE_TYPES,
  FEEDBACK_MAX_UPLOAD_BYTES,
  FEEDBACK_PLACEMENTS,
  FEEDBACK_PRIVACY_CHECKLIST,
  approvalBlocker,
  categoryLabel,
  isLive,
  placementLabel,
  type CustomerFeedback,
  type FeedbackApproval,
  type FeedbackCategory,
  type FeedbackPlacement,
} from '../../../lib/customer-feedback';

interface FormState {
  title: string;
  customerName: string;
  description: string;
  category: FeedbackCategory;
  productId: string;
  placement: FeedbackPlacement;
  allProducts: boolean;
  sortOrder: number;
  isActive: boolean;
  consentConfirmed: boolean;
  privacyChecked: boolean;
  approval: FeedbackApproval;
}

const BLANK: FormState = {
  title: '',
  customerName: '',
  description: '',
  category: 'general',
  productId: '',
  placement: 'both',
  allProducts: false,
  sortOrder: 0,
  isActive: true,
  consentConfirmed: false,
  privacyChecked: false,
  approval: 'pending',
};

const input = 'w-full rounded-xl border border-line bg-paper px-3 py-2 text-xs text-ink focus:border-gold focus:outline-none';

const APPROVAL_CHIP: Record<FeedbackApproval, string> = {
  pending: 'bg-amber-50 text-amber-800 border-amber-200',
  approved: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  rejected: 'bg-red-50 text-red-800 border-red-200',
};

/** Staff pictures need the sign-in token, so they are fetched as blobs (an <img src> can't send it). */
function useAdminImage(item: CustomerFeedback | null, width: number) {
  const { user } = useAuth();
  const [url, setUrl] = useState<string | null>(null);
  const key = item ? `${item.id}:${item.image.version}` : null;
  useEffect(() => {
    setUrl(null); // never show the previous item's (already revoked) picture
    if (!user || !item) return;
    let alive = true;
    let objectUrl: string | null = null;
    void (async () => {
      const token = await user.getIdToken();
      const res = await fetch(`/api/admin/customer-feedback/${item.id}/image?w=${width}&v=${item.image.version}`, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok || !alive) return;
      objectUrl = URL.createObjectURL(await res.blob());
      if (alive) setUrl(objectUrl);
    })();
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refetch only when the picture itself changes
  }, [user, key, width]);
  return url;
}

function Thumb({ item, onClick }: { item: CustomerFeedback; onClick: () => void }) {
  const url = useAdminImage(item, 320);
  return (
    <button type="button" onClick={onClick} className="block h-24 w-14 shrink-0 overflow-hidden rounded-lg border border-line bg-field" aria-label="Preview screenshot">
      {/* eslint-disable-next-line @next/next/no-img-element -- blob URL */}
      {url ? <img src={url} alt="" className="h-full w-full object-cover object-top" /> : <span className="block h-full w-full animate-pulse" />}
    </button>
  );
}

function PreviewModal({ item, onClose }: { item: CustomerFeedback; onClose: () => void }) {
  const url = useAdminImage(item, 1600);
  return (
    <div role="dialog" aria-modal="true" aria-label="Screenshot preview" className="fixed inset-0 z-[70] flex items-center justify-center bg-ink/80 p-4" onClick={onClose}>
      <div className="relative max-h-full" onClick={(e) => e.stopPropagation()}>
        {/* eslint-disable-next-line @next/next/no-img-element -- blob URL */}
        {url ? <img src={url} alt="Feedback screenshot" className="max-h-[88vh] w-auto max-w-[92vw] rounded-xl" /> : <div className="h-64 w-40 animate-pulse rounded-xl bg-paper/20" />}
        <button type="button" onClick={onClose} className="absolute -top-3 -right-3 h-9 w-9 rounded-full bg-paper font-bold text-ink shadow-lg" aria-label="Close preview">
          ×
        </button>
      </div>
    </div>
  );
}

export default function AdminCustomerFeedbackPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [items, setItems] = useState<CustomerFeedback[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [preview, setPreview] = useState<CustomerFeedback | null>(null);

  const [q, setQ] = useState('');
  const [fCategory, setFCategory] = useState('');
  const [fStatus, setFStatus] = useState('');
  const [fProduct, setFProduct] = useState('');
  const [fPlacement, setFPlacement] = useState('');

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<CustomerFeedback | null>(null);
  const [form, setForm] = useState<FormState>(BLANK);
  const [newImage, setNewImage] = useState<Blob | null>(null);
  const [newImageUrl, setNewImageUrl] = useState<string | null>(null);
  const [editorSource, setEditorSource] = useState<Blob | null>(null);
  const [saving, setSaving] = useState(false);
  const editingUrl = useAdminImage(drawerOpen && !newImage ? editing : null, 800);

  const auth = useCallback(async () => ({ Authorization: `Bearer ${await user!.getIdToken()}` }), [user]);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const headers = await auth();
      const [fRes, pRes] = await Promise.all([fetch('/api/admin/customer-feedback', { headers }), fetch('/api/admin/products', { headers })]);
      if (!fRes.ok) throw new Error(fRes.status === 403 ? 'You don’t have permission to manage customer feedback.' : 'Could not load customer feedback.');
      setItems(((await fRes.json()) as { feedback: CustomerFeedback[] }).feedback ?? []);
      if (pRes.ok) setProducts(((await pRes.json()) as { products: Product[] }).products ?? []);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not load customer feedback.', 'error');
    } finally {
      setLoading(false);
    }
  }, [user, auth, showToast]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!newImage) return setNewImageUrl(null);
    const url = URL.createObjectURL(newImage);
    setNewImageUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [newImage]);

  const productTitle = (id: string | null) => (id ? products.find((p) => p.id === id)?.title ?? 'Deleted product' : '—');

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return items.filter((f) => {
      if (needle && ![f.customerName, f.title, f.description, productTitle(f.productId)].some((s) => s.toLowerCase().includes(needle))) return false;
      if (fCategory && f.category !== fCategory) return false;
      if (fProduct && (fProduct === 'none' ? f.productId !== null : f.productId !== fProduct)) return false;
      if (fPlacement && f.placement !== fPlacement) return false;
      if (fStatus === 'live' && !isLive(f)) return false;
      if (fStatus === 'inactive' && f.isActive) return false;
      if (['pending', 'approved', 'rejected'].includes(fStatus) && f.approval !== fStatus) return false;
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, products, q, fCategory, fStatus, fProduct, fPlacement]);

  const openCreate = () => {
    setEditing(null);
    setForm({ ...BLANK, sortOrder: items.length });
    setNewImage(null);
    setEditorSource(null);
    setDrawerOpen(true);
  };
  const openEdit = (f: CustomerFeedback) => {
    setEditing(f);
    setForm({
      title: f.title,
      customerName: f.customerName,
      description: f.description,
      category: f.category,
      productId: f.productId ?? '',
      placement: f.placement,
      allProducts: f.allProducts,
      sortOrder: f.sortOrder,
      isActive: f.isActive,
      consentConfirmed: f.consentConfirmed,
      privacyChecked: f.privacyChecked,
      approval: f.approval,
    });
    setNewImage(null);
    setEditorSource(null);
    setDrawerOpen(true);
  };

  const chooseFile = (file: File | undefined) => {
    if (!file) return;
    if (!(FEEDBACK_IMAGE_TYPES as readonly string[]).includes(file.type)) return showToast('Choose a JPG, PNG or WebP screenshot.', 'error');
    if (file.size > FEEDBACK_MAX_UPLOAD_BYTES) return showToast('This picture is over 10 MB. Take the screenshot again or save it smaller.', 'error');
    setEditorSource(file);
  };

  const editStoredPicture = async () => {
    if (!editing) return;
    const res = await fetch(`/api/admin/customer-feedback/${editing.id}/image?w=2400&v=${editing.image.version}`, { headers: await auth() });
    if (!res.ok) return showToast('Could not open the picture.', 'error');
    setEditorSource(await res.blob());
  };

  const fieldsPayload = () => ({
    title: form.title,
    customerName: form.customerName,
    description: form.description,
    category: form.category,
    productId: form.productId || null,
    placement: form.placement,
    allProducts: !form.productId && form.placement !== 'home' ? form.allProducts : false,
    sortOrder: Math.max(0, Math.round(Number(form.sortOrder) || 0)),
    isActive: form.isActive,
    consentConfirmed: form.consentConfirmed,
    privacyChecked: form.privacyChecked,
  });

  const errorText = async (res: Response, fallback: string) => {
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } | string; message?: string } | null;
    const e = body?.error;
    return (typeof e === 'string' ? e : e?.message) ?? body?.message ?? fallback;
  };

  const save = async () => {
    if (!user || saving) return;
    if (!editing && !newImage) return showToast('Upload the WhatsApp screenshot first.', 'error');
    if (form.approval === 'approved') {
      const blocker = approvalBlocker(form);
      if (blocker) return showToast(blocker, 'error');
    }
    setSaving(true);
    try {
      const headers = await auth();
      let id = editing?.id;
      if (!editing) {
        const body = new FormData();
        body.append('file', newImage!, 'feedback.jpg');
        body.append('fields', JSON.stringify(fieldsPayload()));
        const res = await fetch('/api/admin/customer-feedback', { method: 'POST', headers, body });
        if (!res.ok) throw new Error(await errorText(res, 'Could not save the feedback.'));
        id = ((await res.json()) as { feedback: CustomerFeedback }).feedback.id;
      } else if (newImage) {
        const body = new FormData();
        body.append('file', newImage, 'feedback.jpg');
        const res = await fetch(`/api/admin/customer-feedback/${editing.id}/image`, { method: 'POST', headers, body });
        if (!res.ok) throw new Error(await errorText(res, 'Could not replace the picture.'));
      }
      // Details and approval (a new item is created Pending; approving is this second, checked step).
      if (editing || form.approval !== 'pending') {
        const res = await fetch(`/api/admin/customer-feedback/${id}`, {
          method: 'PATCH',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...fieldsPayload(), approval: form.approval }),
        });
        if (!res.ok) throw new Error(await errorText(res, 'Saved the picture, but the details could not be saved.'));
      }
      showToast(editing ? 'Feedback updated' : 'Feedback added', 'success');
      setDrawerOpen(false);
      await load();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not save the feedback.', 'error');
      if (!editing) await load();
    } finally {
      setSaving(false);
    }
  };

  const patch = async (f: CustomerFeedback, change: Partial<{ isActive: boolean; approval: FeedbackApproval }>, done: string) => {
    if (busyId) return;
    if (change.approval === 'approved' && approvalBlocker(f)) {
      showToast('Open Edit and tick the customer permission and privacy check first.', 'error');
      return openEdit(f);
    }
    setBusyId(f.id);
    try {
      const res = await fetch(`/api/admin/customer-feedback/${f.id}`, { method: 'PATCH', headers: { ...(await auth()), 'Content-Type': 'application/json' }, body: JSON.stringify(change) });
      if (!res.ok) throw new Error(await errorText(res, 'Could not update the feedback.'));
      const updated = ((await res.json()) as { feedback: CustomerFeedback }).feedback;
      setItems((list) => list.map((x) => (x.id === f.id ? updated : x)));
      showToast(done, 'success');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not update the feedback.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (f: CustomerFeedback) => {
    if (busyId) return;
    const who = f.customerName || f.title || 'this feedback';
    if (!window.confirm(`Delete ${who} for good? The screenshot is removed from the website and from storage. This cannot be undone.\n\nTo take it off the website but keep it, use Deactivate instead.`)) return;
    setBusyId(f.id);
    try {
      const res = await fetch(`/api/admin/customer-feedback/${f.id}`, { method: 'DELETE', headers: await auth() });
      if (!res.ok) throw new Error(await errorText(res, 'Could not delete the feedback.'));
      setItems((list) => list.filter((x) => x.id !== f.id));
      showToast('Feedback deleted', 'success');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not delete the feedback.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const move = async (f: CustomerFeedback, dir: -1 | 1) => {
    const ordered = [...items].sort((a, b) => a.sortOrder - b.sortOrder);
    const i = ordered.findIndex((x) => x.id === f.id);
    const j = i + dir;
    if (j < 0 || j >= ordered.length) return;
    [ordered[i], ordered[j]] = [ordered[j]!, ordered[i]!];
    const renumbered = ordered.map((x, index) => ({ ...x, sortOrder: index }));
    setItems(renumbered);
    const res = await fetch('/api/admin/customer-feedback/reorder', {
      method: 'POST',
      headers: { ...(await auth()), 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderedIds: renumbered.map((x) => x.id) }),
    }).catch(() => null);
    if (!res?.ok) {
      showToast('Could not save the new order.', 'error');
      void load();
    } else showToast('Display order saved', 'success');
  };

  const counts = {
    live: items.filter(isLive).length,
    pending: items.filter((f) => f.approval === 'pending').length,
  };
  const pictureUrl = newImageUrl ?? editingUrl;
  const showAllProductsOption = !form.productId && form.placement !== 'home';

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6 md:p-8">
      <div className="flex flex-col justify-between gap-4 border-b border-line pb-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-display text-xl font-bold text-ink md:text-2xl">Customer feedback</h1>
          <p className="text-xs text-ink/60">
            Real WhatsApp messages from customers, shown on the home page and product pages. Each one stays hidden until you approve it.{' '}
            <span className="font-semibold text-ink/80">{counts.live} on the website · {counts.pending} waiting for approval</span>
          </p>
        </div>
        <button type="button" onClick={openCreate} className="rounded-xl bg-gold px-4 py-2 text-xs font-semibold text-ink shadow-xs hover:bg-gold-deep">
          + Add feedback
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, title or product" aria-label="Search feedback" className={`${input} col-span-2 md:col-span-1`} />
        <select value={fStatus} onChange={(e) => setFStatus(e.target.value)} aria-label="Filter by status" className={input}>
          <option value="">All statuses</option>
          <option value="live">On the website</option>
          <option value="pending">Pending</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
          <option value="inactive">Inactive</option>
        </select>
        <select value={fCategory} onChange={(e) => setFCategory(e.target.value)} aria-label="Filter by category" className={input}>
          <option value="">All categories</option>
          {FEEDBACK_CATEGORIES.map((c) => (
            <option key={c.id} value={c.id}>{c.label}</option>
          ))}
        </select>
        <select value={fProduct} onChange={(e) => setFProduct(e.target.value)} aria-label="Filter by product" className={input}>
          <option value="">All products</option>
          <option value="none">Not linked to a product</option>
          {products.map((p) => (
            <option key={p.id} value={p.id}>{p.title}</option>
          ))}
        </select>
        <select value={fPlacement} onChange={(e) => setFPlacement(e.target.value)} aria-label="Filter by display location" className={input}>
          <option value="">All locations</option>
          {FEEDBACK_PLACEMENTS.map((p) => (
            <option key={p.id} value={p.id}>{p.label}</option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="space-y-2">{[0, 1, 2].map((i) => <div key={i} className="h-28 animate-pulse rounded-2xl bg-field" />)}</div>
      ) : items.length === 0 ? (
        <div className="space-y-3 rounded-2xl border border-line bg-paper p-12 text-center">
          <p className="text-sm font-semibold text-ink">No customer feedback yet.</p>
          <p className="text-xs text-ink/55">Upload a WhatsApp screenshot a customer sent you (with their permission).</p>
          <button type="button" onClick={openCreate} className="rounded-xl bg-gold px-3.5 py-1.5 text-xs font-semibold text-ink">Add the first one</button>
        </div>
      ) : filtered.length === 0 ? (
        <p className="rounded-2xl border border-line bg-paper p-8 text-center text-xs text-ink/60">Nothing matches these filters.</p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-line bg-paper">
          <table className="w-full min-w-[960px] text-left text-xs" data-testid="feedback-table">
            <thead className="border-b border-line bg-field text-2xs uppercase tracking-wider text-ink/55">
              <tr>
                <th className="p-3">Screenshot</th>
                <th className="p-3">Customer</th>
                <th className="p-3">Product</th>
                <th className="p-3">Category</th>
                <th className="p-3">Shown on</th>
                <th className="p-3">Status</th>
                <th className="p-3">Order</th>
                <th className="p-3">Uploaded</th>
                <th className="p-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((f) => (
                <tr key={f.id} className="border-b border-line/60 align-top last:border-0" data-testid="feedback-row">
                  <td className="p-3"><Thumb item={f} onClick={() => setPreview(f)} /></td>
                  <td className="p-3">
                    <p className="font-semibold text-ink">{f.customerName || <span className="text-ink/40">No name</span>}</p>
                    {f.title && <p className="text-ink/60">{f.title}</p>}
                  </td>
                  <td className="p-3 text-ink/80">{productTitle(f.productId)}{!f.productId && f.allProducts && <span className="block text-2xs text-ink/50">Every product page</span>}</td>
                  <td className="p-3 text-ink/80">{categoryLabel(f.category)}</td>
                  <td className="p-3 text-ink/80">{placementLabel(f.placement)}</td>
                  <td className="space-y-1 p-3">
                    <span className={`inline-block rounded-full border px-2 py-0.5 text-2xs font-semibold capitalize ${APPROVAL_CHIP[f.approval]}`}>{f.approval}</span>
                    <span className={`block text-2xs font-semibold ${f.isActive ? 'text-emerald-700' : 'text-ink/45'}`}>{f.isActive ? 'Active' : 'Inactive'}</span>
                    {isLive(f) && <span className="block text-2xs font-bold text-emerald-700">● On the website</span>}
                  </td>
                  <td className="p-3">
                    <div className="flex items-center gap-1">
                      <span className="w-6 tabular-nums text-ink/70">{f.sortOrder}</span>
                      <button type="button" onClick={() => move(f, -1)} aria-label="Move up" className="rounded p-1 text-ink/45 hover:bg-field hover:text-ink">▲</button>
                      <button type="button" onClick={() => move(f, 1)} aria-label="Move down" className="rounded p-1 text-ink/45 hover:bg-field hover:text-ink">▼</button>
                    </div>
                  </td>
                  <td className="p-3 text-ink/60">{new Date(f.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                  <td className="p-3">
                    <div className="flex flex-wrap gap-1.5">
                      <button type="button" onClick={() => setPreview(f)} className="rounded-lg border border-line px-2 py-1 font-semibold hover:bg-field">Preview</button>
                      <button type="button" onClick={() => openEdit(f)} className="rounded-lg border border-line px-2 py-1 font-semibold hover:bg-field">Edit</button>
                      <button type="button" disabled={busyId === f.id} onClick={() => patch(f, { isActive: !f.isActive }, f.isActive ? 'Feedback deactivated' : 'Feedback activated')} className="rounded-lg border border-line px-2 py-1 font-semibold hover:bg-field disabled:opacity-50">
                        {f.isActive ? 'Deactivate' : 'Activate'}
                      </button>
                      {f.approval !== 'approved' && (
                        <button type="button" disabled={busyId === f.id} onClick={() => patch(f, { approval: 'approved' }, 'Feedback approved')} className="rounded-lg bg-emerald-600 px-2 py-1 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">Approve</button>
                      )}
                      {f.approval !== 'rejected' && (
                        <button type="button" disabled={busyId === f.id} onClick={() => patch(f, { approval: 'rejected' }, 'Feedback rejected')} className="rounded-lg border border-line px-2 py-1 font-semibold hover:bg-field disabled:opacity-50">Reject</button>
                      )}
                      <button type="button" disabled={busyId === f.id} onClick={() => remove(f)} className="rounded-lg border border-line px-2 py-1 font-semibold text-alert hover:border-alert disabled:opacity-50">Delete</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {preview && <PreviewModal item={preview} onClose={() => setPreview(null)} />}

      <AdminDrawer isOpen={drawerOpen} onClose={() => setDrawerOpen(false)} title={editing ? 'Edit feedback' : 'Add feedback'} subtitle="A real WhatsApp screenshot, shared with the customer’s permission">
        {editorSource ? (
          <FeedbackImageEditor
            source={editorSource}
            onCancel={() => setEditorSource(null)}
            onDone={(blob) => {
              setNewImage(blob);
              setEditorSource(null);
              // A changed picture has to be checked again before it can be approved.
              setForm((p) => ({ ...p, privacyChecked: false, approval: p.approval === 'approved' ? 'pending' : p.approval }));
            }}
          />
        ) : (
          <div className="space-y-4 text-xs">
            <div className="space-y-2 rounded-xl border border-line bg-field p-3.5">
              <span className="block text-2xs font-bold uppercase tracking-wider text-ink">WhatsApp screenshot (required)</span>
              {pictureUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- blob URL
                <img src={pictureUrl} alt="Screenshot to publish" className="mx-auto max-h-80 w-auto rounded-lg border border-line" />
              ) : editing && !newImage ? (
                <div className="mx-auto h-64 w-36 animate-pulse rounded-lg bg-paper" />
              ) : (
                <p className="text-ink/55">JPG, PNG or WebP, up to 10 MB. You can crop it and hide personal details next.</p>
              )}
              <div className="flex flex-wrap gap-2">
                <label className="cursor-pointer rounded-lg bg-gold px-3 py-1.5 text-2xs font-bold text-ink">
                  {pictureUrl ? 'Replace screenshot' : 'Upload screenshot'}
                  <input type="file" accept={FEEDBACK_IMAGE_TYPES.join(',')} className="sr-only" data-testid="feedback-file" onChange={(e) => { chooseFile(e.target.files?.[0]); e.target.value = ''; }} />
                </label>
                {newImage && (
                  <button type="button" onClick={() => setEditorSource(newImage)} className="rounded-lg border border-line bg-paper px-3 py-1.5 text-2xs font-bold">Crop / hide details</button>
                )}
                {editing && !newImage && (
                  <button type="button" onClick={editStoredPicture} className="rounded-lg border border-line bg-paper px-3 py-1.5 text-2xs font-bold">Crop / hide details</button>
                )}
                {newImage && (
                  <button type="button" onClick={() => setNewImage(null)} className="rounded-lg border border-line bg-paper px-3 py-1.5 text-2xs font-bold text-alert">
                    {editing ? 'Keep the current picture' : 'Remove'}
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <FormField label="Customer display name">
                <input value={form.customerName} onChange={(e) => setForm((p) => ({ ...p, customerName: e.target.value }))} maxLength={60} placeholder="e.g. Priya" className={input} />
              </FormField>
              <FormField label="Title (Admin only)">
                <input value={form.title} onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))} maxLength={120} placeholder="e.g. Loved the A3 frame" className={input} />
              </FormField>
            </div>
            <p className="-mt-2 text-2xs text-ink/50">Use a first name only. Leave it empty to show no name.</p>

            <div className="grid grid-cols-2 gap-3">
              <FormField label="Category">
                <select value={form.category} onChange={(e) => setForm((p) => ({ ...p, category: e.target.value as FeedbackCategory }))} className={input}>
                  {FEEDBACK_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                </select>
              </FormField>
              <FormField label="Related product">
                <select value={form.productId} onChange={(e) => setForm((p) => ({ ...p, productId: e.target.value }))} className={input}>
                  <option value="">No product (general feedback)</option>
                  {products.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
                </select>
              </FormField>
            </div>

            <FormField label="Short description (Admin only)">
              <textarea value={form.description} onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))} maxLength={400} rows={2} className={input} />
            </FormField>

            <div className="grid grid-cols-2 gap-3">
              <FormField label="Show on">
                <select value={form.placement} onChange={(e) => setForm((p) => ({ ...p, placement: e.target.value as FeedbackPlacement }))} className={input}>
                  {FEEDBACK_PLACEMENTS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
              </FormField>
              <FormField label="Display order">
                <input type="number" min={0} value={form.sortOrder} onChange={(e) => setForm((p) => ({ ...p, sortOrder: Number(e.target.value) }))} className={input} />
              </FormField>
            </div>
            {form.productId && form.placement !== 'home' && <p className="-mt-2 text-2xs text-ink/55">Shows on this product’s page only.</p>}
            {showAllProductsOption && (
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-field p-3">
                <input type="checkbox" checked={form.allProducts} onChange={(e) => setForm((p) => ({ ...p, allProducts: e.target.checked }))} className="mt-0.5" />
                <span><span className="block font-bold text-ink">Show on every product page</span><span className="text-2xs text-ink/60">Only for general feedback. Without this, feedback with no product shows on the home page only.</span></span>
              </label>
            )}

            <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-900">
              <p className="font-bold">Before approving</p>
              <p>Make sure nothing private is visible in the screenshot:</p>
              <ul className="list-disc space-y-0.5 pl-5">{FEEDBACK_PRIVACY_CHECKLIST.map((c) => <li key={c}>{c}</li>)}</ul>
              <label className="flex cursor-pointer items-start gap-2 pt-1">
                <input type="checkbox" checked={form.consentConfirmed} onChange={(e) => setForm((p) => ({ ...p, consentConfirmed: e.target.checked, approval: !e.target.checked && p.approval === 'approved' ? 'pending' : p.approval }))} className="mt-0.5" />
                <span className="font-semibold">The customer agreed to this being shown on the website</span>
              </label>
              <label className="flex cursor-pointer items-start gap-2">
                <input type="checkbox" checked={form.privacyChecked} onChange={(e) => setForm((p) => ({ ...p, privacyChecked: e.target.checked, approval: !e.target.checked && p.approval === 'approved' ? 'pending' : p.approval }))} className="mt-0.5" />
                <span className="font-semibold">Phone numbers, photos and other personal details are hidden</span>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <FormField label="Approval">
                <select value={form.approval} onChange={(e) => setForm((p) => ({ ...p, approval: e.target.value as FeedbackApproval }))} className={input}>
                  <option value="pending">Pending</option>
                  <option value="approved" disabled={!form.consentConfirmed || !form.privacyChecked}>Approved{!form.consentConfirmed || !form.privacyChecked ? ' (tick both boxes first)' : ''}</option>
                  <option value="rejected">Rejected</option>
                </select>
              </FormField>
              <label className="mt-5 flex cursor-pointer items-center gap-2 rounded-xl border border-line bg-field px-3">
                <input type="checkbox" checked={form.isActive} onChange={(e) => setForm((p) => ({ ...p, isActive: e.target.checked }))} />
                <span className="font-bold text-ink">Active</span>
              </label>
            </div>
            <p className="-mt-2 text-2xs text-ink/55">It shows on the website only when it is Approved and Active.</p>

            <div className="flex justify-end gap-2 border-t border-line pt-4">
              <button type="button" onClick={() => setDrawerOpen(false)} className="rounded-xl border border-line px-4 py-2 font-semibold hover:bg-field">Cancel</button>
              <button type="button" onClick={save} disabled={saving} className="rounded-xl bg-gold px-5 py-2 font-bold text-ink hover:bg-gold-deep disabled:opacity-50">
                {saving ? 'Saving…' : editing ? 'Save changes' : 'Add feedback'}
              </button>
            </div>
          </div>
        )}
      </AdminDrawer>
    </div>
  );
}
