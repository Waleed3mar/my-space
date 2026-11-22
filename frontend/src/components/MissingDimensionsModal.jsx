import React, { useState, useEffect, useRef } from 'react';
import { DataGridView } from './DataGridView';
import { MasonryVirtualizer } from './MasonryVirtualizer';
import { API_BASE } from '../config';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { confirmActivity, notifyActivity } from '../lib/activityCenter';

export const MissingDimensionsModal = ({ onClose }) => {
    const [items, setItems] = useState([]);
    const [selectedIds, setSelectedIds] = useState(new Set());
    const [viewMode, setViewMode] = useState('list'); // 'list' or 'grid'
    const [loading, setLoading] = useState(true);
    const [sortBy, setSortBy] = useState('name');
    const [sortOrder, setSortOrder] = useState('asc');
    const dialogRef = useRef(null);

    useDialogFocus({
        isOpen: true,
        containerRef: dialogRef,
        onClose,
    });

    const fetchItems = async () => {
        setLoading(true);
        try {
            const res = await fetch(`${API_BASE}/api/maintenance/missing-dimensions`);
            const data = await res.json();
            setItems(data);
        } catch (e) {
            console.error("Failed to fetch missing dimensions", e);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchItems();
    }, []);

    const handleSort = (field, order) => {
        setSortBy(field);
        setSortOrder(order);
    };

    const sortedItems = [...items].sort((a, b) => {
        let valA = a[sortBy];
        let valB = b[sortBy];
        if (sortBy === 'name') {
            valA = a.file_name.toLowerCase();
            valB = b.file_name.toLowerCase();
        }
        if (valA < valB) return sortOrder === 'asc' ? -1 : 1;
        if (valA > valB) return sortOrder === 'asc' ? 1 : -1;
        return 0;
    });

    const toggleSelection = (id) => {
        setSelectedIds(prev => {
            const newSet = new Set(prev);
            if (newSet.has(id)) newSet.delete(id);
            else newSet.add(id);
            return newSet;
        });
    };

    const handleSelectAll = () => {
        if (selectedIds.size === items.length) {
            setSelectedIds(new Set());
        } else {
            setSelectedIds(new Set(items.map(i => i.id)));
        }
    };

    const performAction = async (endpoint, actionName) => {
        const ids = Array.from(selectedIds);
        if (ids.length === 0) { notifyActivity({ level: 'warning', source: 'Library', title: 'Select files first', message: 'Choose at least one file.' }); return; }
        if (actionName === 'delete' && !(await confirmActivity(`${ids.length} files will be removed from disk.`, { title: 'Delete files permanently?', confirmLabel: 'Yes, delete', tone: 'danger' }))) return;

        try {
            const res = await fetch(`${API_BASE}${endpoint}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ids })
            });
            const data = await res.json();
            
            if (data.logs && data.logs.length > 0) {
                console.log("=== FIX DIMENSIONS LOGS ===");
                console.log(data.logs.join('\n'));
                notifyActivity({ level: 'success', source: 'Library', title: data.message || 'Action completed', message: 'Details are in the DevTools console.' });
            } else {
                notifyActivity({ level: 'success', source: 'Library', title: 'Done', message: data.message || 'Action completed' });
            }
            
            setSelectedIds(new Set());
            fetchItems();
        } catch (e) {
            notifyActivity({ level: 'error', source: 'Library', title: 'Update failed', message: e.message });
        }
    };

    const renderItem = (asset) => {
        const isSelected = selectedIds.has(asset.id);
        // Grid Mode Custom Card
        return (
            <button
                type="button"
                className={`w-full h-full relative cursor-pointer border-2 rounded-lg overflow-hidden transition-all bg-slate-900 ${
                    isSelected ? 'border-indigo-500 scale-95 ring-4 ring-indigo-500/30 shadow-2xl z-10' : 'border-slate-700 hover:border-indigo-400 opacity-80 hover:opacity-100'
                }`}
                onClick={() => toggleSelection(asset.id)}
                aria-pressed={isSelected}
                aria-label={`${isSelected ? 'Deselect' : 'Select'} ${asset.file_name}`}
            >
                <img 
                    src={`${API_BASE}/api/thumbnail/${asset.id}`} 
                    className="w-full h-full object-cover"
                    loading="lazy"
                    alt={asset.file_name}
                />
                <div className={`absolute inset-0 bg-indigo-500/20 mix-blend-overlay transition-opacity ${isSelected ? 'opacity-100' : 'opacity-0'}`}></div>
                <div className="absolute top-2 left-2 bg-black/60 backdrop-blur text-white text-[10px] px-2 rounded">
                    {asset.width ? `${asset.width}x${asset.height}` : 'NO DIM'}
                </div>
            </button>
        );
    };

    return (
        <div
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-8 pointer-events-auto"
            onMouseDown={(event) => event.target === event.currentTarget && onClose?.()}
        >
            <div
                ref={dialogRef}
                className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-6xl h-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden"
                role="dialog"
                aria-modal="true"
                aria-labelledby="missing-dimensions-title"
                tabIndex={-1}
            >
                {/* Header */}
                <div className="p-5 border-b border-slate-700 flex justify-between items-center bg-slate-800/50">
                    <div>
                        <h2 id="missing-dimensions-title" className="text-xl font-bold text-white">Missing Dimensions ({items.length})</h2>
                        <p className="text-sm text-slate-400 mt-1">Files needing width/height resolution fix.</p>
                    </div>
                    <div className="flex gap-4">
                        <div className="bg-slate-800 rounded-lg p-1 border border-slate-700 flex">
                            <button onClick={() => setViewMode('grid')} className={`px-4 py-1.5 text-xs font-bold rounded shadow-sm ${viewMode === 'grid' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'}`}>GRID</button>
                            <button onClick={() => setViewMode('list')} className={`px-4 py-1.5 text-xs font-bold rounded shadow-sm ${viewMode === 'list' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'}`}>LIST</button>
                        </div>
                        <button onClick={onClose} aria-label="Close missing dimensions" className="w-10 h-10 bg-rose-900/50 hover:bg-rose-600 text-rose-300 hover:text-white rounded-lg transition-colors flex items-center justify-center border border-rose-500/30">
                            ✕
                        </button>
                    </div>
                </div>

                {/* Toolbar */}
                <div className="flex items-center gap-4 p-4 border-b border-slate-700 bg-black/20">
                    <button 
                        onClick={handleSelectAll}
                        className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-sm font-bold text-white rounded outline-none shadow border border-slate-600"
                    >
                        {selectedIds.size === items.length && items.length > 0 ? 'Deselect All' : 'Select All'}
                    </button>
                    
                    <div className="text-sm font-bold text-indigo-400 w-32 tracking-wider">
                        {selectedIds.size} Selected
                    </div>

                    <div className="ml-auto flex gap-3">
                        <button 
                            disabled={selectedIds.size === 0}
                            onClick={() => performAction('/api/maintenance/fix-dimensions', 'fix')}
                            className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white px-5 py-2 font-bold text-sm shadow rounded transition-all"
                        >
                            Fix Dimensions (PIL/ffprobe)
                        </button>
                        <button 
                            disabled={selectedIds.size === 0}
                            onClick={() => performAction('/api/maintenance/isolate-invalid-media', 'isolate')}
                            className="bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white px-5 py-2 font-bold text-sm shadow rounded transition-all"
                        >
                            Isolate Files
                        </button>
                        <button 
                            disabled={selectedIds.size === 0}
                            onClick={() => performAction('/api/maintenance/remove-missing-dimensions', 'delete')}
                            className="bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white px-5 py-2 font-bold text-sm shadow rounded transition-all"
                        >
                            Delete DB Records
                        </button>
                    </div>
                </div>

                {/* Content */}
                <div className="flex-1 relative overflow-hidden bg-slate-950 p-4">
                    {loading ? (
                        <div className="flex items-center justify-center w-full h-full text-indigo-400 font-bold animate-pulse">Scanning DB...</div>
                    ) : items.length === 0 ? (
                        <div className="flex flex-col items-center justify-center w-full h-full text-emerald-500 font-bold opacity-80">
                            <span className="text-4xl mb-4">✔️</span>
                            No items with missing dimensions found!
                        </div>
                    ) : (
                        viewMode === 'list' ? (
                            <DataGridView 
                                items={sortedItems}
                                sortBy={sortBy}
                                sortOrder={sortOrder}
                                onSort={handleSort}
                                selectedAssetIds={selectedIds}
                                onAssetClick={(_event, asset) => toggleSelection(asset.id)}
                            />
                        ) : (
                            <MasonryVirtualizer 
                                items={sortedItems}
                                cols={6}
                                gap={16}
                                renderItem={renderItem}
                            />
                        )
                    )}
                </div>
            </div>
        </div>
    );
};
