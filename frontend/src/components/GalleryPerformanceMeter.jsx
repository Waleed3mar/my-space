import { useEffect, useRef, useState } from 'react';
import { API_BASE } from '../config';

const EMPTY_STATS = {
    fps: 0,
    avgFrameMs: 0,
    p95FrameMs: 0,
    worstFrameMs: 0,
    jank25Pct: 0,
    jank33Pct: 0,
    renderedCards: 0,
};

const FILTER_LABELS = {
    all: 'all',
    image: 'images',
    video: 'videos',
    animated: 'gifs',
};

const createSessionId = () => (
    globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`
);

const writePerformanceLog = (record) => {
    fetch(`${API_BASE}/api/diagnostics/gallery-performance`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(record),
        keepalive: true,
    }).catch(error => console.error('Gallery performance log failed', error));
};

export function GalleryPerformanceMeter({
    layoutMode,
    totalItems,
    filterType = 'all',
    animationsEnabled = true,
    recordingName,
    recordingRevision = 0,
}) {
    const [enabled, setEnabled] = useState(false);
    const [stats, setStats] = useState(EMPTY_STATS);
    const statsRef = useRef(EMPTY_STATS);
    const sessionRef = useRef(null);
    const lastScrollAtRef = useRef(0);
    const totalItemsRef = useRef(totalItems);

    const filterLabel = FILTER_LABELS[filterType] || filterType || 'all';
    const fallbackSessionName = `${filterLabel}-${layoutMode}${animationsEnabled ? '' : '-animations-off'}`;
    const sessionName = recordingName || fallbackSessionName;

    useEffect(() => {
        totalItemsRef.current = totalItems;
    }, [totalItems]);

    useEffect(() => {
        const handleKeyDown = (event) => {
            if (event.ctrlKey && event.altKey && event.key.toLowerCase() === 'p') {
                event.preventDefault();
                setEnabled(current => !current);
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, []);

    useEffect(() => {
        if (!enabled) return undefined;

        const session = {
            id: createSessionId(),
            name: sessionName,
            startedAt: new Date().toISOString(),
        };
        sessionRef.current = session;
        writePerformanceLog({
            session_id: session.id,
            session_name: session.name,
            event: 'session_start',
            timestamp: session.startedAt,
            context: { filter_type: filterType, layout_mode: layoutMode, animations_enabled: animationsEnabled, total_items: totalItemsRef.current, recording_revision: recordingRevision },
        });

        return () => {
            if (sessionRef.current?.id === session.id) sessionRef.current = null;
            writePerformanceLog({
                session_id: session.id,
                session_name: session.name,
                event: 'session_end',
                timestamp: new Date().toISOString(),
                metrics: statsRef.current,
                context: { filter_type: filterType, layout_mode: layoutMode, animations_enabled: animationsEnabled, total_items: totalItemsRef.current, recording_revision: recordingRevision },
            });
        };
    }, [enabled, sessionName, filterType, layoutMode, animationsEnabled, recordingRevision]);

    useEffect(() => {
        if (!enabled) return undefined;

        let frameId = null;
        let previousFrame = performance.now();
        let lastPublish = previousFrame;
        let lastLog = previousFrame;
        const frameTimes = [];

        const markScroll = () => {
            lastScrollAtRef.current = performance.now();
        };
        window.addEventListener('scroll', markScroll, true);
        window.addEventListener('wheel', markScroll, { passive: true });
        window.addEventListener('touchmove', markScroll, { passive: true });

        const tick = (now) => {
            const delta = now - previousFrame;
            previousFrame = now;

            if (delta > 0 && delta < 250) {
                frameTimes.push(delta);
                if (frameTimes.length > 180) frameTimes.shift();
            }

            if (now - lastPublish >= 500 && frameTimes.length > 0) {
                const sorted = [...frameTimes].sort((a, b) => a - b);
                const total = frameTimes.reduce((sum, value) => sum + value, 0);
                const average = total / frameTimes.length;
                const p95Index = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
                const jank25 = frameTimes.filter(value => value > 25).length;
                const jank33 = frameTimes.filter(value => value > 33.34).length;
                const nextStats = {
                    fps: 1000 / average,
                    avgFrameMs: average,
                    p95FrameMs: sorted[p95Index],
                    worstFrameMs: sorted[sorted.length - 1],
                    jank25Pct: (jank25 / frameTimes.length) * 100,
                    jank33Pct: (jank33 / frameTimes.length) * 100,
                    renderedCards: document.querySelectorAll('[data-media-card]').length,
                };

                statsRef.current = nextStats;
                setStats(nextStats);
                lastPublish = now;

                if (now - lastLog >= 1000 && sessionRef.current) {
                    writePerformanceLog({
                        session_id: sessionRef.current.id,
                        session_name: sessionRef.current.name,
                        event: 'sample',
                        timestamp: new Date().toISOString(),
                        metrics: { ...nextStats, scrolling: now - lastScrollAtRef.current < 750 },
                        context: { filter_type: filterType, layout_mode: layoutMode, animations_enabled: animationsEnabled, total_items: totalItems },
                    });
                    lastLog = now;
                }
            }

            frameId = window.requestAnimationFrame(tick);
        };

        frameId = window.requestAnimationFrame(tick);
        return () => {
            window.removeEventListener('scroll', markScroll, true);
            window.removeEventListener('wheel', markScroll);
            window.removeEventListener('touchmove', markScroll);
            if (frameId !== null) window.cancelAnimationFrame(frameId);
        };
    }, [enabled, sessionName, filterType, layoutMode, animationsEnabled, totalItems, recordingRevision]);

    if (!enabled) return null;

    const fpsClass = stats.fps >= 55 ? 'text-emerald-300' : stats.fps >= 45 ? 'text-amber-300' : 'text-rose-300';

    return (
        <div className="fixed right-3 bottom-12 z-[200] min-w-48 rounded-lg border border-white/15 bg-black/90 px-3 py-2 font-mono text-[11px] text-slate-300 shadow-2xl pointer-events-none">
            <div className="mb-1 flex items-center justify-between gap-3 font-bold text-white">
                <span>{sessionName}</span>
                <span className={fpsClass}>{stats.fps.toFixed(1)} FPS</span>
            </div>
            <div>items: {totalItems} / DOM cards: {stats.renderedCards}</div>
            <div>avg: {stats.avgFrameMs.toFixed(2)} ms</div>
            <div>p95: {stats.p95FrameMs.toFixed(2)} ms</div>
            <div>worst: {stats.worstFrameMs.toFixed(2)} ms</div>
            <div>jank &gt;25ms: {stats.jank25Pct.toFixed(1)}%</div>
            <div>jank &gt;33ms: {stats.jank33Pct.toFixed(1)}%</div>
            <div className="mt-1 border-t border-white/10 pt-1 text-[9px] text-slate-500">logging · Ctrl+Alt+P to stop</div>
        </div>
    );
}
