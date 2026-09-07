import { useMemo, useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { API_BASE } from '../config';
import { notifyActivity } from '../lib/activityCenter';
import { DEFAULT_FILTERS, itemMatchesFilters, normalizeFilters } from '../utils/mediaFilters';

const FilterIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-5 h-5 pr-1" stroke="currentColor" strokeWidth="2"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" /></svg>;
const CloseIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-5 h-5" stroke="currentColor" strokeWidth="2"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>;
const SaveIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path d="M19 21H5a2 2 0 01-2-2V5a2 2 0 012-2h11l5 5v11a2 2 0 01-2 2z"></path><polyline points="17 21 17 13 7 13 7 21"></polyline><polyline points="7 3 7 8 15 8"></polyline></svg>;
const TrashIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path d="M3 6h18M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"></path></svg>;
const CollectionIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path d="M4 7h5l2 2h9v9a2 2 0 01-2 2H6a2 2 0 01-2-2V7z"/><path d="M8 4h4l2 2h6"/></svg>;
const RefreshIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path d="M20 11a8 8 0 10-2.34 5.66"/><polyline points="20 4 20 11 13 11"/></svg>;

export default function FilterPanel({ filters, setFilters, onClose, mediaList }) {
    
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

    const handleTypeChange = (type) => setFilters(prev => ({ ...prev, type }));
    const handleDomainChange = (e) => setFilters(prev => ({ ...prev, domain: e.target.value }));
    const handleExtChange = (e) => setFilters(prev => ({ ...prev, ext: e.target.value }));
    const handleTagToggle = (tag) => {
        setFilters(prev => {
            const newTags = prev.tags.includes(tag) 
                ? prev.tags.filter(t => t !== tag) 
                : [...prev.tags, tag];
            return { ...prev, tags: newTags };
        });
    };

    return (
        <motion.div 
            initial={{ x: '100%', opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: '100%', opacity: 0 }}
            transition={{ type: 'spring', damping: 25, stiffness: 200 }}
            className="fixed top-0 right-0 h-full w-80 bg-slate-900/95 backdrop-blur-3xl border-l border-slate-700 shadow-2xl z-[60] flex flex-col"
        >
            <div className="flex justify-between items-center p-4 border-b border-slate-700/50 bg-slate-800/30">
                <h2 className="text-lg font-bold text-transparent bg-clip-text bg-gradient-to-r from-blue-400 to-indigo-500 flex items-center">
                    <FilterIcon /> Advanced Filters
                </h2>
                <button onClick={onClose} className="p-1 rounded hover:bg-slate-700 text-slate-400 hover:text-white transition">
                    <CloseIcon />
                </button>
            </div>

            <div className="p-5 overflow-y-auto flex-1 space-y-6 flex flex-col">
                
                {/* Media Type */}
                <div>
                    <label className="block text-xs font-bold text-slate-500 uppercase tracking-widest mb-2 border-b border-slate-700/50 pb-1">Media Type</label>
                    <div className="flex gap-2 bg-slate-800 p-1 rounded-lg border border-slate-700">
                        {['all', 'image', 'video', 'animated'].map(t => (
                            <button 
                                key={t}
                                onClick={() => handleTypeChange(t)}
                                className={`flex-1 py-1.5 text-xs font-bold uppercase tracking-wider rounded-md transition ${filters.type === t ? 'bg-indigo-600 text-white shadow-md' : 'text-slate-400 hover:text-slate-200'}`}
                            >
                                {t}
                            </button>
                        ))}
                    </div>
                </div>

                {/* File Extension */}
                <div>
                    <label className="block text-xs font-bold text-slate-500 uppercase tracking-widest mb-2 border-b border-slate-700/50 pb-1">Extension</label>
                    <input 
                        type="text" 
                        placeholder="e.g. png, mp4, gif..." 
                        value={filters.ext}
                        onChange={handleExtChange}
                        className="w-full bg-slate-950/50 border border-slate-700 p-2.5 rounded text-sm text-white focus:border-indigo-500 outline-none transition"
                    />
                </div>

                {/* Domain Source */}
                <div>
                    <label className="block text-xs font-bold text-slate-500 uppercase tracking-widest mb-2 border-b border-slate-700/50 pb-1">Source Domain</label>
                    <select 
                        value={filters.domain}
                        onChange={handleDomainChange}
                        className="w-full bg-slate-950/50 border border-slate-700 p-2.5 rounded text-sm text-slate-300 focus:border-indigo-500 outline-none transition appearance-none"
                    >
                        <option value="">Any Source</option>
                        {uniqueDomains.map(d => (
                            <option key={d} value={d}>{d}</option>
                        ))}
                    </select>
                </div>

                {/* Tags */}
                <div>
                    <label className="block text-xs font-bold text-slate-500 uppercase tracking-widest mb-2 border-b border-slate-700/50 pb-1">Tags</label>
                    <div className="flex flex-wrap gap-2">
                        {uniqueTags.length === 0 && <span className="text-xs text-slate-600 italic">No tags found.</span>}
                        {uniqueTags.map(tag => {
                            const active = filters.tags.includes(tag);
                            return (
                                <button 
                                    key={tag}
                                    onClick={() => handleTagToggle(tag)}
                                    className={`px-3 py-1 text-xs font-medium rounded-full border transition-all ${active ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/50' : 'bg-slate-800 text-slate-400 border-slate-700 hover:border-slate-500'}`}
                                >
                                    {tag}
                                </button>
                            );
                        })}
                    </div>
                </div>

                <div className="mt-auto pt-6 space-y-3">
                    {/* Hidden Media */}
                    <div>
                        <label className="flex items-center gap-3 cursor-pointer p-3 bg-slate-800 hover:bg-slate-700 rounded-lg border border-slate-600 transition shadow-lg">
                            <input type="checkbox" checked={filters.showHidden || false} onChange={e => setFilters(p => ({...p, showHidden: e.target.checked}))} className="w-4 h-4 accent-indigo-500 rounded bg-slate-900 border-slate-700"/>
                            <span className="text-sm font-bold text-slate-200">Show Hidden Files</span>
                        </label>
                    </div>

                    {/* Smart Collections */}
                    <div className="filter-smart-section border-t pt-4 mt-6">
                        <div className="flex justify-between items-center mb-3">
                            <div>
                                <label className="filter-smart-section__label">Smart Collections</label>
                                <p className="filter-smart-section__hint">Dynamic albums that always follow their filter rules.</p>
                            </div>
                            <button
                                onClick={() => setIsSavingSmartCollection(!isSavingSmartCollection)}
                                className="filter-smart-section__create"
                            >
                                <CollectionIcon /> Create
                            </button>
                        </div>

                        <AnimatePresence>
                            {isSavingSmartCollection && (
                                <motion.div
                                    initial={{ height: 0, opacity: 0 }}
                                    animate={{ height: 'auto', opacity: 1 }}
                                    exit={{ height: 0, opacity: 0 }}
                                    className="mb-3 flex gap-2 overflow-hidden"
                                >
                                    <input
                                        type="text"
                                        placeholder="Collection name..."
                                        value={newSmartCollectionName}
                                        onChange={e => setNewSmartCollectionName(e.target.value)}
                                        onKeyDown={e => { if (e.key === 'Enter') saveCurrentSmartCollection(); }}
                                        className="filter-smart-section__input flex-1 p-2 text-sm outline-none"
                                    />
                                    <button onClick={saveCurrentSmartCollection} className="filter-smart-section__confirm px-3 py-1 text-sm font-medium">Save</button>
                                </motion.div>
                            )}
                        </AnimatePresence>

                        <div className="space-y-2 max-h-48 overflow-y-auto custom-scrollbar pr-1">
                            {smartCollections.length === 0 && <p className="filter-smart-section__empty">No smart collections yet.</p>}
                            {smartCollections.map(collection => (
                                <div key={collection.id} className="filter-smart-card group">
                                    <button
                                        onClick={() => { setFilters(normalizeFilters(collection.filter_data)); onClose(); }}
                                        className="filter-smart-card__open min-w-0 flex-1 text-left"
                                        title={`Open ${collection.name}`}
                                    >
                                        <span className="filter-smart-card__icon"><CollectionIcon /></span>
                                        <span className="min-w-0">
                                            <strong className="filter-smart-card__name">{collection.name}</strong>
                                            <small className="filter-smart-card__count">{smartCollectionCounts.get(collection.id) || 0} matching items</small>
                                        </span>
                                    </button>
                                    <button
                                        onClick={() => updateSmartCollectionDefinition(collection)}
                                        className="filter-smart-card__action"
                                        title="Replace this collection definition with the current filters"
                                    >
                                        <RefreshIcon />
                                    </button>
                                    <button
                                        onClick={() => deleteSmartCollection(collection.id)}
                                        className="filter-smart-card__action filter-smart-card__action--danger"
                                        title="Delete smart collection"
                                    >
                                        <TrashIcon />
                                    </button>
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* Saved Filters Module */}
                    <div className="border-t border-slate-700/50 pt-4 mt-6">
                        <div className="flex justify-between items-center mb-3">
                            <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Saved Profiles</label>
                            <button 
                                onClick={() => setIsSavingFilter(!isSavingFilter)}
                                className="text-indigo-400 hover:text-indigo-300 text-xs font-bold flex items-center gap-1 bg-indigo-500/10 px-2 py-1 rounded"
                            >
                                <SaveIcon /> Save
                            </button>
                        </div>

                        <AnimatePresence>
                            {isSavingFilter && (
                                <motion.div 
                                    initial={{ height: 0, opacity: 0 }}
                                    animate={{ height: 'auto', opacity: 1 }}
                                    exit={{ height: 0, opacity: 0 }}
                                    className="mb-4 flex gap-2 overflow-hidden"
                                >
                                    <input 
                                        type="text" 
                                        placeholder="Profile Name..."
                                        value={newFilterName}
                                        onChange={e => setNewFilterName(e.target.value)}
                                        className="flex-1 bg-slate-950 border border-slate-700 p-2 rounded text-sm text-white focus:border-emerald-500 outline-none"
                                        onKeyDown={e => { if(e.key === 'Enter') saveCurrentFilter(); }}
                                    />
                                    <button onClick={saveCurrentFilter} className="bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1 rounded text-sm font-medium">Save</button>
                                </motion.div>
                            )}
                        </AnimatePresence>

                        <div className="space-y-2 max-h-40 overflow-y-auto custom-scrollbar pr-1">
                            {savedFilters.length === 0 && <p className="text-xs text-slate-600 italic">No saved profiles.</p>}
                            {savedFilters.map(sf => (
                                <div key={sf.id} className="flex justify-between items-center group bg-slate-800 border border-slate-700 rounded p-2 hover:border-indigo-500/50 transition">
                                    <button 
                                        onClick={() => setFilters(sf.filter_data)}
                                        className="flex-1 text-left text-sm text-slate-300 group-hover:text-indigo-300 transition-colors truncate"
                                        title={sf.name}
                                    >
                                        {sf.name}
                                    </button>
                                    <button 
                                        onClick={() => deleteFilter(sf.id)}
                                        className="opacity-0 group-hover:opacity-100 text-rose-500 hover:text-white hover:bg-rose-500 p-1.5 rounded transition"
                                        title="Delete Profile"
                                    >
                                        <TrashIcon />
                                    </button>
                                </div>
                            ))}
                        </div>
                    </div>

                    <button 
                        onClick={() => setFilters(DEFAULT_FILTERS)}
                        className="w-full py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-600 rounded-lg text-sm font-bold transition shadow-lg mt-4"
                    >
                        Clear All Filters
                    </button>
                </div>

            </div>
        </motion.div>
    );
}
