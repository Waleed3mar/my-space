import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { API_BASE } from '../../config';
import { CANVAS_ITEM_TYPES, collectEntityValues, resolveWidgetMedia } from './homeCanvasModel';
import { ShaderTransitionOverlay } from './ShaderTransitionOverlay';
import {
    buildTransitionMotion,
    getAmbientMotionClass,
    getDirectionForStep,
    getNextIntervalMs,
    getNextMediaIndex,
    getTransitionForStep,
    normalizePresentation,
} from './presentationEngine';

const RESIZE_HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

const customCssToStyle = (value) => {
    const result = {};
    String(value || '').split(';').forEach(declaration => {
        const separator = declaration.indexOf(':');
        if (separator <= 0) return;
        const rawName = declaration.slice(0, separator).trim();
        const rawValue = declaration.slice(separator + 1).trim();
        if (!rawName || !rawValue || /[{}@]/.test(rawName) || /[{}]/.test(rawValue)) return;
        const name = rawName.startsWith('--')
            ? rawName
            : rawName.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
        result[name] = rawValue;
    });
    return result;
};

const textStyleFor = (item, fallbackSize = 13) => {
    const textStyle = item.textStyle || {};
    const responsiveScale = Math.min(1, Math.max(0.2, Number(item.responsiveScale) || 1));
    return {
        color: textStyle.color || '#ffffff',
        fontFamily: textStyle.fontFamily || 'inherit',
        fontSize: `${Math.max(8, (Number(textStyle.fontSize) || fallbackSize) * responsiveScale)}px`,
        fontWeight: Number(textStyle.fontWeight) || 700,
        textAlign: textStyle.textAlign || 'left',
    };
};

function WidgetTitle({ item }) {
    const config = item.titleConfig || {};
    if (config.visible === false || !item.title) return null;
    const style = {
        ...textStyleFor(item, 12),
        textShadow: config.shadow || 'none',
        WebkitTextStroke: `${Math.max(0, Number(config.outlineWidth) || 0)}px ${config.outlineColor || '#000000'}`,
        background: config.backgroundEnabled ? (config.background || 'rgba(0,0,0,.58)') : 'transparent',
        padding: `${Math.max(0, Number(config.paddingY) || 0)}px ${Math.max(0, Number(config.paddingX) || 0)}px`,
        border: `${Math.max(0, Number(config.borderWidth) || 0)}px solid ${config.borderColor || 'transparent'}`,
        borderRadius: `${Math.max(0, Number(config.radius) || 0)}px`,
    };
    return <div className="home-canvas-widget__title" style={style}>{item.title}</div>;
}

function useElementVisibility(ref) {
    const [visible, setVisible] = useState(true);
    useEffect(() => {
        const element = ref.current;
        if (!element || typeof IntersectionObserver === 'undefined') return undefined;
        const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: '120px' });
        observer.observe(element);
        return () => observer.disconnect();
    }, [ref]);
    return visible;
}

