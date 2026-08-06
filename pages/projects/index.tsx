import { useEffect, useMemo, useRef, useState, useCallback, type MouseEvent as ReactMouseEvent } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { useProtectedPage } from '@/components/AuthProvider';
import Layout from '../../components/Layout';
import Pagination from '../../components/Pagination';
import CrudActionIcon from '../../components/CrudActionIcon';
import EditedBadge from '../../components/EditedBadge';
import { useEditedIndicator } from '../../components/useEditedIndicator';
import { confirmAction, notifyError, notifySuccess } from '@/utils/notify';
import { getApiBaseUrl } from '@/utils/network';
import { useLiveSync } from '@/utils/liveSync';
import {
    DEFAULT_PHONE_COUNTRY_CODE,
    sanitizeInternationalPhoneDraft,
    sanitizePhoneWithPrefix,
    normalizeInternationalPhoneNumber,
    isPhoneDraftEmpty,
} from '@/utils/phone';

function formatDateKey(date: Date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function normalizeDateKey(value: unknown) {
    const raw = String(value || '').trim();
    if (!raw) return '';

    const directMatch = raw.match(/^(\d{4}-\d{2}-\d{2})/);
    if (directMatch) {
        return directMatch[1];
    }

    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) {
        return '';
    }

    return formatDateKey(parsed);
}

function toDateTimeLocalValue(value: unknown) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) return '';
    const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 16);
}

/** Returns the datetime-local value for project due dates: today + 7 days */
function defaultProjectDeadline() {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    d.setSeconds(0, 0);
    const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 16);
}

function formatDateTime(value: unknown) {
    const raw = String(value || '').trim();
    if (!raw) return '-';
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) return raw;
    return date.toLocaleString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
    });
}

function projectDisplayStatus(project: any) {
    const taskCount = Number(project?.task_count || 0);
    const completedTaskCount = Number(project?.completed_task_count || 0);
    if (taskCount > 0 && taskCount === completedTaskCount) return 'done';
    return String(project?.status || 'active').trim().toLowerCase();
}

function displayTimestamp(value: unknown) {
    const time = value ? new Date(String(value)).getTime() : 0;
    return Number.isFinite(time) ? time : 0;
}

function sortProjectsForDisplay(left: any, right: any, pinnedProjectIds: number[] = []) {
    const leftPinned = pinnedProjectIds.includes(Number(left?.id || 0)) ? 1 : 0;
    const rightPinned = pinnedProjectIds.includes(Number(right?.id || 0)) ? 1 : 0;
    if (leftPinned !== rightPinned) return rightPinned - leftPinned;

    const leftDone = ['done', 'completed', 'archived'].includes(projectDisplayStatus(left)) ? 1 : 0;
    const rightDone = ['done', 'completed', 'archived'].includes(projectDisplayStatus(right)) ? 1 : 0;
    if (leftDone !== rightDone) return leftDone - rightDone;

    const leftCreated = displayTimestamp(left?.created_at);
    const rightCreated = displayTimestamp(right?.created_at);
    if (leftCreated !== rightCreated) return rightCreated - leftCreated;

    return Number(right?.id || 0) - Number(left?.id || 0);
}

