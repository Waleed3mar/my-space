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
import SectionCommandBar from './SectionCommandBar';
import DisplayLayoutControls from './DisplayLayoutControls.jsx';
import QuickCardControls from './QuickCardControls.jsx';
import {
    CardStyleIcon,
    CharactersIcon,
    ChevronIcon,
    CloseIcon,
    DisplaySettingsIcon,
    EditIcon,
    FilterIcon,
    GridIcon,
    GroupIcon,
    ListIcon,
    MasonryIcon,
    MediaAllIcon,
    MediaGifIcon,
    MediaImageIcon,
    MediaVideoIcon,
    MetadataIcon,
    SearchIcon,
    TagsIcon,
} from './icons/ToolbarIcons.jsx';
import { confirmActivity, notifyActivity, toggleActivityDrawer } from '../lib/activityCenter';
import { itemMatchesFilters, normalizeFilters } from '../utils/mediaFilters';
import { getOpenSurfaceMode, getSurfaceLayoutProps } from '../utils/openSurfaceMotion';
import { CUSTOM_FIELD_TYPES, createTypedCustomField } from '../utils/customFields';
import { resolveCardPresentation } from '../utils/cardPresentation';
import { getMediaPreviewSources, handleMediaPreviewError } from '../utils/mediaPreview';
const EyeIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-5 h-5" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>;
const EyeOffIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-5 h-5" stroke="currentColor" strokeWidth="2"><path d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19m-6.72-1.07a3 3 0 11-4.24-4.24" /><line x1="1" y1="1" x2="23" y2="23" /></svg>;

const buildMediaPlaceholder = (asset) => {
    const ext = (asset.file_name?.split('.').pop() || asset.file_type || 'MEDIA').toUpperCase();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="225" viewBox="0 0 400 225" fill="#0f172a"><rect width="400" height="225" fill="#0f172a"/><path d="M170 80 L250 112.5 L170 145 Z" fill="#4f46e5"/><text x="200" y="180" font-family="sans-serif" font-weight="bold" font-size="20" fill="#94a3b8" text-anchor="middle">${ext} FILE</text></svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
};
const ScanIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-5 h-5" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M4 7V5a1 1 0 011-1h2M17 4h2a1 1 0 011 1v2M20 17v2a1 1 0 01-1 1h-2M7 20H5a1 1 0 01-1-1v-2M7 12h10M9 9h6M9 15h6" /></svg>;
const TrashIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>;
const HeartIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z"/></svg>;
const FolderIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z"/></svg>;
const FolderOpenIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M5 19a2 2 0 01-2-2V7a2 2 0 012-2h4l2 2h4a2 2 0 012 2v1M5 19h14a2 2 0 002-2v-5a2 2 0 00-2-2H9a2 2 0 00-2 2v5a2 2 0 01-2 2z"/></svg>;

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