function MediaWidget({ item, mediaList, onSelectMedia, onInteractionAction, editMode, enableAnimations }) {
    const widgetSource = item.source;
    const media = useMemo(() => resolveWidgetMedia({ source: widgetSource }, mediaList), [widgetSource, mediaList]);
    const [index, setIndex] = useState(0);
    const [previousIndex, setPreviousIndex] = useState(0);
    const [motionStep, setMotionStep] = useState(0);
    const indexRef = useRef(0);
    const recentIndicesRef = useRef([]);
    const rootRef = useRef(null);
    const visible = useElementVisibility(rootRef);
    const presentation = useMemo(() => normalizePresentation(item.presentation || {}), [item.presentation]);
    const displayMode = presentation.displayMode || 'single';
    const isCyclingPresentation = ['slideshow', 'stack', 'cube'].includes(displayMode) && media.length > 1;
    const mediaIdentity = useMemo(() => media.map(entry => entry.id).join('|'), [media]);

    useEffect(() => {
        indexRef.current = media.length > 0 ? indexRef.current % media.length : 0;
        recentIndicesRef.current = [];
    }, [media.length, mediaIdentity]);

    const advance = useCallback((delta = 1) => {
        if (media.length <= 1) return;
        const current = indexRef.current % media.length;
        const recent = recentIndicesRef.current.length > 0 ? recentIndicesRef.current : [current];
        const next = getNextMediaIndex({
            currentIndex: current,
            count: media.length,
            presentation,
            recentIndices: recent,
            delta,
        });
        if (next === current) return;
        setPreviousIndex(current);
        indexRef.current = next;
        recentIndicesRef.current = [...recent, next].slice(-Math.max(2, media.length));
        setIndex(next);
        setMotionStep(step => step + 1);
    }, [media.length, presentation]);

    useEffect(() => {
        if (!isCyclingPresentation || !presentation.autoPlay || !enableAnimations || !visible) return undefined;
        const timer = window.setTimeout(() => advance(1), getNextIntervalMs(presentation));
        return () => window.clearTimeout(timer);
    }, [advance, enableAnimations, index, isCyclingPresentation, presentation, visible]);

    const safeIndex = media.length > 0 ? index % media.length : 0;
    const current = media[safeIndex] || media[0] || null;
    const previous = media.length > 0 ? (media[previousIndex % media.length] || current) : null;
    const transitionName = useMemo(
        () => enableAnimations ? getTransitionForStep(presentation, motionStep) : 'none',
        [enableAnimations, motionStep, presentation],
    );
    const transitionDirection = useMemo(
        () => getDirectionForStep(presentation, motionStep),
        [motionStep, presentation],
    );
    const transition = useMemo(
        () => buildTransitionMotion(transitionName, transitionDirection),
        [transitionDirection, transitionName],
    );
    const ambientClass = enableAnimations && visible ? getAmbientMotionClass(presentation) : '';
    const ambientStyle = { '--home-ambient-duration': `${presentation.ambient.durationMs}ms` };
    const entityValues = useMemo(
        () => collectEntityValues(media, presentation.entityType || 'tag').slice(0, Math.max(1, Number(presentation.entityLimit) || 20)),
        [media, presentation.entityLimit, presentation.entityType],
    );
    const imageUrl = current
        ? (current.file_type === 'video'
            ? `${API_BASE}/api/thumbnail/${current.id}`
            : `${API_BASE}/api/media/${current.id}/image`)
        : null;
    const mediaStyle = {
        objectFit: item.style?.mediaFit || 'cover',
        objectPosition: item.style?.mediaPosition || 'center',
    };
    const titleConfig = item.titleConfig || {};
    const titlePosition = titleConfig.position || 'overlay-bottom';
    const titleVisibility = titleConfig.visibility || 'always';
    const titleAnimation = titleConfig.animation || 'none';
    const titleClassName = titleConfig.visible === false || !item.title
        ? 'title-hidden'
        : `has-title title-position-${titlePosition} title-visibility-${titleVisibility} title-animation-${titleAnimation} title-direction-${titleConfig.animationDirection === 'rtl' ? 'rtl' : 'ltr'}`;
    const titleVars = {
        '--home-title-slot': `${Math.max(18, Number(titleConfig.slotSize) || 34)}px`,
        '--home-title-side-slot': `${Math.max(42, Number(titleConfig.sideSlotSize) || 112)}px`,
    };

    useEffect(() => {
        if (displayMode !== 'stack' || editMode || presentation.wheelEnabled === false || media.length <= 1) return undefined;
        const node = rootRef.current;
        if (!node) return undefined;
        const handleWheel = (event) => {
            event.preventDefault();
            event.stopPropagation();
            advance(event.deltaY >= 0 ? 1 : -1);
        };
        node.addEventListener('wheel', handleWheel, { passive: false });
        return () => node.removeEventListener('wheel', handleWheel);
    }, [advance, displayMode, editMode, media.length, presentation.wheelEnabled]);

    const activateMedia = (selectedMedia) => {
        if (editMode || !selectedMedia) return;
        const action = item.interaction?.click || 'openViewer';
        if (action === 'none') return;
        if (action === 'openGallery') {
            onInteractionAction?.({ type: 'openGallery', item, media: selectedMedia, mediaList: media });
            return;
        }
        onSelectMedia?.(selectedMedia, media);
    };

    const renderImage = (mediaItem, className = '') => (
        <img
            className={className}
            src={mediaItem.file_type === 'video' ? `${API_BASE}/api/thumbnail/${mediaItem.id}` : `${API_BASE}/api/media/${mediaItem.id}/image`}
            alt={mediaItem.file_name || item.title || 'Media'}
            loading="lazy"
            draggable="false"
            style={mediaStyle}
        />
    );

    if (displayMode === 'entity-list') {
        return (
            <div ref={rootRef} className={`home-canvas-widget home-canvas-widget--entity-list ${titleClassName}`} style={titleVars}>
                <div className="home-canvas-entity-list">
                    {entityValues.map(entity => (
                        <button
                            key={entity.label.toLowerCase()}
                            type="button"
                            disabled={editMode}
                            onClick={() => !editMode && onInteractionAction?.({ type: 'openGallery', item, entity, entityType: presentation.entityType || 'tag', mediaList: media })}
                        >
                            <span>{entity.label}</span><small>{entity.count}</small>
                        </button>
                    ))}
                    {entityValues.length === 0 && <div className="home-canvas-widget__empty"><span>No entities</span></div>}
                </div>
                <WidgetTitle item={item} />
            </div>
        );
    }

    if (displayMode === 'grid') {
        const gridMedia = media.slice(0, Math.max(1, Number(presentation.gridLimit) || 12));
        const gridAnimated = enableAnimations && visible && gridMedia.length > 1;
        return (
            <div ref={rootRef} className={`home-canvas-widget home-canvas-widget--grid ${titleClassName}`} style={titleVars}>
                <div className={`home-canvas-media-grid ${gridAnimated ? 'is-animated' : ''}`}>
                    {gridMedia.map((gridItem, gridIndex) => (
                        <button key={gridItem.id} type="button" disabled={editMode} onClick={() => activateMedia(gridItem)} style={{ '--home-grid-motion-index': gridIndex }}>
                            <img
                                src={gridItem.file_type === 'video' ? `${API_BASE}/api/thumbnail/${gridItem.id}` : `${API_BASE}/api/media/${gridItem.id}/image`}
                                alt={gridItem.file_name || 'Media'}
                                loading="lazy"
                                draggable="false"
                                style={mediaStyle}
                            />
                        </button>
                    ))}
                    {gridMedia.length === 0 && <div className="home-canvas-widget__empty"><span>No media assigned</span></div>}
                </div>
                <WidgetTitle item={item} />
            </div>
        );
    }

    if (displayMode === 'carousel') {
        const carouselMedia = media.length > 0 ? [...media, ...media] : [];
        const shouldAnimate = enableAnimations && visible && presentation.autoPlay !== false && media.length > 1;
        return (
            <div ref={rootRef} className={`home-canvas-widget home-canvas-widget--carousel is-${presentation.carouselDirection} ${titleClassName}`} style={titleVars}>
                <div
                    className={`home-canvas-carousel is-${presentation.carouselDirection} ${shouldAnimate ? 'is-running' : ''}`}
                    style={{ '--home-carousel-duration': `${presentation.carouselDurationMs}ms` }}
                >
                    {carouselMedia.map((carouselItem, carouselIndex) => (
                        <button
                            key={`${carouselItem.id}-${carouselIndex}`}
                            type="button"
                            disabled={editMode}
                            onClick={() => activateMedia(carouselItem)}
                            aria-hidden={carouselIndex >= media.length ? 'true' : undefined}
                            tabIndex={carouselIndex >= media.length ? -1 : undefined}
                        >
                            {renderImage(carouselItem)}
                            {carouselItem.file_type === 'video' && <span className="home-canvas-widget__video-badge">▶</span>}
                        </button>
                    ))}
                    {media.length === 0 && <div className="home-canvas-widget__empty"><span>No media assigned</span></div>}
                </div>
                <WidgetTitle item={item} />
            </div>
        );
    }

    if (displayMode === 'mosaic') {
        const mosaicMedia = media.slice(0, presentation.mosaicLimit);
        return (
            <div ref={rootRef} className={`home-canvas-widget home-canvas-widget--mosaic ${titleClassName}`} style={titleVars}>
                <div className="home-canvas-mosaic">
                    {mosaicMedia.map((mosaicItem, mosaicIndex) => (
                        <button
                            key={mosaicItem.id}
                            type="button"
                            disabled={editMode}
                            onClick={() => activateMedia(mosaicItem)}
                            className={`home-canvas-mosaic__item home-canvas-mosaic__item--${(mosaicIndex % 7) + 1}`}
                        >
                            {renderImage(mosaicItem)}
                            {mosaicItem.file_type === 'video' && <span className="home-canvas-widget__video-badge">▶</span>}
                        </button>
                    ))}
                    {mosaicMedia.length === 0 && <div className="home-canvas-widget__empty"><span>No media assigned</span></div>}
                </div>
                <WidgetTitle item={item} />
            </div>
        );
    }

    if (displayMode === 'cube') {
        const horizontal = ['left', 'right', 'up-left', 'up-right', 'down-left', 'down-right'].includes(transitionDirection);
        const positive = ['right', 'down', 'up-right', 'down-right'].includes(transitionDirection);
        const rotation = positive ? 90 : -90;
        const depth = Math.max(12, (horizontal ? Number(item.width) : Number(item.height)) / 2);
        const outgoingTransform = horizontal
            ? `rotateY(0deg) translateZ(${depth}px)`
            : `rotateX(0deg) translateZ(${depth}px)`;
        const incomingTransform = horizontal
            ? `rotateY(${-rotation}deg) translateZ(${depth}px)`
            : `rotateX(${-rotation}deg) translateZ(${depth}px)`;
        const rotateFrom = horizontal ? { rotateY: 0, z: -depth } : { rotateX: 0, z: -depth };
        const rotateTo = horizontal ? { rotateY: rotation, z: -depth } : { rotateX: rotation, z: -depth };
        return (
            <div ref={rootRef} className={`home-canvas-widget home-canvas-widget--cube ${ambientClass} ${titleClassName}`} style={{ ...ambientStyle, ...titleVars }}>
                <div className="home-canvas-cube-stage" style={{ '--home-cube-depth': `${depth}px` }}>
                    {current ? (
                        enableAnimations && motionStep > 0 && previous ? (
                            <motion.div
                                key={`${motionStep}-${current.id}`}
                                className="home-canvas-cube-rotator"
                                initial={rotateFrom}
                                animate={rotateTo}
                                transition={{ duration: 0.72, ease: [0.22, 1, 0.36, 1] }}
                            >
                                <button type="button" className="home-canvas-cube-face is-outgoing" disabled={editMode} tabIndex={-1} aria-hidden="true" style={{ transform: outgoingTransform }}>
                                    {renderImage(previous)}
                                </button>
                                <button type="button" className="home-canvas-cube-face is-incoming" disabled={editMode} onClick={() => activateMedia(current)} style={{ transform: incomingTransform }}>
                                    {renderImage(current)}
                                    {current.file_type === 'video' && <span className="home-canvas-widget__video-badge">▶</span>}
                                </button>
                            </motion.div>
                        ) : (
                            <button type="button" className="home-canvas-cube-face is-static" disabled={editMode} onClick={() => activateMedia(current)}>
                                {renderImage(current)}
                                {current.file_type === 'video' && <span className="home-canvas-widget__video-badge">▶</span>}
                            </button>
                        )
                    ) : (
                        <div className="home-canvas-widget__empty"><span>No media assigned</span></div>
                    )}
                </div>
                <WidgetTitle item={item} />
                {media.length > 1 && <div className="home-canvas-widget__counter">{safeIndex + 1} / {media.length}</div>}
            </div>
        );
    }

    if (displayMode === 'stack') {
        const stackDepth = Math.min(4, media.length);
        const stackMedia = Array.from({ length: stackDepth }, (_, offset) => media[(safeIndex + offset) % media.length]);
        return (
            <div
                ref={rootRef}
                className={`home-canvas-widget home-canvas-widget--stack ${ambientClass} ${titleClassName}`}
                style={{ ...ambientStyle, ...titleVars }}
            >
                <div className="home-canvas-stack" aria-label="Media stack">
                    {stackMedia.slice(1).reverse().map((stackItem, reverseIndex) => {
                        const depth = stackMedia.length - reverseIndex - 1;
                        return (
                            <div key={`${stackItem.id}-${depth}`} className="home-canvas-stack__card" style={{ '--stack-depth': depth }}>
                                {renderImage(stackItem)}
                            </div>
                        );
                    })}
                    {current && (
                        <AnimatePresence mode="sync" initial={false}>
                            <motion.button
                                key={current.id}
                                type="button"
                                className={`home-canvas-stack__card home-canvas-stack__card--front transition-${transitionName} transition-direction-${transitionDirection}`}
                                disabled={editMode}
                                onClick={() => activateMedia(current)}
                                aria-label={`Open ${current.file_name || item.title || 'media'}`}
                                title={current.file_name || item.title || 'Open media'}
                                initial={transition.initial}
                                animate={transition.animate}
                                exit={transition.exit}
                                transition={transition.transition}
                            >
                                {renderImage(current)}
                                {current.file_type === 'video' && <span className="home-canvas-widget__video-badge">▶</span>}
                            </motion.button>
                        </AnimatePresence>
                    )}
                    {!current && <div className="home-canvas-widget__empty"><span>No media assigned</span></div>}
                </div>
                <ShaderTransitionOverlay effect={transitionName} step={motionStep} enabled={enableAnimations && visible} />
                <WidgetTitle item={item} />
                {media.length > 1 && <div className="home-canvas-widget__counter">{safeIndex + 1} / {media.length}</div>}
                {!editMode && presentation.wheelEnabled !== false && media.length > 1 && <div className="home-canvas-stack__wheel-hint">Wheel to browse</div>}
            </div>
        );
    }

    return (
        <div ref={rootRef} className={`home-canvas-widget ${ambientClass} ${titleClassName}`} style={{ ...ambientStyle, ...titleVars }}>
            {current ? (
                <AnimatePresence mode="sync" initial={false}>
                    <motion.button
                        key={current.id}
                        type="button"
                        className={`home-canvas-widget__media transition-${transitionName} transition-direction-${transitionDirection}`}
                        disabled={editMode}
                        onClick={() => activateMedia(current)}
                        aria-label={`Open ${current.file_name || item.title || 'media'}`}
                        title={current.file_name || item.title || 'Open media'}
                        initial={transition.initial}
                        animate={transition.animate}
                        exit={transition.exit}
                        transition={transition.transition}
                    >
                        <img src={imageUrl} alt={current.file_name || item.title || 'Media'} loading="lazy" draggable="false" style={mediaStyle} />
                        {current.file_type === 'video' && <span className="home-canvas-widget__video-badge">▶</span>}
                    </motion.button>
                </AnimatePresence>
            ) : (
                <div className="home-canvas-widget__empty">
                    <span>Media Widget</span>
                    <small>{editMode ? 'Bind media from the inspector' : 'No media assigned'}</small>
                </div>
            )}
            <ShaderTransitionOverlay effect={transitionName} step={motionStep} enabled={enableAnimations && visible} />
            <WidgetTitle item={item} />
            {media.length > 1 && (
                <div className="home-canvas-widget__counter">{safeIndex + 1} / {media.length}</div>
            )}
        </div>
    );
}

