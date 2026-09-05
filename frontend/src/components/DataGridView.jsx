import React from 'react';
import { Virtuoso } from 'react-virtuoso';
import { API_BASE } from '../config';

const formatBytes = (bytes) => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024, sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
};

const formatDate = (dateStr) => {
    if (!dateStr) return 'N/A';
    try {
        return new Date(dateStr).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
    } catch {
        return dateStr;
    }
};

const SortIcon = ({ active, ascending }) => {
    if (!active) return <span className="opacity-0 group-hover:opacity-40 ml-1 transition-opacity">↕</span>;
    return <span className="text-indigo-400 ml-1 font-bold">{ascending ? '↑' : '↓'}</span>;
};

export const DataGridView = ({ items, sortBy, sortOrder, onSort, renderItem }) => {
    const handleSort = (field) => {
        if (!onSort) return;
        if (sortBy === field) {
            onSort(field, sortOrder === 'asc' ? 'desc' : 'asc');
        } else {
            onSort(field, 'desc');
        }
    };

    return (
        <div className="w-full h-full flex flex-col bg-slate-900/50 backdrop-blur-sm rounded-xl border border-white/5 overflow-hidden">
            <div className="flex-1 w-full h-full overflow-x-auto hide-scrollbar flex flex-col relative">
                {/* Header */}
                <div className="flex bg-slate-800/80 border-b border-white/10 text-xs font-bold text-slate-300 uppercase tracking-wider select-none relative z-10 min-w-max">
                    <div className="w-16 p-3 text-center border-r border-white/5">Thumb</div>
                
                <div className="flex-1 p-3 cursor-pointer hover:bg-white/5 group flex items-center border-r border-white/5" 
                     onClick={() => handleSort('name')}>
                    Name <SortIcon active={sortBy === 'name'} ascending={sortOrder === 'asc'} />
                </div>
                
                <div className="w-32 p-3 cursor-pointer hover:bg-white/5 group flex items-center border-r border-white/5"
                     onClick={() => handleSort('resolution')}>
                    Dimensions <SortIcon active={sortBy === 'resolution'} ascending={sortOrder === 'asc'} />
                </div>
                
                <div className="w-24 p-3 cursor-pointer hover:bg-white/5 group flex items-center border-r border-white/5"
                     onClick={() => handleSort('size')}>
                    Size <SortIcon active={sortBy === 'size'} ascending={sortOrder === 'asc'} />
                </div>
                
                <div className="w-48 p-3 cursor-pointer hover:bg-white/5 group flex items-center border-r border-white/5"
                     onClick={() => handleSort('tags')}>
                    Tags <SortIcon active={sortBy === 'tags'} ascending={sortOrder === 'asc'} />
                </div>

                <div className="w-64 p-3 cursor-pointer hover:bg-white/5 group flex items-center border-r border-white/5"
                     onClick={() => handleSort('path')}>
                    Path <SortIcon active={sortBy === 'path'} ascending={sortOrder === 'asc'} />
                </div>
                
                <div className="w-32 p-3 cursor-pointer hover:bg-white/5 group flex items-center"
                     onClick={() => handleSort('date')}>
                    Date Added <SortIcon active={sortBy === 'date'} ascending={sortOrder === 'asc'} />
                </div>
                </div>
            
                {/* Body */}
                <div className="flex-1 min-h-0 relative min-w-max w-full">
                    <Virtuoso
                        className="h-full w-full"
                        data={items}
                        itemContent={(index, item) => (
                            <div className="flex border-b border-white/5 hover:bg-white/5 transition-colors group bg-black/20 text-sm items-center h-16 pointer-events-auto relative min-w-max">
                                 <div className="w-16 h-full p-2 border-r border-white/5 flex items-center justify-center relative z-10">
                                 <img 
                                    src={`${API_BASE}/api/thumbnail/${item.id}`} 
                                    className="max-w-full max-h-full object-contain rounded"
                                    alt="thumb" 
                                    loading="lazy"
                                    decoding="async"
                                 />
                             </div>
                             
                             <div className="flex-1 p-3 truncate border-r border-white/5 text-slate-200 font-medium relative z-10">
                                 {item.file_name}
                             </div>
                             
                             <div className="w-32 p-3 truncate border-r border-white/5 text-slate-400 font-mono text-xs text-center relative z-10">
                                 {(item.width && item.height) ? `${item.width}x${item.height}` : (item.resolution || 'N/A')}
                             </div>
                             
                             <div className="w-24 p-3 truncate border-r border-white/5 text-slate-400 text-right relative z-10">
                                 {formatBytes(item.size || 0)}
                             </div>
                             
                             <div className="w-48 p-3 truncate border-r border-white/5 text-indigo-300 text-xs relative z-10">
                                 {item.tags ? (
                                    <div className="flex flex-wrap gap-1">
                                        {(() => {
                                            try { 
                                                const tg = Array.isArray(item.tags) ? item.tags : JSON.parse(item.tags || '[]'); 
                                                return tg.slice(0, 3).map(t => <span key={t} className="bg-indigo-900/40 px-1.5 py-0.5 rounded border border-indigo-500/20">{t}</span>);
                                            } catch { return String(item.tags || ''); }
                                        })()}
                                    </div>
                                 ) : '-'}
                             </div>

                             <div className="w-64 p-3 truncate border-r border-white/5 text-slate-500 text-xs relative z-10" title={item.file_path}>
                                 ...{item.file_path.slice(-30)}
                             </div>
                             
                             <div className="w-32 p-3 truncate text-slate-400 text-xs text-right relative z-10">
                                 {formatDate(item.created_at)}
                             </div>
                             
                             <div className="absolute inset-0 z-20 opacity-0">
                                  <div className="w-full h-full opacity-0">{renderItem(item)}</div>
                             </div>
                        </div>
                    )}
                />
                </div>
            </div>
        </div>
    );
};