let mediaViewerWarmPromise = null;
const prefetchedViewerImages = new Set();
const warmMediaViewer = (asset) => {
    if (!mediaViewerWarmPromise) mediaViewerWarmPromise = import('./MediaModal.jsx').catch(() => null);
    if (!asset || asset.file_type !== 'image' || prefetchedViewerImages.has(asset.id) || typeof Image === 'undefined') return;
    if (Number(asset.size) > 24 * 1024 * 1024) return;
    prefetchedViewerImages.add(asset.id);
    const image = new Image();
    image.decoding = 'async';
    image.src = `${API_BASE}/api/media/${asset.id}/image`;
};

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
    cardPresentation,
    cardSection,
}) => {
    const isList = layoutMode === 'list';
    const isVideo = asset.file_type === 'video' || asset.file_path.match(/\.(mp4|webm|mkv|avi)$/i);
    const masonryAspectRatio = asset.width > 0 && asset.height > 0
        ? `${asset.width} / ${asset.height}`
        : '1 / 1';
    
    const [isHovered, setIsHovered] = useState(false);
    const [isHoveredVideo, setIsHoveredVideo] = useState(false);
    const CardRoot = enableSharedLayout ? motion.div : 'div';
    const PreviewVideo = enableAnimations ? motion.video : 'video';
    const HoverBar = enableAnimations ? motion.div : 'div';
    const HoverPresence = enableAnimations ? AnimatePresence : React.Fragment;
    const cardMotionProps = enableSharedLayout
        ? getSurfaceLayoutProps('morph', 'media', asset.id)
        : {};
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
    const previewSources = getMediaPreviewSources(asset, API_BASE);
    const thumbnailSrc = previewSources.primary || buildMediaPlaceholder(asset);
    const previewVideoSrc = `${API_BASE}/api/preview/${asset.id}${asset.preview_version ? `?v=${encodeURIComponent(asset.preview_version)}` : ''}`;
    const preferredVideoSrc = gallerySettings.hoverQuality === 'full' ? fullVideoSrc : previewVideoSrc;
    const videoSrc = isHoveredVideo ? preferredVideoSrc : null;

    const handleVideoError = () => {
        console.warn(`Hover video unavailable for asset ${asset.id}; keeping the thumbnail visible.`);
        setIsHoveredVideo(false);
    };
    const hoverTimeoutRef = useRef(null);
    const viewerWarmTimeoutRef = useRef(null);

    const handleMouseEnter = (e) => {
        onMouseEnter(e, asset);
        if (selectionMode) return; // Disable hover effects in selection mode
        clearTimeout(viewerWarmTimeoutRef.current);
        viewerWarmTimeoutRef.current = setTimeout(() => warmMediaViewer(asset), 120);
        
        if (hoverAutoplay && isVideo) {
            clearTimeout(hoverTimeoutRef.current);
            hoverTimeoutRef.current = setTimeout(() => {
                setIsHoveredVideo(true);
            }, 1500);
        }
    };

    const handleMouseLeave = () => {
        setIsHovered(false);
        clearTimeout(viewerWarmTimeoutRef.current);
        clearTimeout(hoverTimeoutRef.current);
        setIsHoveredVideo(false);
    };

    useEffect(() => {
        return () => {
            clearTimeout(viewerWarmTimeoutRef.current);
            clearTimeout(hoverTimeoutRef.current);
        };
    }, []);

    return (
        <CardRoot
            key={asset.id}
            data-media-card
            data-card-section={cardSection}
            data-card-style={cardPresentation?.style || 'bordered'}
            data-card-hover={cardPresentation?.hover || 'zoom'}
            data-card-selected={isSelected ? 'true' : 'false'}
            data-card-selection-mode={selectionMode ? 'true' : 'false'}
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
            className={`app-card-presentation bg-slate-800/80 border-2 group relative cursor-pointer ${enableAnimations ? 'transition-[border-color,box-shadow,opacity,transform] duration-200' : ''} ${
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
            }`} style={{
                borderRadius: Math.max(0, mediaBorderRadius - itemPadding) + 'px',
                ...(layoutMode === 'masonry' ? { aspectRatio: masonryAspectRatio } : {}),
            }}>
                
                {/* Video Quality Badge (Top-Right) */}
                <div className="absolute top-1.5 right-1.5 z-20 flex flex-col items-end gap-1 pointer-events-none">
                    {isVideo && (asset.width || asset.resolution) && (
                        (() => {
                           const label = getQualityLabel(asset.width, asset.height);
                           if (!label) return null;
                           return (
                               <div className="media-card-badge px-1.5 py-0.5 rounded-full bg-slate-900/80 border border-white/10 text-[9px] font-black tracking-widest text-white shadow-xl">
                                   {label}
                               </div>
                           );
                        })()
                    )}
                </div>
                
                {/* Video Duration Badge (Top-Left) */}
                {isVideo && asset.duration > 0 && (
                    <div className="media-card-badge absolute top-1.5 left-1.5 z-20 pointer-events-none px-1.5 py-0.5 rounded-full bg-slate-900/80 border border-white/10 text-[9px] font-black text-white shadow-xl uppercase tracking-wider">
                        {formatDuration(asset.duration)}
                    </div>
                )}

                {/* Character Badges (Bottom-Left of Media Area) */}
                {asset.characters && asset.characters.length > 0 && (
                    <div className="absolute bottom-1.5 left-1.5 z-20 flex flex-wrap gap-1 pointer-events-none max-w-[80%]">
                        {asset.characters.map(char => (
                            <div key={char} className="media-card-badge px-1.5 py-0.5 rounded-md bg-pink-600/90 text-[8px] font-black text-white uppercase tracking-tighter shadow-lg border border-pink-400/30">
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
                            preload="none"
                            onError={handleVideoError}
                            className={`block w-full object-cover bg-slate-900 ${!selectionMode ? 'scale-110' : ''} ${isBlurred ? 'blur-[16px] grayscale brightness-50' : ''}`}
                            style={{
                                height: '100%',
                                aspectRatio: layoutMode === 'masonry' ? masonryAspectRatio : 'unset',
                                borderRadius: Math.max(0, mediaBorderRadius - itemPadding) + 'px'
                            }}
                        />
                    ) : (
                        <img
                            key="thumb"
                            src={thumbnailSrc}
                            data-fallback-src={previewSources.fallback || undefined}
                            alt={asset.file_name}
                            draggable={false}
                            className={`block w-full object-cover bg-slate-900 ${enableAnimations ? 'transition-transform duration-300' : ''} ${enableAnimations && !selectionMode ? (isVideo ? '' : 'hover:scale-110') : ''} ${isBlurred ? 'blur-[16px] grayscale brightness-50' : ''}`}
                            style={{
                                height: '100%',
                                width: '100%',
                                aspectRatio: layoutMode === 'masonry' ? masonryAspectRatio : 'unset',
                                borderRadius: Math.max(0, mediaBorderRadius - itemPadding) + 'px'
                            }}
                            loading="lazy"
                            decoding="async"
                            onError={(e) => {
                                handleMediaPreviewError(e, asset, buildMediaPlaceholder);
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
                        className="media-hover-panel"
                    >
                        <div className="media-hover-stat media-hover-stat--tags">
                            <TagIcon className="media-hover-stat__icon" />
                            <span className="media-hover-stat__value">
                                {(() => {
                                    try { 
                                        const tags = Array.isArray(asset.tags) ? asset.tags : JSON.parse(asset.tags || '[]');
                                        return tags.length;
                                    } catch { return 0; }
                                })()}
                            </span>
                        </div>

                        <div className="media-hover-separator" />

                        <div className="media-hover-stat media-hover-stat--characters">
                            <UsersIcon className="media-hover-stat__icon" />
                            <span className="media-hover-stat__value">
                                {asset.character_count || 0}
                            </span>
                        </div>

                        {asset.source_domain && (
                            <>
                                <div className="media-hover-separator" />
                                <div className="media-hover-stat media-hover-stat--source">
                                    <GlobeIcon className="media-hover-stat__icon" />
                                    <span className="media-hover-stat__value media-hover-stat__value--source" title={asset.source_domain}>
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
    <div
        ref={ref}
        style={{
            ...style,
            display: 'grid',
            gridTemplateColumns: `repeat(${context.cols}, minmax(0, 1fr))`,
            gap: `${context.gap}px`,
            paddingTop: context.gap,
            paddingRight: context.gap,
            paddingBottom: style?.paddingBottom ?? context.gap,
            paddingLeft: context.gap,
        }}
        {...props}
    >{children}</div>
));

const GALLERY_TOP_CLEARANCE = 72;
const GalleryTopSpacer = () => <div aria-hidden="true" style={{ height: `${GALLERY_TOP_CLEARANCE}px` }} />;

const GroupedGridList = forwardRef(({ style, children, context, ...props }, ref) => {
    if (context.layoutMode === 'grid') {
        return <div ref={ref} style={{ ...style, display: 'grid', gridTemplateColumns: `repeat(${context.cols}, minmax(0, 1fr))`, gap: `${context.gap}px`, paddingTop: 4, paddingRight: context.gap, paddingBottom: style?.paddingBottom ?? context.gap, paddingLeft: context.gap }} {...props}>{children}</div>;
    }
    return <div ref={ref} style={{...style, display: 'flex', flexDirection: 'column', gap: `${context.gap}px`, paddingTop: 4, paddingRight: context.gap, paddingBottom: style?.paddingBottom ?? context.gap, paddingLeft: context.gap}} {...props}>{children}</div>;
});

const GroupList = forwardRef(({ style, children, context, ...props }, ref) => (
    <div ref={ref} style={{...style, display: 'flex', flexDirection: 'column', gap: `${context.gap}px`, paddingTop: context.gap, paddingRight: context.gap, paddingBottom: style?.paddingBottom ?? context.gap, paddingLeft: context.gap}} {...props}>{children}</div>
));

const ItemWrapper = forwardRef(({ children, ...props }, ref) => <div ref={ref} {...props} style={{ margin: 0 }}>{children}</div>);

const gridComponents = { List: GridList, Item: ItemWrapper, Header: GalleryTopSpacer };

const virtuosoComponents = { Header: GalleryTopSpacer };
// ----------------------------------

const GALLERY_TOOLBAR_STATE_KEY = 'galleryToolbarStateV2';
const DEFAULT_GALLERY_TOOLBAR_STATE = {
  searchOpen: true,
  typeExpanded: false,
  viewExpanded: false,
  centerTool: null,
  viewTool: null,
};

const MEDIA_TYPE_OPTIONS = [
  { id: 'all', label: 'All media', Icon: MediaAllIcon },
  { id: 'image', label: 'Images', Icon: MediaImageIcon },
  { id: 'video', label: 'Videos', Icon: MediaVideoIcon },
  { id: 'animated', label: 'GIFs', Icon: MediaGifIcon },
];

const readGalleryToolbarState = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(GALLERY_TOOLBAR_STATE_KEY) || '{}');
    return { ...DEFAULT_GALLERY_TOOLBAR_STATE, ...saved };
  } catch {
    return DEFAULT_GALLERY_TOOLBAR_STATE;
  }
};

const MediaGrid = ({
  mediaList = [],
  groupedMedia,
  onSelect,
  onScan,
  enableAnimations = true,
  isViewerOpen = false,
  baseQuery = {},
  characterContextId = null,
  pickerMode = false,
  onPickerSelectionChange,
  showTypeFilters = true,
  mediaType = null,
  onMediaTypeChange,
  mediaTypeOptions = MEDIA_TYPE_OPTIONS,
  contentOverride = null,
  externalRequest = null,
}) => {
  const { gallerySettings, updateGallerySettings, galleryUIState, updateGalleryUIState, globalSettings, updateGlobalSettings } = useSettings();
  const { 
    layoutMode, cols, gap, zoom, itemPadding, isBlurred, 
    topBarWidth,
    showMediaName, hoverAutoplay, showBottomBar
  } = gallerySettings;
  
  const [characterUIState, setCharacterUIState] = useState(() => ({
    sortBy: 'date_added',
    sortOrder: 'desc',
    groupMode: 'none',
    filters: normalizeFilters({}),
  }));
  const activeUIState = characterContextId ? characterUIState : galleryUIState;
  const { sortBy, sortOrder, groupMode, filters: uiFilters } = activeUIState;

  useEffect(() => {
    if (!characterContextId) return;
    setCharacterUIState({
      sortBy: 'date_added',
      sortOrder: 'desc',
      groupMode: 'none',
      filters: normalizeFilters({}),
    });
  }, [characterContextId]);

  const updateActiveUIState = useCallback((patch) => {
    if (characterContextId) {
      setCharacterUIState(current => ({ ...current, ...patch }));
      return;
    }
    updateGalleryUIState(patch);
  }, [characterContextId, updateGalleryUIState]);
  
  // Merge UI filters with provided baseQuery (prop overrides UI state)
  const filters = useMemo(() => normalizeFilters({ ...uiFilters, ...baseQuery }), [uiFilters, baseQuery]);
  const toolbarMediaType = mediaType ?? filters.type;
  const toolbarMediaTypeOptions = mediaTypeOptions?.length ? mediaTypeOptions : MEDIA_TYPE_OPTIONS;
  
  const setSortBy = (v) => updateActiveUIState({ sortBy: v });
  const setSortOrder = (v) => updateActiveUIState({ sortOrder: typeof v === 'function' ? v(sortOrder) : v });
  const setGroupMode = (v) => updateActiveUIState({ groupMode: v });
  const setFilters = useCallback((v) => {
      const next = typeof v === 'function' ? v(normalizeFilters(uiFilters)) : v;
      updateActiveUIState({ filters: normalizeFilters(next) });
  }, [uiFilters, updateActiveUIState]);

  const externalRequestHandledRef = useRef(null);

  useEffect(() => {
      if (characterContextId || !externalRequest?.requestId || externalRequestHandledRef.current === externalRequest.requestId) return;
      if (externalRequest.type === 'action') {
          if (externalRequest.actionId === 'add-tag') {
              externalRequestHandledRef.current = externalRequest.requestId;
              setShowTagCreator(true);
              return;
          }
          if (externalRequest.actionId === 'add-album') {
              externalRequestHandledRef.current = externalRequest.requestId;
              setActionPrompt({
                  title: 'Create Album',
                  placeholder: 'Album name...',
                  entityType: 'album',
                  options: [],
                  allowNew: true,
                  initialSelected: [],
                  onSubmit: async (albumName) => {
                      try {
                          const res = await fetch(`${API_BASE}/api/manage/sources/albums`, {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ name: albumName }),
                          });
                          const data = await res.json().catch(() => ({}));
                          if (!res.ok) throw new Error(data.detail || `Album creation failed: HTTP ${res.status}`);
                          notifyActivity({ level: 'success', source: 'Gallery', title: 'Album created', message: albumName });
                          window.dispatchEvent(new Event('media-needs-refresh'));
                      } catch (error) {
                          notifyActivity({ level: 'error', source: 'Gallery', title: 'Album creation failed', message: error.message || 'Could not create album' });
                      }
                  },
              });
              return;
          }
          return;
      }
      if (externalRequest.type !== 'openGallery') return;
      if (externalRequest.mediaId) {
          const media = mediaList.find(item => Number(item.id) === Number(externalRequest.mediaId));
          if (!media) return;
          externalRequestHandledRef.current = externalRequest.requestId;
          onSelect?.(media, mediaList);
          return;
      }
      const value = String(externalRequest.value || '').trim();
      if (!value) {
          externalRequestHandledRef.current = externalRequest.requestId;
          return;
      }
      externalRequestHandledRef.current = externalRequest.requestId;
      setFilters(current => {
           const base = externalRequest.resetFilters ? normalizeFilters({}) : current;
           if (externalRequest.entityType === 'tag') {
               return { ...base, tags: [value], characters: [], album: '', studio: '' };
           }
           if (externalRequest.entityType === 'character') {
               return { ...base, characters: [value], tags: [], album: '', studio: '' };
           }
           if (externalRequest.entityType === 'album') {
               return { ...base, album: value, tags: [], characters: [], studio: '' };
           }
           if (externalRequest.entityType === 'studio') {
               return { ...base, studio: value, album: '', tags: [], characters: [] };
           }
          return current;
      });
  }, [characterContextId, externalRequest, mediaList, onSelect, setFilters]);
  const selectMediaType = (id) => {
      const perfName = id === 'image' ? 'images' : id === 'video' ? 'videos' : id === 'animated' ? 'gifs' : id === 'all' ? 'all' : id;
      setPerformanceRecording(current => ({ name: perfName, revision: current.revision + 1 }));
      if (onMediaTypeChange) {
          onMediaTypeChange(id);
          return;
      }
      setFilters(current => ({ ...current, type: id }));
  };
  
  const [toolbarState, setToolbarState] = useState(readGalleryToolbarState);
  const showSearch = Boolean(toolbarState.searchOpen);
  const showFilterPanel = toolbarState.centerTool === 'filters' || toolbarState.centerTool === 'sort';
  const showGroupTools = toolbarState.centerTool === 'group';
  const showTagTools = toolbarState.centerTool === 'tags';
  const showCharacterTools = toolbarState.centerTool === 'characters';
  const showSettings = toolbarState.viewTool === 'display';
  const showCardControls = toolbarState.viewTool === 'cards';
  const typeToolsExpanded = Boolean(toolbarState.typeExpanded);
  const viewToolsExpanded = Boolean(toolbarState.viewExpanded);
  const patchToolbarState = useCallback((patch) => {
      setToolbarState(current => ({
          ...current,
          ...(typeof patch === 'function' ? patch(current) : patch),
      }));
  }, []);
  const setShowSearch = useCallback((value) => {
      patchToolbarState(current => ({
          searchOpen: typeof value === 'function' ? value(Boolean(current.searchOpen)) : Boolean(value),
      }));
  }, [patchToolbarState]);
  const setShowFilterPanel = useCallback((value) => {
      patchToolbarState(current => {
          const currentlyOpen = current.centerTool === 'filters' || current.centerTool === 'sort';
          const shouldOpen = typeof value === 'function' ? value(currentlyOpen) : Boolean(value);
          return { centerTool: shouldOpen ? 'filters' : currentlyOpen ? null : current.centerTool };
      });
  }, [patchToolbarState]);
  const setShowSettings = useCallback((value) => {
      patchToolbarState(current => {
          const currentlyOpen = current.viewTool === 'display';
          const shouldOpen = typeof value === 'function' ? value(currentlyOpen) : Boolean(value);
          return { viewTool: shouldOpen ? 'display' : currentlyOpen ? null : current.viewTool };
      });
  }, [patchToolbarState]);
  const setShowCardControls = useCallback((value) => {
      patchToolbarState(current => {
          const currentlyOpen = current.viewTool === 'cards';
          const shouldOpen = typeof value === 'function' ? value(currentlyOpen) : Boolean(value);
          return { viewTool: shouldOpen ? 'cards' : currentlyOpen ? null : current.viewTool };
      });
  }, [patchToolbarState]);
  const [toolbarCollapsed, setToolbarCollapsed] = useState(false);

  const [toolbarAutoMinimized, setToolbarAutoMinimized] = useState(false);
  const [toolbarHovered, setToolbarHovered] = useState(false);
  const lastGalleryScrollTopRef = useRef(0);
  const galleryScrollIdleTimerRef = useRef(null);
  const galleryScrollingElementRef = useRef(null);
  const [performanceRecording, setPerformanceRecording] = useState({
    name: `${filters.type === 'image' ? 'images' : filters.type === 'video' ? 'videos' : filters.type === 'animated' ? 'gifs' : 'all'}-${layoutMode}`,
    revision: 0,
  });
  const cardSection = characterContextId ? 'characters' : 'gallery';
  const cardPresentation = resolveCardPresentation(globalSettings, cardSection);
  const roundedUI = globalSettings?.roundedUI || {};
  // Opening a media surface is a global navigation animation. Keep it independent
  // from this grid's local hover/list animation switch (Character embeds disable
  // those local effects for performance but should still morph into the viewer).
  const openSurfaceAnimation = getOpenSurfaceMode(globalSettings);
  const galleryToolbarOverride = roundedUI.overrides?.sectionToolbar || roundedUI.overrides?.galleryToolbar || 'inherit';
  const galleryToolbarRounded = galleryToolbarOverride === 'on' || (galleryToolbarOverride === 'inherit' && roundedUI.enabled);
  const galleryToolbarRadius = Math.max(0, Math.min(32, Number(roundedUI.radius ?? 16) || 0));
  useEffect(() => {
      localStorage.setItem(GALLERY_TOOLBAR_STATE_KEY, JSON.stringify(toolbarState));
  }, [toolbarState]);

  useEffect(() => {
    document.documentElement.classList.add('gallery-is-active');
    return () => {
      document.documentElement.classList.remove('gallery-is-active');
    };
  }, []);
  // Selection States
  const [selectionMode, setSelectionMode] = useState(Boolean(pickerMode));
  const [selectedAssets, setSelectedAssets] = useState(new Set());
  const [lastSelectedIndex, setLastSelectedIndex] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const [dragIntention, setDragIntention] = useState(null);
  const [contextMenu, setContextMenu] = useState(null);
  const [showBulkRename, setShowBulkRename] = useState(false);
  const [bulkRenameOptions, setBulkRenameOptions] = useState({ prefix: '', name: '', suffix: '', type: 'name' });
  const [showBulkMetadata, setShowBulkMetadata] = useState(false);
  const [bulkMetadataDraft, setBulkMetadataDraft] = useState({
      albumMode: 'keep',
      albumName: '',
      studioMode: 'keep',
      studioName: '',
      rating: 'keep',
      favorite: 'keep',
      hidden: 'keep',
      tagsAdd: '',
      tagsRemove: '',
      customFieldMode: 'keep',
      customFieldKey: '',
      customFieldType: 'text',
      customFieldValue: '',
  });
  
  const [renamingAssetId, setRenamingAssetId] = useState(null);
  const [renameValue, setRenameValue] = useState("");
  const [actionPrompt, setActionPrompt] = useState(null);
  
  const [showTagCreator, setShowTagCreator] = useState(false);
  const [showCharCreator, setShowCharCreator] = useState(false);
  const [activeAssetForCreation, setActiveAssetForCreation] = useState(null);
  const [activeCharacterMediaIds, setActiveCharacterMediaIds] = useState([]);

  const selectedAssetObjects = useMemo(
      () => mediaList.filter(asset => selectedAssets.has(asset.id)),
      [mediaList, selectedAssets]
  );

  useEffect(() => {
      if (pickerMode) setSelectionMode(true);
  }, [pickerMode]);

  useEffect(() => {
      onPickerSelectionChange?.(Array.from(selectedAssets));
  }, [selectedAssets, onPickerSelectionChange]);
  const selectedCharacterNames = useMemo(
      () => [...new Set(selectedAssetObjects.flatMap(asset => Array.isArray(asset.characters) ? asset.characters.filter(Boolean) : []))],
      [selectedAssetObjects]
  );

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


  const toolbarHasOpenTray = showFilterPanel
    || showGroupTools
    || showTagTools
    || showCharacterTools
    || showSettings
    || showCardControls;

  useEffect(() => {
    if (toolbarHasOpenTray) setToolbarAutoMinimized(false);
  }, [toolbarHasOpenTray]);

  useEffect(() => {
    lastGalleryScrollTopRef.current = 0;
    setToolbarAutoMinimized(false);
  }, [layoutMode, groupMode, filters.type]);

  useEffect(() => () => {
    if (galleryScrollIdleTimerRef.current) {
      clearTimeout(galleryScrollIdleTimerRef.current);
      galleryScrollIdleTimerRef.current = null;
    }
    const scrollingElement = galleryScrollingElementRef.current;
    if (scrollingElement) {
      delete scrollingElement.dataset.galleryScrolling;
      galleryScrollingElementRef.current = null;
    }
  }, []);

  const handleGalleryScrollCapture = useCallback((event) => {
    const scroller = event.target;
    if (!scroller || typeof scroller.scrollTop !== 'number') return;
    if (scroller.scrollHeight <= scroller.clientHeight + 2) return;

    if (galleryScrollingElementRef.current !== scroller) {
      const previousScroller = galleryScrollingElementRef.current;
      if (previousScroller) delete previousScroller.dataset.galleryScrolling;
      galleryScrollingElementRef.current = scroller;
    }
    scroller.dataset.galleryScrolling = 'true';
    if (galleryScrollIdleTimerRef.current) clearTimeout(galleryScrollIdleTimerRef.current);
    galleryScrollIdleTimerRef.current = setTimeout(() => {
      if (galleryScrollingElementRef.current === scroller) {
        delete scroller.dataset.galleryScrolling;
        galleryScrollingElementRef.current = null;
      }
      galleryScrollIdleTimerRef.current = null;
    }, 120);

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
      !toolbarHasOpenTray
    ) {
      setToolbarAutoMinimized(true);
    }
  }, [toolbarHovered, toolbarCollapsed, toolbarHasOpenTray]);

  const toolbarScrollMinimized = toolbarAutoMinimized && !toolbarHovered && !toolbarHasOpenTray && !toolbarCollapsed;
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
    const items = mediaList.filter(item => itemMatchesFilters(item, filters));
    const direction = sortOrder === 'asc' ? 1 : -1;
    const valueFor = (item) => {
      switch (sortBy) {
        case 'name': return String(item.file_name || '').toLocaleLowerCase();
        case 'size': return Number(item.size || 0);
        case 'type': return String(item.file_type || '').toLocaleLowerCase();
        case 'path': return String(item.file_path || '').toLocaleLowerCase();
        case 'album': return String(item.album || item.album_name || '').toLocaleLowerCase();
        case 'date_added':
        default:
          return String(item.created_at || '');
      }
    };
    return [...items].sort((left, right) => {
      const a = valueFor(left);
      const b = valueFor(right);
      let result = 0;
      if (typeof a === 'number' && typeof b === 'number') result = a - b;
      else result = String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
      if (result === 0) result = Number(left.id || 0) - Number(right.id || 0);
      return result * direction;
    });
  }, [mediaList, filters, sortBy, sortOrder]);

  const quickTagOptions = useMemo(() => {
    const counts = new Map();
    mediaList.forEach(item => {
      let tags = [];
      try {
        tags = Array.isArray(item.tags) ? item.tags : JSON.parse(item.tags || '[]');
      } catch {
        tags = [];
      }
      tags.filter(Boolean).forEach(tag => counts.set(tag, (counts.get(tag) || 0) + 1));
    });
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
      .map(([name, count]) => ({ name, count }));
  }, [mediaList]);

  const quickCharacterOptions = useMemo(() => {
    const counts = new Map();
    mediaList.forEach(item => {
      (Array.isArray(item.characters) ? item.characters : [])
        .filter(Boolean)
        .forEach(name => counts.set(name, (counts.get(name) || 0) + 1));
    });
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
      .map(([name, count]) => ({ name, count }));
  }, [mediaList]);

  const toggleQuickTag = (tag) => {
    setFilters(current => ({
      ...current,
      tags: current.tags.includes(tag)
        ? current.tags.filter(item => item !== tag)
        : [...current.tags, tag],
    }));
  };

  const toggleQuickCharacter = (character) => {
    setFilters(current => ({
      ...current,
      characters: current.characters.includes(character)
        ? current.characters.filter(item => item !== character)
        : [...current.characters, character],
    }));
  };

  const filteredGroupedMedia = useMemo(() => {
     if (groupMode === 'none') return null;
     if (groupedMedia) {
       return groupedMedia.map(g => ({
           label: g.label,
           items: g.items.filter(item => itemMatchesFilters(item, filters)),
       })).filter(g => g.items.length > 0);
     }

     const groups = new Map();
     const groupLabelFor = (item) => {
       switch (groupMode) {
         case 'type':
           return String(item.file_type || 'other').replace(/^./, value => value.toUpperCase());
         case 'album':
           return item.album || item.album_name || 'No Album';
         case 'studio':
           return item.studio || item.studio_name || 'No Studio';
         case 'folder': {
           const normalizedPath = String(item.file_path || '').replace(/\\/g, '/');
           const separator = normalizedPath.lastIndexOf('/');
           return separator > 0 ? normalizedPath.slice(0, separator) : 'Unknown';
         }
         case 'tags': {
           let tags = [];
           try { tags = Array.isArray(item.tags) ? item.tags : JSON.parse(item.tags || '[]'); } catch { tags = []; }
           return tags.length ? tags.map(String).sort((a, b) => a.localeCompare(b)).join(', ') : 'No Tags';
         }
         case 'date':
         case 'date_added': {
           const date = String(item.created_at || '');
           return date.length >= 7 ? date.slice(0, 7) : 'Unknown';
         }
         case 'rating': {
           const rating = Number(item.rating || 0);
           return rating ? `${'★'.repeat(Math.max(0, Math.min(5, Math.floor(rating))))} (${rating})` : 'Unrated';
         }
         default:
           return 'Unknown';
       }
     };

     filteredMediaList.forEach(item => {
       const label = groupLabelFor(item);
       if (!groups.has(label)) groups.set(label, []);
       groups.get(label).push(item);
     });
     return [...groups.entries()].map(([label, items]) => ({ label, items }));
  }, [groupedMedia, groupMode, filters, filteredMediaList]);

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
      
      if (e.button === 1 && !pickerMode) { // Middle click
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
      
      // Open MediaViewer inside the exact list currently visible after filters.
      onSelect(asset, filteredMediaList);
  }, [selectionMode, selectedAssets, lastSelectedIndex, filteredMediaList, onSelect, pickerMode]);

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

  const getContextTargets = useCallback((asset) => {
      if (selectedAssets.size > 1 && selectedAssets.has(asset.id)) return selectedAssetObjects;
      return [asset];
  }, [selectedAssets, selectedAssetObjects]);

  const findCharacterByName = async (charName) => {
      const res = await fetch(`${API_BASE}/api/characters/search?name=${encodeURIComponent(charName)}`);
      const chars = await res.json().catch(() => []);
      if (!res.ok) throw new Error(`Character search failed: HTTP ${res.status}`);
      if (!Array.isArray(chars) || chars.length === 0) return null;
      const normalized = String(charName).trim().toLowerCase();
      return chars.find(char => String(char.name || '').toLowerCase() === normalized) || chars[0];
  };

  const openCharacterLinkPrompt = (assets) => {
      const targets = assets.filter(Boolean);
      const ids = targets.map(asset => asset.id);
      if (!ids.length) return;
      setActionPrompt({
          title: ids.length > 1 ? `Link ${ids.length} Items to Character` : 'Link to Character',
          placeholder: 'Search character name...',
          entityType: 'character',
          allowNew: true,
          initialSelected: [],
          onCreateNew: () => {
              setActionPrompt(null);
              setActiveAssetForCreation(ids.length === 1 ? targets[0] : null);
              setActiveCharacterMediaIds(ids);
              setShowCharCreator(true);
          },
          onSubmit: async (charName) => {
              try {
                  const char = await findCharacterByName(charName);
                  if (!char) throw new Error('Character not found.');
                  const res = await fetch(`${API_BASE}/api/characters/${char.id}/media`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ media_ids: ids })
                  });
                  const data = await res.json().catch(() => ({}));
                  if (!res.ok) throw new Error(data.detail || `Character link failed: HTTP ${res.status}`);
                  notifyActivity({
                      level: 'success',
                      source: 'Gallery',
                      title: 'Character linked',
                      message: `${ids.length} ${ids.length === 1 ? 'item' : 'items'} linked to ${char.name}`,
                  });
                  window.dispatchEvent(new Event('media-needs-refresh'));
              } catch (error) {
                  console.error('Character link failed', error);
                  notifyActivity({ level: 'error', source: 'Gallery', title: 'Character link failed', message: error.message || 'Could not link selected media' });
              }
          }
      });
  };

  const openCharacterUnlinkPrompt = (assets) => {
      const targets = assets.filter(Boolean);
      const linkedNames = [...new Set(targets.flatMap(asset => Array.isArray(asset.characters) ? asset.characters.filter(Boolean) : []))];
      if (!linkedNames.length) return;
      setActionPrompt({
          title: targets.length > 1 ? `Unlink Character from ${targets.length} Items` : 'Unlink Character',
          placeholder: 'Choose linked character...',
          entityType: 'character-choice',
          options: linkedNames,
          allowNew: false,
          initialSelected: [],
          onSubmit: async (charName) => {
              try {
                  const char = await findCharacterByName(charName);
                  if (!char) throw new Error('Character not found.');
                  const normalizedName = String(char.name || '').toLowerCase();
                  const eligible = targets.filter(asset => (
                      Array.isArray(asset.characters)
                      && asset.characters.some(name => String(name).toLowerCase() === normalizedName)
                  ));
                  await Promise.all(eligible.map(async asset => {
                      const res = await fetch(`${API_BASE}/api/characters/${char.id}/media/${asset.id}`, { method: 'DELETE' });
                      const data = await res.json().catch(() => ({}));
                      if (!res.ok) throw new Error(data.detail || `Unlink failed for media ${asset.id}: HTTP ${res.status}`);
                  }));
                  notifyActivity({
                      level: 'success',
                      source: 'Gallery',
                      title: 'Character unlinked',
                      message: `${eligible.length} ${eligible.length === 1 ? 'item' : 'items'} unlinked from ${char.name}`,
                  });
                  window.dispatchEvent(new Event('media-needs-refresh'));
              } catch (error) {
                  console.error('Character unlink failed', error);
                  notifyActivity({ level: 'error', source: 'Gallery', title: 'Character unlink failed', message: error.message || 'Could not unlink selected media' });
              }
          }
      });
  };

  const openBulkTagPrompt = (assets) => {
      const targets = assets.filter(Boolean);
      if (!targets.length) return;
      setActionPrompt({
          title: `Add Tags to ${targets.length} Items`,
          placeholder: 'Search tags...',
          entityType: 'tag',
          multiSelect: true,
          initialSelected: [],
          allowNew: false,
          onSubmit: async (selectedTags) => {
              try {
                  await Promise.all(targets.map(async asset => {
                      let existingTags = [];
                      try { existingTags = Array.isArray(asset.tags) ? asset.tags : JSON.parse(asset.tags || '[]'); } catch { existingTags = []; }
                      const tags = [...new Set([...existingTags, ...selectedTags])];
                      const res = await fetch(`${API_BASE}/api/media/${asset.id}/tags`, {
                          method: 'PUT',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ tags })
                      });
                      if (!res.ok) throw new Error(`Tag update failed for media ${asset.id}: HTTP ${res.status}`);
                  }));
                  notifyActivity({ level: 'success', source: 'Gallery', title: 'Tags updated', message: `${targets.length} items updated` });
                  window.dispatchEvent(new Event('media-needs-refresh'));
              } catch (error) {
                  console.error('Bulk tag update failed', error);
                  notifyActivity({ level: 'error', source: 'Gallery', title: 'Tag update failed', message: error.message || 'Could not update selected media' });
              }
          }
      });
  };

  const openStudioPrompt = async (assets) => {
      const targets = assets.filter(Boolean);
      if (!targets.length) return;

      let options = [...new Set(mediaList.map(item => item.studio).filter(Boolean))];
      try {
          const res = await fetch(`${API_BASE}/api/manage/sources/studios`);
          const data = await res.json().catch(() => []);
          if (res.ok && Array.isArray(data)) {
              options = [...new Set([...options, ...data.map(item => item.name).filter(Boolean)])];
          }
      } catch (error) {
          console.warn('Studio source list unavailable', error);
      }

      const initialStudios = [...new Set(targets.map(item => item.studio).filter(Boolean))];
      setActionPrompt({
          title: targets.length > 1 ? `Set Studio for ${targets.length} Items` : 'Set Studio',
          placeholder: 'Studio name...',
          entityType: 'studio',
          options,
          allowNew: true,
          allowEmpty: true,
          initialSelected: initialStudios.length === 1 ? initialStudios : [],
          onSubmit: async (studioName) => {
              const value = String(studioName || '').trim();
              try {
                  await Promise.all(targets.map(async item => {
                      const res = await fetch(`${API_BASE}/api/media/${item.id}/studio`, {
                          method: 'PUT',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ studio_name: value }),
                      });
                      const data = await res.json().catch(() => ({}));
                      if (!res.ok) throw new Error(data.detail || `Studio update failed for media ${item.id}: HTTP ${res.status}`);
                  }));
                  notifyActivity({
                      level: 'success',
                      source: 'Gallery',
                      title: value ? 'Studio updated' : 'Studio cleared',
                      message: value
                          ? `${targets.length} ${targets.length === 1 ? 'item' : 'items'} assigned to ${value}`
                          : `${targets.length} ${targets.length === 1 ? 'item' : 'items'} cleared`,
                  });
                  window.dispatchEvent(new Event('media-needs-refresh'));
              } catch (error) {
                  console.error('Studio update failed', error);
                  notifyActivity({ level: 'error', source: 'Gallery', title: 'Studio update failed', message: error.message || 'Could not update selected media' });
              }
          },
      });
  };

  const handleContextMenu = useCallback((e, asset) => {
      e.preventDefault();
      e.stopPropagation();
      const targets = getContextTargets(asset);
      setContextMenu({
          x: e.clientX,
          y: e.clientY,
          asset,
          selectionCount: targets.length,
          hasCharacterLinks: targets.some(item => Array.isArray(item.characters) && item.characters.length > 0),
      });
  }, [getContextTargets]);
  
  const handleContextAction = async (action, asset, payload) => {
      setContextMenu(null);
      const targets = getContextTargets(asset);
      const isBulkContext = targets.length > 1;

      if (action === 'prompt_character') {
          openCharacterLinkPrompt(targets);
          return;
      }
      if (action === 'prompt_studio') {
          await openStudioPrompt(targets);
          return;
      }
      if (action === 'prompt_unlink_character') {
          openCharacterUnlinkPrompt(targets);
          return;
      }
      if (isBulkContext && action === 'unlink_character' && characterContextId) {
          try {
              await Promise.all(targets.map(async item => {
                  const res = await fetch(`${API_BASE}/api/characters/${characterContextId}/media/${item.id}`, { method: 'DELETE' });
                  const data = await res.json().catch(() => ({}));
                  if (!res.ok) throw new Error(data.detail || `Unlink failed for media ${item.id}: HTTP ${res.status}`);
              }));
              notifyActivity({ level: 'success', source: 'Gallery', title: 'Character unlinked', message: `${targets.length} items unlinked` });
              window.dispatchEvent(new Event('media-needs-refresh'));
          } catch (error) {
              console.error('Bulk character unlink failed', error);
              notifyActivity({ level: 'error', source: 'Gallery', title: 'Character unlink failed', message: error.message || 'Could not unlink selected media' });
          }
          return;
      }
      if (isBulkContext) {
          if (action === 'bulk_metadata') {
              setShowBulkRename(false);
              setShowBulkMetadata(true);
              return;
          }
          if (action === 'fav' || action === 'hide') {
              await handleBulkAction(action);
              return;
          }
          if (action === 'prompt_album') {
              await handleBulkAction('move_album');
              return;
          }
          if (action === 'prompt_tag') {
              openBulkTagPrompt(targets);
              return;
          }
      }

      // Implementation of Context Actions
      switch(action) {
           case 'view':
               onSelect(asset, filteredMediaList);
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
          case 'prompt_character':
              openCharacterLinkPrompt([asset]);
              break;
          case 'unlink_character': {
              if (!characterContextId) break;
              try {
                  const res = await fetch(`${API_BASE}/api/characters/${characterContextId}/media/${asset.id}`, { method: 'DELETE' });
                  const data = await res.json().catch(() => ({}));
                  if (!res.ok) throw new Error(data.detail || `Unlink failed: HTTP ${res.status}`);
                  window.dispatchEvent(new Event('media-needs-refresh'));
              } catch (e) {
                  console.error('Character unlink failed', e);
                  alert(e.message || 'Failed to unlink media from character');
              }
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

  const executeBulkMetadata = async () => {
      const ids = Array.from(selectedAssets);
      if (!ids.length) return;

      const splitTags = (value) => [...new Set(
          String(value || '')
              .split(/[,\n]/)
              .map(tag => tag.trim())
              .filter(Boolean)
      )];

      const payload = { ids };
      if (bulkMetadataDraft.albumMode === 'set') {
          const albumName = bulkMetadataDraft.albumName.trim();
          if (!albumName) {
              notifyActivity({ level: 'warning', source: 'Gallery', title: 'Album name required', message: 'Enter an album name or choose Clear album.' });
              return;
          }
          payload.album_name = albumName;
      } else if (bulkMetadataDraft.albumMode === 'clear') {
          payload.album_name = '';
      }

      if (bulkMetadataDraft.studioMode === 'set') {
          const studioName = bulkMetadataDraft.studioName.trim();
          if (!studioName) {
              notifyActivity({ level: 'warning', source: 'Gallery', title: 'Studio name required', message: 'Enter a studio name or choose Clear studio.' });
              return;
          }
          payload.studio_name = studioName;
      } else if (bulkMetadataDraft.studioMode === 'clear') {
          payload.studio_name = '';
      }

      if (bulkMetadataDraft.rating !== 'keep') payload.rating = Number(bulkMetadataDraft.rating);
      if (bulkMetadataDraft.favorite !== 'keep') payload.is_favorite = bulkMetadataDraft.favorite === 'true';
      if (bulkMetadataDraft.hidden !== 'keep') payload.is_hidden = bulkMetadataDraft.hidden === 'true';

      const tagsAdd = splitTags(bulkMetadataDraft.tagsAdd);
      const tagsRemove = splitTags(bulkMetadataDraft.tagsRemove);
      if (tagsAdd.length) payload.tags_add = tagsAdd;
      if (tagsRemove.length) payload.tags_remove = tagsRemove;

      const customFieldKey = bulkMetadataDraft.customFieldKey.trim();
      if (bulkMetadataDraft.customFieldMode !== 'keep' && !customFieldKey) {
          notifyActivity({ level: 'warning', source: 'Gallery', title: 'Custom field name required', message: 'Enter the field name before applying the metadata change.' });
          return;
      }
      if (bulkMetadataDraft.customFieldMode === 'set') {
          payload.custom_fields = {
              [customFieldKey]: createTypedCustomField(
                  bulkMetadataDraft.customFieldType,
                  bulkMetadataDraft.customFieldValue
              ),
          };
      } else if (bulkMetadataDraft.customFieldMode === 'remove') {
          payload.custom_fields_remove = [customFieldKey];
      }

      if (Object.keys(payload).length === 1) {
          notifyActivity({ level: 'info', source: 'Gallery', title: 'No metadata changes', message: 'Choose at least one field to update.' });
          return;
      }

      try {
          const res = await fetch(`${API_BASE}/api/media/bulk/metadata`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.detail || `Bulk metadata update failed: HTTP ${res.status}`);

          notifyActivity({
              level: data.missing?.length ? 'warning' : 'success',
              source: 'Gallery',
              title: data.missing?.length ? 'Metadata updated with issues' : 'Metadata updated',
              message: data.missing?.length
                  ? `${data.updated?.length || 0} updated · ${data.missing.length} missing`
                  : `${data.count || ids.length} files updated`,
          });
          setShowBulkMetadata(false);
          window.dispatchEvent(new Event('media-needs-refresh'));
      } catch (error) {
          notifyActivity({ level: 'error', source: 'Gallery', title: 'Metadata update failed', message: error.message || 'Could not update selected media.' });
      }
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
              mediaBorderRadius={cardPresentation.radius}
              hoverAutoplay={hoverAutoplay}
              isBlurred={isBlurred}
              showMediaName={showMediaName}
              selectionMode={selectionMode}
              enableAnimations={enableAnimations}
              enableSharedLayout={openSurfaceAnimation === 'morph'}
              gallerySettings={gallerySettings}
              onAssetClick={handleAssetClick}
              onMouseDown={handleMouseDown}
              onMouseEnter={handleMouseEnter}
              onContextMenu={handleContextMenu}
              cardPresentation={cardPresentation}
              cardSection={cardSection}
            />
      );
  }, [selectedAssets, renamingAssetId, renameValue, layoutMode, zoom, itemPadding,
      hoverAutoplay, isBlurred, showMediaName, selectionMode,
      enableAnimations, openSurfaceAnimation, handleMouseEnter, handleAssetClick, handleMouseDown, handleContextMenu, gallerySettings, handleRenameSubmit, cardPresentation, cardSection]);

  return (
    <div className="w-full h-full flex flex-col relative px-0">
      <GalleryPerformanceMeter
        layoutMode={layoutMode}
        totalItems={filteredMediaList.length}
        filterType={filters.type}
        animationsEnabled={enableAnimations}
        hoverQuality={gallerySettings.hoverQuality || 'webm'}
        columns={cols}
        gap={gap}
        zoom={zoom}
        theme={globalSettings?.theme || 'dark_default'}
        recordingName={performanceRecording.name}
        recordingRevision={performanceRecording.revision}
      />
      {/* Top Bar */}
      <SectionCommandBar
        collapsed={toolbarCollapsed}
        minimized={toolbarMinimized}
        rounded={galleryToolbarRounded}
        radius={galleryToolbarRadius}
        width={topBarWidth}
        hidden={isViewerOpen}
        className="entity-command-bar"
        onMouseUp={(e) => {
            if (e.currentTarget.style.width) {
                 const newWidth = parseInt(e.currentTarget.style.width);
                 if (newWidth !== topBarWidth) updateGallerySettings({ topBarWidth: newWidth });
            }
        }}
        onMouseEnter={() => setToolbarHovered(true)}
        onMouseLeave={() => setToolbarHovered(false)}
        onToggleCollapse={() => {
          setToolbarAutoMinimized(false);
          setToolbarCollapsed(value => !value);
        }}
        collapseTitle={toolbarCollapsed ? 'Show Gallery Toolbar' : 'Hide Gallery Toolbar'}
      >
        <div className={`entity-toolbar ${toolbarCollapsed ? 'hidden' : ''}`}>
          <div className="entity-toolbar__zone entity-toolbar__zone--scope">
            {showTypeFilters && (() => {
              const currentType = toolbarMediaTypeOptions.find(option => option.id === toolbarMediaType) || toolbarMediaTypeOptions[0];
              const CurrentTypeIcon = currentType.Icon;
              return (
                <>
                  <button
                    type="button"
                    className={`entity-toolbar__trigger ${typeToolsExpanded ? 'is-active' : ''}`}
                    onClick={() => patchToolbarState(current => ({
                      typeExpanded: !current.typeExpanded,
                      viewExpanded: false,
                      centerTool: null,
                    }))}
                    title={`${currentType.label} · choose media type`}
                    aria-label={`${currentType.label} · choose media type`}
                    aria-expanded={typeToolsExpanded}
                  >
                    <CurrentTypeIcon />
                    <ChevronIcon className="entity-toolbar__chevron" />
                  </button>
                  <AnimatePresence initial={false}>
                    {typeToolsExpanded && (
                      <motion.div
                        initial={{ opacity: 0, width: 0, x: -6 }}
                        animate={{ opacity: 1, width: 'auto', x: 0 }}
                        exit={{ opacity: 0, width: 0, x: -6 }}
                        transition={{ duration: 0.16 }}
                        className="entity-toolbar__expander"
                      >
                        {toolbarMediaTypeOptions.filter(option => option.id !== toolbarMediaType).map(({ id, label, Icon }) => (
                          <button
                            type="button"
                            key={id}
                            className="gallery-toolbar-action entity-toolbar__icon-button"
                            title={label}
                            aria-label={label}
                            onClick={() => selectMediaType(id)}
                          >
                            <Icon />
                          </button>
                        ))}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </>
              );
            })()}
          </div>

          <div className="entity-toolbar__zone entity-toolbar__zone--work">
            <button
              type="button"
              onClick={() => setShowSearch(value => !value)}
              className={`gallery-toolbar-action entity-toolbar__icon-button ${showSearch || filters.keyword ? 'is-active' : ''}`}
              title="Search"
              aria-label="Search"
              aria-pressed={showSearch}
            >
              <SearchIcon />
            </button>
            <AnimatePresence initial={false}>
              {showSearch && (
                <motion.div
                  initial={{ opacity: 0, scaleX: 0.94 }}
                  animate={{ opacity: 1, scaleX: 1 }}
                  exit={{ opacity: 0, scaleX: 0.94 }}
                  transition={{ duration: 0.16 }}
                  className="entity-toolbar__search"
                >
                  <input
                    type="text"
                    placeholder="Search media by name, path or tag..."
                    value={filters.keyword}
                    onChange={event => setFilters(current => ({ ...current, keyword: event.target.value }))}
                  />
                  {filters.keyword && (
                    <button type="button" onClick={() => setFilters(current => ({ ...current, keyword: '' }))} title="Clear search" aria-label="Clear search">
                      <CloseIcon className="w-3.5 h-3.5" />
                    </button>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
            <div className="entity-toolbar__work-actions">
              <button
                type="button"
                onClick={() => patchToolbarState(current => ({
                  centerTool: (current.centerTool === 'filters' || current.centerTool === 'sort') ? null : 'filters',
                  typeExpanded: false,
                  viewExpanded: false,
                }))}
                className={`gallery-toolbar-action entity-toolbar__icon-button ${showFilterPanel || filters.domain || filters.ext || filters.showHidden || filters.tags.length > 0 || filters.characters.length > 0 || sortBy !== 'date_added' || sortOrder !== 'desc' ? 'is-active' : ''}`}
                title="Filter & sort"
                aria-label="Filter & sort"
                aria-pressed={showFilterPanel}
              >
                <FilterIcon />
              </button>
              <button
                type="button"
                onClick={() => patchToolbarState(current => ({ centerTool: current.centerTool === 'group' ? null : 'group', typeExpanded: false, viewExpanded: false }))}
                className={`gallery-toolbar-action entity-toolbar__icon-button ${showGroupTools || groupMode !== 'none' ? 'is-active' : ''}`}
                title="Group"
                aria-label="Group"
              >
                <GroupIcon />
              </button>
              <button
                type="button"
                onClick={() => patchToolbarState(current => ({ centerTool: current.centerTool === 'tags' ? null : 'tags', typeExpanded: false, viewExpanded: false }))}
                className={`gallery-toolbar-action entity-toolbar__icon-button ${showTagTools || filters.tags.length > 0 ? 'is-active' : ''}`}
                title="Filter by tags"
                aria-label="Filter by tags"
              >
                <TagsIcon />
              </button>
              <button
                type="button"
                onClick={() => patchToolbarState(current => ({ centerTool: current.centerTool === 'characters' ? null : 'characters', typeExpanded: false, viewExpanded: false }))}
                className={`gallery-toolbar-action entity-toolbar__icon-button ${showCharacterTools || filters.characters.length > 0 ? 'is-active' : ''}`}
                title="Filter by characters"
                aria-label="Filter by characters"
              >
                <CharactersIcon />
              </button>
            </div>
          </div>

          <div className="entity-toolbar__zone entity-toolbar__zone--view">
            <button
              type="button"
              className={`entity-toolbar__trigger ${viewToolsExpanded ? 'is-active' : ''}`}
              onClick={() => patchToolbarState(current => ({
                viewExpanded: !current.viewExpanded,
                typeExpanded: false,
                centerTool: null,
              }))}
              title="View tools"
              aria-label="View tools"
              aria-expanded={viewToolsExpanded}
            >
              <DisplaySettingsIcon />
              <ChevronIcon className="entity-toolbar__chevron entity-toolbar__chevron--left" />
            </button>
            <AnimatePresence initial={false}>
              {viewToolsExpanded && (
                <motion.div
                  initial={{ opacity: 0, width: 0, x: 6 }}
                  animate={{ opacity: 1, width: 'auto', x: 0 }}
                  exit={{ opacity: 0, width: 0, x: 6 }}
                  transition={{ duration: 0.16 }}
                  className="entity-toolbar__expander entity-toolbar__expander--view"
                >
                  {['masonry', 'grid', 'list'].map(mode => (
                    <button
                      type="button"
                      key={mode}
                      onClick={() => {
                        const perfFilter = filters.type === 'image' ? 'images' : filters.type === 'video' ? 'videos' : filters.type === 'animated' ? 'gifs' : 'all';
                        setPerformanceRecording(current => ({ name: `${perfFilter}-${mode}`, revision: current.revision + 1 }));
                        updateGallerySettings({ layoutMode: mode });
                      }}
                      className={`gallery-toolbar-action entity-toolbar__icon-button ${layoutMode === mode ? 'is-active' : ''}`}
                      title={mode === 'masonry' ? 'Masonry' : mode === 'grid' ? 'Grid' : 'List'}
                      aria-label={mode === 'masonry' ? 'Masonry' : mode === 'grid' ? 'Grid' : 'List'}
                    >
                      {mode === 'masonry' ? <MasonryIcon /> : mode === 'grid' ? <GridIcon /> : <ListIcon />}
                    </button>
                  ))}
                  <button type="button" onClick={() => updateGallerySettings({ isBlurred: !isBlurred })} className={`gallery-toolbar-action entity-toolbar__icon-button ${isBlurred ? 'is-alert' : ''}`} title="Privacy blur" aria-label="Privacy blur">
                    {isBlurred ? <EyeOffIcon /> : <EyeIcon />}
                  </button>
                  <button type="button" onClick={() => setShowSettings(value => !value)} className={`gallery-toolbar-action entity-toolbar__icon-button ${showSettings ? 'is-active' : ''}`} title="Layout controls" aria-label="Layout controls">
                    <DisplaySettingsIcon />
                  </button>
                  <button type="button" onClick={() => setShowCardControls(value => !value)} className={`gallery-toolbar-action entity-toolbar__icon-button ${showCardControls ? 'is-active' : ''}`} title="Card and motion settings" aria-label="Card and motion settings">
                    <CardStyleIcon />
                  </button>
                  {onScan && (
                    <button type="button" onClick={onScan} className="gallery-toolbar-action entity-toolbar__icon-button" title="Scan Library" aria-label="Scan Library">
                      <ScanIcon />
                    </button>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        <AnimatePresence initial={false}>
          {showGroupTools && !toolbarCollapsed && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="entity-toolbar-tray">
              <div className="entity-toolbar-tray__title"><GroupIcon /><span>Group</span></div>
              {[
                ['none', 'None'], ['type', 'Type'], ['album', 'Album'], ['folder', 'Folder'], ['tags', 'Tags'], ['date', 'Date'],
              ].map(([id, label]) => (
                <button type="button" key={id} onClick={() => setGroupMode(id)} className={`entity-toolbar-chip ${groupMode === id ? 'is-active' : ''}`}>{label}</button>
              ))}
            </motion.div>
          )}
          {showTagTools && !toolbarCollapsed && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="entity-toolbar-tray entity-toolbar-tray--rail">
              <div className="entity-toolbar-tray__title"><TagsIcon /><span>Tags</span></div>
              <div className="entity-toolbar-tray__rail hide-scrollbar">
                {quickTagOptions.length === 0 && <span className="entity-toolbar-tray__empty">No tags yet</span>}
                {quickTagOptions.map(({ name, count }) => (
                  <button type="button" key={name} onClick={() => toggleQuickTag(name)} className={`entity-toolbar-chip ${filters.tags.includes(name) ? 'is-active' : ''}`}>
                    <span>{name}</span><b>{count}</b>
                  </button>
                ))}
              </div>
            </motion.div>
          )}
          {showCharacterTools && !toolbarCollapsed && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="entity-toolbar-tray entity-toolbar-tray--rail">
              <div className="entity-toolbar-tray__title"><CharactersIcon /><span>Characters</span></div>
              <div className="entity-toolbar-tray__rail hide-scrollbar">
                {quickCharacterOptions.length === 0 && <span className="entity-toolbar-tray__empty">No linked characters yet</span>}
                {quickCharacterOptions.map(({ name, count }) => (
                  <button type="button" key={name} onClick={() => toggleQuickCharacter(name)} className={`entity-toolbar-chip ${filters.characters.includes(name) ? 'is-active' : ''}`}>
                    <span>{name}</span><b>{count}</b>
                  </button>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence initial={false}>
          {viewToolsExpanded && showSettings && !toolbarCollapsed && (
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
                <DisplayLayoutControls
                  layoutMode={layoutMode}
                  values={{ cols, gap, zoom, padding: itemPadding }}
                  cardRadius={cardPresentation.radius}
                  cardRadiusInherited={cardPresentation.radiusInherited}
                  onCardRadiusChange={(radius) => updateGlobalSettings({
                    cardPresentation: {
                      ...(globalSettings.cardPresentation || {}),
                      sections: {
                        ...(globalSettings.cardPresentation?.sections || {}),
                        [cardSection]: {
                          ...(globalSettings.cardPresentation?.sections?.[cardSection] || {}),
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
                        [cardSection]: {
                          ...(globalSettings.cardPresentation?.sections?.[cardSection] || {}),
                          radius: 'inherit',
                        },
                      },
                    },
                  })}
                  onChange={(updates) => updateGallerySettings({
                    ...(updates.cols !== undefined ? { cols: updates.cols } : {}),
                    ...(updates.gap !== undefined ? { gap: updates.gap } : {}),
                    ...(updates.zoom !== undefined ? { zoom: updates.zoom } : {}),
                    ...(updates.padding !== undefined ? { itemPadding: updates.padding } : {}),
                  })}
                />
                <button type="button" onClick={() => setShowSettings(false)} className="gallery-toolbar-action gallery-display-strip__close p-1.5" title="Close display controls">
                  <CloseIcon />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Quick card / motion strip */}
        <AnimatePresence initial={false}>
          {viewToolsExpanded && showCardControls && !toolbarCollapsed && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 420, damping: 34 }}
              className="gallery-display-strip quick-card-strip"
            >
              <div className="gallery-display-strip__inner">
                <div className="gallery-display-strip__heading">
                  <span>Quick style</span>
                  <strong>Cards & motion</strong>
                </div>
                <QuickCardControls
                  section={cardSection}
                  globalSettings={globalSettings}
                  updateGlobalSettings={updateGlobalSettings}
                />
                <button type="button" onClick={() => setShowCardControls(false)} className="gallery-toolbar-action gallery-display-strip__close p-1.5" title="Close quick card settings">
                  <CloseIcon />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence initial={false}>
          {showFilterPanel && !toolbarCollapsed && (
            <FilterPanel
              filters={filters}
              setFilters={setFilters}
              sortBy={sortBy}
              setSortBy={setSortBy}
              sortOrder={sortOrder}
              setSortOrder={setSortOrder}
              onClose={() => setShowFilterPanel(false)}
              mediaList={mediaList}
            />
          )}
        </AnimatePresence>
      </SectionCommandBar>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden pr-2 relative" onScrollCapture={handleGalleryScrollCapture}>
        {contentOverride !== null && contentOverride !== undefined ? (
          <div
            className="flex-1 min-h-0 relative w-full"
            style={{ paddingTop: toolbarMinimized ? 0 : `${GALLERY_TOP_CLEARANCE}px` }}
          >
            {contentOverride}
          </div>
        ) : filteredMediaList.length === 0 ? (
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
                       itemPadding={itemPadding}
                       showMediaName={showMediaName}

                       topInset={GALLERY_TOP_CLEARANCE}
                       renderItem={renderItem}
                    />
                )}
    
                {layoutMode === 'list' && (
                    <div
                       className="absolute inset-x-0 bottom-0 z-0"
                       style={{ top: `${toolbarMinimized ? 0 : GALLERY_TOP_CLEARANCE}px` }}
                    >
                       <DataGridView 
                          items={filteredMediaList}
                          sortBy={sortBy}
                          sortOrder={sortOrder}
                          onSort={(field, order) => {
                              setSortBy(field);
                              setSortOrder(order);
                          }}
                          selectionMode={selectionMode}
                          selectedAssetIds={selectedAssets}
                          onAssetClick={handleAssetClick}
                          onAssetMouseDown={handleMouseDown}
                          onAssetMouseEnter={handleMouseEnter}
                          onAssetContextMenu={handleContextMenu}
                       />
                    </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* Bottom Bar Container passed to GlobalStatusBar Portal */}
      {showBottomBar && portalTarget && !pickerMode && createPortal(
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
                        <button onClick={() => { setShowBulkMetadata(value => !value); setShowBulkRename(false); }} className="activity-selection-action" title="Bulk Metadata"><MetadataIcon className="w-4 h-4" /></button>
                        <button onClick={() => { setShowBulkRename(value => !value); setShowBulkMetadata(false); }} className="activity-selection-action" title="Bulk Rename"><EditIcon className="w-4 h-4" /></button>
                        <button onClick={() => handleBulkAction('move_folder')} className="activity-selection-action" title="Move to Folder"><FolderOpenIcon /></button>
                        <button onClick={() => handleBulkAction('move_album')} className="activity-selection-action" title="Move to Album"><FolderIcon /></button>
                        <div className="activity-selection-separator" />
                        <div className="activity-selection-character-control" aria-label="Character relationships">
                            <span className="activity-selection-character-label"><UsersIcon className="w-4 h-4" /><span>Character</span></span>
                            <button onClick={() => openCharacterLinkPrompt(selectedAssetObjects)} className="activity-selection-character-button" title="Link selected to Character" aria-label="Link selected media to a character">+</button>
                            {selectedCharacterNames.length > 0 && (
                                <button onClick={() => openCharacterUnlinkPrompt(selectedAssetObjects)} className="activity-selection-character-button activity-selection-character-button--remove" title="Unlink selected from Character" aria-label="Unlink selected media from a character">−</button>
                            )}
                        </div>
                        <div className="activity-selection-separator" />
                        <button onClick={() => handleBulkAction('fav')} className="activity-selection-action activity-selection-action--favorite" title="Add to Favorites"><HeartIcon /></button>
                        <button onClick={() => handleBulkAction('hide')} className="activity-selection-action" title="Hide Selected"><EyeOffIcon /></button>
                        <button onClick={() => handleBulkAction('delete')} className="activity-selection-action activity-selection-action--danger" title="Delete Selected"><TrashIcon /></button>
                        <div className="activity-selection-separator" />
                        </>
                    )}
                    <button onClick={() => { setSelectedAssets(new Set()); setSelectionMode(false); setShowBulkRename(false); setShowBulkMetadata(false); }} className="activity-selection-action activity-selection-action--close" title="Close Select Mode"><CloseIcon className="w-4 h-4" /></button>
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
                            <button onClick={() => setShowBulkRename(false)} className="activity-selection-action activity-selection-action--danger" title="Close bulk rename"><CloseIcon/></button>
                        </div>
                    </motion.div>
                )}
                {showBulkMetadata && selectedAssets.size > 0 && (
                    <motion.div
                        initial={{ y: 14, opacity: 0 }}
                        animate={{ y: 0, opacity: 1 }}
                        exit={{ y: 14, opacity: 0 }}
                        className="activity-selection-popover activity-selection-popover--metadata pointer-events-auto"
                    >
                        <div className="bulk-metadata-editor">
                            <div className="bulk-metadata-editor__header">
                                <div>
                                    <strong>Edit metadata</strong>
                                    <span>{selectedAssets.size} selected items · only changed fields will be applied</span>
                                </div>
                                <button onClick={() => setShowBulkMetadata(false)} className="activity-selection-action activity-selection-action--danger" title="Close metadata editor"><CloseIcon className="w-4 h-4" /></button>
                            </div>

                            <div className="bulk-metadata-editor__grid">
                                <label className="bulk-metadata-editor__field">
                                    <span>Album</span>
                                    <div className="bulk-metadata-editor__inline">
                                        <select value={bulkMetadataDraft.albumMode} onChange={event => setBulkMetadataDraft(draft => ({ ...draft, albumMode: event.target.value }))} className="activity-selection-field">
                                            <option value="keep">Keep</option>
                                            <option value="set">Set</option>
                                            <option value="clear">Clear</option>
                                        </select>
                                        {bulkMetadataDraft.albumMode === 'set' && (
                                            <input value={bulkMetadataDraft.albumName} onChange={event => setBulkMetadataDraft(draft => ({ ...draft, albumName: event.target.value }))} className="activity-selection-field activity-selection-field--wide" placeholder="Album name..." />
                                        )}
                                    </div>
                                </label>

                                <label className="bulk-metadata-editor__field">
                                    <span>Rating</span>
                                    <select value={bulkMetadataDraft.rating} onChange={event => setBulkMetadataDraft(draft => ({ ...draft, rating: event.target.value }))} className="activity-selection-field">
                                        <option value="keep">Keep</option>
                                        {[0, 1, 2, 3, 4, 5].map(value => <option key={value} value={value}>{value} star{value === 1 ? '' : 's'}</option>)}
                                    </select>
                                </label>

                                <label className="bulk-metadata-editor__field">
                                    <span>Studio</span>
                                    <div className="bulk-metadata-editor__inline">
                                        <select value={bulkMetadataDraft.studioMode} onChange={event => setBulkMetadataDraft(draft => ({ ...draft, studioMode: event.target.value }))} className="activity-selection-field">
                                            <option value="keep">Keep</option>
                                            <option value="set">Set</option>
                                            <option value="clear">Clear</option>
                                        </select>
                                        {bulkMetadataDraft.studioMode === 'set' && (
                                            <input value={bulkMetadataDraft.studioName} onChange={event => setBulkMetadataDraft(draft => ({ ...draft, studioName: event.target.value }))} className="activity-selection-field activity-selection-field--wide" placeholder="Studio name..." />
                                        )}
                                    </div>
                                </label>

                                <label className="bulk-metadata-editor__field">
                                    <span>Favorite</span>
                                    <select value={bulkMetadataDraft.favorite} onChange={event => setBulkMetadataDraft(draft => ({ ...draft, favorite: event.target.value }))} className="activity-selection-field">
                                        <option value="keep">Keep</option>
                                        <option value="true">Favorite</option>
                                        <option value="false">Not favorite</option>
                                    </select>
                                </label>

                                <label className="bulk-metadata-editor__field">
                                    <span>Hidden</span>
                                    <select value={bulkMetadataDraft.hidden} onChange={event => setBulkMetadataDraft(draft => ({ ...draft, hidden: event.target.value }))} className="activity-selection-field">
                                        <option value="keep">Keep</option>
                                        <option value="true">Hidden</option>
                                        <option value="false">Visible</option>
                                    </select>
                                </label>

                                <label className="bulk-metadata-editor__field bulk-metadata-editor__field--wide">
                                    <span>Add tags</span>
                                    <input value={bulkMetadataDraft.tagsAdd} onChange={event => setBulkMetadataDraft(draft => ({ ...draft, tagsAdd: event.target.value }))} className="activity-selection-field" placeholder="tag one, tag two..." />
                                </label>

                                <label className="bulk-metadata-editor__field bulk-metadata-editor__field--wide">
                                    <span>Remove tags</span>
                                    <input value={bulkMetadataDraft.tagsRemove} onChange={event => setBulkMetadataDraft(draft => ({ ...draft, tagsRemove: event.target.value }))} className="activity-selection-field" placeholder="tag one, tag two..." />
                                </label>
                            </div>

                            <div className="bulk-metadata-editor__custom">
                                <span className="bulk-metadata-editor__custom-title">Custom field</span>
                                <select value={bulkMetadataDraft.customFieldMode} onChange={event => setBulkMetadataDraft(draft => ({ ...draft, customFieldMode: event.target.value }))} className="activity-selection-field">
                                    <option value="keep">No change</option>
                                    <option value="set">Set / replace</option>
                                    <option value="remove">Remove</option>
                                </select>
                                {bulkMetadataDraft.customFieldMode !== 'keep' && (
                                    <input value={bulkMetadataDraft.customFieldKey} onChange={event => setBulkMetadataDraft(draft => ({ ...draft, customFieldKey: event.target.value }))} className="activity-selection-field activity-selection-field--wide" placeholder="Field name..." />
                                )}
                                {bulkMetadataDraft.customFieldMode === 'set' && (
                                    <>
                                        <select
                                            value={bulkMetadataDraft.customFieldType}
                                            onChange={event => setBulkMetadataDraft(draft => ({
                                                ...draft,
                                                customFieldType: event.target.value,
                                                customFieldValue: event.target.value === 'boolean' ? 'true' : '',
                                            }))}
                                            className="activity-selection-field"
                                        >
                                            {CUSTOM_FIELD_TYPES.map(type => <option key={type} value={type}>{type}</option>)}
                                        </select>
                                        {bulkMetadataDraft.customFieldType === 'boolean' ? (
                                            <select value={bulkMetadataDraft.customFieldValue} onChange={event => setBulkMetadataDraft(draft => ({ ...draft, customFieldValue: event.target.value }))} className="activity-selection-field">
                                                <option value="true">Yes</option>
                                                <option value="false">No</option>
                                            </select>
                                        ) : (
                                            <input
                                                type={bulkMetadataDraft.customFieldType === 'number' ? 'number' : bulkMetadataDraft.customFieldType === 'date' ? 'date' : bulkMetadataDraft.customFieldType === 'url' ? 'url' : 'text'}
                                                value={bulkMetadataDraft.customFieldValue}
                                                onChange={event => setBulkMetadataDraft(draft => ({ ...draft, customFieldValue: event.target.value }))}
                                                className="activity-selection-field activity-selection-field--wide"
                                                placeholder="Field value..."
                                            />
                                        )}
                                    </>
                                )}
                            </div>

                            <div className="bulk-metadata-editor__footer">
                                <button onClick={executeBulkMetadata} className="activity-selection-apply">Apply metadata</button>
                            </div>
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
          characterContextId={characterContextId}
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
          onClose={() => {
              setShowCharCreator(false);
              setActiveCharacterMediaIds([]);
              setActiveAssetForCreation(null);
          }}
          mediaList={mediaList}
          onCreated={(char) => {
              window.dispatchEvent(new Event('media-needs-refresh'));
              const mediaIds = activeCharacterMediaIds.length
                  ? activeCharacterMediaIds
                  : (activeAssetForCreation ? [activeAssetForCreation.id] : []);
              if (char.id && mediaIds.length) {
                  fetch(`${API_BASE}/api/characters/${char.id}/media`, {
                      method: 'POST',
                      headers: {'Content-Type': 'application/json'},
                      body: JSON.stringify({ media_ids: mediaIds })
                  }).then(() => window.dispatchEvent(new Event('media-needs-refresh')));
              }
              setActiveCharacterMediaIds([]);
              setActiveAssetForCreation(null);
          }}
      />
    </div>
  );
};

export default MediaGrid;
