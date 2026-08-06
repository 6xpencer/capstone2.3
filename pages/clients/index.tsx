import { useState, useEffect } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import Layout from '../../components/Layout';
import Pagination from '../../components/Pagination';
import CrudActionIcon from '../../components/CrudActionIcon';
import FloatingListPanel from '../../components/FloatingListPanel';
import EditedBadge from '../../components/EditedBadge';
import { useEditedIndicator } from '../../components/useEditedIndicator';
import { confirmAction, notifyError, notifySuccess } from '@/utils/notify';
import { getApiBaseUrl } from '@/utils/network';
import { useLiveSync } from '@/utils/liveSync';
import {
    DEFAULT_PHONE_COUNTRY_CODE,
    getPhoneInputDefault,
    isPhoneDraftEmpty,
    normalizeInternationalPhoneNumber,
    sanitizeInternationalPhoneDraft,
    sanitizePhoneWithPrefix,
} from '@/utils/phone';

type ServiceChecklistItem = {
    checklist_id: number;
    task_name: string;
    description?: string | null;
    is_deleted?: number | boolean;
};

type AvailableService = {
    service_id: number;
    service_name: string;
    description?: string | null;
    checklists?: ServiceChecklistItem[];
    selected_checklist_ids?: number[] | null;
};

type ManagerOption = {
    id: number | string;
    first_name?: string | null;
    last_name?: string | null;
    status?: string | null;
};

type ClientServiceAssignment = AvailableService;
type ClientAdditionalContact = {
    first_name: string;
    last_name: string;
    email: string;
    phone: string;
};

type ProjectPromptClient = {
    client_id: number;
    client_name: string;
    manager_id: string;
    end_date: string;
    custom_tasks: number[];
    contract_sent?: boolean;
    pending_agreement?: boolean;
    contract_note?: string;
};

const createEmptyAdditionalContact = (): ClientAdditionalContact => ({
    first_name: '',
    last_name: '',
    email: '',
    phone: DEFAULT_PHONE_COUNTRY_CODE
});

const normalizeClientContactText = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim();

const formatClientContactName = (contact: ClientAdditionalContact) => (
    [contact.first_name, contact.last_name].map(normalizeClientContactText).filter(Boolean).join(' ').trim()
);

const parseClientAdditionalContacts = (raw: unknown): ClientAdditionalContact[] => {
    let source = raw;

    if (!source) return [];

    if (typeof source === 'string') {
        const trimmed = source.trim();
        if (!trimmed) return [];

        try {
            source = JSON.parse(trimmed);
        } catch {
            return [];
        }
    }

    if (source && typeof source === 'object' && !Array.isArray(source)) {
        const sourceObject = source as any;
        if (Array.isArray(sourceObject.additional_contacts)) {
            source = sourceObject.additional_contacts;
        } else if (Array.isArray(sourceObject.additional)) {
            source = sourceObject.additional;
        } else if (Array.isArray(sourceObject.contacts)) {
            source = sourceObject.contacts;
        } else {
            source = [];
        }
    }

    if (!Array.isArray(source)) return [];

    return source
        .map((contact: any) => ({
            first_name: normalizeClientContactText(contact?.first_name ?? contact?.firstName ?? ''),
            last_name: normalizeClientContactText(contact?.last_name ?? contact?.lastName ?? ''),
            email: String(contact?.email ?? '').trim(),
            phone: String(contact?.phone ?? contact?.contact_number ?? contact?.contactNumber ?? '').trim()
        }))
        .filter((contact) => contact.first_name || contact.last_name || contact.email || contact.phone);
};

function toDateTimeLocalValue(value: Date) {
    const local = new Date(value.getTime() - value.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 16);
}

function getDefaultProjectDueDateValue() {
    const nextWeek = new Date();
    nextWeek.setDate(nextWeek.getDate() + 7);
    nextWeek.setHours(17, 0, 0, 0);
    return toDateTimeLocalValue(nextWeek);
}

function resolveDefaultManagerId(source: ManagerOption[], user: any) {
    const activeManagers = Array.isArray(source)
        ? source.filter((manager) => String(manager?.status || 'active') !== 'inactive')
        : [];
    const currentUserId = String(user?.id || '');
    const currentUserRole = String(user?.role || '').trim().toLowerCase();

    if (currentUserRole === 'manager') {
        const currentManager = activeManagers.find((manager) => String(manager?.id) === currentUserId);
        if (currentManager) {
            return String(currentManager.id);
        }
    }

    if (activeManagers.length === 1) {
        return String(activeManagers[0].id);
    }

    return '';
}

