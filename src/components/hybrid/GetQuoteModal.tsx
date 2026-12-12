'use client';

/**
 * GetQuoteModal — quote-request form posting to /api/v1/vendor-leads.
 *
 * Anon-allowed (the underlying route uses authenticateRequestAllowAnon).
 * Stores user-supplied contact details verbatim; the vendor only sees those
 * fields after they unlock the lead via POST /api/v1/vendor-leads/[id]/unlock.
 *
 * EBATT-229a Sprint 3 (spec §4.4 + §3.1).
 */
import { useState, type FormEvent } from 'react';
import type { VendorContactPreference } from '@/lib/vendor-listings/types';

export interface GetQuoteModalProps {
  open: boolean;
  vendorId: number;
  vendorName: string;
  systemSpec: object;
  locationSummary: object;
  initialContactDetails?: { name?: string; email?: string };
  onClose: () => void;
  onSuccess?: (leadId: string) => void;
}

type SubmitState = 'idle' | 'submitting' | 'success' | 'error';

interface FormErrors {
  name?: string;
  email?: string;
  phone?: string;
  message?: string;
  general?: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validate(name: string, email: string, phone: string, message: string): FormErrors {
  const errors: FormErrors = {};
  const trimmedName = name.trim();
  if (trimmedName.length < 2) errors.name = 'Name must be at least 2 characters';
  else if (trimmedName.length > 200) errors.name = 'Name must be 200 characters or less';

  if (!EMAIL_RE.test(email)) errors.email = 'Enter a valid email address';
  else if (email.length > 254) errors.email = 'Email is too long';

  if (phone && phone.length > 40) errors.phone = 'Phone must be 40 characters or less';
  if (message.length > 500) errors.message = 'Message must be 500 characters or less';
  return errors;
}

interface ZodIssue { path: (string | number)[]; message: string }

function mapZodIssues(issues: unknown): FormErrors {
  if (!Array.isArray(issues)) return {};
  const errors: FormErrors = {};
  for (const raw of issues) {
    const issue = raw as ZodIssue;
    const field = issue.path?.[issue.path.length - 1];
    if (field === 'name' || field === 'email' || field === 'phone' || field === 'message') {
      errors[field] = issue.message;
    } else {
      errors.general = errors.general ?? issue.message;
    }
  }
  return errors;
}

export function GetQuoteModal({
  open,
  vendorId,
  vendorName,
  systemSpec,
  locationSummary,
  initialContactDetails,
  onClose,
  onSuccess,
}: GetQuoteModalProps): React.ReactElement | null {
  const [name, setName] = useState(initialContactDetails?.name ?? '');
  const [email, setEmail] = useState(initialContactDetails?.email ?? '');
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState('');
  const [contactPreference, setContactPreference] = useState<VendorContactPreference>('email');
  const [submitState, setSubmitState] = useState<SubmitState>('idle');
  const [errors, setErrors] = useState<FormErrors>({});

  if (!open) return null;

  async function handleSubmit(e: FormEvent): Promise<void> {
    e.preventDefault();
    const fieldErrors = validate(name, email, phone, message);
    if (Object.keys(fieldErrors).length > 0) {
      setErrors(fieldErrors);
      return;
    }
    setErrors({});
    setSubmitState('submitting');

    try {
      const res = await fetch('/api/v1/vendor-leads', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          vendorId,
          triggerType: 'calculator_match',
          systemSpec,
          locationSummary,
          contactDetails: {
            name: name.trim(),
            email: email.trim(),
            ...(phone.trim() ? { phone: phone.trim() } : {}),
            ...(message.trim() ? { message: message.trim() } : {}),
          },
          contactPreference,
        }),
      });

      if (res.status === 200) {
        const json = await res.json().catch(() => null);
        const leadId: string | undefined = json?.result?.leadId;
        setSubmitState('success');
        if (leadId) onSuccess?.(leadId);
        setTimeout(() => onClose(), 2500);
        return;
      }

