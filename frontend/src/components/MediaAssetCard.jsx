import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { API_BASE } from '../config';
import { getSurfaceLayoutProps } from '../utils/openSurfaceMotion';
import { getMediaPreviewSources, handleMediaPreviewError } from '../utils/mediaPreview';

const buildMediaPlaceholder = (asset) => {
    const ext = (asset.file_name?.split('.').pop() || asset.file_type || 'MEDIA').toUpperCase();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="225" viewBox="0 0 400 225" fill="#0f172a"><rect width="400" height="225" fill="#0f172a"/><path d="M170 80 L250 112.5 L170 145 Z" fill="#4f46e5"/><text x="200" y="180" font-family="sans-serif" font-weight="bold" font-size="20" fill="#94a3b8" text-anchor="middle">${ext} FILE</text></svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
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

const tagIcon = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="media-hover-stat__icon"><path strokeLinecap="round" strokeLinejoin="round" d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" /></svg>;
const usersIcon = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="media-hover-stat__icon"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" /></svg>;
const globeIcon = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="media-hover-stat__icon"><path strokeLinecap="round" strokeLinejoin="round" d="M21 12a9 9 0 01-9 9m9-9a9 9 0 00-9-9m9 9H3m9 9a9 9 0 01-9-9m9 9c1.657 0 3-4.03 3-9s-1.343-9-3-9m0 18c-1.657 0-3-4.03-3-9s1.343-9 3-9m-9 9a9 9 0 019-9" /></svg>;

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

export const MediaAssetCard = React.memo(({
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
    onKeyboardActivate,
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
    const isInlinePlaceholder = thumbnailSrc.startsWith('data:');
    const [loadedSrc, setLoadedSrc] = useState(null);
    const isThumbLoading = !isInlinePlaceholder && loadedSrc !== thumbnailSrc;
    const handleThumbRef = useCallback((node) => {
        if (node && node.complete && node.naturalWidth > 0) {
            setLoadedSrc(thumbnailSrc);
        }
    }, [thumbnailSrc]);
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
            role="button"
            tabIndex={0}
            aria-label={`${selectionMode ? (isSelected ? 'Deselect' : 'Select') : 'Open'} ${asset.file_name || 'media'}`}
            aria-pressed={selectionMode ? isSelected : undefined}
            onAuxClick={(e) => onAssetClick(e, asset)}
            onClick={(e) => onAssetClick(e, asset)}
            onKeyDown={(e) => onKeyboardActivate(e, asset)}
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
            <div
                aria-busy={isThumbLoading && !(isVideo && isHoveredVideo) ? 'true' : undefined}
                data-animations={enableAnimations ? 'true' : 'false'}
                className={`media-thumb-frame overflow-hidden rounded-md bg-slate-900/50 relative flex items-center justify-center z-10 ${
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
                            ref={handleThumbRef}
                            src={thumbnailSrc}
                            data-fallback-src={previewSources.fallback || undefined}
                            data-loading={isThumbLoading ? 'true' : 'false'}
                            alt={asset.file_name}
                            draggable={false}
                            className={`media-thumb-img block w-full object-cover bg-slate-900 ${enableAnimations ? 'transition-[transform,opacity] duration-300' : ''} ${enableAnimations && !selectionMode ? (isVideo ? '' : 'hover:scale-110') : ''} ${isBlurred ? 'blur-[16px] grayscale brightness-50' : ''}`}
                            style={{
                                height: '100%',
                                width: '100%',
                                aspectRatio: layoutMode === 'masonry' ? masonryAspectRatio : 'unset',
                                borderRadius: Math.max(0, mediaBorderRadius - itemPadding) + 'px'
                            }}
                            loading="lazy"
                            decoding="async"
                            onLoad={() => setLoadedSrc(thumbnailSrc)}
                            onError={(e) => {
                                const hadFallback = Boolean(e.currentTarget.dataset.fallbackSrc);
                                handleMediaPreviewError(e, asset, buildMediaPlaceholder);
                                if (!hadFallback) {
                                    setLoadedSrc(thumbnailSrc);
                                }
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
                            {tagIcon}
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
                            {usersIcon}
                            <span className="media-hover-stat__value">
                                {asset.character_count || 0}
                            </span>
                        </div>

                        {asset.source_domain && (
                            <>
                                <div className="media-hover-separator" />
                                <div className="media-hover-stat media-hover-stat--source">
                                    {globeIcon}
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
        prevProps.cardPresentation?.style === nextProps.cardPresentation?.style &&
        prevProps.cardPresentation?.hover === nextProps.cardPresentation?.hover &&
        prevProps.cardSection === nextProps.cardSection &&
        prevProps.asset.file_name === nextProps.asset.file_name &&
        prevProps.asset.id === nextProps.asset.id &&
        prevProps.asset.file_path === nextProps.asset.file_path &&
        prevProps.asset.file_type === nextProps.asset.file_type &&
        prevProps.asset.width === nextProps.asset.width &&
        prevProps.asset.height === nextProps.asset.height &&
        prevProps.asset.duration === nextProps.asset.duration &&
        prevProps.asset.resolution === nextProps.asset.resolution &&
        prevProps.asset.preview_version === nextProps.asset.preview_version &&
        prevProps.asset.thumbnail_version === nextProps.asset.thumbnail_version &&
        prevProps.asset.source_available === nextProps.asset.source_available &&
        prevProps.asset.tags === nextProps.asset.tags &&
        prevProps.asset.characters === nextProps.asset.characters &&
        prevProps.asset.character_count === nextProps.asset.character_count &&
        prevProps.asset.source_domain === nextProps.asset.source_domain &&
        prevProps.onAssetClick === nextProps.onAssetClick &&
        prevProps.onKeyboardActivate === nextProps.onKeyboardActivate &&
        prevProps.onMouseDown === nextProps.onMouseDown &&
        prevProps.onMouseEnter === nextProps.onMouseEnter &&
        prevProps.onContextMenu === nextProps.onContextMenu
    );
});
