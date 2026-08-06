import { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import Head from 'next/head';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useAuth } from '@/components/AuthProvider';
import styles from '../styles/Login.module.css';
import { getApiBaseUrl } from '@/utils/network';
import { notifyError, notifySuccess } from '@/utils/notify';
import { warmRoute } from '@/utils/routeWarmup';
import type { SessionUser } from '@/components/AuthProvider';
import Swal from 'sweetalert2';

interface ApiResponse<T> {
  success: boolean;
  data: T;
  message: string;
}

type LoginResponse = ApiResponse<{
  id: number;
  role: string;
  username: string;
  must_reset_password?: number | string;
  password_change_reason?: string;
  password_status?: {
    expired?: boolean;
    requires_change?: boolean;
    reason?: string;
    days_remaining?: number | null;
    password_expires_at?: string | null;
  };
}>;

type LoginErrorResponse = {
  success: boolean;
  message: string;
  errors?: {
    attempts_remaining?: number | null;
    failed_attempts?: number | null;
    lockout_threshold?: number | null;
    lockout_triggered?: boolean;
  };
};

type PublicLoginCaptchaSettingsResponse = ApiResponse<{
  login_math_captcha_enabled?: boolean;
  captcha_timeout_seconds?: number;
  login_failed_attempt_limit?: number;
}>;

type LoginNetworkSnapshot = {
  online?: boolean;
  effective_type?: string;
  downlink?: number;
  rtt?: number;
};

type LoginPrecheckResponse = ApiResponse<{
  captcha_required?: boolean;
  captcha_mode?: 'custom' | 'auto';
  expires_in?: number;
  auto_check_delay_ms?: number;
  risk_score?: number;
  manual_reason?: string;
}>;

const ROBOT_CHECK_DELAY_MS = 10000;

class LoginRequestError extends Error {
  attemptsRemaining: number | null;

  constructor(message: string, attemptsRemaining?: number | null) {
    super(message);
    this.name = 'LoginRequestError';
    this.attemptsRemaining = typeof attemptsRemaining === 'number' ? attemptsRemaining : null;
  }
}

function getRememberedEmail() {
  if (typeof window === 'undefined') return '';

  try {
    return localStorage.getItem('remember_email') || localStorage.getItem('remember_username') || '';
  } catch {
    return '';
  }
}

function buildUnexpectedApiResponseMessage(fallbackMessage: string, status: number, body: string): string {
  const normalizedBody = body.replace(/\s+/g, ' ').trim();
  const preview = normalizedBody.slice(0, 120);
  const looksHtml = /^<!doctype html\b|^<html\b|^</i.test(normalizedBody);

  if (looksHtml) {
    return `${fallbackMessage} The server returned HTML instead of JSON (HTTP ${status}). This usually means the tunnel is not reaching the PHP backend route correctly.`;
  }

  if (preview) {
    return `${fallbackMessage} Server response preview: ${preview}`;
  }

  return `${fallbackMessage} HTTP ${status}.`;
}

async function readJsonResponse<T>(res: Response, fallbackMessage: string): Promise<T> {
  const body = await res.text();

  try {
    return JSON.parse(body) as T;
  } catch {
    throw new Error(buildUnexpectedApiResponseMessage(fallbackMessage, res.status, body));
  }
}

function getLoginNetworkSnapshot(): LoginNetworkSnapshot {
  if (typeof window === 'undefined') {
    return {};
  }

  const nav = window.navigator as Navigator & {
    connection?: {
      effectiveType?: string;
      downlink?: number;
      rtt?: number;
    };
  };

  const connection = nav.connection;
  const downlink = connection?.downlink;
  const rtt = connection?.rtt;

  return {
    online: typeof nav.onLine === 'boolean' ? nav.onLine : undefined,
    effective_type: typeof connection?.effectiveType === 'string' ? connection.effectiveType : undefined,
    downlink: typeof downlink === 'number' && Number.isFinite(downlink) ? downlink : undefined,
    rtt: typeof rtt === 'number' && Number.isFinite(rtt) ? rtt : undefined,
  };
}