      if (res.status === 429) {
        setErrors({ general: 'Too many requests, try again in a minute.' });
      } else if (res.status === 400) {
        const json = await res.json().catch(() => null);
        const issues = json?.error?.details?.issues;
        const mapped = mapZodIssues(issues);
        setErrors(
          Object.keys(mapped).length > 0 ? mapped : { general: 'Please check your details.' },
        );
      } else if (res.status === 404) {
        setErrors({ general: 'Vendor unavailable.' });
      } else {
        setErrors({ general: 'Something went wrong, please try again.' });
      }
      setSubmitState('error');
    } catch {
      setErrors({ general: 'Network error. Please check your connection and try again.' });
      setSubmitState('error');
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Request quote from ${vendorName}`}
      className="hybrid-quote-modal__overlay fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      onClick={onClose}
    >
      <div
        className="hybrid-quote-modal__panel bg-slate-800 rounded-xl border border-slate-700 p-6 max-w-md w-full mx-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="hybrid-quote-modal__header flex items-center justify-between mb-4">
          <h3 className="hybrid-quote-modal__title text-lg font-semibold text-white">Request a Quote</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="hybrid-quote-modal__close text-slate-400 hover:text-white text-xl leading-none"
          >
            &times;
          </button>
        </div>

        {submitState === 'success' ? (
          <div className="hybrid-quote-modal__success space-y-3 text-center py-4">
            <div className="text-3xl">&#10003;</div>
            <p className="text-white text-sm">
              Quote request sent. {vendorName} will respond within 24 hours.
            </p>
          </div>
        ) : (
          <>
            <p className="hybrid-quote-modal__intro text-slate-400 text-sm mb-4">
              Send your details to <span className="hybrid-quote-modal__vendor text-white font-medium">{vendorName}</span>.
              They will respond within 24 hours.
            </p>
            <form onSubmit={handleSubmit} className="hybrid-quote-modal__form space-y-3">
              <div className="hybrid-quote-modal__field">
                <label htmlFor="quote-name" className="hybrid-quote-modal__label block text-sm text-slate-300 mb-1">Name *</label>
                <input
                  id="quote-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={200}
                  className="hybrid-quote-modal__input w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-600 text-white text-sm placeholder-slate-500 focus:outline-none focus:border-blue-500"
                />
                {errors.name && <p className="hybrid-quote-modal__error text-red-400 text-xs mt-1">{errors.name}</p>}
              </div>
              <div className="hybrid-quote-modal__field">
                <label htmlFor="quote-email" className="hybrid-quote-modal__label block text-sm text-slate-300 mb-1">Email *</label>
                <input
                  id="quote-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  maxLength={254}
                  className="hybrid-quote-modal__input w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-600 text-white text-sm placeholder-slate-500 focus:outline-none focus:border-blue-500"
                />
                {errors.email && <p className="hybrid-quote-modal__error text-red-400 text-xs mt-1">{errors.email}</p>}
              </div>
              <div className="hybrid-quote-modal__field">
                <label htmlFor="quote-phone" className="hybrid-quote-modal__label block text-sm text-slate-300 mb-1">Phone</label>
                <input
                  id="quote-phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  maxLength={40}
                  placeholder="Optional"
                  className="hybrid-quote-modal__input w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-600 text-white text-sm placeholder-slate-500 focus:outline-none focus:border-blue-500"
                />
                {errors.phone && <p className="hybrid-quote-modal__error text-red-400 text-xs mt-1">{errors.phone}</p>}
              </div>
              <fieldset className="hybrid-quote-modal__fieldset text-sm text-slate-300">
                <legend className="hybrid-quote-modal__legend mb-1">Preferred contact</legend>
                <div className="hybrid-quote-modal__radio-group flex gap-3 text-xs">
                  {(['email', 'phone', 'either'] as const).map((opt) => (
                    <label key={opt} className="hybrid-quote-modal__radio flex items-center gap-1.5">
                      <input
                        type="radio"
                        name="contactPreference"
                        value={opt}
                        checked={contactPreference === opt}
                        onChange={() => setContactPreference(opt)}
                      />
                      <span className="capitalize">{opt}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className="hybrid-quote-modal__field">
                <label htmlFor="quote-message" className="hybrid-quote-modal__label block text-sm text-slate-300 mb-1">Message</label>
                <textarea
                  id="quote-message"
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  maxLength={500}
                  rows={3}
                  placeholder="Optional — installation timeline, site notes, etc."
                  className="hybrid-quote-modal__input w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-600 text-white text-sm placeholder-slate-500 focus:outline-none focus:border-blue-500"
                />
                {errors.message && <p className="hybrid-quote-modal__error text-red-400 text-xs mt-1">{errors.message}</p>}
              </div>

              {errors.general && (
                <div className="hybrid-quote-modal__general-error text-sm text-red-400 bg-red-900/20 border border-red-800 rounded-lg px-3 py-2">
                  {errors.general}
                </div>
              )}

              <button
                type="submit"
                disabled={submitState === 'submitting'}
                className="hybrid-quote-modal__submit w-full py-2 rounded-lg bg-blue-600 text-white font-medium text-sm hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {submitState === 'submitting' ? 'Sending...' : 'Send Quote Request'}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
