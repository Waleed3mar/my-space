import { useMemo, useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { API_BASE } from '../config';
import { notifyActivity } from '../lib/activityCenter';
import { itemMatchesFilters, normalizeFilters } from '../utils/mediaFilters';

const FilterIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-5 h-5 pr-1" stroke="currentColor" strokeWidth="2"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" /></svg>;
const SortAscIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M3 4h13M3 8h9m-9 4h6m4 0l4-4m0 0l4 4m-4-4v14" /></svg>;
const SortDescIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M3 4h13M3 8h9m-9 4h6m4 4l-4 4m0 0l-4-4m4 4V4" /></svg>;
const CloseIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-5 h-5" stroke="currentColor" strokeWidth="2"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>;
const SaveIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path d="M19 21H5a2 2 0 01-2-2V5a2 2 0 012-2h11l5 5v11a2 2 0 01-2 2z"></path><polyline points="17 21 17 13 7 13 7 21"></polyline><polyline points="7 3 7 8 15 8"></polyline></svg>;
const TrashIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path d="M3 6h18M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"></path></svg>;
const CollectionIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path d="M4 7h5l2 2h9v9a2 2 0 01-2 2H6a2 2 0 01-2-2V7z"/><path d="M8 4h4l2 2h6"/></svg>;
const RefreshIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path d="M20 11a8 8 0 10-2.34 5.66"/><polyline points="20 4 20 11 13 11"/></svg>;

export default function FilterPanel({ filters, setFilters, sortBy, setSortBy, sortOrder, setSortOrder, onClose, mediaList }) {
    
    // Saved Filters State
    const [savedFilters, setSavedFilters] = useState([]);
    const [isSavingFilter, setIsSavingFilter] = useState(false);
    const [newFilterName, setNewFilterName] = useState('');
    const [smartCollections, setSmartCollections] = useState([]);
    const [isSavingSmartCollection, setIsSavingSmartCollection] = useState(false);
    const [newSmartCollectionName, setNewSmartCollectionName] = useState('');

    useEffect(() => {
        fetch(`${API_BASE}/api/filters`).then(r=>r.json()).then(data=>{
            if (data.filters) setSavedFilters(data.filters);
        }).catch(()=>{});
    }, []);

    const refreshSmartCollections = async () => {
        const res = await fetch(`${API_BASE}/api/smart-collections`);
        if (!res.ok) throw new Error(`Smart collections refresh failed: HTTP ${res.status}`);
        const data = await res.json();
        if (data.collections) setSmartCollections(data.collections);
    };

    useEffect(() => {
        refreshSmartCollections().catch(() => {});
    }, []);

    const smartCollectionCounts = useMemo(() => {
        const counts = new Map();
        smartCollections.forEach(collection => {
            const definition = normalizeFilters(collection.filter_data);
            counts.set(collection.id, mediaList.filter(item => itemMatchesFilters(item, definition)).length);
        });
        return counts;
    }, [smartCollections, mediaList]);

    const saveCurrentSmartCollection = async () => {
        const name = newSmartCollectionName.trim();
        if (!name) return;
        try {
            const res = await fetch(`${API_BASE}/api/smart-collections`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name, filter_data: normalizeFilters(filters) })
            });
            if (!res.ok) throw new Error(`Smart collection save failed: HTTP ${res.status}`);
            await refreshSmartCollections();
            setNewSmartCollectionName('');
            setIsSavingSmartCollection(false);
            window.dispatchEvent(new Event('smart-collections-updated'));
            notifyActivity({ level: 'success', source: 'Gallery', title: 'Smart collection saved', message: name });
        } catch (error) {
            console.error(error);
            notifyActivity({ level: 'error', source: 'Gallery', title: 'Smart collection save failed', message: error.message });
        }
    };

    const updateSmartCollectionDefinition = async (collection) => {
        try {
            const res = await fetch(`${API_BASE}/api/smart-collections/${collection.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ filter_data: normalizeFilters(filters) })
            });
            if (!res.ok) throw new Error(`Smart collection update failed: HTTP ${res.status}`);
            await refreshSmartCollections();
            window.dispatchEvent(new Event('smart-collections-updated'));
            notifyActivity({ level: 'success', source: 'Gallery', title: 'Smart collection updated', message: collection.name });
        } catch (error) {
            console.error(error);
            notifyActivity({ level: 'error', source: 'Gallery', title: 'Smart collection update failed', message: error.message });
        }
    };

    const deleteSmartCollection = async (id) => {
        try {
            const res = await fetch(`${API_BASE}/api/smart-collections/${id}`, { method: 'DELETE' });
            if (!res.ok) throw new Error(`Smart collection delete failed: HTTP ${res.status}`);
            setSmartCollections(prev => prev.filter(collection => collection.id !== id));
            window.dispatchEvent(new Event('smart-collections-updated'));
            notifyActivity({ level: 'success', source: 'Gallery', title: 'Smart collection deleted', message: 'The dynamic collection definition was removed.' });
        } catch (error) {
            console.error(error);
            notifyActivity({ level: 'error', source: 'Gallery', title: 'Smart collection delete failed', message: error.message });
        }
    };

    const saveCurrentFilter = async () => {
        if (!newFilterName.trim()) return;
        try {
            const saveRes = await fetch(`${API_BASE}/api/filters`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: newFilterName.trim(), filter_data: filters })
            });
            if (!saveRes.ok) throw new Error(`Filter save failed: HTTP ${saveRes.status}`);
            const res = await fetch(`${API_BASE}/api/filters`);
            if (!res.ok) throw new Error(`Filter refresh failed: HTTP ${res.status}`);
            const data = await res.json();
            if (data.filters) setSavedFilters(data.filters);
            setNewFilterName('');
            setIsSavingFilter(false);
            window.dispatchEvent(new Event('filters-updated'));
        } catch (error) {
            // Keep the current local filter state if persistence fails.
            console.error(error);
        }
    };

    const deleteFilter = async (id) => {
        try {
            const res = await fetch(`${API_BASE}/api/filters/${id}`, { method: 'DELETE' });
            if (!res.ok) throw new Error(`Filter delete failed: HTTP ${res.status}`);
            setSavedFilters(prev => prev.filter(f => f.id !== id));
            window.dispatchEvent(new Event('filters-updated'));
        } catch (error) {
            // Keep the current local filter list if deletion fails.
            console.error(error);
        }
    };
    
    // Extract unique domains
    const uniqueDomains = useMemo(() => {
        const domains = new Set();
        mediaList.forEach(m => {
            if (m.source_domain && m.source_domain.trim() !== '' && m.source_domain !== 'Unknown') {
                domains.add(m.source_domain);
            }
        });
        return Array.from(domains);
    }, [mediaList]);

    const uniqueAlbums = useMemo(() => (
        [...new Set(mediaList.map(item => item.album || item.album_name).filter(Boolean))]
            .sort((a, b) => String(a).localeCompare(String(b)))
    ), [mediaList]);

    // Extract unique tags
    const uniqueTags = useMemo(() => {
        const tags = new Set();
        mediaList.forEach(m => {
            if (m.tags) {
                if (Array.isArray(m.tags)) {
                    m.tags.forEach(t => tags.add(t));
                } else {
                    try {
                        const parsed = JSON.parse(m.tags);
                        if (Array.isArray(parsed)) {
                            parsed.forEach(t => tags.add(t));
                        }
                    } catch {
                        // Ignore malformed legacy tag JSON for this media item.
                    }
                }
            }
        });
        return Array.from(tags);
    }, [mediaList]);

    const handleDomainChange = (e) => setFilters(prev => ({ ...prev, domain: e.target.value }));
    const handleAlbumChange = (e) => setFilters(prev => ({ ...prev, album: e.target.value }));
    const handleExtChange = (e) => setFilters(prev => ({ ...prev, ext: e.target.value }));
    const handleTagToggle = (tag) => {
        setFilters(prev => {
            const newTags = prev.tags.includes(tag)
                ? prev.tags.filter(t => t !== tag)
                : [...prev.tags, tag];
            return { ...prev, tags: newTags };
        });
    };
    const clearAdvancedFilters = () => setFilters(prev => ({
        ...prev,
        tags: [],
        characters: [],
        album: '',
        domain: '',
        ext: '',
        showHidden: false,
    }));
    const advancedFilterCount = Number(Boolean(filters.ext))
        + Number(Boolean(filters.domain))
        + Number(Boolean(filters.album))
        + Number(Boolean(filters.showHidden))
        + Number(Boolean(filters.tags?.length))
        + Number(Boolean(filters.characters?.length));

    return (
        <motion.div
            initial={{ height: 0, opacity: 0, y: -6 }}
            animate={{ height: 'auto', opacity: 1, y: 0 }}
            exit={{ height: 0, opacity: 0, y: -6 }}
            transition={{ type: 'spring', stiffness: 420, damping: 34 }}
            className="gallery-filter-strip"
        >
            <div className="gallery-filter-strip__inner">
                <div className="gallery-filter-strip__heading">
                    <FilterIcon />
                    <span>Filter & Sort</span>
                    {advancedFilterCount > 0 && <b>{advancedFilterCount}</b>}
                </div>

                <div className="gallery-filter-strip__controls">
                    <label className="gallery-filter-field gallery-filter-field--sort">
                        <span>Sort by</span>
                        <div className="gallery-filter-sort-control">
                            <select value={sortBy} onChange={event => setSortBy?.(event.target.value)}>
                                <option value="date_added">Date added</option>
                                <option value="name">Name</option>
                                <option value="size">Size</option>
                                <option value="type">Type</option>
                                <option value="path">Path</option>
                                <option value="album">Album</option>
                            </select>
                            <button
                                type="button"
                                onClick={() => setSortOrder?.(order => order === 'asc' ? 'desc' : 'asc')}
                                className="gallery-filter-sort-direction"
                                title={sortOrder === 'asc' ? 'Ascending' : 'Descending'}
                                aria-label={sortOrder === 'asc' ? 'Ascending' : 'Descending'}
                            >
                                {sortOrder === 'asc' ? <SortAscIcon /> : <SortDescIcon />}
                            </button>
                        </div>
                    </label>

                    <label className="gallery-filter-field gallery-filter-field--compact">
                        <span>Extension</span>
                        <input
                            type="text"
                            placeholder="png, mp4..."
                            value={filters.ext}
                            onChange={handleExtChange}
                        />
                    </label>

                    <label className="gallery-filter-field gallery-filter-field--source">
                        <span>Source</span>
                        <select value={filters.domain} onChange={handleDomainChange}>
                            <option value="">Any source</option>
                            {uniqueDomains.map(domain => (
                                <option key={domain} value={domain}>{domain}</option>
                            ))}
                        </select>
                    </label>

                    <label className="gallery-filter-field gallery-filter-field--source">
                        <span>Album</span>
                        <select value={filters.album || ''} onChange={handleAlbumChange}>
                            <option value="">Any album</option>
                            {uniqueAlbums.map(album => (
                                <option key={album} value={album}>{album}</option>
                            ))}
                        </select>
                    </label>

                    <div className="gallery-filter-tags">
                        <span>Tags</span>
                        <div className="gallery-filter-tags__rail hide-scrollbar">
                            {uniqueTags.length === 0 && <em>No tags</em>}
                            {uniqueTags.map(tag => {
                                const active = filters.tags.includes(tag);
                                return (
                                    <button
                                        type="button"
                                        key={tag}
                                        onClick={() => handleTagToggle(tag)}
                                        className={`gallery-filter-tag ${active ? 'is-active' : ''}`}
                                        aria-pressed={active}
                                    >
                                        {tag}
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={() => setFilters(prev => ({ ...prev, showHidden: !prev.showHidden }))}
                        className={`gallery-filter-hidden ${filters.showHidden ? 'is-active' : ''}`}
                        aria-pressed={Boolean(filters.showHidden)}
                    >
                        <span className="gallery-filter-hidden__dot" />
                        Hidden
                    </button>
                </div>

                <div className="gallery-filter-strip__actions">
                    {advancedFilterCount > 0 && (
                        <button type="button" onClick={clearAdvancedFilters} className="gallery-filter-reset">
                            Reset
                        </button>
                    )}
                    <button type="button" onClick={onClose} className="gallery-toolbar-action gallery-filter-strip__close p-1.5" title="Close filter & sort">
                        <CloseIcon />
                    </button>
                </div>
            </div>

            <div className="gallery-filter-library">
                <div className="gallery-filter-library__section">
                    <div className="gallery-filter-library__header">
                        <span><CollectionIcon /> Smart</span>
                        <button
                            type="button"
                            onClick={() => setIsSavingSmartCollection(value => !value)}
                            className={`gallery-filter-mini-action ${isSavingSmartCollection ? 'is-active' : ''}`}
                        >
                            + Create
                        </button>
                    </div>

                    <AnimatePresence initial={false}>
                        {isSavingSmartCollection && (
                            <motion.div
                                initial={{ width: 0, opacity: 0 }}
                                animate={{ width: 'auto', opacity: 1 }}
                                exit={{ width: 0, opacity: 0 }}
                                className="gallery-filter-inline-editor"
                            >
                                <input
                                    type="text"
                                    placeholder="Collection name"
                                    value={newSmartCollectionName}
                                    onChange={e => setNewSmartCollectionName(e.target.value)}
                                    onKeyDown={e => { if (e.key === 'Enter') saveCurrentSmartCollection(); }}
                                    autoFocus
                                />
                                <button type="button" onClick={saveCurrentSmartCollection}>Save</button>
                            </motion.div>
                        )}
                    </AnimatePresence>

                    <div className="gallery-filter-library__rail hide-scrollbar">
                        {smartCollections.length === 0 && !isSavingSmartCollection && <em>No smart collections</em>}
                        {smartCollections.map(collection => (
                            <div key={collection.id} className="gallery-filter-library__pill">
                                <button
                                    type="button"
                                    onClick={() => setFilters(normalizeFilters(collection.filter_data))}
                                    className="gallery-filter-library__open"
                                    title={`Open ${collection.name}`}
                                >
                                    <span>{collection.name}</span>
                                    <small>{smartCollectionCounts.get(collection.id) || 0}</small>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => updateSmartCollectionDefinition(collection)}
                                    className="gallery-filter-library__icon"
                                    title="Update from current filters"
                                >
                                    <RefreshIcon />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => deleteSmartCollection(collection.id)}
                                    className="gallery-filter-library__icon is-danger"
                                    title="Delete smart collection"
                                >
                                    <TrashIcon />
                                </button>
                            </div>
                        ))}
                    </div>
                </div>

                <div className="gallery-filter-library__divider" />

                <div className="gallery-filter-library__section">
                    <div className="gallery-filter-library__header">
                        <span><SaveIcon /> Profiles</span>
                        <button
                            type="button"
                            onClick={() => setIsSavingFilter(value => !value)}
                            className={`gallery-filter-mini-action ${isSavingFilter ? 'is-active' : ''}`}
                        >
                            + Save
                        </button>
                    </div>

                    <AnimatePresence initial={false}>
                        {isSavingFilter && (
                            <motion.div
                                initial={{ width: 0, opacity: 0 }}
                                animate={{ width: 'auto', opacity: 1 }}
                                exit={{ width: 0, opacity: 0 }}
                                className="gallery-filter-inline-editor"
                            >
                                <input
                                    type="text"
                                    placeholder="Profile name"
                                    value={newFilterName}
                                    onChange={e => setNewFilterName(e.target.value)}
                                    onKeyDown={e => { if (e.key === 'Enter') saveCurrentFilter(); }}
                                    autoFocus
                                />
                                <button type="button" onClick={saveCurrentFilter}>Save</button>
                            </motion.div>
                        )}
                    </AnimatePresence>

                    <div className="gallery-filter-library__rail hide-scrollbar">
                        {savedFilters.length === 0 && !isSavingFilter && <em>No saved profiles</em>}
                        {savedFilters.map(savedFilter => (
                            <div key={savedFilter.id} className="gallery-filter-library__pill">
                                <button
                                    type="button"
                                    onClick={() => setFilters(normalizeFilters(savedFilter.filter_data))}
                                    className="gallery-filter-library__open"
                                    title={savedFilter.name}
                                >
                                    <span>{savedFilter.name}</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => deleteFilter(savedFilter.id)}
                                    className="gallery-filter-library__icon is-danger"
                                    title="Delete profile"
                                >
                                    <TrashIcon />
                                </button>
                            </div>
                        ))}
                    </div>
                </div>
            </div>
        </motion.div>
    );
}