function pointAlongPolyline(points, ratio = 0.5) {
    if (!Array.isArray(points) || points.length === 0) return { x: 0, y: 0 };
    if (points.length === 1) return points[0];
    const lengths = [];
    let total = 0;
    for (let index = 1; index < points.length; index += 1) {
        const length = Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y);
        lengths.push(length);
        total += length;
    }
    if (total <= 0) return points[0];
    let remaining = total * Math.min(1, Math.max(0, Number(ratio) || 0));
    for (let index = 0; index < lengths.length; index += 1) {
        const length = lengths[index];
        if (remaining <= length || index === lengths.length - 1) {
            const start = points[index];
            const end = points[index + 1];
            const local = length > 0 ? remaining / length : 0;
            return {
                x: start.x + ((end.x - start.x) * local),
                y: start.y + ((end.y - start.y) * local),
            };
        }
        remaining -= length;
    }
    return points[points.length - 1];
}

function ConnectorRenderer({ item }) {
    const geometry = item.connectorGeometry;
    if (!geometry) return <div className="home-canvas-connector-missing">Connect two items</div>;
    const stroke = item.style?.borderColor || 'var(--section-home)';
    const strokeWidth = Math.max(1, Number(item.style?.borderWidth) || 2);
    const markerId = `connector-arrow-${String(item.id).replace(/[^a-zA-Z0-9_-]/g, '')}`;
    const arrow = ['none', 'start', 'end', 'both'].includes(item.connector?.arrow) ? item.connector.arrow : 'end';
    const lineStyle = item.connector?.lineStyle || 'solid';
    const localPoints = geometry.points?.length ? geometry.points : [
        { x: geometry.x1, y: geometry.y1 },
        { x: geometry.x2, y: geometry.y2 },
    ];
    const points = localPoints.map(point => `${point.x},${point.y}`).join(' ');
    const dashArray = lineStyle === 'dashed' ? `${Math.max(5, strokeWidth * 4)} ${Math.max(4, strokeWidth * 3)}` : undefined;
    const label = String(item.connector?.label || '').trim();
    const labelPoint = pointAlongPolyline(localPoints, item.connector?.labelPosition ?? 0.5);
    const labelStyle = item.connector?.labelStyle === 'box' ? 'box' : 'gap';
    const labelTextStyle = item.textStyle || {};
    const labelFontSize = Math.max(8, Number(labelTextStyle.fontSize) || 12);
    const labelPaddingX = Math.max(0, Number(item.connector?.labelPaddingX) || 0);
    const labelPaddingY = Math.max(0, Number(item.connector?.labelPaddingY) || 0);
    const labelWidth = Math.max(18, (label.length * labelFontSize * 0.62) + (labelPaddingX * 2));
    const labelHeight = Math.max(18, (labelFontSize * 1.35) + (labelPaddingY * 2));
    const markerStart = arrow === 'start' || arrow === 'both' ? `url(#${markerId})` : undefined;
    const markerEnd = arrow === 'end' || arrow === 'both' ? `url(#${markerId})` : undefined;
    const renderStroke = (extra = {}) => (
        <polyline
            points={points}
            fill="none"
            stroke={stroke}
            strokeWidth={strokeWidth}
            vectorEffect="non-scaling-stroke"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={dashArray}
            markerStart={markerStart}
            markerEnd={markerEnd}
            {...extra}
        />
    );
    return (
        <svg className="home-canvas-connector" viewBox={`0 0 ${Math.max(1, geometry.width)} ${Math.max(1, geometry.height)}`} preserveAspectRatio="none">
            <defs>
                <marker id={markerId} viewBox="0 0 12 12" markerWidth="12" markerHeight="12" refX="9.5" refY="6" orient="auto-start-reverse" markerUnits="userSpaceOnUse" overflow="visible">
                    <path d="M1,1 L11,6 L1,11 Z" fill={stroke} />
                </marker>
            </defs>
            <polyline points={points} fill="none" stroke="transparent" strokeWidth={Math.max(12, strokeWidth + 8)} />
            {lineStyle === 'double' ? (
                <>
                    {renderStroke({ strokeWidth: Math.max(4, strokeWidth * 3), markerStart: undefined, markerEnd: undefined })}
                    <polyline
                        points={points}
                        fill="none"
                        stroke={item.connector?.labelBackground || 'var(--t-bg-root)'}
                        strokeWidth={Math.max(1, strokeWidth)}
                        vectorEffect="non-scaling-stroke"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        markerStart={markerStart}
                        markerEnd={markerEnd}
                    />
                </>
            ) : renderStroke()}
            {label && (
                <g className={`home-canvas-connector__label is-${labelStyle}`} transform={`translate(${labelPoint.x} ${labelPoint.y})`}>
                    <rect
                        x={-labelWidth / 2}
                        y={-labelHeight / 2}
                        width={labelWidth}
                        height={labelHeight}
                        rx={labelStyle === 'box' ? Math.max(0, Number(item.connector?.labelRadius) || 0) : 2}
                        fill={item.connector?.labelBackground || 'var(--t-bg-root)'}
                        stroke={labelStyle === 'box' ? (item.connector?.labelBorderColor || 'var(--ui-stroke)') : 'none'}
                        strokeWidth={labelStyle === 'box' ? Math.max(0, Number(item.connector?.labelBorderWidth) || 0) : 0}
                    />
                    <text
                        x="0"
                        y="0"
                        textAnchor="middle"
                        dominantBaseline="middle"
                        fill={labelTextStyle.color || 'var(--ui-text)'}
                        fontFamily={labelTextStyle.fontFamily || 'inherit'}
                        fontSize={labelFontSize}
                        fontWeight={Number(labelTextStyle.fontWeight) || 700}
                    >{label}</text>
                </g>
            )}
        </svg>
    );
}

