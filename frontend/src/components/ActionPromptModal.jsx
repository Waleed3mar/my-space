import React, { useState, useEffect, useMemo, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { API_BASE } from '../config';
import { useDialogFocus } from '../hooks/useDialogFocus';

const SearchIcon = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="w-4 h-4"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>;

export function ActionPromptModal({ isOpen, onClose, config, focusEnabled = true }) {
    // config: { title, placeholder, entityType, options, initialSelected, allowNew, allowEmpty, multiSelect, onSubmit, onCreateNew }
    const [search, setSearch] = useState('');
    const [remoteOptions, setRemoteOptions] = useState([]); // Array of { id, name, ... } or just strings
    const [selected, setSelected] = useState(new Set()); // Set of names or IDs
    const [loading, setLoading] = useState(false);
    const inputRef = useRef(null);
    const dialogRef = useRef(null);

    useDialogFocus({
        isOpen,
        containerRef: dialogRef,
        initialFocusRef: inputRef,
        onClose,
        enabled: focusEnabled,
    });

    /* eslint-disable react-hooks/set-state-in-effect -- opening a prompt intentionally resets modal-local state from the new config */
    useEffect(() => {
        if (isOpen) {
            setSearch('');
            setRemoteOptions([]);
            setSelected(new Set(config?.initialSelected || []));
            
            if (config?.entityType === 'character') {
                setLoading(true);
                fetch(`${API_BASE}/api/characters`)
                    .then(res => res.json())
                    .then(data => {
                        setRemoteOptions(data); // Objects with id, name
                        setLoading(false);
                    })
                    .catch(() => setLoading(false));
            } else if (config?.entityType === 'tag') {
                setLoading(true);
                fetch(`${API_BASE}/api/manage/sources/tags`)
                    .then(res => res.json())
                    .then(data => {
                        setRemoteOptions(data);
                        setLoading(false);
                    })
                    .catch(() => setLoading(false));
            } else if (config?.options) {
                setRemoteOptions(config.options.map(o => typeof o === 'string' ? { name: o, id: o } : o));
            }
        }
    }, [isOpen, config]);
    /* eslint-enable react-hooks/set-state-in-effect */

    useEffect(() => {
        if (!isOpen || config?.entityType !== 'tag') return undefined;
        const refreshTags = () => {
            fetch(`${API_BASE}/api/manage/sources/tags`)
                .then(res => {
                    if (!res.ok) throw new Error(`Tag registry request failed: HTTP ${res.status}`);
                    return res.json();
                })
                .then(data => setRemoteOptions(Array.isArray(data) ? data : []))
                .catch(error => console.error(error));
        };
        window.addEventListener('tags-updated', refreshTags);
        return () => window.removeEventListener('tags-updated', refreshTags);
    }, [isOpen, config?.entityType]);

    const filteredOptions = useMemo(() => {
        const s = search.toLowerCase().trim();
        let list = remoteOptions;
        if (s) {
            list = remoteOptions.filter(o => o.name.toLowerCase().includes(s));
        }
        return list.slice(0, 30);
    }, [search, remoteOptions]);

    const toggleSelect = (opt) => {
        const val = opt.name;
        if (config.multiSelect) {
            const next = new Set(selected);
            if (next.has(val)) next.delete(val);
            else next.add(val);
            setSelected(next);
        } else {
            handleSubmit(val);
        }
    };

    const handleSubmit = (value) => {
        if (config.multiSelect) {
            config.onSubmit(Array.from(selected));
        } else {
            const val = value || search;
            if (!val.trim() && !config.allowEmpty) return;
            config.onSubmit(val.trim());
        }
        onClose();
    };

    if (!isOpen || !config) return null;

    return (
        <AnimatePresence>
            <div
                className="fixed inset-0 z-[400] flex items-center justify-center p-4 bg-black/70 backdrop-blur-md"
                onMouseDown={(event) => event.target === event.currentTarget && onClose?.()}
            >
                <motion.div 
                    ref={dialogRef}
                    initial={{ opacity: 0, scale: 0.95, y: 10 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.95, y: 10 }}
                    className="bg-slate-900 border border-slate-700 shadow-2xl rounded-2xl w-full max-w-md p-6 relative overflow-hidden"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="action-prompt-title"
                    tabIndex={-1}
                >
                    <button onClick={onClose} aria-label="Close prompt" className="absolute top-4 right-4 text-slate-400 hover:text-white transition-colors bg-slate-800 p-1 rounded-md z-20">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="w-5 h-5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                    </button>
                    
                    <div className="flex items-center justify-between mb-4 pr-10">
                        <h2 id="action-prompt-title" className="text-xl font-black text-white uppercase tracking-widest">{config.title}</h2>
                        {config.allowNew && (
                            <button 
                                onClick={() => config.onCreateNew?.()} 
                                className="p-1 px-2 bg-emerald-600/20 text-emerald-400 border border-emerald-500/30 rounded-lg text-[10px] font-black uppercase tracking-widest hover:bg-emerald-500 hover:text-white transition-all"
                            >
                                + New
                            </button>
                        )}
                    </div>
                    
                    <div className="relative mb-4">
                        <input 
                            ref={inputRef}
                            type="text" 
                            placeholder={config.placeholder}
                            value={search}
                            onChange={e => setSearch(e.target.value)}
                            onKeyDown={e => e.key === 'Enter' && !config.multiSelect && handleSubmit()}
                            className="w-full bg-slate-950 border-2 border-slate-700/50 rounded-xl px-10 py-3 text-sm text-white focus:outline-none focus:border-indigo-500 transition-colors shadow-inner"
                        />
                        <div className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500">
                            <SearchIcon />
                        </div>
                    </div>

                    <div className="max-h-72 overflow-y-auto mb-4 bg-slate-950/50 rounded-xl border border-slate-800 p-2 flex flex-col gap-1 custom-scrollbar">
                        {loading && <div className="text-xs text-indigo-400 p-4 text-center font-black animate-pulse uppercase tracking-widest">Fetching Data...</div>}
                        
                        {!loading && filteredOptions.length === 0 && search.trim() && !config.multiSelect && (
                            <button 
                                onClick={() => handleSubmit(search)}
                                className="w-full text-left px-4 py-3 text-sm text-indigo-400 font-bold hover:bg-slate-800 rounded-lg transition-colors flex items-center gap-2"
                            >
                                <span className="p-1 bg-indigo-500/20 text-indigo-400 rounded-md block">+</span> Create "{search}"
                            </button>
                        )}

                        {!loading && filteredOptions.map(opt => {
                            const isSelected = selected.has(opt.name);
                            return (
                                <button 
                                    key={opt.id || opt.name}
                                    onClick={() => toggleSelect(opt)}
                                    className={`w-full text-left px-4 py-2.5 text-sm font-bold rounded-lg transition-all flex items-center justify-between group ${isSelected ? 'bg-indigo-600 text-white shadow-lg' : 'text-slate-300 hover:bg-slate-800'}`}
                                >
                                    <div className="flex items-center gap-3">
                                        {config.multiSelect && (
                                            <div className={`w-4 h-4 rounded border-2 transition-all flex items-center justify-center ${isSelected ? 'bg-white border-white' : 'border-slate-600 group-hover:border-indigo-400'}`}>
                                                {isSelected && <div className="w-2 h-2 bg-indigo-600 rounded-sm" />}
                                            </div>
                                        )}
                                        <span className="truncate">{opt.name}</span>
                                    </div>
                                    {isSelected && !config.multiSelect && <span className="text-[10px] uppercase font-black">Active</span>}
                                </button>
                            );
                        })}

                        {!loading && filteredOptions.length === 0 && !search && (
                            <div className="text-xs text-slate-600 p-4 text-center italic">No items found. Click + New to create one.</div>
                        )}
                    </div>

                    {config.multiSelect && (
                        <button 
                            onClick={() => handleSubmit()}
                            className="w-full bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-500 hover:to-indigo-600 text-white font-black py-4 rounded-xl uppercase tracking-widest shadow-xl transition-all hover:scale-[1.02] active:scale-[0.98]"
                        >
                            Save Selection ({selected.size})
                        </button>
                    )}
                    {!config.multiSelect && config.allowEmpty && (
                        <button
                            onClick={() => handleSubmit('')}
                            className="w-full mt-2 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold py-3 rounded-xl transition-colors"
                        >
                            Clear selection
                        </button>
                    )}
                </motion.div>
            </div>
        </AnimatePresence>
    );
}