export default function Login() {
  const router = useRouter();
  const { refreshSession, setSessionUser } = useAuth();
  const assetBasePath = router.basePath || '';
  const [email, setEmail] = useState(getRememberedEmail);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(() => Boolean(getRememberedEmail()));
  const [rememberPulse, setRememberPulse] = useState(false);
  const [captchaLoading, setCaptchaLoading] = useState(false);
  const [captchaVerified, setCaptchaVerified] = useState(false);
  const [captchaTimerText, setCaptchaTimerText] = useState('Protected');
  const [captchaStatusMessage, setCaptchaStatusMessage] = useState('');
  const [loginMathCaptchaEnabled, setLoginMathCaptchaEnabled] = useState(true);
  const [captchaSettingsReady, setCaptchaSettingsReady] = useState(false);
  const [showRobotCheck, setShowRobotCheck] = useState(false);
  const [robotCheckChecked, setRobotCheckChecked] = useState(false);
  const [robotCheckVerifying, setRobotCheckVerifying] = useState(false);
  const [robotCheckError, setRobotCheckError] = useState('');
  const robotCheckFinishingRef = useRef(false);
  const loginCardRef = useRef<HTMLDivElement | null>(null);
  const [loginCardCenter, setLoginCardCenter] = useState({ left: 0, top: 0 });
  const [showSuccessCheckmark, setShowSuccessCheckmark] = useState(false);

  const loginTitleLines = [
    'Lope Laranjo Bato & Co., CPAs',
  ];

  // API Base URL
  const API_BASE_URL = getApiBaseUrl();

  const getRawFetch = useCallback(() => {
    if (typeof window !== 'undefined' && typeof window.__nativeFetch === 'function') {
      return window.__nativeFetch.bind(window);
    }
    return fetch;
  }, []);

  const getAuthBrowserId = useCallback((): string => {
    if (typeof window === 'undefined') return '';
    try {
      const stored = localStorage.getItem('intruder_browser_id');
      if (stored && /^[A-Za-z0-9_-]{8,45}$/.test(stored)) return stored;
    } catch {
      // ignore
    }
    return '';
  }, []);

  useEffect(() => {
    if (!error) return;
    void notifyError(error);
  }, [error]);

  // Remove success notification for login - we'll show a checkmark animation instead

  useEffect(() => {
    let isActive = true;
    const rawFetch = getRawFetch();

    const fetchLoginCaptchaSettings = async () => {
      try {
        const res = await rawFetch(`${API_BASE_URL}/settings_api.php?action=public_login_captcha_settings`, {
          method: 'GET',
        });
        const data = await readJsonResponse<PublicLoginCaptchaSettingsResponse>(
          res,
          'Failed to read the captcha settings.'
        );
        if (!isActive) return;
        if (res.ok && data.success && data.data) {
          setLoginMathCaptchaEnabled(Boolean(data.data.login_math_captcha_enabled ?? true));
        }
      } catch {
        if (!isActive) return;
        setLoginMathCaptchaEnabled(true);
      } finally {
        if (isActive) {
          setCaptchaSettingsReady(true);
        }
      }
    };

    void fetchLoginCaptchaSettings();

    return () => {
      isActive = false;
    };
  }, [API_BASE_URL, getRawFetch]);

  useEffect(() => {
    if (!captchaSettingsReady) return;

    const timer = window.setTimeout(() => {
      if (!loginMathCaptchaEnabled) {
        setCaptchaLoading(false);
        setCaptchaVerified(true);
        setCaptchaTimerText('Captcha disabled');
        setCaptchaStatusMessage('');
        return;
      }

      setCaptchaLoading(false);
      setCaptchaVerified(false);
      setCaptchaTimerText('Protected');
      setCaptchaStatusMessage('');
    }, 0);

    return () => {
      window.clearTimeout(timer);
    };
  }, [captchaSettingsReady, loginMathCaptchaEnabled]);

  useLayoutEffect(() => {
    if (!showRobotCheck) return;

    const updateLoginCardCenter = () => {
      const cardBounds = loginCardRef.current?.getBoundingClientRect();
      if (!cardBounds) return;

      setLoginCardCenter({
        left: cardBounds.left + cardBounds.width / 2,
        top: cardBounds.top + cardBounds.height / 2,
      });
    };

    updateLoginCardCenter();
    window.addEventListener('resize', updateLoginCardCenter);
    window.addEventListener('scroll', updateLoginCardCenter, true);

    const resizeObserver = new ResizeObserver(updateLoginCardCenter);
    if (loginCardRef.current) {
      resizeObserver.observe(loginCardRef.current);
    }

    return () => {
      window.removeEventListener('resize', updateLoginCardCenter);
      window.removeEventListener('scroll', updateLoginCardCenter, true);
      resizeObserver.disconnect();
    };
  }, [showRobotCheck]);

  const persistRememberPreference = useCallback(() => {
    try {
      if (typeof window !== 'undefined') {
        if (remember) {
          localStorage.setItem('remember_email', email);
          localStorage.removeItem('remember_username');
        } else {
          localStorage.removeItem('remember_email');
          localStorage.removeItem('remember_username');
        }
      }
    } catch {
      // Ignore storage persistence errors.
    }
  }, [email, remember]);

  const performLogin = useCallback(async () => {
    const rawFetch = getRawFetch();
    const browserId = getAuthBrowserId();

    const res = await rawFetch(`${API_BASE_URL}/auth.php?action=login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(browserId ? { 'X-Client-Browser-ID': browserId } : {}),
      },
      credentials: 'include',
      body: JSON.stringify({
        email,
        password,
      }),
    });

    const data = await readJsonResponse<LoginResponse | LoginErrorResponse>(
      res,
      'Login failed because the server returned an unexpected response.'
    );

    if (!res.ok || !data.success) {
      const errorPayload = data as LoginErrorResponse;
      throw new LoginRequestError(
        errorPayload.message || 'Invalid email or password.',
        errorPayload.errors?.attempts_remaining
      );
    }

    return data as LoginResponse;
  }, [API_BASE_URL, email, getAuthBrowserId, getRawFetch, password]);

  const performLoginPrecheck = useCallback(async () => {
    const rawFetch = getRawFetch();
    const browserId = getAuthBrowserId();

    const res = await rawFetch(`${API_BASE_URL}/auth.php?action=login_precheck`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(browserId ? { 'X-Client-Browser-ID': browserId } : {}),
      },
      credentials: 'include',
      body: JSON.stringify({
        email,
        password,
        network: getLoginNetworkSnapshot(),
      }),
    });

    const data = await readJsonResponse<LoginPrecheckResponse | LoginErrorResponse>(
      res,
      'Credential check failed because the server returned an unexpected response.'
    );

    if (!res.ok || !data.success) {
      const errorPayload = data as LoginErrorResponse;
      throw new LoginRequestError(
        errorPayload.message || 'Invalid email or password.',
        errorPayload.errors?.attempts_remaining
      );
    }

    return data as LoginPrecheckResponse;
  }, [API_BASE_URL, email, getAuthBrowserId, getRawFetch, password]);

  const performLoginComplete = useCallback(async () => {
    const rawFetch = getRawFetch();
    const browserId = getAuthBrowserId();

    const res = await rawFetch(`${API_BASE_URL}/auth.php?action=login_complete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(browserId ? { 'X-Client-Browser-ID': browserId } : {}),
      },
      credentials: 'include',
      body: JSON.stringify({}),
    });

    const data = await readJsonResponse<LoginResponse | LoginErrorResponse>(
      res,
      'Login could not be completed because the server returned an unexpected response.'
    );

    if (!res.ok || !data.success) {
      const errorPayload = data as LoginErrorResponse;
      throw new LoginRequestError(
        errorPayload.message || 'Login could not be completed.',
        errorPayload.errors?.attempts_remaining
      );
    }

    return data as LoginResponse;
  }, [API_BASE_URL, getAuthBrowserId, getRawFetch]);

  const completeSuccessfulLogin = useCallback(async (data: LoginResponse) => {
    persistRememberPreference();

    const role = String(data.data.role || '').toLowerCase();
    const mustResetPassword = Number(data?.data?.must_reset_password ?? 0) === 1;
    const passwordChangeReason = String(data?.data?.password_change_reason || 'expired').trim();
    const nextRaw = typeof router.query.next === 'string' ? router.query.next : '';
    const hasSafeNext = nextRaw.startsWith('/') && !nextRaw.startsWith('//');
    const nextPath = mustResetPassword
      ? passwordChangeReason === 'first_login'
        ? '/reset-password?mode=first_login'
        : `/change-password?reason=${passwordChangeReason === 'expired' ? 'expired' : 'manual'}`
      : hasSafeNext
        ? nextRaw
        : role === 'admin'
          ? '/admin/dashboard'
          : role === 'manager'
            ? '/manager/dashboard'
            : '/dashboard';

    warmRoute(router, nextPath);
    setSessionUser(data.data as SessionUser);

    // Show success checkmark animation
    setShowSuccessCheckmark(true);

    // Wait for checkmark animation to complete before redirecting
    setTimeout(() => {
      void refreshSession({ force: true });
      void router.replace(nextPath);
    }, 1500);
  }, [persistRememberPreference, refreshSession, router, setSessionUser]);

  const handleLoginError = useCallback((err: unknown) => {
    console.error('Login error:', err);

    setPassword('');

    if (err instanceof LoginRequestError && typeof err.attemptsRemaining === 'number' && err.attemptsRemaining > 0) {
      const label = err.attemptsRemaining === 1 ? 'attempt' : 'attempts';
      void Swal.fire({
        icon: 'warning',
        title: 'Wrong Password',
        html: `<p style="font-size:13px;color:#475569;margin:0">Invalid email or password.<br/><strong>${err.attemptsRemaining} ${label}</strong> remaining before your account is locked.</p>`,
        timer: 3000,
        timerProgressBar: true,
        showConfirmButton: false,
        background: '#ffffff',
        color: '#0f172a',
      });
    } else {
      setError(err instanceof Error ? err.message : 'Network error. Please try again.');
    }
  }, []);

  const finishRobotVerification = useCallback(async () => {
    if (robotCheckFinishingRef.current) return;
    robotCheckFinishingRef.current = true;

    setRobotCheckVerifying(false);
    setCaptchaVerified(true);
    setCaptchaTimerText('Verified');
    setCaptchaStatusMessage('Verification passed. Finishing login...');
    setShowRobotCheck(false);
    setLoading(true);

    try {
      const loginData = await performLoginComplete();
      await completeSuccessfulLogin(loginData);
    } catch (err) {
      setCaptchaVerified(false);
      setCaptchaLoading(false);
      setRobotCheckChecked(false);
      setRobotCheckVerifying(false);
      setRobotCheckError('Verification could not be completed. Please try again.');
      setShowRobotCheck(false);
      setLoading(false);
      handleLoginError(err);
    } finally {
      robotCheckFinishingRef.current = false;
    }
  }, [completeSuccessfulLogin, handleLoginError, performLoginComplete]);

  useEffect(() => {
    if (!showRobotCheck || !robotCheckVerifying) return;

    const timer = window.setTimeout(() => {
      void finishRobotVerification();
    }, ROBOT_CHECK_DELAY_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [finishRobotVerification, robotCheckVerifying, showRobotCheck]);

  const startRobotVerification = useCallback(() => {
    if (robotCheckVerifying) return;

    setRobotCheckError('');
    setRobotCheckChecked(true);
    setRobotCheckVerifying(true);
    setCaptchaLoading(true);
    setCaptchaTimerText('Checking...');
    setCaptchaStatusMessage('Running background bot checks...');
  }, [robotCheckVerifying]);

  const closeRobotCheck = useCallback(() => {
    if (robotCheckVerifying) return;

    setShowRobotCheck(false);
    setRobotCheckChecked(false);
    setRobotCheckError('');
    setCaptchaLoading(false);
    setLoading(false);
    setCaptchaStatusMessage('Verification cancelled. You may try again.');
    setCaptchaTimerText('Protected');
  }, [robotCheckVerifying]);

  const isFormDisabled = loading;
  const loginButtonBlocked = isFormDisabled
    || !captchaSettingsReady
    || showRobotCheck
    || robotCheckVerifying;

  const handleLogin = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setError(null);
    setSuccess(null);

    if (!email || !password) {
      setError('Please fill in all fields.');
      return;
    }

    if (!captchaSettingsReady) {
      setError('Security settings are still loading. Please wait a moment.');
      return;
    }

    setLoading(true);

    try {
      if (!loginMathCaptchaEnabled) {
        const data = await performLogin();
        await completeSuccessfulLogin(data);
        return;
      }

      setCaptchaVerified(false);
      setCaptchaStatusMessage('');
      
      let precheck: LoginPrecheckResponse;
      try {
        precheck = await performLoginPrecheck();
      } catch (precheckError) {
        console.warn('Precheck failed:', precheckError);
        throw precheckError;
      }

      if (precheck.data?.captcha_required) {
        setLoading(false);
        setShowRobotCheck(true);
        setRobotCheckChecked(false);
        setRobotCheckVerifying(false);
        setRobotCheckError('');
        setCaptchaLoading(false);
        setCaptchaTimerText('Verification needed');
        setCaptchaStatusMessage('Please verify you are not a robot to continue login.');
        return;
      }

      const autoCheckDelayMs = Math.max(0, Math.min(5000, Number(precheck.data?.auto_check_delay_ms ?? 0)));
      setCaptchaLoading(true);
      setCaptchaTimerText('Checking...');
      setCaptchaStatusMessage('Running server-side security checks...');

      await new Promise((resolve) => {
        window.setTimeout(resolve, autoCheckDelayMs);
      });

      setCaptchaVerified(true);
      setCaptchaTimerText('Verified');
      setCaptchaStatusMessage('Security check passed. Finishing login...');
      setCaptchaLoading(false);

      let loginData: LoginResponse | null = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          loginData = await performLoginComplete();
          break;
        } catch (completeError) {
          const message = completeError instanceof Error ? completeError.message : '';
          if (attempt === 0 && /still running|wait a moment|retry_after/i.test(message)) {
            await new Promise((resolve) => window.setTimeout(resolve, 500));
            continue;
          }
          throw completeError;
        }
      }

      if (!loginData) {
        throw new Error('Login could not be completed. Please try again.');
      }

      await completeSuccessfulLogin(loginData);
    } catch (err) {
      setCaptchaLoading(false);
      handleLoginError(err);
      setLoading(false);
    }
  };

  return (
    <div style={{ position: 'fixed', inset: 0 }}>
      <Head>
        <title>{loginTitleLines.join(' ')}</title>
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <style>{`
          html, body, #__next {
            height: 100%;
            margin: 0;
            padding: 0;
          }
          .grecaptcha-badge,
          iframe[src*="recaptcha"],
          iframe[title*="reCAPTCHA"],
          iframe[title*="recaptcha"],
          div[aria-label*="reCAPTCHA"],
          div[aria-label*="recaptcha"] {
            display: none !important;
            visibility: hidden !important;
            opacity: 0 !important;
            pointer-events: none !important;
          }
          @keyframes slideInUp {
            from { opacity: 0; transform: translate(-50%, calc(-50% + 20px)); }
            to { opacity: 1; transform: translate(-50%, -50%); }
          }
          .robot-check-loader {
            width: var(--robot-loader-size, 50px);
            aspect-ratio: 1;
            display: grid;
            animation: l14 4s infinite linear;
            transform-origin: 50% 50%;
            will-change: transform;
          }
          .robot-check-loader::before,
          .robot-check-loader::after {
            content: "";
            grid-area: 1 / 1;
            border: var(--robot-loader-border, 8px) solid;
            border-radius: 50%;
            border-color: red red #0000 #0000;
            mix-blend-mode: darken;
            animation: l14 1s infinite linear;
            transform-origin: 50% 50%;
            will-change: transform;
          }
          .robot-check-loader::after {
            border-color: #0000 #0000 blue blue;
            animation-direction: reverse;
          }
          @keyframes l14 {
            100% { transform: rotate(1turn); }
          }
          @keyframes fadeIn {
            from { opacity: 0; }
            to { opacity: 1; }
          }
          @keyframes checkmarkPop {
            0% { 
              transform: scale(0);
              opacity: 0;
            }
            50% { 
              transform: scale(1.1);
              opacity: 1;
            }
            100% { 
              transform: scale(1);
              opacity: 1;
            }
          }
          @keyframes checkmarkDraw {
            0% {
              stroke-dasharray: 0, 100;
              stroke-dashoffset: 0;
            }
            100% {
              stroke-dasharray: 100, 100;
              stroke-dashoffset: 0;
            }
          }
          @media (max-width: 820px) {
            .split-wrap { flex-direction: column !important; }
            .left-pane { width: 100% !important; clip-path: none !important; min-height: auto !important; height: auto !important; padding: 40px 20px 30px !important; }
            .right-pane { width: 100% !important; position: relative !important; right: auto !important; top: auto !important; transform: none !important; margin: 20px auto !important; }
            .bottom-icons-wrap { position: relative !important; left: auto !important; bottom: auto !important; margin-top: 24px !important; flex-direction: column !important; align-items: flex-start !important; }
            .feature-item + .feature-item { padding-left: 0 !important; border-left: none !important; }
          }
        `}</style>
      </Head>

      {/* Light cloud blue background */}
      <div
        aria-hidden
        style={{
          position: 'fixed',
          inset: 0,
          background: `
            radial-gradient(circle at 18% 25%, rgba(50, 27, 179, 0.5), transparent 35%),
            radial-gradient(circle at 85% 80%, rgba(51, 42, 177, 0.4), transparent 40%),
            linear-gradient(135deg, #2912ac 0%, #1d1283 50%, #100975 100%)`,
          zIndex: -2,
        }}
      />
      <div
        aria-hidden
        style={{
          position: 'fixed',
          inset: 0,
          background: `
            radial-gradient(circle at 70% 30%, rgba(255,255,255,0.35), transparent 22%),
            radial-gradient(circle at 30% 75%, rgba(186, 230, 255, 0.2), transparent 28%)`,
          pointerEvents: 'none',
          zIndex: -1,
        }}
      />



      <div className="split-wrap" style={{ display: 'flex', width: '100%', height: '100vh', justifyContent: 'flex-start', alignItems: 'stretch', position: 'relative', zIndex: 1 }}>

        {/* Left panel */}
        <div
          className="left-pane"
          style={{
            width: '58%',
            minWidth: 320,
            height: '100%',
            padding: '40px 50px 40px 60px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            alignItems: 'center',
            textAlign: 'center',
            position: 'relative',
            zIndex: 2,
          }}
        >
          <div style={{ maxWidth: 420, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0, textAlign: 'center' }}>
            <Image
              src={`${assetBasePath}/logo.png`}
              alt="LLB Logo"
              width={130}
              height={130}
              priority
              style={{
                width: 130,
                height: 'auto',
                objectFit: 'contain',
                marginBottom: 20,
                filter: 'drop-shadow(0 8px 22px rgba(0,0,0,0.35))',
              }}
            />

            <div style={{
              fontFamily: 'Georgia, "Times New Roman", serif',
              fontSize: 30,
              fontWeight: 600,
              letterSpacing: 0.5,
              lineHeight: 1.25,
              marginBottom: 18,
              textTransform: 'none',
              color: '#f8f9fa',
              textShadow: '0 3px 12px rgba(0,0,0,0.35)',
            }}>
              Lope Laranjo Bato &amp; Co., CPAs
            </div>

            <div style={{ fontSize: 12, letterSpacing: 5.5, color: '#efb04f', textTransform: 'uppercase', marginBottom: 16, fontWeight: 500 }}>
              ACCOUNTING. ASSURANCE. ADVISORY.
            </div>

            <div style={{ fontSize: 15, color: '#e2e8f0', opacity: 0.95, marginBottom: 0, lineHeight: 1.4 }}>
              Trusted Expertise. Lasting Value.
            </div>
          </div>

          {/* Bottom icons */}
          <div className="bottom-icons-wrap" style={{ position: 'absolute', left: 50, bottom: 35, display: 'flex', gap: 26, alignItems: 'center', color: '#f8f9fa', zIndex: 2 }}>
            <div className="feature-item" style={{ display: 'flex', alignItems: 'center', gap: 9, color: '#e5e7eb' }}>
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#c99a4d" strokeWidth="2">
                <path d="M12 2l7 3v6c0 5-3.5 9.5-7 11-3.5-1.5-7-6-7-11V5l7-3z" />
                <path d="M9.5 12.5l1.8 1.8 3.8-4.3" />
              </svg>
              <span style={{ fontSize: 9.5, letterSpacing: 1.8, textTransform: 'uppercase', lineHeight: 1.35, opacity: 0.92, fontWeight: 500 }}>TRUSTED<br />ADVISORS</span>
            </div>
            <div className="feature-item" style={{ display: 'flex', alignItems: 'center', gap: 9, color: '#e5e7eb', paddingLeft: 22, borderLeft: '1px solid rgba(201, 154, 77, 0.4)' }}>
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#c99a4d" strokeWidth="2">
                <path d="M4 20V10" /><path d="M8 20V6" /><path d="M12 20v-8" /><path d="M16 20V8" /><path d="M20 20V4" /><path d="M3 20h18" /><path d="M6 9l4-4 3 3 5-6" />
              </svg>
              <span style={{ fontSize: 9.5, letterSpacing: 1.8, textTransform: 'uppercase', lineHeight: 1.35, opacity: 0.92, fontWeight: 500 }}>DATA DRIVEN<br />INSIGHTS</span>
            </div>
            <div className="feature-item" style={{ display: 'flex', alignItems: 'center', gap: 9, color: '#e5e7eb', paddingLeft: 22, borderLeft: '1px solid rgba(201, 154, 77, 0.4)' }}>
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#c99a4d" strokeWidth="2">
                <path d="M12 2l2.5 4.5 5 .7-3.6 3.4.9 5-4.8-2.5-4.8 2.5.9-5L4.5 7.2l5-.7L12 2z" />
                <path d="M9.5 13l1.7 1.7 3.7-4.2" />
              </svg>
              <span style={{ fontSize: 9.5, letterSpacing: 1.8, textTransform: 'uppercase', lineHeight: 1.35, opacity: 0.92, fontWeight: 500 }}>COMMITMENT TO<br />EXCELLENCE</span>
            </div>
          </div>
        </div>

        {/* Right form pane */}
        <div className="right-pane" style={{ width: '42%', minWidth: 300, display: 'flex', alignItems: 'center', justifyContent: 'flex-start', padding: '16px 16px 16px 60px', position: 'relative', zIndex: 3 }}>
          <div className={styles.flipShell} style={{ width: '100%', maxWidth: 340 }}>
            <div className={styles.flipCard}>
              <div className={[styles.flipFace, styles.flipFront].join(' ')}>
                <div
                    ref={loginCardRef}
                  style={{
                    width: '100%',
                    maxWidth: 400,
                    position: 'relative',
                    overflow: 'hidden',
                    padding: '32px 30px 28px',
                    border: '2px solid rgba(201, 154, 77, 0.75)',
                    borderRadius: 24,
                    background: 'rgba(18, 32, 50, 0.88)',
                    backdropFilter: 'blur(20px) saturate(1.2)',
                    WebkitBackdropFilter: 'blur(20px) saturate(1.2)',
                    boxShadow: '0 20px 50px rgba(0,0,0,0.45), inset 0 1px 0 rgba(255,255,255,0.06)',
                  }}
                >
                  {/* Shield icon */}
                  <div style={{ textAlign: 'center', marginBottom: 12 }}>
                    <svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="#c99a4d" strokeWidth="1.5" style={{ margin: '0 auto', display: 'block', filter: 'drop-shadow(0 2px 8px rgba(201, 154, 77, 0.3))' }}>
                      <path d="M12 2l7 3v6c0 5-3.5 9.5-7 11-3.5-1.5-7-6-7-11V5l7-3z" />
                      <path d="M12 8v4" />
                      <circle cx="12" cy="16" r="0.5" fill="#c99a4d" />
                    </svg>
                  </div>

                  <div style={{
                    fontFamily: 'Georgia, "Times New Roman", serif',
                    textAlign: 'center',
                    fontSize: 24,
                    textTransform: 'none',
                    color: '#f8f9fa',
                    marginBottom: 6,
                    letterSpacing: 0.5,
                    fontWeight: 500,
                  }}>
                    Welcome Back!
                  </div>





                  <form onSubmit={handleLogin} noValidate>
                    {/* Email Field */}
                    <div style={{ marginBottom: 14 }}>
                      <label style={{ display: 'block', fontSize: 12, color: '#cbd5e1', marginBottom: 6, fontWeight: 500 }} htmlFor="email">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ display: 'inline-block', verticalAlign: 'middle', marginRight: 6 }}>
                          <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                          <circle cx="12" cy="7" r="4" />
                        </svg>
                        Email
                      </label>
                      <div style={{ position: 'relative' }}>
                        <input
                          type="email"
                          id="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="Enter your email"
                          disabled={isFormDisabled}
                          style={{
                            width: '100%',
                            height: 44,
                            borderRadius: 12,
                            border: '1px solid rgba(148, 163, 184, 0.25)',
                            background: 'rgba(15, 23, 42, 0.45)',
                            color: '#f1f5f9',
                            padding: '0 16px',
                            outline: 'none',
                            fontSize: 13.5,
                            boxSizing: 'border-box',
                            transition: 'all 0.2s ease',
                          }}
                          onFocus={(e) => {
                            e.target.style.borderColor = 'rgba(201, 154, 77, 0.5)';
                            e.target.style.background = 'rgba(15, 23, 42, 0.65)';
                          }}
                          onBlur={(e) => {
                            e.target.style.borderColor = 'rgba(148, 163, 184, 0.25)';
                            e.target.style.background = 'rgba(15, 23, 42, 0.45)';
                          }}
                        />
                      </div>
                    </div>

                    {/* Password Field */}
                    <div style={{ marginBottom: 14 }}>
                      <label style={{ display: 'block', fontSize: 12, color: '#cbd5e1', marginBottom: 6, fontWeight: 500 }} htmlFor="password">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ display: 'inline-block', verticalAlign: 'middle', marginRight: 6 }}>
                          <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                          <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                        </svg>
                        Password
                      </label>
                      <div style={{ position: 'relative', width: '100%', height: 44 }}>
                        <input
                          type={showPassword ? 'text' : 'password'}
                          id="password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Enter your password"
                          disabled={isFormDisabled}
                          style={{
                            width: '100%',
                            height: '100%',
                            borderRadius: 12,
                            border: '1px solid rgba(148, 163, 184, 0.25)',
                            background: 'rgba(15, 23, 42, 0.45)',
                            color: '#f1f5f9',
                            padding: '0 44px 0 16px',
                            outline: 'none',
                            fontSize: 13.5,
                            boxSizing: 'border-box',
                            transition: 'all 0.2s ease',
                            lineHeight: '44px',
                          }}
                          onFocus={(e) => {
                            e.target.style.borderColor = 'rgba(201, 154, 77, 0.5)';
                            e.target.style.background = 'rgba(15, 23, 42, 0.65)';
                          }}
                          onBlur={(e) => {
                            e.target.style.borderColor = 'rgba(148, 163, 184, 0.25)';
                            e.target.style.background = 'rgba(15, 23, 42, 0.45)';
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((p) => !p)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          title={showPassword ? 'Hide password' : 'Show password'}
                          disabled={isFormDisabled}
                          style={{
                            position: 'absolute',
                            top: 0,
                            right: 0,
                            bottom: 0,
                            width: 44,
                            margin: 0,
                            padding: 0,
                            border: 'none',
                            background: 'transparent',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: isFormDisabled ? 'not-allowed' : 'pointer',
                            opacity: isFormDisabled ? 0.5 : 0.85,
                            color: '#94a3b8',
                            lineHeight: 0,
                            zIndex: 2,
                          }}
                        >
                          {showPassword ? (
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ display: 'block' }}>
                              <path d="M17.94 17.94A10.94 10.94 0 0 1 12 20C7 20 2.73 16.11 1 12c.74-1.64 1.82-3.1 3.17-4.28" />
                              <path d="M22.54 11.88A10.94 10.94 0 0 0 12 4c-1.61 0-3.13.31-4.5.86" />
                              <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
                              <line x1="1" y1="1" x2="23" y2="23" />
                            </svg>
                          ) : (
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ display: 'block' }}>
                              <path d="M1.5 12s4-7 10.5-7 10.5 7 10.5 7-4 7-10.5 7S1.5 12 1.5 12z" />
                              <circle cx="12" cy="12" r="3" />
                            </svg>
                          )}
                        </button>
                      </div>

                      {/* Password strength indicator — only while typing */}
                      {password.length > 0 && (() => {
                        const minLen = password.length >= 8;
                        const hasNum = /[0-9]/.test(password);
                        const hasSym = /[^A-Za-z0-9]/.test(password);
                        const hasUpper = /[A-Z]/.test(password);
                        const score = [minLen, hasNum, hasSym, hasUpper].filter(Boolean).length;
                        const col = score >= 4 ? '#4ade80' : score >= 2 ? '#fbbf24' : '#f87171';
                        const lbl = score >= 4 ? 'Strong' : score >= 2 ? 'Fair' : 'Weak';
                        return (
                          <div style={{ marginTop: 6 }}>
                            <div style={{ display: 'flex', gap: 3, marginBottom: 4 }}>
                              {[1,2,3,4].map((n) => <div key={n} style={{ flex: 1, height: 3, borderRadius: 99, background: n <= score ? col : 'rgba(148,163,184,0.2)', transition: 'background 0.25s' }} />)}
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                              <span style={{ fontSize: 10, fontWeight: 700, color: col }}>{lbl}</span>
                              <div style={{ display: 'flex', gap: 4 }}>
                                {([{met:minLen,text:'8+ chars'},{met:hasNum,text:'1 number'},{met:hasSym,text:'1 symbol'},{met:hasUpper,text:'1 capital'}] as const).map(({met,text}) => (
                                  <span key={text} style={{ fontSize: 10, fontWeight: 600, padding: '1px 5px', borderRadius: 99, border: `1px solid ${met ? 'rgba(74,222,128,0.4)' : 'rgba(148,163,184,0.2)'}`, background: met ? 'rgba(74,222,128,0.12)' : 'rgba(148,163,184,0.06)', color: met ? '#4ade80' : '#64748b', transition: 'all 0.2s' }}>
                                    {met ? '✓ ' : ''}{text}
                                  </span>
                                ))}
                              </div>
                            </div>
                          </div>
                        );
                      })()}

                    </div>

                    {/* Remember me + Forgot password */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '12px 0 18px', gap: 10 }}>
                      <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 7, color: '#cbd5e1', fontSize: 12, cursor: 'pointer', fontWeight: 500 }}>
                          <input
                            type="checkbox"
                            checked={remember}
                            disabled={isFormDisabled}
                            onChange={(e) => {
                              const v = e.target.checked;
                              setRemember(v);
                              if (v) {
                                setRememberPulse(true);
                                setTimeout(() => setRememberPulse(false), 500);
                              }
                            }}
                            style={{ width: 15, height: 15, accentColor: '#c99a4d', cursor: 'pointer' }}
                          />
                          Remember me
                        </label>
                        <span
                          aria-hidden="true"
                          style={{
                            position: 'absolute',
                            left: '110%',
                            marginLeft: 8,
                            padding: '3px 10px',
                            borderRadius: 999,
                            fontSize: 10,
                            background: 'rgba(16, 185, 129, 0.15)',
                            color: '#10b981',
                            border: '1px solid rgba(16, 185, 129, 0.3)',
                            boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
                            opacity: rememberPulse ? 1 : 0,
                            transform: rememberPulse ? 'translateY(0) scale(1)' : 'translateY(-6px) scale(0.95)',
                            transition: 'opacity 200ms ease, transform 200ms ease',
                            pointerEvents: 'none',
                            fontWeight: 600,
                          }}
                        >
                          Saved
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          const e = (email || '').trim();
                          if (!e) {
                            setError('Enter your email first.');
                            return;
                          }
                          setError(null);
                          setSuccess(null);
                          router.push(`/forgot-password?email=${encodeURIComponent(e)}`);
                        }}
                        disabled={isFormDisabled}
                        style={{
                          background: 'transparent',
                          border: 'none',
                          color: '#c99a4d',
                          fontSize: 12,
                          cursor: isFormDisabled ? 'not-allowed' : 'pointer',
                          textDecoration: 'underline',
                          textDecorationColor: 'rgba(201, 154, 77, 0.3)',
                          padding: 0,
                          fontWeight: 500,
                          transition: 'color 0.2s ease',
                        }}
                        onMouseEnter={(e) => {
                          if (!isFormDisabled) {
                            e.currentTarget.style.color = '#ddb267';
                          }
                        }}
                        onMouseLeave={(e) => {
                          if (!isFormDisabled) {
                            e.currentTarget.style.color = '#c99a4d';
                          }
                        }}
                      >
                        Forgot password?
                      </button>
                    </div>

                    {/* Login button */}
                    <button
                      type="submit"
                      data-login-button="true"
                      disabled={loginButtonBlocked}
                      style={{
                        width: '100%',
                        height: 46,
                        border: 'none',
                        borderRadius: 12,
                        background: 'linear-gradient(180deg, #d4a259 0%, #c99a4d 100%)',
                        color: '#0f172a',
                        fontSize: 14,
                        fontWeight: 700,
                        letterSpacing: 2,
                        textTransform: 'uppercase',
                        cursor: loginButtonBlocked ? 'not-allowed' : 'pointer',
                        boxShadow: '0 4px 14px rgba(201, 154, 77, 0.35), inset 0 1px 0 rgba(255,255,255,0.3)',
                        opacity: loginButtonBlocked ? 0.6 : 1,
                        transition: 'all 0.2s ease',
                      }}
                      onMouseEnter={(e) => {
                        if (!loginButtonBlocked) {
                          e.currentTarget.style.background = 'linear-gradient(180deg, #ddb267 0%, #d4a259 100%)';
                          e.currentTarget.style.transform = 'translateY(-1px)';
                          e.currentTarget.style.boxShadow = '0 6px 18px rgba(201, 154, 77, 0.45), inset 0 1px 0 rgba(255,255,255,0.3)';
                        }
                      }}
                      onMouseLeave={(e) => {
                        if (!loginButtonBlocked) {
                          e.currentTarget.style.background = 'linear-gradient(180deg, #d4a259 0%, #c99a4d 100%)';
                          e.currentTarget.style.transform = 'translateY(0)';
                          e.currentTarget.style.boxShadow = '0 4px 14px rgba(201, 154, 77, 0.35), inset 0 1px 0 rgba(255,255,255,0.3)';
                        }
                      }}
                    >
                      {loading ? 'LOGGING IN...' : 'LOG IN'}
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ display: 'inline-block', marginLeft: 8, verticalAlign: 'middle' }}>
                        <path d="M5 12h14M12 5l7 7-7 7" />
                      </svg>
                    </button>
                  </form>



                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {showRobotCheck && (
        <div
          className="robot-check-floating"
          role="dialog"
          aria-modal="true"
          aria-labelledby="robot-check-title"
          style={{
            position: 'fixed',
            left: loginCardCenter.left,
            top: loginCardCenter.top,
            transform: 'translate(-50%, -50%)',
            zIndex: 90,
            width: 'min(92vw, 330px)',
            animation: 'slideInUp 0.28s ease-out',
          }}
        >
          <div
            style={{
              position: 'relative',
              overflow: 'hidden',
              borderRadius: 22,
              border: '1px solid rgba(255, 200, 120, 0.35)',
              background:
                'radial-gradient(circle at 12% 12%, rgba(239,176,79,0.12), transparent 32%), linear-gradient(145deg, rgba(10, 22, 36, 0.97), rgba(15, 30, 50, 0.96))',
              boxShadow: '0 24px 60px rgba(2, 6, 23, 0.42), 0 0 0 1px rgba(255,255,255,0.05) inset',
              color: '#e5edff',
              padding: 18,
            }}
          >
            <button
              type="button"
              aria-label="Close verification"
              title="Close verification"
              onClick={closeRobotCheck}
              disabled={robotCheckVerifying}
              style={{
                position: 'absolute',
                top: 10,
                right: 10,
                width: 28,
                height: 28,
                borderRadius: 999,
                border: '1px solid rgba(148, 163, 184, 0.26)',
                background: 'rgba(15, 23, 42, 0.54)',
                color: '#cbd5e1',
                cursor: robotCheckVerifying ? 'not-allowed' : 'pointer',
              }}
            >
              ×
            </button>

            <div style={{ display: 'flex', alignItems: 'center', gap: 12, paddingRight: 28 }}>
              <div
                aria-hidden="true"
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 16,
                  display: 'grid',
                  placeItems: 'center',
                  background: 'linear-gradient(135deg, rgba(34, 197, 94, 0.22), rgba(239, 176, 79, 0.18))',
                  border: '1px solid rgba(125, 211, 252, 0.26)',
                }}
              >
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#efb04f" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
                  <path d="m9 12 2 2 4-5" />
                </svg>
              </div>

              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <h2 id="robot-check-title" style={{ margin: 0, fontSize: 14, fontWeight: 800, letterSpacing: '0.01em' }}>
                    Quick security check
                  </h2>
                  <span
                    style={{
                      borderRadius: 999,
                      padding: '2px 8px',
                      fontSize: 10,
                      fontWeight: 800,
                      color: captchaVerified ? '#bbf7d0' : captchaLoading ? '#bfdbfe' : '#fed7aa',
                      background: captchaVerified
                        ? 'rgba(34, 197, 94, 0.16)'
                        : captchaLoading
                          ? 'rgba(59, 130, 246, 0.18)'
                          : 'rgba(249, 115, 22, 0.15)',
                      border: `1px solid ${captchaVerified ? 'rgba(74, 222, 128, 0.28)' : captchaLoading ? 'rgba(96, 165, 250, 0.28)' : 'rgba(251, 146, 60, 0.28)'}`,
                    }}
                  >
                    {captchaTimerText}
                  </span>
                </div>
                <p style={{ margin: '4px 0 0', fontSize: 12, color: '#a9b8d7', lineHeight: 1.35 }}>
                  Please verify you&apos;re not a robot.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={startRobotVerification}
              disabled={robotCheckVerifying}
              style={{
                width: '100%',
                marginTop: 16,
                border: '1px solid rgba(239, 176, 79, 0.32)',
                borderRadius: 16,
                background: robotCheckChecked
                  ? 'linear-gradient(135deg, rgba(34,197,94,0.22), rgba(239,176,79,0.16))'
                  : 'rgba(15, 23, 42, 0.55)',
                color: '#f8fafc',
                cursor: robotCheckVerifying ? 'default' : 'pointer',
                padding: '12px 13px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                <span
                  aria-hidden="true"
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 999,
                    display: 'inline-grid',
                    placeItems: 'center',
                    flex: '0 0 auto',
                    border: robotCheckChecked ? '1px solid rgba(74, 222, 128, 0.85)' : '1px solid rgba(148, 163, 184, 0.55)',
                    background: robotCheckChecked ? '#22c55e' : 'rgba(2, 6, 23, 0.5)',
                    boxShadow: robotCheckVerifying ? '0 0 0 6px rgba(34, 197, 94, 0.10)' : 'none',
                  }}
                >
                  {robotCheckChecked && (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#ffffff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M20 6 9 17l-5-5" />
                    </svg>
                  )}
                </span>
                <span style={{ fontSize: 13, fontWeight: 700, textAlign: 'left' }}>
                  {robotCheckVerifying ? 'Loading verification...' : 'Please verify you\'re not a robot'}
                </span>
              </span>

              <span
                style={{
                  minWidth: 36,
                  height: 28,
                  borderRadius: 999,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: robotCheckVerifying ? '#f8fafc' : 'rgba(148, 163, 184, 0.14)',
                  color: robotCheckVerifying ? '#bfdbfe' : '#cbd5e1',
                  fontSize: 12,
                  fontWeight: 800,
                }}
              >
                {robotCheckVerifying ? (
                  <span
                    className="robot-check-loader"
                    style={{
                      '--robot-loader-size': '20px',
                      '--robot-loader-border': '4px',
                    } as React.CSSProperties}
                    aria-hidden="true"
                  />
                ) : '✓'}
              </span>
            </button>

            {robotCheckError && (
              <p style={{ margin: '10px 0 0', color: '#fca5a5', fontSize: 12, lineHeight: 1.35 }}>
                {robotCheckError}
              </p>
            )}

            {!robotCheckError && captchaStatusMessage && (
              <p style={{ margin: '10px 0 0', color: '#efb04f', fontSize: 11, lineHeight: 1.35 }}>
                {captchaStatusMessage}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Success Checkmark Overlay */}
      {showSuccessCheckmark && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.7)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
            animation: 'fadeIn 0.3s ease-out',
          }}
        >
          <div
            style={{
              width: 120,
              height: 120,
              borderRadius: '50%',
              background: 'linear-gradient(135deg, #22c55e 0%, #16a34a 100%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 20px 60px rgba(34, 197, 94, 0.5)',
              animation: 'checkmarkPop 0.6s cubic-bezier(0.68, -0.55, 0.265, 1.55)',
            }}
          >
            <svg
              width="70"
              height="70"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#ffffff"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{
                animation: 'checkmarkDraw 0.5s ease-out 0.3s both',
              }}
            >
              <path d="M20 6 9 17l-5-5" />
            </svg>
          </div>
        </div>
      )}
    </div>
  );
}