function buildFreeformPath(points, width, height, smoothing = 0.35, closed = false) {
    const scaled = (Array.isArray(points) ? points : [])
        .map(point => ({
            x: Math.min(1, Math.max(0, Number(point?.x) || 0)) * Math.max(1, width),
            y: Math.min(1, Math.max(0, Number(point?.y) || 0)) * Math.max(1, height),
        }));
    if (scaled.length === 0) return '';
    if (scaled.length === 1) return `M ${scaled[0].x} ${scaled[0].y}`;
    const tension = Math.min(1, Math.max(0, Number(smoothing) || 0));
    const parts = [`M ${scaled[0].x} ${scaled[0].y}`];
    for (let index = 0; index < scaled.length - 1; index += 1) {
        const p0 = scaled[index - 1] || scaled[index];
        const p1 = scaled[index];
        const p2 = scaled[index + 1];
        const p3 = scaled[index + 2] || p2;
        const cp1 = {
            x: p1.x + ((p2.x - p0.x) / 6) * tension,
            y: p1.y + ((p2.y - p0.y) / 6) * tension,
        };
        const cp2 = {
            x: p2.x - ((p3.x - p1.x) / 6) * tension,
            y: p2.y - ((p3.y - p1.y) / 6) * tension,
        };
        parts.push(`C ${cp1.x} ${cp1.y} ${cp2.x} ${cp2.y} ${p2.x} ${p2.y}`);
    }
    if (closed) parts.push('Z');
    return parts.join(' ');
}

