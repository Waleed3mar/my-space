import React, { useState, useEffect } from 'react';
import { useSettings } from '../context/SettingsContext';
import { API_BASE } from '../config';
import { MissingDimensionsModal } from './MissingDimensionsModal';
import PluginsManager from './PluginsManager';
import DesktopSyncSettings from './DesktopSyncSettings';
import { confirmActivity, notifyActivity } from '../lib/activityCenter';
import { useHomeSettingsConfig } from '../hooks/useHomeSettingsConfig';
import { NavSurfaceIcon } from './icons/ToolbarIcons.jsx';

const requireApiSuccess = async (response, fallbackMessage) => {
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(data.detail || fallbackMessage || `Request failed (${response.status})`);
    }
    return data;
};

const SETTINGS_NAV_GROUPS = [
    {
        label: 'Appearance',
        items: [
            { id: 'appearance_general', label: 'General' },
            { id: 'appearance_layout', label: 'Layout & Cards' },
            { id: 'appearance_motion', label: 'Motion & Brand' },
        ],
    },
    {
        label: 'Library',
        items: [
            { id: 'gallery', label: 'Gallery' },
            { id: 'character_details', label: 'Character Details' },
            { id: 'home_dashboard', label: 'Home' },
            { id: 'sources_manager', label: 'Sources & Metadata' },
        ],
    },
    {
        label: 'System',
        items: [
            { id: 'desktop_sync', label: 'Desktop Sync' },
            { id: 'plugins', label: 'Plugins' },
        ],
    },
    {
        label: 'Advanced',
        items: [
            { id: 'advanced_css', label: 'Custom CSS' },
            { id: 'data_integrity', label: 'Data Integrity' },
        ],
    },
];

const APPEARANCE_PAGE_META = {
    appearance_general: {
        eyebrow: 'Appearance',
        title: 'General',
        description: 'Theme, language, typography, and application identity.',
    },
    appearance_layout: {
        eyebrow: 'Appearance',
        title: 'Layout & Cards',
        description: 'Top navigation bar, shared corner language, entity surfaces, and card presentation.',
    },
    appearance_motion: {
        eyebrow: 'Appearance',
        title: 'Motion & Brand',
        description: 'Navigation motion, opening transitions, and animated brand identity.',
    },
    advanced_css: {
        eyebrow: 'Advanced',
        title: 'Custom CSS',
        description: 'Fine-grained visual overrides for advanced customization.',
    },
};

