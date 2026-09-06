import React, { useEffect, useState, useRef } from 'react';
import { API_BASE } from '../config';
import '@vidstack/react/player/styles/default/theme.css';
import '@vidstack/react/player/styles/default/layouts/video.css';
import { MediaPlayer, MediaProvider, Track } from '@vidstack/react';
import { defaultLayoutIcons, DefaultVideoLayout } from '@vidstack/react/player/layouts/default';
import './MediaViewerChrome.css';

const TrashIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-3.5 h-3.5" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>;
const PlusIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" /></svg>;
const ListIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-3.5 h-3.5" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 10h16M4 14h16M4 18h16"/></svg>;
const GridIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-3.5 h-3.5" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>;
const ChevronLeftIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2.4"><path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7"/></svg>;
const ChevronRightIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2.4"><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7"/></svg>;
const InfoIcon = () => <span className="flex h-5 w-5 items-center justify-center rounded-full border border-current text-[11px] font-black leading-none">i</span>;
const ExpandIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M8 3H5a2 2 0 00-2 2v3m18 0V5a2 2 0 00-2-2h-3m0 18h3a2 2 0 002-2v-3M3 16v3a2 2 0 002 2h3"/></svg>;
const FullWidthIcon = () => <span className="font-mono text-[12px] font-black tracking-[-0.12em]">&lt;&gt;</span>;

const formatVttTimestamp = (seconds) => {
    const safe = Math.max(0, Number(seconds) || 0);
    const hours = Math.floor(safe / 3600);
    const minutes = Math.floor((safe % 3600) / 60);
    const secs = Math.floor(safe % 60);
    const millis = Math.floor((safe - Math.floor(safe)) * 1000);
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
};