function ShapeRenderer({ item }) {
    const style = item.style || {};
    const stroke = style.borderColor || 'currentColor';
    const strokeWidth = Math.max(1, Number(style.borderWidth) || 1);
    const kind = item.shapeKind || 'rectangle';

    if (kind === 'path') {
        const d = buildFreeformPath(item.pathPoints, item.width, item.height, item.pathSmoothing, item.pathClosed);
        return (
            <svg className="home-canvas-shape-path" viewBox={`0 0 ${Math.max(1, item.width)} ${Math.max(1, item.height)}`} preserveAspectRatio="none">
                <path
                    d={d}
                    fill={item.pathClosed ? (style.background || 'transparent') : 'none'}
                    stroke={stroke}
                    strokeWidth={strokeWidth}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                />
            </svg>
        );
    }

    if (['line', 'arrow', 'divider', 'dashed-line'].includes(kind)) {
        const markerId = `arrow-${String(item.id).replace(/[^a-zA-Z0-9_-]/g, '')}`;
        return (
            <svg className="home-canvas-shape-line" viewBox={`0 0 ${Math.max(1, item.width)} ${Math.max(1, item.height)}`} preserveAspectRatio="none">
                {kind === 'arrow' && (
                    <defs>
                        <marker id={markerId} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto" markerUnits="strokeWidth">
                            <path d="M0,0 L8,4 L0,8 z" fill={stroke} />
                        </marker>
                    </defs>
                )}
                <line
                    x1="2" y1={item.height / 2} x2={Math.max(2, item.width - 2)} y2={item.height / 2}
                    stroke={stroke}
                    strokeWidth={kind === 'divider' ? Math.max(1, strokeWidth / 2) : strokeWidth}
                    strokeDasharray={kind === 'dashed-line' ? `${strokeWidth * 4} ${strokeWidth * 3}` : undefined}
                    markerEnd={kind === 'arrow' ? `url(#${markerId})` : undefined}
                    vectorEffect="non-scaling-stroke"
                />
            </svg>
        );
    }

    const shapeStyle = {
        width: '100%', height: '100%',
        background: kind === 'highlight-box' ? (style.background || 'rgba(250, 204, 21, .14)') : style.background,
        border: `${strokeWidth}px solid ${stroke}`,
        borderRadius: kind === 'circle' ? '50%' : kind === 'square' ? 0 : kind === 'rounded-rectangle' ? Math.max(16, Number(style.radius) || 24) : Number(style.radius) || 0,
    };
    return <div className={`home-canvas-shape home-canvas-shape--${kind}`} style={shapeStyle} />;
}

