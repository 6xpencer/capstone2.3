/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useState } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { useProtectedPage } from '@/components/AuthProvider';
import Layout from '../../components/Layout';
import Pagination from '../../components/Pagination';
import CrudActionIcon from '../../components/CrudActionIcon';
import ActivityLogsPanel from '@/components/ActivityLogsPanel';
import { DashboardCalendarMini, DashboardCalendarOverlay, type DashboardCalendarEventMap } from '../../components/DashboardCalendar';
import styles from '../../styles/Layout.module.css';
import { getApiBaseUrl } from '@/utils/network';
import { Chart as ChartJS, ArcElement, Tooltip, Legend, CategoryScale, LinearScale, PointElement, LineElement, Filler } from 'chart.js';
import ChartDataLabels from 'chartjs-plugin-datalabels';
import { Doughnut, Line } from 'react-chartjs-2';
import { getProfileDocumentSummary, type ProfileDocumentStatusRecord } from '@/utils/profileDocuments';
import { useLiveSync } from '@/utils/liveSync';

ChartJS.register(ArcElement, Tooltip, Legend, CategoryScale, LinearScale, PointElement, LineElement, Filler, ChartDataLabels);
const API_BASE = getApiBaseUrl();

function getBannerWelcomeName(user: { first_name?: unknown; last_name?: unknown; full_name?: unknown; username?: unknown; role?: unknown } | null | undefined, fallback = 'Manager') {
    const fullName = `${String(user?.first_name || '').trim()} ${String(user?.last_name || '').trim()}`.trim();
    const displayName = fullName || String(user?.full_name || user?.username || user?.role || fallback).trim() || fallback;
    return displayName;
}

interface AnalyticsCounts {
    total_users: number;
    total_projects: number;
    total_clients: number;
    tasks_total: number;
    tasks_pending: number;
    tasks_in_progress: number;
    tasks_completed: number;
    payroll_pending: number;
}

interface TrendPoint { date: string; created: number; completed: number }

interface TaskCommentRow {
    comment_id: number;
    task_id: number;
    comment_text: string | null;
    attachment_name?: string | null;
    attachment_path?: string | null;
    commenter_name?: string | null;
    commenter_role?: string | null;
    created_at?: string | null;
}

// Calendar utils
function buildMonth(year: number, month: number) {
    const first = new Date(year, month, 1);
    const last = new Date(year, month + 1, 0);
    const startDay = first.getDay();
    const daysInMonth = last.getDate();
    const cells: (number | null)[] = [];
    for (let i = 0; i < startDay; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) cells.push(d);
    while (cells.length % 7 !== 0) cells.push(null);
    const weeks: (number | null)[][] = [];
    for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
    return weeks;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function CalendarMini({
    events = {},
    onDayClick,
}: {
    events?: Record<string, { start?: boolean; end?: boolean; projectIds: number[] }>;
    onDayClick?: (date: string) => void;
}) {
    const today = new Date();
    const [y, setY] = useState(today.getFullYear());
    const [m, setM] = useState(today.getMonth());
    const weeks = buildMonth(y, m);
    const monthName = new Date(y, m, 1).toLocaleString(undefined, { month: 'long', year: 'numeric' });
    const isToday = (d: number | null) => d !== null && y === today.getFullYear() && m === today.getMonth() && d === today.getDate();

    const prevMonth = () => { const nm = m - 1; if (nm < 0) { setM(11); setY(y - 1); } else { setM(nm); } };
    const nextMonth = () => { const nm = m + 1; if (nm > 11) { setM(0); setY(y + 1); } else { setM(nm); } };
    const prevYear = () => setY(y - 1);
    const nextYear = () => setY(y + 1);

    const dayCell = (d: number | null, i: number) => {
        const dateStr = d ? `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}` : '';
        const ev = dateStr ? (events as any)[dateStr] : undefined;
        const clickable = !!(ev && ev.projectIds && ev.projectIds.length);
        return (
            <div key={i}
                onClick={() => clickable && onDayClick && onDayClick(dateStr)}
                style={{ textAlign: 'center', padding: '4px 0', borderRadius: 4, background: isToday(d) ? 'rgba(0,0,0,0.06)' : 'transparent', fontWeight: isToday(d) ? 700 as any : 400 as any, cursor: clickable ? 'pointer' : 'default', position: 'relative' }}>
                {d ?? ''}
                {ev && (
                    <div style={{ position: 'absolute', left: '50%', bottom: 2, transform: 'translateX(-50%)', display: 'flex', gap: 3 }}>
                        {ev.start && <span style={{ width: 6, height: 6, background: '#22c55e', borderRadius: '50%' }} />}
                        {ev.end && <span style={{ width: 6, height: 6, background: '#ef4444', borderRadius: '50%' }} />}
                    </div>
                )}
            </div>
        );
    };

    return (
        <div style={{ background: '#ffffff', border: '1px solid #e5e7eb', color: '#111827', borderRadius: 8, padding: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6, gap: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <button onClick={prevYear} title="Prev Year" style={{ background: 'transparent', color: '#111827', border: '1px solid #e5e7eb', borderRadius: 4, padding: '0 4px', fontSize: 10, cursor: 'pointer' }}>«</button>
                    <button onClick={prevMonth} title="Prev Month" style={{ background: 'transparent', color: '#111827', border: '1px solid #e5e7eb', borderRadius: 4, padding: '0 4px', fontSize: 10, cursor: 'pointer' }}>‹</button>
                </div>
                <div style={{ fontSize: 12, fontWeight: 600, textAlign: 'center' }}>{monthName}</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <button onClick={nextMonth} title="Next Month" style={{ background: 'transparent', color: '#111827', border: '1px solid #e5e7eb', borderRadius: 4, padding: '0 4px', fontSize: 10, cursor: 'pointer' }}>›</button>
                    <button onClick={nextYear} title="Next Year" style={{ background: 'transparent', color: '#111827', border: '1px solid #e5e7eb', borderRadius: 4, padding: '0 4px', fontSize: 10, cursor: 'pointer' }}>»</button>
                </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2, fontSize: 10 }}>
                {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (<div key={i} style={{ textAlign: 'center', opacity: 0.8 }}>{d}</div>))}
                {weeks.flat().map((d, i) => dayCell(d, i))}
            </div>
        </div>
    );
}

