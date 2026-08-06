import { CSSProperties, InputHTMLAttributes, useId, useState } from 'react';

type PasswordInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & {
    containerClassName?: string;
    containerStyle?: CSSProperties;
    toggleButtonClassName?: string;
    toggleButtonStyle?: CSSProperties;
    /** Show password strength bars + criteria hints below the input */
    showStrength?: boolean;
};

type Strength = 'weak' | 'fair' | 'strong';

function getStrength(value: string): { score: number; label: Strength; criteria: { minLen: boolean; hasNumber: boolean; hasSymbol: boolean; hasUpper: boolean } } {
    const criteria = {
        minLen: value.length >= 8,
        hasNumber: /[0-9]/.test(value),
        hasSymbol: /[^A-Za-z0-9]/.test(value),
        hasUpper: /[A-Z]/.test(value),
    };
    const score = Object.values(criteria).filter(Boolean).length;
    let label: Strength = 'weak';
    if (score >= 4) label = 'strong';
    else if (score >= 2) label = 'fair';
    return { score, label, criteria };
}

const BAR_COLORS: Record<Strength, string> = {
    weak: '#ef4444',
    fair: '#f59e0b',
    strong: '#22c55e',
};

const LABEL_COLORS: Record<Strength, string> = {
    weak: '#dc2626',
    fair: '#d97706',
    strong: '#16a34a',
};

const LABELS: Record<Strength, string> = {
    weak: 'Weak',
    fair: 'Fair',
    strong: 'Strong',
};

export default function PasswordInput({
    id,
    className,
    style,
    disabled,
    containerClassName,
    containerStyle,
    toggleButtonClassName,
    toggleButtonStyle,
    showStrength = false,
    ...inputProps
}: PasswordInputProps) {
    const [visible, setVisible] = useState(false);
    const generatedId = useId();
    const inputId = id ?? `pwd-${generatedId}`;

    const mergedInputStyle: CSSProperties = { ...(style || {}) };
    if (mergedInputStyle.paddingRight === undefined) {
        mergedInputStyle.paddingRight = 44;
    }

    const rawValue = typeof inputProps.value === 'string' ? inputProps.value : '';
    const hasValue = rawValue.length > 0;
    const { score, label, criteria } = getStrength(rawValue);

    const barColor = BAR_COLORS[label];
    const labelColor = LABEL_COLORS[label];

    return (
        <div
            className={containerClassName}
            style={{ position: 'relative', width: '100%', display: 'block', ...(containerStyle || {}) }}
        >
            <input
                {...inputProps}
                id={inputId}
                type={visible ? 'text' : 'password'}
                className={className}
                style={mergedInputStyle}
                disabled={disabled}
            />
            <button
                type="button"
                className={toggleButtonClassName}
                onClick={() => setVisible((prev) => !prev)}
                aria-label={visible ? 'Hide password' : 'Show password'}
                title={visible ? 'Hide password' : 'Show password'}
                disabled={disabled}
                style={{
                    position: 'absolute',
                    top: 0,
                    right: 0,
                    bottom: showStrength ? 'auto' : 0,
                    height: showStrength ? (typeof mergedInputStyle.height === 'number' ? mergedInputStyle.height : undefined) : undefined,
                    width: 44,
                    margin: 0,
                    padding: 0,
                    border: 'none',
                    background: 'transparent',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: disabled ? 'default' : 'pointer',
                    color: '#64748b',
                    opacity: disabled ? 0.6 : 1,
                    lineHeight: 0,
                    zIndex: 2,
                    ...(toggleButtonStyle || {}),
                }}
            >
                {visible ? (
                    <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                        style={{ display: 'block' }}
                    >
                        <path d="M17.94 17.94A10.94 10.94 0 0 1 12 20C7 20 2.73 16.11 1 12c.74-1.64 1.82-3.1 3.17-4.28" />
                        <path d="M10.58 10.58A2 2 0 0 0 12 14a2 2 0 0 0 1.42-.58" />
                        <path d="M9.88 5.09A10.94 10.94 0 0 1 12 4c5 0 9.27 3.89 11 8a10.94 10.94 0 0 1-1.69 2.86" />
                        <line x1="1" y1="1" x2="23" y2="23" />
                    </svg>
                ) : (
                    <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                        style={{ display: 'block' }}
                    >
                        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                        <circle cx="12" cy="12" r="3" />
                    </svg>
                )}
            </button>

            {showStrength && hasValue && (
                <div style={{ marginTop: 5 }}>
                    <div style={{ display: 'flex', gap: 3, marginBottom: 4 }}>
                        {[1, 2, 3, 4].map((n) => (
                            <div key={n} style={{ flex: 1, height: 3, borderRadius: 99, background: n <= score ? barColor : '#e2e8f0', transition: 'background 0.25s ease' }} />
                        ))}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                        <span style={{ fontSize: 10, fontWeight: 700, color: labelColor }}>{LABELS[label]}</span>
                        <div style={{ display: 'flex', gap: 4 }}>
                            {([{ met: criteria.minLen, text: '8+ chars' }, { met: criteria.hasNumber, text: '1 number' }, { met: criteria.hasSymbol, text: '1 symbol' }, { met: criteria.hasUpper, text: '1 capital' }] as const).map(({ met, text }) => (
                                <span key={text} style={{ fontSize: 10, fontWeight: 600, padding: '1px 5px', borderRadius: 99, border: `1px solid ${met ? '#bbf7d0' : '#e2e8f0'}`, background: met ? '#f0fdf4' : '#f8fafc', color: met ? '#15803d' : '#94a3b8', transition: 'all 0.2s ease' }}>
                                    {met ? '✓ ' : ''}{text}
                                </span>
                            ))}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