function TextRenderer({ item }) {
    const style = item.style || {};
    const responsiveScale = Math.min(1, Math.max(0.2, Number(item.responsiveScale) || 1));
    return (
        <div
            className="home-canvas-text"
            style={{
                color: style.color || 'var(--ui-text)',
                fontFamily: style.fontFamily || 'inherit',
                fontSize: `${Math.max(8, (Number(style.fontSize) || 30) * responsiveScale)}px`,
                fontWeight: Number(style.fontWeight) || 700,
                textAlign: style.textAlign || 'left',
            }}
        >
            {item.content || ''}
        </div>
    );
}

function ContainerRenderer({ item }) {
    const titleStyle = textStyleFor(item, 13);
    return (
        <div className="home-canvas-container-inner">
            {item.title && <div className="home-canvas-container-inner__title" style={titleStyle}>{item.title}</div>}
            <div className="home-canvas-container-inner__hint">Frame</div>
        </div>
    );
}

function ShortcutRenderer({ item, editMode, onInteractionAction }) {
    const shortcut = item.shortcut || {};
    const bare = shortcut.frameMode === 'bare';
    const labelStyle = textStyleFor(item, 11);
    return (
        <button
            type="button"
            className={`home-canvas-shortcut ${bare ? 'is-bare' : ''}`}
            disabled={editMode}
            onClick={() => !editMode && onInteractionAction?.({ type: 'shortcut', item, shortcut })}
            title={editMode ? 'Shortcut is disabled while editing' : (shortcut.target || item.name)}
        >
            <span className="home-canvas-shortcut__icon" aria-hidden="true">{shortcut.icon || '↗'}</span>
            {shortcut.showLabel !== false && <span className="home-canvas-shortcut__label" style={labelStyle}>{item.name || 'Shortcut'}</span>}
        </button>
    );
}

function InteractiveRenderer({ item, mediaList, editMode, onInteractionAction }) {
    const [open, setOpen] = useState(false);
    const config = item.interactive || {};
    const customStyle = customCssToStyle(item.customCss);
    const visualStyle = item.style || {};
    const animation = config.animation || 'spring';
    const textStyle = textStyleFor(item, 14);
    const recentMedia = (Array.isArray(mediaList) ? mediaList : []).filter(media => media && !media.is_hidden).slice(0, 4);
    const trigger = () => {
        if (!editMode) setOpen(value => !value);
    };
    const content = (
        <div className={`home-canvas-interactive__content combo-${config.combo || 'quick-actions'}`}>
            {(config.combo === 'quick-actions' || config.combo === 'mixed') && (
                <div className="home-canvas-interactive__actions">
                    {[
                        ['Gallery', 'gallery', '▦'],
                        ['Characters', 'characters', '◉'],
                        ['Creative Suite', 'tools', '✦'],
                    ].map(([label, target, icon]) => (
                        <button key={target} type="button" onClick={(event) => {
                            event.stopPropagation();
                            onInteractionAction?.({ type: 'shortcut', shortcut: { targetKind: 'internal', target } });
                        }}><span>{icon}</span>{label}</button>
                    ))}
                </div>
            )}
            {(config.combo === 'media-strip' || config.combo === 'mixed') && (
                <div className="home-canvas-interactive__media-strip">
                    {recentMedia.map(media => <img key={media.id} src={media.file_type === 'video' ? `${API_BASE}/api/thumbnail/${media.id}` : `${API_BASE}/api/media/${media.id}/image`} alt={media.file_name || 'Media'} loading="lazy" />)}
                    {recentMedia.length === 0 && <small>No media available</small>}
                </div>
            )}
            {config.combo === 'mini-dashboard' && (
                <div className="home-canvas-interactive__mini-dashboard">
                    <strong>{mediaList?.length || 0}</strong><span>Media</span>
                    <strong>{recentMedia.filter(media => media.file_type === 'video').length}</strong><span>Recent videos</span>
                </div>
            )}
        </div>
    );

    const modal = open && config.mode === 'modal' && typeof document !== 'undefined'
        ? createPortal(
            <div className="home-canvas-interactive-modal" onClick={() => setOpen(false)}>
                <div className={`home-canvas-interactive-modal__panel animation-${animation}`} onClick={event => event.stopPropagation()}>
                    <button type="button" className="home-canvas-interactive-modal__close" onClick={() => setOpen(false)} aria-label="Close">×</button>
                    <h3 style={textStyle}>{config.title || item.name || 'Interactive Space'}</h3>
                    {config.description && <p>{config.description}</p>}
                    {content}
                </div>
            </div>,
            document.body,
        )
        : null;

    return (
        <>
            <div
                className={`home-canvas-interactive ${open ? 'is-open' : ''} mode-${config.mode || 'expand'} direction-${config.direction || 'right'} animation-${animation}`}
                style={{
                    '--interactive-scale': config.expandedSize || 1.65,
                    '--interactive-background': customStyle.background || customStyle.backgroundColor || visualStyle.background || 'var(--ui-surface-raised)',
                    '--interactive-border-color': customStyle.borderColor || visualStyle.borderColor || 'var(--ui-stroke)',
                    '--interactive-border-width': customStyle.borderWidth || `${Math.max(0, Number(visualStyle.borderWidth) || 0)}px`,
                    '--interactive-radius': customStyle.borderRadius || `${Math.max(0, Number(visualStyle.radius) || 0)}px`,
                    '--interactive-shadow': customStyle.boxShadow || visualStyle.boxShadow || 'none',
                }}
            >
                <button
                    type="button"
                    className="home-canvas-interactive-trigger"
                    disabled={editMode}
                    onClick={trigger}
                >
                    <span className="home-canvas-interactive-trigger__title" style={textStyle}>{config.title || item.name || 'Interactive Space'}</span>
                    {config.description && <small>{config.description}</small>}
                    <span className="home-canvas-interactive-trigger__hint">{open ? 'Close' : 'Open'} · {config.combo || 'quick-actions'}</span>
                </button>
                {open && config.mode !== 'modal' && content}
            </div>
            {modal}
        </>
    );
}

