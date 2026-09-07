import React, { useState, useMemo, useEffect, useRef, useCallback, forwardRef } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Virtuoso, VirtuosoGrid } from 'react-virtuoso';
import { MasonryVirtualizer } from './MasonryVirtualizer';
import { DataGridView } from './DataGridView';
import { useSettings } from '../context/SettingsContext';
import FilterPanel from './FilterPanel';
import { ContextMenu } from './ContextMenu';
import { MediaGroupSection } from './MediaGroupSection';
import { ActionPromptModal } from './ActionPromptModal';
import { TagCreatorModal } from './TagCreatorModal';
import CharacterCreator from './CharacterCreator.jsx';
import { MediaSelectorModal } from './MediaSelectorModal';
import { API_BASE } from '../config';
import { GalleryPerformanceMeter } from './GalleryPerformanceMeter';
import { confirmActivity, notifyActivity, toggleActivityDrawer } from '../lib/activityCenter';
import { filtersEqual, itemMatchesFilters, normalizeFilters } from '../utils/mediaFilters';
// SVG Icons
const GridIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-5 h-5" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /></svg>;
const ListIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-5 h-5" stroke="currentColor" strokeWidth="2"><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" /></svg>;
const MasonryIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-5 h-5" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="7" height="9" rx="1" /><rect x="14" y="3" width="7" height="5" rx="1" /><rect x="14" y="12" width="7" height="9" rx="1" /><rect x="3" y="16" width="7" height="5" rx="1" /></svg>;
const EyeIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-5 h-5" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>;
const EyeOffIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-5 h-5" stroke="currentColor" strokeWidth="2"><path d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19m-6.72-1.07a3 3 0 11-4.24-4.24" /><line x1="1" y1="1" x2="23" y2="23" /></svg>;
const SettingsIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-5 h-5" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M4 21v-7m0-4V3m8 18v-9m0-4V3m8 18v-5m0-4V3M1 14h6m2-6h6m2 8h6" /></svg>;
const SearchIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-5 h-5" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>;
const FilterIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-5 h-5" stroke="currentColor" strokeWidth="2"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/></svg>;
const ScanIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-5 h-5" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M4 7V5a1 1 0 011-1h2M17 4h2a1 1 0 011 1v2M20 17v2a1 1 0 01-1 1h-2M7 20H5a1 1 0 01-1-1v-2M7 12h10M9 9h6M9 15h6" /></svg>;
const TrashIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>;
const HeartIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z"/></svg>;
const XIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>;
const FolderIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z"/></svg>;
const FolderOpenIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M5 19a2 2 0 01-2-2V7a2 2 0 012-2h4l2 2h4a2 2 0 012 2v1M5 19h14a2 2 0 002-2v-5a2 2 0 00-2-2H9a2 2 0 00-2 2v5a2 2 0 01-2 2z"/></svg>;
const PencilIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z"/></svg>;
const SortAscIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M3 4h13M3 8h9m-9 4h6m4 0l4-4m0 0l4 4m-4-4v14" /></svg>;
const SortDescIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M3 4h13M3 8h9m-9 4h6m4 4l-4 4m0 0l-4-4m4 4V4" /></svg>;

const formatSize = (bytes) => {
    if (bytes == null || isNaN(bytes)) return '0 KB';
    const mb = bytes / (1024 * 1024);
    if (mb < 1) return (bytes / 1024).toFixed(1) + ' KB';
    return mb.toFixed(2) + ' MB';
};

const getQualityLabel = (width, height) => {
    if (!width || !height) return null;
    const max = Math.max(width, height);
    if (max >= 3840) return '4K';
    if (max >= 2560) return '2K';
    if (max >= 1920) return '1080p';
    if (max >= 1280) return '720p';
    return null;
};

