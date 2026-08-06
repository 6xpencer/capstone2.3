import Head from 'next/head';
import { useRouter } from 'next/router';
import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type MouseEvent,
} from 'react';
import {
  ArcElement,
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Legend,
  LinearScale,
  Tooltip,
  type ChartOptions,
} from 'chart.js';
import { Bar, Doughnut } from 'react-chartjs-2';
import Layout from '@/components/Layout';
import { useProtectedPage } from '@/components/AuthProvider';
import ExpandIconButton from '@/components/ExpandIconButton';
import FloatingListPanel from '@/components/FloatingListPanel';
import Pagination from '@/components/Pagination';
import { getApiBaseUrl } from '@/utils/network';
import { getRoleFallbackPath } from '@/utils/roleFeatureAccess';
import {
  type ReportDefinition,
  type ReportExportFormat,
  type ReportMetricsSection,
  type ReportPayload,
  type ReportSection,
  type ReportTableSection,
  downloadAllReports,
  downloadSingleReport,
} from '@/utils/reportExport';
import styles from '@/styles/Reports.module.css';

type BranchOption = {
  branch_id: number;
  branch_name: string;
};

type CatalogResponse = {
  reports?: ReportDefinition[];
  branches?: BranchOption[];
  scope?: {
    branch_id?: number | null;
    branch_label?: string | null;
  };
};

type FilterState = {
  dateFrom: string;
  dateTo: string;
  branchId: string;
};

type PayrollFocusKey = 'overview' | 'spend' | 'deductions' | 'attendance' | 'branches';

const API_BASE = getApiBaseUrl();

const DEFAULT_FILTERS: FilterState = {
  dateFrom: '',
  dateTo: '',
  branchId: 'all',
};

const DEFAULT_PAYROLL_FOCUS: PayrollFocusKey = 'overview';

const PAYROLL_FOCUS_OPTIONS: Array<{
  key: PayrollFocusKey;
  label: string;
  title: string;
  description: string;
}> = [
  {
    key: 'overview',
    label: 'Overview',
    title: 'Payroll and Attendance',
    description: 'Full payroll health across spend, deductions, attendance, and branch totals.',
  },
  {
    key: 'spend',
    label: 'Spend',
    title: 'Payroll Spend Report',
    description: 'Focus on gross payroll outlay, net release, overtime, and the people using the most payroll budget.',
  },
  {
    key: 'deductions',
    label: 'Deductions',
    title: 'Payroll Deduction Report',
    description: 'Focus on total deductions, deduction drivers, and where payroll leakage is concentrated.',
  },
  {
    key: 'attendance',
    label: 'Attendance',
    title: 'Payroll Attendance Report',
    description: 'Focus on worked time, overtime, lateness, absences, and attendance pressure.',
  },
  {
    key: 'branches',
    label: 'Branches',
    title: 'Payroll Branch Report',
    description: 'Focus on which branches carry the highest payroll value, deductions, and attendance load.',
  },
];

ChartJS.register(ArcElement, Tooltip, Legend, CategoryScale, LinearScale, BarElement);

const EXPORT_FORMATS: Array<{ value: ReportExportFormat; label: string }> = [
  { value: 'csv', label: 'CSV' },
  { value: 'json', label: 'JSON' },
  { value: 'txt', label: 'TXT' },
  { value: 'html', label: 'HTML' },
  { value: 'pdf', label: 'PDF' },
  { value: 'print', label: 'Print' },
];

const REPORT_CHART_COLORS = ['#2563eb', '#0f766e', '#14b8a6', '#f59e0b', '#7c3aed', '#ef4444'];
const REPORT_TABLE_PREVIEW_LIMIT = 3;
const REPORT_TABLE_PAGE_SIZE = 10;

type DerivedMetric = {
  key: string;
  sectionTitle: string;
  label: string;
  value: string | number;
  hint?: string;
  tone?: string;
  numericValue: number;
};

type TablePreviewRow = {
  id: string;
  title: string;
  detail: string;
  badges: string[];
};

type PreviewRowInteraction = {
  getRowTarget: (row: TablePreviewRow) => string;
  onNavigate: (event: MouseEvent<HTMLElement>, path: string) => void;
};

function isMetricsSection(section: ReportSection): section is ReportMetricsSection {
  return section.type === 'metrics';
}

function isTableSection(section: ReportSection): section is ReportTableSection {
  return section.type === 'table';
}

function formatDisplayValue(value: unknown) {
  const normalized = String(value ?? '').trim();
  return normalized || 'N/A';
}

function parseMetricNumber(value: string | number) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.abs(value);
  }

  const normalized = String(value ?? '')
    .replace(/,/g, '')
    .trim();
  const match = normalized.match(/-?\d+(\.\d+)?/);
  if (!match) {
    return 0;
  }

  const parsed = Number.parseFloat(match[0]);
  return Number.isFinite(parsed) ? Math.abs(parsed) : 0;
}

