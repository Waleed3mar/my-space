import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { API_BASE } from '../config';
import { VideoPlayerWithMarkers } from './VideoPlayerWithMarkers';
import { DynamicFieldsManager } from './DynamicFieldsManager';
import { VisualDetailIcon } from './icons/ToolbarIcons.jsx';
import { getSurfaceBackdropMotion, getSurfaceContentMotion, getSurfaceLayoutProps } from '../utils/openSurfaceMotion';
import { requestMediaRefresh } from '../lib/mediaLibraryEvents';

const XIcon = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="w-4 h-4"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>;
const ChevronLeftIcon = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7"/></svg>;
const ChevronRightIcon = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7"/></svg>;
const TagIcon = ({ className }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" /></svg>;
const FolderIcon = ({ className }) => <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z"/></svg>;
const MaximizeIcon = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="M8 3H5a2 2 0 00-2 2v3m18 0V5a2 2 0 00-2-2h-3m0 18h3a2 2 0 002-2v-3M3 16v3a2 2 0 002 2h3" /></svg>;
const InfoIcon = () => <span className="flex h-5 w-5 items-center justify-center rounded-full border border-current text-[11px] font-black leading-none">i</span>;
const FullWidthIcon = () => <span className="font-mono text-[12px] font-black tracking-[-0.12em]">&lt;&gt;</span>;
const FULL_WIDTH_STORAGE_KEY = 'my-space.viewer.fullWidth';
const RELATED_CACHE_TTL_MS = 30_000;
const relatedMediaCache = new Map();

const isHiddenRelatedItem = (item) => {
    if (!item) return false;
    if (item.is_hidden) return true;
    const rawTags = item.tags ?? item.tag_list;
    let tags = rawTags;
    if (!Array.isArray(tags) && typeof tags === 'string') {
        try {
            const parsed = JSON.parse(tags);
            tags = Array.isArray(parsed) ? parsed : [];
        } catch {
            tags = [];
        }
    }
    return Array.isArray(tags) && tags.some(tag => String(tag).toUpperCase() === 'HIDDEN');
};

const normalizeRelatedItem = (item) => {
    if (!item) return item;
    let characters = item.characters;
    if (!Array.isArray(characters) && item.character_list) {
        try {
            const parsed = JSON.parse(item.character_list);
            characters = Array.isArray(parsed) ? parsed : [];
        } catch {
            characters = [];
        }
    }
    return {
        ...item,
        tags: item.tags ?? item.tag_list ?? '[]',
        characters: Array.isArray(characters) ? characters : [],
    };
};

export function MediaModal({ media, mediaList = [], onClose, onNext, onPrev, onSelect, onCreateVisualDetail, suspendShortcuts = false, openAnimationMode = 'morph' }) {
    const [relatedMedia, setRelatedMedia] = useState([]);
    const [relatedOrigin, setRelatedOrigin] = useState(null);
    const [showHiddenRelated, setShowHiddenRelated] = useState(false);
    const [loadingRelated, setLoadingRelated] = useState(false);
    const [loadedImageId, setLoadedImageId] = useState(null);
    const [isFullscreenMedia, setIsFullscreenMedia] = useState(false);
    const [isInfoOpen, setIsInfoOpen] = useState(true);
    const [isFullWidth, setIsFullWidth] = useState(() => {
        try {
            return window.localStorage.getItem(FULL_WIDTH_STORAGE_KEY) === 'true';
        } catch {
            return false;
        }
    });
    const dialogRef = useRef(null);
    const returnFocusRef = useRef(null);

    useEffect(() => {
        try {
            window.localStorage.setItem(FULL_WIDTH_STORAGE_KEY, String(isFullWidth));
        } catch { /* local preference persistence is best-effort */ }

        window.dispatchEvent(new CustomEvent('my-space-viewer-focus-mode', {
            detail: { active: isFullWidth },
        }));
        return () => {
            window.dispatchEvent(new CustomEvent('my-space-viewer-focus-mode', {
                detail: { active: false },
            }));
        };
    }, [isFullWidth]);

    const includeHiddenRelated = showHiddenRelated;
    const originCanBeShown = showHiddenRelated || !isHiddenRelatedItem(relatedOrigin?.item);
    const displayedRelatedMedia = (
        relatedOrigin?.forMediaId === media?.id
        && relatedOrigin.item
        && originCanBeShown
        && !relatedMedia.some(item => item.id === relatedOrigin.item.id)
    ) ? [relatedOrigin.item, ...relatedMedia] : relatedMedia;

    useEffect(() => {
        returnFocusRef.current = document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
        const frame = window.requestAnimationFrame(() => dialogRef.current?.focus());
        return () => {
            window.cancelAnimationFrame(frame);
            const target = returnFocusRef.current;
            if (target?.isConnected) target.focus();
        };
    }, []);

    useEffect(() => {
        if (!media) return;
        const cacheKey = `${media.id}:${includeHiddenRelated ? 'all' : 'visible'}`;
        const cached = relatedMediaCache.get(cacheKey);
        const cacheIsFresh = cached && (Date.now() - cached.timestamp) < RELATED_CACHE_TTL_MS;
        if (cached) {
            setRelatedMedia(cached.items);
            setLoadingRelated(false);
        } else {
            setRelatedMedia([]);
            setLoadingRelated(true);
        }
        if (cacheIsFresh) return undefined;

        const controller = new AbortController();
        if (!cached) setLoadingRelated(true);
        const relatedUrl = `${API_BASE}/api/media/${media.id}/related${includeHiddenRelated ? '?include_hidden=true' : ''}`;
        fetch(relatedUrl, { signal: controller.signal })
            .then(res => {
                if (!res.ok) throw new Error(`Related media request failed: HTTP ${res.status}`);
                return res.json();
            })
            .then(data => {
                const items = Array.isArray(data) ? data : [];
                relatedMediaCache.set(cacheKey, { items, timestamp: Date.now() });
                setRelatedMedia(items);
            })
            .catch(error => {
                if (error.name !== 'AbortError') {
                    if (!cached) setRelatedMedia([]);
                    console.error(error);
                }
            })
            .finally(() => {
                if (!controller.signal.aborted) setLoadingRelated(false);
            });
        return () => controller.abort();
    }, [media, includeHiddenRelated]);

    useEffect(() => {
        if (suspendShortcuts) return undefined;
        const onKey = (e) => {
            if (e.key === 'Tab' && dialogRef.current) {
                const focusable = [...dialogRef.current.querySelectorAll(
                    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
                )].filter(node => node instanceof HTMLElement && node.offsetParent !== null);
                if (!focusable.length) {
                    e.preventDefault();
                    dialogRef.current.focus();
                    return;
                }
                const first = focusable[0];
                const last = focusable[focusable.length - 1];
                if (e.shiftKey && document.activeElement === first) {
                    e.preventDefault();
                    last.focus();
                    return;
                }
                if (!e.shiftKey && document.activeElement === last) {
                    e.preventDefault();
                    first.focus();
                    return;
                }
            }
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
    }, [onClose, onNext, onPrev, isFullscreenMedia, suspendShortcuts]);

    if (!media) return null;

    const isVideo = media.file_type === 'video' || media.file_path.match(/\.(mp4|mkv|webm|avi|mov)$/i);
    const videoSrcUrl = `${API_BASE}/api/media/${media.id}/video`;
    const imageSrcUrl = `${API_BASE}/api/media/${media.id}/image`;
    const imageThumbUrl = `${API_BASE}/api/thumbnail/${media.id}`;
    const imageReady = loadedImageId === media.id;

    const tags = (() => {
        try { return Array.isArray(media.tags) ? media.tags : JSON.parse(media.tags || '[]'); } catch { return []; }
    })();

    const handleCustomFieldsSave = async (newFields) => {
        try {
            const res = await fetch(`${API_BASE}/api/media/${media.id}/custom_fields`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ custom_fields: newFields })
            });
            if (!res.ok) throw new Error(`Custom fields update failed: HTTP ${res.status}`);
            requestMediaRefresh({ ids: [media.id] });
        } catch (error) {
            console.error(error);
            throw error;
        }
    };

    const selectRelatedMedia = (item) => {
        const inCurrentScope = mediaList.find(candidate => candidate.id === item.id);
        const canonical = inCurrentScope || normalizeRelatedItem(item);
        setRelatedOrigin({
            forMediaId: item.id,
            item: normalizeRelatedItem({ ...media, match_score: item.match_score }),
        });

        if (inCurrentScope) {
            onSelect?.(canonical, mediaList);
            return;
        }

        const scopeMap = new Map();
        [media, ...displayedRelatedMedia].forEach(scopeItem => {
            const scoped = mediaList.find(candidate => candidate.id === scopeItem.id) || normalizeRelatedItem(scopeItem);
            scopeMap.set(scoped.id, scoped);
        });
        onSelect?.(canonical, [...scopeMap.values()]);
    };

    return (
        <motion.div
            initial={false}
            className="absolute inset-0 z-[100] flex items-center justify-center overflow-hidden"
        >
            <motion.div
                {...getSurfaceBackdropMotion(openAnimationMode)}
                className="absolute inset-0 bg-black/95 backdrop-blur-md"
                onClick={onClose}
            />
            
            {/* Main Modal Layout */}
            <motion.div 
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-label={`Media viewer: ${media.file_name || 'media'}`}
                tabIndex={-1}
                {...getSurfaceLayoutProps(openAnimationMode, 'media', media.id)}
                {...getSurfaceContentMotion(openAnimationMode)}
                className="media-viewer-shell relative z-[1] flex h-full w-full flex-col"
            >
                {/* Global Close */}
                <button onClick={onClose} className="viewer-chrome-button viewer-close-button absolute right-4 top-4 z-50" title="Close viewer" aria-label="Close viewer">
                    <XIcon />
                </button>

                <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
                    {/* Main Stage (Player / Image Viewer) */}
                    <div className={`relative flex min-w-0 flex-col items-center justify-center bg-black transition-all duration-300 ${isFullscreenMedia ? 'absolute inset-0 z-40 h-full w-full' : 'flex-1 p-2'}`}>
                        {isVideo ? (
                            <div className="relative h-full w-full min-h-0">
                                <VideoPlayerWithMarkers
                                    key={`${media.id}:${media.file_path}`}
                                    media={media}
                                    srcUrl={videoSrcUrl}
                                    viewMode={isFullscreenMedia ? 'expand' : 'fit'}
                                    onPrev={onPrev}
                                    onNext={onNext}
                                    infoOpen={isInfoOpen}
                                    onToggleInfo={() => setIsInfoOpen(open => !open)}
                                    onToggleExpand={() => setIsFullscreenMedia(fullscreen => !fullscreen)}
                                    fullWidth={isFullWidth}
                                    onToggleFullWidth={() => setIsFullWidth(active => !active)}
                                />
                            </div>
                        ) : (
                            <div className="group relative flex h-full w-full items-center justify-center overflow-hidden rounded-xl">
                                {!imageReady && (
                                    <img src={imageThumbUrl} className={`absolute max-h-full max-w-full object-contain opacity-70 blur-[1px] ${isFullscreenMedia ? 'h-full w-full' : 'rounded-2xl'}`} alt="" aria-hidden="true" />
                                )}
                                <img
                                    src={imageSrcUrl}
                                    className={`relative max-h-full max-w-full object-contain shadow-2xl transition-[opacity,transform,border-radius] duration-150 ${imageReady ? 'opacity-100' : 'opacity-0'} ${isFullscreenMedia ? 'h-full w-full' : 'rounded-2xl'}`}
                                    alt={media.file_name}
                                    loading="eager"
                                    fetchPriority="high"
                                    decoding="async"
                                    onLoad={() => setLoadedImageId(media.id)}
                                />
                                {!isFullscreenMedia && (
                                    <>
                                        <button onClick={onPrev} className="viewer-chrome-button absolute left-3 top-1/2 -translate-y-1/2 opacity-0 shadow-lg transition-opacity group-hover:opacity-100" aria-label="Previous media" title="Previous">
                                            <ChevronLeftIcon />
                                        </button>
                                        <button onClick={onNext} className="viewer-chrome-button absolute right-3 top-1/2 -translate-y-1/2 opacity-0 shadow-lg transition-opacity group-hover:opacity-100" aria-label="Next media" title="Next">
                                            <ChevronRightIcon />
                                        </button>
                                        <div className="viewer-chrome-bar absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-2xl p-1 opacity-0 transition-opacity group-hover:opacity-100">
                                            {!isFullWidth && (
                                                <button onClick={() => setIsInfoOpen(open => !open)} className="viewer-chrome-button" data-active={isInfoOpen ? 'true' : 'false'} title={isInfoOpen ? 'Hide information' : 'Show information'} aria-label={isInfoOpen ? 'Hide information' : 'Show information'}>
                                                    <InfoIcon />
                                                </button>
                                            )}
                                            <button onClick={() => onCreateVisualDetail?.(media)} className="viewer-chrome-button" title="Create Character Visual Detail" aria-label="Create Character Visual Detail">
                                                <VisualDetailIcon className="h-4 w-4" />
                                            </button>
                                            <button onClick={() => setIsFullWidth(active => !active)} className="viewer-chrome-button" data-active={isFullWidth ? 'true' : 'false'} title={isFullWidth ? 'Exit full width' : 'Full width'} aria-label={isFullWidth ? 'Exit full width' : 'Full width'}>
                                                <FullWidthIcon />
                                            </button>
                                            <button onClick={() => setIsFullscreenMedia(true)} className="viewer-chrome-button" title="Expand image" aria-label="Expand image">
                                                <MaximizeIcon />
                                            </button>
                                        </div>
                                    </>
                                )}
                                {isFullscreenMedia && (
                                    <button onClick={() => setIsFullscreenMedia(false)} className="viewer-chrome-button absolute right-4 top-16 z-50" title="Exit full view" aria-label="Exit full view">
                                        <MaximizeIcon />
                                    </button>
                                )}
                            </div>
                        )}
                    </div>

                    {/* Collapsible compact details panel */}
                    {!isFullscreenMedia && (
                        <div className={`viewer-surface media-viewer-info-panel flex-shrink-0 overflow-hidden transition-[width,height,opacity,border-color] duration-300 ${isInfoOpen && !isFullWidth ? 'is-open opacity-100' : 'is-closed pointer-events-none border-transparent opacity-0'}`}>
                            <div className="media-viewer-info-panel__inner flex h-full flex-col">
                                <div className="viewer-surface-header flex items-start gap-3 border-b p-4 pr-14">
                                    <div className="min-w-0 flex-1">
                                        <h2 className="break-words text-base font-black leading-snug text-white drop-shadow-md">{media.file_name}</h2>
                                        <div className="mt-1.5 flex gap-2 font-mono text-[11px] text-slate-400">
                                            <span>{media.size > 0 ? (media.size / (1024*1024)).toFixed(1) + ' MB' : 'Size Unknown'}</span>
                                            {media.width && media.height && (
                                                <><span>•</span><span>{media.width}x{media.height}</span></>
                                            )}
                                        </div>
                                    </div>
                                    <button onClick={() => setIsInfoOpen(false)} className="viewer-chrome-button" data-active="true" title="Hide information" aria-label="Hide information">
                                        <InfoIcon />
                                    </button>
                                </div>

                                <div className="flex-1 space-y-4 overflow-y-auto p-4 scrollbar-thin scrollbar-thumb-slate-700">
                                    <div className="space-y-2">
                                        {media.album && (
                                            <div className="viewer-card-surface flex items-center gap-2 rounded-lg border p-2">
                                                <AlbumIcon className="h-4 w-4 text-emerald-400" />
                                                <span className="text-xs font-semibold text-emerald-100">{media.album}</span>
                                            </div>
                                        )}
                                        <div className="viewer-card-surface flex items-center gap-2 truncate rounded-lg border p-2">
                                            <FolderIcon className="h-4 w-4 flex-shrink-0 text-amber-400" />
                                            <span className="block flex-1 truncate text-[11px] font-medium text-amber-100/70" title={media.file_path}>{media.file_path}</span>
                                        </div>
                                    </div>

                                    <div>
                                        <h3 className="mb-2 flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-slate-500">
                                            <TagIcon className="h-3.5 w-3.5" /> Tags
                                        </h3>
                                        <div className="flex flex-wrap gap-1.5">
                                            {tags.length > 0 ? tags.map((t, i) => (
                                                <span key={i} className="rounded-md border border-indigo-500/30 bg-indigo-900/50 px-2 py-0.5 text-[10px] font-bold text-indigo-300">#{t}</span>
                                            )) : <span className="text-[11px] italic text-slate-600">No tags attached.</span>}
                                        </div>
                                    </div>

                                    <div className="min-h-[220px]">
                                        <DynamicFieldsManager
                                            customFields={media.custom_fields || '{}'}
                                            onSave={handleCustomFieldsSave}
                                            title="Media Metadata"
                                        />
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}
                </div>

                {/* Bottom Panel / Recommendation Engine */}
                <div className={`viewer-related-surface h-40 flex-col flex-shrink-0 border-t transition-all ${isFullscreenMedia || isFullWidth ? 'hidden' : 'flex'}`}>
                    <div className="viewer-surface-header flex items-center justify-between border-b px-6 py-3">
                        <h3 className="text-sm font-black text-white uppercase tracking-widest flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-pink-500 shadow-[0_0_10px_rgba(236,72,153,0.8)]"></span>
                            Related Media
                        </h3>
                        <button
                            type="button"
                            onClick={() => setShowHiddenRelated(value => !value)}
                            className={`flex items-center gap-2 rounded-[var(--ui-radius-global)] border px-3 py-1.5 text-[10px] font-black uppercase tracking-wider transition-colors ${showHiddenRelated ? 'border-pink-400/50 bg-pink-500/15 text-pink-200' : 'border-white/10 bg-white/[0.04] text-slate-400 hover:border-white/20 hover:text-slate-200'}`}
                            aria-pressed={showHiddenRelated}
                            title="Show hidden related media"
                        >
                            <span className={`relative h-4 w-7 flex-shrink-0 overflow-hidden rounded-[var(--ui-radius-global)] transition-colors ${showHiddenRelated ? 'bg-pink-500' : 'bg-slate-700'}`}>
                                <span className={`absolute left-0.5 top-0.5 h-3 w-3 rounded-[var(--ui-radius-global)] bg-white transition-transform ${showHiddenRelated ? 'translate-x-3' : 'translate-x-0'}`} />
                            </span>
                            Show hidden
                        </button>
                    </div>
                    <div className="flex-1 overflow-x-auto overflow-y-hidden p-4 flex gap-4 scrollbar-thin scrollbar-thumb-slate-700">
                        {loadingRelated ? (
                            <div className="flex-1 flex items-center justify-center text-slate-500"><div className="w-6 h-6 border-2 border-slate-600 border-t-pink-500 rounded-full animate-spin"></div></div>
                        ) : displayedRelatedMedia.length > 0 ? (
                            displayedRelatedMedia.map(m => (
                                <button
                                    type="button"
                                    key={m.id}
                                    onClick={() => selectRelatedMedia(m)}
                                    aria-label={`Open related media ${m.file_name || ''}`}
                                    className="viewer-card-surface group relative h-full aspect-video flex-shrink-0 cursor-pointer overflow-hidden rounded-xl border transition-colors hover:border-pink-500/50"
                                >
                                    {m.file_type === 'video' ? (
                                        <img src={`${API_BASE}/api/thumbnail/${m.id}`} alt={m.file_name} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" />
                                    ) : (
                                        <img src={`${API_BASE}/api/media/${m.id}/image`} alt={m.file_name} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" />
                                    )}
                                    <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/80 to-transparent">
                                        <div className="text-[10px] text-white truncate max-w-[120px] font-bold">{m.file_name}</div>
                                    </div>
                                    <div className="absolute top-1 right-1 px-1.5 py-0.5 rounded bg-black/60 text-[8px] font-black text-pink-400">Score {m.match_score}</div>
                                </button>
                            ))
                        ) : (
                            <div className="flex-1 flex items-center justify-center text-slate-600 text-xs font-semibold">No highly related items.</div>
                        )}
                    </div>
                </div>

            </motion.div>
        </motion.div>
    );
}

const AlbumIcon = ({ className }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" /></svg>;