const ITEM_RENDERERS = Object.freeze({
    [CANVAS_ITEM_TYPES.WIDGET]: MediaWidget,
    [CANVAS_ITEM_TYPES.TEXT]: TextRenderer,
    [CANVAS_ITEM_TYPES.SHAPE]: ShapeRenderer,
    [CANVAS_ITEM_TYPES.CONTAINER]: ContainerRenderer,
    [CANVAS_ITEM_TYPES.CONNECTOR]: ConnectorRenderer,
    [CANVAS_ITEM_TYPES.SHORTCUT]: ShortcutRenderer,
    [CANVAS_ITEM_TYPES.INTERACTIVE]: InteractiveRenderer,
});

export function HomeCanvasItem({
    item,
    mediaList,
    editMode,
    editorTool = 'select',
    connectorMode = false,
    selected,
    enableAnimations,
    onSelectMedia,
    onInteractionAction,
    onSelect,
    onMoveStart,
    onResizeStart,
    onPathPointStart,
    onConnectorStart,
    onContextMenu,
}) {
    const effectivelyHidden = Boolean(item.hidden || item.hiddenByBreakpoint);
    if (effectivelyHidden && !editMode) return null;
    const Renderer = ITEM_RENDERERS[item.type];
    if (!Renderer) return null;
    const style = item.style || {};
    const customStyle = customCssToStyle(item.customCss);
    const locked = Boolean(item.lock?.all);
    const interactiveItem = item.type === CANVAS_ITEM_TYPES.INTERACTIVE;
    const bareShortcut = item.type === CANVAS_ITEM_TYPES.SHORTCUT && item.shortcut?.frameMode === 'bare';
    const lineLikeShape = item.type === CANVAS_ITEM_TYPES.SHAPE
        && ['line', 'arrow', 'divider', 'dashed-line', 'path'].includes(item.shapeKind);

    const connectorGeometry = item.type === CANVAS_ITEM_TYPES.CONNECTOR ? item.connectorGeometry : null;
    const wrapperStyle = {
        left: `${connectorGeometry?.x ?? item.x}px`,
        top: `${connectorGeometry?.y ?? item.y}px`,
        width: `${connectorGeometry?.width ?? item.width}px`,
        height: `${connectorGeometry?.height ?? item.height}px`,
        zIndex: item.z,
        opacity: Math.min(1, Math.max(0.05, Number(style.opacity) || 1)),
        transform: `rotate(${Number(item.rotation) || 0}deg)`,
        background: lineLikeShape || item.type === CANVAS_ITEM_TYPES.CONNECTOR || interactiveItem || bareShortcut ? 'transparent' : style.background,
        borderColor: item.type === CANVAS_ITEM_TYPES.SHAPE || item.type === CANVAS_ITEM_TYPES.CONNECTOR || interactiveItem || bareShortcut ? 'transparent' : style.borderColor,
        borderWidth: item.type === CANVAS_ITEM_TYPES.SHAPE || item.type === CANVAS_ITEM_TYPES.CONNECTOR || interactiveItem || bareShortcut ? 0 : `${Math.max(0, Number(style.borderWidth) || 0)}px`,
        borderRadius: item.type === CANVAS_ITEM_TYPES.SHAPE || item.type === CANVAS_ITEM_TYPES.CONNECTOR ? 0 : `${Math.max(0, Number(style.radius) || 0)}px`,
        overflow: item.type === CANVAS_ITEM_TYPES.CONNECTOR || item.type === CANVAS_ITEM_TYPES.INTERACTIVE || (item.type === CANVAS_ITEM_TYPES.CONTAINER && !item.clip) ? 'visible' : 'hidden',
        padding: lineLikeShape || item.type === CANVAS_ITEM_TYPES.CONNECTOR || interactiveItem || bareShortcut ? 0 : `${Math.max(0, Number(style.padding) || 0)}px`,
        boxShadow: lineLikeShape || item.type === CANVAS_ITEM_TYPES.CONNECTOR || interactiveItem || bareShortcut ? 'none' : (style.boxShadow || 'none'),
        ...customStyle,
    };

    const connectorPointFromEvent = (event, forcedAnchor = null) => {
        const bounds = event.currentTarget.closest?.('.home-canvas-item')?.getBoundingClientRect?.()
            || event.currentTarget.getBoundingClientRect?.();
        if (!bounds) return { anchor: forcedAnchor || 'right', offset: 0.5 };
        const localX = Math.min(bounds.width, Math.max(0, event.clientX - bounds.left));
        const localY = Math.min(bounds.height, Math.max(0, event.clientY - bounds.top));
        let anchor = forcedAnchor;
        if (!anchor) {
            const distances = [
                ['top', localY],
                ['right', bounds.width - localX],
                ['bottom', bounds.height - localY],
                ['left', localX],
            ];
            distances.sort((a, b) => a[1] - b[1]);
            anchor = distances[0][0];
        }
        const axisLength = anchor === 'top' || anchor === 'bottom' ? bounds.width : bounds.height;
        const axisValue = anchor === 'top' || anchor === 'bottom' ? localX : localY;
        const snapped = Math.round(axisValue / 2) * 2;
        return { anchor, offset: axisLength > 0 ? Math.min(1, Math.max(0, snapped / axisLength)) : 0.5 };
    };

    const handlePointerDown = (event) => {
        if (!editMode || editorTool !== 'select') return;
        if (item.type !== CANVAS_ITEM_TYPES.CONNECTOR && event.button === 1) {
            event.preventDefault();
            event.stopPropagation();
            onConnectorStart?.(event, item, connectorPointFromEvent(event));
            return;
        }
        event.stopPropagation();
        onSelect?.(item.id, event);
        if (item.type !== CANVAS_ITEM_TYPES.CONNECTOR && !locked && !item.lock?.position && event.button === 0) onMoveStart?.(event, item);
    };

    return (
        <div
            className={`home-canvas-item home-canvas-item--${item.type} ${bareShortcut ? 'is-bare-shortcut' : ''} ${selected ? 'is-selected' : ''} ${locked ? 'is-locked' : ''} ${effectivelyHidden ? 'is-hidden-item' : ''}`}
            style={wrapperStyle}
            data-item-id={item.id}
            onPointerDown={handlePointerDown}
            onContextMenu={(event) => onContextMenu?.(event, item)}
        >
            <Renderer
                item={item}
                mediaList={mediaList}
                editMode={editMode}
                enableAnimations={enableAnimations}
                onSelectMedia={onSelectMedia}
                onInteractionAction={onInteractionAction}
            />
            {item.type === CANVAS_ITEM_TYPES.SHAPE && item.label && (
                <span className="home-canvas-shape__label" style={textStyleFor(item, 13)}>{item.label}</span>
            )}
            {editMode && selected && item.type !== CANVAS_ITEM_TYPES.CONNECTOR && (
                <>
                    <span className="home-canvas-anchor home-canvas-anchor--top" />
                    <span className="home-canvas-anchor home-canvas-anchor--right" />
                    <span className="home-canvas-anchor home-canvas-anchor--bottom" />
                    <span className="home-canvas-anchor home-canvas-anchor--left" />
                </>
            )}
            {editMode && editorTool === 'select' && connectorMode && item.type !== CANVAS_ITEM_TYPES.CONNECTOR && (
                <div className="home-canvas-connector-edges" aria-label="Connector points">
                    {['top', 'right', 'bottom', 'left'].map(anchor => (
                        <button
                            key={`${item.id}-${anchor}-connector-edge`}
                            type="button"
                            className={`home-canvas-connector-edge home-canvas-connector-edge--${anchor}`}
                            aria-label={`Connect from ${anchor} edge`}
                            onPointerDown={(event) => {
                                if (event.button !== 0) return;
                                event.preventDefault();
                                event.stopPropagation();
                                onConnectorStart?.(event, item, connectorPointFromEvent(event, anchor));
                            }}
                        />
                    ))}
                </div>
            )}
            {editMode && selected && item.type !== CANVAS_ITEM_TYPES.CONNECTOR && !locked && !item.lock?.resize && RESIZE_HANDLES.map(direction => (
                <button
                    key={direction}
                    type="button"
                    aria-label={`Resize ${direction}`}
                    className={`home-canvas-resize-handle home-canvas-resize-handle--${direction}`}
                    onPointerDown={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        onResizeStart?.(event, item, direction);
                    }}
                />
            ))}
            {editMode && selected && item.type === CANVAS_ITEM_TYPES.SHAPE && item.shapeKind === 'path' && !locked && !item.lock?.position && (
                <div className="home-canvas-path-points" aria-label="Path points">
                    {(item.pathPoints || []).map((point, index) => (
                        <button
                            key={`${item.id}-point-${index}`}
                            type="button"
                            className="home-canvas-path-point"
                            style={{ left: `${Math.min(1, Math.max(0, Number(point.x) || 0)) * 100}%`, top: `${Math.min(1, Math.max(0, Number(point.y) || 0)) * 100}%` }}
                            aria-label={`Path point ${index + 1}`}
                            onPointerDown={(event) => {
                                event.preventDefault();
                                event.stopPropagation();
                                onPathPointStart?.(event, item, index);
                            }}
                        />
                    ))}
                </div>
            )}
            {editMode && locked && <span className="home-canvas-lock-badge">Locked</span>}
            {editMode && effectivelyHidden && <span className="home-canvas-hidden-badge">Hidden</span>}
        </div>
    );
}