const formatDuration = (seconds) => {
    if (!seconds || isNaN(seconds)) return null;
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);
    if (hrs > 0) return `${hrs}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
};

const TagIcon = ({ className }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" /></svg>;
const UsersIcon = ({ className }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" /></svg>;
const GlobeIcon = ({ className }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M21 12a9 9 0 01-9 9m9-9a9 9 0 00-9-9m9 9H3m9 9a9 9 0 01-9-9m9 9c1.657 0 3-4.03 3-9s-1.343-9-3-9m0 18c-1.657 0-3-4.03-3-9s1.343-9 3-9m-9 9a9 9 0 019-9" /></svg>;

const MemoizedAssetCard = React.memo(({
    asset,
    isSelected,
    isRenaming,
    renameValue,
    onRenameChange,
    onRenameSubmit,
    onRenameCancel,
    layoutMode,
    zoom,
    itemPadding,
    mediaBorderRadius,
    hoverAutoplay,
    isBlurred,
    showMediaName,
    selectionMode,
    enableAnimations,
    enableSharedLayout,
    gallerySettings,
    onAssetClick,
    onMouseDown,
    onMouseEnter,
    onContextMenu,
}) => {
    const isList = layoutMode === 'list';
    const isVideo = asset.file_type === 'video' || asset.file_path.match(/\.(mp4|webm|mkv|avi)$/i);
    
    const [isHovered, setIsHovered] = useState(false);
    const [isHoveredVideo, setIsHoveredVideo] = useState(false);
    const [useFullVideoFallback, setUseFullVideoFallback] = useState(false);
    const CardRoot = enableSharedLayout ? motion.div : 'div';
    const PreviewVideo = enableAnimations ? motion.video : 'video';
    const HoverBar = enableAnimations ? motion.div : 'div';
    const HoverPresence = enableAnimations ? AnimatePresence : React.Fragment;
    const cardMotionProps = enableSharedLayout ? {
        layoutId: `media-${asset.id}`,
    } : {};
    const previewMotionProps = enableAnimations ? {
        initial: { opacity: 0 },
        animate: { opacity: 1 },
        transition: { duration: 0.2 },
    } : {};
    const hoverBarMotionProps = enableAnimations ? {
        initial: { y: '-100%', opacity: 0, scale: 0.95 },
        animate: { y: '100%', opacity: 1, scale: 1 },
        exit: { y: '-100%', opacity: 0, scale: 0.95 },
        transition: { type: 'spring', stiffness: 400, damping: 30 },
    } : {};
    const fullVideoSrc = `${API_BASE}/api/media/${asset.id}/video`;
    const previewVideoSrc = `${API_BASE}/api/preview/${asset.id}`;
    const preferredVideoSrc = gallerySettings.hoverQuality === 'full' ? fullVideoSrc : previewVideoSrc;
    const videoSrc = isHoveredVideo
        ? (useFullVideoFallback ? fullVideoSrc : preferredVideoSrc)
        : null;

    const handleVideoError = () => {
        // If we were trying to play the webm preview and it failed, fallback to full video
        if (videoSrc === previewVideoSrc) {
            console.log(`WebM preview failed for asset ${asset.id}, falling back to full video.`);
            setUseFullVideoFallback(true);
        }
    };
    const hoverTimeoutRef = useRef(null);

    const handleMouseEnter = (e) => {
        onMouseEnter(e, asset);
        if (selectionMode) return; // Disable hover effects in selection mode
        
        if (hoverAutoplay && isVideo) {
            clearTimeout(hoverTimeoutRef.current);
            hoverTimeoutRef.current = setTimeout(() => {
                setUseFullVideoFallback(false);
                setIsHoveredVideo(true);
            }, 1500);
        }
    };

    const handleMouseLeave = () => {
        setIsHovered(false);
        clearTimeout(hoverTimeoutRef.current);
        setIsHoveredVideo(false);
        setUseFullVideoFallback(false);
    };

    useEffect(() => {
        return () => clearTimeout(hoverTimeoutRef.current);
    }, []);

    return (
        <CardRoot
            key={asset.id}
            data-media-card
            {...cardMotionProps}
            onAuxClick={(e) => onAssetClick(e, asset)}
            onClick={(e) => onAssetClick(e, asset)}
            onMouseDown={(e) => onMouseDown(e, asset)}
            onMouseEnter={(e) => { 
                handleMouseEnter(e); 
                setIsHovered(true); 
                if (e.currentTarget?.parentElement) e.currentTarget.parentElement.style.zIndex = '50';
            }}
            onMouseLeave={(e) => {
                handleMouseLeave(e);
                if (e.currentTarget?.parentElement) e.currentTarget.parentElement.style.zIndex = '';
            }}
            onContextMenu={(e) => { 
                e.preventDefault(); 
                e.stopPropagation(); 
                onContextMenu(e, asset); 
            }}
            className={`bg-slate-800/80 border-2 group relative cursor-pointer shadow-md ${enableAnimations ? 'transition-[border-color,box-shadow,opacity,transform] duration-200' : ''} ${
                isList ? 'flex flex-row h-24 items-center gap-4 overflow-hidden' : 'flex flex-col h-max w-full overflow-visible'
            } ${isHovered ? 'shadow-2xl' : ''} ${isSelected ? 'border-indigo-500 ring-4 ring-indigo-500/20 shadow-indigo-500/40 opacity-100' : selectionMode ? 'border-slate-500/50 hover:border-slate-400' : 'border-slate-700/60 hover:shadow-indigo-500/20 hover:border-indigo-500/50'} ${selectionMode && !isSelected ? 'opacity-60 scale-95 hover:opacity-100 hover:scale-[0.98]' : ''}`}
            style={{ 
                padding: `${itemPadding}px`, 
                borderRadius: `${mediaBorderRadius}px`,
                zIndex: isHovered ? 100 : 1 
            }}
        >
            <div className={`overflow-hidden rounded-md bg-slate-900/50 relative flex items-center justify-center z-10 ${
                isList ? 'h-full w-24 flex-shrink-0' : layoutMode === 'masonry' ? 'w-full h-auto block' : 'w-full aspect-square'
            }`} style={{ borderRadius: Math.max(0, mediaBorderRadius - itemPadding) + 'px' }}>
                
                {/* Video Quality Badge (Top-Right) */}
                <div className="absolute top-1.5 right-1.5 z-20 flex flex-col items-end gap-1 pointer-events-none">
                    {isVideo && (asset.width || asset.resolution) && (
                        (() => {
                           const label = getQualityLabel(asset.width, asset.height);
                           if (!label) return null;
                           return (
                               <div className="px-1.5 py-0.5 rounded-full bg-slate-900/80 backdrop-blur-md border border-white/10 text-[9px] font-black tracking-widest text-white shadow-xl">
                                   {label}
                               </div>
                           );
                        })()
                    )}
                </div>
                
                {/* Video Duration Badge (Top-Left) */}
                {isVideo && asset.duration > 0 && (
                    <div className="absolute top-1.5 left-1.5 z-20 pointer-events-none px-1.5 py-0.5 rounded-full bg-slate-900/80 backdrop-blur-md border border-white/10 text-[9px] font-black text-white shadow-xl uppercase tracking-wider">
                        {formatDuration(asset.duration)}
                    </div>
                )}

                {/* Character Badges (Bottom-Left of Media Area) */}
                {asset.characters && asset.characters.length > 0 && (
                    <div className="absolute bottom-1.5 left-1.5 z-20 flex flex-wrap gap-1 pointer-events-none max-w-[80%]">
                        {asset.characters.map(char => (
                            <div key={char} className="px-1.5 py-0.5 rounded-md bg-pink-600/90 backdrop-blur-md text-[8px] font-black text-white uppercase tracking-tighter shadow-lg border border-pink-400/30">
                                {char}
                            </div>
                        ))}
                    </div>
                )}
                <div style={{ transform: `scale(${zoom / 100})`, width: '100%', height: '100%' }} className={`${enableAnimations ? 'transition-transform duration-300' : ''} flex items-center justify-center`}>
                    {isVideo && isHoveredVideo ? (
                        <PreviewVideo
                            key="video"
                            {...previewMotionProps}
                            src={videoSrc}
                            autoPlay
                            muted
                            loop
                            playsInline
                            onError={handleVideoError}
                            className={`block w-full object-cover bg-slate-900 ${!selectionMode ? 'scale-110' : ''} ${isBlurred ? 'blur-[16px] grayscale brightness-50' : ''}`}
                            style={{
                                height: layoutMode === 'masonry' ? 'auto' : '100%',
                                aspectRatio: layoutMode === 'masonry' ? 'auto' : 'unset',
                                borderRadius: Math.max(0, mediaBorderRadius - itemPadding) + 'px'
                            }}
                        />
                    ) : (
                        <img
                            key="thumb"
                            src={`${API_BASE}/api/thumbnail/${asset.id}`}
                            alt={asset.file_name}
                            draggable={false}
                            className={`block w-full object-cover bg-slate-900 ${enableAnimations ? 'transition-transform duration-300' : ''} ${enableAnimations && !selectionMode ? (isVideo ? '' : 'hover:scale-110') : ''} ${isBlurred ? 'blur-[16px] grayscale brightness-50' : ''}`}
                            style={{
                                height: layoutMode === 'masonry' ? 'auto' : '100%',
                                width: '100%',
                                minHeight: layoutMode === 'masonry' ? '120px' : 'auto',
                                borderRadius: Math.max(0, mediaBorderRadius - itemPadding) + 'px'
                            }}
                            loading="lazy"
                            decoding="async"
                            onError={(e) => {
                                e.target.onerror = null;
                                const ext = asset.file_name.split('.').pop().toUpperCase();
                                const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="225" viewBox="0 0 400 225" fill="#0f172a"><rect width="400" height="225" fill="#0f172a"/><path d="M170 80 L250 112.5 L170 145 Z" fill="#4f46e5"/><text x="200" y="180" font-family="sans-serif" font-weight="bold" font-size="20" fill="#94a3b8" text-anchor="middle">${ext} FILE</text></svg>`;
                                e.target.src = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
                            }}
                        />
                    )}
                </div>
            </div>

            {(showMediaName || isRenaming) && (
                <div className={`w-full ${isList ? 'text-left px-2 pt-0' : 'text-center pt-2'} transition-all`}>
                    {isRenaming ? (
                        <input 
                            autoFocus
                            type="text"
                            className={`w-full bg-slate-900 border border-indigo-500 text-sm font-medium text-white px-2 py-1 rounded-md shadow-inner outline-none focus:ring-2 focus:ring-indigo-500/50 pointer-events-auto z-10 relative ${isList ? 'mt-0' : 'mt-2'}`}
                            value={renameValue}
                            onChange={(e) => onRenameChange(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    onRenameSubmit(asset.id); 
                                } else if (e.key === 'Escape') {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    onRenameCancel();
                                }
                            }}
                            onFocus={(e) => e.target.select()}
                            onClick={(e) => e.stopPropagation()}
                            onMouseDown={(e) => e.stopPropagation()}
                        />
                    ) : (
                        <>
                        <p className="text-sm font-medium text-slate-200 truncate" title={asset.file_name}>
                            {asset.file_name}
                        </p>
                        {isList && <p className="text-xs text-slate-500 truncate mt-1 break-all">{asset.file_path}</p>}
                        </>
                    )}
                </div>
            )}

            {/* Hover Floating Bottom Bar */}
            <HoverPresence>
                {isHovered && !isList && (
                    <HoverBar
                        {...hoverBarMotionProps}
                        style={enableAnimations ? undefined : { transform: 'translateY(100%)' }}
                        className="absolute bottom-0 left-0 right-0 py-1 px-3 z-[5] bg-slate-900/95 backdrop-blur-2xl border border-slate-700/50 rounded-b-xl shadow-2xl flex items-center justify-center gap-3 pointer-events-none"
                    >
                        <div className="flex items-center gap-1.5 group/stat">
                            <TagIcon className="w-3.5 h-3.5 text-indigo-400 group-hover/stat:scale-110 transition-transform" />
                            <span className="text-[11px] font-black text-slate-200 tracking-tighter">
                                {(() => {
                                    try { 
                                        const tags = Array.isArray(asset.tags) ? asset.tags : JSON.parse(asset.tags || '[]');
                                        return tags.length;
                                    } catch { return 0; }
                                })()}
                            </span>
                        </div>

                        <div className="w-[1px] h-3 bg-white/10" />

                        <div className="flex items-center gap-1.5 group/stat">
                            <UsersIcon className="w-3.5 h-3.5 text-pink-400 group-hover/stat:scale-110 transition-transform" />
                            <span className="text-[11px] font-black text-slate-200 tracking-tighter">
                                {asset.character_count || 0}
                            </span>
                        </div>

                        {asset.source_domain && (
                            <>
                                <div className="w-[1px] h-3 bg-white/10" />
                                <div className="flex items-center gap-1.5 group/stat max-w-[80px]">
                                    <GlobeIcon className="w-3.5 h-3.5 text-emerald-400 group-hover/stat:scale-110 transition-transform" />
                                    <span className="text-[11px] font-black text-slate-200 tracking-tighter truncate uppercase italic">
                                        {asset.source_domain.split('.')[0]}
                                    </span>
                                </div>
                            </>
                        )}
                    </HoverBar>
                )}
            </HoverPresence>
        </CardRoot>
    );
}, (prevProps, nextProps) => {
    return (
        prevProps.isSelected === nextProps.isSelected &&
        prevProps.isRenaming === nextProps.isRenaming &&
        (prevProps.isRenaming ? prevProps.renameValue === nextProps.renameValue : true) &&
        prevProps.layoutMode === nextProps.layoutMode &&
        prevProps.zoom === nextProps.zoom &&
        prevProps.itemPadding === nextProps.itemPadding &&
        prevProps.mediaBorderRadius === nextProps.mediaBorderRadius &&
        prevProps.hoverAutoplay === nextProps.hoverAutoplay &&
        prevProps.isBlurred === nextProps.isBlurred &&
        prevProps.showMediaName === nextProps.showMediaName &&
        prevProps.selectionMode === nextProps.selectionMode &&
        prevProps.enableAnimations === nextProps.enableAnimations &&
        prevProps.enableSharedLayout === nextProps.enableSharedLayout &&
        prevProps.gallerySettings.hoverQuality === nextProps.gallerySettings.hoverQuality &&
        prevProps.asset.file_name === nextProps.asset.file_name &&
        prevProps.asset.id === nextProps.asset.id &&
        prevProps.asset.file_path === nextProps.asset.file_path &&
        prevProps.onAssetClick === nextProps.onAssetClick &&
        prevProps.onMouseDown === nextProps.onMouseDown &&
        prevProps.onMouseEnter === nextProps.onMouseEnter &&
        prevProps.onContextMenu === nextProps.onContextMenu
    );
});