export default function Projects() {
    const router = useRouter();
    const { user, loading: authLoading, logout } = useProtectedPage();
    const API_BASE = getApiBaseUrl();
    const ITEMS_PER_PAGE = 10;
    const [projects, setProjects] = useState<any[]>([]);
    const { editedItems, markEdited } = useEditedIndicator();
    const [clients, setClients] = useState<any[]>([]);
    const [managers, setManagers] = useState<any[]>([]);
    const [allServices, setAllServices] = useState<any[]>([]);
    const [clientServices, setClientServices] = useState<any[]>([]); // Filtered for selected client
    const [selectedTasks, setSelectedTasks] = useState<number[]>([]); // Custom selection
    const [loading, setLoading] = useState(true);
    const [showArchiveView, setShowArchiveView] = useState(false);
    const [currentPage, setCurrentPage] = useState(1);
    const [projectSearch, setProjectSearch] = useState('');
    const [projectStatusFilter, setProjectStatusFilter] = useState('all');
    const [deadlineFilter, setDeadlineFilter] = useState('all');
    const [managerFilter, setManagerFilter] = useState('all');
    const [pinnedProjectIds, setPinnedProjectIds] = useState<number[]>([]);
    const [personalTaskSummaryByProject, setPersonalTaskSummaryByProject] = useState<Record<number, { total: number; completed: number; overdue: number }>>({});

    // Add Task Form State
    const [showAddTask, setShowAddTask] = useState(false);
    const [newTaskServiceId, setNewTaskServiceId] = useState('');
    const [newTaskName, setNewTaskName] = useState('');

    // Modals
    const [showModal, setShowModal] = useState(false);
    const [editingProject, setEditingProject] = useState<any>(null);
    const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
    const [projectToDelete, setProjectToDelete] = useState<any>(null);
    const [activeDropdown, setActiveDropdown] = useState<number | null>(null);
    const [dropdownPosition, setDropdownPosition] = useState<{ top: number; left: number } | null>(null);
    const dropdownMenuRef = useRef<HTMLDivElement | null>(null);
    const actionButtonRefs = useRef<Record<number, HTMLButtonElement | null>>({});
    const [startModal, setStartModal] = useState<{ project: any; managerId: string; contractSigned: boolean } | null>(null);
    const [isStarting, setIsStarting] = useState(false);

    // Client choice / inline new-client sub-modal state
    const [showClientChoice, setShowClientChoice] = useState(false);
    const [showNewClientSubModal, setShowNewClientSubModal] = useState(false);
    const [newClientFormData, setNewClientFormData] = useState({
        client_name: '',
        contact_first_name: '',
        contact_last_name: '',
        company_email: '',
        company_phone: DEFAULT_PHONE_COUNTRY_CODE,
        email: '',
        phone: DEFAULT_PHONE_COUNTRY_CODE,
        address: '',
        service_ids: [] as number[],
    });
    // Per-service selected checklist IDs for the New Client form
    const [newClientServiceChecklist, setNewClientServiceChecklist] = useState<Record<number, number[]>>({});
    const [newClientAvailableServices, setNewClientAvailableServices] = useState<any[]>([]);
    const [isCreatingClient, setIsCreatingClient] = useState(false);
    const [newClientError, setNewClientError] = useState('');

    // Form Data
    const [formData, setFormData] = useState({
        name: '',
        description: '',
        client_id: '',
        manager_id: '',
        status: 'active',
        start_date: '',
        end_date: ''
    });

    const [error, setError] = useState('');
    const [success, setSuccess] = useState('');
    const viewerRole = String(user?.role || '').trim().toLowerCase();
    const isAdmin = viewerRole === 'admin';
    const isCurrentManager = viewerRole === 'manager';
    const canPinProjects = isAdmin || isCurrentManager;
    const pinnedProjectsStorageKey = user?.id ? `capstone_project_pins_${user.id}` : '';
    const canManageProject = (project: any) => {
        if (isAdmin) return true;
        if (!isCurrentManager) return false;
        return String(project?.manager_id || '') === String(user?.id || '');
    };

    const getClientById = (clientId: string) => {
        return clients.find((client) => String(client.client_id) === String(clientId));
    };

    const getApplicableServicesForClient = (clientId: string, servicesSource = allServices) => {
        const client = getClientById(clientId);
        if (!client || !Array.isArray(client.services) || client.services.length === 0) {
            return [];
        }

        const clientServiceIds = client.services.map((service: any) => Number(service.service_id));
        return servicesSource.filter((service: any) => clientServiceIds.includes(Number(service.service_id)));
    };

    const buildGeneratedProjectName = (clientId: string, _servicesSource = allServices) => {
        const client = getClientById(clientId);
        if (!client) return '';
        return String(client.client_name || '').trim();
    };

    // Live-sync: silently refresh projects in background.
    const silentRefreshProjects = useCallback(async () => {
        if (!user?.id) return;
        await Promise.all([fetchProjects(), fetchClients(), fetchManagers(), fetchPersonalTaskSummary()]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [user?.id]);

    useLiveSync(silentRefreshProjects);

    // Route data should load only after the shared auth state is ready.
    /* eslint-disable react-hooks/exhaustive-deps */
    useEffect(() => {
        if (!user?.id) {
            if (!authLoading) {
                setLoading(false);
            }
            return;
        }

        let active = true;

        const loadProjectsPage = async () => {
            setLoading(true);
            try {
                await Promise.all([fetchProjects(), fetchClients(), fetchManagers(), fetchServices(), fetchPersonalTaskSummary()]);
            } finally {
                if (active) {
                    setLoading(false);
                }
            }
        };

        void loadProjectsPage();

        return () => {
            active = false;
        };
    }, [authLoading, user?.id]);
    /* eslint-enable react-hooks/exhaustive-deps */

    // Close dropdown on outside click/escape/viewport changes.
    useEffect(() => {
        const closeDropdown = () => {
            setActiveDropdown(null);
            setDropdownPosition(null);
        };

        const handleDocumentMouseDown = (event: MouseEvent) => {
            const target = event.target as Node | null;
            if (!target) return;

            if (dropdownMenuRef.current?.contains(target)) return;

            const clickedToggle = Object.values(actionButtonRefs.current).some((buttonEl) => {
                return buttonEl?.contains(target) ?? false;
            });
            if (clickedToggle) return;

            closeDropdown();
        };

        const handleEscape = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                closeDropdown();
            }
        };

        document.addEventListener('mousedown', handleDocumentMouseDown);
        document.addEventListener('keydown', handleEscape);
        window.addEventListener('resize', closeDropdown);
        window.addEventListener('scroll', closeDropdown, true);

        return () => {
            document.removeEventListener('mousedown', handleDocumentMouseDown);
            document.removeEventListener('keydown', handleEscape);
            window.removeEventListener('resize', closeDropdown);
            window.removeEventListener('scroll', closeDropdown, true);
        };
    }, []);

    useEffect(() => {
        if (!error) return;
        void notifyError(error);
        setError('');
    }, [error]);

    useEffect(() => {
        if (!success) return;
        void notifySuccess(success);
        setSuccess('');
    }, [success]);

    useEffect(() => {
        if (!pinnedProjectsStorageKey || !canPinProjects || typeof window === 'undefined') {
            setPinnedProjectIds([]);
            return;
        }

        try {
            const parsed = JSON.parse(window.localStorage.getItem(pinnedProjectsStorageKey) || '[]');
            setPinnedProjectIds(Array.isArray(parsed) ? parsed.map((id) => Number(id)).filter((id) => id > 0) : []);
        } catch {
            setPinnedProjectIds([]);
        }
    }, [canPinProjects, pinnedProjectsStorageKey]);

    const fetchProjects = async () => {
        try {
            const res = await fetch(`${API_BASE}/projects.php`, { credentials: 'include' });
            const data = await res.json();
            if (data.success) setProjects(data.data);
        } catch (err) { console.error('Failed to fetch projects'); }
    };

    const fetchClients = async () => {
        try {
            const res = await fetch(`${API_BASE}/clients.php`, { credentials: 'include' });
            const data = await res.json();
            if (data.success) setClients(data.data);
        } catch (err) { console.error('Failed to fetch clients'); }
    };

    const fetchServices = async () => {
        try {
            const res = await fetch(`${API_BASE}/services.php?checklists=1`, { credentials: 'include' });
            const data = await res.json();
            if (data.success) setAllServices(data.data);
        } catch (err) { console.error('Failed to fetch services'); }
    };

    const fetchManagers = async () => {
        try {
            // Fetch users with manager role for the dropdown
            const res = await fetch(`${API_BASE}/users.php?role=manager`, { credentials: 'include' });
            const data = await res.json();
            if (data.success) setManagers(data.data);
        } catch (err) { console.error('Failed to fetch managers'); }
    };

    const fetchPersonalTaskSummary = async () => {
        const userId = Number(user?.id || 0);
        if (userId <= 0) {
            setPersonalTaskSummaryByProject({});
            return;
        }

        try {
            const res = await fetch(`${API_BASE}/tasks.php?assigned_to=${userId}&include_collaborations=1`, { credentials: 'include' });
            const data = await res.json();
            if (!data.success || !Array.isArray(data.data)) {
                setPersonalTaskSummaryByProject({});
                return;
            }

            const todayKey = formatDateKey(new Date());
            const summary = data.data.reduce((acc: Record<number, { total: number; completed: number; overdue: number }>, task: any) => {
                const projectId = Number(task?.project_id || 0);
                if (projectId <= 0) return acc;

                if (!acc[projectId]) {
                    acc[projectId] = { total: 0, completed: 0, overdue: 0 };
                }

                acc[projectId].total += 1;
                if (String(task?.status || '') === 'completed') {
                    acc[projectId].completed += 1;
                }

                const dueKey = normalizeDateKey(task?.due_date);
                const normalizedStatus = String(task?.status || '').trim().toLowerCase();
                if (dueKey && normalizedStatus !== 'completed' && normalizedStatus !== 'cancelled' && dueKey < todayKey) {
                    acc[projectId].overdue += 1;
                }

                return acc;
            }, {});

            setPersonalTaskSummaryByProject(summary);
        } catch (err) {
            console.error('Failed to fetch personal project task summary');
            setPersonalTaskSummaryByProject({});
        }
    };

    const handleProjectContextMenu = (event: ReactMouseEvent<HTMLTableRowElement>, project: any) => {
        if (!canPinProjects) return;
        event.preventDefault();
        event.stopPropagation();

        const projectId = Number(project?.id || 0);
        if (projectId <= 0) return;

        const isAlreadyPinned = pinnedProjectIds.includes(projectId);
        const nextPinnedIds = isAlreadyPinned
            ? pinnedProjectIds.filter((id) => id !== projectId)
            : [projectId, ...pinnedProjectIds.filter((id) => id !== projectId)];

        setPinnedProjectIds(nextPinnedIds);
        if (pinnedProjectsStorageKey && typeof window !== 'undefined') {
            window.localStorage.setItem(pinnedProjectsStorageKey, JSON.stringify(nextPinnedIds));
        }
        setSuccess(isAlreadyPinned ? 'Project unpinned.' : 'Project pinned to the top.');
    };

    const handleInputChange = (e: any) => {
        const { name, value } = e.target;
        const nextFormData = { ...formData, [name]: value };

        if (name === 'client_id') {
            updateClientServices(value);
            if (!editingProject) {
                nextFormData.name = buildGeneratedProjectName(value);
            }
        }

        setFormData(nextFormData);
    };

    const updateClientServices = (clientId: string) => {
        if (!clientId) {
            setClientServices([]);
            setSelectedTasks([]);
            return;
        }

        const applicableServices = getApplicableServicesForClient(clientId);
        if (applicableServices.length > 0) {
            setClientServices(applicableServices);

            // Default select ALL tasks from these services
            const allTaskIds: number[] = [];
            applicableServices.forEach(s => {
                if (s.checklists) {
                    s.checklists.forEach((cl: any) => allTaskIds.push(cl.checklist_id));
                }
            });
            setSelectedTasks(allTaskIds);
        } else {
            setClientServices([]);
            setSelectedTasks([]);
        }
    };

    const handleTaskToggle = (checklistId: number) => {
        setSelectedTasks(prev =>
            prev.includes(checklistId)
                ? prev.filter(id => id !== checklistId)
                : [...prev, checklistId]
        );
    };

    const handleAddTask = async () => {
        if (!newTaskServiceId || !newTaskName) return;

        try {
            const res = await fetch(`${API_BASE}/services.php?type=checklist`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({
                    service_id: newTaskServiceId,
                    task_name: newTaskName,
                    is_required: 1
                })
            });
            const data = await res.json();

            if (data.success) {
                // 1. Refresh global services
                const servicesRes = await fetch(`${API_BASE}/services.php?checklists=1`, { credentials: 'include' });
                const servicesData = await servicesRes.json();

                if (servicesData.success) {
                    const updatedServices = servicesData.data;
                    setAllServices(updatedServices);

                    // 2. Re-filter client services to show the new task
                    // Need to replicate updateClientServices logic but with new data
                    if (formData.client_id) {
                        const applicableServices = getApplicableServicesForClient(formData.client_id, updatedServices);
                        setClientServices(applicableServices);
                    }

                    // 3. Auto-select the new task
                    if (data.data && data.data.checklist_id) {
                        setSelectedTasks(prev => [...prev, data.data.checklist_id]);
                    }

                    // 4. Clear input for continuous adding
                    setNewTaskName('');
                    // setNewTaskServiceId(''); // Keep service selected for convenience? User asked for continuous add, usually implies same category. Let's keep it.
                }
            } else {
                alert(data.message || 'Failed to add task');
            }
        } catch (err) {
            console.error(err);
            alert('An error occurred');
        }
    };

    const fetchNewClientAvailableServices = async () => {
        try {
            const res = await fetch(`${API_BASE}/services.php?checklists=1`, { credentials: 'include' });
            const data = await res.json();
            if (data.success) {
                const active = (Array.isArray(data.data) ? data.data : []).filter((s: any) => {
                    const desc = String(s.description ?? '').trim().toUpperCase();
                    return !desc.startsWith('[ARCHIVED]');
                });
                setNewClientAvailableServices(active);
            }
        } catch { console.error('Failed to fetch services for new client'); }
    };

    const openClientChoiceDialog = () => {
        setShowClientChoice(true);
    };

    const openNewClientSubModal = () => {
        setShowClientChoice(false);
        setNewClientFormData({
            client_name: '',
            contact_first_name: '',
            contact_last_name: '',
            company_email: '',
            company_phone: DEFAULT_PHONE_COUNTRY_CODE,
            email: '',
            phone: DEFAULT_PHONE_COUNTRY_CODE,
            address: '',
            service_ids: [],
        });
        setNewClientServiceChecklist({});
        setNewClientError('');
        void fetchNewClientAvailableServices();
        setShowNewClientSubModal(true);
    };

    const handleNewClientInputChange = (e: any) => {
        const { name, value } = e.target;
        setNewClientFormData((prev) => ({
            ...prev,
            [name]: (name === 'phone' || name === 'company_phone')
                ? sanitizePhoneWithPrefix(value)
                : value,
        }));
    };

    const handleNewClientServiceToggle = (serviceId: number, checked: boolean) => {
        setNewClientFormData((prev) => ({
            ...prev,
            service_ids: checked
                ? Array.from(new Set([...prev.service_ids.map(Number), serviceId]))
                : prev.service_ids.map(Number).filter((id) => id !== serviceId),
        }));

        if (checked) {
            // Start with empty selection — user picks checklist items manually
            setNewClientServiceChecklist((prev) => ({ ...prev, [serviceId]: [] }));
        } else {
            // Remove checklist selections for deselected service
            setNewClientServiceChecklist((prev) => {
                const next = { ...prev };
                delete next[serviceId];
                return next;
            });
        }
    };

    const handleNewClientChecklistToggle = (serviceId: number, checklistId: number, checked: boolean) => {
        setNewClientServiceChecklist((prev) => {
            const current = prev[serviceId] ?? [];
            return {
                ...prev,
                [serviceId]: checked
                    ? Array.from(new Set([...current, checklistId]))
                    : current.filter((id) => id !== checklistId),
            };
        });
    };

    const handleCreateNewClientInline = async () => {
        setNewClientError('');

        if (!newClientFormData.client_name.trim()) {
            setNewClientError('Company name is required.');
            return;
        }
        if (newClientFormData.service_ids.length === 0) {
            setNewClientError('Please select at least one service.');
            return;
        }

        const normalizedPhone = normalizeInternationalPhoneNumber(newClientFormData.phone, DEFAULT_PHONE_COUNTRY_CODE);
        if (!isPhoneDraftEmpty(newClientFormData.phone, DEFAULT_PHONE_COUNTRY_CODE) && !normalizedPhone) {
            setNewClientError('Contact person phone must be a valid international number, e.g. +639123456789.');
            return;
        }
        const normalizedCompanyPhone = normalizeInternationalPhoneNumber(newClientFormData.company_phone, DEFAULT_PHONE_COUNTRY_CODE);
        if (!isPhoneDraftEmpty(newClientFormData.company_phone, DEFAULT_PHONE_COUNTRY_CODE) && !normalizedCompanyPhone) {
            setNewClientError('Company phone must be a valid international number, e.g. +639123456789.');
            return;
        }

        setIsCreatingClient(true);
        try {
            const contact_person = `${newClientFormData.contact_first_name} ${newClientFormData.contact_last_name}`.trim();
            const service_assignments = newClientFormData.service_ids.map((id) => ({
                service_id: id,
                selected_checklist_ids: newClientServiceChecklist[Number(id)] ?? [],
            }));
            const res = await fetch(`${API_BASE}/clients.php`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({
                    client_name: newClientFormData.client_name,
                    contact_first_name: newClientFormData.contact_first_name,
                    contact_last_name: newClientFormData.contact_last_name,
                    contact_person,
                    company_email: newClientFormData.company_email,
                    company_phone: normalizedCompanyPhone || '',
                    email: newClientFormData.email,
                    phone: normalizedPhone || '',
                    address: newClientFormData.address,
                    service_ids: newClientFormData.service_ids,
                    service_assignments,
                }),
            });
            const data = await res.json();
            if (data.success) {
                const newClientId = Number(data?.data?.client_id || 0);
                // Refresh client list so the new client appears in the dropdown
                await fetchClients();
                // Auto-select the new client in the project form
                if (newClientId > 0) {
                    const newClientIdStr = String(newClientId);
                    setFormData((prev) => ({ ...prev, client_id: newClientIdStr }));
                    updateClientServices(newClientIdStr);
                }
                setShowNewClientSubModal(false);
                void notifySuccess(`Client "${newClientFormData.client_name}" created and selected.`);
            } else {
                setNewClientError(data.message || 'Failed to create client.');
            }
        } catch {
            setNewClientError('An error occurred while creating the client.');
        } finally {
            setIsCreatingClient(false);
        }
    };

    const resetForm = () => {
        setFormData({
            name: '',
            description: '',
            client_id: '',
            manager_id: isCurrentManager ? String(user?.id || '') : '',
            status: 'active',
            start_date: '',
            end_date: defaultProjectDeadline()
        });
        setEditingProject(null);
        setClientServices([]);
        setSelectedTasks([]);
        setError('');
        setSuccess('');
    };

    const openAddModal = () => {
        resetForm();
        setShowModal(true);
    };

    const openEditModal = (p: any) => {
        setEditingProject(p);
        setFormData({
            name: p.name || '',
            description: p.description || '',
            client_id: p.client_id ? String(p.client_id) : '',
            manager_id: p.manager_id ? String(p.manager_id) : '',
            status: p.status || 'active',
            start_date: toDateTimeLocalValue(p.start_date),
            end_date: toDateTimeLocalValue(p.end_date)
        });
        setError('');
        setSuccess('');
        setShowModal(true);
        setActiveDropdown(null);
        setDropdownPosition(null);
    };

    useEffect(() => {
        if (editingProject || !formData.client_id) return;
        setFormData((prev) => ({
            ...prev,
            name: buildGeneratedProjectName(prev.client_id),
        }));
    }, [allServices, clients, editingProject, formData.client_id]);

    const handleSubmit = async (e: any) => {
        e.preventDefault();
        setError('');
        setSuccess('');

        if (!editingProject && !formData.client_id) {
            setError('Please select a client before creating a project.');
            return;
        }

        if (formData.end_date) {
            const minMs = new Date().getTime() + 7 * 24 * 60 * 60 * 1000;
            if (new Date(formData.end_date).getTime() < minMs) {
                setError('Due date must be at least 7 days from today.');
                return;
            }
        }

        try {
            const isEdit = !!editingProject;
            const url = `${API_BASE}/projects.php`;
            const method = isEdit ? 'PUT' : 'POST';

            const payload = isEdit
                ? { ...formData, id: editingProject.id }
                : {
                    ...formData,
                    manager_id: isCurrentManager ? String(user?.id || '') : formData.manager_id,
                    custom_tasks: selectedTasks
                }; // Send custom tasks only on create

            const res = await fetch(url, {
                method,
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify(payload)
            });
            const data = await res.json();

            if (data.success) {
                setSuccess(isEdit ? 'Project updated successfully!' : 'Project created successfully!');
                setShowModal(false);
                resetForm();

                if (isEdit && editingProject) {
                    // Optimistic update for PUT
                    setProjects((prev) =>
                        (prev || []).map((p) =>
                            p.id === editingProject.id ? { ...p, ...payload } : p
                        )
                    );
                    markEdited(editingProject.id);
                } else {
                    // Optimistic insert for POST
                    const newProject = {
                        id: Number(data?.data?.project_id || 0),
                        name: String(formData.name || '').trim(),
                        description: formData.description || '',
                        client_id: Number(formData.client_id || 0),
                        manager_id: Number(payload.manager_id || 0),
                        status: formData.status || 'active',
                        start_date: new Date().toISOString(),
                        end_date: formData.end_date,
                    };
                    setProjects((prev) => [newProject, ...(prev || [])]);
                }
            } else {
                setError(data.message || `Failed to ${isEdit ? 'update' : 'create'} project`);
            }
        } catch (err) {
            setError('An error occurred');
        }
    };

    const handleDeleteClick = (p: any) => {
        if (!canManageProject(p)) {
            setError('You can only archive projects assigned to you.');
            return;
        }
        setProjectToDelete(p);
        setShowDeleteConfirm(true);
        setActiveDropdown(null);
        setDropdownPosition(null);
    };

    const handleDeleteConfirm = async () => {
        if (!projectToDelete) return;

        try {
            const url = `${API_BASE}/projects.php?id=${projectToDelete.id}`;
            const res = await fetch(url, {
                method: 'DELETE',
                credentials: 'include'
            });
            const data = await res.json();

            if (data.success) {
                setProjects((prev) =>
                    (prev || []).map((p) =>
                        p.id === projectToDelete.id ? { ...p, status: 'archived' } : p
                    )
                );
                setShowDeleteConfirm(false);
                setProjectToDelete(null);
            } else {
                alert(data.message || 'Failed to archive project');
            }
        } catch (err) {
            alert('An error occurred while archiving');
        }
    };

    const toggleDropdown = (e: React.MouseEvent, projectId: number) => {
        e.preventDefault();
        e.stopPropagation();
        if (activeDropdown === projectId) {
            setActiveDropdown(null);
            setDropdownPosition(null);
            return;
        }

        const buttonRect = (e.currentTarget as HTMLButtonElement).getBoundingClientRect();
        const menuWidth = 180;
        const viewportPadding = 8;
        const maxLeft = Math.max(viewportPadding, window.innerWidth - menuWidth - viewportPadding);
        const computedLeft = Math.min(Math.max(buttonRect.right - menuWidth, viewportPadding), maxLeft);

        setDropdownPosition({
            top: buttonRect.bottom + 6,
            left: computedLeft,
        });
        setActiveDropdown(projectId);
    };

    const handleStartProject = async () => {
        if (!startModal) return;
        if (!startModal.managerId) {
            void notifyError('Please select a manager before starting the project.');
            return;
        }
        setIsStarting(true);
        try {
            const res = await fetch(`${API_BASE}/projects.php`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ id: startModal.project.id, manager_id: Number(startModal.managerId), start: true, contract_signed: startModal.contractSigned ? 1 : 0 })
            });
            const data = await res.json();
            if (res.ok && data.success) {
                setProjects((prev) =>
                    (prev || []).map((p) =>
                        p.id === startModal.project.id
                            ? { ...p, status: 'active', manager_id: Number(startModal.managerId), start_date: new Date().toISOString(), contract_signed: startModal.contractSigned ? 1 : 0 }
                            : p
                    )
                );
                setStartModal(null);
                void notifySuccess('Project started successfully.');
            } else {
                void notifyError(data.message || 'Failed to start project.');
            }
        } catch {
            void notifyError('An error occurred while starting the project.');
        } finally {
            setIsStarting(false);
        }
    };

    const handleRestore = async (projectId: number) => {
        const targetProject = projects.find((p) => Number(p.id) === Number(projectId));
        if (targetProject && !canManageProject(targetProject)) {
            setError('You can only restore projects assigned to you.');
            return;
        }
        try {
            const res = await fetch(`${API_BASE}/projects.php`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ id: projectId, status: 'active' })
            });
            const data = await res.json();
            if (data.success) {
                setProjects((prev) =>
                    (prev || []).map((p) =>
                        p.id === projectId ? { ...p, status: 'active' } : p
                    )
                );
            }
        } catch (err) { alert('Error restoring project'); }
    };

    const handleRestoreAll = async (archived: any[]) => {
        const manageableArchived = archived.filter(canManageProject);
        for (const p of manageableArchived) { await handleRestore(p.id); }
        setProjects((prev) =>
            (prev || []).map((p) =>
                manageableArchived.some((a) => a.id === p.id) ? { ...p, status: 'active' } : p
            )
        );
    };

    const handleArchiveAll = async () => {
        const manageableActiveProjects = activeProjects.filter(canManageProject);
        if (manageableActiveProjects.length === 0) {
            alert('No active projects available to archive.');
            return;
        }

        const confirmed = await confirmAction({
            title: 'Archive all projects?',
            text: `This will archive ${manageableActiveProjects.length} ${manageableActiveProjects.length === 1 ? 'project' : 'projects'}. Are you sure?`,
            confirmButtonText: 'Archive All',
            icon: 'warning',
            danger: true,
        });
        if (!confirmed) return;

        for (const p of manageableActiveProjects) {
            try {
                const res = await fetch(`${API_BASE}/projects.php?id=${p.id}`, {
                    method: 'DELETE',
                    credentials: 'include'
                });
                const data = await res.json();
                if (data.success) {
                    // Continue with next project
                }
            } catch (err) {
                console.error('Failed to archive project', p.id, err);
            }
        }
        setProjects((prev) =>
            (prev || []).map((p) =>
                manageableActiveProjects.some((a) => a.id === p.id) ? { ...p, status: 'archived' } : p
            )
        );
    };

    const tableHeaderStyle = { padding: '10px 12px', textAlign: 'left' as const, borderBottom: '2px solid #e2e8f0', color: '#475569', fontWeight: '600', fontSize: '12px' };
    const tableCellStyle = { padding: '13px 12px', borderBottom: '6px solid #f8fafc', color: '#1e293b', fontSize: '13px' };
    const tableRowHoverStyle = { transition: 'background-color 0.15s', cursor: 'default' };

    const activeProjects = projects.filter(p => p.status !== 'archived');
    const archivedProjects = projects.filter(p => p.status === 'archived');
    const visibleProjects = showArchiveView ? archivedProjects : activeProjects;
    const filteredProjects = useMemo(() => {
        const term = projectSearch.trim().toLowerCase();
        const todayKey = formatDateKey(new Date());
        const upcomingThreshold = new Date();
        upcomingThreshold.setDate(upcomingThreshold.getDate() + 7);
        const upcomingThresholdKey = formatDateKey(upcomingThreshold);

        return visibleProjects.filter((project: any) => {
            const normalizedStatus = String(project?.status || '').trim().toLowerCase();
            if (projectStatusFilter !== 'all' && normalizedStatus !== projectStatusFilter) {
                return false;
            }

            if (deadlineFilter !== 'all') {
                const deadlineKey = normalizeDateKey(project?.end_date);
                if (deadlineFilter === 'overdue' && (!deadlineKey || deadlineKey >= todayKey)) {
                    return false;
                }
                if (deadlineFilter === 'due_soon' && (!deadlineKey || deadlineKey < todayKey || deadlineKey > upcomingThresholdKey)) {
                    return false;
                }
            }

            if (managerFilter !== 'all' && String(project?.manager_id || '') !== managerFilter) {
                return false;
            }

            if (!term) {
                return true;
            }

            const haystack = [
                project?.name || '',
                project?.description || '',
                project?.client_name || '',
                project?.manager_name || '',
                project?.status || '',
            ].join(' ').toLowerCase();

            return haystack.includes(term);
        }).sort((left: any, right: any) => sortProjectsForDisplay(left, right, pinnedProjectIds));
    }, [deadlineFilter, managerFilter, pinnedProjectIds, projectSearch, projectStatusFilter, visibleProjects]);
    const paginatedProjects = filteredProjects.slice((currentPage - 1) * ITEMS_PER_PAGE, currentPage * ITEMS_PER_PAGE);

    const overviewStats = useMemo(() => {
        const todayKey = formatDateKey(new Date());
        const dueSoonThreshold = new Date();
        dueSoonThreshold.setDate(dueSoonThreshold.getDate() + 7);
        const dueSoonThresholdKey = formatDateKey(dueSoonThreshold);

        return filteredProjects.reduce(
            (acc, project: any) => {
                const deadlineKey = normalizeDateKey(project?.end_date);
                const projectId = Number(project?.id || 0);
                const personalSummary = personalTaskSummaryByProject[projectId] || { total: 0, completed: 0, overdue: 0 };
                const totalTasks = Number(project?.task_count || 0);
                const assignedTasks = Number(project?.assigned_task_count || 0);
                const unassignedTasks = Number(project?.unassigned_task_count ?? Math.max(0, totalTasks - assignedTasks));

                acc.projects += 1;
                acc.myOpenTasks += Math.max(0, personalSummary.total - personalSummary.completed);
                acc.assignedTasks += assignedTasks;
                acc.unassignedTasks += unassignedTasks;

                if (deadlineKey) {
                    if (deadlineKey >= todayKey && deadlineKey <= dueSoonThresholdKey) {
                        acc.dueSoonProjects += 1;
                    }
                }

                return acc;
            },
            { projects: 0, dueSoonProjects: 0, assignedTasks: 0, unassignedTasks: 0, myOpenTasks: 0 }
        );
    }, [filteredProjects, personalTaskSummaryByProject]);

    useEffect(() => {
        setCurrentPage(1);
    }, [deadlineFilter, managerFilter, projectSearch, projectStatusFilter, showArchiveView]);

    useEffect(() => {
        const totalPages = Math.max(1, Math.ceil(filteredProjects.length / ITEMS_PER_PAGE));
        if (currentPage > totalPages) setCurrentPage(totalPages);
    }, [filteredProjects.length, currentPage]);

    if (authLoading || loading) {

      return (

        <Layout role={String(user?.role || '')} user={user} onLogout={logout}>

          <div style={{ padding: 20 }}>Loading...</div>

        </Layout>

      );

    }

    return (
        <Layout role={user?.role} user={user} onLogout={logout}>
            <Head>
                <title>{showArchiveView ? 'Archived Projects' : 'Project Management'}</title>
            </Head>

            <div style={{ display: 'grid', gap: 12, marginBottom: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        <h1 style={{ fontSize: 18, fontWeight: 800, color: '#0f172a', margin: 0 }}>
                            {showArchiveView ? 'Archived Projects' : 'Project Management'}
                        </h1>
                        {!showArchiveView && user?.role !== 'staff' && (
                            <button
                                className="app-action-btn app-action-btn-primary"
                                onClick={openAddModal}
                                title="Add Project"
                                aria-label="Add Project"
                                style={{ height: '40px', padding: '0 18px', background: '#1e3a8a', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold', fontSize: '13px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                            >
                                Add Project
                            </button>
                        )}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <button
                            className="app-action-btn app-action-btn-danger"
                            onClick={() => setShowArchiveView(!showArchiveView)}
                            title={showArchiveView ? 'Back to Active Projects' : 'View Archived Projects'}
                            aria-label={showArchiveView ? 'Back to Active Projects' : 'View Archived Projects'}
                            style={{ height: '36px', padding: '0 16px', background: '#dc2626', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '6px' }}
                        >
                            <CrudActionIcon action="archive" />
                            {showArchiveView ? 'Back to Active' : `Archive (${archivedProjects.length})`}
                        </button>
                        {!showArchiveView ? (
                            <>
                                {activeProjects.some(canManageProject) && user?.role !== 'staff' && (
                                    <button
                                        className="app-action-btn app-action-btn-danger"
                                        onClick={handleArchiveAll}
                                        title="Archive All"
                                        aria-label="Archive All projects"
                                        style={{ height: '36px', padding: '0 16px', background: '#dc2626', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '6px' }}
                                    >
                                        <CrudActionIcon action="archive" />
                                        {isCurrentManager ? 'Archive Assigned' : 'Archive All'}
                                    </button>
                                )}
                            </>
                        ) : (
                            <>
                                {archivedProjects.some(canManageProject) && (
                                    <button className="app-action-btn app-action-btn-success" onClick={() => handleRestoreAll(archivedProjects)} title={isCurrentManager ? 'Restore assigned projects' : 'Restore All'} aria-label={isCurrentManager ? 'Restore assigned projects' : 'Restore All projects'} style={{ height: '36px', padding: '0 16px', background: '#16a34a', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                                        <CrudActionIcon action="restore" />
                                    </button>
                                )}
                            </>
                        )}
                    </div>
                </div>

                <div style={{
                    display: 'grid',
                    gridTemplateColumns: 'minmax(200px, 1.6fr) minmax(140px, 0.7fr) minmax(140px, 0.7fr) minmax(160px, 0.8fr)',
                    gap: 12,
                    alignItems: 'end',
                    background: '#ffffff',
                    border: '1px solid #e2e8f0',
                    borderRadius: 12,
                    padding: '12px 14px',
                    boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)'
                }}>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
                        <span style={{ fontSize: 11, fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Search</span>
                        <input
                            value={projectSearch}
                            onChange={(e) => setProjectSearch(e.target.value)}
                            placeholder="Search project, client, or manager..."
                            style={{ width: '100%', padding: '10px 12px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff' }}
                        />
                    </label>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
                        <span style={{ fontSize: 11, fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Status</span>
                        <select
                            value={projectStatusFilter}
                            onChange={(e) => setProjectStatusFilter(e.target.value)}
                            style={{ width: '100%', padding: '10px 12px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff' }}
                        >
                            <option value="all">All Statuses</option>
                            <option value="active">Active</option>
                            <option value="completed">Completed</option>
                            <option value="on_hold">On Hold</option>
                            <option value="archived">Archived</option>
                        </select>
                    </label>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
                        <span style={{ fontSize: 11, fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Due Date</span>
                        <select
                            value={deadlineFilter}
                            onChange={(e) => setDeadlineFilter(e.target.value)}
                            style={{ width: '100%', padding: '10px 12px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff' }}
                        >
                            <option value="all">All Due Dates</option>
                            <option value="due_soon">Due In 7 Days</option>
                            <option value="overdue">Overdue</option>
                        </select>
                    </label>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
                        <span style={{ fontSize: 11, fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Manager</span>
                        <select
                            value={managerFilter}
                            onChange={(e) => setManagerFilter(e.target.value)}
                            style={{ width: '100%', padding: '10px 12px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff' }}
                        >
                            <option value="all">All Managers</option>
                            {managers.map(m => (
                                <option key={m.id} value={String(m.id)}>{m.first_name} {m.last_name}</option>
                            ))}
                        </select>
                    </label>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', color: '#475569', fontSize: 12 }}>
                        <span><strong style={{ color: '#0f172a' }}>{overviewStats.projects}</strong> {showArchiveView ? 'archived' : 'projects'}</span>
                        <span><strong style={{ color: '#0f172a' }}>{overviewStats.dueSoonProjects}</strong> due soon</span>
                        <span><strong style={{ color: '#15803d' }}>{overviewStats.assignedTasks}</strong> assigned tasks</span>
                        <span><strong style={{ color: overviewStats.unassignedTasks > 0 ? '#b45309' : '#0f172a' }}>{overviewStats.unassignedTasks}</strong> unassigned tasks</span>
                        <span><strong style={{ color: '#0f172a' }}>{overviewStats.myOpenTasks}</strong> my open tasks</span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 11 }}>
                        <span style={{ color: '#64748b', fontWeight: 700 }}>Project status:</span>
                        {[
                            { label: 'Active', bg: '#eff6ff', text: '#1d4ed8', border: '#bfdbfe' },
                            { label: 'On Hold', bg: '#fff7ed', text: '#c2410c', border: '#fed7aa' },
                            { label: 'Completed', bg: '#ecfdf5', text: '#047857', border: '#a7f3d0' },
                            { label: 'Archived', bg: '#f1f5f9', text: '#475569', border: '#cbd5e1' },
                        ].map((item) => (
                            <span key={item.label} style={{
                                display: 'inline-flex', alignItems: 'center', gap: 6, padding: '2px 8px',
                                borderRadius: 999, background: item.bg, color: item.text, border: `1px solid ${item.border}`, fontWeight: 700
                            }}>
                                <span style={{ width: 7, height: 7, borderRadius: 999, background: item.text }} />
                                {item.label}
                            </span>
                        ))}
                    </div>
                </div>
            </div>

            {/* Projects Table */}
            <div style={{ background: '#f8fafc', borderRadius: '12px', boxShadow: '0 1px 3px rgba(0,0,0,0.1)', overflowX: 'auto', padding: '6px' }}>
                <table style={{ width: '100%', minWidth: 900, borderCollapse: 'collapse', background: '#f8fafc' }}>
                    <thead style={{ background: '#f8fafc' }}>
                        <tr>
                            <th style={{ ...tableHeaderStyle, width: '26%' }}>Project Name</th>
                            <th style={{ ...tableHeaderStyle, width: '14%' }}>Client</th>
                            <th style={{ ...tableHeaderStyle, width: '12%' }}>Manager</th>
                            <th style={{ ...tableHeaderStyle, width: '9%' }}>Status</th>
                            <th style={{ ...tableHeaderStyle, width: '9%' }}>Progress</th>
                            <th style={{ ...tableHeaderStyle, width: '8%' }}>Assigned</th>
                            <th style={{ ...tableHeaderStyle, width: '8%' }}>Unassigned</th>
                            <th style={{ ...tableHeaderStyle, width: '7%' }}>My Tasks</th>
                            <th style={{ ...tableHeaderStyle, width: '12%' }}>Due Date</th>
                            <th style={{ ...tableHeaderStyle, textAlign: 'center', width: '5%' }}>Actions</th>
                        </tr>
                    </thead>
                    <tbody>
                        {filteredProjects.length === 0 ? (
                            <tr>
                                <td colSpan={10} style={{ padding: '30px', textAlign: 'center', color: '#64748b', fontSize: '13px' }}>{showArchiveView ? 'No archived projects match the current filters.' : 'No projects found for the current filters.'}</td>
                            </tr>
                        ) : paginatedProjects.map((p: any) => {
                            const isAssignedToCurrentManager = isCurrentManager && String(p?.manager_id || '') === String(user?.id || '');
                            const isPinnedProject = pinnedProjectIds.includes(Number(p?.id || 0));

                            return (
                            <tr
                                key={p.id}
                                onContextMenu={(e) => handleProjectContextMenu(e, p)}
                                title={canPinProjects ? (isPinnedProject ? 'Right-click to unpin this project' : 'Right-click to pin this project') : undefined}
                                style={{
                                    ...tableRowHoverStyle,
                                    backgroundColor: '#ffffff',
                                    outline: '1px solid #e2e8f0',
                                    outlineOffset: '-1px',
                                }}
                                onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#f8fafc'}
                                onMouseLeave={(e) => e.currentTarget.style.backgroundColor = '#ffffff'}
                            >
                                <td style={tableCellStyle}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                                        <div
                                            onClick={() => router.push(`/projects/detail?id=${p.id}`)}
                                            style={{ fontWeight: '600', cursor: 'pointer', color: '#1e3a8a', fontSize: '13px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                                        >
                                            {p.name}
                                        </div>
                                        <EditedBadge editedAt={editedItems.get(p.id)} compact />
                                        {isPinnedProject && (
                                            <span style={{ flex: '0 0 auto', color: '#92400e', fontSize: 11, fontWeight: 800 }}>
                                                Pinned
                                            </span>
                                        )}
                                        {isAssignedToCurrentManager && (
                                            <span style={{ flex: '0 0 auto', color: '#2563eb', fontSize: 11, fontWeight: 800 }}>
                                                Assigned
                                            </span>
                                        )}
                                        {/* Contract signed badge (only show when signed) */}
                                        {String(p.status || '').toLowerCase() !== 'pending' && Number(p.contract_signed || 0) === 1 && (
                                            <span style={{ flex: '0 0 auto', fontSize: 10, fontWeight: 800, color: '#15803d', background: '#f0fdf4', border: '1px solid #86efac', borderRadius: 999, padding: '1px 7px', whiteSpace: 'nowrap' }}>✓ Signed</span>
                                        )}
                                    </div>
                                </td>
                                <td style={tableCellStyle}>{p.client_name || '-'}</td>
                                <td style={tableCellStyle}>{p.manager_name || '-'}</td>
                                <td style={tableCellStyle}>
                                    {(() => {
                                        if (showArchiveView) {
                                            return (
                                                <span style={{
                                                    padding: '3px 8px', borderRadius: '12px', fontSize: '11px', fontWeight: '600',
                                                    background: '#fee2e2', color: '#991b1b', textTransform: 'capitalize'
                                                }}>
                                                    Archived
                                                </span>
                                            );
                                        }
                                        const allDone = parseInt(p.task_count) > 0 && parseInt(p.task_count) === parseInt(p.completed_task_count);
                                        const displayStatus = allDone ? 'completed' : (p.status || 'active');
                                        // Project status palette (navy/slate family) - distinct from task workflow colors
                                        const badgeColors: Record<string, { bg: string; text: string; border: string; label: string }> = {
                                            active: { bg: '#eff6ff', text: '#1d4ed8', border: '#bfdbfe', label: 'Active' },
                                            completed: { bg: '#ecfdf5', text: '#047857', border: '#a7f3d0', label: 'Completed' },
                                            on_hold: { bg: '#fff7ed', text: '#c2410c', border: '#fed7aa', label: 'On Hold' },
                                            archived: { bg: '#f1f5f9', text: '#475569', border: '#cbd5e1', label: 'Archived' },
                                            pending: { bg: '#faf5ff', text: '#7c3aed', border: '#ddd6fe', label: 'Pending' },
                                        };
                                        const colors = badgeColors[displayStatus] || { bg: '#f8fafc', text: '#475569', border: '#e2e8f0', label: String(p.status || 'active') };
                                        return (
                                            <span style={{
                                                padding: '3px 8px', borderRadius: '12px', fontSize: '11px', fontWeight: '700',
                                                background: colors.bg, color: colors.text, border: `1px solid ${colors.border}`,
                                                textTransform: 'capitalize', letterSpacing: '0.01em'
                                            }}>
                                                {colors.label}
                                            </span>
                                        );
                                    })()}
                                </td>
                                <td style={tableCellStyle}>
                                    {(() => {
                                        const totalTasks = Number(p.task_count || 0);
                                        const completedTasks = Number(p.completed_task_count || 0);
                                        return <span style={{ fontWeight: 600 }}>{completedTasks}/{totalTasks}</span>;
                                    })()}
                                </td>
                                <td style={tableCellStyle}>
                                    {(() => {
                                        const assignedTasks = Number(p.assigned_task_count ?? 0);
                                        return <span style={{ fontWeight: 600, color: '#15803d' }}>{assignedTasks}</span>;
                                    })()}
                                </td>
                                <td style={tableCellStyle}>
                                    {(() => {
                                        const totalTasks = Number(p.task_count || 0);
                                        const assignedTasks = Number(p.assigned_task_count ?? 0);
                                        const unassignedTasks = Number(p.unassigned_task_count ?? Math.max(0, totalTasks - assignedTasks));
                                        return <span style={{ fontWeight: 600, color: unassignedTasks > 0 ? '#b45309' : '#64748b' }}>{unassignedTasks}</span>;
                                    })()}
                                </td>
                                <td style={tableCellStyle}>
                                    {(() => {
                                        const summary = personalTaskSummaryByProject[Number(p.id)] || { total: 0, completed: 0, overdue: 0 };
                                        const openTasks = Math.max(0, summary.total - summary.completed);

                                        return <span style={{ fontWeight: 600 }}>{openTasks}</span>;
                                    })()}
                                </td>
                                <td style={tableCellStyle}>
                                    {(() => {
                                        const raw = String(p.end_date || '').trim();
                                        if (!raw) return <span style={{ color: '#94a3b8', fontSize: 12 }}>—</span>;
                                        const d = new Date(raw);
                                        if (Number.isNaN(d.getTime())) return <span style={{ fontSize: 12 }}>{raw}</span>;
                                        const todayKey = formatDateKey(new Date());
                                        const dueKey = formatDateKey(d);
                                        const isOverdue = dueKey < todayKey;
                                        const formatted = d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
                                        return (
                                            <span style={{ fontSize: 12, fontWeight: 600, color: isOverdue ? '#dc2626' : '#0f172a' }}>
                                                {formatted}
                                                {isOverdue && <span style={{ display: 'block', fontSize: 10, color: '#dc2626', fontWeight: 700 }}>Overdue</span>}
                                            </span>
                                        );
                                    })()}
                                </td>
                                <td style={{ ...tableCellStyle, textAlign: 'center', position: 'relative' }}>
                                    {/* Start overlay for pending projects (admin only) */}
                                    {String(p.status || '').toLowerCase() === 'pending' && isAdmin && (
                                        <button
                                            onClick={() => setStartModal({ project: p, managerId: p.manager_id ? String(p.manager_id) : '', contractSigned: false })}
                                            title="Start project"
                                            style={{ padding: '4px 10px', background: '#7c3aed', color: '#fff', border: 'none', borderRadius: '6px', cursor: 'pointer', fontSize: '12px', fontWeight: 700, marginRight: 4 }}
                                        >
                                            ▶ Start
                                        </button>
                                    )}
                                    <button
                                        ref={(el) => { actionButtonRefs.current[p.id] = el; }}
                                        onClick={(e) => toggleDropdown(e, p.id)}
                                        aria-expanded={activeDropdown === p.id}
                                        aria-haspopup="menu"
                                        aria-label={`Actions for ${p.name}`}
                                        style={{ background: activeDropdown === p.id ? '#f1f5f9' : 'transparent', border: 'none', cursor: 'pointer', padding: '6px', borderRadius: '6px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                                    >
                                        <svg width="16" height="16" viewBox="0 0 24 24" fill="#64748b">
                                            <circle cx="12" cy="5" r="2"></circle>
                                            <circle cx="12" cy="12" r="2"></circle>
                                            <circle cx="12" cy="19" r="2"></circle>
                                        </svg>
                                    </button>
                                    {/* Dropdown Menu */}
                                    {activeDropdown === p.id && dropdownPosition && (
                                        <div style={{
                                            position: 'fixed',
                                            top: dropdownPosition.top,
                                            left: dropdownPosition.left,
                                            background: 'white',
                                            border: '1px solid #e2e8f0', borderRadius: '8px',
                                            boxShadow: '0 8px 24px rgba(15, 23, 42, 0.24)',
                                            zIndex: 1400,
                                            minWidth: '140px',
                                            padding: '4px'
                                        }}
                                            ref={dropdownMenuRef}
                                            onClick={(e) => e.stopPropagation()}
                                            role="menu"
                                        >
                                            {!showArchiveView ? (
                                                <div style={{ display: 'flex', flexDirection: 'column' }}>
                                                    <button onClick={() => router.push(`/projects/detail?id=${p.id}`)} title="View Details" aria-label={`View details for ${p.name}`} style={{ display: 'flex', alignItems: 'center', gap: '8px', width: '100%', padding: '8px 12px', textAlign: 'left', background: 'none', border: 'none', cursor: 'pointer', fontSize: '13px', color: '#1e3a8a', borderRadius: '6px' }} onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#f1f5f9'} onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
                                                        <CrudActionIcon action="view" /> View
                                                    </button>
                                                    {canManageProject(p) && (
                                                        <button onClick={() => openEditModal(p)} title="Edit" aria-label={`Edit ${p.name}`} style={{ display: 'flex', alignItems: 'center', gap: '8px', width: '100%', padding: '8px 12px', textAlign: 'left', background: 'none', border: 'none', cursor: 'pointer', fontSize: '13px', color: '#475569', borderRadius: '6px' }} onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#f1f5f9'} onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
                                                            <CrudActionIcon action="edit" /> Edit
                                                        </button>
                                                    )}
                                                    {canManageProject(p) && (
                                                        <button onClick={() => handleDeleteClick(p)} title="Archive" aria-label={`Archive ${p.name}`} style={{ display: 'flex', alignItems: 'center', gap: '8px', width: '100%', padding: '8px 12px', textAlign: 'left', background: 'none', border: 'none', cursor: 'pointer', fontSize: '13px', color: '#dc2626', borderRadius: '6px' }} onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#fef2f2'} onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
                                                            <CrudActionIcon action="archive" /> Archive
                                                        </button>
                                                    )}
                                                </div>
                                            ) : (
                                                <div style={{ display: 'flex', flexDirection: 'column' }}>
                                                    <button onClick={() => router.push(`/projects/detail?id=${p.id}`)} title="View Details" aria-label={`View details for ${p.name}`} style={{ display: 'flex', alignItems: 'center', gap: '8px', width: '100%', padding: '8px 12px', textAlign: 'left', background: 'none', border: 'none', cursor: 'pointer', fontSize: '13px', color: '#1e3a8a', borderRadius: '6px' }} onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#f1f5f9'} onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
                                                        <CrudActionIcon action="view" /> View
                                                    </button>
                                                    {canManageProject(p) && (
                                                        <button onClick={() => handleRestore(p.id)} title="Restore" aria-label={`Restore ${p.name}`} style={{ display: 'flex', alignItems: 'center', gap: '8px', width: '100%', padding: '8px 12px', textAlign: 'left', background: 'none', border: 'none', cursor: 'pointer', fontSize: '13px', color: '#16a34a', borderRadius: '6px' }} onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#f0fdf4'} onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
                                                            <CrudActionIcon action="restore" /> Restore
                                                        </button>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </td>
                            </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
            <Pagination
                currentPage={currentPage}
                totalItems={filteredProjects.length}
                itemsPerPage={ITEMS_PER_PAGE}
                onPageChange={setCurrentPage}
                label={showArchiveView ? 'archived projects' : 'projects'}
            />

            {/* Add/Edit Modal */}
            {showModal && (
                <div style={{
                    position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
                    background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000
                }}>
                    <div style={{ background: 'white', padding: '30px', borderRadius: '12px', width: '600px', maxWidth: '90%', maxHeight: '90vh', overflowY: 'auto' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
                            <h2 style={{ margin: 0, color: '#333' }}>
                                {editingProject ? 'Edit Project' : 'New Project'}
                            </h2>
                            {!editingProject && (
                                <button
                                    type="button"
                                    onClick={openClientChoiceDialog}
                                    title="Add Client"
                                    style={{
                                        padding: '8px 16px',
                                        borderRadius: '6px',
                                        border: '1px solid #1e3a8a',
                                        backgroundColor: '#1e3a8a',
                                        color: 'white',
                                        cursor: 'pointer',
                                        fontWeight: '600',
                                        fontSize: '14px',
                                        whiteSpace: 'nowrap',
                                        transition: 'all 0.2s',
                                    }}
                                    onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#1e40af'}
                                    onMouseLeave={(e) => e.currentTarget.style.backgroundColor = '#1e3a8a'}
                                >
                                    + Client
                                </button>
                            )}
                        </div>

                        <form onSubmit={handleSubmit}>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '15px', marginBottom: '15px' }}>
                                <div>
                                    <label style={{ display: 'block', marginBottom: '5px', color: '#555', fontSize: '14px' }}>Client</label>
                                    <select name="client_id" value={formData.client_id} onChange={handleInputChange} required
                                        style={{ width: '100%', padding: '10px', borderRadius: '6px', border: '1px solid #ccc', backgroundColor: 'white', color: '#333' }}>
                                        <option value="">-- Select Client --</option>
                                        {clients.map(c => (
                                            <option key={c.client_id} value={c.client_id}>{c.client_name}</option>
                                        ))}
                                    </select>
                                </div>
                                <div>
                                    <label style={{ display: 'block', marginBottom: '5px', color: '#555', fontSize: '14px' }}>Manager</label>
                                    <select name="manager_id" value={formData.manager_id} onChange={handleInputChange} required={!editingProject} disabled={isCurrentManager}
                                        style={{ width: '100%', padding: '10px', borderRadius: '6px', border: '1px solid #ccc', backgroundColor: 'white', color: '#333' }}>
                                        <option value="">-- Select Manager --</option>
                                        {managers.length > 0 ? managers.map(m => (
                                            <option key={m.id} value={m.id}>{m.first_name} {m.last_name}</option>
                                        )) : (
                                            /* If no managers, try showing all users for now fallback */
                                            <option disabled>No managers found</option>
                                        )}
                                    </select>
                                </div>
                            </div>

                            <div style={{ marginBottom: '15px' }}>
                                <label style={{ display: 'block', marginBottom: '5px', color: '#555', fontSize: '14px' }}>
                                    {editingProject ? 'Project Name' : 'Generated Project Name'}
                                </label>
                                <input
                                    type="text"
                                    name="name"
                                    value={formData.name}
                                    onChange={handleInputChange}
                                    required
                                    readOnly={!editingProject}
                                    placeholder={editingProject ? '' : 'Choose a client first'}
                                    style={{
                                        width: '100%',
                                        padding: '10px',
                                        borderRadius: '6px',
                                        border: '1px solid #ccc',
                                        color: '#000',
                                        backgroundColor: editingProject ? '#fff' : '#f8fafc',
                                    }}
                                />
                                {!editingProject && (
                                    <div style={{ marginTop: 6, fontSize: '12px', color: '#64748b' }}>
                                        The system creates one project and tags it with the client&apos;s active service branches automatically.
                                    </div>
                                )}
                            </div>

                            <div style={{ marginBottom: '15px' }}>
                                <label style={{ display: 'block', marginBottom: '5px', color: '#555', fontSize: '14px' }}>Description</label>
                                <textarea name="description" value={formData.description} onChange={handleInputChange}
                                    style={{ width: '100%', padding: '10px', borderRadius: '6px', border: '1px solid #ccc', minHeight: '80px', color: '#000', backgroundColor: '#fff' }} />
                            </div>

                            <div style={{ marginBottom: '15px' }}>
                                <label style={{ display: 'block', marginBottom: '5px', color: '#555', fontSize: '14px' }}>Due Date</label>
                                <input type="datetime-local" name="end_date" value={formData.end_date} onChange={handleInputChange} required
                                    min={defaultProjectDeadline()}
                                    style={{ width: '100%', padding: '10px', borderRadius: '6px', border: '1px solid #ccc', color: '#333', backgroundColor: 'white' }} />
                                <div style={{ marginTop: 6, fontSize: '12px', color: '#64748b' }}>
                                    {!editingProject ? 'Start date is recorded automatically when the project is created. ' : ''}
                                    Must be at least 7 days from today.
                                </div>
                            </div>


                            {/* Service / Scope Selection */}
                            {!editingProject && clientServices.length > 0 && (
                                <div style={{ marginBottom: '20px', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '15px', background: '#f8fafc' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                                        <div>
                                            <h3 style={{ marginTop: 0, marginBottom: '2px', fontSize: '14px', color: '#2d3748' }}>Project Scope</h3>
                                            <p style={{ margin: 0, fontSize: '12px', color: '#718096' }}>
                                                One project will be created, and each client service below will act as its service branch.
                                            </p>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => setShowAddTask(!showAddTask)}
                                            title="Add Task"
                                            aria-label="Add Task"
                                            style={{ background: 'none', border: 'none', color: '#1e3a8a', fontSize: '13px', fontWeight: 'bold', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px' }}
                                        >
                                            Add Task
                                        </button>
                                    </div>

                                    {/* Add Task Form */}
                                    {showAddTask && (
                                        <div style={{ marginBottom: '15px', padding: '10px', background: '#e0f2fe', borderRadius: '6px', border: '1px solid #bae6fd' }}>
                                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr auto', gap: '8px', alignItems: 'center' }}>
                                                <select
                                                    value={newTaskServiceId}
                                                    onChange={(e) => setNewTaskServiceId(e.target.value)}
                                                    style={{ padding: '6px', borderRadius: '4px', border: '1px solid #94a3b8', fontSize: '13px', color: '#000', backgroundColor: '#fff' }}
                                                >
                                                    <option value="">Select Service...</option>
                                                    {clientServices.map(s => (
                                                        <option key={s.service_id} value={s.service_id}>{s.service_name}</option>
                                                    ))}
                                                </select>
                                                <input
                                                    type="text"
                                                    placeholder="New Task Name"
                                                    value={newTaskName}
                                                    onChange={(e) => setNewTaskName(e.target.value)}
                                                    style={{ padding: '6px', borderRadius: '4px', border: '1px solid #94a3b8', fontSize: '13px', width: '100%', color: '#000', backgroundColor: '#fff' }}
                                                />
                                                <button
                                                    type="button"
                                                    onClick={handleAddTask}
                                                    disabled={!newTaskServiceId || !newTaskName}
                                                    title="Add and Keep Adding"
                                                    style={{
                                                        background: '#1e3a8a', color: 'white', border: 'none', borderRadius: '4px',
                                                        width: '30px', height: '30px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
                                                        opacity: (!newTaskServiceId || !newTaskName) ? 0.6 : 1
                                                    }}
                                                >
                                                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
                                                </button>
                                            </div>
                                        </div>
                                    )}

                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '15px', maxHeight: '200px', overflowY: 'auto' }}>
                                        {clientServices.map(s => (
                                            <div key={s.service_id}>
                                                <div style={{ fontWeight: 'bold', color: '#4a5568', marginBottom: '5px', fontSize: '14px' }}>{s.service_name}</div>
                                                <div style={{ paddingLeft: '15px' }}>
                                                    {s.checklists && s.checklists.length > 0 ? s.checklists.map((cl: any) => (
                                                        <div key={cl.checklist_id} style={{ display: 'flex', alignItems: 'center', marginBottom: '5px' }}>
                                                            <input
                                                                type="checkbox"
                                                                id={`task-${cl.checklist_id}`}
                                                                checked={selectedTasks.includes(cl.checklist_id)}
                                                                onChange={() => handleTaskToggle(cl.checklist_id)}
                                                                style={{ marginRight: '8px' }}
                                                            />
                                                            <label htmlFor={`task-${cl.checklist_id}`} style={{ fontSize: '13px', color: '#333' }}>{cl.task_name}</label>
                                                        </div>
                                                    )) : <div style={{ fontSize: '12px', color: '#a0aec0' }}>No tasks defined</div>}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {editingProject && (
                                <div style={{ marginBottom: '20px' }}>
                                    <label style={{ display: 'block', marginBottom: '5px', color: '#555', fontSize: '14px' }}>Status</label>
                                    <select name="status" value={formData.status} onChange={handleInputChange}
                                        style={{ width: '100%', padding: '10px', borderRadius: '6px', border: '1px solid #ccc', backgroundColor: 'white', color: '#333' }}>
                                        <option value="active">Active</option>
                                        <option value="completed">Completed</option>
                                        <option value="on_hold">On Hold</option>
                                        <option value="archived">Archived</option>
                                    </select>
                                </div>
                            )}

                            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '16px', alignItems: 'center' }}>
                                <button
                                    type="button"
                                    onClick={() => { setShowModal(false); resetForm(); }}
                                    style={{
                                        background: 'transparent',
                                        border: 'none',
                                        padding: 0,
                                        cursor: 'pointer',
                                        color: '#64748b',
                                        fontWeight: 600,
                                        fontSize: 14
                                    }}
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    title={editingProject ? 'Update Project' : 'Create Project'}
                                    aria-label={editingProject ? 'Update Project' : 'Create Project'}
                                    style={{
                                        background: 'transparent',
                                        border: 'none',
                                        padding: 0,
                                        cursor: 'pointer',
                                        color: '#2563eb',
                                        fontWeight: 600,
                                        fontSize: 14
                                    }}
                                >
                                    {editingProject ? 'Update' : 'Save'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div >
            )
            }

            {/* Delete/Archive Confirmation Modal */}
            {showDeleteConfirm && projectToDelete && (
                <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1001 }}>
                    <div style={{ background: 'white', padding: '30px', borderRadius: '12px', width: '400px', maxWidth: '90%', textAlign: 'center' }}>
                        <h3 style={{ margin: '0 0 10px 0', color: '#333' }}>Archive Project?</h3>
                        <p style={{ margin: '0 0 20px 0', color: '#666' }}>
                            Are you sure you want to archive <strong>{projectToDelete.name}</strong>? This will hide it from active lists.
                        </p>
                        <div style={{ display: 'flex', justifyContent: 'center', gap: '10px' }}>
                            <button onClick={() => { setShowDeleteConfirm(false); setProjectToDelete(null); }} style={{ padding: '10px 20px', background: 'transparent', border: '1px solid #ccc', borderRadius: '6px', cursor: 'pointer', color: '#666' }}>Cancel</button>
                            <button onClick={handleDeleteConfirm} title="Archive" aria-label="Archive project" style={{ padding: '10px 20px', background: '#dc2626', border: 'none', borderRadius: '6px', cursor: 'pointer', color: 'white', fontWeight: 'bold', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                                <CrudActionIcon action="archive" />
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Start Project Modal */}
            {startModal && (
                <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100 }}>
                    <div style={{ background: '#fff', borderRadius: '12px', width: '440px', maxWidth: '95%', overflow: 'hidden', boxShadow: '0 20px 60px rgba(0,0,0,0.25)' }}>
                        {/* Header */}
                        <div style={{ background: '#7c3aed', padding: '20px 24px', color: '#fff' }}>
                            <div style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', opacity: 0.8, marginBottom: '6px' }}>Start Project</div>
                            <div style={{ fontSize: '18px', fontWeight: 800, lineHeight: 1.2 }}>{startModal.project.name}</div>
                            {startModal.project.client_name && (
                                <div style={{ fontSize: '13px', opacity: 0.85, marginTop: '4px' }}>Client: {startModal.project.client_name}</div>
                            )}
                        </div>

                        {/* Body */}
                        <div style={{ padding: '24px' }}>
                            <p style={{ margin: '0 0 18px 0', fontSize: '13px', color: '#374151', lineHeight: 1.6 }}>
                                Assign a manager then click <strong>Start</strong> to activate this project. Once started it cannot be set back to pending.
                            </p>

                            <label style={{ display: 'block', marginBottom: '6px', fontSize: '12px', fontWeight: 700, color: '#374151', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                Assign Manager <span style={{ color: '#dc2626' }}>*</span>
                            </label>
                            <select
                                value={startModal.managerId}
                                onChange={(e) => setStartModal((prev) => prev ? { ...prev, managerId: e.target.value } : prev)}
                                style={{ width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '14px', color: '#111827', background: '#fff', marginBottom: '20px' }}
                            >
                                <option value="">-- Select Manager --</option>
                                {managers.map((m: any) => (
                                    <option key={m.id} value={String(m.id)}>{m.first_name} {m.last_name}</option>
                                ))}
                            </select>

                            {/* Contract signed toggle */}
                            <label style={{ display: 'block', marginBottom: '6px', fontSize: '12px', fontWeight: 700, color: '#374151', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                Contract Status
                            </label>
                            <div style={{ display: 'flex', gap: 8, marginBottom: '20px' }}>
                                <button
                                    type="button"
                                    onClick={() => setStartModal((prev) => prev ? { ...prev, contractSigned: true } : prev)}
                                    style={{
                                        flex: 1, padding: '10px 0', borderRadius: '8px', border: `2px solid ${startModal.contractSigned ? '#16a34a' : '#d1d5db'}`,
                                        background: startModal.contractSigned ? '#f0fdf4' : '#fff', color: startModal.contractSigned ? '#15803d' : '#374151',
                                        cursor: 'pointer', fontSize: '13px', fontWeight: 700, transition: 'all 0.15s'
                                    }}
                                >✓ Contract Signed</button>
                                <button
                                    type="button"
                                    onClick={() => setStartModal((prev) => prev ? { ...prev, contractSigned: false } : prev)}
                                    style={{
                                        flex: 1, padding: '10px 0', borderRadius: '8px', border: `2px solid ${!startModal.contractSigned ? '#dc2626' : '#d1d5db'}`,
                                        background: !startModal.contractSigned ? '#fef2f2' : '#fff', color: !startModal.contractSigned ? '#dc2626' : '#374151',
                                        cursor: 'pointer', fontSize: '13px', fontWeight: 700, transition: 'all 0.15s'
                                    }}
                                >✗ Not Signed</button>
                            </div>

                            <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
                                <button
                                    onClick={() => setStartModal(null)}
                                    disabled={isStarting}
                                    style={{ padding: '9px 18px', background: 'transparent', border: '1px solid #d1d5db', borderRadius: '6px', cursor: 'pointer', color: '#374151', fontSize: '13px' }}
                                >
                                    Cancel
                                </button>
                                <button
                                    onClick={() => void handleStartProject()}
                                    disabled={isStarting || !startModal.managerId}
                                    style={{ padding: '9px 22px', background: !startModal.managerId || isStarting ? '#a78bfa' : '#7c3aed', color: '#fff', border: 'none', borderRadius: '6px', cursor: !startModal.managerId || isStarting ? 'not-allowed' : 'pointer', fontSize: '13px', fontWeight: 700 }}
                                >
                                    {isStarting ? 'Starting…' : '▶ Start Project'}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
            {/* Client Choice Dialog */}
            {showClientChoice && (
                <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1200 }}>
                    <div style={{ background: '#fff', borderRadius: '12px', width: '400px', maxWidth: '92%', overflow: 'hidden', boxShadow: '0 20px 60px rgba(0,0,0,0.25)' }}>
                        <div style={{ background: '#1e3a8a', padding: '18px 22px', color: '#fff' }}>
                            <div style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', opacity: 0.8, marginBottom: '4px' }}>Add Client</div>
                            <div style={{ fontSize: '17px', fontWeight: 800 }}>How would you like to proceed?</div>
                        </div>
                        <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                            <button
                                type="button"
                                onClick={() => {
                                    setShowClientChoice(false);
                                    // Scroll project form to client dropdown
                                }}
                                style={{
                                    padding: '14px 20px', border: '2px solid #1e3a8a', borderRadius: '10px',
                                    background: '#eff6ff', color: '#1e3a8a', cursor: 'pointer',
                                    fontSize: '14px', fontWeight: 700, textAlign: 'left',
                                    display: 'flex', flexDirection: 'column', gap: '4px'
                                }}
                            >
                                <span>✔ Existing Client</span>
                                <span style={{ fontSize: '12px', fontWeight: 400, color: '#475569' }}>
                                    Pick an existing client from the dropdown in the project form.
                                </span>
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setShowClientChoice(false);
                                    setShowModal(false);
                                    router.push('/clients?action=add&returnTo=/projects');
                                }}
                                style={{
                                    padding: '14px 20px', border: '2px solid #16a34a', borderRadius: '10px',
                                    background: '#f0fdf4', color: '#15803d', cursor: 'pointer',
                                    fontSize: '14px', fontWeight: 700, textAlign: 'left',
                                    display: 'flex', flexDirection: 'column', gap: '4px'
                                }}
                            >
                                <span>+ New Client</span>
                                <span style={{ fontSize: '12px', fontWeight: 400, color: '#475569' }}>
                                    Go to Client Management to create a new client, then return here.
                                </span>
                            </button>
                        </div>
                        <div style={{ padding: '0 22px 18px', display: 'flex', justifyContent: 'flex-end' }}>
                            <button
                                type="button"
                                onClick={() => setShowClientChoice(false)}
                                style={{ background: 'transparent', border: 'none', color: '#64748b', fontSize: '13px', cursor: 'pointer', fontWeight: 600 }}
                            >
                                Cancel
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* New Client Sub-Modal (inline creation) */}
            {showNewClientSubModal && (
                <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1300, padding: '20px' }}>
                    <div style={{ background: '#fff', borderRadius: '12px', width: '640px', maxWidth: '100%', maxHeight: '90vh', overflowY: 'auto', boxShadow: '0 20px 60px rgba(0,0,0,0.25)' }}>
                        {/* Header */}
                        <div style={{ background: '#15803d', padding: '18px 22px', color: '#fff' }}>
                            <div style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', opacity: 0.8, marginBottom: '4px' }}>New Client</div>
                            <div style={{ fontSize: '17px', fontWeight: 800 }}>Create Client &amp; Auto-Select</div>
                        </div>

                        <div style={{ padding: '22px' }}>
                            {newClientError && (
                                <div style={{ marginBottom: '14px', padding: '10px 14px', background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: '8px', color: '#b91c1c', fontSize: '13px' }}>
                                    {newClientError}
                                </div>
                            )}

                            {/* Company Name */}
                            <div style={{ marginBottom: '14px' }}>
                                <label style={{ display: 'block', marginBottom: '5px', color: '#374151', fontSize: '13px', fontWeight: 600 }}>
                                    Company Name <span style={{ color: '#dc2626' }}>*</span>
                                </label>
                                <input
                                    type="text"
                                    name="client_name"
                                    value={newClientFormData.client_name}
                                    onChange={handleNewClientInputChange}
                                    placeholder="e.g. Acme Corp"
                                    style={{ width: '100%', padding: '9px 12px', borderRadius: '6px', border: '1px solid #d1d5db', fontSize: '13px', color: '#111827', background: '#fff' }}
                                />
                            </div>

                            {/* Company Email + Phone */}
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '14px' }}>
                                <div>
                                    <label style={{ display: 'block', marginBottom: '5px', color: '#374151', fontSize: '13px', fontWeight: 600 }}>Company Email</label>
                                    <input
                                        type="email"
                                        name="company_email"
                                        value={newClientFormData.company_email}
                                        onChange={handleNewClientInputChange}
                                        placeholder="company@example.com"
                                        style={{ width: '100%', padding: '9px 12px', borderRadius: '6px', border: '1px solid #d1d5db', fontSize: '13px', color: '#111827', background: '#fff' }}
                                    />
                                </div>
                                <div>
                                    <label style={{ display: 'block', marginBottom: '5px', color: '#374151', fontSize: '13px', fontWeight: 600 }}>Company Phone</label>
                                    <input
                                        type="tel"
                                        name="company_phone"
                                        value={newClientFormData.company_phone}
                                        onChange={handleNewClientInputChange}
                                        inputMode="tel"
                                        maxLength={13}
                                        placeholder="+639123456789"
                                        style={{ width: '100%', padding: '9px 12px', borderRadius: '6px', border: '1px solid #d1d5db', fontSize: '13px', color: '#111827', background: '#fff' }}
                                    />
                                </div>
                            </div>

                            {/* Contact Person */}
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '14px' }}>
                                <div>
                                    <label style={{ display: 'block', marginBottom: '5px', color: '#374151', fontSize: '13px', fontWeight: 600 }}>Contact First Name</label>
                                    <input
                                        type="text"
                                        name="contact_first_name"
                                        value={newClientFormData.contact_first_name}
                                        onChange={handleNewClientInputChange}
                                        placeholder="First Name"
                                        style={{ width: '100%', padding: '9px 12px', borderRadius: '6px', border: '1px solid #d1d5db', fontSize: '13px', color: '#111827', background: '#fff' }}
                                    />
                                </div>
                                <div>
                                    <label style={{ display: 'block', marginBottom: '5px', color: '#374151', fontSize: '13px', fontWeight: 600 }}>Contact Last Name</label>
                                    <input
                                        type="text"
                                        name="contact_last_name"
                                        value={newClientFormData.contact_last_name}
                                        onChange={handleNewClientInputChange}
                                        placeholder="Last Name"
                                        style={{ width: '100%', padding: '9px 12px', borderRadius: '6px', border: '1px solid #d1d5db', fontSize: '13px', color: '#111827', background: '#fff' }}
                                    />
                                </div>
                            </div>

                            {/* Contact Email + Phone */}
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '14px' }}>
                                <div>
                                    <label style={{ display: 'block', marginBottom: '5px', color: '#374151', fontSize: '13px', fontWeight: 600 }}>Contact Email</label>
                                    <input
                                        type="email"
                                        name="email"
                                        value={newClientFormData.email}
                                        onChange={handleNewClientInputChange}
                                        placeholder="contact@example.com"
                                        style={{ width: '100%', padding: '9px 12px', borderRadius: '6px', border: '1px solid #d1d5db', fontSize: '13px', color: '#111827', background: '#fff' }}
                                    />
                                </div>
                                <div>
                                    <label style={{ display: 'block', marginBottom: '5px', color: '#374151', fontSize: '13px', fontWeight: 600 }}>Contact Phone</label>
                                    <input
                                        type="tel"
                                        name="phone"
                                        value={newClientFormData.phone}
                                        onChange={handleNewClientInputChange}
                                        inputMode="tel"
                                        maxLength={13}
                                        placeholder="+639123456789"
                                        style={{ width: '100%', padding: '9px 12px', borderRadius: '6px', border: '1px solid #d1d5db', fontSize: '13px', color: '#111827', background: '#fff' }}
                                    />
                                </div>
                            </div>

                            {/* Address */}
                            <div style={{ marginBottom: '14px' }}>
                                <label style={{ display: 'block', marginBottom: '5px', color: '#374151', fontSize: '13px', fontWeight: 600 }}>Address</label>
                                <textarea
                                    name="address"
                                    value={newClientFormData.address}
                                    onChange={handleNewClientInputChange}
                                    placeholder="Full address"
                                    style={{ width: '100%', padding: '9px 12px', borderRadius: '6px', border: '1px solid #d1d5db', fontSize: '13px', color: '#111827', background: '#fff', minHeight: '70px', resize: 'vertical' }}
                                />
                            </div>

                            {/* Services */}
                            <div style={{ marginBottom: '18px', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '14px', background: '#f8fafc' }}>
                                <div style={{ fontSize: '13px', fontWeight: 700, color: '#374151', marginBottom: '10px' }}>
                                    Services <span style={{ color: '#dc2626' }}>*</span>
                                    <span style={{ fontSize: '12px', fontWeight: 400, color: '#64748b', marginLeft: 8 }}>Select at least one</span>
                                </div>
                                {newClientAvailableServices.length === 0 ? (
                                    <p style={{ margin: 0, color: '#94a3b8', fontSize: '13px' }}>Loading services…</p>
                                ) : (
                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: '8px' }}>
                                        {newClientAvailableServices.map((s: any) => {
                                            const sid = Number(s.service_id);
                                            const checked = newClientFormData.service_ids.map(Number).includes(sid);
                                            return (
                                                <label
                                                    key={sid}
                                                    style={{
                                                        display: 'flex', alignItems: 'center', gap: '8px',
                                                        padding: '8px 10px', borderRadius: '6px',
                                                        border: checked ? '1px solid #1e3a8a' : '1px solid #cbd5e1',
                                                        background: checked ? '#eff6ff' : '#fff',
                                                        cursor: 'pointer', fontSize: '13px', color: checked ? '#1e3a8a' : '#374151', fontWeight: checked ? 600 : 400
                                                    }}
                                                >
                                                    <input
                                                        type="checkbox"
                                                        checked={checked}
                                                        onChange={(e) => handleNewClientServiceToggle(sid, e.target.checked)}
                                                        style={{ margin: 0 }}
                                                    />
                                                    {s.service_name}
                                                </label>
                                            );
                                        })}
                                    </div>
                                )}

                                {/* Checklist items for each selected service */}
                                {newClientFormData.service_ids.length > 0 && (() => {
                                    const selectedServices = newClientAvailableServices.filter(
                                        (s: any) => newClientFormData.service_ids.map(Number).includes(Number(s.service_id))
                                    );
                                    const servicesWithChecklists = selectedServices.filter(
                                        (s: any) => Array.isArray(s.checklists) && s.checklists.length > 0
                                    );
                                    if (servicesWithChecklists.length === 0) return null;
                                    return (
                                        <div style={{ marginTop: '14px', borderTop: '1px solid #e2e8f0', paddingTop: '12px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                                            <div style={{ fontSize: '12px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                                                Tasks / Checklist Items
                                            </div>
                                            {servicesWithChecklists.map((s: any) => {
                                                const sid = Number(s.service_id);
                                                const selectedIds = newClientServiceChecklist[sid] ?? [];
                                                return (
                                                    <div key={sid}>
                                                        <div style={{ fontSize: '12px', fontWeight: 700, color: '#1e3a8a', marginBottom: '6px' }}>
                                                            {s.service_name}
                                                        </div>
                                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: '6px' }}>
                                                            {s.checklists.map((cl: any) => {
                                                                const clId = Number(cl.checklist_id);
                                                                const clChecked = selectedIds.includes(clId);
                                                                return (
                                                                    <label
                                                                        key={clId}
                                                                        style={{
                                                                            display: 'flex', alignItems: 'center', gap: '7px',
                                                                            padding: '6px 10px', borderRadius: '6px',
                                                                            border: clChecked ? '1px solid #1d4ed8' : '1px solid #cbd5e1',
                                                                            background: clChecked ? '#eff6ff' : '#fff',
                                                                            cursor: 'pointer', fontSize: '12px',
                                                                            color: clChecked ? '#1e40af' : '#374151',
                                                                            fontWeight: clChecked ? 600 : 400,
                                                                        }}
                                                                    >
                                                                        <input
                                                                            type="checkbox"
                                                                            checked={clChecked}
                                                                            onChange={(e) => handleNewClientChecklistToggle(sid, clId, e.target.checked)}
                                                                            style={{ margin: 0, accentColor: '#1e3a8a' }}
                                                                        />
                                                                        {cl.task_name}
                                                                    </label>
                                                                );
                                                            })}
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    );
                                })()}
                            </div>

                            {/* Footer buttons */}
                            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                                <button
                                    type="button"
                                    onClick={() => setShowNewClientSubModal(false)}
                                    disabled={isCreatingClient}
                                    style={{ padding: '9px 18px', background: 'transparent', border: '1px solid #d1d5db', borderRadius: '6px', cursor: 'pointer', color: '#374151', fontSize: '13px' }}
                                >
                                    Back
                                </button>
                                <button
                                    type="button"
                                    onClick={() => void handleCreateNewClientInline()}
                                    disabled={isCreatingClient}
                                    style={{
                                        padding: '9px 22px',
                                        background: isCreatingClient ? '#86efac' : '#15803d',
                                        color: '#fff', border: 'none', borderRadius: '6px',
                                        cursor: isCreatingClient ? 'not-allowed' : 'pointer',
                                        fontSize: '13px', fontWeight: 700
                                    }}
                                >
                                    {isCreatingClient ? 'Creating…' : 'Create & Select'}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </Layout >
    );
}
