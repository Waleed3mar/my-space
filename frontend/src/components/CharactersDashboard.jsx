import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { API_BASE } from '../config';
import { requestMediaRefresh } from '../lib/mediaLibraryEvents';
import MediaGrid from './MediaGrid';
import { DynamicFieldsManager } from './DynamicFieldsManager';
import CharacterCreator from './CharacterCreator.jsx';
import CharacterMetadataBrowser from './CharacterMetadataBrowser.jsx';
import CharacterFullProfile from './CharacterFullProfile.jsx';
import CharacterMediaPicker from './CharacterMediaPicker.jsx';
import SectionCommandBar from './SectionCommandBar.jsx';
import EntityListView from './EntityListView.jsx';
import DisplayLayoutControls from './DisplayLayoutControls.jsx';
import QuickCardControls from './QuickCardControls.jsx';
import { VisualDetailPreview } from './CharacterVisualDetailEditor.jsx';
import VisualDetailViewer from './VisualDetailViewer.jsx';
import {
    AddMediaIcon,
    CardStyleIcon,
    ChevronIcon,
    CloseIcon,
    CollapseIcon,
    CollectionIcon,
    CompactIcon,
    DisplaySettingsIcon,
    EditIcon,
    ExpandIcon,
    FilterIcon,
    FullProfileIcon,
    GridIcon,
    ListIcon,
    MasonryIcon,
    MediaAllIcon,
    MediaGifIcon,
    MediaImageIcon,
    MediaVideoIcon,
    MetadataIcon,
    PlusIcon,
    PortraitIcon,
    SearchIcon,
    ShowcaseIcon,
    VisualDetailIcon,
} from './icons/ToolbarIcons.jsx';
import { useSettings } from '../context/SettingsContext';
import { confirmActivity, notifyActivity, toggleActivityDrawer } from '../lib/activityCenter';
import { getOpenSurfaceMode, getSurfaceBackdropMotion, getSurfaceContentMotion, getSurfaceLayoutProps } from '../utils/openSurfaceMotion';
import { cardPresentationClasses, resolveCardPresentation } from '../utils/cardPresentation';

