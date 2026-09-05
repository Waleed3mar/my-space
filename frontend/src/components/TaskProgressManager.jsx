import { useState, useEffect, useRef, useCallback } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { API_BASE } from '../config';

const WS_URL = API_BASE.replace(/^http/, 'ws') + '/api/ws/tasks';

// ─── Error Boundary (class component — required by React) ────────────────────
import { Component } from 'react';
class TaskErrorBoundary extends Component {
    constructor(props) {
        super(props);
        this.state = { hasError: false };
    }
    static getDerivedStateFromError() { return { hasError: true }; }
    componentDidCatch(err) { console.warn('[TaskBar] Caught error:', err); }
    render() {
        if (this.state.hasError) return null; // silent fail — don't crash the app
        return this.props.children;
    }
}

// ─── Inner component ─────────────────────────────────────────────────────────
function TaskProgressInner() {
    const [logs, setLogs] = useState([]);
    const [status, setStatus] = useState('idle');
    const [progress, setProgress] = useState(0);
    const [taskName, setTaskName] = useState('');
    const [isExpanded, setIsExpanded] = useState(false);
    const [isVisible, setIsVisible] = useState(false);
    const [wsState, setWsState] = useState('connecting'); // connecting | open | closed
    const logsEndRef = useRef(null);
    const hideTimerRef = useRef(null);
    const wsRef = useRef(null);

    const scheduleHide = useCallback(() => {
        if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
        hideTimerRef.current = setTimeout(() => {
            setIsVisible(false);
            setIsExpanded(false);
        }, 5000);
    }, []);

    useEffect(() => {
        let reconnectTimer = null;

        const connect = () => {
            // Guard: don't open if already open
            if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) return;

            let ws;
            try {
                ws = new WebSocket(WS_URL);
                wsRef.current = ws;
            } catch (err) {
                console.warn('[TaskBar] WS construction failed:', err);
                setWsState('closed');
                reconnectTimer = setTimeout(connect, 6000);
                return;
            }

            setWsState('connecting');

            ws.onopen = () => {
                setWsState('open');
                console.log('[TaskBar] WS connected');
            };

            ws.onmessage = (event) => {
                try {
                    const data = JSON.parse(event.data);
                    const { message, status: s, progress: p, timestamp } = data;

                    setIsVisible(true);
                    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);

                    if (message && !message.includes('Connected')) {
                        // Extract task name from "--- Started Task: X ---" pattern
                        const nameMatch = message.match(/Started Task: (.+?) ---/);
                        if (nameMatch) setTaskName(nameMatch[1]);
                    }

                    if (p !== undefined && p !== null) setProgress(p);

                    if (s === 'idle') {
                        setStatus('idle');
                        scheduleHide();
                    } else if (s === 'error') {
                        setStatus('error');
                    } else if (s === 'running') {
                        setStatus('running');
                    }

                    if (message) {
                        setLogs(prev => [
                            ...prev.slice(-200),
                            { time: timestamp || new Date().toLocaleTimeString(), msg: message, type: s }
                        ]);
                    }
                } catch (e) {
                    console.warn('[TaskBar] Failed to parse WS message', e);
                }
            };

            ws.onerror = () => {
                setWsState('closed');
                console.warn('[TaskBar] WS error');
            };

            ws.onclose = () => {
                setWsState('closed');
                reconnectTimer = setTimeout(connect, 5000);
            };
        };

        connect();

        return () => {
            if (reconnectTimer) clearTimeout(reconnectTimer);
            if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
            if (wsRef.current) {
                wsRef.current.onclose = null; // prevent reconnect on unmount
                wsRef.current.close();
            }
        };
    }, [scheduleHide]);

    // Auto-scroll
    useEffect(() => {
        if (isExpanded && logsEndRef.current) {
            logsEndRef.current.scrollIntoView({ behavior: 'smooth' });
        }
    }, [logs, isExpanded]);

    // ── Colors ─────────────────────────────────────────────────────────────
    const barColor = status === 'error' ? 'bg-red-500'
        : status === 'idle' ? 'bg-emerald-500'
        : 'bg-indigo-500';

    const statusPill = status === 'error'
        ? 'bg-red-500/20 text-red-300'
        : status === 'idle'
        ? 'bg-emerald-500/20 text-emerald-300'
        : 'bg-indigo-500/20 text-indigo-300 animate-pulse';

    const wsDot = wsState === 'open'
        ? 'bg-emerald-400'
        : wsState === 'connecting'
        ? 'bg-amber-400 animate-pulse'
        : 'bg-red-500';

    const lastLog = logs.length > 0 ? logs[logs.length - 1] : null;

    // ── Render ─────────────────────────────────────────────────────────────
    return (
        <AnimatePresence>
            {(isVisible || wsState !== 'closed') && (
                <motion.div
                    key="task-bar"
                    initial={{ y: 60, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                    exit={{ y: 60, opacity: 0 }}
                    transition={{ type: 'spring', stiffness: 320, damping: 32 }}
                    className={`fixed bottom-0 left-0 right-0 z-[200] bg-[#0a0a0d]/96 backdrop-blur-xl border-t border-white/[0.07] shadow-[0_-4px_30px_rgba(0,0,0,0.6)] transition-[height] duration-300 ease-in-out ${isExpanded ? 'h-[36vh]' : 'h-[34px]'}`}
                >
                    {/* ── Progress bar (bottom edge) ── */}
                    <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-white/5">
                        <motion.div
                            className={`h-full ${barColor}`}
                            initial={{ width: 0 }}
                            animate={{ width: `${progress}%` }}
                            transition={{ ease: 'linear', duration: 0.3 }}
                        />
                    </div>

                    {/* ── Header row ── */}
                    <div
                        className="flex items-center justify-between px-4 h-[34px] text-xs font-mono text-white/70 cursor-pointer hover:bg-white/[0.04] transition-colors select-none"
                        onClick={() => setIsExpanded(e => !e)}
                    >
                        {/* Left side */}
                        <div className="flex items-center gap-2.5 flex-1 overflow-hidden min-w-0">
                            {/* WS status dot */}
                            <div className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${wsDot}`} title={`WebSocket: ${wsState}`} />

                            {isVisible && (
                                <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider flex-shrink-0 ${statusPill}`}>
                                    {status}
                                </span>
                            )}

                            {taskName && isVisible && (
                                <span className="text-white/50 flex-shrink-0 hidden sm:inline">{taskName}</span>
                            )}

                            <span className="text-white/30 truncate min-w-0">
                                {lastLog?.msg || (wsState === 'open' ? 'Pipeline ready' : wsState === 'connecting' ? 'Connecting...' : 'Disconnected')}
                            </span>
                        </div>

                        {/* Right side */}
                        <div className="flex items-center gap-2.5 flex-shrink-0 ml-3">
                            {isVisible && (
                                <span className="tabular-nums font-bold">{progress.toFixed(0)}%</span>
                            )}
                            {isVisible && (
                                <button
                                    onClick={(e) => { e.stopPropagation(); setIsVisible(false); setIsExpanded(false); }}
                                    className="text-white/25 hover:text-white/70 transition-colors p-0.5 rounded"
                                    title="Dismiss"
                                >✕</button>
                            )}
                            <svg
                                className={`w-3.5 h-3.5 text-white/40 transition-transform duration-300 ${isExpanded ? 'rotate-180' : ''}`}
                                fill="none" viewBox="0 0 24 24" stroke="currentColor"
                            >
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 15l7-7 7 7" />
                            </svg>
                        </div>
                    </div>

                    {/* ── Expanded terminal ── */}
                    {isExpanded && (
                        <div
                            className="h-[calc(100%-34px)] overflow-y-auto px-4 py-2 font-mono text-[11px] space-y-0.5 scrollbar-thin scrollbar-thumb-white/10"
                            onClick={e => e.stopPropagation()}
                        >
                            {logs.length === 0 && (
                                <p className="text-white/20 italic pt-4 text-center">No logs yet. Tasks will appear here.</p>
                            )}
                            {logs.map((log, i) => (
                                <div key={i} className="flex gap-3 hover:bg-white/[0.04] px-2 py-0.5 rounded">
                                    <span className="text-white/20 shrink-0 tabular-nums">[{log.time}]</span>
                                    <span className={
                                        log.type === 'error' ? 'text-red-400'
                                        : log.type === 'idle' ? 'text-emerald-400'
                                        : 'text-white/70'
                                    }>
                                        {log.msg}
                                    </span>
                                </div>
                            ))}
                            <div ref={logsEndRef} />
                        </div>
                    )}
                </motion.div>
            )}
        </AnimatePresence>
    );
}

// ─── Export wrapped in error boundary ────────────────────────────────────────
export const TaskProgressManager = () => (
    <TaskErrorBoundary>
        <TaskProgressInner />
    </TaskErrorBoundary>
);
