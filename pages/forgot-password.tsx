import { useCallback, useEffect, useRef, useState } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import styles from '../styles/Login.module.css';
import PasswordInput from '../components/PasswordInput';
import { notifyError, notifySuccess } from '@/utils/notify';
import { getApiBaseUrl } from '@/utils/network';

interface ApiResponse {
  success: boolean;
  message: string;
  data?: {
    email?: string;
    verified?: boolean;
    emailCodeSent?: boolean;
    emailVerified?: boolean;
  };
}

type HcaptchaClient = {
  render?: (container: HTMLElement) => string | number;
  getResponse?: (widgetId?: string) => string;
};

type WindowWithHcaptcha = Window & typeof globalThis & {
  hcaptcha?: HcaptchaClient;
};

export default function ForgotPasswordPage() {
  const router = useRouter();
  const API_BASE_URL = getApiBaseUrl();
  const BROWSER_ID_KEY = 'intruder_browser_id';

  const [accountEmail, setAccountEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [showNotFoundWarningIcon, setShowNotFoundWarningIcon] = useState(false);
  const [showHcaptcha, setShowHcaptcha] = useState(false);
  const [hcaptchaReady, setHcaptchaReady] = useState(false);
  const [hcaptchaVerifying, setHcaptchaVerifying] = useState(false);
  const [hcaptchaWidgetKey, setHcaptchaWidgetKey] = useState(0);
  const [hcaptchaSiteKey, setHcaptchaSiteKey] = useState('');
  const hcaptchaContainerRef = useRef<HTMLDivElement | null>(null);
  const hcaptchaWidgetIdRef = useRef<string | null>(null);
  const [captchaTimerText, setCaptchaTimerText] = useState('Protected');
  const [captchaStatusMessage, setCaptchaStatusMessage] = useState('');
  const [pendingSendRequest, setPendingSendRequest] = useState(false);

  // Admin password reset flow state
  const [step, setStep] = useState<'account' | 'email' | 'password'>('account');
  const [emailCode, setEmailCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const getBrowserId = useCallback(() => {
    if (typeof window === 'undefined') return 'server_browser';
    try {
      const existing = localStorage.getItem(BROWSER_ID_KEY);
      if (existing && /^[A-Za-z0-9_-]{8,45}$/.test(existing)) return existing;

      const generated = (window.crypto && typeof window.crypto.randomUUID === 'function')
        ? window.crypto.randomUUID().replace(/-/g, '')
        : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 18)}`;
      const browserId = generated.slice(0, 45);
      localStorage.setItem(BROWSER_ID_KEY, browserId);
      return browserId;
    } catch {
      return `anon_${Date.now().toString(36)}`;
    }
  }, [BROWSER_ID_KEY]);

  const getRawFetch = useCallback(() => {
    return fetch;
  }, []);

  useEffect(() => {
    const q = router.query.email;
    if (typeof q === 'string' && q.trim()) setAccountEmail(q.trim());
  }, [router.query.email]);

  useEffect(() => {
    let isActive = true;
    const rawFetch = getRawFetch();

    const fetchCaptchaSettings = async () => {
      try {
        const res = await rawFetch(`${API_BASE_URL}/settings_api.php?action=public_login_captcha_settings`, {
          method: 'GET',
        });
        const data = await res.json();
        if (!isActive) return;
        if (res.ok && data.success && data.data) {
          if (data.data.hcaptcha_site_key) {
            setHcaptchaSiteKey(data.data.hcaptcha_site_key);
          }
        }
      } catch {
        if (!isActive) return;
      }
    };

    void fetchCaptchaSettings();

    return () => {
      isActive = false;
    };
  }, [API_BASE_URL, getRawFetch]);

  useEffect(() => {
    if (!error) return;
    void notifyError(error);
    setError(null);
  }, [error]);

  useEffect(() => {
    if (!success) return;
    void notifySuccess(success);
    setSuccess(null);
  }, [success]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const existing = document.querySelector('script[src*="hcaptcha.com/1/api.js"]');
    if (existing) {
      setHcaptchaReady(true);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://js.hcaptcha.com/1/api.js';
    script.async = true;
    script.defer = true;
    script.onload = () => setHcaptchaReady(true);
    script.onerror = () => setCaptchaStatusMessage('CAPTCHA failed to load. Refresh and try again.');
    document.head.appendChild(script);
  }, []);

  useEffect(() => {
    if (!showHcaptcha || !hcaptchaReady || !hcaptchaSiteKey) return;
    const container = hcaptchaContainerRef.current;
    if (!container) return;
    container.innerHTML = '';
    const widgetDiv = document.createElement('div');
    widgetDiv.className = 'h-captcha';
    widgetDiv.setAttribute('data-sitekey', hcaptchaSiteKey);
    widgetDiv.setAttribute('data-theme', 'dark');
    widgetDiv.setAttribute('data-size', 'normal');
    container.appendChild(widgetDiv);
    const hc = (window as any).hcaptcha;
    if (hc && typeof hc.render === 'function') {
      try {
        const widgetId = hc.render(widgetDiv);
        hcaptchaWidgetIdRef.current = widgetId != null ? String(widgetId) : null;
      } catch { /* already rendered */ }
    }
  }, [showHcaptcha, hcaptchaReady, hcaptchaSiteKey, hcaptchaWidgetKey]);

  const openHcaptcha = useCallback(() => {
    setShowHcaptcha(true);
    setCaptchaTimerText('Ready');
    setCaptchaStatusMessage('Complete CAPTCHA to continue.');
    setHcaptchaWidgetKey((current) => current + 1);
  }, []);

  const handleCaptchaClose = useCallback(() => {
    if (hcaptchaVerifying) return;
    setShowHcaptcha(false);
    setPendingSendRequest(false);
    setCaptchaStatusMessage('CAPTCHA dismissed. You may try again.');
    setCaptchaTimerText('Protected');
  }, [hcaptchaVerifying]);

  const requestForgotPassword = useCallback(async (captchaToken?: string) => {
    const v = accountEmail.trim();
    if (!v) return;

    setLoading(true);
    try {
      const rawFetch = getRawFetch();
      const res = await rawFetch(`${API_BASE_URL}/auth.php?action=forgot_password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Client-Browser-ID': getBrowserId(),
        },
        credentials: 'include',
        body: JSON.stringify({ email: v, ...(captchaToken ? { captchaToken } : {}) }),
      });

      const data: ApiResponse = await res.json();

      if (data.success) {
        if (data.data?.emailCodeSent) {
          // Admin flow — email code sent, go to email verification step
          setStep('email');
          setEmailCode('');
          setSuccess(null);
          setError(null);
        } else {
          setSuccess(data.message || 'If the account exists, a password reset email has been sent.');
        }
      } else if (res.status === 404) {
        setError(null);
        setShowNotFoundWarningIcon(true);
      } else {
        const msg = data.message || 'Request failed.';
        setError(msg);
      }
    } catch (err) {
      console.error(err);
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [API_BASE_URL, accountEmail, getBrowserId, getRawFetch]);

  const verifyForgotHcaptchaToken = useCallback(async () => {
    if (typeof window === 'undefined' || !hcaptchaSiteKey) return;
    const hc = (window as WindowWithHcaptcha).hcaptcha;
    const widgetId = hcaptchaWidgetIdRef.current ?? undefined;
    const token = hc?.getResponse?.(widgetId);
    if (!token) {
      setError('Please complete the CAPTCHA challenge.');
      return;
    }

    if (hcaptchaVerifying) return;
    setHcaptchaVerifying(true);
    setCaptchaTimerText('Verifying');
    setCaptchaStatusMessage('Validating CAPTCHA...');

    try {
      setCaptchaTimerText('Verified');
      setCaptchaStatusMessage('CAPTCHA verified. Sending request...');
      setShowHcaptcha(false);
      setPendingSendRequest(false);
      await requestForgotPassword(token);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'CAPTCHA verification failed.';
      setCaptchaTimerText('Retry required');
      setCaptchaStatusMessage(msg);
    } finally {
      setHcaptchaVerifying(false);
    }
  }, [hcaptchaSiteKey, hcaptchaVerifying, requestForgotPassword]);

  // Step 1: Submit email - show captcha before request
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setShowNotFoundWarningIcon(false);

    const v = accountEmail.trim();
    if (!v) {
      setError('Please enter your email.');
      return;
    }

    setPendingSendRequest(true);
    openHcaptcha();
  };

  // Step 2: Verify email code
  const handleVerifyEmailCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const cleanEmailCode = emailCode.trim().toUpperCase().replace(/[^A-Z]/g, '');
    if (cleanEmailCode.length !== 6) {
      setError('Enter the 6-letter code sent to your admin email.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(`${API_BASE_URL}/auth.php?action=forgot_password_verify_email_code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          email: accountEmail.trim(),
          emailCode: cleanEmailCode,
        }),
      });

      const data: ApiResponse = await res.json();

      if (data.success) {
        setStep('password');
        setError(null);
        setSuccess(null);
      } else {
        setError(data.message || 'Invalid email verification code.');
      }
    } catch (err) {
      console.error(err);
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  // Step 3: Submit new password after email code verification
  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (!newPassword || newPassword.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(`${API_BASE_URL}/auth.php?action=forgot_password_totp`, {  // endpoint kept for compatibility
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          email: accountEmail.trim(),
          newPassword,
        }),
      });

      const data: ApiResponse = await res.json();

      if (data.success) {
        setSuccess(data.message || 'Password reset successfully. Redirecting to login...');
        setStep('account');
        setEmailCode('');
        setNewPassword('');
        setConfirmPassword('');
        setTimeout(() => router.push('/'), 1500);
      } else {
        const lower = (data.message || '').toLowerCase();
        if (lower.includes('email code')) {
          setError((data.message || 'Email code verification expired.') + ' Please verify your email code again.');
          setStep('email');
          setEmailCode('');
        } else {
          setError(data.message || 'Reset failed.');
        }
      }
    } catch (err) {
      console.error(err);
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const resetAll = () => {
    setStep('account');
    setError(null);
    setSuccess(null);
    setShowNotFoundWarningIcon(false);
    setPendingSendRequest(false);
    setShowHcaptcha(false);
    setCaptchaTimerText('Protected');
    setCaptchaStatusMessage('');
    setEmailCode('');
    setNewPassword('');
    setConfirmPassword('');
  };

  const getTitle = () => {
    switch (step) {
      case 'email': return 'Verify Email Code';
      case 'password': return 'Set new password';
      default: return 'Forgot password';
    }
  };

  return (
    <div style={{ minHeight: '100vh', display: 'flex', background: 'transparent', position: 'relative' }}>
      <Head>
        <title>Forgot Password</title>
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
      </Head>

      <div
        aria-hidden
        style={{
          position: 'fixed',
          inset: 0,
          backgroundImage: "url('/login-background.png')",
          backgroundSize: 'cover',
          backgroundPosition: 'center',
          backgroundRepeat: 'no-repeat',
          zIndex: -2,
        }}
      />
      <div aria-hidden style={{ position: 'fixed', inset: 0, background: 'linear-gradient(0deg, rgba(0,0,0,0.45), rgba(0,0,0,0.25))', zIndex: -1 }} />

      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
        <div className={styles.card} style={{ width: '100%', maxWidth: 440, opacity: 0.9, position: 'relative', overflow: 'hidden' }}>
          <div className={styles.header}>
            <h1 style={{ lineHeight: 1.2, fontSize: '14px' }}>{getTitle()}</h1>

            {/* Step indicator */}
            {step !== 'account' && (
              <div style={{ display: 'flex', gap: 6, justifyContent: 'center', marginTop: 8 }}>
                {['Email Code', 'Password'].map((label, i) => (
                  <div key={label} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <div style={{
                      width: 22, height: 22, borderRadius: '50%',
                      background: (step === 'email' && i === 0) || (step === 'password' && i <= 1)
                        ? (step === 'password' && i === 0 ? '#059669' : '#1e3a8a')
                        : '#d1d5db',
                      color: '#fff',
                      fontSize: 11, fontWeight: 700,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}>
                      {i + 1}
                    </div>
                    <span style={{ fontSize: 11, color: '#374151' }}>{label}</span>
                    {i < 1 && <div style={{ width: 20, height: 1, background: '#d1d5db', margin: '0 2px' }} />}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* ====== STEP 1: Email ====== */}
          {step === 'account' && (
            <form className={styles.form} onSubmit={handleSubmit}>
              <div className={styles.formGroup}>
                <label className={styles.label} htmlFor="accountEmail">Email</label>
                <input
                  className={styles.input}
                  id="accountEmail"
                  type="email"
                  value={accountEmail}
                  onChange={(e) => {
                    setAccountEmail(e.target.value);
                    setShowNotFoundWarningIcon(false);
                  }}
                  placeholder="Enter your email"
                  disabled={loading}
                />
              </div>

              {showNotFoundWarningIcon && (
                <div className={styles.warningIconOnly} role="alert" aria-label="Email not found">
                  <span className={styles.warningIconBadge} aria-hidden="true">!</span>
                </div>
              )}
              <button type="submit" className={styles.loginButton} disabled={loading}>
                {loading ? 'Checking...' : 'Send'}
              </button>

              <div style={{ marginTop: 12 }}>
                <button
                  type="button"
                  onClick={() => router.push('/')}
                  disabled={loading}
                  style={{
                    background: 'transparent', border: 'none', color: '#1e3a8a',
                    cursor: 'pointer', textDecoration: 'underline', padding: 0, fontSize: 13,
                  }}
                >
                  Back to login
                </button>
              </div>
            </form>
          )}

          {/* ====== STEP 2: Email Code Verification ====== */}
          {step === 'email' && (
            <form className={styles.form} onSubmit={handleVerifyEmailCode}>
              <p style={{ fontSize: 13, color: '#6b7280', margin: '0 0 12px 0' }}>
                Enter the 6-letter code sent to your admin email.
              </p>

              <div className={styles.formGroup}>
                <label className={styles.label} htmlFor="adminEmailCode">Email code</label>
                <input
                  className={styles.input}
                  id="adminEmailCode"
                  type="text"
                  maxLength={6}
                  value={emailCode}
                  onChange={(e) => setEmailCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 6))}
                  placeholder="ABCDEF"
                  disabled={loading}
                  autoFocus
                  style={{ letterSpacing: 4, textAlign: 'center', fontFamily: 'monospace', fontSize: 14 }}
                />
              </div>

              <button
                type="submit"
                className={styles.loginButton}
                disabled={loading || emailCode.trim().length !== 6}
                style={{ opacity: (loading || emailCode.trim().length !== 6) ? 0.6 : 1 }}
              >
                {loading ? 'Verifying...' : 'Verify Email Code'}
              </button>

              <div style={{ marginTop: 12, display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                <button
                  type="button"
                  onClick={resetAll}
                  disabled={loading}
                  style={{
                    background: 'transparent', border: 'none', color: '#1e3a8a',
                    cursor: 'pointer', textDecoration: 'underline', padding: 0, fontSize: 13,
                  }}
                >
                  Start over
                </button>
                <button
                  type="button"
                  onClick={() => router.push('/')}
                  disabled={loading}
                  style={{
                    background: 'transparent', border: 'none', color: '#1e3a8a',
                    cursor: 'pointer', textDecoration: 'underline', padding: 0, fontSize: 13,
                  }}
                >
                  Back to login
                </button>
              </div>
            </form>
          )}

          {/* ====== STEP 4: New Password (after TOTP + email verified) ====== */}
          {step === 'password' && (
            <form className={styles.form} onSubmit={handleResetPassword}>
              <div style={{
                background: '#ecfdf5',
                border: '1px solid #86efac',
                borderRadius: 8,
                padding: '8px 12px',
                marginBottom: 12,
                fontSize: 13,
                color: '#065f46',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
              }}>
                <span>OK</span> Email code verified. Enter your new password.
              </div>

              <div className={styles.formGroup}>
                <label className={styles.label} htmlFor="newPassword">New password</label>
                <PasswordInput
                  className={styles.input}
                  id="newPassword"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                  disabled={loading}
                  autoFocus
                  showStrength
                />
              </div>

              <div className={styles.formGroup}>
                <label className={styles.label} htmlFor="confirmPassword">Confirm password</label>
                <PasswordInput
                  className={styles.input}
                  id="confirmPassword"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter new password"
                  disabled={loading}
                />
              </div>

              <button type="submit" className={styles.loginButton} disabled={loading}>
                {loading ? 'Resetting...' : 'Reset password'}
              </button>

              <div style={{ marginTop: 12, display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                <button
                  type="button"
                  onClick={resetAll}
                  disabled={loading}
                  style={{
                    background: 'transparent', border: 'none', color: '#1e3a8a',
                    cursor: 'pointer', textDecoration: 'underline', padding: 0, fontSize: 13,
                  }}
                >
                  Start over
                </button>
                <button
                  type="button"
                  onClick={() => router.push('/')}
                  disabled={loading}
                  style={{
                    background: 'transparent', border: 'none', color: '#1e3a8a',
                    cursor: 'pointer', textDecoration: 'underline', padding: 0, fontSize: 13,
                  }}
                >
                  Back to login
                </button>
              </div>
            </form>
          )}

          <div className={styles.footer}>
            <p>
              &copy; 2026 LLB Accountants. All rights reserved.
            </p>
          </div>
        </div>
      </div>

      {showHcaptcha && (
        <div className={styles.orbitCaptchaOverlay} role="dialog" aria-modal="true" aria-labelledby="forgot-hcaptcha-title">
          <div className={styles.orbitCaptchaCard}>
            <button
              type="button"
              className={styles.orbitCaptchaCloseBtn}
              onClick={() => void handleCaptchaClose()}
              aria-label="Close"
            >
              ✕
            </button>

            <div className={styles.orbitCaptchaHeader}>
              <h2 id="forgot-hcaptcha-title" className={styles.orbitCaptchaTitle}>Security Check</h2>
              <p className={styles.orbitCaptchaInstruction}>Complete verification to continue.</p>
            </div>

            <div className={styles.orbitCaptchaStatusRow}>
              <span>{captchaTimerText}</span>
              <button
                type="button"
                className={styles.refreshButton}
                onClick={() => setHcaptchaWidgetKey((current) => current + 1)}
                disabled={hcaptchaVerifying}
                title="Refresh"
              >
                ↻
              </button>
            </div>

            <div style={{ borderRadius: 20, border: '1px solid rgba(148, 163, 184, 0.22)', background: 'rgba(15, 23, 42, 0.34)', padding: 18, minHeight: 180, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {hcaptchaReady && hcaptchaSiteKey ? (
                <div key={hcaptchaWidgetKey} style={{ width: '100%', display: 'flex', justifyContent: 'center', minHeight: 78 }}>
                  <div ref={hcaptchaContainerRef} style={{ minHeight: 78 }} />
                </div>
              ) : hcaptchaReady && !hcaptchaSiteKey ? (
                <div style={{ color: '#f59e0b', fontSize: 14, textAlign: 'center' }}>CAPTCHA not configured. Contact an administrator.</div>
              ) : (
                <div style={{ color: '#cbd5e1', fontSize: 14 }}>Loading CAPTCHA...</div>
              )}
            </div>

            <div style={{ display: 'flex', justifyContent: 'center', marginTop: 12 }}>
              <button
                type="button"
                onClick={() => void verifyForgotHcaptchaToken()}
                disabled={hcaptchaVerifying}
                className={styles.loginButton}
                style={{ width: '100%', maxWidth: 280 }}
              >
                {hcaptchaVerifying ? 'Verifying...' : 'Verify'}
              </button>
            </div>

            <div className={styles.physicsStatus}>{captchaStatusMessage}</div>
          </div>
        </div>
      )}
    </div>
  );
}