const SettingsDashboard = () => {
    const { globalSettings, updateGlobalSettings, gallerySettings, updateGallerySettings, resetGalleryBarSizes } = useSettings();
    const [activeTab, setActiveTab] = useState('appearance_general');
    const [showMissingDimsModal, setShowMissingDimsModal] = useState(false);
    const [showRoundedAdvanced, setShowRoundedAdvanced] = useState(false);
    const roundedUI = globalSettings.roundedUI || { enabled: false, radius: 16, overrides: { activityBar: 'inherit', galleryToolbar: 'inherit' } };
    const topNavBar = {
        displayMode: globalSettings.topNavBar?.displayMode === 'icons' ? 'icons' : 'text',
        expandOnHover: globalSettings.topNavBar?.expandOnHover ?? true,
        hoverLabelBelow: globalSettings.topNavBar?.hoverLabelBelow ?? false,
        showActiveLabel: globalSettings.topNavBar?.showActiveLabel ?? true,
    };
    const updateTopNavBar = (updates) => updateGlobalSettings({
        topNavBar: {
            ...topNavBar,
            ...updates,
        },
    });
    const cardPresentation = globalSettings.cardPresentation || {
        style: 'bordered',
        hover: 'zoom',
        radius: 16,
        sections: {
            gallery: { style: 'inherit', hover: 'inherit', radius: 'inherit' },
            characters: { style: 'inherit', hover: 'inherit', radius: 'inherit' },
        },
    };

    const updateCardPresentation = (updates) => updateGlobalSettings({
        cardPresentation: {
            ...cardPresentation,
            ...updates,
        },
    });

    const updateSectionCardPresentation = (section, updates) => updateGlobalSettings({
        cardPresentation: {
            ...cardPresentation,
            sections: {
                ...(cardPresentation.sections || {}),
                [section]: {
                    ...(cardPresentation.sections?.[section] || {}),
                    ...updates,
                },
            },
        },
    });
    const { homeConfig, homeSaveError, saveHomeConfig } = useHomeSettingsConfig();
    
    // Management States
    const [scanLocations, setScanLocations] = useState([]);
    const [sourceAddBusy, setSourceAddBusy] = useState(false);
    const [visualDetailGroups, setVisualDetailGroups] = useState([]);
    const [newVisualDetailGroup, setNewVisualDetailGroup] = useState('');
    const [visualDetailGroupEdits, setVisualDetailGroupEdits] = useState({});
    const [visualDetailGroupError, setVisualDetailGroupError] = useState('');

    const [isGenerating, setIsGenerating] = useState(false);
    
    // Remote Data for Selectors
    const [availableAlbums, setAvailableAlbums] = useState([]);
    const [availableTags, setAvailableTags] = useState([]);
    const [availableBrandFonts, setAvailableBrandFonts] = useState([]);

    useEffect(() => {
        const loadManagementData = async () => {
             try {
                 const [locsRes, detailGroupsRes] = await Promise.all([
                     fetch(`${API_BASE}/api/manage/sources/scan_locations`),
                     fetch(`${API_BASE}/api/character-visual-detail-groups`),
                 ]);
                 const [locs, detailGroups] = await Promise.all([locsRes.json(), detailGroupsRes.json()]);
                 if(Array.isArray(locs)) setScanLocations(locs);
                 if(Array.isArray(detailGroups)) setVisualDetailGroups(detailGroups);
             } catch(err) { console.error("Management fetch error", err); }
        };
        loadManagementData();
        
        // Load Albums and Tags for purely Frontend Dropdowns
        fetch(`${API_BASE}/api/media/albums`).then(r => r.json()).then(data => { if(data.albums) setAvailableAlbums(data.albums); }).catch(()=>{});
        fetch(`${API_BASE}/api/media/tags`).then(r => r.json()).then(data => { if(data.tags) setAvailableTags(data.tags); }).catch(()=>{});
        fetch(`${API_BASE}/api/fonts`).then(r => r.json()).then(data => { if(Array.isArray(data.fonts)) setAvailableBrandFonts(data.fonts); }).catch(()=>{});

        // Check if Generating
        const checkGenerating = async () => {
            try {
                 const res = await fetch(`${API_BASE}/api/tasks/generate_thumbnails/status`);
                 const data = await res.json();
                 setIsGenerating(data.is_running);
            } catch {
                 // ignore
            }
        };

        checkGenerating();
        const taskInterval = setInterval(checkGenerating, 3000);
        return () => clearInterval(taskInterval);
    }, []);

    // eslint-disable-next-line
    const saveScanLocations = async (newLocations) => {
        setScanLocations(newLocations);
        await fetch(`${API_BASE}/api/settings/scan_locations`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ value: JSON.stringify(newLocations) })
        });
    };

    const refreshVisualDetailGroups = async () => {
        const response = await fetch(`${API_BASE}/api/character-visual-detail-groups`);
        const data = await requireApiSuccess(response, 'Failed to load visual-detail groups');
        setVisualDetailGroups(Array.isArray(data) ? data : []);
    };

    const createVisualDetailGroup = async () => {
        const name = newVisualDetailGroup.trim();
        if (!name) return;
        setVisualDetailGroupError('');
        try {
            await requireApiSuccess(await fetch(`${API_BASE}/api/character-visual-detail-groups`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name }),
            }), 'Failed to create group');
            setNewVisualDetailGroup('');
            await refreshVisualDetailGroups();
        } catch (error) {
            setVisualDetailGroupError(error.message);
        }
    };

    const renameVisualDetailGroup = async (group) => {
        const name = String(visualDetailGroupEdits[group.id] ?? group.name).trim();
        if (!name || name === group.name) return;
        setVisualDetailGroupError('');
        try {
            await requireApiSuccess(await fetch(`${API_BASE}/api/character-visual-detail-groups/${group.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name }),
            }), 'Failed to rename group');
            setVisualDetailGroupEdits(current => {
                const next = { ...current };
                delete next[group.id];
                return next;
            });
            await refreshVisualDetailGroups();
        } catch (error) {
            setVisualDetailGroupError(error.message);
        }
    };

    const deleteVisualDetailGroup = async (group) => {
        if (group.is_system) return;
        setVisualDetailGroupError('');
        try {
            await requireApiSuccess(await fetch(`${API_BASE}/api/character-visual-detail-groups/${group.id}`, { method: 'DELETE' }), 'Failed to delete group');
            await refreshVisualDetailGroups();
        } catch (error) {
            setVisualDetailGroupError(error.message);
        }
    };

    const addFolderSource = async () => {
        if (sourceAddBusy) return;
        setSourceAddBusy(true);
        try {
            let folderPath = '';
            if (window.electronAPI?.selectFolder) {
                folderPath = await window.electronAPI.selectFolder();
            } else {
                const picker = await requireApiSuccess(await fetch(`${API_BASE}/api/browse_folder`), 'Folder picker is unavailable.');
                folderPath = picker.path || '';
            }
            if (!folderPath) return;

            const added = await requireApiSuccess(await fetch(`${API_BASE}/api/manage/sources/scan_locations`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    path: folderPath,
                    images_enabled: true,
                    videos_enabled: true,
                    is_active: true,
                    include_subfolders: true,
                }),
            }), 'Could not add the media folder.');
            const normalizedPath = added.path || folderPath;
            setScanLocations(previous => [{
                id: added.id,
                path: normalizedPath,
                images_enabled: 1,
                videos_enabled: 1,
                is_active: 1,
                include_subfolders: 1,
            }, ...previous]);
            notifyActivity({
                level: 'success',
                source: 'Settings',
                title: 'Media folder added',
                message: 'Source saved. Scan it when you are ready.',
            });
        } catch (error) {
            notifyActivity({ level: 'error', source: 'Settings', title: 'Could not add media folder', message: error.message || 'Folder source creation failed.' });
        } finally {
            setSourceAddBusy(false);
        }
    };

    const queueMediaOperation = async ({ endpoint, title, message, body }) => {
        try {
            const response = await fetch(`${API_BASE}${endpoint}`, {
                method: 'POST',
                ...(body ? {
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(body),
                } : {}),
            });
            await requireApiSuccess(response, `${title} could not be queued.`);
            setIsGenerating(true);
            window.dispatchEvent(new Event('my-space-task-queue-changed'));
            notifyActivity({ level: 'success', source: 'Settings', title, message });
        } catch (error) {
            notifyActivity({ level: 'error', source: 'Settings', title: `${title} failed`, message: error.message });
        }
    };

    const scanFolderSource = async (loc) => {
        await queueMediaOperation({
            endpoint: `/api/tasks/scan_sources/${loc.id}`,
            title: 'Media source scan',
            message: `Queued only for ${loc.path}`,
        });
    };

    const removeFolderSource = async (loc) => {
        const removeSource = await confirmActivity(
            `Remove “${loc.path}” from Sources Manager? Files on the drive will stay untouched.`,
            {
                title: 'Remove media source',
                confirmLabel: 'Continue',
                cancelLabel: 'Cancel',
                tone: 'danger',
            },
        );
        if (!removeSource) return;

        const removeIndexedMedia = await confirmActivity(
            'Also remove this folder’s indexed media records, thumbnails, hover previews, and generated cache from My Space? Original media files will not be deleted.',
            {
                title: 'Clean media from this source?',
                confirmLabel: 'Remove media + cache',
                cancelLabel: 'Keep indexed media',
                tone: 'warning',
            },
        );

        try {
            const data = await requireApiSuccess(await fetch(
                `${API_BASE}/api/manage/sources/scan_locations/${loc.id}?remove_media=${removeIndexedMedia ? 'true' : 'false'}`,
                { method: 'DELETE' },
            ), 'Could not remove the media source.');
            setScanLocations(previous => previous.filter(item => item.id !== loc.id));
            notifyActivity({
                level: 'success',
                source: 'Settings',
                title: 'Media source removed',
                message: removeIndexedMedia
                    ? `${data.removed_media_records || 0} indexed media records and their generated cache were removed. Original files were kept.`
                    : 'Indexed media was kept in the library. Clean Ghosts can remove it later if you choose.',
            });
        } catch (error) {
            notifyActivity({ level: 'error', source: 'Settings', title: 'Could not remove media source', message: error.message });
        }
    };

    const updateFolderSource = async (loc, changes) => {
        const next = { ...loc, ...changes };
        try {
            await requireApiSuccess(await fetch(`${API_BASE}/api/manage/sources/scan_locations/${loc.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(next),
            }), 'Could not update the media source.');
            setScanLocations(previous => previous.map(item => item.id === loc.id ? {
                ...item,
                ...Object.fromEntries(Object.entries(changes).map(([key, value]) => [key, typeof value === 'boolean' ? (value ? 1 : 0) : value])),
            } : item));
        } catch (error) {
            notifyActivity({ level: 'error', source: 'Settings', title: 'Media source update failed', message: error.message });
        }
    };

    const cleanGhostMedia = async () => {
        const confirmed = await confirmActivity(
            'Remove source-managed media records and generated cache that no longer belong to any source, plus missing source-managed files from sources that are currently reachable? Imports and tool-owned media outside Sources Manager are left alone. Original media files are never deleted.',
            {
                title: 'Clean ghost media',
                confirmLabel: 'Clean Ghosts',
                cancelLabel: 'Cancel',
                tone: 'warning',
            },
        );
        if (!confirmed) return;
        await queueMediaOperation({
            endpoint: '/api/maintenance/clean-ghosts',
            title: 'Ghost cleanup',
            message: 'Queued. The activity bar will show progress and the final removed-record count.',
        });
    };

    const clearGeneratedMediaCache = async () => {
        const confirmed = await confirmActivity(
            'Clear generated thumbnails, hover previews, browser image derivatives, and seekable video proxies? Original media and library records stay untouched.',
            {
                title: 'Clear generated media cache',
                confirmLabel: 'Clear cache',
                cancelLabel: 'Cancel',
                tone: 'warning',
            },
        );
        if (!confirmed) return;
        try {
            const data = await requireApiSuccess(
                await fetch(`${API_BASE}/api/maintenance/clear-derived-cache`, { method: 'POST' }),
                'Cache cleanup failed',
            );
            const removed = data.removed || {};
            notifyActivity({
                level: 'success',
                source: 'Settings',
                title: 'Generated media cache cleared',
                message: `Thumbnails ${removed.thumbnails || 0} · previews ${removed.previews || 0} · browser images ${removed.browser_images || 0} · browser videos ${removed.browser_videos || 0}`,
            });
        } catch (error) {
            notifyActivity({ level: 'error', source: 'Settings', title: 'Cache cleanup failed', message: error.message });
        }
    };

    return (
        <div className="settings-shell flex h-full w-full overflow-hidden text-slate-200">
            <aside className="settings-sidebar shrink-0">
                <div className="settings-sidebar__header">
                    <span className="settings-sidebar__kicker">Workspace</span>
                    <h2>SETTINGS</h2>
                    <p>Customize the interface, library behavior, processing, and advanced tools.</p>
                </div>
                <nav className="settings-sidebar__nav hide-scrollbar scroll-smooth" aria-label="Settings sections">
                    {SETTINGS_NAV_GROUPS.map(group => (
                        <section key={group.label} className="settings-nav-group">
                            <div className="settings-nav-group__label">{group.label}</div>
                            <div className="settings-nav-group__items">
                                {group.items.map(item => {
                                    const active = activeTab === item.id;
                                    const busy = item.id === 'sources_manager' && isGenerating;
                                    return (
                                        <button
                                            key={item.id}
                                            type="button"
                                            onClick={() => setActiveTab(item.id)}
                                            className={`settings-nav-item ${active ? 'is-active' : ''}`}
                                            aria-current={active ? 'page' : undefined}
                                        >
                                            <span className="settings-nav-item__marker" aria-hidden="true" />
                                            <span>{item.label}</span>
                                            {busy && <span className="settings-nav-item__busy" title="Processing is active" />}
                                        </button>
                                    );
                                })}
                            </div>
                        </section>
                    ))}
                </nav>
            </aside>

            {/* Content Panel */}
            <div className="settings-content flex-1 overflow-y-auto">
                <div className="settings-content__inner">
                    
                    {['appearance_general', 'appearance_layout', 'appearance_motion', 'advanced_css'].includes(activeTab) && (
                        <div className="settings-page space-y-8 animate-fade-in">
                            <header className="settings-page-header">
                                <span>{APPEARANCE_PAGE_META[activeTab]?.eyebrow}</span>
                                <h3>{APPEARANCE_PAGE_META[activeTab]?.title}</h3>
                                <p>{APPEARANCE_PAGE_META[activeTab]?.description}</p>
                            </header>
                            
                            <div className="space-y-6">
                                <div className={`settings-row flex justify-between items-center ${activeTab === 'appearance_general' ? '' : 'hidden'}`}>
                                    <div>
                                        <h4 className="font-medium text-lg">Language</h4>
                                        <p className="text-sm text-slate-400 mt-1">Select application interface language.</p>
                                    </div>
                                    <select 
                                        value={globalSettings.language}
                                        onChange={(e) => updateGlobalSettings({ language: e.target.value })}
                                        className="bg-neutral-800 border border-white/10 rounded-lg px-4 py-2 focus:border-indigo-500 outline-none"
                                    >
                                        <option value="en">English (Default)</option>
                                        <option value="ar">Arabic (العربية)</option>
                                    </select>
                                </div>

                                <div className={`settings-row flex justify-between items-center ${activeTab === 'appearance_general' ? '' : 'hidden'}`}>
                                    <div>
                                        <h4 className="font-medium text-lg">Application Theme</h4>
                                        <p className="text-sm text-slate-400 mt-1">Choose your primary aesthetic.</p>
                                    </div>
                                    <select 
                                        value={globalSettings.theme}
                                        onChange={(e) => updateGlobalSettings({ theme: e.target.value })}
                                        className="bg-neutral-800 border border-white/10 rounded-lg px-4 py-2 focus:border-indigo-500 outline-none"
                                    >
                                        <option value="dark_default">Dark Default</option>
                                        <option value="white_default">Light Default (Beta)</option>
                                        <option value="apple_glass">Apple Glass (Transparent)</option>
                                    </select>
                                </div>

                                <div className={`appearance-setting-card p-6 ${activeTab === 'appearance_general' ? '' : 'hidden'}`}>
                                    <div className="flex flex-wrap items-start justify-between gap-6">
                                        <div>
                                            <h4 className="font-medium text-lg">Application Icon</h4>
                                            <p className="text-sm mt-1 appearance-setting-muted">Choose the icon used by the desktop window and browser tab.</p>
                                        </div>
                                        <div className="grid grid-cols-2 gap-3">
                                            {[
                                                { id: 'transparent', label: 'Transparent', src: '/app-icons/transpIco.png' },
                                                { id: 'black', label: 'Black plate', src: '/app-icons/blackicon.png' },
                                            ].map(option => {
                                                const active = (globalSettings.appIconVariant || 'transparent') === option.id;
                                                return (
                                                    <button
                                                        key={option.id}
                                                        type="button"
                                                        onClick={() => updateGlobalSettings({ appIconVariant: option.id })}
                                                        className={`appearance-icon-option ${active ? 'is-active' : ''}`}
                                                        aria-pressed={active}
                                                        title={option.label}
                                                    >
                                                        <span className={`appearance-icon-option__preview ${option.id === 'black' ? 'has-dark-plate' : ''}`}>
                                                            <img src={option.src} alt="" />
                                                        </span>
                                                        <span>{option.label}</span>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>
                                </div>

                                <div className={`appearance-setting-card p-6 space-y-5 ${activeTab === 'appearance_layout' ? '' : 'hidden'}`}>
                                    <div>
                                        <h4 className="font-medium text-lg">Top Navigation Bar</h4>
                                        <p className="text-sm mt-1 appearance-setting-muted">Choose whether the primary top navigation bar displays section names or compact icons.</p>
                                    </div>

                                    <div className="appearance-nav-mode-grid">
                                        <button
                                            type="button"
                                            onClick={() => updateTopNavBar({ displayMode: 'text' })}
                                            className={`appearance-nav-mode-option ${topNavBar.displayMode === 'text' ? 'is-active' : ''}`}
                                            aria-pressed={topNavBar.displayMode === 'text'}
                                        >
                                            <span className="appearance-nav-mode-option__preview" aria-hidden="true">
                                                <span className="appearance-nav-mode-option__pill is-active">Home</span>
                                                <span className="appearance-nav-mode-option__pill">Gallery</span>
                                                <span className="appearance-nav-mode-option__pill">Tags</span>
                                            </span>
                                            <div>
                                                <div className="appearance-nav-mode-option__title">Section names</div>
                                                <div className="appearance-nav-mode-option__desc">Show full section titles in the top bar.</div>
                                            </div>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => updateTopNavBar({ displayMode: 'icons' })}
                                            className={`appearance-nav-mode-option ${topNavBar.displayMode === 'icons' ? 'is-active' : ''}`}
                                            aria-pressed={topNavBar.displayMode === 'icons'}
                                        >
                                            <span className="appearance-nav-mode-option__preview" aria-hidden="true">
                                                <span className="appearance-nav-mode-option__pill is-icon is-active">
                                                    <NavSurfaceIcon surfaceId="home" />
                                                </span>
                                                <span className="appearance-nav-mode-option__pill is-icon">
                                                    <NavSurfaceIcon surfaceId="gallery" />
                                                </span>
                                                <span className="appearance-nav-mode-option__pill is-icon">
                                                    <NavSurfaceIcon surfaceId="settings" />
                                                </span>
                                            </span>
                                            <div>
                                                <div className="appearance-nav-mode-option__title">Icons</div>
                                                <div className="appearance-nav-mode-option__desc">Use compact section icons with optional labels.</div>
                                            </div>
                                        </button>
                                    </div>

                                    {topNavBar.displayMode === 'icons' && (
                                        <div className="appearance-nav-suboptions">
                                            <div className="appearance-nav-suboption-row">
                                                <div>
                                                    <div className="font-medium text-sm">Show name on hover</div>
                                                    <p className="text-xs mt-0.5 appearance-setting-muted">Show a section's name when hovering over its icon (holds briefly before closing while moving between icons).</p>
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() => updateTopNavBar({ expandOnHover: !topNavBar.expandOnHover })}
                                                    className={`settings-toggle ${topNavBar.expandOnHover ? 'is-on' : ''}`}
                                                    aria-pressed={topNavBar.expandOnHover}
                                                    aria-label="Show section name on hover"
                                                >
                                                    <span />
                                                </button>
                                            </div>

                                            <div className={`appearance-nav-suboption-row ${!topNavBar.expandOnHover ? 'is-disabled' : ''}`}>
                                                <div>
                                                    <div className="font-medium text-sm">Show hover name below icon</div>
                                                    <p className="text-xs mt-0.5 appearance-setting-muted">Display the hovered section's name in a floating pill underneath the icon instead of beside it.</p>
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() => updateTopNavBar({ hoverLabelBelow: !topNavBar.hoverLabelBelow })}
                                                    className={`settings-toggle ${topNavBar.hoverLabelBelow ? 'is-on' : ''}`}
                                                    aria-pressed={topNavBar.hoverLabelBelow}
                                                    aria-label="Show hover name below icon"
                                                    disabled={!topNavBar.expandOnHover}
                                                >
                                                    <span />
                                                </button>
                                            </div>

                                            <div className="appearance-nav-suboption-row">
                                                <div>
                                                    <div className="font-medium text-sm">Show active section name</div>
                                                    <p className="text-xs mt-0.5 appearance-setting-muted">Keep the currently open section's name visible next to its icon.</p>
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() => updateTopNavBar({ showActiveLabel: !topNavBar.showActiveLabel })}
                                                    className={`settings-toggle ${topNavBar.showActiveLabel ? 'is-on' : ''}`}
                                                    aria-pressed={topNavBar.showActiveLabel}
                                                    aria-label="Show active section name"
                                                >
                                                    <span />
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </div>

                                <div className={`appearance-setting-card p-6 ${activeTab === 'appearance_layout' ? '' : 'hidden'}`}>
                                    <div className="flex items-start justify-between gap-6">
                                        <div>
                                            <h4 className="font-medium text-lg">Rounded UI</h4>
                                            <p className="text-sm mt-1 appearance-setting-muted">Use one shared corner language across supported surfaces.</p>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => updateGlobalSettings({ roundedUI: { ...roundedUI, enabled: !roundedUI.enabled } })}
                                            className={`settings-toggle ${roundedUI.enabled ? 'is-on' : ''}`}
                                            aria-pressed={roundedUI.enabled}
                                            title="Toggle Rounded UI"
                                        >
                                            <span />
                                        </button>
                                    </div>

                                    <div className="mt-5 grid gap-4 md:grid-cols-[1fr_auto] md:items-end">
                                        <label className="block">
                                            <span className="appearance-setting-label">Corner radius</span>
                                            <div className="mt-2 flex items-center gap-3">
                                                <input
                                                    type="range"
                                                    min="0"
                                                    max="32"
                                                    step="1"
                                                    value={roundedUI.radius ?? 16}
                                                    onChange={(e) => updateGlobalSettings({ roundedUI: { ...roundedUI, radius: Number(e.target.value) } })}
                                                    className="appearance-range flex-1"
                                                />
                                                <span className="appearance-value-chip">{roundedUI.radius ?? 16}px</span>
                                            </div>
                                        </label>
                                        <button
                                            type="button"
                                            onClick={() => setShowRoundedAdvanced(value => !value)}
                                            className={`appearance-advanced-button ${showRoundedAdvanced ? 'is-open' : ''}`}
                                            aria-expanded={showRoundedAdvanced}
                                        >
                                            Advanced
                                        </button>
                                    </div>

                                    {showRoundedAdvanced && (
                                        <div className="appearance-advanced-panel mt-4">
                                            <div>
                                                <strong>Activity Center bar</strong>
                                                <p>Override the global value for this component. More component overrides can plug into the same model later.</p>
                                            </div>
                                            <select
                                                value={roundedUI.overrides?.activityBar || 'inherit'}
                                                onChange={(e) => updateGlobalSettings({
                                                    roundedUI: {
                                                        ...roundedUI,
                                                        overrides: {
                                                            ...(roundedUI.overrides || {}),
                                                            activityBar: e.target.value
                                                        }
                                                    }
                                                })}
                                                className="appearance-select"
                                            >
                                                <option value="inherit">Inherit global</option>
                                                <option value="on">Always rounded</option>
                                                <option value="off">Always square</option>
                                            </select>
                                            <div>
                                                <strong>Section command bars</strong>
                                                <p>Apply the same rounded policy to Gallery, Characters, and future shared section toolbars.</p>
                                            </div>
                                            <select
                                                value={roundedUI.overrides?.sectionToolbar || roundedUI.overrides?.galleryToolbar || 'inherit'}
                                                onChange={(e) => updateGlobalSettings({
                                                    roundedUI: {
                                                        ...roundedUI,
                                                        overrides: {
                                                            ...(roundedUI.overrides || {}),
                                                            galleryToolbar: e.target.value,
                                                            sectionToolbar: e.target.value
                                                        }
                                                    }
                                                })}
                                                className="appearance-select"
                                            >
                                                <option value="inherit">Inherit global</option>
                                                <option value="on">Always rounded</option>
                                                <option value="off">Always square</option>
                                            </select>
                                        </div>
                                    )}
                                </div>

                                <div className={`appearance-setting-card p-6 ${activeTab === 'appearance_layout' ? '' : 'hidden'}`}>
                                    <div className="flex items-start justify-between gap-6">
                                        <div>
                                            <h4 className="font-medium text-lg">Entity containers</h4>
                                            <p className="text-sm mt-1 appearance-setting-muted">Control the shared list/table surface used by Media, Characters, Tags, Albums, and future entities.</p>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => updateGlobalSettings({
                                                entityContainers: {
                                                    ...(globalSettings.entityContainers || {}),
                                                    padded: !globalSettings.entityContainers?.padded,
                                                }
                                            })}
                                            className={`settings-toggle ${globalSettings.entityContainers?.padded ? 'is-on' : ''}`}
                                            aria-pressed={Boolean(globalSettings.entityContainers?.padded)}
                                            title="Toggle inset entity containers"
                                        >
                                            <span />
                                        </button>
                                    </div>

                                    <div className="mt-5 grid gap-4 md:grid-cols-[1fr_auto] md:items-end">
                                        <label className="block">
                                            <span className="appearance-setting-label">Container padding</span>
                                            <div className="mt-2 flex items-center gap-3">
                                                <input
                                                    type="range"
                                                    min="0"
                                                    max="32"
                                                    step="1"
                                                    value={globalSettings.entityContainers?.padding ?? 12}
                                                    onChange={(e) => updateGlobalSettings({
                                                        entityContainers: {
                                                            ...(globalSettings.entityContainers || {}),
                                                            padding: Number(e.target.value),
                                                        }
                                                    })}
                                                    className="appearance-range flex-1"
                                                />
                                                <span className="appearance-value-chip">{globalSettings.entityContainers?.padding ?? 12}px</span>
                                            </div>
                                        </label>
                                        <span className="appearance-setting-muted text-xs max-w-52">Flush mode stays full-width and square. Inset mode adds padding and uses the shared corner radius.</span>
                                    </div>
                                </div>

                                <div className={`appearance-setting-card p-6 space-y-5 ${activeTab === 'appearance_layout' ? '' : 'hidden'}`}>
                                    <div>
                                        <h4 className="font-medium text-lg">Card presentation</h4>
                                        <p className="text-sm mt-1 appearance-setting-muted">Set the default card surface, hover motion, and roundness, then override individual sections when needed.</p>
                                    </div>

                                    <div className="appearance-animation-grid">
                                        <label className="appearance-animation-control">
                                            <span>Global card style</span>
                                            <small>Used everywhere unless a section override is set.</small>
                                            <select value={cardPresentation.style || 'bordered'} onChange={event => updateCardPresentation({ style: event.target.value })} className="appearance-select">
                                                <option value="bordered">Bordered</option>
                                                <option value="floating">Floating shadow</option>
                                            </select>
                                        </label>
                                        <label className="appearance-animation-control">
                                            <span>Global card hover</span>
                                            <small>Shared interaction style for card surfaces.</small>
                                            <select value={cardPresentation.hover || 'zoom'} onChange={event => updateCardPresentation({ hover: event.target.value })} className="appearance-select">
                                                <option value="none">None</option>
                                                <option value="zoom">Subtle zoom</option>
                                                <option value="lift">Lift</option>
                                                <option value="glow">Glow</option>
                                            </select>
                                        </label>
                                        <label className="appearance-animation-control">
                                            <span>Global card radius</span>
                                            <small>Default roundness for every section that uses the global value.</small>
                                            <div className="appearance-brand-speed-row">
                                                <input
                                                    type="range"
                                                    min="0"
                                                    max="64"
                                                    step="1"
                                                    value={Number(cardPresentation.radius ?? 16)}
                                                    onChange={event => updateCardPresentation({ radius: Number(event.target.value) })}
                                                    className="appearance-range"
                                                />
                                                <span className="appearance-value-chip">{Number(cardPresentation.radius ?? 16)}px</span>
                                            </div>
                                        </label>
                                    </div>

                                    <div className="flex items-center justify-between gap-4 text-xs appearance-setting-muted">
                                        <span>Local section values take priority over the global card defaults.</span>
                                        <button
                                            type="button"
                                            className="appearance-advanced-button"
                                            onClick={() => updateCardPresentation({
                                                sections: Object.fromEntries(
                                                    Object.entries(cardPresentation.sections || {}).map(([section, settings]) => [
                                                        section,
                                                        { ...settings, radius: 'inherit' },
                                                    ])
                                                ),
                                            })}
                                        >
                                            Use global radius everywhere
                                        </button>
                                    </div>

                                    <div className="grid gap-3 md:grid-cols-2">
                                        {[
                                            ['gallery', 'Gallery'],
                                            ['characters', 'Characters'],
                                        ].map(([section, label]) => {
                                            const sectionSettings = cardPresentation.sections?.[section] || {};
                                            return (
                                                <div key={section} className="rounded-xl border border-white/10 bg-black/20 p-4 space-y-3">
                                                    <div className="font-semibold">{label}</div>
                                                    <label className="block">
                                                        <span className="appearance-setting-label">Style override</span>
                                                        <select value={sectionSettings.style || 'inherit'} onChange={event => updateSectionCardPresentation(section, { style: event.target.value })} className="appearance-select mt-2 w-full">
                                                            <option value="inherit">Inherit global</option>
                                                            <option value="bordered">Bordered</option>
                                                            <option value="floating">Floating shadow</option>
                                                        </select>
                                                    </label>
                                                    <label className="block">
                                                        <span className="appearance-setting-label">Hover override</span>
                                                        <select value={sectionSettings.hover || 'inherit'} onChange={event => updateSectionCardPresentation(section, { hover: event.target.value })} className="appearance-select mt-2 w-full">
                                                            <option value="inherit">Inherit global</option>
                                                            <option value="none">None</option>
                                                            <option value="zoom">Subtle zoom</option>
                                                            <option value="lift">Lift</option>
                                                            <option value="glow">Glow</option>
                                                        </select>
                                                    </label>
                                                    <label className="block">
                                                        <span className="appearance-setting-label">Radius override</span>
                                                        <select
                                                            value={sectionSettings.radius === undefined || sectionSettings.radius === null || sectionSettings.radius === 'inherit' ? 'inherit' : 'local'}
                                                            onChange={event => updateSectionCardPresentation(section, {
                                                                radius: event.target.value === 'inherit'
                                                                    ? 'inherit'
                                                                    : Number(cardPresentation.radius ?? 16),
                                                            })}
                                                            className="appearance-select mt-2 w-full"
                                                        >
                                                            <option value="inherit">Inherit global</option>
                                                            <option value="local">Local override</option>
                                                        </select>
                                                        <div className="mt-2 flex items-center gap-3">
                                                            <input
                                                                type="range"
                                                                min="0"
                                                                max="64"
                                                                step="1"
                                                                value={sectionSettings.radius === undefined || sectionSettings.radius === null || sectionSettings.radius === 'inherit'
                                                                    ? Number(cardPresentation.radius ?? 16)
                                                                    : Number(sectionSettings.radius)}
                                                                onChange={event => updateSectionCardPresentation(section, { radius: Number(event.target.value) })}
                                                                className="appearance-range flex-1"
                                                            />
                                                            <span className="appearance-value-chip">
                                                                {sectionSettings.radius === undefined || sectionSettings.radius === null || sectionSettings.radius === 'inherit'
                                                                    ? `${Number(cardPresentation.radius ?? 16)}px G`
                                                                    : `${Number(sectionSettings.radius)}px`}
                                                            </span>
                                                        </div>
                                                    </label>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>

                                <div className={`settings-row flex justify-between items-center ${activeTab === 'appearance_general' ? '' : 'hidden'}`}>
                                    <div>
                                        <h4 className="font-medium text-lg">UI Typography (Font)</h4>
                                        <p className="text-sm text-slate-400 mt-1">Change the main font family.</p>
                                    </div>
                                    <select disabled className="bg-neutral-800/50 text-slate-500 border border-white/5 rounded-lg px-4 py-2 outline-none cursor-not-allowed">
                                        <option>System Default (Inter)</option>
                                    </select>
                                </div>
                                
                                <div className={`appearance-setting-card p-6 space-y-5 ${activeTab === 'appearance_motion' ? '' : 'hidden'}`}>
                                    <div className="flex items-start justify-between gap-6">
                                        <div>
                                            <h4 className="font-medium text-lg">Animations</h4>
                                            <p className="text-sm mt-1 appearance-setting-muted">Control navigation, page transitions, brand motion, and media-viewer animation from one place.</p>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => updateGlobalSettings({ enableAnimations: !globalSettings.enableAnimations })}
                                            className={`settings-toggle ${globalSettings.enableAnimations ? 'is-on' : ''}`}
                                            aria-pressed={globalSettings.enableAnimations}
                                            title="Toggle interface animations"
                                        >
                                            <span />
                                        </button>
                                    </div>

                                    <div className="appearance-animation-grid">
                                        <label className="appearance-animation-control">
                                            <span>Section cards</span>
                                            <small>
                                                {topNavBar.displayMode === 'icons'
                                                    ? 'Neon slide applies only when Top Navigation Bar is set to Section names (disabled in Icons mode).'
                                                    : 'How the active neon moves between section cards.'}
                                            </small>
                                            <select
                                                value={globalSettings.navCardAnimation || 'slide'}
                                                onChange={(e) => updateGlobalSettings({ navCardAnimation: e.target.value })}
                                                className="appearance-select"
                                                disabled={!globalSettings.enableAnimations}
                                            >
                                                <option value="none">None</option>
                                                <option value="fade">Fade in / out</option>
                                                <option value="slide">Neon slide</option>
                                            </select>
                                        </label>

                                        <label className="appearance-animation-control">
                                            <span>Page transition</span>
                                            <small>Animate the full section view according to its position in navigation.</small>
                                            <select
                                                value={globalSettings.pageTransitionAnimation || 'slide'}
                                                onChange={(e) => updateGlobalSettings({ pageTransitionAnimation: e.target.value })}
                                                className="appearance-select"
                                                disabled={!globalSettings.enableAnimations}
                                            >
                                                <option value="none">None</option>
                                                <option value="fade">Fade in / out</option>
                                                <option value="slide">Directional slide</option>
                                            </select>
                                        </label>

                                        <label className="appearance-animation-control">
                                            <span>Open windows</span>
                                            <small>Use one opening/closing motion for media, characters, and future detail pages.</small>
                                            <select
                                                value={globalSettings.openSurfaceAnimation || 'morph'}
                                                onChange={(e) => updateGlobalSettings({ openSurfaceAnimation: e.target.value })}
                                                className="appearance-select"
                                                disabled={!globalSettings.enableAnimations}
                                            >
                                                <option value="morph">Card becomes window</option>
                                                <option value="fade">Fade in / out</option>
                                            </select>
                                        </label>

                                        <div className="appearance-animation-control appearance-animation-brand-control">
                                            <div className="appearance-animation-brand-header">
                                                <div>
                                                    <span>Brand wordmark</span>
                                                    <small>Customize the top-left title, font, color motion, and animation timing.</small>
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() => updateGlobalSettings({ brandNeonAnimation: !(globalSettings.brandNeonAnimation ?? true) })}
                                                    className={`settings-toggle ${(globalSettings.brandNeonAnimation ?? true) ? 'is-on' : ''}`}
                                                    aria-pressed={globalSettings.brandNeonAnimation ?? true}
                                                    disabled={!globalSettings.enableAnimations}
                                                    title="Toggle brand animation"
                                                >
                                                    <span />
                                                </button>
                                            </div>

                                            <div className="appearance-animation-brand-grid">
                                                <label>
                                                    <span>Brand text</span>
                                                    <input
                                                        type="text"
                                                        value={globalSettings.brandText ?? 'MY SPACE'}
                                                        onChange={(e) => updateGlobalSettings({ brandText: e.target.value })}
                                                        className="appearance-brand-input"
                                                        placeholder="MY SPACE"
                                                        dir="auto"
                                                    />
                                                </label>

                                                <label>
                                                    <span>Brand font</span>
                                                    <select
                                                        value={globalSettings.brandFontId || 'system'}
                                                        onChange={(e) => updateGlobalSettings({ brandFontId: e.target.value })}
                                                        className="appearance-select"
                                                    >
                                                        <option value="system">System default</option>
                                                        {globalSettings.brandFontId && globalSettings.brandFontId !== 'system' && !availableBrandFonts.some(font => font.id === globalSettings.brandFontId) && (
                                                            <option value={globalSettings.brandFontId}>Selected font (currently unavailable)</option>
                                                        )}
                                                        {availableBrandFonts.map(font => (
                                                            <option key={font.id} value={font.id} title={font.source}>{font.name}</option>
                                                        ))}
                                                    </select>
                                                </label>

                                                <label>
                                                    <span>Brand animation</span>
                                                    <select
                                                        value={globalSettings.brandAnimationMode || 'sweep'}
                                                        onChange={(e) => updateGlobalSettings({ brandAnimationMode: e.target.value })}
                                                        className="appearance-select"
                                                        disabled={!globalSettings.enableAnimations || !(globalSettings.brandNeonAnimation ?? true)}
                                                    >
                                                        <option value="sweep">Color sweep</option>
                                                        <option value="glow">Whole-word glow</option>
                                                    </select>
                                                </label>

                                                <label>
                                                    <span>Cycle duration</span>
                                                    <small>Longer duration means slower color movement.</small>
                                                    <div className="appearance-brand-speed-row">
                                                        <input
                                                            type="range"
                                                            min="3"
                                                            max="40"
                                                            step="1"
                                                            value={globalSettings.brandAnimationDuration || 14}
                                                            onChange={(e) => updateGlobalSettings({ brandAnimationDuration: Number(e.target.value) })}
                                                            className="appearance-range"
                                                            disabled={!globalSettings.enableAnimations || !(globalSettings.brandNeonAnimation ?? true)}
                                                        />
                                                        <span className="appearance-value-chip">{globalSettings.brandAnimationDuration || 14}s</span>
                                                    </div>
                                                </label>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                            </div>

                            {/* ── Custom CSS ── */}
                            <div className={`space-y-4 mt-6 ${activeTab === 'advanced_css' ? '' : 'hidden'}`}>
                                <div className="bg-black/30 p-5 rounded-2xl border border-white/5 space-y-4">
                                    <div className="flex items-center justify-between">
                                        <div>
                                            <p className="text-sm font-medium text-white">Enable Custom CSS</p>
                                            <p className="text-xs text-slate-500 mt-0.5">Inject your own styles into the application.</p>
                                        </div>
                                        <button
                                            onClick={() => updateGlobalSettings({ customCSSEnabled: !globalSettings.customCSSEnabled })}
                                            className={`w-14 h-8 rounded-full transition-colors relative flex-shrink-0 ${globalSettings.customCSSEnabled ? 'bg-indigo-600' : 'bg-slate-700'}`}
                                        >
                                            <span className={`absolute top-1 left-1 bg-white w-6 h-6 rounded-full transition-transform ${globalSettings.customCSSEnabled ? 'translate-x-6' : 'translate-x-0'}`}></span>
                                        </button>
                                    </div>
                                    <textarea
                                        value={globalSettings.customCSS || ''}
                                        onChange={(e) => updateGlobalSettings({ customCSS: e.target.value })}
                                        placeholder={`/* Your custom CSS here */\n\n/* Example: change font size */\nbody { font-size: 14px; }\n\n/* Example: hide scrollbars */\n::-webkit-scrollbar { display: none; }`}
                                        rows={10}
                                        className="w-full bg-black/50 border border-slate-700/60 rounded-xl px-4 py-3 text-xs font-mono text-slate-200 placeholder-slate-600 resize-y outline-none focus:border-indigo-500/60 transition-colors"
                                        style={{ minHeight: 160 }}
                                        spellCheck={false}
                                    />
                                    {globalSettings.customCSSEnabled && (
                                        <div className="text-[11px] text-emerald-400 bg-emerald-400/10 px-3 py-1.5 rounded-lg border border-emerald-400/20">
                                            ✓ Custom CSS is active and injected into the document
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    )}

                    {activeTab === 'gallery' && (
                        <div className="settings-page space-y-8 animate-fade-in">
                            <div className="flex justify-between items-end border-b border-white/10 pb-4">
                                <h3 className="text-2xl font-semibold ">Gallery Settings</h3>
                                <button onClick={resetGalleryBarSizes} className="text-sm text-red-400 hover:text-red-300 px-3 py-1 rounded bg-red-400/10">Reset Sizes</button>
                            </div>
                            
                            <div className="space-y-6">
                                <div className="bg-black/20 p-6 rounded-2xl border border-white/5 space-y-4">
                                    <h4 className="font-medium text-lg border-b border-white/5 pb-2">Top Bar Dimensions</h4>
                                    
                                    <div className="flex items-center gap-6 pb-6">
                                        <div className="flex-1">
                                            <div className="flex justify-between text-sm mb-2 text-slate-400">
                                                <span>Gallery Custom Text</span>
                                                <span className="text-zinc-400">Word</span>
                                            </div>
                                            <input type="text" value={gallerySettings.galleryTitle || ''} onChange={e => updateGallerySettings({ galleryTitle: e.target.value })} placeholder="GALLERY" className="w-full h-10 bg-slate-800 rounded-lg px-3 outline-none focus:border focus:border-indigo-500" />
                                        </div>
                                    </div>
                                    
                                    <div className="flex items-center gap-6">
                                        <div className="flex-1">
                                            <div className="flex justify-between text-sm mb-2 text-slate-400">
                                                <span>Width (px)</span>
                                                <span className="text-indigo-400">{gallerySettings.topBarWidth}px</span>
                                            </div>
                                            <input type="range" min="400" max="2000" step="10" value={gallerySettings.topBarWidth} onChange={e => updateGallerySettings({ topBarWidth: Number(e.target.value) })} className="w-full h-1.5 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-indigo-500" />
                                        </div>
                                        <div className="flex-1">
                                            <div className="flex justify-between text-sm mb-2 text-slate-400">
                                                <span>Height (px)</span>
                                                <span className="text-emerald-400">{gallerySettings.topBarHeight}px</span>
                                            </div>
                                            <input type="range" min="40" max="200" step="2" value={gallerySettings.topBarHeight} onChange={e => updateGallerySettings({ topBarHeight: Number(e.target.value) })} className="w-full h-1.5 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-emerald-500" />
                                        </div>
                                    </div>
                                </div>

                                <div className="bg-black/20 p-6 rounded-2xl border border-white/5 space-y-4">
                                    <h4 className="font-medium text-lg border-b border-white/5 pb-2">Bottom Bar Dimensions</h4>
                                    <div className="flex items-center gap-6">
                                        <div className="flex-1">
                                            <div className="flex justify-between text-sm mb-2 text-slate-400">
                                                <span>Height (px)</span>
                                                <span className="text-amber-400">{gallerySettings.bottomBarHeight}px</span>
                                            </div>
                                            <input type="range" min="20" max="150" step="2" value={gallerySettings.bottomBarHeight} onChange={e => updateGallerySettings({ bottomBarHeight: Number(e.target.value) })} className="w-full h-1.5 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-amber-500" />
                                        </div>
                                        <div className="w-1/2 flex items-center justify-between pl-6 border-l border-white/5">
                                            <span className="text-slate-300">Show Bottom Bar</span>
                                            <button 
                                                onClick={() => updateGallerySettings({ showBottomBar: !gallerySettings.showBottomBar })}
                                                className={`w-12 h-6 rounded-full transition-colors relative ${gallerySettings.showBottomBar ? 'bg-indigo-600' : 'bg-slate-700'}`}
                                            >
                                                <span className={`absolute top-1 left-1 bg-white w-4 h-4 rounded-full transition-transform ${gallerySettings.showBottomBar ? 'translate-x-6' : 'translate-x-0'}`}></span>
                                            </button>
                                        </div>
                                    </div>
                                </div>

                                <div className="bg-black/20 p-6 rounded-2xl border border-white/5 flex justify-between items-center">
                                    <div>
                                        <h4 className="font-medium text-lg">Show Media Filename</h4>
                                        <p className="text-sm text-slate-400 mt-1">Display the file name below each thumbnail.</p>
                                    </div>
                                    <button 
                                        onClick={() => updateGallerySettings({ showMediaName: !gallerySettings.showMediaName })}
                                        className={`w-14 h-8 rounded-full transition-colors relative ${gallerySettings.showMediaName ? 'bg-indigo-600' : 'bg-slate-700'}`}
                                    >
                                        <span className={`absolute top-1 left-1 bg-white w-6 h-6 rounded-full transition-transform ${gallerySettings.showMediaName ? 'translate-x-6' : 'translate-x-0'}`}></span>
                                    </button>
                                </div>

                                <div className="bg-black/20 p-6 rounded-2xl border border-white/5 flex justify-between items-center">
                                    <div>
                                        <h4 className="font-medium text-lg">Hover Autoplay</h4>
                                        <p className="text-sm text-slate-400 mt-1">Automatically play videos on hover (if applicable).</p>
                                    </div>
                                    <button 
                                        onClick={() => updateGallerySettings({ hoverAutoplay: !gallerySettings.hoverAutoplay })}
                                        className={`w-14 h-8 rounded-full transition-colors relative ${gallerySettings.hoverAutoplay ? 'bg-indigo-600' : 'bg-slate-700'}`}
                                    >
                                        <span className={`absolute top-1 left-1 bg-white w-6 h-6 rounded-full transition-transform ${gallerySettings.hoverAutoplay ? 'translate-x-6' : 'translate-x-0'}`}></span>
                                    </button>
                                </div>
                                
                                <div className="bg-black/20 p-6 rounded-2xl border border-white/5 flex justify-between items-center">
                                    <div className="flex-1 max-w-sm">
                                        <h4 className="font-medium text-lg">Grid Lazy Load Limit</h4>
                                        <p className="text-sm text-slate-400 mt-1">Initial count of elements loaded in the Gallery. Lower values improve load speed dramatically.</p>
                                    </div>
                                    <div className="flex-1">
                                        <div className="flex justify-between text-sm mb-2 text-slate-400">
                                            <span>Items</span>
                                            <span className="text-cyan-400">{gallerySettings.lazyLoadLimit}</span>
                                        </div>
                                        <input type="range" min="20" max="500" step="10" value={gallerySettings.lazyLoadLimit} onChange={e => updateGallerySettings({ lazyLoadLimit: Number(e.target.value) })} className="w-full h-1.5 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-cyan-500" />
                                    </div>
                                </div>

                                <div className="bg-black/20 p-6 rounded-2xl border border-white/5 flex justify-between items-center">
                                    <div>
                                        <h4 className="font-medium text-lg">Hover Quality</h4>
                                        <p className="text-sm text-slate-400 mt-1">Full Video provides better quality but consumes more GPU/RAM resources.</p>
                                    </div>
                                    <select 
                                        value={gallerySettings.hoverQuality || 'webm'}
                                        onChange={(e) => updateGallerySettings({ hoverQuality: e.target.value })}
                                        className="bg-neutral-800 border border-white/10 rounded-lg px-4 py-2 focus:border-indigo-500 outline-none"
                                    >
                                        <option value="webm">WebM Preview (Recommended)</option>
                                        <option value="full">Full Original Video</option>
                                    </select>
                                </div>

                            </div>
                        </div>
                    )}

                    {activeTab === 'character_details' && (
                        <div className="settings-page space-y-6 animate-fade-in">
                            <div className="border-b border-white/10 pb-4">
                                <div className="text-[10px] font-black uppercase tracking-[0.18em] text-cyan-300/70">Characters</div>
                                <h3 className="mt-1 text-2xl font-semibold">Visual Detail Groups</h3>
                                <p className="mt-2 max-w-3xl text-sm text-slate-400">Organize cropped references into reusable groups. General is always available and becomes the fallback when another group is removed.</p>
                            </div>

                            <div className="settings-row space-y-4">
                                <div className="flex flex-col gap-3 sm:flex-row">
                                    <input
                                        value={newVisualDetailGroup}
                                        onChange={event => setNewVisualDetailGroup(event.target.value)}
                                        onKeyDown={event => {
                                            if (event.key === 'Enter') {
                                                event.preventDefault();
                                                createVisualDetailGroup();
                                            }
                                        }}
                                        placeholder="New group name — Face, Hands, Tattoos…"
                                        className="min-w-0 flex-1 rounded-[var(--ui-radius-md)] border border-[var(--ui-stroke)] bg-[var(--ui-surface-drawer)] px-3 py-2.5 text-sm outline-none focus:border-[var(--ui-accent)]"
                                    />
                                    <button type="button" onClick={createVisualDetailGroup} disabled={!newVisualDetailGroup.trim()} className="rounded-[var(--ui-radius-md)] border border-cyan-300/25 bg-cyan-400/15 px-4 py-2 text-sm font-black text-cyan-100 disabled:opacity-40">Add Group</button>
                                </div>
                                {visualDetailGroupError ? <div className="rounded-[var(--ui-radius-md)] border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{visualDetailGroupError}</div> : null}
                            </div>

                            <div className="space-y-2">
                                {visualDetailGroups.map(group => (
                                    <div key={group.id} className="settings-row flex flex-col gap-3 sm:flex-row sm:items-center">
                                        <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-2">
                                                <input
                                                    value={visualDetailGroupEdits[group.id] ?? group.name}
                                                    disabled={Boolean(group.is_system)}
                                                    onChange={event => setVisualDetailGroupEdits(current => ({ ...current, [group.id]: event.target.value }))}
                                                    className="w-full rounded-[var(--ui-radius-md)] border border-[var(--ui-stroke)] bg-[var(--ui-surface-drawer)] px-3 py-2 text-sm font-bold outline-none focus:border-[var(--ui-accent)] disabled:cursor-default disabled:opacity-80"
                                                />
                                                {group.is_system ? <span className="rounded-full border border-cyan-300/20 bg-cyan-400/10 px-2 py-1 text-[9px] font-black uppercase tracking-wider text-cyan-200">Default</span> : null}
                                            </div>
                                            <div className="mt-1 text-[11px] text-slate-500">{group.usage_count || 0} saved reference{Number(group.usage_count) === 1 ? '' : 's'}</div>
                                        </div>
                                        {!group.is_system ? (
                                            <div className="flex items-center gap-2">
                                                <button type="button" onClick={() => renameVisualDetailGroup(group)} disabled={!String(visualDetailGroupEdits[group.id] ?? group.name).trim() || String(visualDetailGroupEdits[group.id] ?? group.name).trim() === group.name} className="rounded-[var(--ui-radius-md)] border border-[var(--ui-hairline)] bg-[var(--ui-surface-soft)] px-3 py-2 text-xs font-bold text-[var(--ui-text-secondary)] disabled:opacity-35">Save</button>
                                                <button type="button" onClick={() => deleteVisualDetailGroup(group)} className="rounded-[var(--ui-radius-md)] border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-xs font-bold text-rose-200 hover:bg-rose-500/15">Delete</button>
                                            </div>
                                        ) : null}
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {activeTab === 'home_dashboard' && (
                        <div className="settings-page space-y-8 animate-fade-in">
                            <h3 className="text-2xl font-semibold border-b border-white/10 pb-4">Home Welcome Dashboard</h3>
                            {homeSaveError ? (
                                <div className="rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
                                    {homeSaveError}
                                </div>
                            ) : null}

                            <div className="settings-row flex justify-between items-center">
                                <div>
                                    <h4 className="font-medium text-lg">Show Welcome Screen</h4>
                                    <p className="text-sm text-slate-400 mt-1">If disabled, the app opens the Gallery immediately on launch.</p>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => updateGlobalSettings({ showWelcomeScreen: !globalSettings.showWelcomeScreen })}
                                    className={`settings-toggle ${globalSettings.showWelcomeScreen ? 'is-on' : ''}`}
                                    aria-pressed={Boolean(globalSettings.showWelcomeScreen)}
                                    title="Toggle Home welcome screen"
                                >
                                    <span />
                                </button>
                            </div>
                            
                            {/* Welcome Text Config */}
                            <div className="bg-black/20 p-6 rounded-2xl border border-white/5 space-y-4">
                                <h4 className="font-medium text-lg border-b border-white/5 pb-2">Welcome Typography</h4>
                                <div className="space-y-4">
                                    <div>
                                        <label className="text-slate-400 text-sm mb-1 block">Main Title</label>
                                        <input 
                                            type="text" 
                                            value={homeConfig.welcomeTitle || 'Welcome to Workspace'}
                                            onChange={(e) => saveHomeConfig({ ...homeConfig, welcomeTitle: e.target.value })}
                                            className="w-full bg-neutral-900 border border-white/10 rounded-lg px-4 py-2 text-white outline-none focus:border-indigo-500"
                                        />
                                    </div>
                                    <div>
                                        <label className="text-slate-400 text-sm mb-1 block">Subtitle</label>
                                        <input 
                                            type="text" 
                                            value={homeConfig.welcomeSubtitle || 'Immerse yourself in your infinite library'}
                                            onChange={(e) => saveHomeConfig({ ...homeConfig, welcomeSubtitle: e.target.value })}
                                            className="w-full bg-neutral-900 border border-white/10 rounded-lg px-4 py-2 text-white outline-none focus:border-indigo-500"
                                        />
                                    </div>
                                </div>
                            </div>
                            
                            {/* Background Config */}
                            <div className="bg-black/20 p-6 rounded-2xl border border-white/5 space-y-4">
                                <h4 className="font-medium text-lg border-b border-white/5 pb-2">Dynamic Background Effect</h4>
                                
                                <div className="space-y-4">
                                    <div className="flex justify-between items-center">
                                        <label className="text-slate-300">Animation Type / Style</label>
                                        <select 
                                            value={homeConfig.background?.type || 'particles'}
                                            onChange={(e) => saveHomeConfig({ ...homeConfig, background: { ...homeConfig.background, type: e.target.value } })}
                                            className="bg-neutral-800 border border-white/10 rounded-lg px-4 py-2 focus:border-indigo-500 outline-none"
                                        >
                                            <option value="none">Solid Color (None)</option>
                                            <option value="particles">Interactive Particles</option>
                                            <option value="video">Looping Video</option>
                                            <option value="gif">Animated GIF</option>
                                            <option value="album">Album Slideshow</option>
                                        </select>
                                    </div>
                                    
                                    {['video', 'gif'].includes(homeConfig.background?.type) && (
                                        <div>
                                            <label className="text-slate-400 text-sm mb-1 block">
                                                Absolute File Path
                                            </label>
                                            <input 
                                                type="text" 
                                                placeholder="e.g. C:/Wallpapers/bg.mp4"
                                                value={homeConfig.background?.filePath || ''}
                                                onChange={(e) => saveHomeConfig({ ...homeConfig, background: { ...homeConfig.background, filePath: e.target.value } })}
                                                className="w-full bg-neutral-900 border border-white/10 rounded-lg px-4 py-2 text-white"
                                            />
                                        </div>
                                    )}
                                    {homeConfig.background?.type === 'album' && (
                                        <div className="space-y-2">
                                            <label className="text-slate-400 text-sm mb-1 block">My Space Album</label>
                                            <select
                                                value={homeConfig.background?.albumName || ''}
                                                onChange={(e) => saveHomeConfig({
                                                    ...homeConfig,
                                                    background: { ...homeConfig.background, albumName: e.target.value }
                                                })}
                                                className="w-full bg-neutral-900 border border-white/10 rounded-lg px-4 py-2 text-white"
                                            >
                                                <option value="">Select an Album...</option>
                                                {availableAlbums.map(alb => <option key={alb} value={alb}>{alb}</option>)}
                                            </select>
                                            {!homeConfig.background?.albumName && homeConfig.background?.filePath ? (
                                                <p className="text-xs text-amber-300/70">
                                                    Legacy folder slideshow remains active: {homeConfig.background.filePath}
                                                </p>
                                            ) : null}
                                            {availableAlbums.length === 0 && !homeConfig.background?.filePath ? (
                                                <p className="text-xs text-slate-500">Create an Album and add image media to it before using this background mode.</p>
                                            ) : null}
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Horizontal Sections */}
                            <div className="bg-black/20 p-6 rounded-2xl border border-white/5 space-y-4">
                                <div className="flex justify-between items-center border-b border-white/5 pb-2">
                                    <h4 className="font-medium text-lg">Horizontal Carousels</h4>
                                    <button 
                                        onClick={() => {
                                            const newSections = [...(homeConfig.sections || []), { id: Date.now().toString(), rules: [{type: 'album', value: ''}], title: '' }];
                                            saveHomeConfig({ ...homeConfig, sections: newSections });
                                        }}
                                        className="bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1 rounded text-sm transition-colors"
                                    >
                                        + Add Section
                                    </button>
                                </div>
                                
                                <div className="space-y-4">
                                    {(homeConfig.sections || []).length === 0 ? (
                                        <p className="text-slate-500 text-center py-4">No sections added. Your Home Dashboard will be empty.</p>
                                    ) : (
                                        homeConfig.sections.map((sec, idx) => (
                                            <div key={sec.id} className="p-4 bg-white/5 rounded-xl border border-white/5 flex gap-4 items-start">
                                                <div className="flex-1 space-y-3">
                                                    <input 
                                                        type="text" 
                                                        value={sec.title}
                                                        onChange={(e) => {
                                                            const newSecs = [...homeConfig.sections];
                                                            newSecs[idx].title = e.target.value;
                                                            saveHomeConfig({ ...homeConfig, sections: newSecs });
                                                        }}
                                                        placeholder="Section Title (e.g., Recent Wallpapers)"
                                                        className="w-full bg-transparent text-lg font-bold border-b border-white/20 focus:border-indigo-500 outline-none pb-1"
                                                    />
                                                    <div className="flex flex-col gap-2 flex-1 border-l border-white/10 pl-4 border-dashed relative">
                                                        {/* Map rules */}
                                                        {(sec.rules || [{type: sec.type || 'album', value: sec.value || ''}]).map((rule, ruleIdx) => (
                                                            <div key={ruleIdx} className="flex gap-2 items-center relative group">
                                                                <select 
                                                                    value={rule.type}
                                                                    onChange={(e) => {
                                                                        const newSecs = [...homeConfig.sections];
                                                                        if(!newSecs[idx].rules) newSecs[idx].rules = [{type: sec.type, value: sec.value}];
                                                                        newSecs[idx].rules[ruleIdx].type = e.target.value;
                                                                        newSecs[idx].rules[ruleIdx].value = ''; // reset val
                                                                        saveHomeConfig({ ...homeConfig, sections: newSecs });
                                                                    }}
                                                                    className="bg-neutral-800 border border-white/10 rounded-md px-2 py-1 text-sm outline-none w-1/3 text-indigo-200"
                                                                >
                                                                    <option value="album">Album</option>
                                                                    <option value="tag">Tag</option>
                                                                    <option value="folder">Scanned Folder</option>
                                                                    <option value="character">Character</option>
                                                                </select>
                                                                
                                                                {rule.type === 'album' ? (
                                                                    <select 
                                                                        value={rule.value}
                                                                        onChange={(e) => {
                                                                            const newSecs = [...homeConfig.sections];
                                                                            newSecs[idx].rules[ruleIdx].value = e.target.value;
                                                                            saveHomeConfig({ ...homeConfig, sections: newSecs });
                                                                        }}
                                                                        className="flex-1 bg-neutral-900 border border-white/10 rounded-md px-3 py-1 text-sm outline-none"
                                                                    >
                                                                        <option value="">Select an Album...</option>
                                                                        {availableAlbums.map(alb => <option key={alb} value={alb}>{alb}</option>)}
                                                                    </select>
                                                                ) : rule.type === 'tag' ? (
                                                                    <select 
                                                                        value={rule.value}
                                                                        onChange={(e) => {
                                                                            const newSecs = [...homeConfig.sections];
                                                                            newSecs[idx].rules[ruleIdx].value = e.target.value;
                                                                            saveHomeConfig({ ...homeConfig, sections: newSecs });
                                                                        }}
                                                                        className="flex-1 bg-neutral-900 border border-white/10 rounded-md px-3 py-1 text-sm outline-none"
                                                                    >
                                                                        <option value="">Select a Tag...</option>
                                                                        {availableTags.map(t => <option key={t} value={t}>{t}</option>)}
                                                                    </select>
                                                                ) : rule.type === 'folder' ? (
                                                                    <select 
                                                                        value={rule.value}
                                                                        onChange={(e) => {
                                                                            const newSecs = [...homeConfig.sections];
                                                                            newSecs[idx].rules[ruleIdx].value = e.target.value;
                                                                            saveHomeConfig({ ...homeConfig, sections: newSecs });
                                                                        }}
                                                                        className="flex-1 bg-neutral-900 border border-white/10 rounded-md px-3 py-1 text-sm outline-none font-mono"
                                                                    >
                                                                        <option value="">Select managed source...</option>
                                                                        {scanLocations.map(loc => <option key={loc.id} value={loc.path}>{loc.path}</option>)}
                                                                    </select>
                                                                ) : (
                                                                    <input 
                                                                        type="text" 
                                                                        value={rule.value}
                                                                        onChange={(e) => {
                                                                            const newSecs = [...homeConfig.sections];
                                                                            newSecs[idx].rules[ruleIdx].value = e.target.value;
                                                                            saveHomeConfig({ ...homeConfig, sections: newSecs });
                                                                        }}
                                                                        placeholder={`Exact ${rule.type} name`}
                                                                        className="flex-1 bg-neutral-900 border border-white/10 rounded-md px-3 py-1 text-sm outline-none"
                                                                    />
                                                                )}

                                                                {/* Remove Rule btn */}
                                                                {(sec.rules || [{}]).length > 1 && (
                                                                    <button 
                                                                        onClick={() => {
                                                                            const newSecs = [...homeConfig.sections];
                                                                            newSecs[idx].rules = newSecs[idx].rules.filter((_, i) => i !== ruleIdx);
                                                                            saveHomeConfig({ ...homeConfig, sections: newSecs });
                                                                        }}
                                                                        className="text-red-400 hover:text-red-300 opacity-0 group-hover:opacity-100 transition-opacity ml-1 text-xs"
                                                                    >
                                                                        ✕
                                                                    </button>
                                                                )}
                                                            </div>
                                                        ))}
                                                        
                                                        {/* Add constraint btn */}
                                                        {(sec.rules || [{}]).length < 2 && (
                                                            <button 
                                                                onClick={() => {
                                                                    const newSecs = [...homeConfig.sections];
                                                                    if(!newSecs[idx].rules) newSecs[idx].rules = [{type: sec.type || 'album', value: sec.value || ''}];
                                                                    newSecs[idx].rules.push({ type: 'tag', value: '' });
                                                                    saveHomeConfig({ ...homeConfig, sections: newSecs });
                                                                }}
                                                                className="text-xs text-indigo-400 hover:text-indigo-300 flex items-center gap-1 mt-1 w-max opacity-80"
                                                            >
                                                                <span>+ Add Constraint (AND)</span>
                                                            </button>
                                                        )}
                                                    </div>
                                                    
                                                    {/* Advanced Section Settings */}
                                                    <div className="flex flex-wrap gap-4 mt-2 p-3 bg-black/20 rounded-lg border border-white/5">
                                                        <div className="flex flex-col gap-1 w-[120px]">
                                                            <label className="text-[10px] text-white/50 uppercase tracking-wider">Layout Style</label>
                                                            <select 
                                                                value={sec.layout || 'marquee'}
                                                                onChange={(e) => {
                                                                    const newSecs = [...homeConfig.sections];
                                                                    newSecs[idx].layout = e.target.value;
                                                                    saveHomeConfig({ ...homeConfig, sections: newSecs });
                                                                }}
                                                                className="bg-neutral-900 border border-white/10 rounded px-2 py-1 text-xs outline-none"
                                                            >
                                                                <option value="marquee">Infinite Marquee</option>
                                                                <option value="carousel">Zoom Carousel</option>
                                                            </select>
                                                        </div>
                                                        <div className="flex flex-col gap-1 w-[100px]">
                                                            <label className="text-[10px] text-white/50 uppercase tracking-wider">Media Type</label>
                                                            <select 
                                                                value={sec.mediaType || 'all'}
                                                                onChange={(e) => {
                                                                    const newSecs = [...homeConfig.sections];
                                                                    newSecs[idx].mediaType = e.target.value;
                                                                    saveHomeConfig({ ...homeConfig, sections: newSecs });
                                                                }}
                                                                className="bg-neutral-900 border border-white/10 rounded px-2 py-1 text-xs outline-none"
                                                            >
                                                                <option value="all">Everything</option>
                                                                <option value="images">Images Only</option>
                                                                <option value="videos">Videos Only</option>
                                                            </select>
                                                        </div>
                                                        <div className="flex flex-col gap-1 w-[80px]">
                                                            <label className="text-[10px] text-white/50 uppercase tracking-wider">Speed</label>
                                                            <select 
                                                                value={sec.speed || 'normal'}
                                                                onChange={(e) => {
                                                                    const newSecs = [...homeConfig.sections];
                                                                    newSecs[idx].speed = e.target.value;
                                                                    saveHomeConfig({ ...homeConfig, sections: newSecs });
                                                                }}
                                                                className="bg-neutral-900 border border-white/10 rounded px-2 py-1 text-xs outline-none"
                                                            >
                                                                <option value="fast">Fast</option>
                                                                <option value="normal">Normal</option>
                                                                <option value="slow">Slow</option>
                                                            </select>
                                                        </div>
                                                        <div className="flex flex-col gap-1 w-[80px]">
                                                            <label className="text-[10px] text-white/50 uppercase tracking-wider">Limit (0=All)</label>
                                                            <input 
                                                                type="number" 
                                                                min="0"
                                                                value={sec.limit !== undefined ? sec.limit : 30}
                                                                onChange={(e) => {
                                                                    const newSecs = [...homeConfig.sections];
                                                                    newSecs[idx].limit = parseInt(e.target.value, 10);
                                                                    saveHomeConfig({ ...homeConfig, sections: newSecs });
                                                                }}
                                                                className="bg-neutral-900 border border-white/10 rounded px-2 py-1 text-xs outline-none text-center"
                                                            />
                                                        </div>
                                                    </div>
                                                </div>
                                                <button 
                                                    onClick={() => {
                                                        const newSecs = homeConfig.sections.filter(s => s.id !== sec.id);
                                                        saveHomeConfig({ ...homeConfig, sections: newSecs });
                                                    }}
                                                    className="p-2 text-red-400 hover:bg-white/10 rounded-lg transition-colors"
                                                    title="Remove Section"
                                                >
                                                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                                                </button>
                                            </div>
                                        ))
                                    )}
                                </div>
                            </div>
                        </div>
                    )}

                    {activeTab === 'sources_manager' && (
                        <div className="settings-page space-y-10 animate-fade-in pb-12">
                            <div>
                                <h3 className="text-3xl font-bold tracking-tight text-white mb-2">Sources & Media</h3>
                                <p className="text-slate-400 text-sm max-w-3xl">Control which folders belong to the library, refresh the index, clean stale records, and manage generated thumbnails, hover previews, cache, and media metadata.</p>
                                <div className="flex flex-wrap gap-2 mt-4 text-xs">
                                    <span className="px-3 py-1.5 rounded-full border border-white/10 bg-white/5 text-slate-300">{scanLocations.length} sources</span>
                                    <span className="px-3 py-1.5 rounded-full border border-emerald-500/20 bg-emerald-500/10 text-emerald-300">{scanLocations.filter(loc => loc.is_active).length} active</span>
                                    <span className="px-3 py-1.5 rounded-full border border-slate-500/20 bg-slate-500/10 text-slate-400">Original media files are never deleted by maintenance actions</span>
                                </div>
                            </div>

                            {/* Section 1: Scan Locations */}
                            <div className="space-y-6">
                                <div className="flex justify-between items-end border-b border-white/10 pb-4">
                                    <h4 className="text-xl font-semibold text-white/90">Media Sources (Folders)</h4>
                                    <button 
                                        onClick={addFolderSource}
                                        disabled={sourceAddBusy}
                                        className="bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 rounded-lg text-sm font-medium transition-all"
                                    >
                                        {sourceAddBusy ? 'Adding…' : '+ Add Folder Source'}
                                    </button>
                                </div>
                                <div className="grid grid-cols-1 gap-4">
                                    {scanLocations.map((loc) => (
                                        <div key={`loc-${loc.id}`} className={`bg-black/20 p-5 rounded-xl border flex flex-col gap-4 transition-all ${loc.is_active ? 'border-white/10' : 'border-red-500/20 opacity-60'}`}>
                                            <div className="flex justify-between items-center gap-4">
                                                <input 
                                                    type="text"
                                                    disabled
                                                    value={loc.path}
                                                    className="flex-1 bg-neutral-900 border border-transparent rounded-lg px-4 py-2 text-white font-mono text-sm opacity-80"
                                                />
                                                <div className="flex gap-2">
                                                    <button
                                                        type="button"
                                                        disabled={isGenerating || !loc.is_active}
                                                        onClick={() => scanFolderSource(loc)}
                                                        className="px-3 py-1.5 rounded-md text-xs font-semibold uppercase tracking-wider bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                                                    >
                                                        Scan
                                                    </button>
                                                    <button 
                                                        onClick={() => updateFolderSource(loc, { is_active: !loc.is_active })}
                                                        className={`px-3 py-1.5 rounded-md text-xs font-semibold uppercase tracking-wider ${loc.is_active ? 'bg-indigo-500/20 text-indigo-400 hover:bg-indigo-500/30' : 'bg-red-500/20 text-red-500 hover:bg-red-500/30'}`}
                                                    >
                                                        {loc.is_active ? 'Active' : 'Disabled'}
                                                    </button>
                                                    <button 
                                                        onClick={() => removeFolderSource(loc)}
                                                        className="px-3 py-1.5 rounded-md text-xs font-semibold uppercase tracking-wider bg-white/5 text-slate-400 hover:bg-red-500/20 hover:text-red-400 transition-colors"
                                                    >
                                                        Remove Source
                                                    </button>
                                                </div>
                                            </div>
                                            {/* Sub-toggles */}
                                            <div className="flex gap-6 items-center bg-white/5 p-2 rounded-lg w-max px-4">
                                                <label className="flex items-center gap-2 cursor-pointer">
                                                    <input 
                                                        type="checkbox" 
                                                        checked={!!loc.images_enabled}
                                                        onChange={(e) => updateFolderSource(loc, { images_enabled: e.target.checked })}
                                                        className="accent-indigo-500 w-3.5 h-3.5"
                                                    />
                                                    <span className="text-xs text-slate-300 uppercase tracking-widest font-semibold">Images</span>
                                                </label>
                                                <div className="w-px h-4 bg-white/10"></div>
                                                <label className="flex items-center gap-2 cursor-pointer">
                                                    <input 
                                                        type="checkbox" 
                                                        checked={!!loc.videos_enabled}
                                                        onChange={(e) => updateFolderSource(loc, { videos_enabled: e.target.checked })}
                                                        className="accent-rose-500 w-3.5 h-3.5"
                                                    />
                                                    <span className="text-xs text-slate-300 uppercase tracking-widest font-semibold">Videos</span>
                                                </label>
                                                <div className="w-px h-4 bg-white/10"></div>
                                                <label className="flex items-center gap-2 cursor-pointer">
                                                    <input
                                                        type="checkbox"
                                                        checked={loc.include_subfolders !== 0 && loc.include_subfolders !== false}
                                                        onChange={(e) => updateFolderSource(loc, { include_subfolders: e.target.checked })}
                                                        className="accent-emerald-500 w-3.5 h-3.5"
                                                    />
                                                    <span className="text-xs text-slate-300 uppercase tracking-widest font-semibold">Subfolders</span>
                                                </label>
                                            </div>
                                        </div>
                                    ))}
                                    {scanLocations.length === 0 && (
                                        <div className="rounded-2xl border border-dashed border-white/10 bg-white/[0.025] px-6 py-8 text-center">
                                            <div className="text-sm font-semibold text-slate-300">No media folders configured yet</div>
                                            <p className="mx-auto mt-2 max-w-xl text-xs leading-relaxed text-slate-500">
                                                Add a folder when you want My Space to scan it. Saving a source does not start a scan automatically.
                                            </p>
                                            <button
                                                type="button"
                                                onClick={addFolderSource}
                                                disabled={sourceAddBusy}
                                                className="mt-4 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-2 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                                            >
                                                {sourceAddBusy ? 'Adding…' : 'Add first folder source'}
                                            </button>
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Library index and stale-record maintenance */}
                            <div className="space-y-5">
                                <div className="border-b border-white/10 pb-4">
                                    <h4 className="text-xl font-semibold text-white/90">Library Index & Cleanup</h4>
                                    <p className="text-xs text-slate-500 mt-1">Refresh folder contents and remove stale My Space records without deleting original media files.</p>
                                </div>
                                <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                                    <div className="bg-black/20 p-6 rounded-2xl border border-emerald-500/15 flex flex-col gap-5">
                                        <div className="flex-1">
                                            <h4 className="font-medium text-lg text-white mb-1">Scan Media Sources</h4>
                                            <p className="text-sm text-slate-400 leading-relaxed">Indexes new files in enabled folders and removes missing records only when their source is currently reachable. Thumbnail and hover-preview generation are handled separately below.</p>
                                        </div>
                                        <button
                                            type="button"
                                            disabled={isGenerating || scanLocations.length === 0}
                                            onClick={() => queueMediaOperation({
                                                endpoint: '/api/tasks/scan_sources',
                                                title: 'Media source scan',
                                                message: 'Queued. The activity bar will show scan progress.',
                                            })}
                                            className="self-start px-5 py-2.5 rounded-xl font-semibold bg-emerald-600/20 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-600 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                                        >
                                            Scan sources now
                                        </button>
                                    </div>

                                    <div className="bg-black/20 p-6 rounded-2xl border border-amber-500/15 flex flex-col gap-5">
                                        <div className="flex-1">
                                            <h4 className="font-medium text-lg text-white mb-1">Clean Ghosts</h4>
                                            <p className="text-sm text-slate-400 leading-relaxed">Removes source-managed catalog links and generated cache for media outside every configured source, plus missing files inside reachable sources. Imports and tool-owned media stay untouched, and temporarily disconnected drives are preserved.</p>
                                        </div>
                                        <button
                                            type="button"
                                            disabled={isGenerating}
                                            onClick={cleanGhostMedia}
                                            className="self-start px-5 py-2.5 rounded-xl font-semibold bg-amber-500/10 text-amber-300 border border-amber-500/25 hover:bg-amber-500 hover:text-black disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                                        >
                                            Clean Ghosts
                                        </button>
                                    </div>
                                </div>
                            </div>

                            {/* Generated media derivatives */}
                            <div className="space-y-5">
                                <div className="border-b border-white/10 pb-4">
                                    <h4 className="text-xl font-semibold text-white/90">Thumbnails, Hover Previews & Cache</h4>
                                    <p className="text-xs text-slate-500 mt-1">Build or clear generated media used by the Gallery. These tools never remove the source files.</p>
                                </div>

                                <div className="bg-black/20 p-6 rounded-2xl border border-rose-500/15 space-y-6">
                                    <div className="flex flex-col md:flex-row justify-between items-start gap-6">
                                        <div className="flex-1">
                                            <h4 className="font-medium text-lg text-white mb-1">🎬 Video Hover Previews</h4>
                                            <p className="text-sm text-slate-400 leading-relaxed">Builds compact WebM previews from several points in each video for fast Gallery hover playback.</p>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => queueMediaOperation({
                                                endpoint: '/api/tasks/generate_video_previews',
                                                title: 'Video preview generation',
                                                message: 'Queued. Missing or outdated hover previews will be generated in the background.',
                                                body: {
                                                    num_clips: globalSettings.videoPreviewClips ?? 5,
                                                    clip_duration: globalSettings.videoPreviewDuration ?? 2,
                                                },
                                            })}
                                            disabled={isGenerating}
                                            className="px-6 py-3 rounded-xl font-medium shadow-lg transition-all whitespace-nowrap bg-rose-600 hover:bg-rose-500 text-white disabled:opacity-40 disabled:cursor-not-allowed"
                                        >
                                            {isGenerating ? 'Processing…' : 'Generate previews'}
                                        </button>
                                    </div>
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2 border-t border-white/5">
                                        <div>
                                            <div className="flex justify-between text-sm mb-2 text-slate-400">
                                                <span>Number of clips</span>
                                                <span className="text-rose-400 font-bold">{globalSettings.videoPreviewClips ?? 5} clips</span>
                                            </div>
                                            <input
                                                type="range" min="2" max="20" step="1"
                                                value={globalSettings.videoPreviewClips ?? 5}
                                                onChange={e => updateGlobalSettings({ videoPreviewClips: Number(e.target.value) })}
                                                className="w-full h-1.5 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-rose-500"
                                            />
                                        </div>
                                        <div>
                                            <div className="flex justify-between text-sm mb-2 text-slate-400">
                                                <span>Clip duration</span>
                                                <span className="text-rose-400 font-bold">{globalSettings.videoPreviewDuration ?? 2}s each</span>
                                            </div>
                                            <input
                                                type="range" min="1" max="8" step="0.5"
                                                value={globalSettings.videoPreviewDuration ?? 2}
                                                onChange={e => updateGlobalSettings({ videoPreviewDuration: Number(e.target.value) })}
                                                className="w-full h-1.5 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-rose-500"
                                            />
                                        </div>
                                    </div>
                                    <div className="text-xs text-slate-600 bg-black/30 px-4 py-2 rounded-lg">Approx. preview length: <span className="text-slate-400 font-mono">{((globalSettings.videoPreviewClips ?? 5) * (globalSettings.videoPreviewDuration ?? 2)).toFixed(1)}s</span> per video.</div>
                                </div>

                                <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                                    <div className="bg-black/20 p-6 rounded-2xl border border-indigo-500/15 flex flex-col gap-5">
                                        <div className="flex-1">
                                            <h4 className="font-medium text-lg text-white mb-1">🖼 Media Thumbnails</h4>
                                            <p className="text-sm text-slate-400 leading-relaxed">Creates or refreshes optimized WebP thumbnails for indexed images and videos.</p>
                                        </div>
                                        <button
                                            type="button"
                                            disabled={isGenerating}
                                            onClick={() => queueMediaOperation({
                                                endpoint: '/api/tasks/generate_thumbnails',
                                                title: 'Thumbnail generation',
                                                message: 'Queued. Missing or stale thumbnails will be generated in the background.',
                                            })}
                                            className="self-start px-5 py-2.5 rounded-xl font-semibold bg-indigo-600/20 text-indigo-300 border border-indigo-500/30 hover:bg-indigo-600 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                                        >
                                            Generate thumbnails
                                        </button>
                                    </div>

                                    <div className="bg-black/20 p-6 rounded-2xl border border-cyan-500/15 flex flex-col gap-5">
                                        <div className="flex-1">
                                            <h4 className="font-medium text-lg text-white mb-1">🧹 Generated Media Cache</h4>
                                            <p className="text-sm text-slate-400 leading-relaxed">Clears thumbnails, hover previews, browser image derivatives, and seekable video proxies. They can be rebuilt later.</p>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={clearGeneratedMediaCache}
                                            className="self-start px-5 py-2.5 rounded-xl font-semibold bg-cyan-600/15 text-cyan-300 border border-cyan-500/25 hover:bg-cyan-700 hover:text-white transition-all"
                                        >
                                            Clear generated cache
                                        </button>
                                    </div>
                                </div>
                            </div>

                            {/* Metadata maintenance */}
                            <div className="space-y-5">
                                <div className="border-b border-white/10 pb-4">
                                    <h4 className="text-xl font-semibold text-white/90">Media Metadata Repair</h4>
                                    <p className="text-xs text-slate-500 mt-1">Repair metadata for files already known to My Space without crawling every folder again.</p>
                                </div>
                                <div className="bg-black/20 p-6 rounded-2xl border border-indigo-500/20 flex flex-col md:flex-row justify-between items-center gap-6 relative overflow-hidden">
                                    <div className="absolute top-0 left-0 w-1 h-full bg-indigo-500/50"></div>
                                    <div className="flex-1">
                                        <h4 className="font-medium text-lg text-white mb-1">🛠 Repair Dimensions & Metadata</h4>
                                        <p className="text-sm text-slate-400 leading-relaxed">Fills missing width, height, file size, duration, and file-name metadata for existing library records. Use Data Integrity only when you need to inspect specific broken records manually.</p>
                                    </div>
                                    <button
                                        type="button"
                                        disabled={isGenerating}
                                        onClick={() => queueMediaOperation({
                                            endpoint: '/api/maintenance/repair_metadata',
                                            title: 'Metadata repair',
                                            message: 'Queued. Known media records will be checked in the background.',
                                        })}
                                        className="px-6 py-3 rounded-xl font-medium shadow-lg transition-all whitespace-nowrap bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-40 disabled:cursor-not-allowed"
                                    >
                                        {isGenerating ? 'Processing…' : 'Repair metadata'}
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}

                    {activeTab === 'desktop_sync' && <DesktopSyncSettings />}

                    {activeTab === 'plugins' && <div className="settings-page animate-fade-in"><PluginsManager /></div>}

                    {activeTab === 'data_integrity' && (
                        <div className="settings-page space-y-8 animate-fade-in">
                            <h3 className="text-2xl font-semibold border-b border-amber-500/20 pb-4 text-amber-500">Database Maintenance (Data Integrity)</h3>
                            
                            <div className="bg-amber-950/20 p-6 rounded-2xl border border-amber-500/20 space-y-6">
                                <p className="text-sm text-slate-300">
                                    The Masonry layout requires all media to have explicit dimensions (Width x Height). 
                                    Files missing this data will fallback to 512x512 and display a warning. Use these tools to clean up your database.
                                </p>

                                <div className="border border-white/5 bg-indigo-900/20 p-5 rounded-xl flex flex-col md:flex-row gap-6 justify-between items-center relative overflow-hidden">
                                    <div className="absolute top-0 left-0 w-1 h-full bg-indigo-500"></div>
                                    <div>
                                        <h4 className="text-white font-medium mb-1">🔍 Scan & Fix Missing Dimensions</h4>
                                        <p className="text-xs text-slate-400">
                                            Open the dedicated maintenance tool to find and repair media files missing width/height records and clean up corrupt data without breaking layout calculations.
                                        </p>
                                    </div>
                                    <button 
                                        onClick={() => setShowMissingDimsModal(true)}
                                        className="whitespace-nowrap bg-indigo-600 hover:bg-indigo-500 text-white px-5 py-2.5 rounded-lg text-sm font-bold shadow-lg"
                                    >
                                        Scan Gallery
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}
                </div>

                {showMissingDimsModal && (
                    <MissingDimensionsModal onClose={() => setShowMissingDimsModal(false)} />
                )}
            </div>
        </div>
    );
};

export default SettingsDashboard;
