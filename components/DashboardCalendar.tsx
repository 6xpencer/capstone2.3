import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Maximize2 } from 'lucide-react';
import { useState, type CSSProperties } from 'react';

export type DashboardCalendarEvent = {
    start?: boolean;
    end?: boolean;
    projectIds: number[];
};

export type DashboardCalendarEventMap = Record<string, DashboardCalendarEvent>;

function buildMonth(year: number, month: number) {
    const first = new Date(year, month, 1);
    const last = new Date(year, month + 1, 0);
    const startDay = first.getDay();
    const daysInMonth = last.getDate();
    const cells: (number | null)[] = [];

    for (let i = 0; i < startDay; i++) cells.push(null);
    for (let day = 1; day <= daysInMonth; day++) cells.push(day);
    while (cells.length % 7 !== 0) cells.push(null);

    const weeks: (number | null)[][] = [];
    for (let i = 0; i < cells.length; i += 7) {
        weeks.push(cells.slice(i, i + 7));
    }

    return weeks;
}

type CalendarProps = {
    events?: DashboardCalendarEventMap;
    onDayClick?: (date: string) => void;
};

type CalendarMiniProps = CalendarProps & {
    onExpand: () => void;
    theme?: 'dark' | 'light';
};

export function DashboardCalendarMini({
    onExpand,
    events = {},
    onDayClick,
    theme = 'dark',
}: CalendarMiniProps) {
    const today = new Date();
    const [year, setYear] = useState(today.getFullYear());
    const [month, setMonth] = useState(today.getMonth());
    const weeks = buildMonth(year, month);

    const isLight = theme === 'light';

    // Colours
    const bg         = isLight ? '#ffffff'              : 'rgba(255,255,255,0.12)';
    const border      = isLight ? '#e5e7eb'              : 'rgba(255,255,255,0.22)';
    const textPrimary = isLight ? '#111827'              : '#ffffff';
    const textMuted   = isLight ? '#6b7280'              : 'rgba(255,255,255,0.55)';
    const navBg       = isLight ? '#f3f4f6'              : 'rgba(255,255,255,0.12)';
    const navColor    = isLight ? '#374151'              : 'rgba(255,255,255,0.85)';
    const navHoverBg  = isLight ? '#e5e7eb'              : 'rgba(255,255,255,0.2)';
    void navHoverBg; // used via CSS class below

    const navBtnStyle: CSSProperties = {
        width: 22,
        height: 22,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: navBg,
        color: navColor,
        border: 'none',
        borderRadius: 6,
        padding: 0,
        cursor: 'pointer',
        flexShrink: 0,
        lineHeight: 1,
        transition: 'background 120ms',
    };

    const isToday = (day: number | null) =>
        day !== null &&
        year === today.getFullYear() &&
        month === today.getMonth() &&
        day === today.getDate();

    const prevMonth = () => {
        if (month === 0) { setMonth(11); setYear(y => y - 1); }
        else setMonth(m => m - 1);
    };
    const nextMonth = () => {
        if (month === 11) { setMonth(0); setYear(y => y + 1); }
        else setMonth(m => m + 1);
    };

    const renderDayCell = (day: number | null, index: number) => {
        const dateStr = day
            ? `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
            : '';
        const event    = dateStr ? events[dateStr] : undefined;
        const clickable = !!(event?.projectIds.length);
        const isTodayDay = isToday(day);

        const title = event
            ? [event.start ? 'Project start' : '', event.end ? 'Due date' : '']
                .filter(Boolean).join(' & ')
            : '';

        const cellKey = dateStr || `empty-${index}`;
        return (
            <div
                key={cellKey}
                role={clickable ? 'button' : undefined}
                tabIndex={clickable ? 0 : undefined}
                aria-label={clickable ? title || dateStr : undefined}
                onClick={() => clickable && onDayClick?.(dateStr)}
                onKeyDown={(e) => { if (clickable && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onDayClick?.(dateStr); } }}
                title={title}
                style={{
                    position: 'relative',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    aspectRatio: '1',
                    borderRadius: 6,
                    fontSize: 10,
                    fontWeight: isTodayDay ? 700 : 400,
                    color: isTodayDay
                        ? '#ffffff'
                        : (day ? textPrimary : 'transparent'),
                    background: isTodayDay
                        ? '#2563eb'
                        : 'transparent',
                    cursor: clickable ? 'pointer' : 'default',
                    lineHeight: 1,
                }}
            >
                {day ?? ''}
                {event && (
                    <span style={{
                        position: 'absolute',
                        bottom: 2,
                        left: '50%',
                        transform: 'translateX(-50%)',
                        display: 'flex',
                        gap: 2,
                    }}>
                        {event.start && <span style={{ width: 3, height: 3, borderRadius: '50%', background: isTodayDay ? 'rgba(255,255,255,0.9)' : '#22c55e' }} />}
                        {event.end   && <span style={{ width: 3, height: 3, borderRadius: '50%', background: isTodayDay ? 'rgba(255,255,255,0.9)' : '#ef4444' }} />}
                    </span>
                )}
            </div>
        );
    };

    const monthLabel = new Date(year, month, 1).toLocaleString(undefined, { month: 'long' });
    const DAY_LABELS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

    return (
        <div style={{
            background: bg,
            border: `1px solid ${border}`,
            borderRadius: 10,
            padding: '8px 8px 6px',
            width: '100%',
            height: '100%',
            minWidth: 0,
            boxSizing: 'border-box',
            display: 'flex',
            flexDirection: 'column',
            gap: 5,
            boxShadow: isLight ? '0 2px 12px rgba(15,23,42,0.07)' : undefined,
            backdropFilter: isLight ? undefined : 'blur(6px)',
            WebkitBackdropFilter: isLight ? undefined : 'blur(6px)',
        }}>
            {/* Header: nav + month + year */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                <button type="button" onClick={prevMonth} title="Previous month" aria-label="Previous month" style={navBtnStyle}>
                    <ChevronLeft size={12} strokeWidth={2.5} />
                </button>
                <div style={{ flex: 1, textAlign: 'center' }}>
                    <span style={{ fontSize: 10.5, fontWeight: 700, color: textPrimary, letterSpacing: 0.1 }}>
                        {monthLabel}
                    </span>
                    <span style={{ fontSize: 9.5, color: textMuted, marginLeft: 4 }}>{year}</span>
                </div>
                <button type="button" onClick={nextMonth} title="Next month" aria-label="Next month" style={navBtnStyle}>
                    <ChevronRight size={12} strokeWidth={2.5} />
                </button>
            </div>

            {/* Day-of-week labels */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 1 }}>
                {DAY_LABELS.map((d) => (
                    <div key={d} style={{ textAlign: 'center', fontSize: 8.5, fontWeight: 600, color: textMuted, paddingBottom: 2 }}>
                        {d}
                    </div>
                ))}
            </div>

            {/* Day cells */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 1, flex: 1 }}>
                {weeks.flat().map((day, index) => renderDayCell(day, index))}
            </div>

            {/* Footer */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 2, borderTop: `1px solid ${border}` }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                        <span style={{ width: 5, height: 5, borderRadius: '50%', background: '#22c55e', display: 'inline-block' }} />
                        <span style={{ fontSize: 8, color: textMuted }}>Start</span>
                    </span>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                        <span style={{ width: 5, height: 5, borderRadius: '50%', background: '#ef4444', display: 'inline-block' }} />
                        <span style={{ fontSize: 8, color: textMuted }}>Due</span>
                    </span>
                </div>
                <button type="button" onClick={onExpand} title="Expand calendar" aria-label="Expand calendar" style={{ ...navBtnStyle, width: 20, height: 20 }}>
                    <Maximize2 size={10} strokeWidth={2.5} />
                </button>
            </div>
        </div>
    );
}

type CalendarOverlayProps = CalendarProps & {
    open: boolean;
    onClose: () => void;
};

export function DashboardCalendarOverlay({
    open,
    onClose,
    events = {},
    onDayClick,
}: CalendarOverlayProps) {
    const today = new Date();
    const [year, setYear] = useState(today.getFullYear());
    const [month, setMonth] = useState(today.getMonth());
    const weeks = buildMonth(year, month);
    const monthName = new Date(year, month, 1).toLocaleString(undefined, {
        month: 'long',
        year: 'numeric',
    });
    const isToday = (day: number | null) => {
        return day !== null
            && year === today.getFullYear()
            && month === today.getMonth()
            && day === today.getDate();
    };

    const prevMonth = () => {
        const nextMonth = month - 1;
        if (nextMonth < 0) {
            setMonth(11);
            setYear(year - 1);
            return;
        }
        setMonth(nextMonth);
    };

    const nextMonth = () => {
        const nextMonthValue = month + 1;
        if (nextMonthValue > 11) {
            setMonth(0);
            setYear(year + 1);
            return;
        }
        setMonth(nextMonthValue);
    };

    const prevYear = () => setYear(year - 1);
    const nextYear = () => setYear(year + 1);

    const overlayIconButtonStyle: CSSProperties = {
        width: 30,
        height: 30,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#f8fafc',
        border: '1px solid #cbd5e1',
        color: '#111827',
        borderRadius: 6,
        padding: 0,
        cursor: 'pointer',
        lineHeight: 1,
    };

    if (!open) return null;

    const renderDayCell = (day: number | null, index: number) => {
        const dateStr = day
            ? `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
            : '';
        const event = dateStr ? events[dateStr] : undefined;
        const clickable = !!(event && event.projectIds.length);
        const cellTitle = event
            ? [event.start ? 'Project start' : '', event.end ? 'Due date' : '']
                .filter(Boolean)
                .join(' & ')
            : '';
        const cellKey = dateStr || `empty-${index}`;

        return (
            <div
                key={cellKey}
                role={clickable ? 'button' : undefined}
                tabIndex={clickable ? 0 : undefined}
                aria-label={clickable ? cellTitle || dateStr : undefined}
                onClick={() => clickable && onDayClick && onDayClick(dateStr)}
                onKeyDown={(e) => { if (clickable && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onDayClick?.(dateStr); } }}
                title={cellTitle}
                style={{
                    textAlign: 'center',
                    padding: '10px 0',
                    borderRadius: 6,
                    background: isToday(day)
                        ? 'rgba(30,58,138,0.15)'
                        : 'rgba(255,255,255,0.6)',
                    border: '1px solid #e5e7eb',
                    fontWeight: isToday(day) ? 700 : 500,
                    cursor: clickable ? 'pointer' : 'default',
                    position: 'relative',
                }}
            >
                {day ?? ''}
                {event && (
                    <div
                        style={{
                            position: 'absolute',
                            left: '50%',
                            bottom: 6,
                            transform: 'translateX(-50%)',
                            display: 'flex',
                            gap: 4,
                        }}
                    >
                        {event.start && (
                            <span style={{ width: 7, height: 7, background: '#22c55e', borderRadius: '50%' }} />
                        )}
                        {event.end && (
                            <span style={{ width: 7, height: 7, background: '#ef4444', borderRadius: '50%' }} />
                        )}
                    </div>
                )}
            </div>
        );
    };

    return (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', zIndex: 15000, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <div
                style={{
                    width: '90%',
                    maxWidth: 800,
                    background: 'rgba(255,255,255,0.85)',
                    border: '1px solid #e5e7eb',
                    borderRadius: 12,
                    padding: 12,
                    boxShadow: '0 10px 25px rgba(0,0,0,0.2)',
                    backdropFilter: 'blur(6px)',
                    WebkitBackdropFilter: 'blur(6px)',
                }}
            >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <button type="button" onClick={prevYear} title="Previous year" aria-label="Previous year" style={overlayIconButtonStyle}>
                            <ChevronsLeft size={16} strokeWidth={2.4} />
                        </button>
                        <button type="button" onClick={prevMonth} title="Previous month" aria-label="Previous month" style={overlayIconButtonStyle}>
                            <ChevronLeft size={16} strokeWidth={2.4} />
                        </button>
                    </div>
                    <div style={{ fontWeight: 700, color: '#111827' }}>{monthName}</div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <button type="button" onClick={nextMonth} title="Next month" aria-label="Next month" style={overlayIconButtonStyle}>
                            <ChevronRight size={16} strokeWidth={2.4} />
                        </button>
                        <button type="button" onClick={nextYear} title="Next year" aria-label="Next year" style={overlayIconButtonStyle}>
                            <ChevronsRight size={16} strokeWidth={2.4} />
                        </button>
                    </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 6, fontSize: 12, color: '#111827' }}>
                    {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((dayLabel) => (
                        <div key={dayLabel} style={{ textAlign: 'center', opacity: 0.7, fontWeight: 600 }}>
                            {dayLabel}
                        </div>
                    ))}
                    {weeks.flat().map((day, index) => renderDayCell(day, index))}
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
                    <button type="button" onClick={onClose} style={{ background: 'transparent', border: '1px solid #9ca3af', color: '#111827', borderRadius: 6, padding: '6px 12px', cursor: 'pointer' }}>Close</button>
                </div>
            </div>
        </div>
    );
}