function buildDerivedMetrics(sections: ReportMetricsSection[]) {
  return sections.flatMap((section) =>
    section.items.map((item, index) => ({
      key: `${section.title}-${item.label}-${index}`,
      sectionTitle: section.title,
      label: item.label,
      value: item.value,
      hint: item.hint,
      tone: item.tone,
      numericValue: parseMetricNumber(item.value),
    }))
  );
}

function buildTablePreviewRows(section: ReportTableSection, limit = 4): TablePreviewRow[] {
  const [primaryColumn, ...otherColumns] = section.columns;

  return section.rows.slice(0, limit).map((row, index) => {
    const title = primaryColumn
      ? formatDisplayValue(row[primaryColumn.key])
      : `Row ${index + 1}`;
    const detail = otherColumns
      .slice(0, 2)
      .map((column) => `${column.label}: ${formatDisplayValue(row[column.key])}`)
      .join(' | ');
    const badges = otherColumns
      .slice(2, 5)
      .map((column) => `${column.label}: ${formatDisplayValue(row[column.key])}`);

    return {
      id: `${section.title}-${index}`,
      title,
      detail,
      badges,
    };
  });
}

function resolveBaseReportRoute(reportKey: string, role: unknown) {
  switch (reportKey) {
    case 'project_delivery':
      return '/projects';
    case 'payroll_attendance':
      return '/payroll-management';
    case 'documents_compliance':
      return '/documents';
    case 'executive_overview':
    case 'audit_activity':
    default:
      return getRoleFallbackPath(role);
  }
}

function resolveReportDestination(reportKey: string, role: unknown, context = '') {
  const normalized = `${reportKey} ${context}`.trim().toLowerCase();

  if (/(leave)/.test(normalized)) {
    return '/leave-requests';
  }
  if (/(overtime)/.test(normalized)) {
    return '/overtime-requests';
  }
  if (/(cash advance|cash_advance|cash-advance)/.test(normalized)) {
    return '/cash-advance';
  }
  if (/(payroll|attendance|deduction|pre-check|precheck)/.test(normalized)) {
    return '/payroll-management';
  }
  if (/(project|task|delivery|overdue|dispatch|progress)/.test(normalized)) {
    return '/projects';
  }
  if (/(document|submission|compliance|intake)/.test(normalized)) {
    return '/documents';
  }
  if (/(activity|audit)/.test(normalized)) {
    return getRoleFallbackPath(role);
  }

  return resolveBaseReportRoute(reportKey, role);
}

function metricToneClass(tone?: string) {
  const normalized = String(tone || '').toLowerCase();
  if (normalized === 'good' || normalized === 'success' || normalized === 'positive') {
    return styles.metricCardGood;
  }
  if (normalized === 'warn' || normalized === 'warning') {
    return styles.metricCardWarn;
  }
  if (normalized === 'danger' || normalized === 'error' || normalized === 'critical') {
    return styles.metricCardDanger;
  }
  return '';
}

