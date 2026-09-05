import { useEffect, useState } from 'react';

const EMPTY_STATS = {
    fps: 0,
    avgFrameMs: 0,
    p95FrameMs: 0,
    worstFrameMs: 0,
    jank25Pct: 0,
    jank33Pct: 0,
    renderedCards: 0,
};

export function GalleryPerformanceMeter({ layoutMode, totalItems }) {
    const [enabled, setEnabled] = useState(false);
    const [stats, setStats] = useState(EMPTY_STATS);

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

        let frameId = null;
        let previousFrame = performance.now();
        let lastPublish = previousFrame;
        const frameTimes = [];

        const tick = (now) => {
            const delta = now - previousFrame;
            previousFrame = now;

            // Ignore long gaps caused by DevTools pauses, minimizing/restoring, or tab suspension.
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

                setStats({
                    fps: 1000 / average,
                    avgFrameMs: average,
                    p95FrameMs: sorted[p95Index],
                    worstFrameMs: sorted[sorted.length - 1],
                    jank25Pct: (jank25 / frameTimes.length) * 100,
                    jank33Pct: (jank33 / frameTimes.length) * 100,
                    renderedCards: document.querySelectorAll('[data-media-card]').length,
                });
                lastPublish = now;
            }

            frameId = window.requestAnimationFrame(tick);
        };

        frameId = window.requestAnimationFrame(tick);
        return () => {
            if (frameId !== null) window.cancelAnimationFrame(frameId);
        };
    }, [enabled]);

    if (!enabled) return null;

    const fpsClass = stats.fps >= 55 ? 'text-emerald-300' : stats.fps >= 45 ? 'text-amber-300' : 'text-rose-300';

    return (
        <div className="fixed right-3 bottom-12 z-[200] min-w-48 rounded-lg border border-white/15 bg-black/90 px-3 py-2 font-mono text-[11px] text-slate-300 shadow-2xl pointer-events-none">
            <div className="mb-1 flex items-center justify-between gap-3 font-bold text-white">
                <span>Gallery Perf</span>
                <span className={fpsClass}>{stats.fps.toFixed(1)} FPS</span>
            </div>
            <div>mode: {layoutMode}</div>
            <div>items: {totalItems} / DOM cards: {stats.renderedCards}</div>
            <div>avg: {stats.avgFrameMs.toFixed(2)} ms</div>
            <div>p95: {stats.p95FrameMs.toFixed(2)} ms</div>
            <div>worst: {stats.worstFrameMs.toFixed(2)} ms</div>
            <div>jank &gt;25ms: {stats.jank25Pct.toFixed(1)}%</div>
            <div>jank &gt;33ms: {stats.jank33Pct.toFixed(1)}%</div>
            <div className="mt-1 border-t border-white/10 pt-1 text-[9px] text-slate-500">Ctrl+Alt+P to close</div>
        </div>
    );
}