const UserIcon = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="w-12 h-12"><path strokeLinecap="round" strokeLinejoin="round" d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>;
const StarIcon = ({ filled }) => <svg viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" className="w-4 h-4"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>;
const TagIcon = ({ className }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" /></svg>;
const HashIcon = ({ className }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M7 20l4-16m2 16l4-16M6 9h14M4 15h14" /></svg>;
const ImageIcon = ({ className }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>;
const AlbumIcon = ({ className }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" /></svg>;
const VideoIcon = ({ className }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>;

const getCharacterTagCount = (char) => {
    try {
        const tags = Array.isArray(char.tags) ? char.tags : JSON.parse(char.tags || '[]');
        return tags.length;
    } catch {
        return 0;
    }
};

const parseMediaListField = (value) => {
    if (Array.isArray(value)) return value;
    if (!value) return [];
    try {
        const parsed = JSON.parse(value);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
};

const normalizeCharacterMediaItem = (item) => ({
    ...item,
    album: item?.album ?? item?.album_name ?? '',
    tags: parseMediaListField(item?.tags ?? item?.tag_list),
    characters: parseMediaListField(item?.characters ?? item?.character_list),
    is_hidden: Boolean(item?.is_hidden),
    is_favorite: Boolean(item?.is_favorite),
});

const CHARACTER_VIEW_MODES = [
    { id: 'showcase', label: 'Showcase', Icon: ShowcaseIcon },
    { id: 'portrait', label: 'Portrait wall', Icon: PortraitIcon },
    { id: 'compact', label: 'Compact', Icon: CompactIcon },
    { id: 'grid', label: 'Grid', Icon: GridIcon },
    { id: 'masonry', label: 'Masonry', Icon: MasonryIcon },
    { id: 'list', label: 'List', Icon: ListIcon },
];

const QUICK_VIEW_TABS = [
    { id: 'all', label: 'All media', Icon: MediaAllIcon },
    { id: 'image', label: 'Images', Icon: MediaImageIcon },
    { id: 'video', label: 'Videos', Icon: MediaVideoIcon },
    { id: 'animated', label: 'GIFs', Icon: MediaGifIcon },
    { id: 'details', label: 'Details', Icon: VisualDetailIcon },
];

const CHARACTER_TOOLBAR_STATE_KEY = 'charactersToolbarStateV2';
const DEFAULT_CHARACTER_TOOLBAR_STATE = {
    searchOpen: true,
    viewExpanded: false,
    filtersOpen: false,
    collectionOpen: false,
    viewTool: null,
};

const readCharacterToolbarState = () => {
    try {
        const saved = JSON.parse(localStorage.getItem(CHARACTER_TOOLBAR_STATE_KEY) || '{}');
        return { ...DEFAULT_CHARACTER_TOOLBAR_STATE, ...saved };
    } catch {
        return DEFAULT_CHARACTER_TOOLBAR_STATE;
    }
};

const GenderIcon = ({ gender, className = "w-5 h-5" }) => {
    if (!gender) return null;
    const g = gender.toLowerCase();
    if (g === 'female') return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={`${className} text-pink-400`}><circle cx="12" cy="9" r="6"/><path d="M12 15v7m-3-3h6"/></svg>;
    if (g === 'male') return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={`${className} text-blue-400`}><circle cx="9" cy="15" r="6"/><path d="M14.5 9.5L21 3m0 0h-5m5 0v5"/></svg>;
    return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={`${className} text-indigo-400`}><circle cx="12" cy="12" r="10"/><path d="M12 8v8m-4-4h8"/></svg>;
};

export function CharactersDashboard({ mediaList, onSelect, onCreateVisualDetail, isActive = true, externalRequest = null }) {
    const { globalSettings, updateGlobalSettings, sectionViewSettings, updateSectionViewSettings } = useSettings();
    const openSurfaceAnimation = getOpenSurfaceMode(globalSettings);
    const characterDisplay = useMemo(
        () => sectionViewSettings?.characters || { cols: 5, gap: 16, zoom: 100, padding: 8 },
        [sectionViewSettings],
    );
    const characterCardPresentation = resolveCardPresentation(globalSettings, 'characters');
    const [characters, setCharacters] = useState([]);
    const [isAdding, setIsAdding] = useState(false);
    const [isEditingCharacter, setIsEditingCharacter] = useState(false);
    const [editingCharId, setEditingCharId] = useState(null);
    const [metadataTarget, setMetadataTarget] = useState(undefined);
    const [loading, setLoading] = useState(true);
    const [linkedMedia, setLinkedMedia] = useState([]);
    const [linkedMediaLoading, setLinkedMediaLoading] = useState(false);
    const [quickVisualDetails, setQuickVisualDetails] = useState([]);
    const [quickVisualDetailsLoading, setQuickVisualDetailsLoading] = useState(false);
    const [quickSurfaceContentReady, setQuickSurfaceContentReady] = useState(false);
    const [openedVisualDetail, setOpenedVisualDetail] = useState(null);
    const linkedMediaCacheRef = useRef(new Map());
    const visualDetailsCacheRef = useRef(new Map());
    const externalRequestHandledRef = useRef(null);
    const [collections, setCollections] = useState([]);
    const [searchQuery, setSearchQuery] = useState('');
    const [sortMode, setSortMode] = useState('name');
    const [characterSortOrder, setCharacterSortOrder] = useState('asc');
    const [statusFilter, setStatusFilter] = useState('active');
    const [genderFilter, setGenderFilter] = useState('all');
    const [collectionFilter, setCollectionFilter] = useState('all');
    const [characterToolbarState, setCharacterToolbarState] = useState(readCharacterToolbarState);
    const characterSearchOpen = Boolean(characterToolbarState.searchOpen);
    const characterViewToolsExpanded = Boolean(characterToolbarState.viewExpanded);
    const showCollectionComposer = Boolean(characterToolbarState.collectionOpen);
    const showToolbarFilters = Boolean(characterToolbarState.filtersOpen);
    const showDisplaySettings = characterToolbarState.viewTool === 'display';
    const showCardControls = characterToolbarState.viewTool === 'cards';
    const patchCharacterToolbarState = (patch) => setCharacterToolbarState(current => ({
        ...current,
        ...(typeof patch === 'function' ? patch(current) : patch),
    }));
    const setShowCollectionComposer = (value) => patchCharacterToolbarState(current => ({
        collectionOpen: typeof value === 'function' ? Boolean(value(Boolean(current.collectionOpen))) : Boolean(value),
    }));
    const setShowDisplaySettings = (value) => patchCharacterToolbarState(current => {
        const currentlyOpen = current.viewTool === 'display';
        const shouldOpen = typeof value === 'function' ? Boolean(value(currentlyOpen)) : Boolean(value);
        return { viewTool: shouldOpen ? 'display' : currentlyOpen ? null : current.viewTool };
    });
    const setShowCardControls = (value) => patchCharacterToolbarState(current => {
        const currentlyOpen = current.viewTool === 'cards';
        const shouldOpen = typeof value === 'function' ? Boolean(value(currentlyOpen)) : Boolean(value);
        return { viewTool: shouldOpen ? 'cards' : currentlyOpen ? null : current.viewTool };
    });
    const [collectionName, setCollectionName] = useState('');
    const [toolbarCollapsed, setToolbarCollapsed] = useState(false);
    const [characterViewMode, setCharacterViewMode] = useState(() => {
        const saved = localStorage.getItem('characterViewMode');
        return CHARACTER_VIEW_MODES.some(mode => mode.id === saved) ? saved : 'showcase';
    });

    useEffect(() => {
        localStorage.setItem(CHARACTER_TOOLBAR_STATE_KEY, JSON.stringify(characterToolbarState));
    }, [characterToolbarState]);
    const roundedUI = globalSettings?.roundedUI || {};
    const sectionToolbarOverride = roundedUI.overrides?.sectionToolbar || roundedUI.overrides?.galleryToolbar || 'inherit';
    const sectionToolbarRounded = sectionToolbarOverride === 'on' || (sectionToolbarOverride === 'inherit' && roundedUI.enabled);
    const sectionToolbarRadius = Math.max(0, Math.min(32, Number(roundedUI.radius ?? 16) || 0));
    
    // Modal State
    const [selectedCharId, setSelectedCharId] = useState(null);
    const [isExtended, setIsExtended] = useState(false);
    const [quickMediaType, setQuickMediaType] = useState('all');
    const [fullProfileCharId, setFullProfileCharId] = useState(null);
    const [fullProfileTab, setFullProfileTab] = useState('Overview');
    const [fullProfileMediaType, setFullProfileMediaType] = useState('all');
    const [mediaPickerCharacterId, setMediaPickerCharacterId] = useState(null);
    const selectedChar = characters.find(c => c.id === selectedCharId);
    const fullProfileChar = characters.find(c => c.id === fullProfileCharId);
    const editingCharacter = characters.find(c => c.id === editingCharId);
    const mediaPickerCharacter = characters.find(c => c.id === mediaPickerCharacterId);
    const activeCharacterId = fullProfileCharId || selectedCharId;
    const characterSurfaceOpen = Boolean(selectedChar || fullProfileChar);
    const hasCharacterFilters = sortMode !== 'name' || statusFilter !== 'active' || genderFilter !== 'all' || collectionFilter !== 'all';
    const [portalTarget, setPortalTarget] = useState(null);

    useEffect(() => {
        if (isActive) return;
        setSelectedCharId(null);
        setFullProfileCharId(null);
        setIsExtended(false);
        setOpenedVisualDetail(null);
        setMediaPickerCharacterId(null);
        setMetadataTarget(undefined);
        setIsAdding(false);
        setIsEditingCharacter(false);
        setEditingCharId(null);
    }, [isActive]);

    useEffect(() => {
        if (!isActive || !externalRequest?.requestId || externalRequestHandledRef.current === externalRequest.requestId) return;
        if (externalRequest.type === 'action' && externalRequest.actionId === 'add-character') {
            externalRequestHandledRef.current = externalRequest.requestId;
            setIsAdding(true);
            return;
        }
        if (externalRequest.type !== 'character') return;
        const requestedName = String(externalRequest.name || '').trim();
        if (!requestedName) return;
        const normalized = requestedName.toLowerCase();
        const match = characters.find(character => String(character.name || '').trim().toLowerCase() === normalized);
        if (externalRequest.behavior === 'profile' && match) {
            externalRequestHandledRef.current = externalRequest.requestId;
            setSearchQuery('');
            setSelectedCharId(null);
            setFullProfileCharId(match.id);
            return;
        }
        if (externalRequest.behavior === 'profile' && !match) return;
        externalRequestHandledRef.current = externalRequest.requestId;
        setSearchQuery(requestedName);
        setCharacterToolbarState(current => ({ ...current, searchOpen: true }));
    }, [characters, externalRequest, isActive]);

    useEffect(() => {
        if (!selectedCharId) {
            setQuickSurfaceContentReady(false);
            return undefined;
        }
        let secondFrame = null;
        const firstFrame = window.requestAnimationFrame(() => {
            secondFrame = window.requestAnimationFrame(() => setQuickSurfaceContentReady(true));
        });
        return () => {
            window.cancelAnimationFrame(firstFrame);
            if (secondFrame !== null) window.cancelAnimationFrame(secondFrame);
        };
    }, [selectedCharId]);
    const quickDetailsByGroup = useMemo(() => {
        const groups = new Map();
        quickVisualDetails.forEach(detail => {
            const name = String(detail.group_name || 'General').trim() || 'General';
            const key = name.toLowerCase();
            if (!groups.has(key)) groups.set(key, { name, items: [] });
            groups.get(key).items.push(detail);
        });
        return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));
    }, [quickVisualDetails]);
    

    const fetchCharacters = async (showLoading = true) => {
        try {
            if (showLoading) setLoading(true);
            const res = await fetch(`${API_BASE}/api/characters`);
            const data = await res.json().catch(() => []);
            if (!res.ok) throw new Error(data.detail || 'Failed to load characters');
            setCharacters(Array.isArray(data) ? data : []);
        } catch (e) {
            console.error("Failed to fetch characters", e);
        } finally {
            if (showLoading) setLoading(false);
        }
    };

    const fetchCollections = async () => {
        try {
            const res = await fetch(`${API_BASE}/api/character-collections`);
            const data = await res.json().catch(() => []);
            if (!res.ok) throw new Error(data.detail || 'Failed to load character collections');
            setCollections(Array.isArray(data) ? data : []);
        } catch (e) {
            console.error('Failed to fetch character collections', e);
        }
    };

    useEffect(() => {
        fetchCharacters();
        fetchCollections();
    }, []);

    useEffect(() => {
        localStorage.setItem('characterViewMode', characterViewMode);
    }, [characterViewMode]);

    useEffect(() => {
        const syncPortalTarget = () => {
            const target = document.getElementById('status-bar-portal-target');
            if (target) setPortalTarget(target);
        };
        syncPortalTarget();
        const observer = new MutationObserver(syncPortalTarget);
        observer.observe(document.body, { childList: true, subtree: true });
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        if (!activeCharacterId) {
            setLinkedMedia([]);
            setLinkedMediaLoading(false);
            return undefined;
        }

        let cancelled = false;
        const cacheKey = Number(activeCharacterId);
        const cachedMedia = linkedMediaCacheRef.current.get(cacheKey);
        if (cachedMedia) {
            setLinkedMedia(cachedMedia);
            setLinkedMediaLoading(false);
        } else {
            setLinkedMedia([]);
            setLinkedMediaLoading(true);
        }
        const fetchLinkedMedia = async () => {
            try {
                const res = await fetch(`${API_BASE}/api/characters/${activeCharacterId}/media`);
                const data = await res.json().catch(() => []);
                if (!res.ok) throw new Error(data.detail || 'Failed to load character media');
                const nextMedia = Array.isArray(data) ? data.map(normalizeCharacterMediaItem) : [];
                linkedMediaCacheRef.current.set(cacheKey, nextMedia);
                if (!cancelled) setLinkedMedia(nextMedia);
            } catch (error) {
                if (!cancelled) {
                    console.error('Failed to fetch character media', error);
                    if (!cachedMedia) setLinkedMedia([]);
                }
            } finally {
                if (!cancelled) setLinkedMediaLoading(false);
            }
        };

        const handleMediaRefresh = (event) => {
            const catalogs = event?.detail?.catalogs;
            if (Array.isArray(event?.detail?.ids) && !catalogs?.includes('characters')) return;
            linkedMediaCacheRef.current.delete(cacheKey);
            setLinkedMediaLoading(true);
            fetchLinkedMedia();
            fetchCharacters(false);
        };

        fetchLinkedMedia();
        window.addEventListener('media-needs-refresh', handleMediaRefresh);
        return () => {
            cancelled = true;
            window.removeEventListener('media-needs-refresh', handleMediaRefresh);
        };
    }, [activeCharacterId]);

    useEffect(() => {
        if (!selectedCharId) {
            setQuickVisualDetails([]);
            setQuickVisualDetailsLoading(false);
            return undefined;
        }

        let cancelled = false;
        const cacheKey = Number(selectedCharId);
        const cachedDetails = visualDetailsCacheRef.current.get(cacheKey);
        if (cachedDetails) {
            setQuickVisualDetails(cachedDetails);
            setQuickVisualDetailsLoading(false);
        } else {
            setQuickVisualDetails([]);
            setQuickVisualDetailsLoading(true);
        }
        const loadDetails = async () => {
            try {
                const response = await fetch(`${API_BASE}/api/characters/${selectedCharId}/visual-details`);
                const data = await response.json().catch(() => []);
                if (!response.ok) throw new Error(data.detail || 'Failed to load visual details');
                const nextDetails = Array.isArray(data) ? data : [];
                visualDetailsCacheRef.current.set(cacheKey, nextDetails);
                if (!cancelled) setQuickVisualDetails(nextDetails);
            } catch (error) {
                if (!cancelled) {
                    console.error('Failed to fetch visual details', error);
                    if (!cachedDetails) setQuickVisualDetails([]);
                }
            } finally {
                if (!cancelled) setQuickVisualDetailsLoading(false);
            }
        };

        const handleDetailsUpdated = (event) => {
            if (!event.detail?.characterId || Number(event.detail.characterId) === Number(selectedCharId)) {
                visualDetailsCacheRef.current.delete(cacheKey);
                setQuickVisualDetailsLoading(true);
                loadDetails();
            }
        };

        loadDetails();
        window.addEventListener('character-visual-details-updated', handleDetailsUpdated);
        return () => {
            cancelled = true;
            window.removeEventListener('character-visual-details-updated', handleDetailsUpdated);
        };
    }, [selectedCharId]);

    const filteredCharacters = useMemo(() => {
        const query = searchQuery.trim().toLowerCase();
        const collection = collectionFilter === 'all'
            ? null
            : collections.find(item => String(item.id) === String(collectionFilter));
        const collectionIds = collection ? new Set(collection.character_ids || []) : null;

        const visible = characters.filter(char => {
            if (query) {
                const haystack = [char.name, char.alias, char.nationality, char.gender]
                    .filter(Boolean)
                    .join(' ')
                    .toLowerCase();
                if (!haystack.includes(query)) return false;
            }
            if (statusFilter === 'active' && (char.hidden || char.archived)) return false;
            if (statusFilter === 'favorite' && !char.favorite) return false;
            if (statusFilter === 'hidden' && !char.hidden) return false;
            if (statusFilter === 'archived' && !char.archived) return false;
            if (genderFilter !== 'all' && String(char.gender || '').toLowerCase() !== genderFilter) return false;
            if (collectionIds && !collectionIds.has(char.id)) return false;
            return true;
        });

        return [...visible].sort((a, b) => {
            const direction = characterSortOrder === 'desc' ? -1 : 1;
            if (sortMode === 'rating') return ((a.rating || 0) - (b.rating || 0)) * direction || a.name.localeCompare(b.name);
            if (sortMode === 'media') return ((a.media_count || 0) - (b.media_count || 0)) * direction || a.name.localeCompare(b.name);
            if (sortMode === 'updated') return String(a.updated_at || a.created_at || '').localeCompare(String(b.updated_at || b.created_at || '')) * direction;
            return a.name.localeCompare(b.name) * direction;
        });
    }, [characters, collections, searchQuery, sortMode, characterSortOrder, statusFilter, genderFilter, collectionFilter]);

    const characterViewStyle = useMemo(() => {
        if (characterViewMode === 'list') return undefined;
        const cols = Math.max(1, Math.min(12, Number(characterDisplay.cols) || 1));
        const gap = Math.max(0, Math.min(64, Number(characterDisplay.gap) || 0));
        const padding = Math.max(0, Math.min(32, Number(characterDisplay.padding) || 0));
        if (characterViewMode === 'masonry') {
            return { columnCount: cols, columnGap: `${gap}px`, padding: `${padding}px` };
        }
        return {
            display: 'grid',
            gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
            gap: `${gap}px`,
            padding: `${padding}px`,
        };
    }, [characterDisplay, characterViewMode]);

    const primeCharacterMedia = (charId) => {
        const cacheKey = Number(charId);
        const cachedMedia = linkedMediaCacheRef.current.get(cacheKey);
        setLinkedMedia(cachedMedia || []);
        setLinkedMediaLoading(!cachedMedia);
    };

    const openQuickView = (charId, mediaType = 'all') => {
        primeCharacterMedia(charId);
        const cachedDetails = visualDetailsCacheRef.current.get(Number(charId));
        setQuickVisualDetails(cachedDetails || []);
        setQuickVisualDetailsLoading(!cachedDetails);
        setQuickSurfaceContentReady(false);
        setOpenedVisualDetail(null);
        setQuickMediaType(mediaType);
        setFullProfileCharId(null);
        setSelectedCharId(charId);
    };

    const openFullProfile = (charId, tab = 'Overview', mediaType = 'all') => {
        primeCharacterMedia(charId);
        setOpenedVisualDetail(null);
        setFullProfileTab(tab);
        setFullProfileMediaType(mediaType);
        setSelectedCharId(null);
        setIsExtended(false);
        setFullProfileCharId(charId);
    };

    const patchCharacterInState = (charId, patch) => {
        setCharacters(prev => prev.map(char => char.id === charId ? { ...char, ...patch } : char));
    };

    const createCollection = async () => {
        const name = collectionName.trim();
        if (!name) return;
        try {
            const res = await fetch(`${API_BASE}/api/character-collections`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.detail || 'Failed to create collection');
            setCollectionName('');
            setShowCollectionComposer(false);
            fetchCollections();
        } catch (e) {
            console.error('Failed to create collection', e);
        }
    };

    const onCharacterCreated = () => {
        setIsAdding(false);
        fetchCharacters();
    };

    const onCharacterUpdated = () => {
        setIsEditingCharacter(false);
        setEditingCharId(null);
        fetchCharacters();
    };

    const saveCustomFields = async (newFields) => {
        const res = await fetch(`${API_BASE}/api/characters/${selectedChar.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ custom_fields: JSON.stringify(newFields) })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || 'Failed to save character fields');
        const serializedFields = JSON.stringify(newFields);
        setCharacters(prev => prev.map(c => c.id === selectedChar.id ? {...c, custom_fields: serializedFields} : c));
    };

    const handleDelete = async (e, id) => {
        e.stopPropagation();
        if (!(await confirmActivity('The character and all its media links will be deleted. The media files stay on disk.', { title: 'Delete this character?', confirmLabel: 'Yes, delete', tone: 'danger' }))) return;
        try {
            const res = await fetch(`${API_BASE}/api/characters/${id}`, { method: 'DELETE' });
            if (!res.ok) throw new Error("Delete failed");
            fetchCharacters();
        } catch(err) {
            notifyActivity({ level: 'error', source: 'Characters', title: 'Delete failed', message: err.message });
        }
    }

    const characterListColumns = [
        {
            id: 'avatar', label: 'Avatar', width: 76, minWidth: 62, maxWidth: 140,
            render: char => char.avatar_id || char.fallback_avatar_id
                ? <img className="entity-list-thumbnail entity-list-character-avatar" src={`${API_BASE}/api/thumbnail/${char.avatar_id || char.fallback_avatar_id}`} alt="" loading="lazy" />
                : <span className="entity-list-avatar-fallback">{String(char.name || '?').slice(0, 1).toUpperCase()}</span>,
        },
        { id: 'name', label: 'Name', width: 210, minWidth: 130, grow: true, sortKey: 'name', render: char => <strong className="entity-list-primary-text">{char.name}</strong> },
        { id: 'alias', label: 'Alias', width: 150, minWidth: 100, render: char => char.alias || '—' },
        { id: 'gender', label: 'Gender', width: 105, minWidth: 84, render: char => <span className="entity-list-inline-icon"><GenderIcon gender={char.gender} className="w-4 h-4" />{char.gender || '—'}</span> },
        { id: 'age', label: 'Age', width: 72, minWidth: 62, align: 'center', render: char => char.age ?? '—' },
        { id: 'nationality', label: 'Nationality', width: 135, minWidth: 96, defaultVisible: false, render: char => char.nationality || '—' },
        { id: 'rating', label: 'Rating', width: 105, minWidth: 86, align: 'center', sortKey: 'rating', render: char => `${'★'.repeat(Math.max(0, Math.min(5, Number(char.rating) || 0)))}${'☆'.repeat(Math.max(0, 5 - (Number(char.rating) || 0)))}` },
        { id: 'images', label: 'Photos', width: 82, minWidth: 70, align: 'center', sortKey: 'media', render: char => char.image_count || 0 },
        { id: 'videos', label: 'Videos', width: 82, minWidth: 70, align: 'center', sortKey: 'media', render: char => char.video_count || 0 },
        { id: 'details', label: 'Details', width: 82, minWidth: 70, align: 'center', render: char => char.visual_detail_count || 0 },
        { id: 'albums', label: 'Albums', width: 82, minWidth: 70, align: 'center', render: char => char.album_count || 0 },
        { id: 'personalTags', label: 'Personal Tags', width: 112, minWidth: 90, defaultVisible: false, align: 'center', render: char => getCharacterTagCount(char) },
        { id: 'mediaTags', label: 'Media Tags', width: 102, minWidth: 84, defaultVisible: false, align: 'center', render: char => char.media_tag_count || 0 },
        {
            id: 'status', label: 'Status', width: 118, minWidth: 92, defaultVisible: false,
            render: char => [char.favorite && 'Favorite', char.hidden && 'Hidden', char.archived && 'Archived'].filter(Boolean).join(' · ') || 'Active',
        },
        { id: 'updated', label: 'Updated', width: 132, minWidth: 105, defaultVisible: false, sortKey: 'updated', render: char => String(char.updated_at || char.created_at || '').slice(0, 10) || '—' },
        {
            id: 'actions', label: '', width: 54, minWidth: 46, maxWidth: 72, align: 'center',
            render: char => (
                <button
                    type="button"
                    className="entity-list-row-action entity-list-row-action--danger"
                    title="Delete Character"
                    aria-label={`Delete ${char.name}`}
                    onClick={(event) => handleDelete(event, char.id)}
                >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                </button>
            ),
        },
    ];

    return (
        <div className="w-full h-full flex flex-col px-4 pb-4 bg-neutral-900 overflow-y-auto min-h-0 relative">
            {!characterSurfaceOpen && <SectionCommandBar
                collapsed={toolbarCollapsed}
                minimized={toolbarCollapsed}
                rounded={sectionToolbarRounded}
                radius={sectionToolbarRadius}
                width="calc(100% - 32px)"
                minWidth="0"
                maxWidth="calc(100% - 32px)"
                className="section-command-bar--flow character-command-bar entity-command-bar"
                onToggleCollapse={() => setToolbarCollapsed(value => !value)}
                collapseTitle={toolbarCollapsed ? 'Show Character Toolbar' : 'Hide Character Toolbar'}
            >
                <div className={`entity-toolbar ${toolbarCollapsed ? 'hidden' : ''}`}>
                    <div className="entity-toolbar__zone entity-toolbar__zone--scope">
                        <div className="character-create-menu">
                            <button type="button" className="entity-toolbar__trigger is-active" title="Add or search Character metadata" aria-haspopup="menu" aria-label="Add or search Character metadata">
                                <PlusIcon />
                            </button>
                            <div className="character-create-menu__popover" role="menu">
                                <button type="button" role="menuitem" onClick={() => setIsAdding(true)}>
                                    <PlusIcon className="w-4 h-4" />
                                    <span>Add Character</span>
                                </button>
                                <button type="button" role="menuitem" onClick={() => setMetadataTarget(null)}>
                                    <MetadataIcon className="w-4 h-4" />
                                    <span>Search Metadata</span>
                                </button>
                            </div>
                        </div>
                    </div>

                    <div className="entity-toolbar__zone entity-toolbar__zone--work">
                        <button
                            type="button"
                            onClick={() => patchCharacterToolbarState(current => ({ searchOpen: !current.searchOpen }))}
                            className={`gallery-toolbar-action entity-toolbar__icon-button ${characterSearchOpen || searchQuery ? 'is-active' : ''}`}
                            title="Search Characters"
                            aria-label="Search Characters"
                            aria-pressed={characterSearchOpen}
                        >
                            <SearchIcon />
                        </button>
                        <AnimatePresence initial={false}>
                            {characterSearchOpen && (
                                <motion.div
                                    initial={{ opacity: 0, scaleX: 0.94 }}
                                    animate={{ opacity: 1, scaleX: 1 }}
                                    exit={{ opacity: 0, scaleX: 0.94 }}
                                    transition={{ duration: 0.16 }}
                                    className="entity-toolbar__search"
                                >
                                    <input
                                        value={searchQuery}
                                        onChange={e => setSearchQuery(e.target.value)}
                                        placeholder="Search characters, aliases, nationality…"
                                    />
                                    {searchQuery && (
                                        <button type="button" onClick={() => setSearchQuery('')} title="Clear search" aria-label="Clear search">
                                            <CloseIcon className="w-3.5 h-3.5" />
                                        </button>
                                    )}
                                </motion.div>
                            )}
                        </AnimatePresence>
                        <div className="entity-toolbar__work-actions">
                            <button
                                type="button"
                                onClick={() => patchCharacterToolbarState(current => ({
                                    filtersOpen: !current.filtersOpen,
                                    collectionOpen: false,
                                    viewExpanded: false,
                                }))}
                                className={`gallery-toolbar-action entity-toolbar__icon-button ${showToolbarFilters || hasCharacterFilters ? 'is-active' : ''}`}
                                title="Character filters"
                                aria-label="Character filters"
                                aria-pressed={showToolbarFilters}
                            >
                                <FilterIcon />
                            </button>
                            <button
                                type="button"
                                onClick={() => patchCharacterToolbarState(current => ({
                                    collectionOpen: !current.collectionOpen,
                                    filtersOpen: false,
                                    viewExpanded: false,
                                }))}
                                className={`gallery-toolbar-action entity-toolbar__icon-button ${showCollectionComposer ? 'is-active' : ''}`}
                                title="Character Collections"
                                aria-label="Character Collections"
                                aria-pressed={showCollectionComposer}
                            >
                                <CollectionIcon />
                            </button>
                        </div>
                    </div>

                    <div className="entity-toolbar__zone entity-toolbar__zone--view">
                        {(() => {
                            const currentView = CHARACTER_VIEW_MODES.find(mode => mode.id === characterViewMode) || CHARACTER_VIEW_MODES[0];
                            const CurrentViewIcon = currentView.Icon;
                            return (
                                <button
                                    type="button"
                                    className={`entity-toolbar__trigger ${characterViewToolsExpanded ? 'is-active' : ''}`}
                                    onClick={() => patchCharacterToolbarState(current => ({
                                        viewExpanded: !current.viewExpanded,
                                        filtersOpen: false,
                                        collectionOpen: false,
                                    }))}
                                    title={`${currentView.label} · View tools`}
                                    aria-label={`${currentView.label} · View tools`}
                                    aria-expanded={characterViewToolsExpanded}
                                >
                                    <CurrentViewIcon />
                                    <ChevronIcon className="entity-toolbar__chevron entity-toolbar__chevron--left" />
                                </button>
                            );
                        })()}
                        <AnimatePresence initial={false}>
                            {characterViewToolsExpanded && (
                                <motion.div
                                    initial={{ opacity: 0, width: 0, x: 6 }}
                                    animate={{ opacity: 1, width: 'auto', x: 0 }}
                                    exit={{ opacity: 0, width: 0, x: 6 }}
                                    transition={{ duration: 0.16 }}
                                    className="entity-toolbar__expander entity-toolbar__expander--view"
                                >
                                    {CHARACTER_VIEW_MODES.filter(mode => mode.id !== characterViewMode).map(({ id, label, Icon }) => (
                                        <button
                                            key={id}
                                            type="button"
                                            onClick={() => setCharacterViewMode(id)}
                                            className="gallery-toolbar-action entity-toolbar__icon-button"
                                            title={label}
                                            aria-label={label}
                                        >
                                            <Icon />
                                        </button>
                                    ))}
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setShowDisplaySettings(value => !value);
                                            setShowCardControls(false);
                                        }}
                                        className={`gallery-toolbar-action entity-toolbar__icon-button ${showDisplaySettings ? 'is-active' : ''}`}
                                        title="Display Settings"
                                        aria-label="Display Settings"
                                        aria-pressed={showDisplaySettings}
                                    >
                                        <DisplaySettingsIcon />
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setShowCardControls(value => !value);
                                            setShowDisplaySettings(false);
                                        }}
                                        className={`gallery-toolbar-action entity-toolbar__icon-button ${showCardControls ? 'is-active' : ''}`}
                                        title="Quick Card & Motion Settings"
                                        aria-label="Quick Card & Motion Settings"
                                        aria-pressed={showCardControls}
                                    >
                                        <CardStyleIcon />
                                    </button>
                                </motion.div>
                            )}
                        </AnimatePresence>
                    </div>
                </div>

                {showToolbarFilters && !toolbarCollapsed && (
                    <div className="character-command-secondary entity-toolbar-tray character-toolbar-filter-tray">
                        <div className="entity-toolbar-tray__title">
                            <FilterIcon />
                            <span>Character scope</span>
                        </div>
                        <div className="character-command-secondary__controls">
                            <select value={sortMode} onChange={e => setSortMode(e.target.value)} className="gallery-toolbar-select entity-toolbar-tray__select">
                                <option value="name">Sort: Name</option>
                                <option value="rating">Sort: Rating</option>
                                <option value="media">Sort: Media count</option>
                                <option value="updated">Sort: Recently updated</option>
                            </select>
                            <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="gallery-toolbar-select entity-toolbar-tray__select">
                                <option value="active">Status: Active</option>
                                <option value="all">Status: All</option>
                                <option value="favorite">Status: Favorites</option>
                                <option value="hidden">Status: Hidden</option>
                                <option value="archived">Status: Archived</option>
                            </select>
                            <select value={genderFilter} onChange={e => setGenderFilter(e.target.value)} className="gallery-toolbar-select entity-toolbar-tray__select">
                                <option value="all">Gender: All</option>
                                {[...new Set(characters.map(char => String(char.gender || '').trim()).filter(Boolean))]
                                    .sort((a, b) => a.localeCompare(b))
                                    .map(gender => <option key={gender} value={gender.toLowerCase()}>{gender}</option>)}
                            </select>
                            <select value={collectionFilter} onChange={e => setCollectionFilter(e.target.value)} className="gallery-toolbar-select entity-toolbar-tray__select">
                                <option value="all">Collection: All</option>
                                {collections.map(collection => <option key={collection.id} value={collection.id}>{collection.name} ({collection.member_count || 0})</option>)}
                            </select>
                        </div>
                    </div>
                )}

                {showDisplaySettings && characterViewToolsExpanded && !toolbarCollapsed && (
                    <div className="character-command-secondary gallery-display-strip">
                        <div className="gallery-display-strip__inner">
                            <div className="gallery-display-strip__heading">
                                <DisplaySettingsIcon className="w-4 h-4" />
                                <strong>Layout controls</strong>
                            </div>
                            <DisplayLayoutControls
                                layoutMode={characterViewMode}
                                values={characterDisplay}
                                cardRadius={characterCardPresentation.radius}
                                cardRadiusInherited={characterCardPresentation.radiusInherited}
                                onCardRadiusChange={(radius) => updateGlobalSettings({
                                    cardPresentation: {
                                        ...(globalSettings.cardPresentation || {}),
                                        sections: {
                                            ...(globalSettings.cardPresentation?.sections || {}),
                                            characters: {
                                                ...(globalSettings.cardPresentation?.sections?.characters || {}),
                                                radius,
                                            },
                                        },
                                    },
                                })}
                                onCardRadiusReset={() => updateGlobalSettings({
                                    cardPresentation: {
                                        ...(globalSettings.cardPresentation || {}),
                                        sections: {
                                            ...(globalSettings.cardPresentation?.sections || {}),
                                            characters: {
                                                ...(globalSettings.cardPresentation?.sections?.characters || {}),
                                                radius: 'inherit',
                                            },
                                        },
                                    },
                                })}
                                onChange={(updates) => updateSectionViewSettings('characters', {
                                    ...(updates.cols !== undefined ? { cols: updates.cols } : {}),
                                    ...(updates.gap !== undefined ? { gap: updates.gap } : {}),
                                    ...(updates.zoom !== undefined ? { zoom: updates.zoom } : {}),
                                    ...(updates.padding !== undefined ? { padding: updates.padding } : {}),
                                })}
                            />
                            <button type="button" onClick={() => setShowDisplaySettings(false)} className="gallery-toolbar-action gallery-display-strip__close p-1.5" title="Close display controls" aria-label="Close display controls">
                                <CloseIcon />
                            </button>
                        </div>
                    </div>
                )}

                {showCardControls && characterViewToolsExpanded && !toolbarCollapsed && (
                    <div className="character-command-secondary gallery-display-strip quick-card-strip">
                        <div className="gallery-display-strip__inner">
                            <div className="gallery-display-strip__heading">
                                <span>Quick style</span>
                                <strong>Cards & motion</strong>
                            </div>
                            <QuickCardControls
                                section="characters"
                                globalSettings={globalSettings}
                                updateGlobalSettings={updateGlobalSettings}
                            />
                            <button type="button" onClick={() => setShowCardControls(false)} className="gallery-toolbar-action gallery-display-strip__close p-1.5" title="Close quick card settings" aria-label="Close quick card settings">
                                <CloseIcon />
                            </button>
                        </div>
                    </div>
                )}

                {showCollectionComposer && !toolbarCollapsed && (
                    <div className="character-command-secondary entity-toolbar-tray">
                        <div className="entity-toolbar-tray__title">
                            <CollectionIcon />
                            <span>New collection</span>
                        </div>
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                            <input
                                value={collectionName}
                                onChange={e => setCollectionName(e.target.value)}
                                onKeyDown={e => { if (e.key === 'Enter') createCollection(); }}
                                placeholder="New collection name"
                                className="section-command-input flex-1 min-w-[180px]"
                            />
                            <button onClick={createCollection} className="gallery-toolbar-action is-active px-3 py-1.5 text-xs font-bold">Create</button>
                            <button onClick={() => { setShowCollectionComposer(false); setCollectionName(''); }} className="gallery-toolbar-action px-3 py-1.5 text-xs">Cancel</button>
                        </div>
                    </div>
                )}
            </SectionCommandBar>}

            {isActive && portalTarget && !characterSurfaceOpen && createPortal(
                <div
                    className="activity-context-strip"
                    onClick={(event) => {
                        event.stopPropagation();
                        toggleActivityDrawer('summary');
                    }}
                >
                    <div className="activity-context-primary">
                        <span>Characters: <strong>{filteredCharacters.length}</strong> / {characters.length}</span>
                        <span>Mode: <strong>{characterViewMode}</strong></span>
                    </div>
                    <div className="activity-context-secondary">
                        <span>Sort: {sortMode}</span>
                        {hasCharacterFilters && <span>Filtered</span>}
                    </div>
                </div>,
                portalTarget
            )}

            {loading ? (
                <div className="flex-1 flex items-center justify-center">
                    <div className="w-10 h-10 border-4 border-pink-500/30 border-t-pink-500 rounded-full animate-spin"></div>
                </div>
            ) : characters.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center text-slate-500 opacity-60">
                    <UserIcon />
                    <h2 className="text-xl font-bold mt-4 tracking-widest">NO CHARACTERS FOUND</h2>
                    <p className="text-sm mt-2">Click Add Character to start building your cast.</p>
                </div>
            ) : filteredCharacters.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center text-[var(--ui-text-muted)] min-h-60">
                    <UserIcon />
                    <h2 className="text-lg font-bold mt-4 tracking-widest">NO MATCHING CHARACTERS</h2>
                    <p className="text-sm mt-2">Adjust search or filters to bring characters back into view.</p>
                </div>
            ) : characterViewMode === 'list' ? (
                <div className={`character-list-host flex-1 min-h-[360px] pb-24 ${isExtended ? 'hidden' : ''}`}>
                    <EntityListView
                        items={filteredCharacters}
                        columns={characterListColumns}
                        storageKey="characters"
                        rowHeight={62}
                        sortBy={sortMode}
                        sortOrder={characterSortOrder}
                        onSort={(field, order) => {
                            setSortMode(field);
                            setCharacterSortOrder(order);
                        }}
                        onRowClick={(event, char) => {
                            if (event.target.closest('button, input, select, a')) return;
                            openQuickView(char.id);
                        }}
                    />
                </div>
            ) : (
                <div
                    className={`character-view character-view--${characterViewMode} ${characterViewMode === 'masonry' ? '' : 'items-start'} pb-24 ${isExtended ? 'hidden' : ''}`}
                    style={characterViewStyle}
                >
                    <AnimatePresence>
                        {filteredCharacters.map(char => (
                            <motion.div 
                                key={char.id}
                                {...getSurfaceLayoutProps(openSurfaceAnimation, 'character', char.id)}
                                {...(openSurfaceAnimation === 'morph'
                                    ? { initial: false }
                                    : openSurfaceAnimation === 'none'
                                        ? { initial: false }
                                        : {
                                            initial: { opacity: 0, scale: 0.9 },
                                            animate: { opacity: 1, scale: 1 },
                                            exit: { opacity: 0, scale: 0.9 },
                                        })}
                                onClick={() => openQuickView(char.id)}
                                data-card-section="characters"
                                data-card-style={characterCardPresentation.style}
                                data-card-hover={characterCardPresentation.hover}
                                className={`character-card character-card--${characterViewMode} ${cardPresentationClasses(characterCardPresentation)} group relative bg-slate-800/80 hover:bg-slate-700/80 transition-all duration-300 rounded-2xl overflow-hidden cursor-pointer flex flex-col ${characterViewMode === 'masonry' ? 'mb-4 break-inside-avoid w-full' : ''}`}
                                style={{
                                    zoom: Math.max(0.6, Math.min(1.6, Number(characterDisplay.zoom || 100) / 100)),
                                    borderRadius: `${characterCardPresentation.radius}px`,
                                }}
                            >
                                <div className="absolute top-2 left-2 z-10 flex gap-1 pointer-events-none">
                                    {char.favorite ? <span className="w-7 h-7 rounded-full bg-black/60 border border-amber-300/30 text-amber-300 flex items-center justify-center text-xs backdrop-blur-md">★</span> : null}
                                    {char.hidden ? <span className="px-2 h-7 rounded-full bg-black/60 border border-sky-300/20 text-sky-200 flex items-center text-[10px] font-bold backdrop-blur-md">HIDDEN</span> : null}
                                    {char.archived ? <span className="px-2 h-7 rounded-full bg-black/60 border border-slate-300/20 text-slate-200 flex items-center text-[10px] font-bold backdrop-blur-md">ARCHIVED</span> : null}
                                </div>
                                <button onClick={(e) => handleDelete(e, char.id)} className="absolute top-2 right-2 bg-black/60 hover:bg-rose-600 p-1.5 rounded-lg opacity-0 group-hover:opacity-100 transition-all z-10 text-white backdrop-blur-md">
                                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                                </button>
                                
                                <div className="character-card__visual aspect-[4/5] bg-slate-900 w-full relative flex items-center justify-center overflow-hidden">
                                    {char.avatar_id ? (
                                        <img src={`${API_BASE}/api/thumbnail/${char.avatar_id}`} alt={char.name} className={`w-full h-full object-cover transition-transform duration-700 ${characterCardPresentation.hover === 'zoom' ? 'group-hover:scale-110' : ''}`} loading="lazy" />
                                    ) : char.fallback_avatar_id ? (
                                        <img src={`${API_BASE}/api/thumbnail/${char.fallback_avatar_id}`} alt={char.name} className={`w-full h-full object-cover transition-transform duration-700 ${characterCardPresentation.hover === 'zoom' ? 'group-hover:scale-110' : ''}`} loading="lazy" />
                                    ) : (
                                        <div className={`text-slate-700 transition-transform duration-500 ${characterCardPresentation.hover === 'zoom' ? 'group-hover:scale-110' : ''}`}><UserIcon /></div>
                                    )}
                                    <div className="absolute inset-0 bg-gradient-to-t from-slate-900 via-transparent to-transparent opacity-90"></div>
                                    <div className="character-card__identity absolute bottom-3 left-3 right-3">
                                        <div className="flex items-center gap-2 mb-0.5 min-w-0">
                                            <h3 className="text-white font-black text-lg truncate drop-shadow-md flex-1">{char.name}</h3>
                                            <div className="flex-shrink-0">
                                                <GenderIcon gender={char.gender} className="w-4 h-4 shadow-sm" />
                                            </div>
                                        </div>
                                        <div className="flex justify-between items-center">
                                            <span className="text-pink-300 text-xs font-bold bg-pink-900/50 px-2 py-0.5 rounded-full border border-pink-500/20 truncate max-w-[100px]">{char.alias || 'No Alias'}</span>
                                            <div className="flex gap-0.5 text-amber-400">
                                                {Array.from({length: 5}).map((_, i) => <StarIcon key={i} filled={i < char.rating} />)}
                                            </div>
                                        </div>
                                    </div>
                                </div>
                                
                                <div className="character-card__stats flex border-t border-slate-700/50 bg-slate-900/40 divide-x divide-slate-700/50">
                                    <button onClick={(e) => { e.stopPropagation(); openFullProfile(char.id, 'Tags'); }} className="flex-1 py-2 flex flex-col items-center group/stat" title="Personal Tags">
                                        <TagIcon className="w-3.5 h-3.5 text-indigo-400 group-hover/stat:scale-110 transition-transform" />
                                        <span className="text-[10px] font-black text-slate-200 mt-0.5">
                                            {(() => {
                                                try {
                                                    const tgs = Array.isArray(char.tags) ? char.tags : JSON.parse(char.tags || '[]');
                                                    return tgs.length;
                                                } catch { return 0; }
                                            })()}
                                        </span>
                                    </button>
                                    <button onClick={(e) => { e.stopPropagation(); openFullProfile(char.id, 'Tags'); }} className="flex-1 py-2 flex flex-col items-center group/stat" title="Media Tags">
                                        <HashIcon className="w-3.5 h-3.5 text-pink-400 group-hover/stat:scale-110 transition-transform" />
                                        <span className="text-[10px] font-black text-slate-200 mt-0.5">{char.media_tag_count || 0}</span>
                                    </button>
                                    <button onClick={(e) => { e.stopPropagation(); openQuickView(char.id, 'image'); }} className="flex-1 py-2 flex flex-col items-center group/stat" title="Photos">
                                        <ImageIcon className="w-3.5 h-3.5 text-emerald-400 group-hover/stat:scale-110 transition-transform" />
                                        <span className="text-[10px] font-black text-slate-200 mt-0.5">{char.image_count || 0}</span>
                                    </button>
                                    <button onClick={(e) => { e.stopPropagation(); openFullProfile(char.id, 'Details'); }} className="flex-1 py-2 flex flex-col items-center group/stat" title="Visual Details">
                                        <VisualDetailIcon className="w-3.5 h-3.5 text-cyan-400 group-hover/stat:scale-110 transition-transform" />
                                        <span className="text-[10px] font-black text-slate-200 mt-0.5">{char.visual_detail_count || 0}</span>
                                    </button>
                                    <button onClick={(e) => { e.stopPropagation(); openFullProfile(char.id, 'Albums'); }} className="flex-1 py-2 flex flex-col items-center group/stat" title="Albums">
                                        <AlbumIcon className="w-3.5 h-3.5 text-amber-400 group-hover/stat:scale-110 transition-transform" />
                                        <span className="text-[10px] font-black text-slate-200 mt-0.5">{char.album_count || 0}</span>
                                    </button>
                                    <button onClick={(e) => { e.stopPropagation(); openQuickView(char.id, 'video'); }} className="flex-1 py-2 flex flex-col items-center group/stat" title="Videos">
                                        <VideoIcon className="w-3.5 h-3.5 text-rose-400 group-hover/stat:scale-110 transition-transform" />
                                        <span className="text-[10px] font-black text-slate-200 mt-0.5">{char.video_count || 0}</span>
                                    </button>
                                </div>
                            </motion.div>
                        ))}
                    </AnimatePresence>
                </div>
            )}

            {/* Smart Character Modal */}
            <AnimatePresence>
                {selectedChar && (
                    <motion.div
                        initial={false}
                        className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4"
                    >
                        <motion.div
                            {...getSurfaceBackdropMotion(openSurfaceAnimation)}
                            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
                            onClick={() => { setSelectedCharId(null); setIsExtended(false); }}
                        />
                        <motion.div 
                            {...getSurfaceLayoutProps(openSurfaceAnimation, 'character', selectedChar.id)}
                            {...getSurfaceContentMotion(openSurfaceAnimation)}
                            className={`character-quick-view-surface bg-slate-900 border border-slate-700/50 shadow-2xl relative z-[1] flex flex-col overflow-hidden transition-[width,height,border-radius] duration-300 ${
                                isExtended 
                                    ? 'is-extended w-full h-full rounded-none fixed inset-0 z-50'
                                    : 'w-full sm:w-11/12 max-w-6xl h-[92vh] sm:h-[85vh] rounded-[var(--ui-radius-lg)]'
                            }`}
                        >
                            {/* Modal Header/Banner */}
                            {/* Modal Header/Banner */}
                            <div className="relative flex-shrink-0 w-full overflow-hidden bg-slate-800">
                                {/* Banner BG */}
                                <div className="absolute inset-0 z-0">
                                    {selectedChar.banner_id ? (
                                        <img src={`${API_BASE}/api/serve_by_id/${selectedChar.banner_id}`} className="w-full h-full object-cover opacity-60" alt="Banner" />
                                    ) : selectedChar.fallback_banner_id ? (
                                        <img src={`${API_BASE}/api/serve_by_id/${selectedChar.fallback_banner_id}`} className="w-full h-full object-cover opacity-40 blur-sm mix-blend-luminosity" alt="Fallback Banner" />
                                    ) : (
                                        <div className="w-full h-full bg-gradient-to-br from-slate-800 to-pink-900/20" />
                                    )}
                                    <div className="absolute inset-0 bg-gradient-to-t from-slate-900 via-slate-900/80 to-transparent" />
                                </div>
                                
                                {/* Header Controls */}
                                <div className="absolute top-2 right-2 sm:top-4 sm:right-4 flex max-w-[calc(100%-1rem)] flex-wrap justify-end gap-1 sm:gap-2 z-20">
                                    <button onClick={() => openFullProfile(
                                        selectedChar.id,
                                        quickMediaType === 'details' ? 'Details' : quickMediaType === 'all' ? 'Overview' : 'Media',
                                        quickMediaType === 'details' ? 'all' : quickMediaType,
                                    )} className="character-surface-icon-button" title="Open Full Profile" aria-label="Open Full Profile">
                                        <FullProfileIcon />
                                    </button>
                                    <button onClick={() => setMetadataTarget(selectedChar)} className="character-surface-icon-button text-pink-200" title="Search Metadata" aria-label="Search Metadata">
                                        <MetadataIcon />
                                    </button>
                                    <button onClick={() => setMediaPickerCharacterId(selectedChar.id)} className="character-surface-icon-button text-cyan-200" title="Add Media" aria-label="Add Media">
                                        <AddMediaIcon />
                                    </button>
                                    <button onClick={() => onCreateVisualDetail?.(selectedChar.id)} className="character-surface-icon-button text-cyan-200" title="Add Visual Detail" aria-label="Add Visual Detail">
                                        <VisualDetailIcon />
                                    </button>
                                    <button onClick={() => { setEditingCharId(selectedChar.id); setIsEditingCharacter(true); }} className="character-surface-icon-button" title="Edit Character" aria-label="Edit Character">
                                        <EditIcon />
                                    </button>
                                    <button onClick={() => setIsExtended(!isExtended)} className="character-surface-icon-button" title={isExtended ? 'Restore Quick View' : 'Expand Quick View'} aria-label={isExtended ? 'Restore Quick View' : 'Expand Quick View'}>
                                        {isExtended ? <CollapseIcon /> : <ExpandIcon />}
                                    </button>
                                    <button onClick={() => { setSelectedCharId(null); setIsExtended(false); }} className="character-surface-icon-button character-surface-icon-button--danger" title="Close Quick View" aria-label="Close Quick View">
                                        <CloseIcon />
                                    </button>
                                </div>

                                {/* Character Info Overlay - Stash Style */}
                                 <div className="relative z-10 p-3 pt-14 sm:p-6 sm:pt-16 flex flex-col gap-3 sm:gap-4">
                                    <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-end sm:gap-6">
                                        <div className="w-24 h-24 md:w-32 md:h-32 rounded-2xl overflow-hidden border-2 border-slate-700/50 shadow-[0_20px_50px_rgba(0,0,0,0.5)] bg-slate-800 flex-shrink-0 relative">
                                            {selectedChar.avatar_id ? (
                                                <img src={`${API_BASE}/api/thumbnail/${selectedChar.avatar_id}`} className="w-full h-full object-cover" alt="Avatar" />
                                            ) : selectedChar.fallback_avatar_id ? (
                                                <img src={`${API_BASE}/api/thumbnail/${selectedChar.fallback_avatar_id}`} className="w-full h-full object-cover" alt="Fallback Avatar" />
                                            ) : (
                                                <div className="w-full h-full flex items-center justify-center text-slate-500"><UserIcon /></div>
                                            )}
                                        </div>
                                        <div className="flex-1 pb-2">
                                            <h1 className="text-2xl sm:text-3xl md:text-5xl font-black text-white drop-shadow-lg flex flex-wrap items-center gap-2 sm:gap-4">
                                                {selectedChar.name}
                                                <GenderIcon gender={selectedChar.gender} className="w-6 h-6 md:w-8 md:h-8" />
                                                <span className="text-sm md:text-base font-bold bg-pink-600/80 px-3 py-1 rounded-full text-pink-50">{selectedChar.alias || 'No Alias'}</span>
                                            </h1>
                                            <div className="flex flex-wrap gap-x-3 gap-y-1 sm:gap-4 mt-2 text-slate-300 text-sm font-semibold">
                                                <span>{selectedChar.age || '?'} Years Old</span>
                                                <span>•</span>
                                                <span>{selectedChar.gender || 'Unknown'}</span>
                                                <div className="flex gap-0.5 text-amber-400 ml-4 border-l border-white/20 pl-4">
                                                    {Array.from({length: 5}).map((_, i) => <StarIcon key={i} filled={i < selectedChar.rating} />)}
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                    
                                    {/* Glassmorphism Metadata Row */}
                                    <div className="flex flex-col gap-3 ml-0 md:ml-[152px]"> {/* Offset by avatar width 32*4 + gap 24 */}
                                        {selectedChar.bio && (
                                            <p className="text-sm text-slate-200 bg-slate-900/60 backdrop-blur-md p-3 rounded-lg border border-slate-700/50 max-w-4xl leading-relaxed whitespace-pre-wrap">
                                                {selectedChar.bio}
                                            </p>
                                        )}
                                        <DynamicFieldsManager 
                                            inline={true}
                                            customFields={selectedChar.custom_fields}
                                            onSave={saveCustomFields}
                                            title="Specs"
                                        />
                                    </div>
                                </div>
                            </div>
                            
                            {/* Layout below header */}
                            <div className="flex min-h-0 flex-1 flex-col bg-slate-950">
                                <div className="min-h-0 flex-1 relative overflow-hidden">
                                    {quickSurfaceContentReady ? <MediaGrid
                                        isActive={isActive}
                                        mediaList={linkedMedia}
                                        groupedMedia={null}
                                        onSelect={(media, scopeList) => onSelect?.(media, scopeList?.length ? scopeList : linkedMedia)}
                                        onDelete={() => {}}
                                        enableAnimations={false}
                                        characterContextId={selectedChar.id}
                                        mediaType={quickMediaType}
                                        onMediaTypeChange={setQuickMediaType}
                                        mediaTypeOptions={QUICK_VIEW_TABS}
                                        baseQuery={{
                                            type: quickMediaType === 'details' ? 'all' : quickMediaType,
                                        }}
                                        contentOverride={quickMediaType === 'details' ? (
                                            <div className="h-full overflow-y-auto p-5">
                                                {quickVisualDetailsLoading ? (
                                                    <div className="flex h-full items-center justify-center text-sm uppercase tracking-widest text-slate-500">Loading visual details…</div>
                                                ) : quickDetailsByGroup.length ? (
                                                    <div className="space-y-5">
                                                        {quickDetailsByGroup.map(group => (
                                                            <section key={group.name} className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-hairline)] bg-[var(--ui-surface-raised)] p-4">
                                                                <div className="mb-3 flex items-center justify-between gap-3">
                                                                    <h3 className="font-black text-[var(--ui-text)]">{group.name}</h3>
                                                                    <span className="text-[10px] uppercase tracking-wider text-[var(--ui-text-muted)]">{group.items.length} detail{group.items.length === 1 ? '' : 's'}</span>
                                                                </div>
                                                                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                                                                    {group.items.map(detail => (
                                                                        <button
                                                                            key={detail.id}
                                                                            type="button"
                                                                            onClick={() => setOpenedVisualDetail(detail)}
                                                                            className="group overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-hairline)] bg-[var(--ui-surface-soft)] text-left hover:border-[var(--ui-accent)]"
                                                                        >
                                                                            <VisualDetailPreview detail={detail} className="w-full transition-transform duration-300 group-hover:scale-[1.02]" />
                                                                            <div className="space-y-1 p-3">
                                                                                <div className="truncate text-xs font-black text-[var(--ui-text)]">{detail.label || 'Detail'}</div>
                                                                                <div className="truncate text-[10px] text-[var(--ui-text-muted)]">{detail.file_name}</div>
                                                                            </div>
                                                                        </button>
                                                                    ))}
                                                                </div>
                                                            </section>
                                                        ))}
                                                    </div>
                                                ) : (
                                                    <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-[var(--ui-text-muted)]">
                                                        <VisualDetailIcon className="h-7 w-7 opacity-60" />
                                                        <div>
                                                            <div className="text-sm font-black text-[var(--ui-text-secondary)]">No visual details yet</div>
                                                            <div className="mt-1 text-xs">Create cropped references for this character.</div>
                                                        </div>
                                                        <button type="button" onClick={() => onCreateVisualDetail?.(selectedChar.id)} className="gallery-toolbar-action is-active px-3 py-1.5 text-xs font-bold">Add Detail</button>
                                                    </div>
                                                )}
                                            </div>
                                        ) : linkedMediaLoading ? (
                                            <div className="w-full h-full flex items-center justify-center text-slate-500 text-sm tracking-widest uppercase">
                                                Loading linked media...
                                            </div>
                                        ) : null}
                                    /> : (
                                        <div className="absolute inset-0 flex items-center justify-center text-xs font-bold uppercase tracking-[0.14em] text-slate-600">
                                            Opening character…
                                        </div>
                                    )}
                                </div>
                            </div>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>

            <AnimatePresence>
                {fullProfileChar && (
                    <CharacterFullProfile
                        character={fullProfileChar}
                        linkedMedia={linkedMedia}
                        linkedMediaLoading={linkedMediaLoading}
                        characters={characters}
                        collections={collections}
                        initialTab={fullProfileTab}
                        initialMediaType={fullProfileMediaType}
                        onClose={() => setFullProfileCharId(null)}
                        onSelectMedia={(media, scope) => onSelect?.(media, scope)}
                        onCharacterPatched={(patch) => patchCharacterInState(fullProfileChar.id, patch)}
                        onCollectionsChanged={fetchCollections}
                        onEdit={() => { setEditingCharId(fullProfileChar.id); setIsEditingCharacter(true); }}
                        onMetadata={() => setMetadataTarget(fullProfileChar)}
                        onAddMedia={() => setMediaPickerCharacterId(fullProfileChar.id)}
                        onAddVisualDetail={() => onCreateVisualDetail?.(fullProfileChar.id)}
                        onEditVisualDetail={(detail) => onCreateVisualDetail?.(fullProfileChar.id, detail)}
                        onOpenVisualDetail={setOpenedVisualDetail}
                    />
                )}
            </AnimatePresence>

            <VisualDetailViewer
                detail={openedVisualDetail}
                onClose={() => setOpenedVisualDetail(null)}
                onOpenSource={(detail) => {
                    const sourceMedia = linkedMedia.find(item => Number(item.id) === Number(detail.media_asset_id))
                        || mediaList.find(item => Number(item.id) === Number(detail.media_asset_id));
                    if (!sourceMedia) return;
                    setOpenedVisualDetail(null);
                    onSelect?.(sourceMedia, linkedMedia.length ? linkedMedia : mediaList);
                }}
            />

            <CharacterMediaPicker
                isOpen={Boolean(mediaPickerCharacter)}
                character={mediaPickerCharacter}
                mediaList={mediaList}
                linkedMedia={mediaPickerCharacter?.id === activeCharacterId ? linkedMedia : []}
                onClose={() => setMediaPickerCharacterId(null)}
                onLinked={(result) => {
                    requestMediaRefresh({ ids: result?.media_ids || [], catalogs: ['characters'] });
                    fetchCharacters(false);
                }}
            />

            {/* Add Character Modal */}
            <CharacterCreator 
                isOpen={isAdding || isEditingCharacter}
                onClose={() => { setIsAdding(false); setIsEditingCharacter(false); setEditingCharId(null); }}
                onCreated={onCharacterCreated}
                onUpdated={onCharacterUpdated}
                mediaList={mediaList}
                character={isEditingCharacter ? editingCharacter : null}
            />
            <CharacterMetadataBrowser
                isOpen={metadataTarget !== undefined}
                targetCharacter={metadataTarget || null}
                onClose={() => setMetadataTarget(undefined)}
                onImported={() => {
                    fetchCharacters(false);
                    setMetadataTarget(undefined);
                }}
            />
        </div>
    );
}