export default function Clients() {
    const router = useRouter();
    const API_BASE = getApiBaseUrl();
    const ITEMS_PER_PAGE = 10;
    const [user, setUser] = useState<any>(null);
    const [clients, setClients] = useState<any[]>([]);
    const { editedItems, markEdited } = useEditedIndicator();
    const [availableServices, setAvailableServices] = useState<AvailableService[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [showArchiveView, setShowArchiveView] = useState(false);
    const [currentPage, setCurrentPage] = useState(1);

    // Filters
    const [filterService, setFilterService] = useState('');       // service_id string or ''
    const [filterProjects, setFilterProjects] = useState('');     // '' | 'has' | 'none'
    const [filterClientStatus, setFilterClientStatus] = useState(''); // '' | 'active' | 'inactive'
    const [filterRegFrom, setFilterRegFrom] = useState('');       // YYYY-MM-DD
    const [filterRegTo, setFilterRegTo] = useState('');           // YYYY-MM-DD
    const [showFilters, setShowFilters] = useState(false);

    // Modals
    const [showModal, setShowModal] = useState(false);
    const [editingClient, setEditingClient] = useState<any>(null);
    const [viewClient, setViewClient] = useState<any>(null);
    const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
    const [showArchiveAllConfirm, setShowArchiveAllConfirm] = useState(false);
    const [clientToDelete, setClientToDelete] = useState<any>(null);
    const [projectPromptClient, setProjectPromptClient] = useState<ProjectPromptClient | null>(null);
    const [managers, setManagers] = useState<ManagerOption[]>([]);
    const [isCreatingProject, setIsCreatingProject] = useState(false);
    // Contract modal after client creation
    const [contractModal, setContractModal] = useState<{ contractId: number; title: string; body: string; clientName: string } | null>(null);
    const [contractEditMode, setContractEditMode] = useState(false);
    const [contractDraftTitle, setContractDraftTitle] = useState('');
    const [contractDraftBody, setContractDraftBody] = useState('');
    const [isSavingContract, setIsSavingContract] = useState(false);
    const [collapsedViewServiceChecklistIds, setCollapsedViewServiceChecklistIds] = useState<number[]>([]);
    const [activeViewChecklistServiceId, setActiveViewChecklistServiceId] = useState<number | null>(null);
    const [selectedClientForProjects, setSelectedClientForProjects] = useState<any>(null);
    const [clientProjects, setClientProjects] = useState<any[]>([]);
    const [isLoadingProjects, setIsLoadingProjects] = useState(false);
    const [isArchivingAll, setIsArchivingAll] = useState(false);

    // Form Data
    const [formData, setFormData] = useState({
        client_name: '',
        contact_first_name: '',
        contact_last_name: '',
        company_email: '',
        company_phone: DEFAULT_PHONE_COUNTRY_CODE,
        email: '',
        phone: DEFAULT_PHONE_COUNTRY_CODE,
        additional_contacts: [] as ClientAdditionalContact[],
        address: '',
        service_ids: [] as number[]
    });
    const [checklistDraftByService, setChecklistDraftByService] = useState<Record<number, { task_name: string; description: string }>>({});
    const [collapsedServiceChecklistIds, setCollapsedServiceChecklistIds] = useState<number[]>([]);
    const [activeChecklistServiceId, setActiveChecklistServiceId] = useState<number | null>(null);
    const [selectedChecklistItems, setSelectedChecklistItems] = useState<Record<number, number[]>>({});  // serviceId -> [checklistIds]
    // On edit, services stay locked until the user clicks Edit Services.
    const [servicesEditable, setServicesEditable] = useState(true);
    // Modal active tab: 'basic' | 'contact' | 'services'
    const [modalTab, setModalTab] = useState<'basic' | 'contact' | 'services'>('basic');

    const [error, setError] = useState('');
    const [success, setSuccess] = useState('');


    // Live-sync: silently refresh client data in background.
    useLiveSync(async () => {
        if (!user) return;
        await Promise.all([fetchClients(), fetchAvailableServices(), fetchManagers()]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    });

    useEffect(() => {
        checkSession();
    }, []);

    // Auto-open add modal when ?action=add is in URL
    useEffect(() => {
        if (!router.isReady) return;

        const action = router.query.action;
        if (action === 'add') {
            openAddModal();
            // Clean up the URL (keep returnTo in state via sessionStorage, not URL)
            const returnTo = String(router.query.returnTo || '').trim();
            if (returnTo) {
                try { sessionStorage.setItem('clientFormReturnTo', returnTo); } catch { /* ignore */ }
            }
            router.replace('/clients', undefined, { shallow: true });
        }
    }, [router.isReady, router.query.action]);

    // Auto-open edit modal when ?edit=<client_id> is in URL
    useEffect(() => {
        if (!router.isReady || clients.length === 0) return;

        const editClientId = router.query.edit;
        if (editClientId) {
            const clientToEdit = clients.find(c => String(c.client_id) === String(editClientId));
            if (clientToEdit) {
                openEditModal(clientToEdit);
                // Clean up the URL without the edit parameter
                router.replace('/clients', undefined, { shallow: true });
            }
        }
    }, [router.isReady, router.query.edit, clients]);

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

    const projectPromptClientId = Number(projectPromptClient?.client_id || 0);
    const projectPromptManagerId = String(projectPromptClient?.manager_id || '');
    const currentUserId = Number(user?.id || 0);
    const currentUserRole = String(user?.role || '');

    useEffect(() => {
        if (!projectPromptClientId || projectPromptManagerId) return;

        const defaultManagerId = resolveDefaultManagerId(managers, { id: currentUserId, role: currentUserRole });
        if (!defaultManagerId) return;

        setProjectPromptClient((prev) => (
            prev ? { ...prev, manager_id: defaultManagerId } : prev
        ));
    }, [currentUserId, currentUserRole, managers, projectPromptClientId, projectPromptManagerId]);

    const checkSession = async () => {
        try {
            const res = await fetch(`${API_BASE}/auth.php`, { credentials: 'include' });
            const data = await res.json();
            if (data.success) {
                setUser(data.data);
                await Promise.all([fetchClients(), fetchAvailableServices(), fetchManagers()]);
            } else {
                router.push('/');
            }
        } catch {
            router.push('/');
        } finally {
            setLoading(false);
        }
    };

    const fetchClients = async () => {
        try {
            const res = await fetch(`${API_BASE}/clients.php`, { credentials: 'include' });
            const data = await res.json();
            if (data.success) setClients(data.data);
        } catch (err) { console.error('Failed to fetch clients'); }
    };

    const fetchAvailableServices = async () => {
        try {
            const res = await fetch(`${API_BASE}/services.php?checklists=1`, { credentials: 'include' });
            const data = await res.json();
            if (data.success) {
                const activeServices = (Array.isArray(data.data) ? data.data : [])
                    .filter((s: AvailableService) => {
                        const desc = String(s.description ?? '').trim().toUpperCase();
                        return !desc.startsWith('[ARCHIVED]');
                    })
                    .map((s: AvailableService) => ({
                        ...s,
                        // PHP/mysqli often returns numeric IDs as strings; normalize so edit selection matches.
                        service_id: Number(s.service_id),
                        checklists: Array.isArray(s.checklists)
                            ? s.checklists
                                .filter((cl: ServiceChecklistItem) => Number(cl?.is_deleted || 0) !== 1)
                                .map((cl: ServiceChecklistItem) => ({
                                    ...cl,
                                    checklist_id: Number(cl.checklist_id)
                                }))
                            : []
                    }))
                    .filter((s: AvailableService) => Number.isFinite(s.service_id) && s.service_id > 0);
                setAvailableServices(activeServices);
            }
        } catch (err) { console.error('Failed to fetch services'); }
    };

    const fetchManagers = async () => {
        try {
            const res = await fetch(`${API_BASE}/users.php?role=manager&status=active`, { credentials: 'include' });
            const data = await res.json();
            if (data.success) setManagers(Array.isArray(data.data) ? data.data : []);
        } catch { console.error('Failed to fetch managers'); }
    };

    const handleInputChange = (e: any) => {
        const { name, value } = e.target;
        setFormData({
            ...formData,
            [name]: (name === 'phone' || name === 'company_phone')
                ? sanitizePhoneWithPrefix(value)
                : value
        });
    };

    const addAdditionalContact = () => {
        setFormData((prev) => ({
            ...prev,
            additional_contacts: [...prev.additional_contacts, createEmptyAdditionalContact()]
        }));
    };

    const updateAdditionalContact = (index: number, field: keyof ClientAdditionalContact, value: string) => {
        setFormData((prev) => ({
            ...prev,
            additional_contacts: prev.additional_contacts.map((contact, i) => (
                i === index
                    ? { ...contact, [field]: field === 'phone' ? sanitizePhoneWithPrefix(value) : value }
                    : contact
            ))
        }));
    };

    const removeAdditionalContact = (index: number) => {
        setFormData((prev) => ({
            ...prev,
            additional_contacts: prev.additional_contacts.filter((_, i) => i !== index)
        }));
    };

    const splitContactPerson = (value: string) => {
        const normalized = String(value || '').trim().replace(/\s+/g, ' ');
        if (!normalized) {
            return { first: '', last: '' };
        }

        const parts = normalized.split(' ');
        return {
            first: parts[0] || '',
            last: parts.slice(1).join(' ')
        };
    };

    const resetForm = () => {
        setFormData({
            client_name: '',
            contact_first_name: '',
            contact_last_name: '',
            company_email: '',
            company_phone: DEFAULT_PHONE_COUNTRY_CODE,
            email: '',
            phone: DEFAULT_PHONE_COUNTRY_CODE,
            additional_contacts: [],
            address: '',
            service_ids: []
        });
        setChecklistDraftByService({});
        setCollapsedServiceChecklistIds([]);
        setSelectedChecklistItems({});
        setActiveChecklistServiceId(null);
        setServicesEditable(true);
        setEditingClient(null);
        setError('');
        setSuccess('');
    };


    const handleServiceSelectionChange = (serviceId: number, checked: boolean) => {
        const normalizedServiceId = Number(serviceId);
        const nextServiceIds = checked
            ? Array.from(new Set([...formData.service_ids.map(Number), normalizedServiceId]))
            : formData.service_ids.map(Number).filter(id => id !== normalizedServiceId);

        setFormData(prev => ({
            ...prev,
            service_ids: nextServiceIds
        }));

        if (checked) {
            setActiveChecklistServiceId(prev => prev ?? normalizedServiceId);
        } else {
            setActiveChecklistServiceId(prev =>
                Number(prev) === normalizedServiceId
                    ? (nextServiceIds.length > 0 ? nextServiceIds[0] : null)
                    : prev
            );
        }

        if (!checked) {
            setChecklistDraftByService(prev => {
                const next = { ...prev };
                delete next[normalizedServiceId];
                return next;
            });
            setCollapsedServiceChecklistIds(prev => prev.filter(id => Number(id) !== normalizedServiceId));
            setSelectedChecklistItems(prev => {
                const next = { ...prev };
                delete next[normalizedServiceId];
                return next;
            });
        } else {
            setCollapsedServiceChecklistIds(prev => prev.filter(id => Number(id) !== normalizedServiceId));
        }
    };

    const updateChecklistDraft = (serviceId: number, field: 'task_name' | 'description', value: string) => {
        setChecklistDraftByService(prev => ({
            ...prev,
            [serviceId]: {
                task_name: prev[serviceId]?.task_name ?? '',
                description: prev[serviceId]?.description ?? '',
                [field]: value
            }
        }));
    };

    const handleAddChecklistTask = async (serviceId: number) => {
        const draft = checklistDraftByService[serviceId] || { task_name: '', description: '' };
        const task_name = String(draft.task_name || '').trim();
        const description = String(draft.description || '').trim();

        if (!task_name) {
            setError('Task name is required to add a checklist item.');
            return;
        }

        setError('');
        setSuccess('');

        try {
            const res = await fetch(`${API_BASE}/services.php?type=checklist`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ service_id: serviceId, task_name, description, is_required: 1 })
            });
            const data = await res.json();

            if (data.success) {
                setChecklistDraftByService(prev => ({
                    ...prev,
                    [serviceId]: { task_name: '', description: '' }
                }));
                setSuccess('Checklist item added and saved permanently.');
                await fetchAvailableServices();
            } else {
                setError(data.message || 'Failed to add checklist item.');
            }
        } catch (err) {
            setError('An error occurred while adding checklist item.');
        }
    };

    const toggleServiceChecklistCollapse = (serviceId: number) => {
        setCollapsedServiceChecklistIds(prev =>
            prev.includes(serviceId)
                ? prev.filter(id => id !== serviceId)
                : [...prev, serviceId]
        );
    };

    const toggleChecklistItem = (serviceId: number, checklistId: number) => {
        setSelectedChecklistItems(prev => {
            const current = prev[serviceId] || [];
            const isSelected = current.includes(checklistId);

            return {
                ...prev,
                [serviceId]: isSelected
                    ? current.filter(id => id !== checklistId)
                    : [...current, checklistId]
            };
        });
    };

    const isChecklistItemSelected = (serviceId: number, checklistId: number): boolean => {
        return (selectedChecklistItems[serviceId] || []).includes(checklistId);
    };

    const handleRemoveChecklistTask = async (checklistId: number, taskName: string) => {
        const confirmed = typeof window === 'undefined'
            ? true
            : await confirmAction({
                title: 'Remove checklist task?',
                text: `Remove checklist task "${taskName}"?`,
                confirmButtonText: 'Remove',
                icon: 'warning',
                danger: true,
            });
        if (!confirmed) return;

        setError('');
        setSuccess('');

        try {
            const res = await fetch(`${API_BASE}/services.php?type=checklist&id=${checklistId}`, {
                method: 'DELETE',
                credentials: 'include'
            });
            const data = await res.json();
            if (data.success) {
                setSuccess('Checklist item removed successfully.');
                await fetchAvailableServices();
            } else {
                setError(data.message || 'Failed to remove checklist item.');
            }
        } catch (err) {
            setError('An error occurred while removing checklist item.');
        }
    };

    const openAddModal = () => {
        resetForm();
        setServicesEditable(true);
        setModalTab('basic');
        setShowModal(true);
    };

    const openEditModal = async (c: any) => {
        let client = c;
        const clientId = Number(c?.client_id || 0);

        // Fetch the current assignment rows instead of relying only on the list snapshot.
        if (clientId > 0) {
            try {
                const res = await fetch(`${API_BASE}/clients.php?id=${encodeURIComponent(clientId)}`, {
                    credentials: 'include'
                });
                const data = await res.json();
                if (data.success && data.data) {
                    client = { ...c, ...data.data };
                }
            } catch {
                // The list row is still usable if the detail request fails.
            }
        }

        const contact = splitContactPerson(client.contact_person || '');
        const additionalContacts = parseClientAdditionalContacts(client.additional_contacts);
        const clientServices: ClientServiceAssignment[] = Array.isArray(client.services) ? client.services : [];
        const assignedServiceIds = Array.from(new Set<number>([
            ...clientServices.map((service: any) => Number(
                service?.service_id ?? service?.serviceId ?? service?.id
            )),
            ...(Array.isArray(client.service_ids) ? client.service_ids.map((id: unknown) => Number(id)) : [])
        ].filter((id: number): id is number => Number.isFinite(id) && id > 0)));

        setEditingClient(client);
        setServicesEditable(false);
        setFormData({
            client_name: client.client_name || '',
            contact_first_name: contact.first,
            contact_last_name: contact.last,
            company_email: client.company_email || '',
            company_phone: getPhoneInputDefault(client.company_phone),
            email: client.email || '',
            phone: getPhoneInputDefault(client.phone),
            additional_contacts: additionalContacts.map((additionalContact) => ({
                ...additionalContact,
                phone: getPhoneInputDefault(additionalContact.phone)
            })),
            address: client.address || '',
            service_ids: assignedServiceIds
        });
        const initialServiceId = assignedServiceIds.length > 0 ? assignedServiceIds[0] : null;
        setActiveChecklistServiceId(initialServiceId);
        setError('');
        setSuccess('');
        setChecklistDraftByService({});
        setCollapsedServiceChecklistIds([]);
        const selectedChecklistItemsByService: Record<number, number[]> = {};
        clientServices.forEach((service: any) => {
            const serviceId = Number(service?.service_id);
            const selectedIds = Array.isArray(service?.selected_checklist_ids)
                ? service.selected_checklist_ids
                : [];
            if (serviceId > 0 && selectedIds.length > 0) {
                selectedChecklistItemsByService[serviceId] = Array.from(new Set(
                    selectedIds.map((id: unknown) => Number(id)).filter((id: number) => Number.isFinite(id) && id > 0)
                ));
            }
        });
        setSelectedChecklistItems(selectedChecklistItemsByService);
        setModalTab('basic');
        setShowModal(true);
        // Project auto-creation happens on successful Update when the client still has no project.
    };


    const openViewModal = (c: any) => {
        setViewClient(c);
        setCollapsedViewServiceChecklistIds([]);
        const initialServiceId = c.services && c.services.length > 0 ? Number(c.services[0].service_id) : null;
        setActiveViewChecklistServiceId(initialServiceId);
    };

    const closeViewModal = () => {
        setViewClient(null);
        setCollapsedViewServiceChecklistIds([]);
        setActiveViewChecklistServiceId(null);
    };

    const toggleViewServiceChecklistCollapse = (serviceId: number) => {
        setCollapsedViewServiceChecklistIds(prev =>
            prev.includes(serviceId)
                ? prev.filter(id => id !== serviceId)
                : [...prev, serviceId]
        );
    };

    const getServiceChecklistItems = (serviceId: number) => {
        const service = availableServices.find((s) => Number(s.service_id) === Number(serviceId));
        return Array.isArray(service?.checklists) ? service.checklists : [];
    };

    const handleSubmit = async (e: any) => {
        e.preventDefault();
        setError('');
        setSuccess('');

        if (!Array.isArray(formData.service_ids) || formData.service_ids.length === 0) {
            setError('Please select at least one service.');
            return;
        }

        const normalizedPhone = normalizeInternationalPhoneNumber(formData.phone, DEFAULT_PHONE_COUNTRY_CODE);
        if (!isPhoneDraftEmpty(formData.phone, DEFAULT_PHONE_COUNTRY_CODE) && !normalizedPhone) {
            setError('Contact person phone number must be a valid international number with a country code, like +639123456789.');
            return;
        }

        const normalizedCompanyPhone = normalizeInternationalPhoneNumber(formData.company_phone, DEFAULT_PHONE_COUNTRY_CODE);
        if (!isPhoneDraftEmpty(formData.company_phone, DEFAULT_PHONE_COUNTRY_CODE) && !normalizedCompanyPhone) {
            setError('Company phone number must be a valid international number with a country code, like +639123456789.');
            return;
        }

        const normalizedAdditionalContacts: ClientAdditionalContact[] = [];
        for (let i = 0; i < formData.additional_contacts.length; i += 1) {
            const contact = formData.additional_contacts[i];
            const firstName = normalizeClientContactText(contact.first_name);
            const lastName = normalizeClientContactText(contact.last_name);
            const email = String(contact.email || '').trim();
            const hasPhoneDraft = !isPhoneDraftEmpty(contact.phone, DEFAULT_PHONE_COUNTRY_CODE);
            const normalizedAdditionalPhone = normalizeInternationalPhoneNumber(contact.phone, DEFAULT_PHONE_COUNTRY_CODE);

            if (hasPhoneDraft && !normalizedAdditionalPhone) {
                setError(`Additional contact #${i + 1} phone number must be a valid international number with a country code, like +639123456789.`);
                return;
            }

            if (!firstName && !lastName && !email && !normalizedAdditionalPhone) {
                continue;
            }

            normalizedAdditionalContacts.push({
                first_name: firstName,
                last_name: lastName,
                email,
                phone: normalizedAdditionalPhone || ''
            });
        }

        try {
            const isEdit = !!editingClient;
            const url = `${API_BASE}/clients.php`;
            const method = isEdit ? 'PUT' : 'POST';
            const contact_person = `${formData.contact_first_name} ${formData.contact_last_name}`.trim();
            const service_assignments = formData.service_ids.map((serviceId) => ({
                service_id: serviceId,
                selected_checklist_ids: selectedChecklistItems[Number(serviceId)] || []
            }));
            const selectedChecklistIdsForProject = Array.from(new Set(
                Object.values(selectedChecklistItems)
                    .flat()
                    .map(Number)
                    .filter((id) => Number.isFinite(id) && id > 0)
            ));
            const basePayload = {
                client_name: formData.client_name,
                contact_first_name: formData.contact_first_name,
                contact_last_name: formData.contact_last_name,
                contact_person,
                company_email: formData.company_email,
                company_phone: normalizedCompanyPhone || '',
                email: formData.email,
                phone: normalizedPhone || '',
                additional_contacts: normalizedAdditionalContacts,
                address: formData.address,
                service_ids: formData.service_ids,
                service_assignments
            };

            const payload = isEdit
                ? { ...basePayload, client_id: editingClient.client_id }
                : basePayload;

            const res = await fetch(url, {
                method,
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify(payload)
            });
            const data = await res.json();

            if (data.success) {
                const defaultSuccess = isEdit ? 'Client updated successfully!' : 'Client added successfully!';
                const selectedServiceIds = formData.service_ids.map(Number).filter((id) => Number.isFinite(id) && id > 0);
                const assignedServices = selectedServiceIds.map((serviceId) => {
                    const fromAvailable = availableServices.find((s) => Number(s.service_id) === serviceId);
                    return {
                        service_id: serviceId,
                        service_name: fromAvailable?.service_name || `Service #${serviceId}`,
                        description: fromAvailable?.description ?? null,
                        selected_checklist_ids: selectedChecklistItems[serviceId] || []
                    };
                });
                const editedClientSnapshot = isEdit && editingClient ? { ...editingClient } : null;
                setShowModal(false);
                resetForm();

                if (isEdit && editedClientSnapshot) {
                    const editedClientId = Number(editedClientSnapshot.client_id || 0);
                    const existingProjectCount = Number(editedClientSnapshot.project_count || 0);
                    const needsProjectSetup =
                        existingProjectCount <= 0
                        || editedClientSnapshot.needs_project_setup === 1
                        || editedClientSnapshot.needs_project_setup === '1'
                        || editedClientSnapshot.needs_project_setup === true;

                    // Keep services array in local state so re-opening edit shows current selections.
                    setClients((prev) =>
                        (prev || []).map((c) =>
                            Number(c.client_id) === editedClientId
                                ? {
                                    ...c,
                                    client_name: payload.client_name,
                                    contact_person: payload.contact_person,
                                    company_email: payload.company_email,
                                    company_phone: payload.company_phone,
                                    email: payload.email,
                                    phone: payload.phone,
                                    additional_contacts: payload.additional_contacts,
                                    address: payload.address,
                                    services: assignedServices
                                }
                                : c
                        )
                    );
                    markEdited(editedClientId);

                    if (needsProjectSetup && editedClientId > 0) {
                        setSuccess('Client updated. Project setup remains locked until the client accepts the contract from their email.');
                    } else {
                        setSuccess(data.message || defaultSuccess);
                    }

                    // Re-sync from server so renewal fields and assignment status stay accurate.
                    void fetchClients();
                } else {
                    // Optimistic insert for POST
                    const newClient = {
                        client_id: Number(data?.data?.client_id || 0),
                        client_name: String(payload.client_name || '').trim(),
                        contact_person: payload.contact_person || '',
                        company_email: payload.company_email || '',
                        company_phone: payload.company_phone || '',
                        email: payload.email || '',
                        phone: payload.phone || '',
                        additional_contacts: payload.additional_contacts || [],
                        address: payload.address || '',
                        status: 'active',
                        registration_date: new Date().toISOString().split('T')[0],
                        needs_project_setup: 0,
                        project_count: 1,
                        services: assignedServices
                    };
                    setClients((prev) => [newClient, ...(prev || [])]);
                    void fetchClients();

                    // If the user arrived here from another page (e.g. Projects), redirect back.
                    let returnTo = '';
                    try { returnTo = sessionStorage.getItem('clientFormReturnTo') || ''; } catch { /* ignore */ }
                    if (returnTo) {
                        try { sessionStorage.removeItem('clientFormReturnTo'); } catch { /* ignore */ }
                        void notifySuccess(`Client "${String(payload.client_name || '').trim()}" created successfully.`);
                        router.push(returnTo);
                        return;
                    }

                    // Auto-open the generated contract for review/edit
                    const cid = Number(data?.data?.contract_id || 0);
                    if (cid > 0) {
                        try {
                            const cRes = await fetch(`${API_BASE}/contracts.php?id=${cid}`, { credentials: 'include' });
                            const cData = await cRes.json();
                            if (cData.success && cData.data) {
                                setContractModal({ contractId: cid, title: cData.data.title, body: cData.data.body, clientName: String(payload.client_name || '').trim() });
                                setContractEditMode(false);
                                setContractDraftTitle(cData.data.title);
                                setContractDraftBody(cData.data.body);
                            }
                        } catch { /* non-fatal */ }
                    } else {
                        setSuccess(data.message || 'Client added successfully.');
                    }
                }
            } else {

                setError(data.message || `Failed to ${isEdit ? 'update' : 'add'} client`);
            }
        } catch (err) {
            setError('An error occurred');
        }
    };

    const handleCreateProjectForClient = async () => {
        if (!projectPromptClient) return;

        if (projectPromptClient.pending_agreement) {
            setError('Project creation is pending until the client accepts the agreement from their email.');
            return;
        }

        if (!projectPromptClient.manager_id) {
            setError('Please choose a manager for the new project.');
            return;
        }

        if (!projectPromptClient.end_date) {
            setError('Please choose a due date for the new project.');
            return;
        }

        setIsCreatingProject(true);

        try {
            const res = await fetch(`${API_BASE}/projects.php`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({
                    client_id: projectPromptClient.client_id,
                    manager_id: Number(projectPromptClient.manager_id),
                    end_date: projectPromptClient.end_date,
                    custom_tasks: projectPromptClient.custom_tasks
                })
            });
            const raw = await res.text();
            let data: any = null;
            try {
                data = raw ? JSON.parse(raw) : null;
            } catch {
                data = null;
            }

            if (!res.ok || !data?.success) {
                const messageFromPayload = String(data?.message || '').trim();
                const messageFromBody = raw && !messageFromPayload
                    ? raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160)
                    : '';
                setError(
                    messageFromPayload
                    || messageFromBody
                    || 'Failed to create project for this client.'
                );
                return;
            }

            const createdProjectId = Number(data?.data?.project_id || 0);
            const promptClientName = projectPromptClient.client_name;
            const promptClientId = projectPromptClient.client_id;

            // Clear the needs_project_setup flag after successful project creation
            try {
                await fetch(`${API_BASE}/clients.php`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'include',
                    body: JSON.stringify({
                        client_id: promptClientId,
                        needs_project_setup: 0
                    })
                });
            } catch (err) {
                console.error('Failed to update needs_project_setup flag:', err);
            }

            setProjectPromptClient(null);
            // Update the single client's flag locally — no need to refetch the whole list
            setClients((prev: any[]) => prev.map((cl: any) =>
                Number(cl.client_id) === promptClientId ? { ...cl, needs_project_setup: 0 } : cl
            ));
            setSuccess(`Project created for ${promptClientName}.`);

            if (createdProjectId > 0) {
                await router.push(`/projects/detail?id=${createdProjectId}`);
            }
        } catch {
            setError('An error occurred while creating the project.');
        } finally {
            setIsCreatingProject(false);
        }
    };

    const openAcceptedClientProjectPrompt = (client: any) => {
        const clientId = Number(client?.client_id || 0);
        if (clientId <= 0) return;

        const checklistIds: number[] = Array.from(new Set(
            (Array.isArray(client?.services) ? client.services : [])
                .flatMap((service: any) => Array.isArray(service?.selected_checklist_ids) ? service.selected_checklist_ids : [])
                .map(Number)
                .filter((id: number) => Number.isFinite(id) && id > 0)
        ));

        setProjectPromptClient({
            client_id: clientId,
            client_name: String(client?.client_name || 'this client'),
            manager_id: resolveDefaultManagerId(managers, user),
            end_date: getDefaultProjectDueDateValue(),
            custom_tasks: checklistIds,
            pending_agreement: false,
            contract_sent: true,
            contract_note: 'Agreement accepted.'
        });
    };

    const handleSkipProjectCreation = async () => {
        if (!projectPromptClient) return;

        const promptClient = projectPromptClient;

        if (promptClient.pending_agreement) {
            setProjectPromptClient(null);
            setSuccess(`Project setup for ${promptClient.client_name} is pending until the agreement is accepted.`);
            return;
        }

        // Clear the needs_project_setup flag when user explicitly skips
        try {
            await fetch(`${API_BASE}/clients.php`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({
                    client_id: promptClient.client_id,
                    needs_project_setup: 0
                })
            });
        } catch (err) {
            console.error('Failed to update needs_project_setup flag:', err);
        }

        setProjectPromptClient(null);
        // Update the single client's flag locally — no need to refetch the whole list
        setClients((prev: any[]) => prev.map((cl: any) =>
            Number(cl.client_id) === promptClient.client_id ? { ...cl, needs_project_setup: 0 } : cl
        ));
        setSuccess(`Client ${promptClient.client_name} created successfully.`);
    };

    const handleProjectPromptChange = (field: 'manager_id' | 'end_date', value: string) => {
        setProjectPromptClient((prev) => (
            prev ? { ...prev, [field]: value } : prev
        ));
    };

    const handleArchiveClick = (c: any) => {
        setClientToDelete(c);
        setShowDeleteConfirm(true);
    };

    const handleDeleteConfirm = async () => {
        if (!clientToDelete) return;

        try {
            const url = `${API_BASE}/clients.php?id=${clientToDelete.client_id}`;
            const res = await fetch(url, { method: 'DELETE', credentials: 'include' });
            const data = await res.json();

            if (data.success) {
                setClients((prev) =>
                    (prev || []).map((c) =>
                        c.client_id === clientToDelete.client_id ? { ...c, status: 'inactive' } : c
                    )
                );
                setShowDeleteConfirm(false);
                setClientToDelete(null);
            } else {
                alert(data.message || 'Failed to archive client');
            }
        } catch (err) {
            alert('An error occurred while archiving');
        }
    };

    const handleRestore = async (clientId: number) => {
        try {
            const res = await fetch(`${API_BASE}/clients.php`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ client_id: clientId, status: 'active' })
            });
            const data = await res.json();
            if (data.success) {
                setClients((prev) =>
                    (prev || []).map((c) =>
                        c.client_id === clientId ? { ...c, status: 'active' } : c
                    )
                );
            }
        } catch (err) { alert('Error restoring client'); }
    };

    const handleArchiveAll = async () => {
        const active = clients.filter(c => c.status === 'active');

        if (active.length === 0) {
            alert('No active clients available to archive.');
            return;
        }

        setShowArchiveAllConfirm(true);
    };

    const handleArchiveAllConfirm = async () => {
        const active = clients.filter(c => c.status === 'active');

        if (active.length === 0) {
            setShowArchiveAllConfirm(false);
            alert('No active clients available to archive.');
            return;
        }

        setIsArchivingAll(true);

        for (const c of active) {
            try {
                const res = await fetch(`${API_BASE}/clients.php?id=${c.client_id}`, {
                    method: 'DELETE',
                    credentials: 'include'
                });
                const data = await res.json();
                if (data.success) {
                    // Continue with next client
                }
            } catch (err) {
                console.error('Failed to archive client', c.client_id, err);
            }
        }
        setClients((prev) =>
            (prev || []).map((c) =>
                active.some((a) => a.client_id === c.client_id) ? { ...c, status: 'inactive' } : c
            )
        );
        setIsArchivingAll(false);
        setShowArchiveAllConfirm(false);
    };

    const handleRestoreAll = async () => {
        const archived = clients.filter(c => c.status === 'inactive');
        for (const c of archived) { await handleRestore(c.client_id); }
        setClients((prev) =>
            (prev || []).map((c) =>
                archived.some((a) => a.client_id === c.client_id) ? { ...c, status: 'active' } : c
            )
        );
    };

    const handleClientClick = async (c: any) => {
        if (selectedClientForProjects?.client_id === c.client_id) {
            setSelectedClientForProjects(null);
            setClientProjects([]);
            return;
        }

        setSelectedClientForProjects(c);
        setIsLoadingProjects(true);
        setClientProjects([]);

        try {
            const res = await fetch(`${API_BASE}/projects.php?client_id=${c.client_id}`, { credentials: 'include' });
            const data = await res.json();
            if (data.success && Array.isArray(data.data)) {
                setClientProjects(data.data);
            } else {
                setClientProjects([]);
            }
        } catch {
            setClientProjects([]);
        } finally {
            setIsLoadingProjects(false);
        }
    };

    // Filter clients
    const activeClients = clients.filter(c => c.status === 'active');
    const archivedClients = clients.filter(c => c.status === 'inactive');

    const activeFilterCount = [filterService, filterProjects, filterClientStatus, filterRegFrom, filterRegTo].filter(Boolean).length;

    const normalizedSearchTerm = searchTerm.toLowerCase();
    const filtered = (showArchiveView ? archivedClients : activeClients).filter(c => {
        // Search term
        if (normalizedSearchTerm) {
            const matchesSearch =
                (c.client_name?.toLowerCase() || '').includes(normalizedSearchTerm) ||
                (c.contact_person?.toLowerCase() || '').includes(normalizedSearchTerm) ||
                (c.email?.toLowerCase() || '').includes(normalizedSearchTerm) ||
                (c.company_email?.toLowerCase() || '').includes(normalizedSearchTerm) ||
                (c.phone?.toLowerCase() || '').includes(normalizedSearchTerm) ||
                (c.company_phone?.toLowerCase() || '').includes(normalizedSearchTerm) ||
                parseClientAdditionalContacts(c.additional_contacts).some((contact) =>
                    [formatClientContactName(contact), contact.email, contact.phone].some((value) =>
                        String(value || '').toLowerCase().includes(normalizedSearchTerm)
                    )
                );
            if (!matchesSearch) return false;
        }

        // Service filter
        if (filterService) {
            const clientServiceIds = Array.isArray(c.services)
                ? (c.services as any[]).map((s: any) => String(s.service_id))
                : [];
            if (!clientServiceIds.includes(filterService)) return false;
        }

        // Projects filter
        if (filterProjects === 'has' && !(Number(c.project_count || 0) > 0)) return false;
        if (filterProjects === 'none' && Number(c.project_count || 0) > 0) return false;

        // Client status filter (only meaningful on active view — archive view is always inactive)
        if (!showArchiveView && filterClientStatus && c.status !== filterClientStatus) return false;

        // Registration date range
        if (filterRegFrom || filterRegTo) {
            const regDate = c.registration_date ? c.registration_date.slice(0, 10) : '';
            if (filterRegFrom && regDate < filterRegFrom) return false;
            if (filterRegTo && regDate > filterRegTo) return false;
        }

        return true;
    });
    const paginatedClients = filtered.slice((currentPage - 1) * ITEMS_PER_PAGE, currentPage * ITEMS_PER_PAGE);

    useEffect(() => {
        setCurrentPage(1);
    }, [showArchiveView, searchTerm, filterService, filterProjects, filterClientStatus, filterRegFrom, filterRegTo]);

    useEffect(() => {
        const totalPages = Math.max(1, Math.ceil(filtered.length / ITEMS_PER_PAGE));
        if (currentPage > totalPages) setCurrentPage(totalPages);
    }, [filtered.length, currentPage]);

    useEffect(() => {
        if (formData.service_ids.length === 0) {
            if (activeChecklistServiceId !== null) setActiveChecklistServiceId(null);
            return;
        }

        const hasActive = formData.service_ids.some(id => Number(id) === Number(activeChecklistServiceId));
        if (!hasActive) {
            setActiveChecklistServiceId(Number(formData.service_ids[0]));
        }
    }, [formData.service_ids, activeChecklistServiceId]);

    useEffect(() => {
        const clientServices: ClientServiceAssignment[] = Array.isArray(viewClient?.services) ? viewClient.services : [];
        if (clientServices.length === 0) {
            if (activeViewChecklistServiceId !== null) setActiveViewChecklistServiceId(null);
            return;
        }

        const hasActive = clientServices.some((s) => Number(s.service_id) === Number(activeViewChecklistServiceId));
        if (!hasActive) {
            setActiveViewChecklistServiceId(Number(clientServices[0].service_id));
        }
    }, [viewClient, activeViewChecklistServiceId]);

    const selectedServiceIdSet = new Set(formData.service_ids.map(Number));
    const selectedServices = availableServices.filter((s) => selectedServiceIdSet.has(Number(s.service_id)));
    const isServiceSelected = (serviceId: number | string) => selectedServiceIdSet.has(Number(serviceId));
    const canEditServices = !editingClient || servicesEditable;

    const viewClientServices: ClientServiceAssignment[] = Array.isArray(viewClient?.services) ? viewClient.services : [];
    const activeFormChecklistService = selectedServices.find((s) => Number(s.service_id) === Number(activeChecklistServiceId)) || null;
    const activeViewChecklistService = viewClientServices.find((s) => Number(s.service_id) === Number(activeViewChecklistServiceId)) || null;
    const activeFormChecklistItems = Array.isArray(activeFormChecklistService?.checklists) ? activeFormChecklistService.checklists : [];
    const activeViewChecklistItems = activeViewChecklistService ? (() => {
        const all = getServiceChecklistItems(activeViewChecklistService.service_id);
        const selectedIds = Array.isArray(activeViewChecklistService.selected_checklist_ids)
            ? activeViewChecklistService.selected_checklist_ids.map(Number)
            : [];
        if (selectedIds.length === 0) return all;
        return all.filter((item: any) => selectedIds.includes(Number(item.checklist_id)));
    })() : [];
    const isActiveFormChecklistCollapsed = activeFormChecklistService ? collapsedServiceChecklistIds.includes(activeFormChecklistService.service_id) : false;
    const isActiveViewChecklistCollapsed = activeViewChecklistService ? collapsedViewServiceChecklistIds.includes(activeViewChecklistService.service_id) : false;
    const activeFormChecklistDraft = activeFormChecklistService
        ? (checklistDraftByService[activeFormChecklistService.service_id] || { task_name: '', description: '' })
        : { task_name: '', description: '' };
    const viewAdditionalContacts = parseClientAdditionalContacts(viewClient?.additional_contacts);

    const tableHeaderStyle = { padding: '12px 15px', textAlign: 'left' as const, borderBottom: '2px solid #e2e8f0', color: '#4a5568', fontWeight: 'bold', fontSize: '14px' };
    const tableCellStyle = { padding: '12px 15px', borderBottom: '1px solid #e2e8f0', color: '#2d3748', fontSize: '14px' };

    const handleLogout = async () => {
        await fetch(`${API_BASE}/auth.php?action=logout`, { method: 'POST', credentials: 'include' });
        router.push('/');
    };

    if (loading) {

      return (

        <Layout role={String(user?.role || '')} user={user} onLogout={handleLogout}>

          <div style={{ padding: 20 }}>Loading...</div>

        </Layout>

      );

    }

    return (
        <Layout role={user?.role} user={user} onLogout={handleLogout}>
            <Head>
                <title>{showArchiveView ? 'Archived Clients' : 'Client Management'}</title>
            </Head>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '12px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <h1 style={{ fontSize: '18px', fontWeight: 'bold', color: '#1a202c', margin: 0 }}>
                        {showArchiveView ? 'Archived Clients' : 'Client Management'}
                    </h1>
                    {!showArchiveView && (
                        <button
                            className="app-action-btn app-action-btn-primary"
                            onClick={openAddModal}
                            title="Add Client"
                            aria-label="Add Client"
                            style={{ height: '40px', padding: '0 18px', fontWeight: 'bold', fontSize: '13px', whiteSpace: 'nowrap', flex: '0 0 auto' }}
                        >
                            Add Client
                        </button>
                    )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <button
                        className="app-action-btn"
                        onClick={() => setShowArchiveView(!showArchiveView)}
                        title={showArchiveView ? 'Back to Active Clients' : 'View Archived Clients'}
                        style={{ whiteSpace: 'nowrap', flex: '0 0 auto', height: '36px', padding: '0 12px' }}
                    >
                        {showArchiveView ? 'Back to Active' : `Archive (${archivedClients.length})`}
                    </button>
                    {!showArchiveView ? (
                        <>
                            {activeClients.length > 0 && (
                                <button
                                    className="app-action-btn app-action-btn-danger"
                                    onClick={handleArchiveAll}
                                    title="Archive All"
                                    aria-label="Archive All"
                                    style={{ whiteSpace: 'nowrap', flex: '0 0 auto', height: '36px', padding: '0 16px' }}
                                >
                                    <CrudActionIcon action="archive" />
                                    Archive All
                                </button>
                            )}
                        </>
                    ) : (
                        <>
                            {archivedClients.length > 0 && (
                                <button
                                    className="app-action-btn app-action-btn-success"
                                    onClick={handleRestoreAll}
                                    title="Restore All"
                                    aria-label="Restore All clients"
                                    style={{ whiteSpace: 'nowrap', flex: '0 0 auto', height: '36px', padding: '0 16px' }}
                                >
                                    <CrudActionIcon action="restore" />
                                    Restore All
                                </button>
                            )}
                        </>
                    )}
                </div>
            </div>

            {/* Search + Filter Bar */}
            <div style={{ marginBottom: '16px', background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '12px 14px', boxShadow: '0 1px 2px rgba(15,23,42,0.04)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    {/* Search */}
                    <input
                        id="search-clients"
                        type="search"
                        placeholder="Search clients..."
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        style={{
                            flex: '1 1 220px',
                            height: '38px',
                            padding: '0 14px',
                            borderRadius: '8px',
                            border: '1px solid #cbd5e1',
                            fontSize: '13px',
                            color: '#0f172a',
                            backgroundColor: '#fff',
                            outline: 'none',
                            minWidth: '160px',
                        }}
                    />

                    {/* Toggle filters button */}
                    <button
                        type="button"
                        onClick={() => setShowFilters((p) => !p)}
                        style={{
                            height: '38px',
                            padding: '0 14px',
                            borderRadius: '8px',
                            border: `1px solid ${activeFilterCount > 0 ? '#1e3a8a' : '#cbd5e1'}`,
                            background: activeFilterCount > 0 ? '#eff6ff' : '#f8fafc',
                            color: activeFilterCount > 0 ? '#1e3a8a' : '#475569',
                            fontSize: '13px',
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                            whiteSpace: 'nowrap',
                        }}
                    >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                            <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
                        </svg>
                        Filters
                        {activeFilterCount > 0 && (
                            <span style={{
                                minWidth: '18px', height: '18px', borderRadius: '999px',
                                background: '#1e3a8a', color: '#fff',
                                fontSize: '11px', fontWeight: 800,
                                display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: '0 4px'
                            }}>
                                {activeFilterCount}
                            </span>
                        )}
                    </button>

                    {/* Result count */}
                    <span style={{ fontSize: '12px', color: '#64748b', whiteSpace: 'nowrap' }}>
                        <strong style={{ color: '#0f172a' }}>{filtered.length}</strong> client{filtered.length !== 1 ? 's' : ''}
                    </span>

                    {/* Clear all filters */}
                    {(activeFilterCount > 0 || searchTerm) && (
                        <button
                            type="button"
                            onClick={() => {
                                setSearchTerm('');
                                setFilterService('');
                                setFilterProjects('');
                                setFilterClientStatus('');
                                setFilterRegFrom('');
                                setFilterRegTo('');
                            }}
                            style={{
                                height: '38px',
                                padding: '0 12px',
                                borderRadius: '8px',
                                border: '1px solid #fca5a5',
                                background: '#fef2f2',
                                color: '#b91c1c',
                                fontSize: '12px',
                                fontWeight: 600,
                                cursor: 'pointer',
                                whiteSpace: 'nowrap',
                            }}
                        >
                            Clear all
                        </button>
                    )}
                </div>

                {/* Expanded filter row */}
                {showFilters && (
                    <div style={{
                        marginTop: '12px',
                        paddingTop: '12px',
                        borderTop: '1px solid #f1f5f9',
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
                        gap: '10px',
                    }}>
                        {/* Service */}
                        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                            <span style={{ fontSize: '11px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Service</span>
                            <select
                                value={filterService}
                                onChange={(e) => setFilterService(e.target.value)}
                                style={{ height: '36px', padding: '0 10px', borderRadius: '7px', border: `1px solid ${filterService ? '#1e3a8a' : '#cbd5e1'}`, background: filterService ? '#eff6ff' : '#fff', fontSize: '13px', color: '#0f172a' }}
                            >
                                <option value="">All Services</option>
                                {availableServices.map((s) => (
                                    <option key={s.service_id} value={String(s.service_id)}>{s.service_name}</option>
                                ))}
                            </select>
                        </label>

                        {/* Projects */}
                        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                            <span style={{ fontSize: '11px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Projects</span>
                            <select
                                value={filterProjects}
                                onChange={(e) => setFilterProjects(e.target.value)}
                                style={{ height: '36px', padding: '0 10px', borderRadius: '7px', border: `1px solid ${filterProjects ? '#1e3a8a' : '#cbd5e1'}`, background: filterProjects ? '#eff6ff' : '#fff', fontSize: '13px', color: '#0f172a' }}
                            >
                                <option value="">All Clients</option>
                                <option value="has">Has Projects</option>
                                <option value="none">No Projects</option>
                            </select>
                        </label>

                        {/* Client Status (only relevant when not in archive view) */}
                        {!showArchiveView && (
                            <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                <span style={{ fontSize: '11px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Status</span>
                                <select
                                    value={filterClientStatus}
                                    onChange={(e) => setFilterClientStatus(e.target.value)}
                                    style={{ height: '36px', padding: '0 10px', borderRadius: '7px', border: `1px solid ${filterClientStatus ? '#1e3a8a' : '#cbd5e1'}`, background: filterClientStatus ? '#eff6ff' : '#fff', fontSize: '13px', color: '#0f172a' }}
                                >
                                    <option value="">All Statuses</option>
                                    <option value="active">Active</option>
                                    <option value="inactive">Inactive</option>
                                </select>
                            </label>
                        )}

                        {/* Registered From */}
                        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                            <span style={{ fontSize: '11px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Registered From</span>
                            <input
                                type="date"
                                value={filterRegFrom}
                                onChange={(e) => setFilterRegFrom(e.target.value)}
                                style={{ height: '36px', padding: '0 10px', borderRadius: '7px', border: `1px solid ${filterRegFrom ? '#1e3a8a' : '#cbd5e1'}`, background: filterRegFrom ? '#eff6ff' : '#fff', fontSize: '13px', color: '#0f172a' }}
                            />
                        </label>

                        {/* Registered To */}
                        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                            <span style={{ fontSize: '11px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Registered To</span>
                            <input
                                type="date"
                                value={filterRegTo}
                                onChange={(e) => setFilterRegTo(e.target.value)}
                                style={{ height: '36px', padding: '0 10px', borderRadius: '7px', border: `1px solid ${filterRegTo ? '#1e3a8a' : '#cbd5e1'}`, background: filterRegTo ? '#eff6ff' : '#fff', fontSize: '13px', color: '#0f172a' }}
                            />
                        </label>
                    </div>
                )}

                {/* Active filter chips */}
                {activeFilterCount > 0 && (
                    <div style={{ marginTop: '10px', display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                        {filterService && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '3px 10px', borderRadius: '999px', background: '#eff6ff', color: '#1e3a8a', fontSize: '12px', fontWeight: 600, border: '1px solid #bfdbfe' }}>
                                Service: {availableServices.find((s) => String(s.service_id) === filterService)?.service_name ?? filterService}
                                <button type="button" onClick={() => setFilterService('')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#1e3a8a', padding: 0, lineHeight: 1, fontWeight: 800, fontSize: '13px' }}>×</button>
                            </span>
                        )}
                        {filterProjects && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '3px 10px', borderRadius: '999px', background: '#eff6ff', color: '#1e3a8a', fontSize: '12px', fontWeight: 600, border: '1px solid #bfdbfe' }}>
                                Projects: {filterProjects === 'has' ? 'Has Projects' : 'No Projects'}
                                <button type="button" onClick={() => setFilterProjects('')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#1e3a8a', padding: 0, lineHeight: 1, fontWeight: 800, fontSize: '13px' }}>×</button>
                            </span>
                        )}
                        {filterClientStatus && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '3px 10px', borderRadius: '999px', background: '#eff6ff', color: '#1e3a8a', fontSize: '12px', fontWeight: 600, border: '1px solid #bfdbfe', textTransform: 'capitalize' }}>
                                Status: {filterClientStatus}
                                <button type="button" onClick={() => setFilterClientStatus('')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#1e3a8a', padding: 0, lineHeight: 1, fontWeight: 800, fontSize: '13px' }}>×</button>
                            </span>
                        )}
                        {filterRegFrom && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '3px 10px', borderRadius: '999px', background: '#eff6ff', color: '#1e3a8a', fontSize: '12px', fontWeight: 600, border: '1px solid #bfdbfe' }}>
                                From: {filterRegFrom}
                                <button type="button" onClick={() => setFilterRegFrom('')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#1e3a8a', padding: 0, lineHeight: 1, fontWeight: 800, fontSize: '13px' }}>×</button>
                            </span>
                        )}
                        {filterRegTo && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '3px 10px', borderRadius: '999px', background: '#eff6ff', color: '#1e3a8a', fontSize: '12px', fontWeight: 600, border: '1px solid #bfdbfe' }}>
                                To: {filterRegTo}
                                <button type="button" onClick={() => setFilterRegTo('')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#1e3a8a', padding: 0, lineHeight: 1, fontWeight: 800, fontSize: '13px' }}>×</button>
                            </span>
                        )}
                    </div>
                )}
            </div>



            {/* Clients Table */}
            <div style={{ background: 'white', borderRadius: '12px', boxShadow: '0 1px 3px rgba(0,0,0,0.1)', overflow: 'visible' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead style={{ background: '#f8fafc' }}>
                        <tr>
                            <th style={tableHeaderStyle}>Company Name</th>
                            <th style={tableHeaderStyle}>Contact Person</th>
                            <th style={tableHeaderStyle}>Services</th>
                            <th style={tableHeaderStyle}>Company Contact</th>
                            <th style={tableHeaderStyle}>Contact Person Details</th>
                            {!showArchiveView && <th style={tableHeaderStyle}>Status</th>}
                            <th style={tableHeaderStyle}>Projects</th>
                            <th style={{ ...tableHeaderStyle, textAlign: 'center', width: showArchiveView ? '80px' : '170px' }}>Actions</th>
                        </tr>
                    </thead>
                    <tbody>
                        {filtered.length === 0 ? (
                            <tr>
                                <td colSpan={showArchiveView ? 7 : 8} style={{ padding: '20px', textAlign: 'center', color: '#666', fontSize: '14px' }}>
                                    {showArchiveView ? 'No archived clients.' : 'No clients found.'}
                                </td>
                            </tr>
                        ) : paginatedClients.map((c: any) => (
                            <tr key={c.client_id} style={{ transition: 'background-color 0.2s' }}>
                                <td style={tableCellStyle}>
                                    <div
                                        style={{ fontWeight: 'bold', cursor: 'pointer', color: '#1e3a8a', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                                        onClick={() => handleClientClick(c)}
                                        title="Click to view projects"
                                    >
                                        {c.client_name}
                                        <EditedBadge editedAt={editedItems.get(c.client_id)} compact />
                                    </div>
                                    <div style={{ fontSize: '12px', color: '#666' }}>Since {c.registration_date ? new Date(c.registration_date).toLocaleDateString() : '-'}</div>
                                </td>
                                <td style={tableCellStyle}>
                                    <div>{c.contact_person || '-'}</div>
                                    {parseClientAdditionalContacts(c.additional_contacts).length > 0 && (
                                        <div style={{ marginTop: '4px', color: '#64748b', fontSize: '12px' }}>
                                            +{parseClientAdditionalContacts(c.additional_contacts).length} additional contact(s)
                                        </div>
                                    )}
                                </td>
                                <td style={tableCellStyle}>
                                    {c.services && c.services.length > 0
                                        ? (c.services as ClientServiceAssignment[]).map((s) => s.service_name).join(' - ')
                                        : '-'}
                                </td>
                                <td style={tableCellStyle}>
                                    <div style={{ fontSize: '14px' }}>{c.company_email || '-'}</div>
                                    <div style={{ fontSize: '12px', color: '#666' }}>{c.company_phone || '-'}</div>
                                </td>
                                <td style={tableCellStyle}>
                                    <div style={{ fontSize: '14px' }}>{c.email || '-'}</div>
                                    <div style={{ fontSize: '12px', color: '#666' }}>{c.phone || '-'}</div>
                                    {parseClientAdditionalContacts(c.additional_contacts).slice(0, 1).map((contact, index) => (
                                        <div key={`client-row-additional-${c.client_id}-${index}`} style={{ marginTop: '5px', fontSize: '12px', color: '#475569' }}>
                                            {formatClientContactName(contact) || 'Additional contact'}
                                        </div>
                                    ))}
                                </td>
                                {!showArchiveView && (
                                    <td style={tableCellStyle}>
                                        <select
                                            id={`client-status-${c.client_id}`}
                                            value={c.status}
                                            onChange={async (e) => {
                                                const newStatus = e.target.value;
                                                // Optimistically update local state — no full refetch needed
                                                setClients((prev: any[]) => prev.map((cl: any) =>
                                                    cl.client_id === c.client_id ? { ...cl, status: newStatus } : cl
                                                ));
                                                markEdited(c.client_id);
                                                try {
                                                    await fetch(`${API_BASE}/clients.php`, {
                                                        method: 'PUT',
                                                        headers: { 'Content-Type': 'application/json' },
                                                        credentials: 'include',
                                                        body: JSON.stringify({ client_id: c.client_id, status: newStatus })
                                                    });
                                                } catch (err) { /* noop */ }
                                            }}
                                            style={{ padding: '6px 8px', borderRadius: '8px', border: '1px solid #e2e8f0', background: 'white', fontSize: '12px', textTransform: 'capitalize' }}
                                        >
                                            <option value="active">Active</option>
                                            <option value="inactive">Inactive</option>
                                        </select>
                                    </td>
                                )}
                                <td style={tableCellStyle}>
                                    <span style={{ background: '#eff6ff', color: '#1e3a8a', padding: '2px 8px', borderRadius: '10px', fontSize: '12px', fontWeight: 'bold' }}>
                                        {c.project_count || 0}
                                    </span>
                                </td>
                                <td style={{ ...tableCellStyle, textAlign: 'center', position: 'relative' }}>
                                    {showArchiveView ? (
                                        <div style={{ display: 'flex', justifyContent: 'center' }}>
                                            <button
                                                onClick={() => handleRestore(c.client_id)}
                                                title="Restore"
                                                aria-label={`Restore ${c.client_name}`}
                                                style={{
                                                    width: '34px',
                                                    height: '34px',
                                                    background: '#16a34a',
                                                    color: 'white',
                                                    border: 'none',
                                                    borderRadius: '8px',
                                                    cursor: 'pointer',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center'
                                                }}
                                            >
                                                <CrudActionIcon action="restore" />
                                            </button>
                                        </div>
                                    ) : (
                                        <div style={{ display: 'flex', gap: '8px', justifyContent: 'center', flexWrap: 'wrap' }}>
                                            {String(c.latest_contract_status || '').toLowerCase() === 'accepted' && Number(c.project_count || 0) <= 0 && (
                                                <button
                                                    onClick={() => openAcceptedClientProjectPrompt(c)}
                                                    title="Create Project"
                                                    aria-label={`Create project for ${c.client_name}`}
                                                    style={{
                                                        width: '34px',
                                                        height: '34px',
                                                        background: '#ecfdf5',
                                                        color: '#15803d',
                                                        border: '1px solid #bbf7d0',
                                                        borderRadius: '8px',
                                                        cursor: 'pointer',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'center'
                                                    }}
                                                >
                                                    <CrudActionIcon action="create" />
                                                </button>
                                            )}
                                            <button
                                                onClick={() => openViewModal(c)}
                                                title="View"
                                                aria-label={`View ${c.client_name}`}
                                                style={{
                                                    width: '34px',
                                                    height: '34px',
                                                    background: '#eff6ff',
                                                    color: '#1d4ed8',
                                                    border: '1px solid #bfdbfe',
                                                    borderRadius: '8px',
                                                    cursor: 'pointer',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center'
                                                }}
                                            >
                                                <CrudActionIcon action="view" />
                                            </button>
                                            <button
                                                onClick={() => openEditModal(c)}
                                                title="Edit"
                                                aria-label={`Edit ${c.client_name}`}
                                                style={{
                                                    width: '34px',
                                                    height: '34px',
                                                    background: '#ecfeff',
                                                    color: '#0f766e',
                                                    border: '1px solid #99f6e4',
                                                    borderRadius: '8px',
                                                    cursor: 'pointer',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center'
                                                }}
                                            >
                                                <CrudActionIcon action="edit" />
                                            </button>
                                            <button
                                                onClick={() => handleArchiveClick(c)}
                                                title="Archive"
                                                aria-label={`Archive ${c.client_name}`}
                                                style={{
                                                    width: '34px',
                                                    height: '34px',
                                                    background: '#fff1f2',
                                                    color: '#dc2626',
                                                    border: '1px solid #fecdd3',
                                                    borderRadius: '8px',
                                                    cursor: 'pointer',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center'
                                                }}
                                            >
                                                <CrudActionIcon action="archive" />
                                            </button>
                                        </div>
                                    )}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <Pagination
                currentPage={currentPage}
                totalItems={filtered.length}
                itemsPerPage={ITEMS_PER_PAGE}
                onPageChange={setCurrentPage}
                label={showArchiveView ? 'archived clients' : 'clients'}
            />

            {selectedClientForProjects && (
                <FloatingListPanel
                    open={!!selectedClientForProjects}
                    onClose={() => { setSelectedClientForProjects(null); setClientProjects([]); }}
                    title={selectedClientForProjects.client_name}
                    description="Select a project to open its details."
                    width="480px"
                >
                    {isLoadingProjects ? (
                        <div style={{ padding: '12px', color: '#64748b' }}>Loading projects...</div>
                    ) : clientProjects.length === 0 ? (
                        <div style={{ padding: '12px', color: '#94a3b8' }}>No projects found for this client.</div>
                    ) : (
                        <div style={{ display: 'grid', gap: '6px' }}>
                            {clientProjects.map((project: any) => (
                                <button
                                    key={project.id}
                                    type="button"
                                    onClick={() => router.push(`/projects/detail?id=${project.id}`)}
                                    style={{
                                        textAlign: 'left',
                                        padding: '10px 12px',
                                        borderRadius: '10px',
                                        border: '1px solid #e2e8f0',
                                        background: '#ffffff',
                                        color: '#0f172a',
                                        cursor: 'pointer',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        gap: '10px'
                                    }}
                                >
                                    <span style={{ fontWeight: 600, fontSize: '13px' }}>{project.name}</span>
                                    <span style={{ fontSize: '11px', color: project.status === 'completed' ? '#15803d' : project.status === 'in_progress' ? '#1d4ed8' : '#64748b', textTransform: 'capitalize' }}>
                                        {project.status || 'active'}
                                    </span>
                                </button>
                            ))}
                        </div>
                    )}
                </FloatingListPanel>
            )}

            {/* View Client Modal */}
            {viewClient && (
                <div style={{
                    position: 'fixed',
                    top: 0,
                    left: 0,
                    right: 0,
                    bottom: 0,
                    background: 'rgba(0,0,0,0.5)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    zIndex: 1000
                }}>
                    <div style={{
                        background: 'white',
                        borderRadius: '12px',
                        width: '1100px',
                        maxWidth: '96vw',
                        maxHeight: '92vh',
                        overflow: 'hidden',
                        display: 'flex',
                        flexDirection: 'column'
                    }}>
                        <div style={{
                            padding: '18px 20px',
                            borderBottom: '1px solid #e2e8f0',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center'
                        }}>
                            <div>
                                <h2 style={{ margin: 0, color: '#1e3a8a' }}>Client Details</h2>
                                <p style={{ margin: '4px 0 0 0', color: '#64748b', fontSize: '12px' }}>
                                    View complete client information, services, and checklist templates.
                                </p>
                            </div>
                            <button
                                onClick={closeViewModal}
                                title="Close"
                                aria-label="Close"
                                style={{
                                    border: 'none',
                                    background: 'transparent',
                                    color: '#64748b',
                                    fontSize: '14px',
                                    lineHeight: 1,
                                    cursor: 'pointer'
                                }}
                            >
                                x
                            </button>
                        </div>

                        <div style={{ padding: '18px 20px', overflowY: 'auto' }}>
                            <div style={{
                                border: '1px solid #dbe4f0',
                                borderRadius: '10px',
                                padding: '12px',
                                background: '#f8fafc',
                                marginBottom: '14px'
                            }}>
                                <div style={{ fontSize: '14px', fontWeight: 700, color: '#1f2937' }}>{viewClient.client_name || '-'}</div>
                                <div style={{ marginTop: '5px', color: '#475569', fontSize: '13px' }}>
                                    Registered: {viewClient.registration_date ? new Date(viewClient.registration_date).toLocaleDateString() : '-'}
                                </div>
                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '12px', marginBottom: '14px' }}>
                                <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', padding: '12px' }}>
                                    <div style={{ color: '#64748b', fontSize: '12px', marginBottom: '6px' }}>Contact Person</div>
                                    <div style={{ color: '#1f2937', fontWeight: 600, fontSize: '14px' }}>{viewClient.contact_person || '-'}</div>
                                </div>
                                <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', padding: '12px' }}>
                                    <div style={{ color: '#64748b', fontSize: '12px', marginBottom: '6px' }}>Company Email</div>
                                    <div style={{ color: '#1f2937', fontWeight: 600, fontSize: '14px' }}>{viewClient.company_email || '-'}</div>
                                </div>
                                <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', padding: '12px' }}>
                                    <div style={{ color: '#64748b', fontSize: '12px', marginBottom: '6px' }}>Company Phone</div>
                                    <div style={{ color: '#1f2937', fontWeight: 600, fontSize: '14px' }}>{viewClient.company_phone || '-'}</div>
                                </div>
                                <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', padding: '12px' }}>
                                    <div style={{ color: '#64748b', fontSize: '12px', marginBottom: '6px' }}>Contact Person Email</div>
                                    <div style={{ color: '#1f2937', fontWeight: 600, fontSize: '14px' }}>{viewClient.email || '-'}</div>
                                </div>
                                <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', padding: '12px' }}>
                                    <div style={{ color: '#64748b', fontSize: '12px', marginBottom: '6px' }}>Contact Person Phone</div>
                                    <div style={{ color: '#1f2937', fontWeight: 600, fontSize: '14px' }}>{viewClient.phone || '-'}</div>
                                </div>
                                <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', padding: '12px' }}>
                                    <div style={{ color: '#64748b', fontSize: '12px', marginBottom: '6px' }}>Status</div>
                                    <span style={{
                                        color: viewClient.status === 'active' ? '#15803d' : '#b91c1c',
                                        background: viewClient.status === 'active' ? '#dcfce7' : '#fee2e2',
                                        borderRadius: '999px',
                                        padding: '3px 10px',
                                        fontSize: '12px',
                                        fontWeight: 700,
                                        textTransform: 'capitalize'
                                    }}>
                                        {viewClient.status || '-'}
                                    </span>
                                </div>
                            </div>

                            {viewAdditionalContacts.length > 0 && (
                                <div style={{ marginBottom: '14px', border: '1px solid #dbe4f0', borderRadius: '10px', padding: '12px', background: '#f8fafc' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
                                        <h3 style={{ margin: 0, color: '#1f2937', fontSize: '14px' }}>Additional Contact Persons</h3>
                                        <span style={{ fontSize: '12px', color: '#475569' }}>{viewAdditionalContacts.length} contact(s)</span>
                                    </div>
                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '10px' }}>
                                        {viewAdditionalContacts.map((contact, index) => (
                                            <div key={`view-additional-contact-${index}`} style={{ border: '1px solid #e2e8f0', borderRadius: '8px', padding: '10px', background: '#ffffff' }}>
                                                <div style={{ color: '#1f2937', fontWeight: 700, fontSize: '13px', marginBottom: '5px' }}>
                                                    {formatClientContactName(contact) || `Additional Contact #${index + 1}`}
                                                </div>
                                                <div style={{ color: '#475569', fontSize: '12px' }}>{contact.email || '-'}</div>
                                                <div style={{ color: '#475569', fontSize: '12px', marginTop: '3px' }}>{contact.phone || '-'}</div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            <div style={{ marginBottom: '14px', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '12px' }}>
                                <div style={{ color: '#64748b', fontSize: '12px', marginBottom: '6px' }}>Address</div>
                                <div style={{ color: '#1f2937', fontSize: '14px', whiteSpace: 'pre-wrap' }}>{viewClient.address || '-'}</div>
                            </div>

                            <div style={{ border: '1px solid #cbd5e1', borderRadius: '10px', padding: '12px', background: '#f8fafc' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', gap: '8px', flexWrap: 'wrap' }}>
                                    <h3 style={{ margin: 0, color: '#1f2937', fontSize: '14px' }}>Services and Checklist</h3>
                                    <span style={{ fontSize: '12px', color: '#475569' }}>
                                        {viewClientServices.length} service(s)
                                    </span>
                                </div>

                                {viewClientServices.length === 0 ? (
                                    <p style={{ margin: 0, color: '#94a3b8', fontSize: '13px' }}>No active services assigned.</p>
                                ) : (
                                    <>
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '8px', marginBottom: '10px' }}>
                                            {viewClientServices.map((service) => {
                                                const isActive = Number(activeViewChecklistServiceId) === Number(service.service_id);
                                                return (
                                                    <button
                                                        key={`view-checklist-btn-${service.service_id}`}
                                                        type="button"
                                                        onClick={() => setActiveViewChecklistServiceId(Number(service.service_id))}
                                                        style={{
                                                            border: isActive ? '1px solid #1e3a8a' : '1px solid #cbd5e1',
                                                            background: isActive ? '#1e3a8a' : '#fff',
                                                            color: isActive ? '#fff' : '#334155',
                                                            borderRadius: '8px',
                                                            padding: '8px 10px',
                                                            fontSize: '12px',
                                                            fontWeight: 700,
                                                            cursor: 'pointer',
                                                            overflow: 'hidden',
                                                            textOverflow: 'ellipsis',
                                                            whiteSpace: 'nowrap'
                                                        }}
                                                        title={service.service_name}
                                                        aria-label={`Show ${service.service_name} checklist`}
                                                    >
                                                        {service.service_name}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                        {activeViewChecklistService && (
                                            <div style={{ border: '1px solid #dbe4f0', borderRadius: '8px', background: 'white', padding: '10px' }}>
                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', gap: '8px' }}>
                                                    <span style={{ fontSize: '14px', fontWeight: 700, color: '#1f2937' }}>{activeViewChecklistService.service_name}</span>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                        <span style={{ fontSize: '11px', color: '#64748b' }}>{activeViewChecklistItems.length} item(s)</span>
                                                        <button
                                                            type="button"
                                                            onClick={() => toggleViewServiceChecklistCollapse(activeViewChecklistService.service_id)}
                                                            style={{
                                                                border: '1px solid #cbd5e1',
                                                                borderRadius: '4px',
                                                                background: '#f8fafc',
                                                                color: '#334155',
                                                                fontSize: '11px',
                                                                padding: '3px 8px',
                                                                cursor: 'pointer'
                                                            }}
                                                        >
                                                            {isActiveViewChecklistCollapsed ? 'Maximize' : 'Minimize'}
                                                        </button>
                                                    </div>
                                                </div>

                                                {!isActiveViewChecklistCollapsed && (
                                                    activeViewChecklistItems.length === 0 ? (
                                                        <p style={{ margin: 0, color: '#94a3b8', fontSize: '12px' }}>
                                                            No checklist items available for this service.
                                                        </p>
                                                    ) : (
                                                        <div style={{ display: 'grid', gap: '6px' }}>
                                                            {activeViewChecklistItems.map((item: any) => (
                                                                <div key={`view-checklist-${item.checklist_id}`} style={{ border: '1px solid #e2e8f0', borderRadius: '6px', padding: '8px' }}>
                                                                    <div style={{ color: '#1f2937', fontSize: '12px', fontWeight: 700 }}>{item.task_name}</div>
                                                                    {item.description && (
                                                                        <div style={{ color: '#64748b', fontSize: '12px', marginTop: '3px' }}>{item.description}</div>
                                                                    )}
                                                                </div>
                                                            ))}
                                                        </div>
                                                    )
                                                )}
                                            </div>
                                        )}
                                    </>
                                )}
                            </div>
                        </div>

                        <div style={{
                            padding: '14px 20px',
                            borderTop: '1px solid #e2e8f0',
                            display: 'flex',
                            justifyContent: 'flex-end',
                            gap: '10px',
                            background: 'white'
                        }}>
                            <button
                                type="button"
                                onClick={closeViewModal}
                                style={{
                                    padding: '10px 16px',
                                    border: '1px solid #cbd5e1',
                                    borderRadius: '6px',
                                    background: 'white',
                                    color: '#334155',
                                    cursor: 'pointer',
                                    fontWeight: 600
                                }}
                            >
                                Close
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    const targetClient = viewClient;
                                    closeViewModal();
                                    openEditModal(targetClient);
                                }}
                                style={{
                                    width: '40px',
                                    height: '40px',
                                    border: 'none',
                                    borderRadius: '8px',
                                    background: '#0f766e',
                                    color: 'white',
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center'
                                }}
                                title="Edit Client"
                                aria-label="Edit Client"
                            >
                                <CrudActionIcon action="edit" />
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Add/Edit Modal */}
            {showModal && (
                <div style={{
                    position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
                    background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '20px'
                }}>
                    <div style={{ background: 'white', borderRadius: '14px', width: '780px', maxWidth: '100%', maxHeight: '90vh', display: 'flex', flexDirection: 'column', boxShadow: '0 8px 32px rgba(15,23,42,0.18)', overflow: 'hidden' }}>

                        {/* Modal header */}
                        <div style={{ background: 'linear-gradient(135deg,#0f172a 0%,#1e3a8a 100%)', padding: '16px 22px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
                            <div>
                                <div style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'rgba(255,255,255,0.6)', marginBottom: '3px' }}>
                                    {editingClient ? 'Edit Client' : 'Add New Client'}
                                </div>
                                <div style={{ fontSize: '16px', fontWeight: 800, color: '#fff' }}>
                                    {formData.client_name || (editingClient ? 'Client Details' : 'New Client')}
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => { setShowModal(false); resetForm(); }}
                                style={{ background: 'rgba(255,255,255,0.15)', border: '1px solid rgba(255,255,255,0.25)', color: '#fff', borderRadius: '8px', width: '32px', height: '32px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: '16px', lineHeight: 1, flexShrink: 0 }}
                                title="Close"
                                aria-label="Close modal"
                            >
                                ×
                            </button>
                        </div>

                        {/* Tab bar */}
                        {(() => {
                            const tabDone = {
                                basic: formData.client_name.trim() !== '',
                                contact: (formData.contact_first_name.trim() !== '' || formData.contact_last_name.trim() !== '') && formData.email.trim() !== '',
                                services: formData.service_ids.length > 0 &&
                                    formData.service_ids.every((sid) => (selectedChecklistItems[Number(sid)] || []).length > 0),
                            };
                            return (
                            <div style={{ display: 'flex', borderBottom: '1px solid #e2e8f0', background: '#f8fafc', flexShrink: 0 }}>
                                {([
                                    { key: 'basic', label: 'Basic Info', icon: '🏢' },
                                    { key: 'contact', label: 'Contacts', icon: '👤', badge: formData.additional_contacts.length > 0 ? formData.additional_contacts.length + 1 : undefined },
                                    { key: 'services', label: 'Services', icon: '⚙', badge: formData.service_ids.length > 0 ? formData.service_ids.length : undefined, warn: formData.service_ids.length === 0 },
                                ] as { key: 'basic'|'contact'|'services'; label: string; icon: string; badge?: number; warn?: boolean }[]).map((tab) => {
                                    const done = tabDone[tab.key];
                                    const isActive = modalTab === tab.key;
                                    return (
                                        <button
                                            key={tab.key}
                                            type="button"
                                            onClick={() => setModalTab(tab.key)}
                                            style={{
                                                padding: '10px 18px',
                                                fontSize: '13px',
                                                fontWeight: isActive ? 700 : 500,
                                                color: isActive ? '#1e3a8a' : '#64748b',
                                                background: 'transparent',
                                                border: 'none',
                                                borderBottom: `2px solid ${isActive ? '#1e3a8a' : 'transparent'}`,
                                                cursor: 'pointer',
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '6px',
                                                whiteSpace: 'nowrap',
                                                transition: 'all 0.15s',
                                                marginBottom: '-1px',
                                            }}
                                        >
                                            <span>{tab.icon}</span>
                                            <span>{tab.label}</span>
                                            {/* Green check when tab fields are complete */}
                                            {done ? (
                                                <span
                                                    title="Complete"
                                                    style={{
                                                        width: '16px', height: '16px', borderRadius: '50%',
                                                        background: '#16a34a',
                                                        color: '#fff',
                                                        fontSize: '9px', fontWeight: 900,
                                                        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                                                        flexShrink: 0, lineHeight: 1,
                                                    }}
                                                >✓</span>
                                            ) : (
                                                <>
                                                    {tab.badge !== undefined && (
                                                        <span style={{ minWidth: '18px', height: '18px', borderRadius: '999px', background: isActive ? '#1e3a8a' : '#cbd5e1', color: isActive ? '#fff' : '#475569', fontSize: '10px', fontWeight: 800, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: '0 4px' }}>
                                                            {tab.badge}
                                                        </span>
                                                    )}
                                                    {tab.warn && (
                                                        <span style={{ width: '7px', height: '7px', borderRadius: '50%', background: '#dc2626', flexShrink: 0 }} title="Required" />
                                                    )}
                                                </>
                                            )}
                                        </button>
                                    );
                                })}
                            </div>
                            );
                        })()}

                        {/* Scrollable body */}
                        <form onSubmit={handleSubmit} style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
                            <div style={{ padding: '20px 22px', flex: 1 }}>

                            {/* ── TAB: Basic Info ── */}
                            {modalTab === 'basic' && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                                    <div>
                                        <label style={{ display: 'block', marginBottom: '5px', color: '#374151', fontSize: '13px', fontWeight: 600 }}>Company Name <span style={{ color: '#dc2626' }}>*</span></label>
                                        <input type="text" name="client_name" value={formData.client_name} onChange={handleInputChange} required
                                            style={{ width: '100%', padding: '9px 12px', borderRadius: '7px', border: '1px solid #d1d5db', color: '#111827', backgroundColor: '#fff', fontSize: '13px' }} placeholder="e.g. Acme Corp" />
                                    </div>

                                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                                        <div>
                                            <label style={{ display: 'block', marginBottom: '5px', color: '#374151', fontSize: '13px', fontWeight: 600 }}>Company Email</label>
                                            <input type="email" name="company_email" value={formData.company_email} onChange={handleInputChange}
                                                style={{ width: '100%', padding: '9px 12px', borderRadius: '7px', border: '1px solid #d1d5db', color: '#111827', backgroundColor: '#fff', fontSize: '13px' }} placeholder="company@example.com" />
                                        </div>
                                        <div>
                                            <label style={{ display: 'block', marginBottom: '5px', color: '#374151', fontSize: '13px', fontWeight: 600 }}>Company Phone</label>
                                            <input type="tel" name="company_phone" value={formData.company_phone} onChange={handleInputChange} inputMode="tel" maxLength={13}
                                                style={{ width: '100%', padding: '9px 12px', borderRadius: '7px', border: '1px solid #d1d5db', color: '#111827', backgroundColor: '#fff', fontSize: '13px' }} placeholder="+639123456789" />
                                            <div style={{ marginTop: '4px', color: '#6b7280', fontSize: '11px' }}>+63 is fixed. Enter the 10-digit number after it.</div>
                                        </div>
                                    </div>

                                    <div>
                                        <label style={{ display: 'block', marginBottom: '5px', color: '#374151', fontSize: '13px', fontWeight: 600 }}>Address</label>
                                        <textarea name="address" value={formData.address} onChange={handleInputChange}
                                            style={{ width: '100%', padding: '9px 12px', borderRadius: '7px', border: '1px solid #d1d5db', minHeight: '72px', color: '#111827', backgroundColor: '#fff', fontSize: '13px', resize: 'vertical' }} placeholder="Full address" />
                                    </div>
                                </div>
                            )}

                            {/* ── TAB: Contacts ── */}
                            {modalTab === 'contact' && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                                    {/* Primary contact person */}
                                    <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', padding: '14px', background: '#f8fafc' }}>
                                        <div style={{ fontSize: '12px', fontWeight: 700, color: '#374151', marginBottom: '12px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Primary Contact</div>
                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '12px' }}>
                                            <div>
                                                <label style={{ display: 'block', marginBottom: '5px', color: '#374151', fontSize: '13px', fontWeight: 600 }}>First Name</label>
                                                <input type="text" name="contact_first_name" value={formData.contact_first_name} onChange={handleInputChange}
                                                    style={{ width: '100%', padding: '9px 12px', borderRadius: '7px', border: '1px solid #d1d5db', color: '#111827', backgroundColor: '#fff', fontSize: '13px' }} placeholder="First Name" />
                                            </div>
                                            <div>
                                                <label style={{ display: 'block', marginBottom: '5px', color: '#374151', fontSize: '13px', fontWeight: 600 }}>Last Name</label>
                                                <input type="text" name="contact_last_name" value={formData.contact_last_name} onChange={handleInputChange}
                                                    style={{ width: '100%', padding: '9px 12px', borderRadius: '7px', border: '1px solid #d1d5db', color: '#111827', backgroundColor: '#fff', fontSize: '13px' }} placeholder="Last Name" />
                                            </div>
                                        </div>
                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                                            <div>
                                                <label style={{ display: 'block', marginBottom: '5px', color: '#374151', fontSize: '13px', fontWeight: 600 }}>Email</label>
                                                <input type="email" name="email" value={formData.email} onChange={handleInputChange}
                                                    style={{ width: '100%', padding: '9px 12px', borderRadius: '7px', border: '1px solid #d1d5db', color: '#111827', backgroundColor: '#fff', fontSize: '13px' }} placeholder="contact@example.com" />
                                            </div>
                                            <div>
                                                <label style={{ display: 'block', marginBottom: '5px', color: '#374151', fontSize: '13px', fontWeight: 600 }}>Phone</label>
                                                <input type="tel" name="phone" value={formData.phone} onChange={handleInputChange} inputMode="tel" maxLength={13}
                                                    style={{ width: '100%', padding: '9px 12px', borderRadius: '7px', border: '1px solid #d1d5db', color: '#111827', backgroundColor: '#fff', fontSize: '13px' }} placeholder="+639123456789" />
                                                <div style={{ marginTop: '4px', color: '#6b7280', fontSize: '11px' }}>+63 is fixed. Enter the 10-digit number after it.</div>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Additional contacts */}
                                    <div style={{ border: '1px solid #dbe4f0', borderRadius: '10px', padding: '14px', background: '#f8fafc' }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                                            <div style={{ fontSize: '12px', fontWeight: 700, color: '#374151', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                                Additional Contacts {formData.additional_contacts.length > 0 && <span style={{ background: '#e0e7ff', color: '#3730a3', borderRadius: '999px', padding: '1px 7px', fontSize: '11px', fontWeight: 800, marginLeft: 6 }}>{formData.additional_contacts.length}</span>}
                                            </div>
                                            <button type="button" onClick={addAdditionalContact} title="Add another contact" aria-label="Add another contact"
                                                style={{ border: '1px solid #fecdd3', background: '#fff1f2', color: '#be123c', borderRadius: '8px', padding: '6px 12px', cursor: 'pointer', fontWeight: 700, fontSize: '12px' }}>
                                                + Add Contact
                                            </button>
                                        </div>
                                        {formData.additional_contacts.length === 0 ? (
                                            <div style={{ color: '#94a3b8', fontSize: '12px', padding: '8px 0' }}>No additional contacts added.</div>
                                        ) : (
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                                                {formData.additional_contacts.map((contact, index) => (
                                                    <div key={`additional-contact-${index}`} style={{ border: '1px solid #e2e8f0', borderRadius: '8px', padding: '12px', background: '#ffffff' }}>
                                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                                                            <strong style={{ color: '#334155', fontSize: '12px' }}>Contact #{index + 1}</strong>
                                                            <button type="button" onClick={() => removeAdditionalContact(index)}
                                                                style={{ border: 'none', background: 'transparent', color: '#dc2626', cursor: 'pointer', fontWeight: 700, fontSize: '12px' }}>Remove</button>
                                                        </div>
                                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '10px' }}>
                                                            <div>
                                                                <label style={{ display: 'block', marginBottom: '4px', color: '#555', fontSize: '12px' }}>First Name</label>
                                                                <input type="text" value={contact.first_name} onChange={(e) => updateAdditionalContact(index, 'first_name', e.target.value)}
                                                                    style={{ width: '100%', padding: '8px 10px', borderRadius: '6px', border: '1px solid #d1d5db', color: '#111827', backgroundColor: '#fff', fontSize: '13px' }} placeholder="First Name" />
                                                            </div>
                                                            <div>
                                                                <label style={{ display: 'block', marginBottom: '4px', color: '#555', fontSize: '12px' }}>Last Name</label>
                                                                <input type="text" value={contact.last_name} onChange={(e) => updateAdditionalContact(index, 'last_name', e.target.value)}
                                                                    style={{ width: '100%', padding: '8px 10px', borderRadius: '6px', border: '1px solid #d1d5db', color: '#111827', backgroundColor: '#fff', fontSize: '13px' }} placeholder="Last Name" />
                                                            </div>
                                                        </div>
                                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                                                            <div>
                                                                <label style={{ display: 'block', marginBottom: '4px', color: '#555', fontSize: '12px' }}>Email</label>
                                                                <input type="email" value={contact.email} onChange={(e) => updateAdditionalContact(index, 'email', e.target.value)}
                                                                    style={{ width: '100%', padding: '8px 10px', borderRadius: '6px', border: '1px solid #d1d5db', color: '#111827', backgroundColor: '#fff', fontSize: '13px' }} placeholder="contact@example.com" />
                                                            </div>
                                                            <div>
                                                                <label style={{ display: 'block', marginBottom: '4px', color: '#555', fontSize: '12px' }}>Phone</label>
                                                                <input type="tel" value={contact.phone} onChange={(e) => updateAdditionalContact(index, 'phone', e.target.value)} inputMode="tel" maxLength={13}
                                                                    style={{ width: '100%', padding: '8px 10px', borderRadius: '6px', border: '1px solid #d1d5db', color: '#111827', backgroundColor: '#fff', fontSize: '13px' }} placeholder="+639123456789" />
                                                            </div>
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                </div>
                            )}

                            {/* ── TAB: Services ── */}
                            {modalTab === 'services' && (
                            <div>
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.5fr', gap: '16px' }}>
                                    {/* Services Card */}
                                    <div style={{
                                        background: canEditServices
                                            ? 'linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%)'
                                            : 'linear-gradient(135deg, #f8fafc 0%, #eef2f7 100%)',
                                        border: '1px solid #e2e8f0',
                                        borderRadius: '10px',
                                        padding: '16px',
                                        boxShadow: '0 2px 8px rgba(15, 23, 42, 0.06)',
                                        opacity: canEditServices ? 1 : 0.92
                                    }}>
                                        <div style={{ marginBottom: '12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                                                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fb7185" strokeWidth="2">
                                                    <circle cx="12" cy="12" r="10"></circle>
                                                    <line x1="12" y1="8" x2="12" y2="16"></line>
                                                    <line x1="8" y1="12" x2="16" y2="12"></line>
                                                </svg>
                                                <h3 style={{ margin: 0, fontSize: '13px', fontWeight: '700', color: '#1e293b' }}>
                                                    {canEditServices ? 'Select Services' : 'Assigned Services'}
                                                </h3>
                                            </div>
                                            {editingClient && (
                                                <button
                                                    type="button"
                                                    onClick={() => setServicesEditable((prev) => !prev)}
                                                    style={{
                                                        border: canEditServices ? '1px solid #cbd5e1' : '1px solid #99f6e4',
                                                        background: canEditServices ? '#ffffff' : '#ecfeff',
                                                        color: canEditServices ? '#475569' : '#0f766e',
                                                        borderRadius: '8px',
                                                        padding: '5px 10px',
                                                        fontSize: '11px',
                                                        fontWeight: 700,
                                                        cursor: 'pointer',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '5px',
                                                        flexShrink: 0
                                                    }}
                                                    title={canEditServices ? 'Lock services' : 'Edit services'}
                                                    aria-label={canEditServices ? 'Done editing services' : 'Edit services'}
                                                >
                                                    <CrudActionIcon action="edit" />
                                                    {canEditServices ? 'Done' : 'Edit Services'}
                                                </button>
                                            )}
                                        </div>
                                        {!canEditServices && (
                                            <p style={{ margin: '0 0 10px 0', color: '#64748b', fontSize: '11px' }}>
                                                Locked. Click <strong>Edit Services</strong> to change.
                                            </p>
                                        )}

                                        <div style={{
                                            background: canEditServices ? 'white' : '#f8fafc',
                                            border: '1px solid #e2e8f0',
                                            borderRadius: '8px',
                                            padding: '12px',
                                            maxHeight: '300px',
                                            overflowY: 'auto',
                                            pointerEvents: canEditServices ? 'auto' : 'none'
                                        }}>
                                            {availableServices.length === 0 ? (
                                                <p style={{ margin: 0, color: '#94a3b8', fontSize: '12px', textAlign: 'center', padding: '20px 0' }}>
                                                    No services available.<br/>Create them in Service Management.
                                                </p>
                                            ) : (
                                                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                                    {(canEditServices
                                                        ? availableServices
                                                        : availableServices.filter((s) => isServiceSelected(s.service_id))
                                                    ).map((s) => {
                                                        const selected = isServiceSelected(s.service_id);
                                                        return (
                                                        <label
                                                            key={s.service_id}
                                                            htmlFor={`srv-${s.service_id}`}
                                                            style={{
                                                                display: 'flex',
                                                                alignItems: 'center',
                                                                gap: '10px',
                                                                fontSize: '13px',
                                                                color: canEditServices ? '#1f2937' : '#475569',
                                                                cursor: canEditServices ? 'pointer' : 'default',
                                                                border: selected ? '1px solid #fecdd3' : '1px solid #e2e8f0',
                                                                background: selected ? '#fff1f2' : '#fafbfc',
                                                                borderRadius: '8px',
                                                                padding: '10px 12px',
                                                                transition: 'all 0.2s ease',
                                                                fontWeight: selected ? '600' : '500'
                                                            }}
                                                        >
                                                            <input
                                                                type="checkbox"
                                                                id={`srv-${s.service_id}`}
                                                                checked={selected}
                                                                disabled={!canEditServices}
                                                                onChange={(e) => {
                                                                    if (!canEditServices) return;
                                                                    handleServiceSelectionChange(Number(s.service_id), e.target.checked);
                                                                }}
                                                                style={{
                                                                    width: '16px',
                                                                    height: '16px',
                                                                    cursor: canEditServices ? 'pointer' : 'not-allowed',
                                                                    accentColor: '#fb7185',
                                                                    flexShrink: 0
                                                                }}
                                                            />
                                                            <span style={{ flex: 1 }}>{s.service_name}</span>
                                                            {selected && (
                                                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fb7185" strokeWidth="2.5">
                                                                    <polyline points="20 6 9 17 4 12"></polyline>
                                                                </svg>
                                                            )}
                                                        </label>
                                                        );
                                                    })}
                                                    {!canEditServices && formData.service_ids.length === 0 && (
                                                        <p style={{ margin: 0, color: '#94a3b8', fontSize: '12px', textAlign: 'center', padding: '12px 0' }}>
                                                            No services assigned.
                                                        </p>
                                                    )}

                                                </div>
                                            )}
                                        </div>
                                        {formData.service_ids.length === 0 && canEditServices && (
                                            <p style={{ margin: '8px 0 0 0', color: '#b91c1c', fontSize: '11px', fontWeight: 600 }}>
                                                ⚠ Select at least one service
                                            </p>
                                        )}
                                    </div>


                                    {/* Checklist Card */}
                                    <div style={{
                                        background: 'linear-gradient(135deg, #fefce8 0%, #fef3c7 100%)',
                                        border: '1px solid #fde68a',
                                        borderRadius: '10px',
                                        padding: '16px',
                                        boxShadow: '0 2px 8px rgba(251, 191, 36, 0.15)'
                                    }}>
                                        <div style={{ marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" strokeWidth="2">
                                                <path d="M9 11l3 3L22 4"></path>
                                                <path d="M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11"></path>
                                            </svg>
                                            <h3 style={{ margin: 0, fontSize: '13px', fontWeight: '700', color: '#92400e' }}>Service Checklist Tasks</h3>
                                        </div>
                                        <p style={{ margin: '0 0 10px 0', color: '#78350f', fontSize: '11px' }}>
                                            Select tasks to include when creating projects
                                        </p>
                                        <div style={{
                                            background: 'white',
                                            border: '1px solid #fde68a',
                                            borderRadius: '8px',
                                            padding: '10px',
                                            maxHeight: '300px',
                                            overflowY: 'auto'
                                        }}>
                                        {selectedServices.length === 0 ? (
                                            <div style={{
                                                padding: '20px',
                                                textAlign: 'center',
                                                color: '#94a3b8',
                                                background: 'white',
                                                borderRadius: '6px',
                                                border: '1px dashed #cbd5e1',
                                                fontSize: '11px'
                                            }}>
                                                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#cbd5e1" strokeWidth="1.5" style={{ margin: '0 auto 6px' }}>
                                                    <path d="M9 11l3 3L22 4"></path>
                                                    <path d="M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11"></path>
                                                </svg>
                                                <div style={{ fontWeight: '600', marginBottom: '2px', fontSize: '11px' }}>No services selected</div>
                                                <div style={{ fontSize: '10px' }}>Select services above to view checklist tasks</div>
                                            </div>
                                        ) : (
                                            <>
                                                <style dangerouslySetInnerHTML={{ __html: `
                                                    @keyframes cascadeSlideIn {
                                                        from {
                                                            opacity: 0;
                                                            transform: translateX(-15px);
                                                        }
                                                        to {
                                                            opacity: 1;
                                                            transform: translateX(0);
                                                        }
                                                    }
                                                    @keyframes serviceExpand {
                                                        from {
                                                            max-height: 0;
                                                            opacity: 0;
                                                        }
                                                        to {
                                                            max-height: 1500px;
                                                            opacity: 1;
                                                        }
                                                    }
                                                `}} />

                                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '10px' }}>
                                                    {selectedServices.map((service) => {
                                                        const isActive = Number(activeChecklistServiceId) === Number(service.service_id);
                                                        const selectedCount = (selectedChecklistItems[service.service_id] || []).length;
                                                        const totalCount = Array.isArray(service.checklists) ? service.checklists.length : 0;

                                                        return (
                                                            <button
                                                                key={`form-checklist-btn-${service.service_id}`}
                                                                type="button"
                                                                onClick={() => setActiveChecklistServiceId(Number(service.service_id))}
                                                                style={{
                                                                    border: isActive ? '1px solid #fb7185' : '1px solid #cbd5e1',
                                                                    background: isActive ? '#fff1f2' : '#fff',
                                                                    color: isActive ? '#be123c' : '#334155',
                                                                    borderRadius: '6px',
                                                                    padding: '6px 10px',
                                                                    fontSize: '11px',
                                                                    fontWeight: '600',
                                                                    cursor: 'pointer',
                                                                    display: 'flex',
                                                                    alignItems: 'center',
                                                                    gap: '5px',
                                                                    transition: 'all 0.2s ease',
                                                                    boxShadow: isActive ? '0 2px 6px rgba(251, 113, 133, 0.16)' : 'none'
                                                                }}
                                                                title={`${service.service_name}: ${selectedCount}/${totalCount} tasks selected`}
                                                            >
                                                                <span>{service.service_name}</span>
                                                                <span style={{
                                                                    background: isActive ? '#ffe4e6' : '#f1f5f9',
                                                                    color: isActive ? '#be123c' : '#475569',
                                                                    padding: '2px 5px',
                                                                    borderRadius: '8px',
                                                                    fontSize: '10px',
                                                                    fontWeight: '700'
                                                                }}>
                                                                    {selectedCount}/{totalCount}
                                                                </span>
                                                            </button>
                                                        );
                                                    })}
                                                </div>

                                                {activeFormChecklistService && (
                                                    <div
                                                        key={`service-checklist-${activeFormChecklistService.service_id}`}
                                                        style={{
                                                            background: 'white',
                                                            borderRadius: '6px',
                                                            padding: '8px',
                                                            boxShadow: '0 1px 4px rgba(15, 23, 42, 0.06)',
                                                            animation: 'serviceExpand 0.3s ease-out'
                                                        }}
                                                    >
                                                        <div style={{
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            gap: '6px',
                                                            marginBottom: '8px',
                                                            paddingBottom: '6px',
                                                            borderBottom: '1px solid #ffe4e6'
                                                        }}>
                                                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fb7185" strokeWidth="2">
                                                                <path d="M9 11l3 3L22 4"></path>
                                                                <path d="M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11"></path>
                                                            </svg>
                                                            <h4 style={{ margin: 0, fontSize: '11px', fontWeight: '700', color: '#1e293b', flex: 1 }}>
                                                                {activeFormChecklistService.service_name}
                                                            </h4>
                                                            <span style={{
                                                                fontSize: '9px',
                                                                color: '#64748b',
                                                                fontWeight: '600'
                                                            }}>
                                                                {activeFormChecklistItems.length} {activeFormChecklistItems.length === 1 ? 'task' : 'tasks'}
                                                            </span>
                                                        </div>

                                                        {activeFormChecklistItems.length === 0 ? (
                                                            <div style={{
                                                                padding: '16px',
                                                                textAlign: 'center',
                                                                color: '#94a3b8',
                                                                background: '#f8fafc',
                                                                borderRadius: '4px',
                                                                border: '1px dashed #cbd5e1',
                                                                fontSize: '10px'
                                                            }}>
                                                                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#cbd5e1" strokeWidth="1.5" style={{ margin: '0 auto 6px' }}>
                                                                    <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
                                                                    <line x1="9" y1="9" x2="15" y2="15"></line>
                                                                    <line x1="15" y1="9" x2="9" y2="15"></line>
                                                                </svg>
                                                                <div style={{ fontWeight: '600', marginBottom: '2px' }}>No tasks available</div>
                                                                <div style={{ fontSize: '9px' }}>Add tasks in Services page</div>
                                                            </div>
                                                        ) : (
                                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start' }}>
                                                                {activeFormChecklistItems.map((cl: any, index: number) => {
                                                                    const isSelected = isChecklistItemSelected(activeFormChecklistService.service_id, cl.checklist_id);
                                                                    const hasDescription = cl.description && cl.description.trim() !== '';

                                                                    return (
                                                                        <div
                                                                            key={cl.checklist_id}
                                                                            style={{
                                                                                display: 'inline-flex',
                                                                                alignItems: 'center',
                                                                                gap: '6px',
                                                                                padding: '4px 8px',
                                                                                background: isSelected ? '#fff1f2' : '#fafbfc',
                                                                                border: isSelected ? '1px solid #fecdd3' : '1px solid #e2e8f0',
                                                                                borderLeft: isSelected ? '3px solid #fb7185' : '3px solid #cbd5e1',
                                                                                borderRadius: '5px',
                                                                                cursor: 'pointer',
                                                                                transition: 'all 0.2s ease',
                                                                                animation: `cascadeSlideIn 0.4s ease-out ${index * 0.08}s both`,
                                                                                maxWidth: '100%'
                                                                            }}
                                                                            onClick={() => toggleChecklistItem(activeFormChecklistService.service_id, cl.checklist_id)}
                                                                            onMouseEnter={(e) => {
                                                                                e.currentTarget.style.transform = 'translateX(3px)';
                                                                                e.currentTarget.style.boxShadow = '0 2px 8px rgba(251, 113, 133, 0.12)';
                                                                            }}
                                                                            onMouseLeave={(e) => {
                                                                                e.currentTarget.style.transform = 'translateX(0)';
                                                                                e.currentTarget.style.boxShadow = 'none';
                                                                            }}
                                                                        >
                                                                            <input
                                                                                type="checkbox"
                                                                                checked={isSelected}
                                                                                onChange={() => {}}
                                                                                style={{
                                                                                    width: '14px',
                                                                                    height: '14px',
                                                                                    cursor: 'pointer',
                                                                                    accentColor: '#fb7185',
                                                                                    flexShrink: 0
                                                                                }}
                                                                            />
                                                                            <span style={{
                                                                                display: 'inline-flex',
                                                                                alignItems: 'center',
                                                                                justifyContent: 'center',
                                                                                width: '16px',
                                                                                height: '16px',
                                                                                borderRadius: '3px',
                                                                                background: isSelected ? '#fb7185' : '#cbd5e1',
                                                                                color: 'white',
                                                                                fontSize: '9px',
                                                                                fontWeight: '700',
                                                                                flexShrink: 0
                                                                            }}>
                                                                                {index + 1}
                                                                            </span>
                                                                            <div style={{ display: 'flex', flexDirection: 'column', gap: hasDescription ? '1px' : 0, minWidth: 0 }}>
                                                                                <div style={{
                                                                                    fontSize: '11px',
                                                                                    color: isSelected ? '#be123c' : '#334155',
                                                                                    fontWeight: '600',
                                                                                    lineHeight: '1.2',
                                                                                    whiteSpace: 'nowrap'
                                                                                }}>
                                                                                    {cl.task_name}
                                                                                </div>
                                                                                {hasDescription && (
                                                                                    <div style={{
                                                                                        fontSize: '9px',
                                                                                        color: isSelected ? '#475569' : '#64748b',
                                                                                        lineHeight: '1.2',
                                                                                        overflow: 'hidden',
                                                                                        textOverflow: 'ellipsis',
                                                                                        whiteSpace: 'nowrap',
                                                                                        maxWidth: '400px'
                                                                                    }}>
                                                                                        {cl.description}
                                                                                    </div>
                                                                                )}
                                                                            </div>
                                                                        </div>
                                                                    );
                                                                })}
                                                            </div>
                                                        )}
                                                    </div>
                                                )}
                                            </>
                                        )}
                                        </div>
                                        <p style={{ margin: '8px 0 0 0', color: '#78350f', fontSize: '10px' }}>
                                            Selected tasks will be used as templates when creating projects
                                        </p>
                                    </div>
                                </div>
                            </div>
                            )}

                            </div>{/* end padding wrapper */}

                            {/* Sticky footer */}
                            <div style={{ borderTop: '1px solid #e2e8f0', padding: '12px 22px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexShrink: 0, background: '#f8fafc' }}>
                                {/* Tab navigation hints */}
                                <div style={{ display: 'flex', gap: '6px' }}>
                                    {modalTab !== 'basic' && (
                                        <button type="button" onClick={() => setModalTab(modalTab === 'services' ? 'contact' : 'basic')}
                                            style={{ padding: '7px 14px', border: '1px solid #d1d5db', borderRadius: '7px', background: '#fff', color: '#374151', fontSize: '13px', cursor: 'pointer', fontWeight: 600 }}>
                                            ← Back
                                        </button>
                                    )}
                                    {modalTab !== 'services' && (() => {
                                        const canGoNext = modalTab === 'basic'
                                            ? formData.client_name.trim() !== ''
                                            : (formData.contact_first_name.trim() !== '' || formData.contact_last_name.trim() !== '') && formData.email.trim() !== '';
                                        return (
                                            <button type="button"
                                                disabled={!canGoNext}
                                                onClick={() => { if (canGoNext) setModalTab(modalTab === 'basic' ? 'contact' : 'services'); }}
                                                title={!canGoNext ? (modalTab === 'basic' ? 'Please enter a Company Name first' : 'Please fill in contact name and email first') : undefined}
                                                style={{ padding: '7px 14px', border: `1px solid ${canGoNext ? '#d1d5db' : '#e2e8f0'}`, borderRadius: '7px', background: canGoNext ? '#fff' : '#f1f5f9', color: canGoNext ? '#374151' : '#94a3b8', fontSize: '13px', cursor: canGoNext ? 'pointer' : 'not-allowed', fontWeight: 600 }}>
                                                Next →
                                            </button>
                                        );
                                    })()}
                                </div>
                                <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                                    {formData.service_ids.length === 0 && (
                                        <span style={{ fontSize: '12px', color: '#b91c1c', fontWeight: 600 }}>
                                            ⚠ Select at least one service
                                        </span>
                                    )}
                                    <button type="submit"
                                        title={editingClient ? 'Update Client' : 'Create Client'}
                                        aria-label={editingClient ? 'Update Client' : 'Create Client'}
                                        disabled={formData.service_ids.length === 0}
                                        style={{
                                            padding: '8px 22px',
                                            background: formData.service_ids.length === 0 ? '#e2e8f0' : '#be123c',
                                            border: 'none',
                                            borderRadius: '8px',
                                            cursor: formData.service_ids.length === 0 ? 'not-allowed' : 'pointer',
                                            color: formData.service_ids.length === 0 ? '#94a3b8' : '#fff',
                                            fontWeight: 700,
                                            fontSize: '13px',
                                        }}
                                    >
                                        {editingClient ? 'Update' : 'Save'}
                                    </button>
                                </div>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {showArchiveAllConfirm && (
                <div style={{
                    position: 'fixed',
                    top: 0,
                    left: 0,
                    right: 0,
                    bottom: 0,
                    background: 'rgba(0,0,0,0.5)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    zIndex: 1001,
                    padding: '16px'
                }}>
                    <div style={{
                        background: '#fff',
                        padding: '24px',
                        borderRadius: '12px',
                        maxWidth: '420px',
                        width: '100%',
                        textAlign: 'center',
                        boxShadow: '0 10px 25px rgba(0,0,0,0.2)'
                    }}>
                        <div style={{ marginBottom: '16px' }}>
                            <div style={{ fontSize: '48px', marginBottom: '12px' }}>!</div>
                            <h3 style={{ margin: '0 0 10px 0', color: '#1f2937', fontSize: '20px' }}>Archive all clients?</h3>
                            <p style={{ margin: 0, color: '#6b7280', fontSize: '14px', lineHeight: 1.5 }}>
                                This will archive {activeClients.length} {activeClients.length === 1 ? 'client' : 'clients'}. Are you sure?
                            </p>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'center', gap: '10px', flexWrap: 'wrap' }}>
                            <button
                                onClick={() => setShowArchiveAllConfirm(false)}
                                disabled={isArchivingAll}
                                style={{ padding: '10px 20px', background: 'transparent', border: '1px solid #ccc', borderRadius: '6px', cursor: isArchivingAll ? 'not-allowed' : 'pointer', color: '#666', fontSize: '14px', opacity: isArchivingAll ? 0.7 : 1 }}
                            >
                                Cancel
                            </button>
                            <button
                                onClick={handleArchiveAllConfirm}
                                disabled={isArchivingAll}
                                title="Archive All"
                                aria-label="Confirm archive all clients"
                                style={{ padding: '10px 20px', background: '#dc2626', border: 'none', borderRadius: '6px', cursor: isArchivingAll ? 'not-allowed' : 'pointer', color: '#fff', fontWeight: 'bold', fontSize: '14px', opacity: isArchivingAll ? 0.7 : 1 }}
                            >
                                {isArchivingAll ? 'Archiving...' : 'Archive All'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Delete/Archive Confirmation Modal */}
            {showDeleteConfirm && clientToDelete && (
                <div style={{
                    position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
                    background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1001
                }}>
                    <div style={{ background: 'white', padding: '30px', borderRadius: '12px', width: '450px', maxWidth: '90%', textAlign: 'center' }}>
                        <h3 style={{ margin: '0 0 10px 0', color: '#333' }}>Archive Client?</h3>
                        <p style={{ margin: '0 0 12px 0', color: '#666', fontSize: '14px' }}>
                            Are you sure you want to archive <strong>{clientToDelete.client_name}</strong>?
                        </p>
                        <div style={{
                            background: '#fffbeb',
                            border: '1px solid #fde68a',
                            borderRadius: '8px', padding: '10px 14px', marginBottom: '16px', textAlign: 'left', fontSize: '13px',
                            color: '#92400e'
                        }}>
                            <strong>Warning: Archiving will also:</strong>
                            <ul style={{ margin: '6px 0 0 0', paddingLeft: '18px' }}>
                                <li>Archive all projects for this client</li>
                                <li>Cancel all pending/in-progress tasks</li>
                                <li>Deactivate client service assignments</li>
                            </ul>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'center', gap: '10px' }}>
                            <button
                                onClick={() => { setShowDeleteConfirm(false); setClientToDelete(null); }}
                                style={{ padding: '10px 20px', background: 'transparent', border: '1px solid #ccc', borderRadius: '6px', cursor: 'pointer', color: '#666', fontSize: '14px' }}
                            >
                                Cancel
                            </button>
                            <button
                                onClick={handleDeleteConfirm}
                                title="Archive"
                                aria-label="Archive client"
                                style={{ padding: '10px 20px', background: '#dc2626', border: 'none', borderRadius: '6px', cursor: 'pointer', color: 'white', fontWeight: 'bold', fontSize: '14px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                            >
                                <CrudActionIcon action="archive" />
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* ══ Contract Preview / Edit Modal ══ */}
            {contractModal && (
                <div style={{ position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(10,18,40,0.62)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
                    <div style={{ background: '#fff', borderRadius: 18, width: '100%', maxWidth: 780, maxHeight: '94vh', display: 'flex', flexDirection: 'column', boxShadow: '0 32px 80px rgba(10,18,40,0.32)', overflow: 'hidden' }}>

                        {/* Modal header */}
                        <div style={{ background: 'linear-gradient(135deg,#0f172a 0%,#1e3a8a 100%)', padding: '20px 28px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
                            <div>
                                <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'rgba(255,255,255,0.6)', marginBottom: 4 }}>Service Engagement Contract</div>
                                <div style={{ fontSize: 17, fontWeight: 800, color: '#fff' }}>{contractModal.clientName}</div>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                {!contractEditMode && (
                                    <button
                                        onClick={() => { setContractEditMode(true); setContractDraftTitle(contractModal.title); setContractDraftBody(contractModal.body); }}
                                        style={{ padding: '7px 14px', background: 'rgba(255,255,255,0.15)', color: '#fff', border: '1px solid rgba(255,255,255,0.25)', borderRadius: 8, cursor: 'pointer', fontSize: 12, fontWeight: 700 }}
                                    >✏ Edit</button>
                                )}
                                <button
                                    onClick={() => {
                                        const cm = contractModal;
                                        const win = window.open('', '_blank', 'width=820,height=1000');
                                        if (!win) return;
                                        win.document.write(buildContractPrintHtml(cm.title, cm.body, cm.clientName));
                                        win.document.close();
                                        win.focus();
                                        win.print();
                                    }}
                                    style={{ padding: '7px 14px', background: 'rgba(255,255,255,0.15)', color: '#fff', border: '1px solid rgba(255,255,255,0.25)', borderRadius: 8, cursor: 'pointer', fontSize: 12, fontWeight: 700 }}
                                >🖨 Print / Save PDF</button>
                                <button
                                    onClick={async () => {
                                        const cm = contractModal;
                                        const { jsPDF } = await import('jspdf');
                                        const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
                                        const pageW = doc.internal.pageSize.getWidth();
                                        const pageH = doc.internal.pageSize.getHeight();
                                        const margin = 18;
                                        const contentW = pageW - margin * 2;
                                        let y = margin;

                                        // Letterhead
                                        doc.setFontSize(16);
                                        doc.setFont('helvetica', 'bold');
                                        doc.setTextColor(15, 23, 42);
                                        doc.text('LLB Accountants', margin, y);
                                        doc.setFontSize(8);
                                        doc.setFont('helvetica', 'normal');
                                        doc.setTextColor(100, 116, 139);
                                        doc.text('Professional Accounting Services', margin, y + 5);
                                        const dateStr = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
                                        doc.text(`CONTRACT #${cm.contractId}`, pageW - margin, y, { align: 'right' });
                                        doc.text(dateStr, pageW - margin, y + 5, { align: 'right' });
                                        doc.text(`Client: ${cm.clientName}`, pageW - margin, y + 10, { align: 'right' });
                                        y += 16;
                                        doc.setDrawColor(15, 23, 42);
                                        doc.setLineWidth(0.5);
                                        doc.line(margin, y, pageW - margin, y);
                                        y += 7;

                                        // Title pill
                                        const titleText = cm.title.toUpperCase();
                                        doc.setFontSize(10);
                                        doc.setFont('helvetica', 'bold');
                                        doc.setTextColor(255, 255, 255);
                                        const titleW = Math.min(doc.getTextWidth(titleText) + 14, contentW);
                                        const titleX = (pageW - titleW) / 2;
                                        doc.setFillColor(15, 23, 42);
                                        doc.roundedRect(titleX, y, titleW, 8, 2, 2, 'F');
                                        doc.text(titleText, pageW / 2, y + 5.5, { align: 'center' });
                                        y += 14;

                                        // Body
                                        doc.setFont('helvetica', 'normal');
                                        doc.setTextColor(30, 41, 59);
                                        const lines = cm.body.split('\n');
                                        for (const line of lines) {
                                            const t = line.trim();
                                            if (t === '') { y += 3; continue; }
                                            if (/^\d+\.\s+[A-Z]/.test(t)) {
                                                // Section heading
                                                doc.setFontSize(8);
                                                doc.setFont('helvetica', 'bold');
                                                doc.setTextColor(15, 23, 42);
                                                doc.text(t.toUpperCase(), margin, y);
                                                y += 2;
                                                doc.setDrawColor(226, 232, 240);
                                                doc.setLineWidth(0.2);
                                                doc.line(margin, y, pageW - margin, y);
                                                y += 5;
                                            } else {
                                                const indent = /^[a-z]\)|^\d+\.\s/.test(t) ? margin + 5 : margin;
                                                doc.setFontSize(7.5);
                                                doc.setFont('helvetica', 'normal');
                                                doc.setTextColor(30, 41, 59);
                                                const wrapped = doc.splitTextToSize(t, contentW - (indent - margin));
                                                doc.text(wrapped, indent, y);
                                                y += wrapped.length * 4;
                                            }
                                            if (y > pageH - margin) break;
                                        }

                                        // Signature block
                                        if (y < pageH - 30) {
                                            y = Math.max(y + 6, pageH - 30);
                                            doc.setFontSize(7.5);
                                            doc.setFont('helvetica', 'normal');
                                            doc.setTextColor(71, 85, 105);
                                            const colW = contentW / 2 - 5;
                                            doc.text('_________________________', margin, y);
                                            doc.text('_________________________', margin + colW + 10, y);
                                            y += 4;
                                            doc.text('Client Signature', margin, y);
                                            doc.text('Authorized Representative', margin + colW + 10, y);
                                            y += 4;
                                            doc.text('Date: ___________________', margin, y);
                                        }

                                        doc.save(`Contract-${cm.clientName.replace(/\s+/g, '_')}.pdf`);
                                    }}
                                    style={{ padding: '7px 14px', background: 'rgba(34,197,94,0.25)', color: '#bbf7d0', border: '1px solid rgba(34,197,94,0.4)', borderRadius: 8, cursor: 'pointer', fontSize: 12, fontWeight: 700 }}
                                >⬇ Download PDF</button>
                                <button
                                    onClick={() => setContractModal(null)}
                                    style={{ background: 'none', border: 'none', color: 'rgba(255,255,255,0.65)', fontSize: 22, cursor: 'pointer', padding: '0 4px', lineHeight: 1 }}
                                >×</button>
                            </div>
                        </div>

                        {/* Modal body */}
                        <div style={{ flex: 1, overflow: 'auto', padding: '28px 32px' }}>
                            {contractEditMode ? (
                                /* ── Edit mode ── */
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                                    <div>
                                        <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#374151', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 6 }}>Contract Title</label>
                                        <input
                                            value={contractDraftTitle}
                                            onChange={e => setContractDraftTitle(e.target.value)}
                                            style={{ width: '100%', padding: '11px 14px', borderRadius: 10, border: '1px solid #d1d5db', fontSize: 14, color: '#111827' }}
                                        />
                                    </div>
                                    <div>
                                        <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#374151', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 6 }}>Contract Body</label>
                                        <textarea
                                            value={contractDraftBody}
                                            onChange={e => setContractDraftBody(e.target.value)}
                                            rows={20}
                                            style={{ width: '100%', padding: '11px 14px', borderRadius: 10, border: '1px solid #d1d5db', fontSize: 13, fontFamily: 'monospace', lineHeight: 1.75, color: '#111827', resize: 'vertical' }}
                                        />
                                    </div>
                                    <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
                                        <button
                                            onClick={() => setContractEditMode(false)}
                                            style={{ padding: '9px 18px', background: '#f1f5f9', border: 'none', borderRadius: 8, cursor: 'pointer', fontSize: 13, color: '#374151', fontWeight: 600 }}
                                        >Cancel</button>
                                        <button
                                            disabled={isSavingContract}
                                            onClick={async () => {
                                                if (!contractDraftTitle.trim() || !contractDraftBody.trim()) return;
                                                setIsSavingContract(true);
                                                try {
                                                    const res = await fetch(`${API_BASE}/contracts.php`, {
                                                        method: 'PUT',
                                                        headers: { 'Content-Type': 'application/json' },
                                                        credentials: 'include',
                                                        body: JSON.stringify({ id: contractModal.contractId, title: contractDraftTitle.trim(), body: contractDraftBody.trim() })
                                                    });
                                                    const d = await res.json();
                                                    if (d.success) {
                                                        setContractModal(prev => prev ? { ...prev, title: contractDraftTitle.trim(), body: contractDraftBody.trim() } : prev);
                                                        setContractEditMode(false);
                                                        void notifySuccess('Contract saved.');
                                                    } else {
                                                        void notifyError(d.message || 'Failed to save contract.');
                                                    }
                                                } catch { void notifyError('Network error saving contract.'); }
                                                finally { setIsSavingContract(false); }
                                            }}
                                            style={{ padding: '9px 22px', background: '#1e3a8a', color: '#fff', border: 'none', borderRadius: 8, cursor: isSavingContract ? 'not-allowed' : 'pointer', fontSize: 13, fontWeight: 700, opacity: isSavingContract ? 0.7 : 1 }}
                                        >{isSavingContract ? 'Saving…' : 'Save Changes'}</button>
                                    </div>
                                </div>
                            ) : (
                                /* ── Preview mode (professional styled) ── */
                                <div id="contract-preview-content">
                                    {/* Letterhead */}
                                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 28, paddingBottom: 20, borderBottom: '2px solid #0f172a' }}>
                                        <div>
                                            <div style={{ fontSize: 22, fontWeight: 900, color: '#0f172a', letterSpacing: '-0.02em', lineHeight: 1.1 }}>LLB Accountants</div>
                                            <div style={{ fontSize: 12, color: '#475569', marginTop: 4 }}>Professional Accounting Services</div>
                                        </div>
                                        <div style={{ textAlign: 'right', fontSize: 11, color: '#64748b', lineHeight: 1.7 }}>
                                            <div style={{ fontWeight: 700, color: '#0f172a', fontSize: 13 }}>CONTRACT #{contractModal.contractId}</div>
                                            <div>{new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}</div>
                                        </div>
                                    </div>

                                    {/* Title block */}
                                    <div style={{ textAlign: 'center', marginBottom: 28 }}>
                                        <div style={{ display: 'inline-block', background: '#0f172a', color: '#fff', padding: '8px 28px', borderRadius: 6, fontSize: 13, fontWeight: 800, letterSpacing: '0.06em', textTransform: 'uppercase' }}>
                                            {contractModal.title}
                                        </div>
                                    </div>

                                    {/* Body — parse sections */}
                                    <div style={{ fontSize: 13.5, lineHeight: 1.9, color: '#1e293b' }}>
                                        {contractModal.body.split('\n').map((line, i) => {
                                            const trimmed = line.trim();
                                            if (trimmed === '') return <div key={i} style={{ height: 10 }} />;
                                            // Section heading: line like "1. SCOPE..." or "2. TERMS..."
                                            if (/^\d+\.\s+[A-Z]/.test(trimmed)) {
                                                return <div key={i} style={{ fontWeight: 800, color: '#0f172a', fontSize: 13, textTransform: 'uppercase', letterSpacing: '0.04em', marginTop: 22, marginBottom: 8, borderBottom: '1px solid #e2e8f0', paddingBottom: 4 }}>{trimmed}</div>;
                                            }
                                            // Sub-clause: a) b) c)
                                            if (/^[a-z]\)/.test(trimmed)) {
                                                return <div key={i} style={{ paddingLeft: 20, color: '#334155' }}>{trimmed}</div>;
                                            }
                                            // Numbered service list
                                            if (/^\d+\.\s/.test(trimmed) && !/[A-Z]{3,}/.test(trimmed)) {
                                                return <div key={i} style={{ paddingLeft: 20, color: '#334155' }}>{trimmed}</div>;
                                            }
                                            // Signature line
                                            if (/^_{5,}/.test(trimmed)) {
                                                return <div key={i} style={{ marginTop: 8, fontFamily: 'monospace', color: '#475569', fontSize: 13 }}>{trimmed}</div>;
                                            }
                                            return <div key={i} style={{ marginBottom: 2 }}>{trimmed}</div>;
                                        })}
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* Modal footer */}
                        {!contractEditMode && (
                            <div style={{ padding: '14px 28px 18px', borderTop: '1px solid #e2e8f0', display: 'flex', justifyContent: 'flex-end', flexShrink: 0 }}>
                                <button
                                    onClick={() => { setContractModal(null); setSuccess('Client and contract created. Go to Projects to start the project.'); }}
                                    style={{ padding: '9px 22px', background: '#1e3a8a', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer', fontSize: 13, fontWeight: 700 }}
                                >Done</button>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </Layout>
    );
}

function buildContractPrintHtml(title: string, body: string, clientName: string): string {
    const rows = body.split('\n').map(line => {
        const t = line.trim();
        if (t === '') return '<div style="height:10px"></div>';
        if (/^\d+\.\s+[A-Z]/.test(t)) return `<h3 style="font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:.04em;border-bottom:1px solid #e2e8f0;padding-bottom:3px;margin:18px 0 6px">${t}</h3>`;
        if (/^[a-z]\)/.test(t)) return `<p style="padding-left:18px;margin:2px 0;color:#334155">${t}</p>`;
        if (/^_{5,}/.test(t)) return `<p style="font-family:monospace;color:#475569;margin:4px 0">${t}</p>`;
        return `<p style="margin:2px 0">${t}</p>`;
    }).join('');

    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title><style>
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:210mm;height:297mm}
body{font-family:"Segoe UI",system-ui,sans-serif;font-size:11px;line-height:1.6;color:#1e293b;background:#fff}
.page{width:210mm;min-height:297mm;max-height:297mm;padding:14mm 16mm;overflow:hidden;display:flex;flex-direction:column}
.letterhead{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0f172a;padding-bottom:10px;margin-bottom:14px}
.firm-name{font-size:17px;font-weight:900;color:#0f172a;letter-spacing:-.02em}
.firm-sub{font-size:9px;color:#64748b;margin-top:2px}
.meta{text-align:right;font-size:9px;color:#64748b;line-height:1.5}
.meta strong{color:#0f172a;font-size:10px}
.title-block{text-align:center;margin-bottom:14px}
.title-pill{display:inline-block;background:#0f172a;color:#fff;padding:4px 20px;border-radius:4px;font-size:10px;font-weight:800;letter-spacing:.06em;text-transform:uppercase}
.body-content{flex:1;font-size:10.5px;line-height:1.55}
.body-content h3{font-size:9px;font-weight:800;text-transform:uppercase;letter-spacing:.04em;border-bottom:1px solid #e2e8f0;padding-bottom:2px;margin:10px 0 4px}
.body-content p{margin:1px 0}
.sig-block{margin-top:auto;padding-top:10px;border-top:1px solid #e2e8f0;font-size:9px;color:#475569}
@media print{
  body{-webkit-print-color-adjust:exact;print-color-adjust:exact}
  @page{size:A4 portrait;margin:0}
  .page{page-break-after:avoid;page-break-inside:avoid}
}
</style></head><body>
<div class="page">
<div class="letterhead">
  <div><div class="firm-name">LLB Accountants</div><div class="firm-sub">Professional Accounting Services</div></div>
  <div class="meta"><strong>${title}</strong><br>${new Date().toLocaleDateString('en-US',{year:'numeric',month:'long',day:'numeric'})}<br>Client: ${clientName}</div>
</div>
<div class="title-block"><span class="title-pill">${title}</span></div>
<div class="body-content">${rows}</div>
</div></body></html>`;
}
