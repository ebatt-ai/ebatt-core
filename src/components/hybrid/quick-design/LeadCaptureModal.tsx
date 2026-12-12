'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import type { QuickDesignScenario } from '@/lib/hybrid-calculator/auto-sizer/types';

interface LeadCaptureModalProps {
  scenario: QuickDesignScenario;
  onClose: () => void;
}

type SubmitState = 'idle' | 'submitting' | 'success' | 'error';

interface FormErrors {
  fullName?: string;
  email?: string;
  consent?: string;
}

function validateForm(fullName: string, email: string, consent: boolean): FormErrors {
  const errors: FormErrors = {};
  if (!fullName.trim() || fullName.trim().length < 2) {
    errors.fullName = 'Name is required (at least 2 characters)';
  }
  if (fullName.length > 100) {
    errors.fullName = 'Name must be under 100 characters';
  }
  if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.email = 'Valid email address is required';
  }
  if (!consent) {
    errors.consent = 'Please agree to receive your design report';
  }
  return errors;
}

function flattenSimulationInput(scenario: QuickDesignScenario): Record<string, unknown> {
  const { simulationInput } = scenario;
  return {
    topology: simulationInput.system.topology,
    controlMode: simulationInput.system.controlMode,
    latitude: simulationInput.system.latitude,
    seed: simulationInput.seed,
    load: simulationInput.load,
    ...(simulationInput.pv ? { pv: simulationInput.pv } : {}),
    ...(simulationInput.battery ? { battery: simulationInput.battery } : {}),
    ...(simulationInput.generator ? { generator: simulationInput.generator } : {}),
  };
}

export function LeadCaptureModal({ scenario, onClose }: LeadCaptureModalProps): React.ReactElement {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [company, setCompany] = useState('');
  const [consent, setConsent] = useState(false);
  const [submitState, setSubmitState] = useState<SubmitState>('idle');
  const [errorMessage, setErrorMessage] = useState('');
  const [formErrors, setFormErrors] = useState<FormErrors>({});

  async function handleSubmit(e: FormEvent): Promise<void> {
    e.preventDefault();
    setFormErrors({});
    setErrorMessage('');

    const errors = validateForm(fullName, email, consent);
    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      return;
    }

    setSubmitState('submitting');

    try {
      // Step 1: Create simulation record
      const simRes = await fetch('/api/v1/hybrid/simulations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(flattenSimulationInput(scenario)),
      });

      if (simRes.status === 429) {
        setSubmitState('error');
        setErrorMessage('Rate limit reached. Please try again in a few minutes.');
        return;
      }

      if (!simRes.ok) {
        setSubmitState('error');
        setErrorMessage('Failed to save design. Please try again.');
        return;
      }

      const simData = await simRes.json();
      const simulationId: string = simData.result?.id;

      if (!simulationId) {
        setSubmitState('error');
        setErrorMessage('Unexpected response. Please try again.');
        return;
      }

      // Step 2: Save contact info
      const contactRes = await fetch(`/api/v1/hybrid/simulations/${simulationId}/contact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: fullName.trim(),
          email: email.trim(),
          company: company.trim() || undefined,
          consent: true,
          requestDiscussion: false,
          requestQuote: false,
        }),
      });

      if (!contactRes.ok) {
        setSubmitState('error');
        setErrorMessage('Failed to save contact info. Please try again.');
        return;
      }

      setSubmitState('success');
    } catch {
      setSubmitState('error');
      setErrorMessage('Network error. Please check your connection and try again.');
    }
  }

  if (submitState === 'success') {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={onClose}>
        <div className="bg-slate-800 rounded-xl border border-slate-700 p-6 max-w-md w-full mx-4" onClick={(e) => e.stopPropagation()}>
          <div className="text-center space-y-3">
            <div className="text-3xl">&#9993;</div>
            <h3 className="text-lg font-semibold text-white">Report Sent!</h3>
            <p className="text-slate-400 text-sm">
              Your {scenario.label} design report has been sent to <span className="text-white">{email}</span>.
            </p>
            <button type="button" onClick={onClose} className="mt-4 px-4 py-2 rounded-lg bg-blue-600 text-white hover:bg-blue-500 transition-colors text-sm font-medium">
              Close
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={onClose}>
      <div className="bg-slate-800 rounded-xl border border-slate-700 p-6 max-w-md w-full mx-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-white">Get Your Full Report</h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white text-xl leading-none">&times;</button>
        </div>
        <p className="text-slate-400 text-sm mb-4">
          Enter your details to receive the full <span className="text-white font-medium">{scenario.label}</span> design report by email.
        </p>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label htmlFor="lead-name" className="block text-sm text-slate-300 mb-1">Name *</label>
            <input id="lead-name" type="text" value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Your full name" className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-600 text-white text-sm placeholder-slate-500 focus:outline-none focus:border-blue-500" />
            {formErrors.fullName && <p className="text-red-400 text-xs mt-1">{formErrors.fullName}</p>}
          </div>

          <div>
            <label htmlFor="lead-email" className="block text-sm text-slate-300 mb-1">Email *</label>
            <input id="lead-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-600 text-white text-sm placeholder-slate-500 focus:outline-none focus:border-blue-500" />
            {formErrors.email && <p className="text-red-400 text-xs mt-1">{formErrors.email}</p>}
          </div>

          <div>
            <label htmlFor="lead-company" className="block text-sm text-slate-300 mb-1">Company</label>
            <input id="lead-company" type="text" value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Optional" maxLength={200} className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-600 text-white text-sm placeholder-slate-500 focus:outline-none focus:border-blue-500" />
          </div>

          <label className="flex items-start gap-2 cursor-pointer">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-1 rounded border-slate-600" />
            <span className="text-xs text-slate-400">I agree to receive my design report by email *</span>
          </label>
          {formErrors.consent && <p className="text-red-400 text-xs">{formErrors.consent}</p>}
          <Link href="/privacy" className="block text-xs text-slate-400 underline hover:text-slate-200">Privacy Policy</Link>

          {errorMessage && (
            <div className="text-sm text-red-400 bg-red-900/20 border border-red-800 rounded-lg px-3 py-2">
              {errorMessage}
            </div>
          )}

          <button type="submit" disabled={submitState === 'submitting'} className="w-full py-2 rounded-lg bg-blue-600 text-white font-medium text-sm hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors">
            {submitState === 'submitting' ? 'Sending...' : 'Send My Report'}
          </button>
        </form>
      </div>
    </div>
  );
}