// --- Stable Virtuoso Components ---
const GridList = forwardRef(({ style, children, context, ...props }, ref) => (
    <div ref={ref} style={{ ...style, display: 'grid', gridTemplateColumns: `repeat(${context.cols}, minmax(0, 1fr))`, gap: `${context.gap}px`, padding: context.gap }} {...props}>{children}</div>
));

const GALLERY_TOP_CLEARANCE = 72;
const GalleryTopSpacer = () => <div aria-hidden="true" style={{ height: `${GALLERY_TOP_CLEARANCE}px` }} />;

const GroupedGridList = forwardRef(({ style, children, context, ...props }, ref) => {
    if (context.layoutMode === 'grid') {
        return <div ref={ref} style={{ ...style, display: 'grid', gridTemplateColumns: `repeat(${context.cols}, minmax(0, 1fr))`, gap: `${context.gap}px`, padding: context.gap, paddingTop: 4 }} {...props}>{children}</div>;
    }
    return <div ref={ref} style={{...style, display: 'flex', flexDirection: 'column', gap: `${context.gap}px`, padding: context.gap, paddingTop: 4}} {...props}>{children}</div>;
});

const GroupList = forwardRef(({ style, children, context, ...props }, ref) => (
    <div ref={ref} style={{...style, display: 'flex', flexDirection: 'column', gap: `${context.gap}px`, padding: context.gap}} {...props}>{children}</div>
));

const ItemWrapper = forwardRef(({ children, ...props }, ref) => <div ref={ref} {...props} style={{ margin: 0 }}>{children}</div>);

const gridComponents = { List: GridList, Item: ItemWrapper, Header: GalleryTopSpacer };

const virtuosoComponents = { Header: GalleryTopSpacer };
// ----------------------------------