function renderPreviewRows(section: ReportTableSection, limit = 4, interaction?: PreviewRowInteraction) {
  const rows = buildTablePreviewRows(section, limit);

  if (rows.length === 0) {
    return <div className={styles.emptyMini}>No rows available for this section.</div>;
  }

  return (
    <div className={styles.previewList}>
      {rows.map((row) => (
        <div
          key={row.id}
          className={`${styles.previewRow}${interaction ? ` ${styles.previewRowInteractive}` : ''}`}
          title={interaction ? 'Double-click to open the related page.' : undefined}
          onDoubleClick={
            interaction
              ? (event) => interaction.onNavigate(event, interaction.getRowTarget(row))
              : undefined
          }
        >
          <div className={styles.previewRowTitle}>{row.title}</div>
          {row.detail ? <div className={styles.previewRowDetail}>{row.detail}</div> : null}
          {row.badges.length > 0 ? (
            <div className={styles.previewBadges}>
              {row.badges.map((badge) => (
                <span key={`${row.id}-${badge}`} className={styles.previewBadge}>
                  {badge}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function renderExpandedTableRows(section: ReportTableSection, rows: ReportTableSection['rows']) {
  if (rows.length === 0) {
    return <div className={styles.emptyMini}>No rows available for this section.</div>;
  }

  return (
    <div className={styles.expandedTableWrap}>
      <table className={styles.expandedTable}>
        <thead className={styles.expandedTableHead}>
          <tr>
            {section.columns.map((column) => (
              <th key={`${section.title}-${column.key}`}>{column.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={`${section.title}-row-${index}`}>
              {section.columns.map((column) => (
                <td key={`${section.title}-${index}-${column.key}`}>
                  {formatDisplayValue(row[column.key])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function buildReportUrl(reportKey: string, filters: FilterState) {
  const params = new URLSearchParams({
    action: 'generate',
    report_key: reportKey,
  });

  if (filters.dateFrom) params.set('date_from', filters.dateFrom);
  if (filters.dateTo) params.set('date_to', filters.dateTo);
  if (filters.branchId && filters.branchId !== 'all') params.set('branch_id', filters.branchId);

  return `${API_BASE}/reports.php?${params.toString()}`;
}

function formatFilterSummary(report: ReportPayload | null) {
  if (!report?.filters) return 'All time';

  const parts: string[] = [];
  if (report.filters.branch_label) {
    parts.push(report.filters.branch_label);
  }
  if (report.filters.date_from || report.filters.date_to) {
    parts.push(`${report.filters.date_from || 'Beginning'} to ${report.filters.date_to || 'Present'}`);
  } else {
    parts.push('All time');
  }
  return parts.join(' · ');
}

function buildFocusedPayrollReport(
  report: ReportPayload | null,
  focus: PayrollFocusKey
): ReportPayload | null {
  if (!report || report.report_key !== 'payroll_attendance' || focus === DEFAULT_PAYROLL_FOCUS) {
    return report;
  }

  const focusDefinition = PAYROLL_FOCUS_OPTIONS.find((item) => item.key === focus) || PAYROLL_FOCUS_OPTIONS[0];
  const sectionMatcher = (section: ReportSection) => {
    const title = section.title.toLowerCase();

    switch (focus) {
      case 'spend':
        return /(payroll snapshot|payroll spend summary|payroll status breakdown|branch payroll totals|payroll spend by employee)/.test(title);
      case 'deductions':
        return /(payroll snapshot|deduction summary|deduction breakdown|top deduction loads|branch payroll totals)/.test(title);
      case 'attendance':
        return /(attendance snapshot|attendance by branch)/.test(title);
      case 'branches':
        return /(payroll snapshot|branch payroll totals|attendance by branch|payroll status breakdown)/.test(title);
      case 'overview':
      default:
        return true;
    }
  };

  const sections = report.sections.filter(sectionMatcher);
  const scopeNotes = [report.filters?.scope_note, `Payroll focus: ${focusDefinition.label}.`].filter(Boolean).join(' ');

  return {
    ...report,
    title: focusDefinition.title,
    description: focusDefinition.description,
    filters: {
      ...report.filters,
      scope_note: scopeNotes,
    },
    sections: sections.length > 0 ? sections : report.sections,
  };
}

export default function ReportsPage() {
  const router = useRouter();
  const { user, loading: authLoading, logout } = useProtectedPage({
    allowedRoles: ['admin', 'manager'],
    unauthorizedRedirect: '/403',
  });
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [reportLoading, setReportLoading] = useState(false);
  const [exportingAll, setExportingAll] = useState(false);
  const [error, setError] = useState('');
  const [availableReports, setAvailableReports] = useState<ReportDefinition[]>([]);
  const [branchOptions, setBranchOptions] = useState<BranchOption[]>([]);
  const [selectedReportKey, setSelectedReportKey] = useState('');
  const [currentReport, setCurrentReport] = useState<ReportPayload | null>(null);
  const [draftFilters, setDraftFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [appliedFilters, setAppliedFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [initialFilters, setInitialFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [currentExportFormat, setCurrentExportFormat] = useState<ReportExportFormat>('csv');
  const [selectedPayrollFocus, setSelectedPayrollFocus] = useState<PayrollFocusKey>(DEFAULT_PAYROLL_FOCUS);

  const [expandedTableSection, setExpandedTableSection] = useState<ReportTableSection | null>(null);
  const [expandedTablePage, setExpandedTablePage] = useState(1);

  const selectedReportDefinition = useMemo(
    () => availableReports.find((item) => item.key === selectedReportKey) || null,
    [availableReports, selectedReportKey]
  );
  const displayReport = useMemo(
    () => buildFocusedPayrollReport(currentReport, selectedPayrollFocus),
    [currentReport, selectedPayrollFocus]
  );
  const activeReportKey = displayReport?.report_key || selectedReportKey;
  const isPayrollReportSelected = selectedReportKey === 'payroll_attendance';
  const selectedPayrollFocusDefinition = useMemo(
    () => PAYROLL_FOCUS_OPTIONS.find((item) => item.key === selectedPayrollFocus) || PAYROLL_FOCUS_OPTIONS[0],
    [selectedPayrollFocus]
  );
  const defaultReportRoute = useMemo(
    () => resolveBaseReportRoute(activeReportKey, user?.role),
    [activeReportKey, user?.role]
  );

  useEffect(() => {
    setExpandedTableSection(null);
  }, [displayReport]);

  useEffect(() => {
    setExpandedTablePage(1);
  }, [expandedTableSection]);

  const handleCardNavigate = useCallback(
    (event: MouseEvent<HTMLElement>, path: string) => {
      event.preventDefault();
      event.stopPropagation();
      void router.push(path);
    },
    [router]
  );

  const resolveCardTarget = useCallback(
    (context = '') => resolveReportDestination(activeReportKey, user?.role, context),
    [activeReportKey, user?.role]
  );

  const reportLayout = useMemo(() => {
    if (!displayReport) {
      return {
        metricsSections: [] as ReportMetricsSection[],
        tableSections: [] as ReportTableSection[],
        derivedMetrics: [] as DerivedMetric[],
        spotlightMetrics: [] as DerivedMetric[],
        snapshotMetrics: [] as DerivedMetric[],
        performanceMetrics: [] as DerivedMetric[],
        primaryTable: null as ReportTableSection | null,
        secondaryTable: null as ReportTableSection | null,
        remainingSections: [] as ReportSection[],
        briefPoints: [] as string[],
      };
    }

    const metricsSections = displayReport.sections.filter(isMetricsSection);
    const tableSections = displayReport.sections.filter(isTableSection);
    const derivedMetrics = buildDerivedMetrics(metricsSections);
    const featuredMetricsSection = metricsSections[0] || null;
    const spotlightMetrics = buildDerivedMetrics(featuredMetricsSection ? [featuredMetricsSection] : [])
      .filter((item) => item.numericValue > 0)
      .slice(0, 5);
    const fallbackSpotlight = derivedMetrics.filter((item) => item.numericValue > 0).slice(0, 5);
    const snapshotMetrics = (featuredMetricsSection ? buildDerivedMetrics([featuredMetricsSection]) : derivedMetrics).slice(0, 4);
    const performanceMetrics = (derivedMetrics.filter((item) => item.numericValue > 0).length > 0
      ? derivedMetrics.filter((item) => item.numericValue > 0)
      : derivedMetrics
    ).slice(0, 6);
    const primaryTable = tableSections[0] || null;
    const secondaryTable = tableSections[1] || null;
    const remainingSections = displayReport.sections.filter((section) => {
      if (featuredMetricsSection && section === featuredMetricsSection) {
        return false;
      }
      if (primaryTable && section === primaryTable) {
        return false;
      }
      if (secondaryTable && section === secondaryTable) {
        return false;
      }
      return true;
    });

    const briefPoints = [
      displayReport.description,
      `Scope: ${formatFilterSummary(displayReport)}`,
      `${metricsSections.length} analytics section${metricsSections.length === 1 ? '' : 's'} and ${tableSections.length} data section${tableSections.length === 1 ? '' : 's'} are included in this report.`,
      performanceMetrics[0]
        ? `Top tracked figure: ${performanceMetrics[0].label} at ${formatDisplayValue(performanceMetrics[0].value)}.`
        : '',
    ].filter(Boolean);

    return {
      metricsSections,
      tableSections,
      derivedMetrics,
      spotlightMetrics: spotlightMetrics.length > 0 ? spotlightMetrics : fallbackSpotlight,
      snapshotMetrics,
      performanceMetrics,
      primaryTable,
      secondaryTable,
      remainingSections,
      briefPoints,
    };
  }, [displayReport]);

  const paginatedExpandedTableRows = useMemo(() => {
    if (!expandedTableSection) {
      return [];
    }

    const startIndex = (expandedTablePage - 1) * REPORT_TABLE_PAGE_SIZE;
    return expandedTableSection.rows.slice(startIndex, startIndex + REPORT_TABLE_PAGE_SIZE);
  }, [expandedTablePage, expandedTableSection]);

  const spotlightChartData = useMemo(() => {
    const items = reportLayout.spotlightMetrics;
    return {
      labels: items.map((item) => item.label),
      datasets: [
        {
          data: items.map((item, index) => item.numericValue || items.length - index),
          backgroundColor: items.map((_, index) => REPORT_CHART_COLORS[index % REPORT_CHART_COLORS.length]),
          borderColor: '#ffffff',
          borderWidth: 3,
          hoverOffset: 6,
        },
      ],
    };
  }, [reportLayout.spotlightMetrics]);

  const spotlightChartOptions = useMemo<ChartOptions<'doughnut'>>(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      cutout: '68%',
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (context) => {
              const item = reportLayout.spotlightMetrics[context.dataIndex];
              return item ? `${item.label}: ${formatDisplayValue(item.value)}` : '';
            },
          },
        },
      },
    }),
    [reportLayout.spotlightMetrics]
  );

  const performanceChartData = useMemo(() => ({
    labels: reportLayout.performanceMetrics.map((item) => item.label),
    datasets: [
      {
        data: reportLayout.performanceMetrics.map((item, index) => item.numericValue || reportLayout.performanceMetrics.length - index),
        backgroundColor: reportLayout.performanceMetrics.map(
          (_, index) => REPORT_CHART_COLORS[index % REPORT_CHART_COLORS.length]
        ),
        borderRadius: 8,
        borderSkipped: false as const,
        barThickness: 12,
      },
    ],
  }), [reportLayout.performanceMetrics]);

  const performanceChartOptions = useMemo<ChartOptions<'bar'>>(
    () => ({
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (context) => {
              const item = reportLayout.performanceMetrics[context.dataIndex];
              return item ? `${item.label}: ${formatDisplayValue(item.value)}` : '';
            },
          },
        },
      },
      scales: {
        x: {
          display: false,
          grid: { display: false },
          border: { display: false },
        },
        y: {
          grid: { display: false },
          border: { display: false },
          ticks: {
            color: '#475569',
            font: {
              size: 11,
              weight: 600,
            },
          },
        },
      },
    }),
    [reportLayout.performanceMetrics]
  );

  const fetchReportPayload = useCallback(
    async (reportKey: string, filters: FilterState) => {
      const response = await fetch(buildReportUrl(reportKey, filters), {
        credentials: 'include',
      });
      const payload = (await response.json()) as {
        success?: boolean;
        message?: string;
        data?: ReportPayload;
      };

      if (!payload?.success || !payload.data) {
        throw new Error(payload?.message || 'Failed to load the selected report.');
      }

      return payload.data;
    },
    []
  );

  useEffect(() => {
    if (authLoading || !user) return;

    let active = true;

    const loadCatalog = async () => {
      setCatalogLoading(true);
      setError('');
      try {
        const response = await fetch(`${API_BASE}/reports.php?action=list`, {
          credentials: 'include',
        });
        const payload = (await response.json()) as {
          success?: boolean;
          message?: string;
          data?: CatalogResponse;
        };

        if (!payload?.success || !payload.data) {
          throw new Error(payload?.message || 'Failed to load report options.');
        }

        if (!active) return;

        const reports = Array.isArray(payload.data.reports) ? payload.data.reports : [];
        const branches = Array.isArray(payload.data.branches) ? payload.data.branches : [];
        const scopedBranchId = payload.data.scope?.branch_id ? String(payload.data.scope.branch_id) : 'all';
        const nextFilters: FilterState = {
          dateFrom: '',
          dateTo: '',
          branchId: scopedBranchId,
        };

        setAvailableReports(reports);
        setBranchOptions(branches);
        setInitialFilters(nextFilters);
        setDraftFilters(nextFilters);
        setAppliedFilters(nextFilters);
        setSelectedReportKey((current) => current || reports[0]?.key || '');
      } catch (catalogError) {
        if (active) {
          setError(catalogError instanceof Error ? catalogError.message : 'Failed to load report options.');
        }
      } finally {
        if (active) {
          setCatalogLoading(false);
        }
      }
    };

    void loadCatalog();

    return () => {
      active = false;
    };
  }, [authLoading, user]);

  useEffect(() => {
    if (authLoading || !user || !selectedReportKey) return;

    let active = true;
    setReportLoading(true);
    setError('');

    const loadReport = async () => {
      try {
        const report = await fetchReportPayload(selectedReportKey, appliedFilters);
        if (!active) return;
        setCurrentReport(report);
      } catch (reportError) {
        if (active) {
          setCurrentReport(null);
          setError(reportError instanceof Error ? reportError.message : 'Failed to load the selected report.');
        }
      } finally {
        if (active) {
          setReportLoading(false);
        }
      }
    };

    void loadReport();

    return () => {
      active = false;
    };
  }, [appliedFilters, authLoading, fetchReportPayload, selectedReportKey, user]);

  useEffect(() => {
    if (selectedReportKey === 'payroll_attendance') return;
    setSelectedPayrollFocus(DEFAULT_PAYROLL_FOCUS);
  }, [selectedReportKey]);

  const handleSelectReport = (reportKey: string) => {
    startTransition(() => {
      setSelectedReportKey(reportKey);
      if (reportKey !== 'payroll_attendance') {
        setSelectedPayrollFocus(DEFAULT_PAYROLL_FOCUS);
      }
    });
  };

  const handleSelectPayrollFocus = (focus: PayrollFocusKey) => {
    startTransition(() => {
      setSelectedPayrollFocus(focus);
    });
  };

  const handleDraftFilterChange = (field: keyof FilterState, value: string) => {
    setDraftFilters((current) => ({
      ...current,
      [field]: value,
    }));
  };

  const handleApplyFilters = () => {
    if (draftFilters.dateFrom && draftFilters.dateTo && draftFilters.dateFrom > draftFilters.dateTo) {
      setError('The start date cannot be later than the end date.');
      return;
    }

    startTransition(() => {
      setAppliedFilters(draftFilters);
    });
  };

  const handleResetFilters = () => {
    setDraftFilters(initialFilters);
    startTransition(() => {
      setAppliedFilters(initialFilters);
    });
  };

  const [exportingCurrent, setExportingCurrent] = useState(false);

  const handleExportCurrent = async () => {
    if (!displayReport) {
      setError('Load a report before exporting it.');
      return;
    }

    setExportingCurrent(true);
    setError('');
    try {
      await downloadSingleReport(displayReport, currentExportFormat);
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : 'Failed to export the current report.');
    } finally {
      setExportingCurrent(false);
    }
  };

  const handleExportAll = async () => {
    if (availableReports.length === 0) {
      setError('No reports are available to export.');
      return;
    }

    setExportingAll(true);
    setError('');
    try {
      const reports = await Promise.all(
        availableReports.map((item) => fetchReportPayload(item.key, appliedFilters))
      );
      await downloadAllReports(reports, currentExportFormat);
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : 'Failed to export all reports.');
    } finally {
      setExportingAll(false);
    }
  };


  if (authLoading || catalogLoading) {
    return (
      <Layout role={user?.role as string | undefined} user={user} onLogout={logout}>
        <div className={styles.page}>
          <div className={styles.loadingCard}>Loading reports...</div>
        </div>
      </Layout>
    );
  }

  return (
    <Layout role={user?.role as string | undefined} user={user} onLogout={logout}>
      <Head>
        <title>Reports | Capstone1</title>
      </Head>

      <div className={styles.page}>
        <header className={styles.header}>
          <div className={styles.headerMain}>
            <h1 className={styles.title}>Reports</h1>
            <p className={styles.subtitle}>Generate, review, and export operational analytics.</p>
          </div>
          <div className={styles.metaRow}>
            <span className={`${styles.metaChip} ${styles.metaChipStrong}`}>
              {displayReport?.title || selectedReportDefinition?.title || 'No report selected'}
            </span>
            <span className={styles.metaChip}>Scope: {formatFilterSummary(displayReport)}</span>
            {isPayrollReportSelected ? (
              <span className={styles.metaChip}>Focus: {selectedPayrollFocusDefinition.label}</span>
            ) : null}
            <span className={styles.metaChip}>
              Updated:{' '}
              {displayReport
                ? new Date(displayReport.generated_at).toLocaleString()
                : 'Waiting for data'}
            </span>
          </div>
        </header>

        {error ? <div className={styles.errorBanner}>{error}</div> : null}

        <section className={styles.commandCard}>
          <div className={styles.commandTop}>
            <div className={styles.filtersGrid}>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>Report type</span>
                <select
                  className={styles.select}
                  value={selectedReportKey}
                  onChange={(event) => handleSelectReport(event.target.value)}
                >
                  {availableReports.map((item) => (
                    <option key={item.key} value={item.key}>
                      {item.title}
                    </option>
                  ))}
                </select>
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>Date from</span>
                <input
                  className={styles.input}
                  type="date"
                  value={draftFilters.dateFrom}
                  onChange={(event) => handleDraftFilterChange('dateFrom', event.target.value)}
                />
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>Date to</span>
                <input
                  className={styles.input}
                  type="date"
                  value={draftFilters.dateTo}
                  onChange={(event) => handleDraftFilterChange('dateTo', event.target.value)}
                />
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>Branch</span>
                <select
                  className={styles.select}
                  value={draftFilters.branchId}
                  onChange={(event) => handleDraftFilterChange('branchId', event.target.value)}
                  disabled={branchOptions.length <= 1}
                >
                  {branchOptions.length > 1 ? <option value="all">All branches</option> : null}
                  {branchOptions.map((branch) => (
                    <option key={branch.branch_id} value={String(branch.branch_id)}>
                      {branch.branch_name}
                    </option>
                  ))}
                  {branchOptions.length === 0 ? <option value="all">All branches</option> : null}
                </select>
              </label>
            </div>

            <div className={styles.exportBlock}>
              <div className={styles.exportControls}>
                <select
                  className={styles.exportSelect}
                  value={currentExportFormat}
                  onChange={(event) => setCurrentExportFormat(event.target.value as ReportExportFormat)}
                  aria-label="Export format"
                >
                  {EXPORT_FORMATS.map((format) => (
                    <option key={format.value} value={format.value}>
                      {format.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className={styles.btnPrimary}
                  onClick={() => void handleExportCurrent()}
                  disabled={!displayReport || exportingCurrent}
                >
                  {exportingCurrent ? 'Exporting…' : 'Export'}
                </button>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  onClick={() => void handleExportAll()}
                  disabled={exportingAll || availableReports.length === 0}
                >
                  {exportingAll ? 'Preparing…' : 'Export all'}
                </button>

              </div>
              <p className={styles.exportHint}>PDF downloads a file. Print opens the browser print dialog.</p>
            </div>
          </div>

          <div className={styles.actionRow}>
            <button type="button" className={styles.btnPrimary} onClick={handleApplyFilters}>
              Apply filters
            </button>
            <button type="button" className={styles.btnGhost} onClick={handleResetFilters}>
              Reset
            </button>
          </div>

          {isPayrollReportSelected ? (
            <div className={styles.focusBlock}>
              <div className={styles.focusLabel}>Payroll focus</div>
              <div className={styles.focusRow}>
                {PAYROLL_FOCUS_OPTIONS.map((option) => {
                  const isActive = option.key === selectedPayrollFocus;
                  return (
                    <button
                      key={option.key}
                      type="button"
                      className={`${styles.focusChip}${isActive ? ` ${styles.focusChipActive}` : ''}`}
                      onClick={() => handleSelectPayrollFocus(option.key)}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
              <p className={styles.focusDescription}>{selectedPayrollFocusDefinition.description}</p>
            </div>
          ) : null}
        </section>

        <section className={styles.reportIntro}>
          <h2 className={styles.reportIntroTitle}>
            {displayReport?.title || selectedReportDefinition?.title || 'Report analytics'}
          </h2>
          <p className={styles.reportIntroDescription}>
            {displayReport?.description
              || selectedReportDefinition?.description
              || 'Choose a report and apply filters to view analytics.'}
          </p>
        </section>

        {reportLoading ? (
          <div className={styles.loadingCard}>Loading report analytics…</div>
        ) : !displayReport ? (
          <div className={styles.emptyState}>Select a report and apply filters to view analytics here.</div>
        ) : (
          <>
            {reportLayout.snapshotMetrics.length > 0 ? (
              <div className={styles.kpiGrid}>
                {reportLayout.snapshotMetrics.map((metric) => (
                  <div
                    key={`kpi-${metric.key}`}
                    className={`${styles.kpiCard} ${styles.kpiCardInteractive}`}
                    title="Double-click to open the related page."
                    onDoubleClick={(event) =>
                      handleCardNavigate(event, resolveCardTarget(`${metric.sectionTitle} ${metric.label}`))
                    }
                  >
                    <span className={styles.kpiLabel}>{metric.label}</span>
                    <strong className={styles.kpiValue}>{formatDisplayValue(metric.value)}</strong>
                    {metric.hint ? <span className={styles.kpiHint}>{metric.hint}</span> : null}
                  </div>
                ))}
              </div>
            ) : null}

            <div className={styles.mainGrid}>
              <div className={styles.column}>
                <article
                  className={`${styles.panel} ${styles.panelInteractive}`}
                  title="Double-click to open the related page."
                  onDoubleClick={(event) =>
                    handleCardNavigate(
                      event,
                      resolveCardTarget(reportLayout.metricsSections[0]?.title || displayReport.title)
                    )
                  }
                >
                  <div className={styles.panelHeader}>
                    <div className={styles.panelHeaderText}>
                      <div className={styles.eyebrow}>
                        {reportLayout.metricsSections[0]?.title || 'Metric mix'}
                      </div>
                      <div className={styles.panelTitle}>Distribution overview</div>
                    </div>
                  </div>
                  {reportLayout.spotlightMetrics.length > 0 ? (
                    <div className={styles.spotlightBody}>
                      <div className={styles.chartFrame}>
                        <Doughnut data={spotlightChartData} options={spotlightChartOptions} />
                      </div>
                      <div className={styles.legendList}>
                        {reportLayout.spotlightMetrics.map((metric, index) => (
                          <div
                            key={`spotlight-${metric.key}`}
                            className={`${styles.legendRow} ${styles.legendRowInteractive}`}
                            title="Double-click to open the related page."
                            onDoubleClick={(event) =>
                              handleCardNavigate(
                                event,
                                resolveCardTarget(`${metric.sectionTitle} ${metric.label}`)
                              )
                            }
                          >
                            <span
                              className={styles.legendSwatch}
                              style={{ background: REPORT_CHART_COLORS[index % REPORT_CHART_COLORS.length] }}
                            />
                            <div className={styles.legendText}>
                              <strong className={styles.legendLabel}>{metric.label}</strong>
                              <span className={styles.legendValue}>{formatDisplayValue(metric.value)}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className={styles.emptyMini}>No chart-ready metrics for this report.</div>
                  )}
                </article>

                {reportLayout.performanceMetrics.length > 1 ? (
                  <article
                    className={`${styles.panel} ${styles.panelInteractive}`}
                    title="Double-click to open the related page."
                    onDoubleClick={(event) => handleCardNavigate(event, defaultReportRoute)}
                  >
                    <div className={styles.panelHeader}>
                      <div className={styles.panelHeaderText}>
                        <div className={styles.eyebrow}>Performance</div>
                        <div className={styles.panelTitle}>Metric ranking</div>
                      </div>
                    </div>
                    <div className={styles.barChartFrame}>
                      <Bar data={performanceChartData} options={performanceChartOptions} />
                    </div>
                  </article>
                ) : null}
              </div>

              <div className={styles.column}>
                {reportLayout.primaryTable ? (
                  <article
                    className={`${styles.panel} ${styles.panelInteractive}`}
                    title="Double-click to open the related page."
                    onDoubleClick={(event) =>
                      handleCardNavigate(
                        event,
                        resolveCardTarget(reportLayout.primaryTable?.title || displayReport.title)
                      )
                    }
                  >
                    <div className={styles.panelHeader}>
                      <div className={styles.panelHeaderText}>
                        <div className={styles.eyebrow}>{reportLayout.primaryTable.title}</div>
                        <div className={styles.panelTitle}>Primary data</div>
                      </div>
                      <ExpandIconButton
                        label={`Expand ${reportLayout.primaryTable.title}`}
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          setExpandedTableSection(reportLayout.primaryTable);
                        }}
                      />
                    </div>
                    {renderPreviewRows(reportLayout.primaryTable, REPORT_TABLE_PREVIEW_LIMIT, {
                      getRowTarget: () =>
                        resolveCardTarget(reportLayout.primaryTable?.title || displayReport.title),
                      onNavigate: handleCardNavigate,
                    })}
                    {reportLayout.primaryTable.rows.length > REPORT_TABLE_PREVIEW_LIMIT ? (
                      <div className={styles.previewMeta}>
                        Showing {REPORT_TABLE_PREVIEW_LIMIT} of {reportLayout.primaryTable.rows.length} rows
                      </div>
                    ) : null}
                  </article>
                ) : (
                  <div className={styles.emptyState}>No primary table data in this report.</div>
                )}

                {reportLayout.secondaryTable ? (
                  <article
                    className={`${styles.panel} ${styles.panelInteractive}`}
                    title="Double-click to open the related page."
                    onDoubleClick={(event) =>
                      handleCardNavigate(
                        event,
                        resolveCardTarget(reportLayout.secondaryTable?.title || displayReport.title)
                      )
                    }
                  >
                    <div className={styles.panelHeader}>
                      <div className={styles.panelHeaderText}>
                        <div className={styles.eyebrow}>{reportLayout.secondaryTable.title}</div>
                        <div className={styles.panelTitle}>Secondary data</div>
                      </div>
                      <ExpandIconButton
                        label={`Expand ${reportLayout.secondaryTable.title}`}
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          setExpandedTableSection(reportLayout.secondaryTable);
                        }}
                      />
                    </div>
                    {renderPreviewRows(reportLayout.secondaryTable, REPORT_TABLE_PREVIEW_LIMIT, {
                      getRowTarget: () =>
                        resolveCardTarget(reportLayout.secondaryTable?.title || displayReport.title),
                      onNavigate: handleCardNavigate,
                    })}
                    {reportLayout.secondaryTable.rows.length > REPORT_TABLE_PREVIEW_LIMIT ? (
                      <div className={styles.previewMeta}>
                        Showing {REPORT_TABLE_PREVIEW_LIMIT} of {reportLayout.secondaryTable.rows.length} rows
                      </div>
                    ) : null}
                  </article>
                ) : null}
              </div>
            </div>

            {reportLayout.remainingSections.length > 0 ? (
              <div className={styles.remainingStack}>
                {reportLayout.remainingSections.map((section) => {
                  if (isMetricsSection(section)) {
                    return (
                      <article key={`remaining-metrics-${section.title}`} className={styles.panel}>
                        <div className={styles.panelHeader}>
                          <div className={styles.panelHeaderText}>
                            <div className={styles.eyebrow}>Additional metrics</div>
                            <div className={styles.panelTitle}>{section.title}</div>
                          </div>
                        </div>
                        {section.description ? (
                          <p className={styles.panelHint}>{section.description}</p>
                        ) : null}
                        <div className={styles.metricGrid}>
                          {section.items.map((item, index) => (
                            <div
                              key={`${section.title}-${item.label}-${index}`}
                              className={`${styles.metricCard} ${metricToneClass(item.tone)}`}
                            >
                              <span className={styles.metricLabel}>{item.label}</span>
                              <strong className={styles.metricValue}>{formatDisplayValue(item.value)}</strong>
                              {item.hint ? <span className={styles.metricHint}>{item.hint}</span> : null}
                            </div>
                          ))}
                        </div>
                      </article>
                    );
                  }

                  if (isTableSection(section)) {
                    return (
                      <article key={`remaining-table-${section.title}`} className={styles.panel}>
                        <div className={styles.panelHeader}>
                          <div className={styles.panelHeaderText}>
                            <div className={styles.eyebrow}>Additional data</div>
                            <div className={styles.panelTitle}>{section.title}</div>
                          </div>
                          <ExpandIconButton
                            label={`Expand ${section.title}`}
                            onClick={(event) => {
                              event.preventDefault();
                              event.stopPropagation();
                              setExpandedTableSection(section);
                            }}
                          />
                        </div>
                        {section.description ? (
                          <p className={styles.panelHint}>{section.description}</p>
                        ) : null}
                        {renderPreviewRows(section, REPORT_TABLE_PREVIEW_LIMIT, {
                          getRowTarget: () => resolveCardTarget(section.title),
                          onNavigate: handleCardNavigate,
                        })}
                        {section.rows.length > REPORT_TABLE_PREVIEW_LIMIT ? (
                          <div className={styles.previewMeta}>
                            Showing {REPORT_TABLE_PREVIEW_LIMIT} of {section.rows.length} rows
                          </div>
                        ) : null}
                      </article>
                    );
                  }

                  return null;
                })}
              </div>
            ) : null}
          </>
        )}

        <FloatingListPanel
          open={expandedTableSection !== null}
          onClose={() => setExpandedTableSection(null)}
          title={expandedTableSection?.title || 'Expanded table'}
          description={
            expandedTableSection?.description
            || (expandedTableSection ? `${expandedTableSection.rows.length} rows available in this section.` : undefined)
          }
        >
          {expandedTableSection ? (
            <>
              {renderExpandedTableRows(expandedTableSection, paginatedExpandedTableRows)}
              <Pagination
                currentPage={expandedTablePage}
                totalItems={expandedTableSection.rows.length}
                itemsPerPage={REPORT_TABLE_PAGE_SIZE}
                onPageChange={setExpandedTablePage}
                label="rows"
              />
            </>
          ) : null}
        </FloatingListPanel>
      </div>
    </Layout>
  );
}