export default function ManagerDashboard() {
    const router = useRouter();
    const { user, loading: authLoading, logout } = useProtectedPage({
        allowedRoles: ['manager'],
        unauthorizedRedirect: '/403',
    });
    const ITEMS_PER_PAGE = 10;
    const [loading, setLoading] = useState(true);
    const [counts, setCounts] = useState<AnalyticsCounts | null>(null);
    const [trend, setTrend] = useState<TrendPoint[]>([]);
    const [lineTrendAnimated, setLineTrendAnimated] = useState(false);
    const [projects, setProjects] = useState<any[]>([]);
    const [services, setServices] = useState<any[]>([]);
    const [dateEvents, setDateEvents] = useState<DashboardCalendarEventMap>({});
    const [calendarOpen, setCalendarOpen] = useState(false);
    const [dateModalOpen, setDateModalOpen] = useState(false);
    const [selectedDate, setSelectedDate] = useState<string | null>(null);
    const [dateTasks, setDateTasks] = useState<any[]>([]);
    const [loadingTasks, setLoadingTasks] = useState(false);
    const [dateTasksPage, setDateTasksPage] = useState(1);
    const [staff, setStaff] = useState<any[]>([]);

    // Task Distribution Modal
    const [taskDistributionModalOpen, setTaskDistributionModalOpen] = useState(false);
    const [taskDistributionStatusFilter, setTaskDistributionStatusFilter] = useState('all');
    const [taskDistributionProjectFilter, setTaskDistributionProjectFilter] = useState('all');
    const [taskDistributionClientFilter, setTaskDistributionClientFilter] = useState('all');
    const [taskDistributionMonthFilter, setTaskDistributionMonthFilter] = useState('all');
    const bannerWelcomeName = getBannerWelcomeName(user);
    const [taskDistributionYearFilter, setTaskDistributionYearFilter] = useState('all');
    const [taskDistributionFading, setTaskDistributionFading] = useState(false);
    
    // Task Activity Trends Modal
    const [taskActivityModalOpen, setTaskActivityModalOpen] = useState(false);
    const [taskActivityDateRange, setTaskActivityDateRange] = useState('7');
    const [taskActivityStatusFilter, setTaskActivityStatusFilter] = useState('all');
    const [taskActivityProjectFilter, setTaskActivityProjectFilter] = useState('all');
    const [taskActivityMonthFilter, setTaskActivityMonthFilter] = useState('all');
    const [taskActivityYearFilter, setTaskActivityYearFilter] = useState('all');
    const [taskActivityFading, setTaskActivityFading] = useState(false);

    const [documentSummary, setDocumentSummary] = useState(() => getProfileDocumentSummary(null));
    const [documentsLoaded, setDocumentsLoaded] = useState(false);

    // Silent background refresh for live-sync.
    const silentRefreshManager = useCallback(async () => {
        if (String(user?.role || '').toLowerCase() !== 'manager') return;
        await Promise.all([
            fetchAnalytics(),
            fetchProjectsAndServices(),
            fetchStaff(),
        ]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [user?.role]);

    useLiveSync(silentRefreshManager);

    // The dashboard bootstrap is intentionally keyed to session readiness.
    useEffect(() => {
        if (String(user?.role || '').toLowerCase() !== 'manager') {
            if (!authLoading) {
                setLoading(false);
            }
            return;
        }

        let active = true;

        const loadDashboard = async () => {
            setLoading(true);
            try {
                await Promise.all([
                    fetchAnalytics(),
                    fetchProjectsAndServices(),
                    fetchProfileDocumentSummary(Number(user?.id || 0)),
                    fetchStaff(),
                ]);
            } finally {
                if (active) {
                    setLoading(false);
                }
            }
        };

        void loadDashboard();

        return () => {
            active = false;
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [authLoading, user?.id, user?.role]);

    const fetchAnalytics = async () => {
        try {
            const res = await fetch(`${API_BASE}/analytics.php`, { credentials: 'include' });
            const d = await res.json();
            if (d.success) {
                setCounts(d.data.counts);
                setTrend(d.data.trend || []);
            }
        } catch { /* silently ignored – background refresh */ }
    };

    const buildEventsFromProjects = (list: any[]) => {
        const map: DashboardCalendarEventMap = {};
        const activeList = list.filter((p: any) => p.status !== 'archived');
        for (const p of activeList) {
            if (p.start_date) {
                const sd = new Date(p.start_date);
                const k = `${sd.getFullYear()}-${String(sd.getMonth() + 1).padStart(2, '0')}-${String(sd.getDate()).padStart(2, '0')}`;
                map[k] = map[k] || { projectIds: [] };
                map[k].start = true;
                if (!map[k].projectIds.includes(p.id)) map[k].projectIds.push(p.id);
            }
            if (p.end_date) {
                const ed = new Date(p.end_date);
                const k2 = `${ed.getFullYear()}-${String(ed.getMonth() + 1).padStart(2, '0')}-${String(ed.getDate()).padStart(2, '0')}`;
                map[k2] = map[k2] || { projectIds: [] };
                map[k2].end = true;
                if (!map[k2].projectIds.includes(p.id)) map[k2].projectIds.push(p.id);
            }
        }
        setDateEvents(map);
    };

    const fetchProjectsAndServices = async () => {
        try {
            const [pRes, sRes] = await Promise.all([
                fetch(`${API_BASE}/projects.php`, { credentials: 'include' }),
                fetch(`${API_BASE}/services.php?checklists=1`, { credentials: 'include' })
            ]);
            const p = await pRes.json();
            const s = await sRes.json();
            if (p.success) { setProjects(p.data); buildEventsFromProjects(p.data); }
            if (s.success) setServices(s.data);
        } catch (e) { /* noop */ }
    };

    const fetchStaff = async () => {
        try {
            const res = await fetch(`${API_BASE}/users.php`, { credentials: 'include' });
            const d = await res.json();
            if (d.success) setStaff(d.data);
        } catch { /* noop */ }
    };

    const fetchProfileDocumentSummary = async (userId: number) => {
        if (userId <= 0) {
            setDocumentSummary(getProfileDocumentSummary(null));
            setDocumentsLoaded(false);
            return;
        }

        try {
            const res = await fetch(`${API_BASE}/users.php?id=${userId}`, { credentials: 'include' });
            const d = await res.json();
            if (!res.ok || !d.success) {
                setDocumentSummary(getProfileDocumentSummary(null));
                setDocumentsLoaded(false);
                return;
            }

            setDocumentSummary(getProfileDocumentSummary((d.data || null) as ProfileDocumentStatusRecord | null));
            setDocumentsLoaded(true);
        } catch {
            setDocumentSummary(getProfileDocumentSummary(null));
            setDocumentsLoaded(false);
        }
    };

    const normalizeAssignableRole = (candidate: any) => String(candidate?.role || '').trim().toLowerCase();
    const dedupeAssignableUsers = (items: any[]) => items.filter((candidate: any, index: number, arr: any[]) => {
        return arr.findIndex((entry: any) => String(entry?.id) === String(candidate?.id)) === index;
    });
    const managerBranchId = Number(user?.branch_id || 0);
    const assignableStaffOptions = staff.filter((candidate: any) => {
        return normalizeAssignableRole(candidate) === 'staff'
            && managerBranchId > 0
            && Number(candidate?.branch_id || 0) === managerBranchId;
    });
    const resolveTaskAssigneeOptions = (selectedUserId?: string | number | null) => {
        const options = [...assignableStaffOptions];
        const selectedKey = String(selectedUserId || '').trim();
        if (selectedKey && !options.some((candidate: any) => String(candidate?.id) === selectedKey)) {
            const legacyAssignee = staff.find((candidate: any) => String(candidate?.id) === selectedKey)
                || { id: selectedKey, first_name: 'Current', last_name: `assignee #${selectedKey}`, role: 'staff' };
            options.unshift(legacyAssignee);
        }
        return dedupeAssignableUsers(options);
    };

    const formatTaskLabel = (t: any) => {
        if (!t?.title) return '';
        try {
            for (const sv of services) {
                if (sv.checklists) {
                    const found = sv.checklists.find((cl: any) => cl.task_name === t.title);
                    if (found) return `${sv.service_name}: ${found.task_name}`;
                }
            }
        } catch { /* ignore */ }
        return t.title;
    };

    const openTasksForDate = async (dateStr: string) => {
        setSelectedDate(dateStr);
        const ev = dateEvents[dateStr];
        if (!ev || !ev.projectIds?.length) { setDateTasks([]); setDateModalOpen(true); return; }
        setLoadingTasks(true);
        try {
            const results = await Promise.all(ev.projectIds.map((pid) => fetch(`${API_BASE}/tasks.php?project_id=${pid}`, { credentials: 'include' }).then(r => r.json())));
            const tasks = results.filter(r => r.success).flatMap(r => r.data || []);
            setDateTasks(tasks);
        } catch { setDateTasks([]); }
        finally { setLoadingTasks(false); setDateModalOpen(true); }
    };

    const paginatedDateTasks = dateTasks.slice((dateTasksPage - 1) * ITEMS_PER_PAGE, dateTasksPage * ITEMS_PER_PAGE);

    useEffect(() => {
        const refresh = () => {
            fetchAnalytics();
            fetchProjectsAndServices();
            fetchProfileDocumentSummary(Number(user?.id || 0));
        };
        const onFocus = () => { refresh(); };
        const onVis = () => { if (!document.hidden) refresh(); };
        window.addEventListener('focus', onFocus);
        document.addEventListener('visibilitychange', onVis);
        return () => {
            window.removeEventListener('focus', onFocus);
            document.removeEventListener('visibilitychange', onVis);
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [user?.id]);

    useEffect(() => {
        setDateTasksPage(1);
    }, [selectedDate, dateModalOpen]);

    useEffect(() => {
        const totalPages = Math.max(1, Math.ceil(dateTasks.length / ITEMS_PER_PAGE));
        if (dateTasksPage > totalPages) setDateTasksPage(totalPages);
    }, [dateTasks.length, dateTasksPage]);

    // Task Distribution filter animation effect
    useEffect(() => {
        setTaskDistributionFading(true);
        const timer = setTimeout(() => {
            setTaskDistributionFading(false);
        }, 300);
        return () => clearTimeout(timer);
    }, [taskDistributionStatusFilter, taskDistributionProjectFilter, taskDistributionClientFilter, taskDistributionMonthFilter, taskDistributionYearFilter]);

    // Task Activity filter animation effect
    useEffect(() => {
        setTaskActivityFading(true);
        const timer = setTimeout(() => {
            setTaskActivityFading(false);
        }, 300);
        return () => clearTimeout(timer);
    }, [taskActivityDateRange, taskActivityStatusFilter, taskActivityProjectFilter, taskActivityMonthFilter, taskActivityYearFilter]);

    // Live-sync task list/calendar when documents auto-complete tasks.
    useEffect(() => {
        const syncTaskViews = () => {
            fetchAnalytics();
            fetchProjectsAndServices();
            fetchProfileDocumentSummary(Number(user?.id || 0));
            if (dateModalOpen && selectedDate) {
                openTasksForDate(selectedDate);
            }
        };

        const onCustomSync = () => syncTaskViews();
        const onStorageSync = (event: StorageEvent) => {
            if (event.key === 'capstone_tasks_sync') {
                syncTaskViews();
            }
        };

        window.addEventListener('capstone:tasks-sync', onCustomSync as EventListener);
        window.addEventListener('storage', onStorageSync);

        return () => {
            window.removeEventListener('capstone:tasks-sync', onCustomSync as EventListener);
            window.removeEventListener('storage', onStorageSync);
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [dateModalOpen, selectedDate, user?.id]);

    const trendPointCount = Math.max(1, trend.length);
    const snakePointDelay = Math.max(80, Math.floor(900 / trendPointCount));
    const shouldAnimateTrendLine = trend.length > 0 && !lineTrendAnimated;

    if (authLoading || loading) {

      return (

        <Layout role={String(user?.role || '')} user={user} onLogout={logout}>

          <div style={{ padding: 20 }}>Loading...</div>

        </Layout>

      );

    }

    return (
        <Layout role="manager" user={user} onLogout={logout}>
            <Head>
                <title>Manager Dashboard</title>
            </Head>

            <div style={{ display: 'grid', gap: 10, padding: '12px 16px', maxWidth: 1520, width: '100%', margin: '0 auto', overflowX: 'hidden', boxSizing: 'border-box' }}>
            {/* Analytics Overview (compact sizing matched to admin dashboard) */}
            <div className={styles.banner}>
                <div className={styles.bannerOverlay}></div>
                <div style={{ position: 'relative', zIndex: 1, display: 'flex', alignItems: 'stretch', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', padding: '4px' }}>
                    <div style={{ padding: '14px 14px', flex: '0 1 255px', minWidth: 220, display: 'flex', flexDirection: 'column', justifyContent: 'flex-start', alignSelf: 'stretch', borderRadius: 14, background: 'rgba(15, 23, 42, 0.14)', border: '1px solid rgba(255,255,255,0.14)', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.08)' }}>
                        <div style={{ alignSelf: 'flex-start', padding: '3px 9px', borderRadius: 999, background: 'rgba(255,255,255,0.14)', border: '1px solid rgba(255,255,255,0.18)', color: '#dbeafe', fontSize: 10, fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', marginBottom: 10 }}>
                            Manager Dashboard
                        </div>
                        <h1 style={{ margin: 0, fontSize: 'clamp(18px, 1.75vw, 24px)', fontWeight: 900, lineHeight: 1.12, letterSpacing: '0.02em', maxWidth: 245, textAlign: 'left' }}>Welcome, {bannerWelcomeName}!</h1>
                        <p style={{ margin: '8px 0 0', color: 'rgba(255,255,255,0.82)', fontSize: 12, lineHeight: 1.35, maxWidth: 240 }}>
                            Here&apos;s what&apos;s happening with your system today.
                        </p>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'stretch', gap: 8, padding: 0, flex: '1 1 500px', justifyContent: 'flex-end', flexWrap: 'wrap', maxWidth: '100%' }}>
                        <div style={{ flex: '1 1 auto', maxWidth: '100%', minWidth: 280, display: 'grid', gridTemplateColumns: 'repeat(3, minmax(90px, 1fr))', gap: '8px' }}>
                            {[
                                {
                                    label: 'Total Users',
                                    value: counts?.total_users ?? '-',
                                    color: '#1e3a8a',
                                    icon: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>,
                                    route: '/users',
                                },
                                {
                                    label: 'Pending Tasks',
                                    value: counts?.tasks_pending ?? '-',
                                    color: '#fbbf24',
                                    icon: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="8" y1="6" x2="21" y2="6"></line><line x1="8" y1="12" x2="21" y2="12"></line><line x1="8" y1="18" x2="21" y2="18"></line><line x1="3" y1="6" x2="3.01" y2="6"></line><line x1="3" y1="12" x2="3.01" y2="12"></line><line x1="3" y1="18" x2="3.01" y2="18"></line></svg>,
                                    route: '/my-tasks',
                                },
                                {
                                    label: 'Completed Tasks',
                                    value: counts?.tasks_completed ?? '-',
                                    color: '#1e3a8a',
                                    icon: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>,
                                    route: '/my-tasks',
                                },
                                {
                                    label: 'Payroll Pending',
                                    value: counts?.payroll_pending ?? '-',
                                    color: '#fbbf24',
                                    icon: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"></rect><line x1="12" y1="8" x2="12" y2="16"></line><line x1="8" y1="12" x2="16" y2="12"></line></svg>,
                                    route: '/payroll-management',
                                },
                                {
                                    label: 'Projects',
                                    value: counts?.total_projects ?? '-',
                                    color: '#1e3a8a',
                                    icon: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>,
                                    route: '/projects',
                                },
                                {
                                    label: 'Clients',
                                    value: counts?.total_clients ?? '-',
                                    color: '#fbbf24',
                                    icon: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="7" width="20" height="14" rx="2" ry="2"></rect><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"></path></svg>,
                                    route: '/clients',
                                },
                            ].map((item) => (
                                <div
                                    key={item.label}
                                    className={styles.statsCard}
                                    onClick={() => router.push(item.route)}
                                    style={{ minWidth: 0, padding: '6px', cursor: 'pointer', transition: 'all 0.2s ease' }}
                                    onMouseEnter={(e) => {
                                        e.currentTarget.style.transform = 'translateY(-2px)';
                                        e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,0.15)';
                                    }}
                                    onMouseLeave={(e) => {
                                        e.currentTarget.style.transform = 'translateY(0)';
                                        e.currentTarget.style.boxShadow = '';
                                    }}
                                >
                                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                                        <div className={styles.statsIconBox} style={{ background: item.color, width: 32, height: 32, fontSize: 12, flexShrink: 0 }}>
                                            {item.icon}
                                        </div>
                                        <div style={{ minWidth: 0 }}>
                                            <h2 style={{ margin: 0, fontSize: '13px', fontWeight: 800, color: '#111827', lineHeight: 1.1 }}>{item.value}</h2>
                                            <p style={{ margin: '2px 0 0 0', color: '#6b7280', fontSize: '10px', lineHeight: 1.2 }}>{item.label}</p>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                        <div style={{ flex: '0 0 170px', width: 170, height: 170, display: 'flex', alignItems: 'center', justifyContent: 'flex-end' }}>
                            <DashboardCalendarMini
                                onExpand={() => setCalendarOpen(true)}
                                events={dateEvents}
                                onDayClick={(d) => openTasksForDate(d)}
                                theme="light"
                            />
                        </div>
                    </div>
                </div>
            </div>

            {/* Charts Row */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(380px, 100%), 1fr))', gap: '10px' }}>
                <div style={{ background: '#ffffff', padding: 14, borderRadius: 10, border: '1px solid #e5e7eb', boxShadow: '0 2px 8px rgba(0,0,0,0.12)', minHeight: 260, display: 'flex', flexDirection: 'column' }}>
                    <h3 style={{ margin: '0 0 12px 0', color: '#111827', fontSize: '13px', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px', justifyContent: 'space-between' }}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
                            Task Distribution
                        </span>
                        <button
                            onClick={() => setTaskDistributionModalOpen(true)}
                            title="Expand Task Distribution"
                            style={{
                                border: 'none',
                                background: 'transparent',
                                cursor: 'pointer',
                                color: '#6b7280',
                                padding: '4px',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                borderRadius: '4px',
                                transition: 'all 0.2s'
                            }}
                            onMouseEnter={(e) => {
                                e.currentTarget.style.background = '#f3f4f6';
                                e.currentTarget.style.color = '#2563eb';
                            }}
                            onMouseLeave={(e) => {
                                e.currentTarget.style.background = 'transparent';
                                e.currentTarget.style.color = '#6b7280';
                            }}
                        >
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <polyline points="15 3 21 3 21 9"></polyline>
                                <polyline points="9 21 3 21 3 15"></polyline>
                                <line x1="21" y1="3" x2="14" y2="10"></line>
                                <line x1="3" y1="21" x2="10" y2="14"></line>
                            </svg>
                        </button>
                    </h3>
                    <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 30, paddingLeft: 8, paddingRight: 8 }}>
                        {/* Left side: Legend with labels */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, flex: '0 0 auto', marginLeft: 72 }}>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <div style={{ width: 14, height: 14, borderRadius: '50%', background: '#f59e0b', border: '2px solid #fcd34d' }}></div>
                                    <span style={{ fontSize: 12, fontWeight: 600, color: '#111827' }}>Pending</span>
                                </div>
                                <div style={{ fontSize: 18, fontWeight: 800, color: '#111827', marginLeft: 22 }}>{counts?.tasks_pending ?? 0}</div>
                            </div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <div style={{ width: 14, height: 14, borderRadius: '50%', background: '#2563eb', border: '2px solid #93c5fd' }}></div>
                                    <span style={{ fontSize: 12, fontWeight: 600, color: '#111827' }}>In Progress</span>
                                </div>
                                <div style={{ fontSize: 18, fontWeight: 800, color: '#111827', marginLeft: 22 }}>{counts?.tasks_in_progress ?? 0}</div>
                            </div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <div style={{ width: 14, height: 14, borderRadius: '50%', background: '#10b981', border: '2px solid #6ee7b7' }}></div>
                                    <span style={{ fontSize: 12, fontWeight: 600, color: '#111827' }}>Completed</span>
                                </div>
                                <div style={{ fontSize: 18, fontWeight: 800, color: '#111827', marginLeft: 22 }}>{counts?.tasks_completed ?? 0}</div>
                            </div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <div style={{ width: 14, height: 14, borderRadius: '50%', background: '#ef4444', border: '2px solid #fca5a5' }}></div>
                                    <span style={{ fontSize: 12, fontWeight: 600, color: '#111827' }}>Cancelled</span>
                                </div>
                                <div style={{ fontSize: 18, fontWeight: 800, color: '#111827', marginLeft: 22 }}>
                                    {Math.max(0, (counts?.tasks_total ?? 0) - (counts?.tasks_pending ?? 0) - (counts?.tasks_in_progress ?? 0) - (counts?.tasks_completed ?? 0))}
                                </div>
                            </div>
                        </div>
                        {/* Right side: Pie chart */}
                        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative', maxWidth: 200, marginRight: 20 }}>
                            <div style={{ width: '100%', aspectRatio: '1' }}>
                                <Doughnut
                                    data={{
                                        labels: ['Pending', 'In Progress', 'Completed', 'Cancelled'],
                                        datasets: [{
                                            data: [
                                                counts?.tasks_pending ?? 0,
                                                counts?.tasks_in_progress ?? 0,
                                                counts?.tasks_completed ?? 0,
                                                Math.max(0, (counts?.tasks_total ?? 0) - (counts?.tasks_pending ?? 0) - (counts?.tasks_in_progress ?? 0) - (counts?.tasks_completed ?? 0))
                                            ],
                                            backgroundColor: ['#f59e0b', '#2563eb', '#10b981', '#ef4444'],
                                            borderColor: ['#fcd34d', '#93c5fd', '#6ee7b7', '#fca5a5'],
                                            borderWidth: 2,
                                            hoverOffset: 8,
                                            spacing: 2,
                                        }]
                                    }}
                                    options={{
                                        responsive: true,
                                        maintainAspectRatio: true,
                                        cutout: '68%',
                                        plugins: {
                                            legend: {
                                                display: false,
                                            },
                                            tooltip: {
                                                backgroundColor: 'rgba(17,24,39,0.95)',
                                                titleFont: { size: 12, weight: 'bold' },
                                                bodyFont: { size: 11 },
                                                padding: 10,
                                                cornerRadius: 8,
                                                callbacks: {
                                                    label: (ctx: any) => {
                                                        const total = ctx.dataset.data.reduce((a: number, b: number) => a + b, 0);
                                                        const pct = total ? ((ctx.raw / total) * 100).toFixed(1) : '0';
                                                        return ` ${ctx.label}: ${ctx.raw} (${pct}%)`;
                                                    }
                                                }
                                            },
                                            datalabels: {
                                                color: '#fff',
                                                font: {
                                                    weight: 'bold',
                                                    size: 16,
                                                },
                                                formatter: (value: number) => {
                                                    return value > 0 ? value : '';
                                                },
                                            },
                                        },
                                        animation: {
                                            animateRotate: true,
                                            animateScale: true,
                                            duration: 1200,
                                            easing: 'easeOutQuart'
                                        }
                                    }}
                                />
                            </div>
                            <div style={{ position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%, -50%)', textAlign: 'center', pointerEvents: 'none' }}>
                                <div style={{ fontSize: 20, fontWeight: 800, color: '#111827', lineHeight: 1 }}>{counts?.tasks_total ?? 0}</div>
                                <div style={{ fontSize: 10, color: '#6b7280', marginTop: 3 }}>Total Tasks</div>
                            </div>
                        </div>
                    </div>
                </div>

                <div style={{ background: '#ffffff', padding: 14, borderRadius: 10, border: '1px solid #e5e7eb', boxShadow: '0 2px 8px rgba(0,0,0,0.12)', minHeight: 210, display: 'flex', flexDirection: 'column' }}>
                    <h3 style={{ margin: '0 0 6px 0', color: '#111827', fontSize: '13px', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', justifyContent: 'space-between' }}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="5" y1="12" x2="19" y2="12"></line><polyline points="12 5 19 12 12 19"></polyline></svg>
                            Task Activity Trends (Last 7 Days)
                        </span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                            <span style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '11px', fontWeight: 600 }}>
                                <span style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                                    <span style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: '#2563eb' }}></span>
                                    Created
                                </span>
                                <span style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                                    <span style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: '#a855f7' }}></span>
                                    Completed
                                </span>
                            </span>
                            <button
                                onClick={() => setTaskActivityModalOpen(true)}
                                title="Expand Task Activity"
                                style={{
                                    border: 'none',
                                    background: 'transparent',
                                    cursor: 'pointer',
                                    color: '#6b7280',
                                    padding: '4px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    borderRadius: '4px',
                                    transition: 'all 0.2s'
                                }}
                                onMouseEnter={(e) => {
                                    e.currentTarget.style.background = '#f3f4f6';
                                    e.currentTarget.style.color = '#2563eb';
                                }}
                                onMouseLeave={(e) => {
                                    e.currentTarget.style.background = 'transparent';
                                    e.currentTarget.style.color = '#6b7280';
                                }}
                            >
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <polyline points="15 3 21 3 21 9"></polyline>
                                    <polyline points="9 21 3 21 3 15"></polyline>
                                    <line x1="21" y1="3" x2="14" y2="10"></line>
                                    <line x1="3" y1="21" x2="10" y2="14"></line>
                                </svg>
                            </button>
                        </div>
                    </h3>
                    <div style={{ flex: 1, minHeight: 0 }}>
                        <Line
                            data={{
                                labels: trend.map(t => {
                                    const d = new Date(t.date + 'T00:00:00');
                                    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
                                }),
                                datasets: [
                                    {
                                        label: 'Created',
                                        data: trend.map(t => t.created),
                                        borderColor: '#2563eb',
                                        backgroundColor: 'rgba(37,99,235,0.08)',
                                        fill: true,
                                        tension: 0.4,
                                        pointRadius: 3,
                                        pointHoverRadius: 5,
                                        pointBackgroundColor: '#2563eb',
                                        pointBorderColor: '#fff',
                                        pointBorderWidth: 1.5,
                                        borderWidth: 2,
                                    },
                                    {
                                        label: 'Completed',
                                        data: trend.map(t => t.completed),
                                        borderColor: '#a855f7',
                                        backgroundColor: 'rgba(168,85,247,0.08)',
                                        fill: true,
                                        tension: 0.4,
                                        pointRadius: 3,
                                        pointHoverRadius: 5,
                                        pointBackgroundColor: '#a855f7',
                                        pointBorderColor: '#fff',
                                        pointBorderWidth: 1.5,
                                        borderWidth: 2,
                                    }
                                ]
                            }}
                            options={{
                                responsive: true,
                                maintainAspectRatio: false,
                                interaction: { mode: 'index', intersect: false },
                                plugins: {
                                    legend: {
                                        display: false
                                    },
                                    tooltip: {
                                        backgroundColor: 'rgba(17,24,39,0.9)',
                                        titleFont: { size: 12, weight: 'bold' },
                                        bodyFont: { size: 11 },
                                        padding: 8,
                                        cornerRadius: 6
                                    }
                                },
                                scales: {
                                    x: {
                                        grid: { display: false },
                                        ticks: { font: { size: 10, weight: 'bold' }, color: '#6b7280' }
                                    },
                                    y: {
                                        beginAtZero: true,
                                        ticks: {
                                            stepSize: 1,
                                            font: { size: 10 },
                                            color: '#6b7280'
                                        },
                                        grid: { color: 'rgba(0,0,0,0.04)' }
                                    }
                                },
                                animation: {
                                    duration: shouldAnimateTrendLine ? (trend.length * snakePointDelay * 2) + 300 : 0,
                                    easing: 'linear',
                                    onComplete: () => {
                                        if (shouldAnimateTrendLine) setLineTrendAnimated(true);
                                    }
                                },
                                animations: shouldAnimateTrendLine ? {
                                    x: {
                                        type: 'number',
                                        easing: 'linear',
                                        duration: snakePointDelay,
                                        from: NaN,
                                        delay: (ctx: any) => {
                                            if (ctx.type !== 'data' || ctx.mode !== 'default') return 0;
                                            if (ctx.xStarted) return 0;
                                            ctx.xStarted = true;
                                            return ((ctx.datasetIndex * trend.length) + ctx.dataIndex) * snakePointDelay;
                                        }
                                    },
                                    y: {
                                        type: 'number',
                                        easing: 'linear',
                                        duration: snakePointDelay,
                                        from: (ctx: any) => {
                                            if (ctx.type !== 'data' || ctx.mode !== 'default') return 0;
                                            const yScale = ctx.chart.scales.y;
                                            if (ctx.dataIndex === 0) return yScale.getPixelForValue(0);
                                            const prev = ctx.chart.getDatasetMeta(ctx.datasetIndex).data[ctx.dataIndex - 1];
                                            return prev ? prev.getProps(['y'], true).y : yScale.getPixelForValue(0);
                                        },
                                        delay: (ctx: any) => {
                                            if (ctx.type !== 'data' || ctx.mode !== 'default') return 0;
                                            if (ctx.yStarted) return 0;
                                            ctx.yStarted = true;
                                            return ((ctx.datasetIndex * trend.length) + ctx.dataIndex) * snakePointDelay;
                                        }
                                    }
                                } : {}
                            }}
                        />
                    </div>
                </div>
            </div>

            <ActivityLogsPanel />
            {dateModalOpen && (
                <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 20000, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <div style={{ width: '90%', maxWidth: 900, background: 'white', borderRadius: 10, padding: 12, boxShadow: '0 10px 25px rgba(0,0,0,0.2)' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                            <div style={{ fontWeight: 700, color: '#111827' }}>Tasks on {selectedDate}</div>
                            <button onClick={() => setDateModalOpen(false)} style={{ background: 'transparent', border: '1px solid #e5e7eb', borderRadius: 6, padding: '4px 8px', cursor: 'pointer' }}>Close</button>
                        </div>
                        {loadingTasks ? (
                            <div style={{ padding: 20, textAlign: 'center', color: '#64748b' }}>Loading tasks...</div>
                        ) : dateTasks.length === 0 ? (
                            <div style={{ padding: 20, textAlign: 'center', color: '#64748b' }}>No tasks for projects on this date.</div>
                        ) : (
                            <>
                            <div style={{ maxHeight: '60vh', overflow: 'auto' }}>
                                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                                    <thead style={{ background: '#f8fafc' }}>
                                        <tr>
                                            <th style={{ textAlign: 'left', padding: '8px 10px', fontSize: 12, color: '#4b5563' }}>Task</th>
                                            <th style={{ textAlign: 'left', padding: '8px 10px', fontSize: 12, color: '#4b5563' }}>Client</th>
                                            <th style={{ textAlign: 'left', padding: '8px 10px', fontSize: 12, color: '#4b5563' }}>Project</th>
                                            <th style={{ textAlign: 'left', padding: '8px 10px', fontSize: 12, color: '#4b5563' }}>Status</th>
                                            <th style={{ textAlign: 'left', padding: '8px 10px', fontSize: 12, color: '#4b5563' }}>Due Date</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {paginatedDateTasks.map((t: any) => {
                                            const isDone = t.status === 'completed';
                                            return (
                                                <tr key={t.id} style={{ borderTop: '1px solid #e5e7eb', background: isDone ? 'linear-gradient(90deg, rgba(16,185,129,0.10), rgba(255,255,255,0))' : 'transparent' }}>
                                                    <td style={{ padding: '8px 10px', fontSize: 13, color: '#111827' }}>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                                            <span style={{ textDecoration: isDone ? 'line-through' : 'none', color: isDone ? '#6b7280' : '#111827' }}>
                                                                {formatTaskLabel(t)}
                                                            </span>
                                                            {isDone && (
                                                                <span style={{ background: '#10b981', color: '#ffffff', padding: '2px 8px', borderRadius: 999, fontSize: 10, fontWeight: 700, letterSpacing: '0.03em' }}>
                                                                    DONE
                                                                </span>
                                                            )}
                                                        </div>
                                                    </td>
                                                    <td style={{ padding: '8px 10px', fontSize: 12, color: '#6b7280' }}>{t.client_name || '-'}</td>
                                                    <td style={{ padding: '8px 10px', fontSize: 12, color: '#6b7280' }}>{t.project_name}</td>
                                                    <td style={{ padding: '8px 10px' }}>
                                                        <span style={{ padding: '4px 8px', borderRadius: 999, background: isDone ? '#dcfce7' : '#f1f5f9', color: isDone ? '#15803d' : '#475569', fontSize: 11, fontWeight: 700 }}>
                                                            {t.workflow_status ? String(t.workflow_status).replace(/_/g, ' ') : (t.status === 'in_progress' ? 'in progress' : t.status || 'not started')}
                                                        </span>
                                                    </td>
                                                    <td style={{ padding: '8px 10px', fontSize: 12, color: '#6b7280' }}>
                                                        {t.due_date ? String(t.due_date).slice(0, 10) : '—'}
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                            <Pagination
                                currentPage={dateTasksPage}
                                totalItems={dateTasks.length}
                                itemsPerPage={ITEMS_PER_PAGE}
                                onPageChange={setDateTasksPage}
                                label="tasks"
                            />
                            </>
                        )}
                    </div>
                </div>
            )}
            <DashboardCalendarOverlay open={calendarOpen} onClose={() => setCalendarOpen(false)} events={dateEvents} onDayClick={(d) => openTasksForDate(d)} />
            </div>

            {/* Task Distribution Modal */}
            {taskDistributionModalOpen && counts && (
                <div style={{ position: 'fixed', inset: 0, background: 'rgba(0, 0, 0, 0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 20 }}>
                    <div style={{ background: '#fff', borderRadius: 12, width: '100%', maxWidth: 900, maxHeight: '85vh', display: 'flex', flexDirection: 'column', boxShadow: '0 20px 60px rgba(0,0,0,0.3)' }}>
                        <div style={{ padding: '14px 18px', borderBottom: '1px solid #e5e7eb', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <div>
                                <h2 style={{ margin: 0, fontSize: 15, color: '#0f172a', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
                                    Task Distribution
                                </h2>
                                <p style={{ margin: '2px 0 0', color: '#64748b', fontSize: 11 }}>Task status breakdown with filters</p>
                            </div>
                            <button
                                onClick={() => setTaskDistributionModalOpen(false)}
                                style={{ border: 'none', background: '#f3f4f6', borderRadius: 6, width: 28, height: 28, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#6b7280', transition: 'all 0.2s' }}
                            >
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <line x1="18" y1="6" x2="6" y2="18"></line>
                                    <line x1="6" y1="6" x2="18" y2="18"></line>
                                </svg>
                            </button>
                        </div>

                        <div style={{ padding: '10px 18px', borderBottom: '1px solid #e5e7eb', display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', background: '#f9fafb' }}>
                            <span style={{ fontSize: 11, fontWeight: 600, color: '#6b7280', marginRight: 4 }}>Filters:</span>
                            <select 
                                value={taskDistributionStatusFilter} 
                                onChange={(e) => setTaskDistributionStatusFilter(e.target.value)}
                                style={{ padding: '5px 10px', border: '1px solid #cbd5e1', borderRadius: 5, fontSize: 11, color: '#0f172a', background: '#fff', cursor: 'pointer', width: 'auto' }}
                            >
                                <option value="all">All Statuses</option>
                                <option value="pending">Pending</option>
                                <option value="in_progress">In Progress</option>
                                <option value="completed">Completed</option>
                            </select>
                            <span style={{ color: '#d1d5db', fontSize: 16 }}>•</span>
                            <select 
                                value={taskDistributionMonthFilter} 
                                onChange={(e) => setTaskDistributionMonthFilter(e.target.value)}
                                style={{ padding: '5px 10px', border: '1px solid #cbd5e1', borderRadius: 5, fontSize: 11, color: '#0f172a', background: '#fff', cursor: 'pointer', width: 'auto' }}
                            >
                                <option value="all">All Months</option>
                                <option value="01">January</option>
                                <option value="02">February</option>
                                <option value="03">March</option>
                                <option value="04">April</option>
                                <option value="05">May</option>
                                <option value="06">June</option>
                                <option value="07">July</option>
                                <option value="08">August</option>
                                <option value="09">September</option>
                                <option value="10">October</option>
                                <option value="11">November</option>
                                <option value="12">December</option>
                            </select>
                            <span style={{ color: '#d1d5db', fontSize: 16 }}>•</span>
                            <select 
                                value={taskDistributionYearFilter} 
                                onChange={(e) => setTaskDistributionYearFilter(e.target.value)}
                                style={{ padding: '5px 10px', border: '1px solid #cbd5e1', borderRadius: 5, fontSize: 11, color: '#0f172a', background: '#fff', cursor: 'pointer', width: 'auto' }}
                            >
                                <option value="all">All Years</option>
                                <option value="2026">2026</option>
                                <option value="2025">2025</option>
                                <option value="2024">2024</option>
                                <option value="2023">2023</option>
                            </select>

                            <button
                                onClick={() => {
                                    setTaskDistributionStatusFilter('all');
                                    setTaskDistributionProjectFilter('all');
                                    setTaskDistributionClientFilter('all');
                                    setTaskDistributionMonthFilter('all');
                                    setTaskDistributionYearFilter('all');
                                }}
                                style={{ padding: '5px 10px', border: '1px solid #cbd5e1', borderRadius: 5, fontSize: 11, background: '#fff', color: '#6b7280', cursor: 'pointer', fontWeight: 600, marginLeft: 'auto' }}
                            >
                                Reset
                            </button>
                        </div>

                        <div style={{ flex: 1, overflow: 'auto', padding: 18 }}>
                            <div style={{ 
                                display: 'grid', 
                                gap: 12, 
                                opacity: taskDistributionFading ? 0 : 1, 
                                transition: 'opacity 0.3s ease-in-out' 
                            }}>
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
                                    <div style={{ background: '#fef3c7', borderRadius: 8, padding: 12, border: '1px solid #fcd34d' }}>
                                        <div style={{ fontSize: 11, fontWeight: 600, color: '#92400e', marginBottom: 4 }}>Pending</div>
                                        <div style={{ fontSize: 20, fontWeight: 800, color: '#78350f' }}>{counts.tasks_pending}</div>
                                    </div>

                                    <div style={{ background: '#dbeafe', borderRadius: 8, padding: 12, border: '1px solid #93c5fd' }}>
                                        <div style={{ fontSize: 11, fontWeight: 600, color: '#1e40af', marginBottom: 4 }}>In Progress</div>
                                        <div style={{ fontSize: 20, fontWeight: 800, color: '#1e3a8a' }}>{counts.tasks_in_progress}</div>
                                    </div>

                                    <div style={{ background: '#d1fae5', borderRadius: 8, padding: 12, border: '1px solid #6ee7b7' }}>
                                        <div style={{ fontSize: 11, fontWeight: 600, color: '#065f46', marginBottom: 4 }}>Completed</div>
                                        <div style={{ fontSize: 20, fontWeight: 800, color: '#065f46' }}>{counts.tasks_completed}</div>
                                    </div>

                                    <div style={{ background: '#e0e7ff', borderRadius: 8, padding: 12, border: '1px solid #c7d2fe' }}>
                                        <div style={{ fontSize: 11, fontWeight: 600, color: '#3730a3', marginBottom: 4 }}>Total</div>
                                        <div style={{ fontSize: 20, fontWeight: 800, color: '#312e81' }}>{counts.tasks_total}</div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Task Activity Trends Modal */}
            {taskActivityModalOpen && (
                <div style={{ position: 'fixed', inset: 0, background: 'rgba(0, 0, 0, 0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 20 }}>
                    <div style={{ background: '#fff', borderRadius: 12, width: '100%', maxWidth: 900, maxHeight: '85vh', display: 'flex', flexDirection: 'column', boxShadow: '0 20px 60px rgba(0,0,0,0.3)' }}>
                        <div style={{ padding: '14px 18px', borderBottom: '1px solid #e5e7eb', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <div>
                                <h2 style={{ margin: 0, fontSize: 15, color: '#0f172a', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="5" y1="12" x2="19" y2="12"></line><polyline points="12 5 19 12 12 19"></polyline></svg>
                                    Task Activity Trends
                                </h2>
                                <p style={{ margin: '2px 0 0', color: '#64748b', fontSize: 11 }}>Track task creation and completion</p>
                            </div>
                            <button
                                onClick={() => setTaskActivityModalOpen(false)}
                                style={{ border: 'none', background: '#f3f4f6', borderRadius: 6, width: 28, height: 28, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#6b7280', transition: 'all 0.2s' }}
                            >
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <line x1="18" y1="6" x2="6" y2="18"></line>
                                    <line x1="6" y1="6" x2="18" y2="18"></line>
                                </svg>
                            </button>
                        </div>

                        <div style={{ padding: '10px 18px', borderBottom: '1px solid #e5e7eb', display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', background: '#f9fafb' }}>
                            <span style={{ fontSize: 11, fontWeight: 600, color: '#6b7280', marginRight: 4 }}>Filters:</span>
                            <select 
                                value={taskActivityDateRange} 
                                onChange={(e) => setTaskActivityDateRange(e.target.value)}
                                style={{ padding: '5px 10px', border: '1px solid #cbd5e1', borderRadius: 5, fontSize: 11, color: '#0f172a', background: '#fff', cursor: 'pointer', width: 'auto' }}
                            >
                                <option value="7">Last 7 Days</option>
                                <option value="14">Last 14 Days</option>
                                <option value="30">Last 30 Days</option>
                                <option value="60">Last 60 Days</option>
                            </select>
                            <span style={{ color: '#d1d5db', fontSize: 16 }}>•</span>
                            <select 
                                value={taskActivityMonthFilter} 
                                onChange={(e) => setTaskActivityMonthFilter(e.target.value)}
                                style={{ padding: '5px 10px', border: '1px solid #cbd5e1', borderRadius: 5, fontSize: 11, color: '#0f172a', background: '#fff', cursor: 'pointer', width: 'auto' }}
                            >
                                <option value="all">All Months</option>
                                <option value="01">January</option>
                                <option value="02">February</option>
                                <option value="03">March</option>
                                <option value="04">April</option>
                                <option value="05">May</option>
                                <option value="06">June</option>
                                <option value="07">July</option>
                                <option value="08">August</option>
                                <option value="09">September</option>
                                <option value="10">October</option>
                                <option value="11">November</option>
                                <option value="12">December</option>
                            </select>
                            <span style={{ color: '#d1d5db', fontSize: 16 }}>•</span>
                            <select 
                                value={taskActivityYearFilter} 
                                onChange={(e) => setTaskActivityYearFilter(e.target.value)}
                                style={{ padding: '5px 10px', border: '1px solid #cbd5e1', borderRadius: 5, fontSize: 11, color: '#0f172a', background: '#fff', cursor: 'pointer', width: 'auto' }}
                            >
                                <option value="all">All Years</option>
                                <option value="2026">2026</option>
                                <option value="2025">2025</option>
                                <option value="2024">2024</option>
                                <option value="2023">2023</option>
                            </select>

                            <button
                                onClick={() => {
                                    setTaskActivityDateRange('7');
                                    setTaskActivityStatusFilter('all');
                                    setTaskActivityProjectFilter('all');
                                    setTaskActivityMonthFilter('all');
                                    setTaskActivityYearFilter('all');
                                }}
                                style={{ padding: '5px 10px', border: '1px solid #cbd5e1', borderRadius: 5, fontSize: 11, background: '#fff', color: '#6b7280', cursor: 'pointer', fontWeight: 600, marginLeft: 'auto' }}
                            >
                                Reset
                            </button>
                        </div>

                        <div style={{ flex: 1, overflow: 'auto', padding: 18 }}>
                            <div style={{ display: 'grid', gap: 14, opacity: taskActivityFading ? 0 : 1, transition: 'opacity 0.3s ease-in-out' }}>
                                <div style={{ background: '#f9fafb', borderRadius: 8, padding: 16, border: '1px solid #e5e7eb', minHeight: 300 }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                                        <h3 style={{ margin: 0, fontSize: 13, fontWeight: 700, color: '#111827' }}>Activity Trend</h3>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 11, fontWeight: 600 }}>
                                            <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                                                <span style={{ width: 12, height: 12, borderRadius: '50%', backgroundColor: '#2563eb' }}></span>
                                                Created
                                            </span>
                                            <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                                                <span style={{ width: 12, height: 12, borderRadius: '50%', backgroundColor: '#a855f7' }}></span>
                                                Completed
                                            </span>
                                        </div>
                                    </div>
                                    <div style={{ height: 260 }}>
                                        <Line
                                            data={{
                                                labels: trend.map(t => {
                                                    const d = new Date(t.date + 'T00:00:00');
                                                    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
                                                }),
                                                datasets: [
                                                    {
                                                        label: 'Created',
                                                        data: trend.map(t => t.created),
                                                        borderColor: '#2563eb',
                                                        backgroundColor: 'rgba(37,99,235,0.08)',
                                                        fill: true,
                                                        tension: 0.4,
                                                        borderWidth: 2,
                                                        pointRadius: 3,
                                                        pointHoverRadius: 5,
                                                    },
                                                    {
                                                        label: 'Completed',
                                                        data: trend.map(t => t.completed),
                                                        borderColor: '#a855f7',
                                                        backgroundColor: 'rgba(168,85,247,0.08)',
                                                        fill: true,
                                                        tension: 0.4,
                                                        borderWidth: 2,
                                                        pointRadius: 3,
                                                        pointHoverRadius: 5,
                                                    }
                                                ]
                                            }}
                                            options={{
                                                responsive: true,
                                                maintainAspectRatio: false,
                                                plugins: {
                                                    legend: { display: false }
                                                },
                                                scales: {
                                                    x: {
                                                        grid: { display: false },
                                                        ticks: { font: { size: 10 }, color: '#6b7280' }
                                                    },
                                                    y: {
                                                        beginAtZero: true,
                                                        ticks: { stepSize: 1, font: { size: 10 }, color: '#6b7280' },
                                                        grid: { color: 'rgba(148, 163, 184, 0.15)' }
                                                    }
                                                }
                                            }}
                                        />
                                    </div>
                                </div>

                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
                                    <div style={{ background: '#eff6ff', borderRadius: 8, padding: 12, border: '1px solid #bfdbfe' }}>
                                        <div style={{ fontSize: 11, fontWeight: 600, color: '#1e40af', marginBottom: 4 }}>Total Created</div>
                                        <div style={{ fontSize: 20, fontWeight: 800, color: '#1e3a8a' }}>
                                            {trend.reduce((sum, item) => sum + item.created, 0)}
                                        </div>
                                    </div>

                                    <div style={{ background: '#f5f3ff', borderRadius: 8, padding: 12, border: '1px solid #d8b4fe' }}>
                                        <div style={{ fontSize: 11, fontWeight: 600, color: '#7c3aed', marginBottom: 4 }}>Total Completed</div>
                                        <div style={{ fontSize: 20, fontWeight: 800, color: '#5b21b6' }}>
                                            {trend.reduce((sum, item) => sum + item.completed, 0)}
                                        </div>
                                    </div>

                                    <div style={{ background: '#f0fdf4', borderRadius: 8, padding: 12, border: '1px solid #bbf7d0' }}>
                                        <div style={{ fontSize: 11, fontWeight: 600, color: '#15803d', marginBottom: 4 }}>Completion Rate</div>
                                        <div style={{ fontSize: 20, fontWeight: 800, color: '#166534' }}>
                                            {trend.reduce((sum, item) => sum + item.created, 0) > 0
                                                ? `${Math.round((trend.reduce((sum, item) => sum + item.completed, 0) / trend.reduce((sum, item) => sum + item.created, 0)) * 100)}%`
                                                : '0%'}
                                        </div>
                                    </div>

                                    <div style={{ background: '#fef3c7', borderRadius: 8, padding: 12, border: '1px solid #fde68a' }}>
                                        <div style={{ fontSize: 11, fontWeight: 600, color: '#92400e', marginBottom: 4 }}>Avg Daily</div>
                                        <div style={{ fontSize: 20, fontWeight: 800, color: '#78350f' }}>
                                            {trend.length > 0
                                                ? Math.round((trend.reduce((sum, item) => sum + item.created + item.completed, 0) / trend.length))
                                                : 0}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </Layout>
    );
}
