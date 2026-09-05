import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { API_BASE } from '../config';
import { VideoPlayerWithMarkers } from './VideoPlayerWithMarkers';
import { DynamicFieldsManager } from './DynamicFieldsManager';

const XIcon = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="w-5 h-5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>;
const ChevronLeftIcon = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="w-8 h-8"><path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7"/></svg>;
const ChevronRightIcon = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="w-8 h-8"><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7"/></svg>;
const TagIcon = ({ className }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" /></svg>;
const FolderIcon = ({ className }) => <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z"/></svg>;
const MaximizeIcon = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="M8 3H5a2 2 0 00-2 2v3m18 0V5a2 2 0 00-2-2h-3m0 18h3a2 2 0 002-2v-3M3 16v3a2 2 0 002 2h3" /></svg>;

export function MediaModal({ media, onClose, onNext, onPrev }) {
    const [relatedMedia, setRelatedMedia] = useState([]);
    const [loadingRelated, setLoadingRelated] = useState(false);
    const [isFullscreenMedia, setIsFullscreenMedia] = useState(false);

    useEffect(() => {
        if (!media) return;
        const controller = new AbortController();
        // eslint-disable-next-line react-hooks/set-state-in-effect -- loading begins when the selected media item changes
        setLoadingRelated(true);
        setRelatedMedia([]);
        fetch(`${API_BASE}/api/media/${media.id}/related`, { signal: controller.signal })
            .then(res => {
                if (!res.ok) throw new Error(`Related media request failed: HTTP ${res.status}`);
                return res.json();
            })
            .then(data => setRelatedMedia(data))
            .catch(error => {
                if (error.name !== 'AbortError') {
                    setRelatedMedia([]);
                    console.error(error);
                }
            })
            .finally(() => {
                if (!controller.signal.aborted) setLoadingRelated(false);
            });
        return () => controller.abort();
    }, [media]);

    useEffect(() => {
        const onKey = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                if (isFullscreenMedia) setIsFullscreenMedia(false);
                else onClose();
                return;
            }
            const target = e.target;
            const isEditing = target instanceof HTMLElement && (
                target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
            );
            if (isEditing || isFullscreenMedia) return;
            if (e.key === 'ArrowRight') {
                e.preventDefault();
                onNext();
            }
            if (e.key === 'ArrowLeft') {
                e.preventDefault();
                onPrev();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose, onNext, onPrev, isFullscreenMedia]);

    if (!media) return null;

    const isVideo = media.file_type === 'video' || media.file_path.match(/\.(mp4|mkv|webm|avi|mov)$/i);
    const videoSrcUrl = `${API_BASE}/api/serve?filepath=${encodeURIComponent(media.file_path)}`;
    const imageSrcUrl = `${API_BASE}/api/media/${media.id}/image`;

    const tags = (() => {
        try { return Array.isArray(media.tags) ? media.tags : JSON.parse(media.tags || '[]'); } catch { return []; }
    })();

    const handleCustomFieldsSave = (newFields) => {
        fetch(`${API_BASE}/api/media/${media.id}/custom_fields`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ custom_fields: newFields })
        });
        // Optimistic update via event or relying on parent fetch, avoid mutating prop
    };

    return (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/95 backdrop-blur-md overflow-hidden">
            
            {/* Main Modal Layout */}
            <motion.div 
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                className={`bg-slate-950 flex flex-col transition-all duration-300 w-full h-full relative`}
            >
                {/* Global Close */}
                <button onClick={onClose} className="absolute z-50 top-4 right-4 bg-slate-900/60 hover:bg-rose-600 backdrop-blur-md p-2 rounded-xl text-white transition-all border border-slate-700/50 shadow-lg">
                    <XIcon />
                </button>

                <div className="flex-1 flex flex-col md:flex-row overflow-hidden relative">
                    
                    {/* Main Stage (Player / Image Viewer) */}
                    <div className={`transition-all duration-500 relative flex flex-col items-center justify-center bg-black ${isFullscreenMedia ? 'absolute inset-0 z-40 w-full h-full' : 'flex-1 p-4 md:w-2/3 lg:w-3/4'}`}>
                        {isVideo ? (
                            <div className="w-full h-full relative group">
                                <VideoPlayerWithMarkers key={`${media.id}:${media.file_path}`} media={media} srcUrl={videoSrcUrl} viewMode={isFullscreenMedia ? 'expand' : 'fit'} />
                            </div>
                        ) : (
                            <div className="relative w-full h-full flex justify-center items-center group">
                                <img src={imageSrcUrl} className={`object-contain max-w-full max-h-full shadow-2xl transition-all ${isFullscreenMedia ? 'w-full h-full' : 'rounded-2xl'}`} alt={media.file_name} />
                                {!isFullscreenMedia && (
                                    <button onClick={() => setIsFullscreenMedia(true)} className="absolute top-4 right-4 bg-black/60 p-2 rounded-lg text-white opacity-0 group-hover:opacity-100 transition-opacity backdrop-blur-md border border-white/20">
                                        <MaximizeIcon />
                                    </button>
                                )}
                            </div>
                        )}
                        
                        {/* Navigation Overlay (when not fullscreen) */}
                        {!isFullscreenMedia && (
                            <>
                                <button onClick={onPrev} className="absolute left-4 top-1/2 -translate-y-1/2 p-3 bg-black/40 hover:bg-black/80 rounded-full text-white backdrop-blur-sm border border-white/10 transition-all opacity-0 md:opacity-100 shadow-xl hover:scale-110">
                                    <ChevronLeftIcon />
                                </button>
                                <button onClick={onNext} className="absolute right-4 top-1/2 -translate-y-1/2 p-3 bg-black/40 hover:bg-black/80 rounded-full text-white backdrop-blur-sm border border-white/10 transition-all opacity-0 md:opacity-100 shadow-xl hover:scale-110">
                                    <ChevronRightIcon />
                                </button>
                            </>
                        )}
                        {isFullscreenMedia && (
                             <button onClick={() => setIsFullscreenMedia(false)} className="absolute top-4 right-4 z-50 bg-black/60 p-2 rounded-lg text-white backdrop-blur-md border border-white/20">
                                 Minimize
                             </button>
                        )}
                    </div>

                    {/* Right Panel / Details */}
                    <div className={`w-full md:w-1/3 lg:w-1/4 bg-slate-900 border-l border-slate-800 flex flex-col transition-all duration-300 ${isFullscreenMedia ? 'hidden' : 'flex'}`}>
                        <div className="p-6 border-b border-slate-800">
                            <h2 className="text-lg font-black text-white break-words drop-shadow-md">{media.file_name}</h2>
                            <div className="flex gap-2 text-xs text-slate-400 mt-2 font-mono">
                                <span>{media.size > 0 ? (media.size / (1024*1024)).toFixed(1) + ' MB' : 'Size Unknown'}</span>
                                {media.width && media.height && (
                                    <><span>•</span><span>{media.width}x{media.height}</span></>
                                )}
                            </div>
                        </div>

                        <div className="flex-1 overflow-y-auto p-6 space-y-6 scrollbar-thin scrollbar-thumb-slate-700">
                            {/* Albums & Folders Info */}
                            <div className="space-y-3">
                                {media.album && (
                                    <div className="flex items-center gap-2 bg-slate-800/80 p-2.5 rounded-lg border border-slate-700/50">
                                        <AlbumIcon className="w-4 h-4 text-emerald-400" />
                                        <span className="text-sm font-semibold text-emerald-100">{media.album}</span>
                                    </div>
                                )}
                                <div className="flex items-center gap-2 bg-slate-800/80 p-2.5 rounded-lg border border-slate-700/50 truncate">
                                    <FolderIcon className="w-4 h-4 text-amber-400 flex-shrink-0" />
                                    <span className="text-xs font-medium text-amber-100/70 truncate flex-1 block" title={media.file_path}>{media.file_path}</span>
                                </div>
                            </div>

                            {/* Tags Section */}
                            <div>
                                <h3 className="text-xs font-black text-slate-500 uppercase tracking-widest mb-3 flex items-center gap-2">
                                    <TagIcon className="w-3.5 h-3.5" /> Tags
                                </h3>
                                <div className="flex gap-1.5 flex-wrap">
                                    {tags.length > 0 ? tags.map((t, i) => (
                                        <span key={i} className="px-2.5 py-1 text-xs font-bold bg-indigo-900/50 text-indigo-300 rounded-md border border-indigo-500/30">#{t}</span>
                                    )) : <span className="text-xs text-slate-600 italic">No tags attached.</span>}
                                </div>
                            </div>
                            
                            {/* Dynamic Fields Section */}
                            <div className="flex-1 min-h-[300px]">
                                <DynamicFieldsManager 
                                    customFields={media.custom_fields || '{}'} 
                                    onSave={handleCustomFieldsSave} 
                                    title="Media Metadata" 
                                />
                            </div>
                        </div>
                    </div>
                </div>

                {/* Bottom Panel / Recommendation Engine */}
                <div className={`h-48 bg-slate-950 border-t border-slate-800 flex flex-col flex-shrink-0 transition-all ${isFullscreenMedia ? 'hidden' : 'flex'}`}>
                    <div className="flex justify-between items-center px-6 py-3 border-b border-slate-800 bg-slate-900/40">
                        <h3 className="text-sm font-black text-white uppercase tracking-widest flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-pink-500 shadow-[0_0_10px_rgba(236,72,153,0.8)]"></span>
                            Related Media
                        </h3>
                    </div>
                    <div className="flex-1 overflow-x-auto overflow-y-hidden p-4 flex gap-4 scrollbar-thin scrollbar-thumb-slate-700">
                        {loadingRelated ? (
                            <div className="flex-1 flex items-center justify-center text-slate-500"><div className="w-6 h-6 border-2 border-slate-600 border-t-pink-500 rounded-full animate-spin"></div></div>
                        ) : relatedMedia.length > 0 ? (
                            relatedMedia.map(m => (
                                <div key={m.id} onClick={() => { /* User could click and trigger a sub-view in the future */ }} className="h-full aspect-video flex-shrink-0 rounded-xl overflow-hidden cursor-pointer relative group border border-slate-800/50 hover:border-pink-500/50 transition-colors">
                                    {m.file_type === 'video' ? (
                                        <img src={`${API_BASE}/api/thumbnail/${m.id}`} alt={m.file_name} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" />
                                    ) : (
                                        <img src={`${API_BASE}/api/media/${m.id}/image`} alt={m.file_name} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" />
                                    )}
                                    <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/80 to-transparent">
                                        <div className="text-[10px] text-white truncate max-w-[120px] font-bold">{m.file_name}</div>
                                    </div>
                                    <div className="absolute top-1 right-1 px-1.5 py-0.5 rounded bg-black/60 text-[8px] font-black text-pink-400">Score {m.match_score}</div>
                                </div>
                            ))
                        ) : (
                            <div className="flex-1 flex items-center justify-center text-slate-600 text-xs font-semibold">No highly related items.</div>
                        )}
                    </div>
                </div>

            </motion.div>
        </div>
    );
}

const AlbumIcon = ({ className }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" /></svg>;
