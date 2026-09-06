import React, { useState, useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { API_BASE } from '../config';
import { useSettings } from '../context/SettingsContext';

// Re-using SVG icons
const ChevronUpIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-5 h-5" stroke="currentColor" strokeWidth="2"><polyline points="18 15 12 9 6 15"></polyline></svg>;
const XIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-5 h-5" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>;
const PlayIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-5 h-5" stroke="currentColor" strokeWidth="2"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>;
const PauseIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-5 h-5" stroke="currentColor" strokeWidth="2"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg>;
const Trash2Icon = () => <svg viewBox="0 0 24 24" fill="none" className="w-5 h-5" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>;
const OctagonIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2.5"><polygon points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86 7.86 2"></polygon><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>;

export function GlobalStatusBar() {
    const { globalSettings } = useSettings();
    const isGlass = globalSettings?.theme === 'apple_glass';
    
    // 1. WebSocket Task Progress State
    const [logs, setLogs] = useState([]);
    const [activeTask, setActiveTask] = useState(null);
    const [isConnected, setIsConnected] = useState(false);
    
    // 2. Queue Control State
    const [queueData, setQueueData] = useState({ queue: [], active: 0, current_task: null, is_paused: false });
    
    // 3. UI State
    const [expanded, setExpanded] = useState(false);
    const [collapsed, setCollapsed] = useState(false); // Ctrl+` toggles
    const [viewerFocusHidden, setViewerFocusHidden] = useState(false);

    // Keyboard shortcut: Ctrl+` or Ctrl+ذ to collapse/restore
    useEffect(() => {
        const onKey = (e) => {
            if ((e.ctrlKey || e.metaKey) && (e.key === '`' || e.key === 'ذ')) {
                e.preventDefault();
                setCollapsed(c => !c);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    useEffect(() => {
        const onViewerFocusMode = (event) => {
            setViewerFocusHidden(Boolean(event.detail?.active));
        };
        window.addEventListener('my-space-viewer-focus-mode', onViewerFocusMode);
        return () => window.removeEventListener('my-space-viewer-focus-mode', onViewerFocusMode);
    }, []);

    // Fetch queue initial state
    const fetchQueueState = async () => {
        try {
            const res = await fetch(`${API_BASE}/api/tasks`);
            if (res.ok) setQueueData(await res.json());
        } catch { /* noop */ }
    };

    // WebSocket Connection
    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate queue state when the status channel mounts
        fetchQueueState();
        
        let ws;
        let reconnectTimeout;
        const connect = () => {
            const wsUrl = new URL(API_BASE);
            wsUrl.protocol = wsUrl.protocol === 'https:' ? 'wss:' : 'ws:';
            wsUrl.pathname = '/api/ws/tasks';
            
            ws = new WebSocket(wsUrl.toString());

            ws.onopen = () => setIsConnected(true);
            ws.onclose = () => {
                setIsConnected(false);
                reconnectTimeout = setTimeout(connect, 3000);
            };
            ws.onerror = () => ws.close();
            ws.onmessage = (event) => {
                const data = JSON.parse(event.data);
                if (data.status === 'idle') {
                    setActiveTask(null);
                    setLogs(prev => [{...data, id: Date.now()}, ...prev].slice(0, 100));
                    fetchQueueState(); // Refresh queue when a task finishes
                } else if (data.status === 'running') {
                    setActiveTask(data);
                    if (data.progress === 0) {
                        setLogs(prev => [{...data, id: Date.now()}, ...prev].slice(0, 100));
                        fetchQueueState(); 
                    }
                } else if (data.status === 'error') {
                    setLogs(prev => [{...data, id: Date.now()}, ...prev].slice(0, 100));
                }
            };
        };

        connect();
        return () => {
            if (ws) {
                ws.onclose = null;
                ws.close();
            }
            clearTimeout(reconnectTimeout);
        };
    }, []);

    // Queue Control Actions
    const handlePauseToggle = async () => {
        const action = queueData.is_paused ? 'resume' : 'pause';
        await fetch(`${API_BASE}/api/tasks/${action}`, { method: 'POST' });
        fetchQueueState();
    };

    const handleCancelAll = async () => {
        if (!confirm("Are you sure you want to cancel all pending tasks in queue?")) return;
        await fetch(`${API_BASE}/api/tasks/cancel_all`, { method: 'POST' });
        fetchQueueState();
    };

    const handleKillCurrent = async () => {
        if (!queueData.current_task) return;
        if (!confirm(`Stop & terminate currently running task: "${queueData.current_task.name}"?`)) return;
        await fetch(`${API_BASE}/api/tasks/kill_current`, { method: 'POST' });
        setTimeout(fetchQueueState, 1000);
    };

    const handleDeleteTask = async (taskId) => {
        await fetch(`${API_BASE}/api/tasks/${taskId}`, { method: 'DELETE' });
        fetchQueueState();
    };

    return (
        <div className={`fixed bottom-0 w-full z-[100] flex flex-col pointer-events-none ${viewerFocusHidden ? 'hidden' : ''}`}>

            {/* Collapsed mode: thin glowing line */}
            {collapsed && (
                <motion.div
                    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                    onClick={() => setCollapsed(false)}
                    className="w-full h-[3px] pointer-events-auto cursor-pointer"
                    style={{
                        background: 'linear-gradient(90deg, transparent, rgba(99,102,241,0.8) 30%, rgba(168,85,247,0.8) 70%, transparent)',
                        boxShadow: '0 0 12px 2px rgba(99,102,241,0.6)',
                        display: collapsed ? 'block' : 'none',
                    }}
                    title="Click or Ctrl+` to restore status bar"
                />
            )}

            {/* Main Bar Wrapper (kept in DOM to preserve Portal Target) */}
            <div style={{ display: collapsed ? 'none' : 'block' }} className="w-full">
                <AnimatePresence>
                    {expanded && !collapsed && (
                        <motion.div 
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: window.innerWidth < 768 ? 450 : 350, opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            className="gsb-expanded-panel w-full backdrop-blur-2xl border-t flex flex-col pointer-events-auto"
                            style={{ borderColor: 'var(--t-border)' }}
                            transition={{ type: "spring", stiffness: 380, damping: 30 }}
                        >
                            <div className="flex flex-col md:flex-row h-full p-2 md:p-4 gap-2 md:gap-4 overflow-y-auto md:overflow-hidden">
                                {/* Logs Section */}
                                <div className="gsb-section-body flex-1 flex flex-col rounded-lg border overflow-hidden min-h-[200px]">
                                    <div className="gsb-section-header px-4 py-2 flex justify-between items-center text-xs font-bold border-b" style={{ color: 'var(--t-text-secondary)' }}>
                                        <span>TERMINAL LOGS</span>
                                        <div className="flex items-center gap-2">
                                            <div className={`w-2 h-2 rounded-full ${isConnected ? 'bg-emerald-500 shadow-[0_0_10px_rgba(16,185,129,0.5)]' : 'bg-rose-500'}`}></div>
                                            {isConnected ? 'LIVE' : 'RECONNECTING...'}
                                        </div>
                                    </div>
                                    <div className="flex-1 overflow-y-auto p-4 space-y-1 font-mono text-xs">
                                        {logs.map((log) => (
                                            <div key={log.id} className="flex items-start gap-4">
                                                <span style={{ color: 'var(--t-text-muted)' }} className="shrink-0">[{log.timestamp}]</span>
                                                <span className={`${log.status === 'error' ? 'text-rose-400' : ''}`} style={log.status !== 'error' ? { color: 'var(--t-text-primary)' } : {}}>{log.message}</span>
                                                {log.progress != null && <span className="text-indigo-400 ml-auto">{log.progress}%</span>}
                                            </div>
                                        ))}
                                        {logs.length === 0 && <div style={{ color: 'var(--t-text-muted)' }} className="italic">No recent activity...</div>}
                                    </div>
                                </div>

                                {/* Queue Section */}
                                <div className="gsb-section-body w-full md:w-80 flex flex-col rounded-lg border overflow-hidden min-h-[150px] shrink-0">
                                    <div className="gsb-section-header px-4 py-2 flex justify-between items-center text-xs font-bold border-b" style={{ color: 'var(--t-text-secondary)' }}>
                                        <span>TASK QUEUE ({queueData.queue.length})</span>
                                        <div className="flex gap-2">
                                            <button onClick={handlePauseToggle} className={`p-1 rounded hover:bg-white/10 ${queueData.is_paused ? 'text-amber-400' : 'text-slate-400'}`}>
                                                {queueData.is_paused ? <PlayIcon /> : <PauseIcon />}
                                            </button>
                                            <button onClick={handleCancelAll} className="p-1 rounded hover:bg-white/10 text-rose-400" title="Cancel All"><Trash2Icon /></button>
                                        </div>
                                    </div>
                                    <div className="flex-1 overflow-y-auto p-2 space-y-2">
                                        {queueData.is_paused && <div className="bg-amber-900/20 text-amber-500 border border-amber-900/40 p-2 rounded text-xs text-center mb-2">Queue is Paused</div>}
                                        {queueData.current_task && (
                                            <div className="bg-indigo-500/10 border border-indigo-500/25 p-2 rounded flex flex-col gap-1">
                                                <div className="flex items-center justify-between">
                                                    <div className="text-[10px] text-indigo-400 font-bold uppercase">Currently Running</div>
                                                    <button onClick={handleKillCurrent} className="p-0.5 rounded text-rose-500 hover:bg-rose-500/20 transition-colors" title="Kill"><OctagonIcon /></button>
                                                </div>
                                                <div className="text-sm truncate" style={{ color: 'var(--t-text-primary)' }}>{queueData.current_task.name}</div>
                                                {activeTask?.progress != null && (
                                                    <div className="w-full h-1 bg-black/40 rounded-full mt-1 overflow-hidden">
                                                        <div className="h-full bg-indigo-500 transition-all" style={{ width: `${activeTask.progress}%` }} />
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                        {queueData.queue.map(t => (
                                            <div key={t.id} className="gsb-queue-item border rounded p-2 flex justify-between items-center group">
                                                <span className="text-xs truncate pr-2" style={{ color: 'var(--t-text-secondary)' }}>{t.name}</span>
                                                <button onClick={() => handleDeleteTask(t.id)} className="text-slate-600 hover:text-rose-400 opacity-0 group-hover:opacity-100 transition-opacity"><XIcon /></button>
                                            </div>
                                        ))}
                                        {queueData.queue.length === 0 && !queueData.current_task && <div className="italic text-xs text-center mt-4" style={{ color: 'var(--t-text-muted)' }}>Queue is empty</div>}
                                    </div>
                                </div>
                            </div>
                        </motion.div>
                    )}
                </AnimatePresence>

                {/* Always visible Bottom Bar */}
                <div 
                    className={`w-full backdrop-blur-xl border-t flex items-center justify-between px-4 pointer-events-auto transition-all cursor-pointer group relative z-[150] ${
                        isGlass
                            ? 'bg-white/5 border-white/10 shadow-none hover:bg-white/10'
                            : 'bg-slate-950/90 border-slate-800 hover:bg-slate-900'
                    }`}
                    style={{ height: `${globalSettings?.statusBarHeight ?? 48}px` }}
                    onClick={() => setExpanded(!expanded)}
                >
                    <div 
                        id="status-bar-portal-target" 
                        className="flex-1 h-full flex items-center overflow-hidden cursor-pointer relative z-[140]"
                    ></div>

                    <div className={`flex items-center gap-2 md:gap-4 pl-2 md:pl-4 border-l ml-2 md:ml-4 h-full flex-shrink-0 ${isGlass ? 'border-white/10' : 'border-slate-800'}`}>
                        {activeTask ? (
                            <div className="flex items-center gap-2 md:gap-3 w-32 md:w-48 shrink-0">
                                <div className="w-4 h-4 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin"></div>
                                <div className="flex-1 flex flex-col gap-1">
                                    <div className="text-[10px] text-indigo-400 font-bold uppercase truncate">{activeTask.message}</div>
                                    {activeTask.progress != null && (
                                        <div className="w-full h-1 bg-slate-800 rounded-full overflow-hidden">
                                            <div className="h-full bg-indigo-500 transition-all duration-300" style={{ width: `${activeTask.progress}%` }}></div>
                                        </div>
                                    )}
                                </div>
                            </div>
                        ) : (
                            <div className="text-[10px] font-bold uppercase tracking-widest text-slate-600 flex items-center gap-2">
                                <div className="w-2 h-2 rounded-full bg-slate-800"></div>
                                <span className="hidden sm:inline">Idle</span>
                            </div>
                        )}
                        
                        <div className={`text-slate-500 transition-transform duration-300 ${expanded ? 'rotate-180 text-indigo-400' : 'group-hover:text-white'}`}>
                            <ChevronUpIcon />
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