const MediaGrid = ({ mediaList = [], groupedMedia, onSelect, onScan, enableAnimations = true, isViewerOpen = false, baseQuery = {} }) => {
  const { gallerySettings, updateGallerySettings, galleryUIState, updateGalleryUIState, globalSettings } = useSettings();
  const { 
    layoutMode, cols, gap, zoom, itemPadding, isBlurred, 
    topBarWidth,
    mediaBorderRadius, showMediaName, hoverAutoplay, showBottomBar
  } = gallerySettings;
  
  const { sortBy, sortOrder, groupMode, filters: uiFilters } = galleryUIState;
  
  // Merge UI filters with provided baseQuery (prop overrides UI state)
  const filters = useMemo(() => normalizeFilters({ ...uiFilters, ...baseQuery }), [uiFilters, baseQuery]);
  
  const setSortBy = (v) => updateGalleryUIState({ sortBy: v });
  const setSortOrder = (v) => updateGalleryUIState({ sortOrder: typeof v === 'function' ? v(sortOrder) : v });
  const setGroupMode = (v) => updateGalleryUIState({ groupMode: v });
  const setFilters = (v) => {
      const next = typeof v === 'function' ? v(normalizeFilters(uiFilters)) : v;
      updateGalleryUIState({ filters: normalizeFilters(next) });
  };
  
  const [showSettings, setShowSettings] = useState(false);
  const [toolbarCollapsed, setToolbarCollapsed] = useState(false);

  const [toolbarAutoMinimized, setToolbarAutoMinimized] = useState(false);
  const [toolbarHovered, setToolbarHovered] = useState(false);
  const lastGalleryScrollTopRef = useRef(0);
  const [performanceRecording, setPerformanceRecording] = useState({
    name: `${filters.type === 'image' ? 'images' : filters.type === 'video' ? 'videos' : filters.type === 'animated' ? 'gifs' : 'all'}-${layoutMode}`,
    revision: 0,
  });
  const [showFilterPanel, setShowFilterPanel] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const roundedUI = globalSettings?.roundedUI || {};
  const galleryToolbarOverride = roundedUI.overrides?.galleryToolbar || 'inherit';
  const galleryToolbarRounded = galleryToolbarOverride === 'on' || (galleryToolbarOverride === 'inherit' && roundedUI.enabled);
  const galleryToolbarRadius = Math.max(0, Math.min(32, Number(roundedUI.radius ?? 16) || 0));
  const [savedFilters, setSavedFilters] = useState([]);
  const [savedFiltersOffset, setSavedFiltersOffset] = useState(0);
  const SAVED_FILTERS_PAGE = 4;
  const [smartCollections, setSmartCollections] = useState([]);
  const [smartCollectionsOffset, setSmartCollectionsOffset] = useState(0);
  const SMART_COLLECTIONS_PAGE = 3;
  
  // Load saved filter presets from backend
  useEffect(() => {
      fetch(`${API_BASE}/api/filters`).then(r => r.json()).then(data => {
          if (data.filters) setSavedFilters(data.filters);
      }).catch(() => {});
      // Refresh when a filter is saved/deleted via FilterPanel
      const refresh = () => fetch(`${API_BASE}/api/filters`).then(r => r.json()).then(data => {
          if (data.filters) setSavedFilters(data.filters);
      }).catch(() => {});
      window.addEventListener('filters-updated', refresh);
      return () => window.removeEventListener('filters-updated', refresh);
  }, []);

  useEffect(() => {
      const refresh = () => fetch(`${API_BASE}/api/smart-collections`).then(r => r.json()).then(data => {
          if (data.collections) setSmartCollections(data.collections);
      }).catch(() => {});
      refresh();
      window.addEventListener('smart-collections-updated', refresh);
      return () => window.removeEventListener('smart-collections-updated', refresh);
  }, []);

  const smartCollectionCounts = useMemo(() => {
      const counts = new Map();
      smartCollections.forEach(collection => {
          counts.set(collection.id, mediaList.filter(item => itemMatchesFilters(item, collection.filter_data)).length);
      });
      return counts;
  }, [smartCollections, mediaList]);
  
  // Selection States
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedAssets, setSelectedAssets] = useState(new Set());
  const [lastSelectedIndex, setLastSelectedIndex] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const [dragIntention, setDragIntention] = useState(null);
  const [contextMenu, setContextMenu] = useState(null);
  const [showBulkRename, setShowBulkRename] = useState(false);
  const [bulkRenameOptions, setBulkRenameOptions] = useState({ prefix: '', name: '', suffix: '', type: 'name' });
  
  const [renamingAssetId, setRenamingAssetId] = useState(null);
  const [renameValue, setRenameValue] = useState("");
  const [actionPrompt, setActionPrompt] = useState(null);
  
  const [showTagCreator, setShowTagCreator] = useState(false);
  const [showCharCreator, setShowCharCreator] = useState(false);
  const [activeAssetForCreation, setActiveAssetForCreation] = useState(null);


  const [portalTarget, setPortalTarget] = useState(null);
  // masonryScrollRef removed — masonry now uses VirtuosoGrid
  useEffect(() => {
    setTimeout(() => {
        setPortalTarget(document.getElementById('status-bar-portal-target'));
    }, 0);
    const observer = new MutationObserver(() => {
       const el = document.getElementById('status-bar-portal-target');
       if(el && !portalTarget) setPortalTarget(el);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [portalTarget]);


  useEffect(() => {
    if (showSearch || showSettings) setToolbarAutoMinimized(false);
  }, [showSearch, showSettings]);

  useEffect(() => {
    lastGalleryScrollTopRef.current = 0;
    setToolbarAutoMinimized(false);
  }, [layoutMode, groupMode, filters.type]);

  const handleGalleryScrollCapture = useCallback((event) => {
    const scroller = event.target;
    if (!scroller || typeof scroller.scrollTop !== 'number') return;
    if (scroller.scrollHeight <= scroller.clientHeight + 2) return;

    const nextScrollTop = Math.max(0, scroller.scrollTop);
    const previousScrollTop = lastGalleryScrollTopRef.current;
    const delta = nextScrollTop - previousScrollTop;
    lastGalleryScrollTopRef.current = nextScrollTop;

    if (nextScrollTop <= 20 || delta <= -6) {
      setToolbarAutoMinimized(false);
      return;
    }

    if (
      delta >= 6 &&
      nextScrollTop > 56 &&
      !toolbarHovered &&
      !toolbarCollapsed &&
      !showSearch &&
      !showSettings
    ) {
      setToolbarAutoMinimized(true);
    }
  }, [toolbarHovered, toolbarCollapsed, showSearch, showSettings]);

  const toolbarScrollMinimized = toolbarAutoMinimized && !toolbarHovered && !showSearch && !showSettings && !toolbarCollapsed;
  const toolbarMinimized = toolbarCollapsed || toolbarScrollMinimized;

  useEffect(() => {
    const handleMouseUp = () => setIsDragging(false);
    document.addEventListener('mouseup', handleMouseUp);
    return () => document.removeEventListener('mouseup', handleMouseUp);
  }, []);

  useEffect(() => {
    const preventAutoScroll = (e) => {
        if (e.button === 1) e.preventDefault();
    };
    document.addEventListener('mousedown', preventAutoScroll, { passive: false });
    return () => document.removeEventListener('mousedown', preventAutoScroll);
  }, []);

  const filteredMediaList = useMemo(() => {
    return mediaList.filter(item => itemMatchesFilters(item, filters));
  }, [mediaList, filters]);

  const filteredGroupedMedia = useMemo(() => {
     if (!groupedMedia) return null;
     return groupedMedia.map(g => ({
         label: g.label,
         items: g.items.filter(item => itemMatchesFilters(item, filters))
     })).filter(g => g.items.length > 0);
  }, [groupedMedia, filters]);

  // Grouped flat list for Virtuoso (each "row" = one grid row worth of items)
  const groupedRows = useMemo(() => {
    if (!filteredGroupedMedia) return [];
    const rows = [];
    const effectiveCols = layoutMode === 'list' ? 1 : Math.max(1, cols);
    for (const group of filteredGroupedMedia) {
      rows.push({ type: 'header', label: group.label, count: group.items.length });
      for (let i = 0; i < group.items.length; i += effectiveCols) {
        rows.push({ type: 'row', items: group.items.slice(i, i + effectiveCols) });
      }
    }
    return rows;
  }, [filteredGroupedMedia, cols, layoutMode]);


  const handleAssetClick = useCallback((e, asset) => {
      // Always prevent default
      e.stopPropagation();
      e.preventDefault();
      
      if (e.button === 2) return; // Ignore right click
      
      if (e.button === 1) { // Middle click
          setSelectionMode(prev => !prev);
          return;
      }
      
      if (selectionMode) {
          if (e.shiftKey && lastSelectedIndex !== null) {
              const index = filteredMediaList.findIndex(a => a.id === asset.id);
              const newSet = new Set(selectedAssets);
              const start = Math.min(index, lastSelectedIndex);
              const end = Math.max(index, lastSelectedIndex);
              for (let i = start; i <= end; i++) {
                  newSet.add(filteredMediaList[i].id);
              }
              setSelectedAssets(newSet);
          } else {
              // Mousedown handles toggle, but just in case, we do absolutely nothing on click
              // to ensure no viewer is opened.
          }
          return;
      }

      // Not in selection mode -> open viewers
      if (e.ctrlKey) {
          fetch(`${API_BASE}/api/media/${asset.id}/open_native`, {
              method: 'POST'
          }).catch(console.error);
          return;
      }
      
      // Open MediaViewer
      onSelect(asset);
  }, [selectionMode, selectedAssets, lastSelectedIndex, filteredMediaList, onSelect]);

  const handleMouseDown = useCallback((e, asset) => {
      if (e.button === 0 && selectionMode && !e.shiftKey) {
          setIsDragging(true);
          const index = filteredMediaList.findIndex(a => a.id === asset.id);
          const newSet = new Set(selectedAssets);
          const intention = newSet.has(asset.id) ? 'deselect' : 'select';
          setDragIntention(intention);
          
          if (intention === 'select') newSet.add(asset.id);
          else newSet.delete(asset.id);
          
          setSelectedAssets(newSet);
          setLastSelectedIndex(index);
      }
  }, [selectionMode, filteredMediaList, selectedAssets]);

  const handleMouseEnter = useCallback((e, asset) => {
      if (isDragging && selectionMode && dragIntention) {
          const index = filteredMediaList.findIndex(a => a.id === asset.id);
          const newSet = new Set(selectedAssets);
          if (dragIntention === 'select') newSet.add(asset.id);
          else newSet.delete(asset.id);
          setSelectedAssets(newSet);
          setLastSelectedIndex(index);
      }
  }, [isDragging, selectionMode, dragIntention, filteredMediaList, selectedAssets]);

  const handleContextMenu = useCallback((e, asset) => {
      e.preventDefault();
      e.stopPropagation();
      setContextMenu({ x: e.clientX, y: e.clientY, asset });
  }, []);
  
  const handleContextAction = async (action, asset, payload) => {
      setContextMenu(null);
      // Implementation of Context Actions
      switch(action) {
          case 'view':
              onSelect(asset);
              break;
          case 'copy':
              try {
                  const url = `${API_BASE}/api/serve?filepath=${encodeURIComponent(asset.file_path)}`;
                  const response = await fetch(url);
                  const blob = await response.blob();
                  await navigator.clipboard.write([new ClipboardItem({[blob.type]: blob})]);
              } catch (e) { 
                  // Fallback to URL copy
                  navigator.clipboard.writeText(asset.file_name);
                  console.error("Clipboard copy failed", e); 
              }
              break;
          case 'copy_path':
              navigator.clipboard.writeText(asset.file_path);
              break;
          case 'open_location':
              try {
                  await fetch(`${API_BASE}/api/tools/open_location`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ path: asset.file_path })
                  });
              } catch(e) { console.error("Open location failed", e); }
              break;
          case 'fav':
              await setAssetFlag(asset, 'favorite', !asset.is_favorite);
              break;
          case 'hide':
              await setAssetFlag(asset, 'hidden', !asset.is_hidden);
              break;
          case 'toggle_tag':
              toggleAssetTag(asset, payload);
              break;
          case 'move_album':
              try {
                  const res = await fetch(`${API_BASE}/api/media/${asset.id}/album`, {
                      method: 'PUT',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ album_name: payload })
                  });
                  if (!res.ok) throw new Error(`Album update failed: HTTP ${res.status}`);
                  window.dispatchEvent(new Event('media-needs-refresh'));
              } catch(e) { console.error("Album update failed", e); }
              break;
          case 'rename': {
              setRenamingAssetId(asset.id);
              setRenameValue(asset.file_name);
              break;
          }
          case 'prompt_tag': {
              let existingTags = [];
              try { existingTags = Array.isArray(asset.tags) ? asset.tags : JSON.parse(asset.tags || '[]'); } catch {
                  // Treat malformed legacy tag data as an empty selection.
              }
              
              setActionPrompt({
                  title: 'Manage Tags',
                  placeholder: 'Search/Add Tags...',
                  entityType: 'tag',
                  multiSelect: true,
                  initialSelected: existingTags,
                  allowNew: true,
                  onCreateNew: () => {
                      setActiveAssetForCreation(asset);
                      setShowTagCreator(true);
                  },
                  onSubmit: async (selectedTags) => {
                      try {
                          const res = await fetch(`${API_BASE}/api/media/${asset.id}/tags`, {
                              method: 'PUT',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ tags: selectedTags })
                          });
                          if (!res.ok) throw new Error(`Tag update failed: HTTP ${res.status}`);
                          window.dispatchEvent(new Event('media-needs-refresh'));
                      } catch (e) { console.error("Tag update failed", e); }
                  }
              });
              break;
          }
          case 'prompt_album': {
              setActionPrompt({
                  title: 'Select or Create Album',
                  placeholder: 'Album Name...',
                  entityType: 'album',
                  options: [...new Set(mediaList.map(a => a.album).filter(Boolean))],
                  allowNew: true,
                  initialSelected: asset.album ? [asset.album] : [],
                  onSubmit: async (albumName) => {
                      try {
                          const res = await fetch(`${API_BASE}/api/media/${asset.id}/album`, {
                              method: 'PUT',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ album_name: albumName })
                          });
                          if (!res.ok) throw new Error(`Album update failed: HTTP ${res.status}`);
                          window.dispatchEvent(new Event('media-needs-refresh'));
                      } catch(e) { console.error("Album update failed", e); }
                  }
              });
              break;
          }
          case 'prompt_character': {
              setActionPrompt({
                  title: 'Link to Character',
                  placeholder: 'Search character name...',
                  entityType: 'character',
                  allowNew: true,
                  initialSelected: asset.characters || [],
                  onCreateNew: () => {
                      setActiveAssetForCreation(asset);
                      setShowCharCreator(true);
                  },
                  onSubmit: (charName) => {
                      fetch(`${API_BASE}/api/characters/search?name=${encodeURIComponent(charName)}`)
                          .then(r => r.json())
                          .then(chars => {
                              if (chars && chars.length > 0) {
                                  const charId = chars[0].id;
                                  fetch(`${API_BASE}/api/characters/${charId}/media`, {
                                      method: 'POST',
                                      headers: {'Content-Type': 'application/json'},
                                      body: JSON.stringify({ media_ids: [asset.id] })
                                  }).then(() => {
                                      window.dispatchEvent(new Event('media-needs-refresh'));
                                  });
                              } else { 
                                  alert("Character not found."); 
                              }
                          });
                  }
              });
              break;
          }
          case 'download': {
              const dUrl = `${API_BASE}/api/serve?filepath=${encodeURIComponent(asset.file_path)}`;
              fetch(dUrl).then(r => r.blob()).then(blob => {
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = asset.file_name;
                  document.body.appendChild(a);
                  a.click();
                  document.body.removeChild(a);
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
              }).catch(e => console.error("Download failed", e));
              break;
          }
      }
  };

  const setAssetFlag = async (asset, stateType, value) => {
      const isFavorite = stateType === 'favorite';
      const endpoint = isFavorite ? 'favorite' : 'hidden';
      const field = isFavorite ? 'is_favorite' : 'is_hidden';
      try {
          const res = await fetch(`${API_BASE}/api/media/${asset.id}/${endpoint}`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ [field]: value })
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.detail || `Media state update failed: HTTP ${res.status}`);
          window.dispatchEvent(new Event('media-needs-refresh'));
      } catch (e) {
          console.error("Media state update failed", e);
      }
  };

  const toggleAssetTag = async (asset, tagString) => {
      let currentTags = [];
      try { 
          currentTags = Array.isArray(asset.tags) ? asset.tags : JSON.parse(asset.tags || '[]');
      } catch(e) {
          console.warn("Could not parse tags", e);
      }
      const newTags = currentTags.includes(tagString) 
                      ? currentTags.filter(t => t !== tagString)
                      : [...currentTags, tagString];
      try {
          const res = await fetch(`${API_BASE}/api/media/${asset.id}/tags`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ tags: newTags })
          });
          if (!res.ok) throw new Error(`Tag update failed: HTTP ${res.status}`);
          window.dispatchEvent(new Event('media-needs-refresh'));
      } catch (e) { console.error("Tag update failed", e); }
  };

  const handleRename = useCallback(async (id, newName) => {
      try {
          const res = await fetch(`${API_BASE}/api/media/${id}/rename`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ new_name: newName })
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
              alert(data.detail || 'Rename failed.');
              return false;
          }

          const asset = mediaList.find(a => a.id === id);
          if(asset) {
              asset.file_name = data.new_name || newName;
              asset.file_path = data.new_path || asset.file_path.replace(/[^\\/]+$/, newName);
          }
          return true;
      } catch(e) {
          console.error("Rename failed", e);
          alert("Rename Failed.");
          return false;
      }
  }, [mediaList]);

  const handleRenameSubmit = useCallback(async (id) => {
      if (renameValue && renameValue.trim() !== '') {
          const renamed = await handleRename(id, renameValue);
          if (!renamed) return;
      }
      setRenamingAssetId(null);
  }, [renameValue, handleRename]);

  const handleBulkAction = async (actionType) => {
      const ids = Array.from(selectedAssets);
      if (ids.length === 0) return;
      
      if (actionType === 'delete') {
          const confirmed = await confirmActivity('This will run as one queued operation.', {
              title: `Delete ${ids.length} ${ids.length === 1 ? 'file' : 'files'}?`,
              confirmLabel: 'Yes, delete',
              tone: 'danger',
          });
          if (!confirmed) return;
          try {
              const res = await fetch(`${API_BASE}/api/media/bulk_delete`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ ids })
              });
              const data = await res.json().catch(() => ({}));
              if (!res.ok) throw new Error(data.detail || `Bulk delete failed: HTTP ${res.status}`);
              notifyActivity({
                  level: 'info',
                  source: 'Gallery',
                  title: 'Delete queued',
                  message: `${data.count || ids.length} files added as one operation`,
              });
              window.dispatchEvent(new Event('my-space-task-queue-changed'));
          } catch (error) {
              console.error('Bulk delete queue failed', error);
              notifyActivity({
                  level: 'error',
                  source: 'Gallery',
                  title: 'Delete failed',
                  message: error.message || 'Could not queue the delete operation',
              });
              return;
          }
      } else if (actionType === 'fav' || actionType === 'hide') {
          const isFavorite = actionType === 'fav';
          const endpoint = isFavorite ? 'favorite' : 'hidden';
          const field = isFavorite ? 'is_favorite' : 'is_hidden';
          const res = await fetch(`${API_BASE}/api/media/bulk/${endpoint}`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ids, [field]: true })
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.detail || `Bulk media state update failed: HTTP ${res.status}`);
          if (data.missing?.length) {
              console.warn(`Bulk ${endpoint} skipped missing media IDs`, data.missing);
          }
          notifyActivity({
              level: data.missing?.length ? 'warning' : 'success',
              source: 'Gallery',
              title: isFavorite ? 'Favorites updated' : 'Visibility updated',
              message: data.missing?.length
                  ? `${data.updated?.length || 0} updated · ${data.missing.length} missing`
                  : `${data.updated?.length || ids.length} files updated`,
          });
          window.dispatchEvent(new Event('media-needs-refresh'));
      } else if (actionType === 'move_folder') {
          setActionPrompt({
              title: 'Move Selected to Folder',
              placeholder: 'Enter Absolute Target Path...',
              entityType: 'folder',
              options: [...new Set(mediaList.map(a => {
                  if(!a.file_path) return null;
                  return a.file_path.substring(0, Math.max(a.file_path.lastIndexOf('\\'), Math.max(a.file_path.lastIndexOf('/'), 0)));
              }).filter(Boolean))],
              allowNew: true,
              onSubmit: async (folder) => {
                  const res = await fetch(`${API_BASE}/api/media/bulk_move_folder`, {
                      method: 'POST',
                      headers: {'Content-Type': 'application/json'},
                      body: JSON.stringify({ ids, target_folder: folder })
                  });
                  const data = await res.json().catch(() => ({}));
                  if (!res.ok) throw new Error(data.detail || 'Move failed.');
                  notifyActivity({
                      level: data.errors?.length ? 'warning' : 'success',
                      source: 'Gallery',
                      title: data.errors?.length ? 'Move completed with issues' : 'Move completed',
                      message: data.errors?.length
                          ? `${data.moved?.length || 0} moved · ${data.errors.length} failed`
                          : `${data.moved?.length || ids.length} files moved to folder`,
                  });
                  setSelectedAssets(new Set());
                  setSelectionMode(false);
                  window.dispatchEvent(new Event('media-needs-refresh'));
              }
          });
          return;
      } else if (actionType === 'move_album') {
          setActionPrompt({
              title: 'Move Selected to Album',
              placeholder: 'Album Name...',
              entityType: 'album',
              options: [...new Set(mediaList.map(a => a.album).filter(Boolean))],
              allowNew: true,
              onSubmit: async (album) => {
                  for (const id of ids) {
                      const res = await fetch(`${API_BASE}/api/media/${id}/album`, {
                          method: 'PUT',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ album_name: album })
                      });
                      if (!res.ok) throw new Error(`Album update failed for media ${id}: HTTP ${res.status}`);
                  }
                  notifyActivity({
                      level: 'success',
                      source: 'Gallery',
                      title: 'Album updated',
                      message: `${ids.length} files moved to ${album}`,
                  });
                  setSelectedAssets(new Set());
                  setSelectionMode(false);
                  window.dispatchEvent(new Event('media-needs-refresh'));
              }
          });
          return;
      }
      setSelectedAssets(new Set());
      setSelectionMode(false);
  };

  const executeBulkRename = async () => {
      const ids = Array.from(selectedAssets);
      try {
          const res = await fetch(`${API_BASE}/api/media/bulk_rename`, {
              method: 'POST',
              headers: {'Content-Type': 'application/json'},
              body: JSON.stringify({ ids, options: bulkRenameOptions })
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.detail || 'Bulk rename failed.');
          if (data.errors?.length) {
              notifyActivity({ level: 'warning', source: 'Gallery', title: 'Bulk rename completed with issues', message: `${data.renamed?.length || 0} renamed · ${data.errors.length} failed` });
          } else {
              notifyActivity({ level: 'success', source: 'Gallery', title: 'Bulk rename completed', message: `${data.renamed?.length || ids.length} files renamed` });
          }
          setShowBulkRename(false);
          setSelectedAssets(new Set());
          window.dispatchEvent(new Event('media-needs-refresh'));
      } catch (err) {
          notifyActivity({ level: 'error', source: 'Gallery', title: 'Bulk rename failed', message: err.message || 'Bulk rename failed' });
      }
  };

  const renderItem = useCallback((asset) => {
      return (
          <MemoizedAssetCard
              asset={asset}
              isSelected={selectedAssets.has(asset.id)}
              isRenaming={renamingAssetId === asset.id}
              renameValue={renameValue}
              onRenameChange={setRenameValue}
              onRenameSubmit={handleRenameSubmit}
              onRenameCancel={() => setRenamingAssetId(null)}
              layoutMode={layoutMode}
              zoom={zoom}
              itemPadding={itemPadding}
              mediaBorderRadius={mediaBorderRadius}
              hoverAutoplay={hoverAutoplay}
              isBlurred={isBlurred}
              showMediaName={showMediaName}
              selectionMode={selectionMode}
              enableAnimations={enableAnimations}
              enableSharedLayout={enableAnimations && isViewerOpen}
              gallerySettings={gallerySettings}
              onAssetClick={handleAssetClick}
              onMouseDown={handleMouseDown}
              onMouseEnter={handleMouseEnter}
              onContextMenu={handleContextMenu}
          />
      );
  }, [selectedAssets, renamingAssetId, renameValue, layoutMode, zoom, itemPadding,
      mediaBorderRadius, hoverAutoplay, isBlurred, showMediaName, selectionMode,
      enableAnimations, isViewerOpen, handleMouseEnter, handleAssetClick, handleMouseDown, handleContextMenu, gallerySettings, handleRenameSubmit]);

  return (
    <div className="w-full h-full flex flex-col relative px-0">
      <GalleryPerformanceMeter
        layoutMode={layoutMode}
        totalItems={filteredMediaList.length}
        filterType={filters.type}
        animationsEnabled={enableAnimations}
        recordingName={performanceRecording.name}
        recordingRevision={performanceRecording.revision}
      />
      {/* Top Bar */}
      <div 
        className={`gallery-command-bar flex flex-col gap-2 p-2 ${galleryToolbarRounded ? 'gallery-command-bar--rounded' : 'gallery-command-bar--square'} ${toolbarMinimized ? 'is-minimized' : ''}`}
        style={{ 
            width: `${topBarWidth}px`, 
            minWidth: '320px',
            maxWidth: 'calc(100% - 16px)',
            '--gallery-toolbar-radius': `${galleryToolbarRadius}px`
        }}
        onMouseUp={(e) => {
            if (e.currentTarget.style.width) {
                 const newWidth = parseInt(e.currentTarget.style.width);
                 if (newWidth !== topBarWidth) {
                     updateGallerySettings({ topBarWidth: newWidth });
                 }
            }
        }}

        onMouseEnter={() => setToolbarHovered(true)}
        onMouseLeave={() => setToolbarHovered(false)}
      >
        <button
          type="button"
          className="gallery-toolbar-collapse"
          onClick={() => {

            setToolbarAutoMinimized(false);
            setToolbarCollapsed(value => !value);
            if (!toolbarCollapsed) {
              setShowSettings(false);
              setShowSearch(false);
            }
          }}
          title={toolbarCollapsed ? 'Show Gallery Toolbar' : 'Hide Gallery Toolbar'}
          aria-label={toolbarCollapsed ? 'Show Gallery Toolbar' : 'Hide Gallery Toolbar'}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" className={`w-3.5 h-3.5 transition-transform ${toolbarMinimized ? 'rotate-180' : ''}`}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M5 15l7-7 7 7" />
          </svg>
        </button>
        {/* ══ 3-Zone Top Bar ══ */}
        <div className={`gallery-toolbar-content flex flex-wrap md:flex-nowrap items-center justify-center gap-2 w-full min-w-0 ${toolbarCollapsed ? 'hidden' : ''}`}>

          {/* ZONE LEFT: Quick Type Filters + Title */}
          <div className="gallery-toolbar-zone flex flex-wrap items-center justify-center gap-1 p-1 flex-shrink-0 w-full md:w-auto">
            {gallerySettings.galleryTitle !== '__hidden__' && (
              <span className="text-xs font-black text-white tracking-widest mr-1 border-r border-slate-700 pr-2 hidden lg:inline shrink-0">
                {gallerySettings.galleryTitle || 'GALLERY'}
              </span>
            )}
            {[{ id: 'all', label: 'All' }, { id: 'image', label: 'Images' }, { id: 'video', label: 'Videos' }, { id: 'animated', label: 'GIFs' }].map(({ id, label }) => (
              <button
                key={id}
                onClick={() => {
                  const perfName = id === 'image' ? 'images' : id === 'video' ? 'videos' : id === 'animated' ? 'gifs' : 'all';
                  setPerformanceRecording(current => ({ name: perfName, revision: current.revision + 1 }));
                  setFilters(p => ({ ...p, type: id }));
                }}
                className={`gallery-toolbar-action px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider ${filters.type === id ? 'is-active' : ''}`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* ZONE CENTER: Sort / Group / Layout / Search / Privacy */}
          <div className="gallery-toolbar-zone flex flex-wrap items-center gap-1 p-1 flex-1 min-w-0 justify-center">
            <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 px-1 hidden xl:inline shrink-0">Sort</span>
            <select value={sortBy} onChange={e => setSortBy(e.target.value)} className="gallery-toolbar-select text-xs outline-none cursor-pointer px-1 py-0.5 hidden lg:block shrink-0">
              <option value="date_added">Date</option>
              <option value="name">Name</option>
              <option value="size">Size</option>
              <option value="type">Type</option>
              <option value="path">Path</option>
              <option value="album">Album</option>
            </select>
            <button onClick={() => setSortOrder(o => o === 'asc' ? 'desc' : 'asc')} className="gallery-toolbar-action p-1.5">
              {sortOrder === 'asc' ? <SortAscIcon /> : <SortDescIcon />}
            </button>
            <div className="w-px bg-slate-700 mx-1 my-1 h-4 hidden sm:block shrink-0" />
            <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 px-1 hidden xl:inline shrink-0">Group</span>
            <select value={groupMode} onChange={e => setGroupMode(e.target.value)} className="gallery-toolbar-select text-xs outline-none cursor-pointer px-1 py-0.5 hidden lg:block shrink-0">
              <option value="none">None</option>
              <option value="type">Type</option>
              <option value="album">Album</option>
              <option value="folder">Folder</option>
              <option value="tags">Tags</option>
              <option value="date">Date</option>
            </select>
            <div className="w-px bg-slate-700 mx-1 my-1 h-4 hidden sm:block shrink-0" />
            {['masonry', 'grid', 'list'].map(mode => (
              <button
                key={mode}
                onClick={() => {
                  const perfFilter = filters.type === 'image' ? 'images' : filters.type === 'video' ? 'videos' : filters.type === 'animated' ? 'gifs' : 'all';
                  setPerformanceRecording(current => ({ name: `${perfFilter}-${mode}`, revision: current.revision + 1 }));
                  updateGallerySettings({ layoutMode: mode });
                }}
                className={`gallery-toolbar-action p-1.5 shrink-0 ${layoutMode === mode ? 'is-active' : ''}`}
                title={mode === 'masonry' ? 'Masonry' : mode === 'grid' ? 'Grid' : 'List'}
              >
                {mode === 'masonry' ? <MasonryIcon /> : mode === 'grid' ? <GridIcon /> : <ListIcon />}
              </button>
            ))}
            <div className="w-px bg-slate-700 mx-1 my-1 h-4 hidden sm:block shrink-0" />
            <button
              onClick={() => {
                const nextOpen = !showSearch;
                setShowSearch(nextOpen);
                if (nextOpen) {
                  setShowSettings(false);
                  setShowFilterPanel(false);
                }
              }}
              className={`gallery-toolbar-action p-1.5 shrink-0 ${showSearch || filters.keyword ? 'is-active' : ''}`}
              title="Search"
            ><SearchIcon /></button>
            <button
              onClick={() => {
                const nextOpen = !showFilterPanel;
                setShowFilterPanel(nextOpen);
                if (nextOpen) {
                  setShowSearch(false);
                  setShowSettings(false);
                }
              }}
              className={`gallery-toolbar-action p-1.5 shrink-0 ${showFilterPanel || filters.domain || filters.ext || filters.showHidden || (filters.tags && filters.tags.length > 0) ? 'is-active' : ''}`}
              title="Advanced Filters"
              aria-pressed={showFilterPanel}
            ><FilterIcon /></button>
            <div className="w-px bg-slate-700 mx-1 my-1 h-4 hidden sm:block shrink-0" />
            <button onClick={() => updateGallerySettings({ isBlurred: !isBlurred })} className={`gallery-toolbar-action p-1.5 shrink-0 ${isBlurred ? 'is-alert' : ''}`} title="Privacy Blur">
              {isBlurred ? <EyeOffIcon /> : <EyeIcon />}
            </button>
            <button
              onClick={() => {
                const nextOpen = !showSettings;
                setShowSettings(nextOpen);
                if (nextOpen) {
                  setShowSearch(false);
                  setShowFilterPanel(false);
                }
              }}
              className={`gallery-toolbar-action p-1.5 shrink-0 ${showSettings ? 'is-active' : ''}`}
              title="Display Settings"
            ><SettingsIcon /></button>
            {onScan && (
              <>
                <div className="w-px bg-slate-700 mx-1 my-1 h-4 hidden sm:block shrink-0" />
                <button
                  type="button"
                  onClick={onScan}
                  className="gallery-toolbar-action p-1.5 shrink-0"
                  title="Scan Library"
                  aria-label="Scan Library"
                >
                  <ScanIcon />
                </button>
              </>
            )}
          </div>

          {/* ZONE RIGHT: Dynamic collections and saved filter presets */}
          {smartCollections.length > 0 && (
            <div className="gallery-toolbar-zone gallery-smart-collections flex items-center justify-center gap-1 p-1 flex-shrink-0 w-full md:w-auto">
              <div className="flex gap-1 overflow-x-auto hide-scrollbar max-w-full">
                {smartCollections.slice(smartCollectionsOffset, smartCollectionsOffset + SMART_COLLECTIONS_PAGE).map(collection => (
                  <button
                    key={collection.id}
                    onClick={() => setFilters(collection.filter_data)}
                    className={`gallery-smart-collection px-2 py-1 text-[10px] font-bold tracking-wider max-w-[120px] ${filtersEqual(filters, collection.filter_data) ? 'is-active' : ''}`}
                    title={`${collection.name} · ${smartCollectionCounts.get(collection.id) || 0} matching items`}
                  >
                    <span className="gallery-smart-collection__mark">◆</span>
                    <span className="truncate">{collection.name}</span>
                    <span className="gallery-smart-collection__count">{smartCollectionCounts.get(collection.id) || 0}</span>
                  </button>
                ))}
              </div>
              {smartCollections.length > SMART_COLLECTIONS_PAGE && (
                <div className="hidden sm:flex flex-col gap-0.5 ml-0.5">
                  <button onClick={() => setSmartCollectionsOffset(o => Math.max(0, o - SMART_COLLECTIONS_PAGE))} disabled={smartCollectionsOffset === 0} className="gallery-toolbar-action p-0.5 disabled:opacity-30 shrink-0" title="Previous smart collections">
                    <svg viewBox="0 0 24 24" fill="none" className="w-3 h-3" stroke="currentColor" strokeWidth="2.5"><polyline points="18 15 12 9 6 15" /></svg>
                  </button>
                  <button onClick={() => setSmartCollectionsOffset(o => Math.min(Math.max(0, smartCollections.length - SMART_COLLECTIONS_PAGE), o + SMART_COLLECTIONS_PAGE))} disabled={smartCollectionsOffset + SMART_COLLECTIONS_PAGE >= smartCollections.length} className="gallery-toolbar-action p-0.5 disabled:opacity-30 shrink-0" title="Next smart collections">
                    <svg viewBox="0 0 24 24" fill="none" className="w-3 h-3" stroke="currentColor" strokeWidth="2.5"><polyline points="6 9 12 15 18 9" /></svg>
                  </button>
                </div>
              )}
            </div>
          )}
          {savedFilters.length > 0 && (
            <div className="gallery-toolbar-zone flex items-center justify-center gap-1 p-1 flex-shrink-0 w-full md:w-auto">
              <div className="flex gap-1 overflow-x-auto hide-scrollbar max-w-full">
                {savedFilters.slice(savedFiltersOffset, savedFiltersOffset + SAVED_FILTERS_PAGE).map(sf => (
                  <button
                    key={sf.id}
                    onClick={() => setFilters(sf.filter_data)}
                    className="gallery-saved-filter px-2 py-1 text-[10px] font-bold tracking-wider truncate max-w-[60px]"
                    title={sf.name}
                  >
                    {sf.name}
                  </button>
                ))}
              </div>
              {savedFilters.length > SAVED_FILTERS_PAGE && (
                <div className="hidden sm:flex flex-col gap-0.5 ml-0.5">
                  <button onClick={() => setSavedFiltersOffset(o => Math.max(0, o - SAVED_FILTERS_PAGE))} disabled={savedFiltersOffset === 0} className="gallery-toolbar-action p-0.5 disabled:opacity-30 shrink-0">
                    <svg viewBox="0 0 24 24" fill="none" className="w-3 h-3" stroke="currentColor" strokeWidth="2.5"><polyline points="18 15 12 9 6 15" /></svg>
                  </button>
                  <button onClick={() => setSavedFiltersOffset(o => Math.min(savedFilters.length - SAVED_FILTERS_PAGE, o + SAVED_FILTERS_PAGE))} disabled={savedFiltersOffset + SAVED_FILTERS_PAGE >= savedFilters.length} className="gallery-toolbar-action p-0.5 disabled:opacity-30 shrink-0">
                    <svg viewBox="0 0 24 24" fill="none" className="w-3 h-3" stroke="currentColor" strokeWidth="2.5"><polyline points="6 9 12 15 18 9" /></svg>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Secondary search strip */}
        <AnimatePresence initial={false}>
          {showSearch && !toolbarCollapsed && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 420, damping: 34 }}
              className="gallery-search-strip"
            >
              <div className="gallery-search-strip__inner">
                <div className="gallery-search-strip__heading">
                  <SearchIcon />
                  <span>Search library</span>
                </div>
                <input
                  type="text"
                  placeholder="Search media by name..."
                  className="gallery-search-strip__input"
                  value={filters.keyword}
                  onChange={e => setFilters(p => ({ ...p, keyword: e.target.value }))}
                  autoFocus
                />
                {filters.keyword && (
                  <button
                    type="button"
                    className="gallery-search-strip__clear"
                    onClick={() => setFilters(p => ({ ...p, keyword: '' }))}
                  >
                    Clear
                  </button>
                )}
                <button type="button" onClick={() => setShowSearch(false)} className="gallery-toolbar-action gallery-search-strip__close p-1.5" title="Close search">
                  <XIcon />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Secondary display strip */}
        <AnimatePresence initial={false}>
          {showSettings && !toolbarCollapsed && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 420, damping: 34 }}
              className="gallery-display-strip"
            >
              <div className="gallery-display-strip__inner">
                <div className="gallery-display-strip__heading">
                  <span>Display</span>
                  <strong>Layout controls</strong>
                </div>
                <div className="gallery-display-strip__controls">
                  {layoutMode !== 'list' && (
                    <label className="gallery-display-control">
                      <span><b>Columns</b><em>{cols}</em></span>
                      <input type="range" min="1" max="12" value={cols} onChange={e => updateGallerySettings({ cols: Number(e.target.value) })} />
                    </label>
                  )}
                  <label className="gallery-display-control">
                    <span><b>Gap</b><em>{gap}px</em></span>
                    <input type="range" min="0" max="64" step="4" value={gap} onChange={e => updateGallerySettings({ gap: Number(e.target.value) })} />
                  </label>
                  <label className="gallery-display-control">
                    <span><b>Zoom</b><em>{zoom}%</em></span>
                    <input type="range" min="50" max="200" step="5" value={zoom} onChange={e => updateGallerySettings({ zoom: Number(e.target.value) })} />
                  </label>
                  <label className="gallery-display-control">
                    <span><b>Padding</b><em>{itemPadding}px</em></span>
                    <input type="range" min="0" max="32" step="2" value={itemPadding} onChange={e => updateGallerySettings({ itemPadding: Number(e.target.value) })} />
                  </label>
                </div>
                <button type="button" onClick={() => setShowSettings(false)} className="gallery-toolbar-action gallery-display-strip__close p-1.5" title="Close display controls">
                  <XIcon />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Secondary advanced-filter strip */}
        <AnimatePresence initial={false}>
          {showFilterPanel && !toolbarCollapsed && (
            <FilterPanel
              filters={filters}
              setFilters={setFilters}
              onClose={() => setShowFilterPanel(false)}
              mediaList={mediaList}
            />
          )}
        </AnimatePresence>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden pr-2 pb-24 relative" onScrollCapture={handleGalleryScrollCapture}>
        {filteredMediaList.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-slate-500 opacity-50 absolute inset-0 mb-32 z-0">
             <EyeOffIcon />
             <p className="mt-4 font-bold tracking-widest text-sm text-center">NO MEDIA FOUND</p>
          </div>
        ) : (
          <div className="flex-1 min-h-0 relative w-full">
            {groupMode !== 'none' && filteredGroupedMedia ? (
              // Grouped view: Virtuoso renders flat rows (headers + grid-rows)
              // This gives correct grid layout inside each group
              <Virtuoso
                style={{ height: '100%', position: 'absolute', inset: 0 }}
                data={groupedRows}

                components={virtuosoComponents}
                computeItemKey={(index, row) => row.type === 'header' ? `h-${row.label}` : `r-${index}`}
                itemContent={(index, row) => {
                  if (row.type === 'header') {
                    return (
                      <div className="sticky top-0 z-20 py-1" style={{ background: 'var(--t-bg-root, #050505)' }}>
                        <div className="flex items-center gap-3 py-2 px-4 border-y shadow-lg"
                          style={{ background: 'var(--t-bg-elevated, #1e293b)', borderColor: 'var(--t-border, rgba(51,65,85,0.8))' }}>
                          <span className="text-sm font-bold uppercase tracking-wider" style={{ color: 'var(--t-text-primary)' }}>{row.label}</span>
                          <span className="text-xs px-2 py-0.5 rounded-full font-bold bg-indigo-500/20 text-indigo-300">{row.count.toLocaleString()} items</span>
                        </div>
                      </div>
                    );
                  }
                  // Grid row: N items side-by-side
                  const effectiveCols = layoutMode === 'list' ? 1 : Math.max(1, cols);
                  return (
                    <div style={{ display: 'grid', gridTemplateColumns: `repeat(${effectiveCols}, 1fr)`, gap: `${gap}px`, padding: `${gap / 2}px ${gap}px` }}>
                      {row.items.map(item => (
                        <div key={item.id}>{renderItem(item)}</div>
                      ))}
                      {/* Fill empty cells in last row */}
                      {Array.from({ length: effectiveCols - row.items.length }).map((_, i) => (
                        <div key={`empty-${i}`} />
                      ))}
                    </div>
                  );
                }}
              />
            ) : (
              <>
                {layoutMode === 'grid' && (
                    <VirtuosoGrid
                      style={{ height: '100%', position: 'absolute', inset: 0 }}
                      data={filteredMediaList}
                      computeItemKey={(index, item) => item.id}
                      context={{ cols, gap, _tick: selectionMode }}
                      components={gridComponents}
                      itemContent={(index, asset) => renderItem(asset)}
                   />
                )}

                {layoutMode === 'masonry' && (
                    <MasonryVirtualizer 
                       items={filteredMediaList}
                       cols={cols}
                       gap={gap}

                       topInset={GALLERY_TOP_CLEARANCE}
                       renderItem={renderItem}
                    />
                )}
    
                {layoutMode === 'list' && (
                    <div className="absolute inset-0 z-0">
                       <DataGridView 
                          items={filteredMediaList}
                          sortBy={sortBy}
                          sortOrder={sortOrder}
                          onSort={(field, order) => {
                              setSortBy(field);
                              setSortOrder(order);
                          }}
                          selectionMode={selectionMode}
                          renderItem={(asset) => renderItem(asset)}
                       />
                    </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* Bottom Bar Container passed to GlobalStatusBar Portal */}
      {showBottomBar && portalTarget && createPortal(
        <div
          className={`activity-context-strip ${selectionMode || selectedAssets.size > 0 ? 'activity-context-strip--selection' : ''}`}
          onClick={(event) => {
              if (event.target.closest('button, input, select, textarea, a')) return;
              toggleActivityDrawer('summary');
          }}
        >
          {selectionMode || selectedAssets.size > 0 ? (
             <>
             <div className="activity-selection-bar">
                <div className="activity-selection-meta">
                   <div className="activity-selection-state">
                       <span className="activity-selection-state__dot" />
                       <strong>Select mode</strong>
                   </div>
                   <div className="activity-selection-count"><strong>{selectedAssets.size}</strong><span>items</span></div>
                   <div className="activity-selection-total">
                       Total · {formatSize(Array.from(selectedAssets).reduce((acc, id) => {
                           const m = mediaList.find(a => a.id === id);
                           return acc + (m?.size || 0);
                       }, 0))}
                   </div>
                </div>

                <div className="activity-selection-actions">
                    {selectedAssets.size > 0 && (
                        <>
                        <button onClick={() => setShowBulkRename(!showBulkRename)} className="activity-selection-action" title="Bulk Rename"><PencilIcon /></button>
                        <button onClick={() => handleBulkAction('move_folder')} className="activity-selection-action" title="Move to Folder"><FolderOpenIcon /></button>
                        <button onClick={() => handleBulkAction('move_album')} className="activity-selection-action" title="Move to Album"><FolderIcon /></button>
                        <div className="activity-selection-separator" />
                        <button onClick={() => handleBulkAction('fav')} className="activity-selection-action activity-selection-action--favorite" title="Add to Favorites"><HeartIcon /></button>
                        <button onClick={() => handleBulkAction('hide')} className="activity-selection-action" title="Hide Selected"><EyeOffIcon /></button>
                        <button onClick={() => handleBulkAction('delete')} className="activity-selection-action activity-selection-action--danger" title="Delete Selected"><TrashIcon /></button>
                        <div className="activity-selection-separator" />
                        </>
                    )}
                    <button onClick={() => { setSelectedAssets(new Set()); setSelectionMode(false); setShowBulkRename(false); }} className="activity-selection-action activity-selection-action--close" title="Close Select Mode"><XIcon /></button>
                </div>
             </div>
             <AnimatePresence>
                {showBulkRename && selectedAssets.size > 0 && (
                    <motion.div
                        initial={{ y: 14, opacity: 0 }}
                        animate={{ y: 0, opacity: 1 }}
                        exit={{ y: 14, opacity: 0 }}
                        className="activity-selection-popover pointer-events-auto"
                    >
                        <div className="activity-selection-popover__content">
                            <select value={bulkRenameOptions.type} onChange={e => setBulkRenameOptions(o => ({...o, type: e.target.value}))} className="activity-selection-field">
                                <option value="name">Apply to Name</option>
                                <option value="ext">Apply to Extension</option>
                            </select>
                            <input type="text" placeholder="Prefix ($00)" value={bulkRenameOptions.prefix} onChange={e => setBulkRenameOptions(o => ({...o, prefix: e.target.value}))} className="activity-selection-field activity-selection-field--short"/>
                            <input type="text" placeholder="Base Name..." value={bulkRenameOptions.name} onChange={e => setBulkRenameOptions(o => ({...o, name: e.target.value}))} className="activity-selection-field activity-selection-field--wide"/>
                            <input type="text" placeholder="Suffix ($00)" value={bulkRenameOptions.suffix} onChange={e => setBulkRenameOptions(o => ({...o, suffix: e.target.value}))} className="activity-selection-field activity-selection-field--short"/>
                            <button onClick={executeBulkRename} className="activity-selection-apply">Apply</button>
                            <button onClick={() => setShowBulkRename(false)} className="activity-selection-action activity-selection-action--danger" title="Close bulk rename"><XIcon/></button>
                        </div>
                    </motion.div>
                )}
             </AnimatePresence>
             </>
          ) : (
            <>
              <div className="activity-context-primary">
                <span>Displayed: <strong>{filteredMediaList.length}</strong> / {mediaList.length}</span>
                <span>Mode: <strong>{layoutMode}</strong></span>
                {isBlurred && <span className="activity-context-secure"><EyeOffIcon /> Secure</span>}
              </div>
              {!isViewerOpen && (
                <div className="activity-context-secondary">
                  <span>Scale: {zoom}%</span>
                  <span>Pad: {itemPadding}px</span>
                  <span>Gap: {gap}px</span>
                  {layoutMode !== 'list' && <span>Cols: {cols}</span>}
                </div>
              )}
            </>
          )}
        </div>,
        portalTarget
      )}

      <ContextMenu 
          menuState={contextMenu} 
          onClose={() => setContextMenu(null)} 
          onAction={handleContextAction} 
          albums={[...new Set(mediaList.map(a => a.album).filter(Boolean))]}
          allTags={[...new Set(mediaList.flatMap(a => { try { return Array.isArray(a.tags) ? a.tags : JSON.parse(a.tags || '[]'); } catch { return []; } }))]}
      />

      <ActionPromptModal 
          isOpen={actionPrompt !== null} 
          onClose={() => setActionPrompt(null)} 
          config={actionPrompt} 
      />

      <TagCreatorModal 
          isOpen={showTagCreator}
          onClose={() => setShowTagCreator(false)}
          mediaList={mediaList}
          onCreated={() => {
              window.dispatchEvent(new Event('media-needs-refresh'));
              // Re-open tag prompt if we had an active asset
              if (activeAssetForCreation) {
                   // Optional: some delay or logic to refresh options in prompt
              }
          }}
      />

      <CharacterCreator 
          isOpen={showCharCreator}
          onClose={() => setShowCharCreator(false)}
          mediaList={mediaList}
          onCreated={(char) => {
              window.dispatchEvent(new Event('media-needs-refresh'));
              if (activeAssetForCreation && char.id) {
                  fetch(`${API_BASE}/api/characters/${char.id}/media`, {
                      method: 'POST',
                      headers: {'Content-Type': 'application/json'},
                      body: JSON.stringify({ media_ids: [activeAssetForCreation.id] })
                  }).then(() => window.dispatchEvent(new Event('media-needs-refresh')));
              }
          }}
      />
    </div>
  );
};

export default MediaGrid;
