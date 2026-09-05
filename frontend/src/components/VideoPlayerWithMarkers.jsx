import React, { useEffect, useState, useRef } from 'react';
import { API_BASE } from '../config';
import '@vidstack/react/player/styles/default/theme.css';
import '@vidstack/react/player/styles/default/layouts/video.css';
import { MediaPlayer, MediaProvider, Track } from '@vidstack/react';
import { defaultLayoutIcons, DefaultVideoLayout } from '@vidstack/react/player/layouts/default';

const TrashIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-3.5 h-3.5" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>;
const PlusIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" /></svg>;
const ListIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-3.5 h-3.5" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 10h16M4 14h16M4 18h16"/></svg>;
const GridIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-3.5 h-3.5" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>;

export function VideoPlayerWithMarkers({ media, srcUrl, viewMode = 'fit' }) {
    const [markers, setMarkers] = useState([]);
    const [newMarkerName, setNewMarkerName] = useState("");
    const [currentTime, setCurrentTime] = useState(0);
    const [playbackError, setPlaybackError] = useState(false);
    const [markerView, setMarkerView] = useState('list'); // 'list' | 'grid'
    
    // Range Marker States
    const [markerType, setMarkerType] = useState('point');
    const [rangeStart, setRangeStart] = useState(null);
    const [rangeEnd, setRangeEnd] = useState(null);

    // ref to the <media-player> DOM element — use `.el` to get the root HTML element
    const playerRef = useRef(null);

    const isExpanded = viewMode === 'expand';

    useEffect(() => {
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
            // Vidstack MediaPlayer ref gives the component's controller.
            // The underlying DOM element is at ref.current (React forwards it to <media-player>).
            // The actual <video> element lives inside the media-player custom element.
            const container = playerRef.current;
            if (!container) return null;
            // Use .el if available (Vidstack internal), else querySelector directly
            const root = container.el ?? container;
            const videoEl = root.querySelector('video');
            if (!videoEl) return null;
            const canvas = document.createElement('canvas');
            canvas.width = 160;
            canvas.height = 90;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(videoEl, 0, 0, 160, 90);
            return canvas.toDataURL('image/webp', 0.8);
        } catch (e) {
            console.error('Canvas frame capture failed:', e);
            return null;
        }
    };

    const seekTo = (time) => {
        const container = playerRef.current;
        if (!container) return;
        const root = container.el ?? container;
        const videoEl = root.querySelector('video');
        if (videoEl) {
            videoEl.currentTime = time;
            videoEl.play().catch(() => {});
        }
    };

    const handleAddMarker = async () => {
        let start = currentTime;
        let end = null;
        let title = newMarkerName.trim();
        
        if (markerType === 'range') {
            if (rangeStart === null || rangeEnd === null) return;
            start = Math.min(rangeStart, rangeEnd);
            end = Math.max(rangeStart, rangeEnd);
        } else {
            // Point logic: End is current timestamp, Start is previous marker's end_time (or start_time) or 0
            end = currentTime;
            let closestPrevTime = 0;
            
            // Sort markers by time first to ensure sequential logic
            const sortedMarkers = [...markers].sort((a, b) => (a.start_time || 0) - (b.start_time || 0));
            
            sortedMarkers.forEach(m => {
                 let t1 = m.start_time || 0;
                 let t2 = m.end_time || t1;
                 let mTime = Math.max(t1, t2);
                 if (mTime < currentTime && mTime > closestPrevTime) {
                     closestPrevTime = mTime;
                 }
            });
            start = closestPrevTime;
        }

        const thumbnailBase64 = captureFrame();
        try {
            const res = await fetch(`${API_BASE}/api/media/${media.id}/markers`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    title: title,
                    start_time: start,
                    end_time: end,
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
        if (seconds == null) return '00:00';
        const d = new Date(seconds * 1000);
        return d.toISOString().substring(14, 19);
    };

    // VTT for chapter markers. The effect owns the browser Blob URL lifecycle.
    const [vttUrl, setVttUrl] = useState("");
    useEffect(() => {
        if (markers.length === 0) { setVttUrl(""); return; }
        let vtt = "WEBVTT\n\n";
        markers.forEach((m, idx) => {
            const startStr = new Date(m.start_time * 1000).toISOString().substr(11, 12);
            let endVal = m.end_time;
            if (endVal === null || endVal === undefined || endVal <= m.start_time) {
                const nextMarker = markers[idx+1];
                endVal = nextMarker ? nextMarker.start_time : m.start_time + 5; // default 5s if truly point
            }
            const endStr = new Date(endVal * 1000).toISOString().substr(11, 12);
            vtt += `${startStr} --> ${endStr}\n${m.title || 'Marker ' + (idx + 1)}\n\n`;
        });
        const blob = new Blob([vtt], { type: 'text/vtt' });
        const url = URL.createObjectURL(blob);
        setVttUrl(url);
        return () => URL.revokeObjectURL(url);
    }, [markers]);

    const MarkerThumbnail = ({ m }) => {
        const thumbSrc = m.thumbnail_path
            ? `${API_BASE}/api/serve?filepath=${encodeURIComponent(m.thumbnail_path)}`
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
        <div className={`flex flex-col md:flex-row gap-3 transition-all duration-300 ${isExpanded ? 'w-full h-full' : 'w-full max-w-7xl max-h-[85vh]'}`}>
            {/* Video Player */}
            <div className={`rounded-xl overflow-hidden shadow-2xl border border-slate-700/50 transition-all duration-300 ${isExpanded ? 'flex-1 h-full rounded-none' : 'flex-1 min-w-0 min-h-[40vh] md:min-h-0'}`} style={{ background: 'transparent' }}>
                <MediaPlayer
                    ref={playerRef}
                    title={media.file_name}
                    src={srcUrl.toLowerCase().endsWith('.mkv') ? `${srcUrl}&ext=.mp4` : srcUrl}
                    className="w-full h-full aspect-video"
                    onTimeUpdate={handleTimeUpdate}
                    onError={() => setPlaybackError(true)}
                    autoPlay
                >
                    <MediaProvider>
                        {vttUrl && <Track kind="chapters" src={vttUrl} default />}
                        {playbackError && (
                            <div className="absolute inset-0 z-50 flex items-center justify-center bg-slate-950/90 text-white p-6 text-center">
                                <div className="max-w-xs">
                                    <p className="text-3xl mb-3">🚫</p>
                                    <p className="text-lg font-bold mb-1">Video Format Not Supported</p>
                                    <p className="text-xs text-slate-400">Your browser cannot play this codec or container (e.g. some HEVC or MKV files). Try downloading the file or using a different browser.</p>
                                </div>
                            </div>
                        )}
                    </MediaProvider>
                    <DefaultVideoLayout icons={defaultLayoutIcons} />
                </MediaPlayer>
            </div>

            {/* Markers Sidebar — hidden in expand mode */}
            {!isExpanded && (
                <div className="w-full md:w-64 flex-shrink-0 bg-black/60 backdrop-blur-xl border border-slate-700/40 rounded-xl flex flex-col overflow-hidden pointer-events-auto shadow-2xl">
                    {/* Header */}
                    <div className="p-3 border-b border-slate-700/40 bg-white/5 flex items-center justify-between">
                        <h3 className="text-sm font-bold text-white tracking-widest uppercase">Markers</h3>
                        <div className="flex gap-1">
                            <button
                                onClick={() => setMarkerView('list')}
                                className={`p-1.5 rounded transition-colors ${markerView === 'list' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white hover:bg-slate-700'}`}
                                title="List View"
                            ><ListIcon /></button>
                            <button
                                onClick={() => setMarkerView('grid')}
                                className={`p-1.5 rounded transition-colors ${markerView === 'grid' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white hover:bg-slate-700'}`}
                                title="Grid View"
                            ><GridIcon /></button>
                        </div>
                    </div>

                    {/* Markers content */}
                    <div className="flex-1 overflow-y-auto p-2">
                        {markers.length === 0 ? (
                            <p className="text-xs text-slate-500 text-center mt-6">No markers added yet.</p>
                        ) : markerView === 'list' ? (
                            /* LIST VIEW */
                            <div className="flex flex-col gap-1">
                                {markers.map(m => (
                                    <div
                                        key={m.id}
                                        className="group flex items-center gap-2 p-2 hover:bg-slate-800 rounded-lg cursor-pointer transition-colors"
                                        onClick={() => seekTo(m.start_time)}
                                    >
                                        <MarkerThumbnail m={m} />
                                        <div className="flex flex-col min-w-0 flex-1">
                                            <span className="text-xs font-bold text-slate-200 truncate">{m.title || <i className="opacity-40 font-normal">Untitled Marker</i>}</span>
                                            <span className="text-[10px] text-indigo-400 font-mono">{formatTime(m.start_time)} {m.end_time ? `→ ${formatTime(m.end_time)}` : ''}</span>
                                        </div>
                                        <button
                                            onClick={(e) => { e.stopPropagation(); handleDeleteMarker(m.id); }}
                                            className="p-1.5 text-slate-500 hover:text-rose-400 hover:bg-slate-700 rounded transition-colors opacity-0 group-hover:opacity-100 flex-shrink-0"
                                        ><TrashIcon /></button>
                                    </div>
                                ))}
                            </div>
                        ) : (
                            /* GRID VIEW */
                            <div className="grid grid-cols-2 gap-2">
                                {markers.map(m => (
                                    <div
                                        key={m.id}
                                        className="group relative bg-slate-800/60 border border-slate-700/40 hover:border-indigo-500/50 rounded-lg overflow-hidden cursor-pointer transition-all hover:shadow-lg hover:shadow-indigo-500/10"
                                        onClick={() => seekTo(m.start_time)}
                                    >
                                        {/* Thumbnail */}
                                        {m.thumbnail_path ? (
                                            <img
                                                src={`${API_BASE}/api/serve?filepath=${encodeURIComponent(m.thumbnail_path)}`}
                                                className="w-full aspect-video object-cover bg-slate-900"
                                            />
                                        ) : (
                                            <div className="w-full aspect-video bg-slate-900 flex items-center justify-center">
                                                <svg className="w-6 h-6 text-slate-600" fill="none" viewBox="0 0 24 24" stroke="currentColor"><circle cx="12" cy="12" r="10"/><path d="M10 8l6 4-6 4V8z" fill="currentColor" stroke="none"/></svg>
                                            </div>
                                        )}
                                        {/* Info */}
                                        <div className="p-2">
                                            <p className="text-[11px] font-bold text-slate-200 truncate">{m.title || <i className="opacity-40 font-normal italic">Untitled</i>}</p>
                                            <p className="text-[10px] text-indigo-400 font-mono">{formatTime(m.start_time)}</p>
                                        </div>
                                        {/* Delete overlay */}
                                        <button
                                            onClick={(e) => { e.stopPropagation(); handleDeleteMarker(m.id); }}
                                            className="absolute top-1 right-1 p-1 bg-black/60 text-slate-400 hover:text-rose-400 rounded transition-colors opacity-0 group-hover:opacity-100"
                                        ><TrashIcon /></button>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* Add Marker */}
                    <div className="p-3 border-t border-slate-700/50 bg-slate-800/30 flex flex-col gap-2">
                        {/* Type Toggle */}
                        <div className="flex bg-slate-900 rounded-lg p-1 border border-slate-700">
                            <button onClick={() => setMarkerType('point')} className={`flex-1 text-[10px] font-bold py-1 rounded-md transition-all uppercase tracking-widest ${markerType === 'point' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'}`}>Point</button>
                            <button onClick={() => setMarkerType('range')} className={`flex-1 text-[10px] font-bold py-1 rounded-md transition-all uppercase tracking-widest ${markerType === 'range' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'}`}>Range</button>
                        </div>
                        
                        <input
                            type="text"
                            placeholder="Marker title..."
                            value={newMarkerName}
                            onChange={e => setNewMarkerName(e.target.value)}
                            onKeyDown={e => e.key === 'Enter' && handleAddMarker()}
                            className="w-full bg-slate-900 border border-slate-700 text-xs px-2 py-1.5 rounded focus:border-indigo-500 outline-none text-white transition-colors"
                        />

                        {markerType === 'range' ? (
                            <div className="flex flex-col gap-2 mt-1">
                                <div className="flex gap-2">
                                    <button 
                                        onClick={() => setRangeStart(currentTime)}
                                        className={`flex-1 py-1.5 rounded text-[10px] uppercase font-bold tracking-widest transition-all ${rangeStart !== null ? 'bg-indigo-600 text-white border border-indigo-400' : 'bg-slate-700/50 text-slate-300 hover:bg-slate-600 hover:text-white border border-slate-600'}`}
                                    >
                                        {rangeStart !== null ? `Start: ${formatTime(rangeStart)}` : 'Set Start'}
                                    </button>
                                    <button 
                                        onClick={() => setRangeEnd(currentTime)}
                                        disabled={rangeStart === null}
                                        className={`flex-1 py-1.5 rounded text-[10px] uppercase font-bold tracking-widest transition-all ${rangeEnd !== null ? 'bg-pink-600 text-white border border-pink-400' : 'bg-slate-700/50 text-slate-300 border border-slate-600 disabled:opacity-50 disabled:cursor-not-allowed hover:bg-slate-600 hover:text-white'}`}
                                    >
                                        {rangeEnd !== null ? `End: ${formatTime(rangeEnd)}` : 'Set End'}
                                    </button>
                                </div>
                                <button
                                    onClick={handleAddMarker}
                                    disabled={rangeStart === null || rangeEnd === null}
                                    className="w-full flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold py-1.5 rounded transition-colors uppercase tracking-wider mt-1"
                                >
                                    <PlusIcon /> Save Range
                                </button>
                            </div>
                        ) : (
                            <button
                                onClick={handleAddMarker}
                                className="w-full flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold py-1.5 rounded transition-colors uppercase tracking-wider mt-1"
                            >
                                <PlusIcon /> Add at {formatTime(currentTime)}
                            </button>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
