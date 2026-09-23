import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { API_BASE } from '../config';

const ImageIcon = ({ className }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>;
const XIcon = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="w-5 h-5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>;

export function MediaSelectorModal({ mediaList = [], isOpen, onClose, onSelect, title = "Select Image" }) {
    const [search, setSearch] = useState('');
    const searchRef = useRef(null);

    const matchingImages = useMemo(() => {
        let list = mediaList.filter(m => m.file_type === 'image');
        if (search.trim()) {
            const q = search.toLowerCase();
            list = list.filter(m => m.file_name?.toLowerCase().includes(q) || m.file_path?.toLowerCase().includes(q));
        }
        return list.sort((a,b) => b.id - a.id);
    }, [mediaList, search]);
    const images = matchingImages.slice(0, 50);

    useEffect(() => {
        if (!isOpen) return undefined;
        const handleKeyDown = (event) => {
            if (event.key === 'Escape') onClose?.();
        };
        window.addEventListener('keydown', handleKeyDown);
        const frame = window.requestAnimationFrame(() => searchRef.current?.focus());
        return () => {
            window.removeEventListener('keydown', handleKeyDown);
            window.cancelAnimationFrame(frame);
        };
    }, [isOpen, onClose]);

    if (!isOpen) return null;

    return (
        <AnimatePresence>
            <div
                className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md"
                onMouseDown={(event) => event.target === event.currentTarget && onClose?.()}
            >
                <motion.div 
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.95 }}
                    className="bg-slate-900 border border-slate-700/50 shadow-2xl rounded-2xl w-full max-w-4xl h-[80vh] flex flex-col overflow-hidden relative"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="media-selector-title"
                >
                    {/* Header */}
                    <div className="flex items-center justify-between p-4 border-b border-slate-800 bg-slate-950">
                        <div className="flex items-center gap-3">
                            <ImageIcon className="w-6 h-6 text-pink-400" />
                            <h2 id="media-selector-title" className="text-xl font-black text-white tracking-widest uppercase">{title}</h2>
                        </div>
                        <button onClick={onClose} aria-label="Close media selector" className="p-2 bg-slate-800 hover:bg-rose-500 rounded-lg text-slate-300 hover:text-white transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink-400">
                            <XIcon />
                        </button>
                    </div>

                    {/* Search bar */}
                    <div className="p-4 bg-slate-900 border-b border-slate-800">
                        <input 
                            ref={searchRef}
                            type="text" 
                            placeholder="Search images by name or path..." 
                            aria-label="Search images"
                            value={search}
                            onChange={e => setSearch(e.target.value)}
                            className="w-full bg-slate-950 border border-slate-700 rounded-xl px-4 py-3 text-sm text-white focus:outline-none focus:border-pink-500 focus:ring-2 focus:ring-pink-500/20 transition-colors shadow-inner"
                        />
                        {matchingImages.length > 50 && (
                            <p className="mt-2 text-[11px] text-slate-500">
                                Showing the latest 50 of {matchingImages.length} matching images. Refine the search to narrow the list.
                            </p>
                        )}
                    </div>

                    {/* Grid */}
                    <div className="flex-1 overflow-y-auto p-4 bg-slate-950/50">
                        {images.length === 0 ? (
                            <div className="flex flex-col items-center justify-center h-full text-slate-500">
                                <ImageIcon className="w-12 h-12 mb-4 opacity-20" />
                                <p className="font-bold tracking-widest">NO IMAGES FOUND</p>
                            </div>
                        ) : (
                            <div className="grid grid-cols-3 md:grid-cols-4 mx-auto gap-4">
                                {images.map(img => (
                                    <button 
                                        key={img.id}
                                        onClick={() => onSelect(img.id)}
                                        className="relative aspect-square rounded-xl overflow-hidden group bg-slate-800 border-2 border-transparent hover:border-pink-500 focus:outline-none focus-visible:border-pink-400 focus-visible:ring-2 focus-visible:ring-pink-400/40 transition-all shadow-md focus:scale-95"
                                    >
                                        <img 
                                            src={`${API_BASE}/api/thumbnail/${img.id}`} 
                                            alt={img.file_name}
                                            className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-110" 
                                            loading="lazy" 
                                        />
                                        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-2 opacity-0 group-hover:opacity-100 transition-opacity">
                                            <p className="text-[10px] text-white truncate text-left font-bold">{img.file_name}</p>
                                        </div>
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                </motion.div>
            </div>
        </AnimatePresence>
    );
}