export function VideoPlayerWithMarkers({ media, srcUrl, viewMode = 'fit', onPrev, onNext, infoOpen = true, onToggleInfo, onToggleExpand, fullWidth = false, onToggleFullWidth }) {
    const [markers, setMarkers] = useState([]);
    const [newMarkerName, setNewMarkerName] = useState("");
    const [currentTime, setCurrentTime] = useState(0);
    const [playbackError, setPlaybackError] = useState(false);
    const [markerView, setMarkerView] = useState('list'); // 'list' | 'grid'
    const [viewerChromeVisible, setViewerChromeVisible] = useState(true);
    const chromeHideTimerRef = useRef(null);
    
    // Range Marker States
    const [markerType, setMarkerType] = useState('point');
    const [rangeStart, setRangeStart] = useState(null);
    const [rangeEnd, setRangeEnd] = useState(null);

    // ref to the <media-player> DOM element — use `.el` to get the root HTML element
    const playerRef = useRef(null);

    const isExpanded = viewMode === 'expand';

    const revealViewerChrome = () => {
        if (chromeHideTimerRef.current) window.clearTimeout(chromeHideTimerRef.current);
        setViewerChromeVisible(true);
        chromeHideTimerRef.current = window.setTimeout(() => setViewerChromeVisible(false), 1800);
    };

    useEffect(() => {
        revealViewerChrome();
        return () => {
            if (chromeHideTimerRef.current) window.clearTimeout(chromeHideTimerRef.current);
        };
        // Reset viewer chrome only when switching media.
    }, [media.id]);

    useEffect(() => {
        setPlaybackError(false);
        const controller = new AbortController();
        fetch(`${API_BASE}/api/media/${media.id}/markers`, { signal: controller.signal })
            .then(res => {
                if (!res.ok) throw new Error(`Marker request failed: HTTP ${res.status}`);
                return res.json();
            })
            .then(data => setMarkers(data))
            .catch(error => {
                if (error.name !== 'AbortError') console.error(error);
            });
        return () => controller.abort();
    }, [media.id]);

    const handleTimeUpdate = (detail) => {
        setCurrentTime(detail.currentTime ?? 0);
    };

    const captureFrame = () => {
        try {
            const container = playerRef.current;
            if (!container) return null;
            const root = container.el ?? container;
            const videoEl = root.querySelector('video');
            if (!videoEl || !videoEl.videoWidth || !videoEl.videoHeight) return null;

            const maxWidth = 240;
            const width = Math.min(maxWidth, videoEl.videoWidth);
            const height = Math.max(1, Math.round(width * videoEl.videoHeight / videoEl.videoWidth));
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            if (!ctx) return null;
            ctx.drawImage(videoEl, 0, 0, width, height);
            return canvas.toDataURL('image/webp', 0.8);
        } catch (e) {
            console.error('Canvas frame capture failed:', e);
            return null;
        }
    };

    const seekTo = (time) => {
        const player = playerRef.current;
        if (!player) return;
        try {
            player.currentTime = Math.max(0, time);
            const playResult = player.play?.();
            playResult?.catch?.(() => {});
            return;
        } catch {
            // Fallback for provider/controller versions that do not expose currentTime.
        }
        const root = player.el ?? player;
        const videoEl = root.querySelector?.('video');
        if (videoEl) {
            videoEl.currentTime = Math.max(0, time);
            videoEl.play().catch(() => {});
        }
    };

    const handleAddMarker = async () => {
        let start = currentTime;
        let end = null;
        const title = newMarkerName.trim();

        if (markerType === 'range') {
            if (rangeStart === null || rangeEnd === null || Math.abs(rangeStart - rangeEnd) < 0.001) return;
            start = Math.min(rangeStart, rangeEnd);
            end = Math.max(rangeStart, rangeEnd);
        }

        const thumbnailBase64 = captureFrame();
        try {
            const res = await fetch(`${API_BASE}/api/media/${media.id}/markers`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    title,
                    start_time: start,
                    end_time: end,
                    marker_type: markerType,
                    thumbnail_base64: thumbnailBase64
                })
            });
            if (!res.ok) throw new Error(`Marker creation failed: HTTP ${res.status}`);
            const fetchRes = await fetch(`${API_BASE}/api/media/${media.id}/markers`);
            if (!fetchRes.ok) throw new Error(`Marker refresh failed: HTTP ${fetchRes.status}`);
            const newData = await fetchRes.json();
            setMarkers(newData);
            setNewMarkerName("");
            setRangeStart(null);
            setRangeEnd(null);
        } catch(e) { console.error(e); }
    };

    const handleDeleteMarker = async (id) => {
        try {
            const res = await fetch(`${API_BASE}/api/markers/${id}`, { method: 'DELETE' });
            if (!res.ok) throw new Error(`Marker deletion failed: HTTP ${res.status}`);
            setMarkers(current => current.filter(m => m.id !== id));
        } catch(e) { console.error(e); }
    };

    const formatTime = (seconds) => {
        const safe = Math.max(0, Number(seconds) || 0);
        const hours = Math.floor(safe / 3600);
        const minutes = Math.floor((safe % 3600) / 60);
        const secs = Math.floor(safe % 60);
        const shortTime = `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
        return hours > 0 ? `${hours}:${shortTime}` : shortTime;
    };

    // VTT chapters are derived from marker semantics, never from container format.
    const [vttUrl, setVttUrl] = useState("");
    useEffect(() => {
        if (markers.length === 0) { setVttUrl(""); return; }
        const sortedMarkers = [...markers].sort((a, b) => a.start_time - b.start_time || a.id - b.id);
        const videoDuration = Number(media.duration) || 0;
        let vtt = "WEBVTT\n\n";

        sortedMarkers.forEach((marker, idx) => {
            const start = Math.max(0, Number(marker.start_time) || 0);
            let end = null;
            if (marker.marker_type === 'range' && Number(marker.end_time) > start) {
                end = Number(marker.end_time);
            } else {
                const nextStart = Number(sortedMarkers[idx + 1]?.start_time);
                if (Number.isFinite(nextStart) && nextStart > start) end = nextStart;
                else if (videoDuration > start) end = videoDuration;
                else end = start + 1;
            }
            if (videoDuration > 0) end = Math.min(end, videoDuration);
            if (end <= start) return;

            vtt += `${formatVttTimestamp(start)} --> ${formatVttTimestamp(end)}\n${marker.title || `Marker ${idx + 1}`}\n\n`;
        });

        const blob = new Blob([vtt], { type: 'text/vtt' });
        const url = URL.createObjectURL(blob);
        setVttUrl(url);
        return () => URL.revokeObjectURL(url);
    }, [markers, media.duration]);

    const MarkerThumbnail = ({ m }) => {
        const thumbSrc = m.thumbnail_path
            ? `${API_BASE}/api/markers/${m.id}/thumbnail`
            : null;
        return thumbSrc ? (
            <img src={thumbSrc} className="w-14 h-9 object-cover rounded border border-slate-700 flex-shrink-0 bg-slate-900" />
        ) : (
            <div className="w-14 h-9 bg-slate-800/80 rounded border border-slate-700/50 flex-shrink-0 flex items-center justify-center">
                <svg className="w-4 h-4 text-slate-600" fill="none" viewBox="0 0 24 24" stroke="currentColor"><circle cx="12" cy="12" r="10"/><path d="M10 8l6 4-6 4V8z" fill="currentColor" stroke="none"/></svg>
            </div>
        );
    };

    return (
        <div className={`flex h-full min-h-0 w-full flex-col gap-2 transition-all duration-300 ${isExpanded ? 'p-0' : ''}`}>
            {/* Video stage */}
            <div
                className={`relative flex-1 min-h-0 min-w-0 overflow-hidden bg-black shadow-2xl transition-all duration-300 ${isExpanded ? 'rounded-none border-0' : 'rounded-xl border border-slate-700/50'}`}
                onMouseMove={revealViewerChrome}
                onMouseEnter={revealViewerChrome}
                onMouseLeave={() => {
                    if (chromeHideTimerRef.current) window.clearTimeout(chromeHideTimerRef.current);
                    setViewerChromeVisible(false);
                }}
            >
                <MediaPlayer
                    ref={playerRef}
                    title={media.file_name}
                    src={srcUrl}
                    className="media-viewer-player absolute inset-0 h-full w-full"
                    onTimeUpdate={handleTimeUpdate}
                    onError={() => setPlaybackError(true)}
                    autoPlay
                >
                    <MediaProvider>
                        {vttUrl && <Track kind="chapters" src={vttUrl} default />}
                        {playbackError && (
                            <div className="absolute inset-0 z-50 flex items-center justify-center bg-slate-950/90 p-6 text-center text-white">
                                <div className="max-w-xs">
                                    <p className="mb-3 text-3xl">🚫</p>
                                    <p className="mb-1 text-lg font-bold">Video Format Not Supported</p>
                                    <p className="text-xs text-slate-400">The browser-compatible playback copy could not be prepared for this video.</p>
                                </div>
                            </div>
                        )}
                    </MediaProvider>
                    <DefaultVideoLayout icons={defaultLayoutIcons} />
                </MediaPlayer>

                {!isExpanded && onPrev && (
                    <button
                        type="button"
                        onClick={onPrev}
                        aria-label="Previous media"
                        className={`viewer-chrome-button absolute left-3 top-1/2 z-30 -translate-y-1/2 shadow-lg transition-all duration-200 ${viewerChromeVisible ? 'translate-x-0 opacity-100' : '-translate-x-2 pointer-events-none opacity-0'}`}
                    >
                        <ChevronLeftIcon />
                    </button>
                )}
                {!isExpanded && onNext && (
                    <button
                        type="button"
                        onClick={onNext}
                        aria-label="Next media"
                        className={`viewer-chrome-button absolute right-3 top-1/2 z-30 -translate-y-1/2 shadow-lg transition-all duration-200 ${viewerChromeVisible ? 'translate-x-0 opacity-100' : 'translate-x-2 pointer-events-none opacity-0'}`}
                    >
                        <ChevronRightIcon />
                    </button>
                )}

                {(onPrev || onNext || onToggleInfo || onToggleExpand || onToggleFullWidth) && (
                    <div className={`viewer-chrome-bar absolute bottom-2 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 rounded-2xl p-1 transition-all duration-200 ${viewerChromeVisible ? 'translate-y-0 opacity-100' : 'translate-y-2 pointer-events-none opacity-0'}`}>
                        {!isExpanded && onPrev && (
                            <button type="button" onClick={onPrev} className="viewer-chrome-button" title="Previous" aria-label="Previous media">
                                <ChevronLeftIcon />
                            </button>
                        )}
                        {onToggleInfo && !isExpanded && !fullWidth && (
                            <button
                                type="button"
                                onClick={onToggleInfo}
                                className="viewer-chrome-button"
                                data-active={infoOpen ? 'true' : 'false'}
                                title={infoOpen ? 'Hide information' : 'Show information'}
                                aria-label={infoOpen ? 'Hide information' : 'Show information'}
                            >
                                <InfoIcon />
                            </button>
                        )}
                        {onToggleFullWidth && !isExpanded && (
                            <button
                                type="button"
                                onClick={onToggleFullWidth}
                                className="viewer-chrome-button"
                                data-active={fullWidth ? 'true' : 'false'}
                                title={fullWidth ? 'Exit full width' : 'Full width'}
                                aria-label={fullWidth ? 'Exit full width' : 'Full width'}
                            >
                                <FullWidthIcon />
                            </button>
                        )}
                        {onToggleExpand && (
                            <button type="button" onClick={onToggleExpand} className="viewer-chrome-button" title={isExpanded ? 'Exit full view' : 'Expand video'} aria-label={isExpanded ? 'Exit full view' : 'Expand video'}>
                                <ExpandIcon />
                            </button>
                        )}
                        {!isExpanded && onNext && (
                            <button type="button" onClick={onNext} className="viewer-chrome-button" title="Next" aria-label="Next media">
                                <ChevronRightIcon />
                            </button>
                        )}
                    </div>
                )}
            </div>

            {/* Horizontal markers rail */}
            {!isExpanded && (
                <div className="viewer-surface h-[148px] flex-shrink-0 overflow-hidden rounded-xl border">
                    <div className="viewer-surface-header flex h-9 items-center justify-between border-b px-3">
                        <div className="flex items-center gap-2">
                            <h3 className="text-[11px] font-black uppercase tracking-[0.18em] text-white">Markers</h3>
                            <span className="rounded-full bg-slate-800 px-1.5 py-0.5 text-[9px] font-bold text-slate-400">{markers.length}</span>
                        </div>
                        <div className="flex gap-1">
                            <button
                                type="button"
                                onClick={() => setMarkerView('list')}
                                className={`rounded p-1.5 transition-colors ${markerView === 'list' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:bg-slate-700 hover:text-white'}`}
                                title="List View"
                            ><ListIcon /></button>
                            <button
                                type="button"
                                onClick={() => setMarkerView('grid')}
                                className={`rounded p-1.5 transition-colors ${markerView === 'grid' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:bg-slate-700 hover:text-white'}`}
                                title="Grid View"
                            ><GridIcon /></button>
                        </div>
                    </div>

                    <div className="flex h-[calc(100%_-_2.25rem)] min-h-0">
                        <div className="min-w-0 flex-1 overflow-x-auto overflow-y-hidden p-2 scrollbar-thin scrollbar-thumb-slate-700">
                            {markers.length === 0 ? (
                                <div className="flex h-full items-center justify-center text-xs font-medium text-slate-600">No markers added yet.</div>
                            ) : markerView === 'list' ? (
                                <div className="flex h-full gap-2">
                                    {markers.map(m => (
                                        <div
                                            key={m.id}
                                            className="group flex h-full w-56 flex-shrink-0 cursor-pointer items-center gap-2 rounded-lg border border-transparent bg-slate-900/60 p-2 transition-colors hover:border-indigo-500/30 hover:bg-slate-800"
                                            onClick={() => seekTo(m.start_time)}
                                        >
                                            <MarkerThumbnail m={m} />
                                            <div className="flex min-w-0 flex-1 flex-col">
                                                <span className="truncate text-xs font-bold text-slate-200">{m.title || <i className="font-normal opacity-40">Untitled Marker</i>}</span>
                                                <span className="font-mono text-[10px] text-indigo-400">{formatTime(m.start_time)} {m.marker_type === 'range' && m.end_time ? `→ ${formatTime(m.end_time)}` : ''}</span>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={(e) => { e.stopPropagation(); handleDeleteMarker(m.id); }}
                                                className="flex-shrink-0 rounded p-1.5 text-slate-500 opacity-0 transition-colors hover:bg-slate-700 hover:text-rose-400 group-hover:opacity-100"
                                                aria-label="Delete marker"
                                            ><TrashIcon /></button>
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <div className="flex h-full gap-2">
                                    {markers.map(m => (
                                        <div
                                            key={m.id}
                                            className="group relative h-full w-32 flex-shrink-0 cursor-pointer overflow-hidden rounded-lg border border-slate-700/40 bg-slate-800/60 transition-colors hover:border-indigo-500/50"
                                            onClick={() => seekTo(m.start_time)}
                                        >
                                            {m.thumbnail_path ? (
                                                <img src={`${API_BASE}/api/markers/${m.id}/thumbnail`} className="h-14 w-full bg-slate-900 object-cover" />
                                            ) : (
                                                <div className="flex h-14 w-full items-center justify-center bg-slate-900">
                                                    <svg className="h-5 w-5 text-slate-600" fill="none" viewBox="0 0 24 24" stroke="currentColor"><circle cx="12" cy="12" r="10"/><path d="M10 8l6 4-6 4V8z" fill="currentColor" stroke="none"/></svg>
                                                </div>
                                            )}
                                            <div className="px-2 py-1">
                                                <p className="truncate text-[10px] font-bold text-slate-200">{m.title || 'Untitled'}</p>
                                                <p className="font-mono text-[9px] text-indigo-400">{formatTime(m.start_time)}</p>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={(e) => { e.stopPropagation(); handleDeleteMarker(m.id); }}
                                                className="absolute right-1 top-1 rounded bg-black/65 p-1 text-slate-400 opacity-0 transition-opacity hover:text-rose-400 group-hover:opacity-100"
                                                aria-label="Delete marker"
                                            ><TrashIcon /></button>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>

                        <div className="viewer-card-surface w-[360px] flex-shrink-0 border-l p-2.5">
                            <div className="flex gap-2">
                                <div className="flex w-28 flex-shrink-0 rounded-lg border border-slate-700 bg-slate-950 p-1">
                                    <button type="button" onClick={() => setMarkerType('point')} className={`flex-1 rounded-md py-1 text-[9px] font-black uppercase tracking-wider transition-all ${markerType === 'point' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'}`}>Point</button>
                                    <button type="button" onClick={() => setMarkerType('range')} className={`flex-1 rounded-md py-1 text-[9px] font-black uppercase tracking-wider transition-all ${markerType === 'range' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'}`}>Range</button>
                                </div>
                                <input
                                    type="text"
                                    autoComplete="off"
                                    placeholder="Marker title..."
                                    value={newMarkerName}
                                    onChange={e => setNewMarkerName(e.target.value)}
                                    onPointerDown={e => e.stopPropagation()}
                                    onClick={e => e.stopPropagation()}
                                    onKeyDown={(e) => {
                                        e.stopPropagation();
                                        if (e.key === 'Enter') {
                                            e.preventDefault();
                                            handleAddMarker();
                                        }
                                    }}
                                    className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white outline-none transition-colors placeholder:text-slate-600 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500/30"
                                />
                            </div>

                            {markerType === 'range' ? (
                                <div className="mt-2 grid grid-cols-3 gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setRangeStart(currentTime)}
                                        className={`rounded-lg border py-1.5 text-[9px] font-black uppercase tracking-wider transition-all ${rangeStart !== null ? 'border-indigo-400 bg-indigo-600 text-white' : 'border-slate-600 bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
                                    >
                                        {rangeStart !== null ? `Start ${formatTime(rangeStart)}` : 'Set Start'}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setRangeEnd(currentTime)}
                                        disabled={rangeStart === null}
                                        className={`rounded-lg border py-1.5 text-[9px] font-black uppercase tracking-wider transition-all disabled:cursor-not-allowed disabled:opacity-40 ${rangeEnd !== null ? 'border-pink-400 bg-pink-600 text-white' : 'border-slate-600 bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
                                    >
                                        {rangeEnd !== null ? `End ${formatTime(rangeEnd)}` : 'Set End'}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={handleAddMarker}
                                        disabled={rangeStart === null || rangeEnd === null || Math.abs(rangeStart - rangeEnd) < 0.001}
                                        className="flex items-center justify-center gap-1 rounded-lg bg-indigo-600 py-1.5 text-[9px] font-black uppercase tracking-wider text-white transition-colors hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
                                    >
                                        <PlusIcon /> Save
                                    </button>
                                </div>
                            ) : (
                                <button
                                    type="button"
                                    onClick={handleAddMarker}
                                    className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 py-1.5 text-[10px] font-black uppercase tracking-wider text-white transition-colors hover:bg-indigo-500"
                                >
                                    <PlusIcon /> Add marker at {formatTime(currentTime)}
                                </button>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
