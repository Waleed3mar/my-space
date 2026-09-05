import { useState, useEffect, useMemo } from 'react';
import { API_BASE } from '../../config';

// Reusing Icons
const PlayIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>;
const PauseIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg>;
const Trash2Icon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>;
const CheckCircleIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>;

function parseSmartTime(timeStr) {
    try {
        if (!timeStr) return null;
        const cleanStr = timeStr.toString().replace(':', '.').replace(',', '.');
        const parts = cleanStr.split('.').map(Number);
        if (parts.some(isNaN)) return null;

        let h = 0, m = 0, s = 0;
        if (parts.length === 1) s = parts[0];
        else if (parts.length === 2) { m = parts[0]; s = parts[1]; }
        else if (parts.length === 3) { h = parts[0]; m = parts[1]; s = parts[2]; }
        else return null;

        if (s >= 60) { m += Math.floor(s / 60); s = s % 60; }
        if (m >= 60) { h += Math.floor(m / 60); m = m % 60; }

        return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    } catch {
        return null;
    }
}

export function VideoEater() {
    const [editorText, setEditorText] = useState(() => localStorage.getItem('videoEaterScript') || "");
    const [history, setHistory] = useState([]);
    const [queueData, setQueueData] = useState({ queue: [], active: 0, max_concurrent: 1 });

    // Save editor content on change
    useEffect(() => {
        localStorage.setItem('videoEaterScript', editorText);
    }, [editorText]);

    // Fetch History & Queue
    const fetchHistory = async () => {
        try {
            const hRes = await fetch(`${API_BASE}/api/tools/video_eater/history`);
            if (hRes.ok) setHistory(await hRes.json());
            
            const qRes = await fetch(`${API_BASE}/api/tasks`);
            if (qRes.ok) setQueueData(await qRes.json());
        } catch (e) {
            console.error('Failed to fetch history', e);
        }
    };

    const clearHistory = async () => {
        if (!confirm("Are you sure you want to wipe all download history?")) return;
        try {
            await fetch(`${API_BASE}/api/tools/video_eater/history`, { method: 'DELETE' });
            fetchHistory();
        } catch (e) {
            console.error('Failed to clear history', e);
        }
    };

    const handleDownloadNow = async () => {
        // Enqueue valid segments not yet processed
        if (!parsedTree || parsedTree.length === 0) return;
        
        let processed = false;
        for (const job of parsedTree) {
            const { url, globalTag, segments } = job;
            // Filter out segments that are already pending/running/done
            const newSegments = segments.filter(seg => {
                const isCompleted = history.some(h => h.url === url && Math.abs(h.start_time - seg.start) < 2 && Math.abs(h.end_time - seg.end) < 2 && h.status === 'completed');
                const isDownloading = queueData.queue.some(q => q.name.includes(seg.start) && q.name.includes(seg.end));
                const inHistoryQueue = history.some(h => h.url === url && Math.abs(h.start_time - seg.start) < 2 && Math.abs(h.end_time - seg.end) < 2 && h.status !== 'error');
                return !isCompleted && !isDownloading && !inHistoryQueue;
            });

            if (newSegments.length > 0) {
                try {
                    await fetch(`${API_BASE}/api/tools/video_eater/eat`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ url, global_tag: globalTag, segments: newSegments.map(s => ({start: s.start, end: s.end, tag: s.tag})) })
                    });
                    processed = true;
                } catch { console.error('Enqueuing failed'); }
            }
        }
        
        // Always ensure queue is unpaused when manually triggered
        if (queueData.is_paused) {
            try {
                await fetch(`${API_BASE}/api/tasks/resume`, { method: 'POST' });
            } catch (e) {
                console.error('Failed to resume', e);
            }
        }
        
        if (processed) {
            fetchHistory();
        } else {
            alert("No new segments to download. Everything staged is already in history or queue.");
        }
    };

    const handleRedownload = async (url, globalTag, segment) => {
        try {
            await fetch(`${API_BASE}/api/tools/video_eater/eat`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ 
                    url, 
                    global_tag: globalTag, 
                    segments: [{start: segment.start, end: segment.end, tag: segment.tag}] 
                })
            });
            if (queueData.is_paused) {
                await fetch(`${API_BASE}/api/tasks/resume`, { method: 'POST' });
            }
            fetchHistory();
        } catch { console.error('Enqueuing failed'); }
    };

    const togglePause = async () => {
        try {
            const endpoint = queueData.is_paused ? 'resume' : 'pause';
            await fetch(`${API_BASE}/api/tasks/${endpoint}`, { method: 'POST' });
            fetchHistory();
        } catch (e) {
            console.error('Failed to toggle pause', e);
        }
    };

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- initial async hydration for history and queue state
        fetchHistory();
        const interval = setInterval(fetchHistory, 10000); // slow poll — WS handles live updates
        return () => clearInterval(interval);
    }, []);

    // Config Concurrency
    const updateConcurrency = async (val) => {
        try {
            await fetch(`${API_BASE}/api/tasks/concurrency`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ max_concurrent: val })
            });
            fetchHistory();
        } catch (e) {
            console.error('Failed to update concurrency', e);
        }
    };

    // Client Side Parser
    // eslint-disable-next-line react-hooks/preserve-manual-memoization -- parsing is intentionally cached between frequent polling renders
    const parsedTree = useMemo(() => {
        const lines = editorText.split('\n');
        const newJobs = [];
        let currentJob = null;

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i].trim();
            if (!line) continue;
            
            // Check if line is a URL
            if (line.startsWith('http')) {
                if (currentJob) newJobs.push(currentJob);
                currentJob = { url: line, globalTag: "NoTag", segments: [], errors: [] };
                continue;
            }

            if (!currentJob) {
                // Ignore lines before the first URL
                continue;
            }

            // Check if global tag (no numbers at beginning)
            if (currentJob.segments.length === 0 && isNaN(Number(line[0]))) {
                currentJob.globalTag = line;
                continue;
            }

            // Segment processing
            const parts = line.split(/[ \t]+/);
            if (parts.length >= 2) {
                const sRaw = parts[0];
                const eRaw = parts[1];
                const localTag = parts.slice(2).join(' ').trim() || null;

                const sTime = parseSmartTime(sRaw);
                const eTime = parseSmartTime(eRaw);

                if (!sTime || !eTime) {
                    currentJob.errors.push({ lineIndex: i, text: "Invalid time format (Use 1.20, 2:30:15, etc.)" });
                } else {
                    currentJob.segments.push({ lineIndex: i, rawStart: sRaw, rawEnd: eRaw, start: sTime, end: eTime, tag: localTag });
                }
            } else {
                currentJob.errors.push({ lineIndex: i, text: "Segment requires at least Start and End times separated by space" });
            }
        }
        if (currentJob) newJobs.push(currentJob);

        return newJobs;
    }, [editorText]);


    // UI Formatting functions
    const cleanCompletedLines = () => {
        const lines = editorText.split('\n');
        
        const remainingLines = lines.filter((line, i) => {
            let shouldRemove = false;
            // Check all jobs to see if this line is a completed segment
            for (const job of parsedTree) {
                const seg = job.segments.find(sg => sg.lineIndex === i);
                if (seg) {
                    const isCompleted = history.some(h => h.url === job.url && h.start_time === seg.start && h.end_time === seg.end && h.status === 'completed');
                    if (isCompleted) {
                        shouldRemove = true;
                        break;
                    }
                }
            }
            return !shouldRemove;
        });

        setEditorText(remainingLines.join('\n'));
    };

    return (
        <div className="flex h-full w-full bg-[#0a0f18] text-slate-300 grid grid-cols-3 gap-4 p-4 overflow-hidden">
            {/* Panel 1: Code Editor */}
            <div className="col-span-1 bg-slate-900/50 border border-slate-800 rounded-xl overflow-hidden flex flex-col">
                <div className="bg-slate-950 px-4 py-3 border-b border-slate-800 flex justify-between items-center">
                    <span className="font-bold text-sm tracking-widest text-indigo-400">1. SCRIPT EDITOR</span>
                    <button onClick={cleanCompletedLines} className="bg-indigo-600/20 text-indigo-400 border border-indigo-600/30 hover:bg-indigo-600 hover:text-white px-3 py-1 text-xs rounded-lg transition-colors flex items-center gap-2">
                        <Trash2Icon /> Clean Completed
                    </button>
                </div>
                <div className="flex-1 relative font-mono text-sm leading-6 flex overflow-hidden">
                    {/* Line Numbers */}
                    <div className="w-12 bg-slate-950 border-r border-slate-800 shrink-0 text-right pr-3 pt-3 text-slate-600 select-none overflow-hidden h-full">
                        {editorText.split('\n').map((_, i) => (
                            <div key={i}>{i + 1}</div>
                        ))}
                    </div>
                    <textarea 
                        value={editorText}
                        onChange={(e) => setEditorText(e.target.value)}
                        placeholder={"https://example.com/video1\nGlobalTag\n1.20 2.30 local_tag\n15.5 20.0\n\nhttps://example.com/video2\nNewTag\n3.00 4.00"}
                        className="flex-1 bg-transparent p-3 outline-none resize-none overflow-y-auto whitespace-pre h-full"
                        spellCheck={false}
                    />
                </div>
            </div>

            {/* Panel 2: Staging & Live Preview */}
            <div className="col-span-1 bg-slate-900/50 border border-slate-800 rounded-xl overflow-hidden flex flex-col">
                <div className="bg-slate-950 px-4 py-3 border-b border-slate-800">
                    <span className="font-bold text-sm tracking-widest text-indigo-400">2. STAGING TREE</span>
                </div>
                <div className="flex-1 p-4 overflow-y-auto w-full font-mono text-xs">
                    {parsedTree.length === 0 ? (
                        <div className="text-slate-600 italic mb-4">Awaiting URL...</div>
                    ) : (
                        parsedTree.map((job, jobIdx) => (
                            <div key={jobIdx} className="mb-8">
                                <div className="mb-4 bg-slate-950 p-3 rounded-md border border-slate-800">
                                    <div className="flex flex-col gap-1 mb-2">
                                        <span className="text-slate-500 uppercase font-black text-[10px]">Source URL #{jobIdx + 1}</span>
                                        <span className="text-indigo-400 break-all">{job.url}</span>
                                    </div>
                                    <div className="flex flex-col gap-1">
                                        <span className="text-slate-500 uppercase font-black text-[10px]">Global Tag</span>
                                        <span className="text-teal-400 font-bold">{job.globalTag}</span>
                                    </div>
                                </div>

                                {job.errors.map((err, i) => (
                                    <div key={i} className="bg-rose-900/20 border border-rose-500/30 text-rose-400 p-2 rounded mb-2 flex flex-col gap-1">
                                        <span className="font-bold text-[10px]">LINE {err.lineIndex + 1} ERROR</span>
                                        <span>{err.text}</span>
                                    </div>
                                ))}

                                <div className="space-y-2 relative before:absolute before:inset-y-0 before:left-4 before:w-px before:bg-slate-800 pl-8">
                                    {job.segments.map((s, i) => {
                                        const isCompleted = history.some(h => h.url === job.url && h.start_time === s.start && h.end_time === s.end && h.status === 'completed');
                                        const isError = history.some(h => h.url === job.url && h.start_time === s.start && h.end_time === s.end && h.status === 'error');
                                        const inQueue = queueData.queue.some(q => q.name.includes(s.start) && q.name.includes(s.end));

                                        return (
                                        <div key={i} className={`relative p-3 rounded-lg border ${isCompleted ? 'bg-emerald-900/20 border-emerald-500/20' : isError ? 'bg-rose-900/20 border-rose-500/20' : inQueue ? 'bg-indigo-900/20 border-indigo-500/50' : 'bg-slate-950 border-slate-800'}`}>
                                            <div className="absolute top-1/2 -left-4 w-4 h-px bg-slate-800"></div>
                                            <div className="flex justify-between items-center mb-1">
                                                <div className="flex items-center gap-2">
                                                    {isCompleted && <CheckCircleIcon className="text-emerald-400" />}
                                                    <span className="font-bold text-slate-300">Slice #{i+1}</span>
                                                    {(isCompleted || isError) && (
                                                        <button 
                                                            onClick={() => handleRedownload(job.url, job.globalTag, s)}
                                                            className="ml-2 text-indigo-400 hover:text-indigo-300 hover:bg-indigo-500/20 p-1 rounded transition-colors"
                                                            title="Redownload this segment"
                                                        >
                                                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="w-3.5 h-3.5"><polyline points="1 4 1 10 7 10"></polyline><polyline points="23 20 23 14 17 14"></polyline><path d="M20.49 9A9 9 0 0 0 5.64 5.64L1 10M23 14l-4.64 4.36A9 9 0 0 1 3.51 15"></path></svg>
                                                        </button>
                                                    )}
                                                </div>
                                                <span className={`text-[10px] uppercase font-bold px-2 py-0.5 rounded ${isCompleted ? 'bg-emerald-500/20 text-emerald-400' : isError ? 'bg-rose-500/20 text-rose-400' : inQueue ? 'bg-indigo-500/20 text-indigo-400' : 'bg-slate-800 text-slate-500'}`}>
                                                    {isCompleted ? 'DONE' : isError ? 'FAILED' : inQueue ? 'QUEUED' : 'STAGED'}
                                                </span>
                                            </div>
                                            <div className="flex items-center justify-between mt-2">
                                                <div className="flex items-center gap-2 text-slate-400">
                                                    <div className="bg-slate-900 px-2 py-1 rounded text-teal-400 font-bold">{s.start}</div>
                                                    <span>→</span>
                                                    <div className="bg-slate-900 px-2 py-1 rounded text-rose-400 font-bold">{s.end}</div>
                                                </div>
                                                {s.tag && <div className="text-[10px] bg-sky-900/30 text-sky-400 border border-sky-800/50 px-2 rounded-full font-bold">{s.tag}</div>}
                                            </div>
                                        </div>
                                    )})}
                                </div>
                            </div>
                        ))
                    )}
                </div>
            </div>

            {/* Panel 3: Task Manager */}
            <div className="col-span-1 bg-slate-900/50 border border-slate-800 rounded-xl overflow-hidden flex flex-col">
                <div className="bg-slate-950 px-4 py-3 border-b border-slate-800 flex justify-between items-center">
                    <span className="font-bold text-sm tracking-widest text-indigo-400 flex items-center gap-2">
                        {queueData.is_paused ? <PauseIcon /> : <PlayIcon />}
                        QUEUE
                    </span>
                    <div className="flex items-center gap-2">
                        <button onClick={handleDownloadNow} className="flex items-center gap-1.5 px-3 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded shadow-lg shadow-emerald-900/50 transition-colors font-bold text-xs" title="Download Staged Items">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                            DOWNLOAD NOW
                        </button>
                        
                        <button onClick={togglePause} className={`p-1.5 rounded transition-colors border border-slate-700 hover:bg-slate-800 ${queueData.is_paused ? 'text-emerald-400' : 'text-amber-400'}`} title={queueData.is_paused ? 'Queue Paused' : 'Pause Queue Processing'}>
                            {queueData.is_paused ? <PlayIcon /> : <PauseIcon />}
                        </button>
                        
                        <div className="w-px h-4 bg-slate-800 mx-1"></div>
                        <span className="text-slate-500 text-xs">Threads:</span>
                        <input 
                            type="number" min="1" max="10" 
                            value={queueData.max_concurrent} 
                            onChange={(e) => updateConcurrency(parseInt(e.target.value) || 1)}
                            className="w-10 bg-slate-900 border border-slate-800 rounded p-1 outline-none text-slate-300 text-center text-xs"
                        />
                    </div>
                </div>
                <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-2">
                    <div className="text-xs font-bold text-slate-500 mb-2 uppercase tracking-widest">Active Server Queue ({queueData.queue.length})</div>
                    {queueData.queue.map(t => (
                        <div key={t.id} className="bg-indigo-950/20 border border-indigo-900 p-2 rounded text-xs flex items-center justify-between">
                            <span className="text-indigo-400 truncate">{t.name}</span>
                        </div>
                    ))}
                    {queueData.queue.length === 0 && <span className="text-slate-600 text-xs italic">No active downloads</span>}
                    
                    <div className="flex items-center justify-between text-xs font-bold text-slate-500 mt-6 mb-2 uppercase tracking-widest">
                        <span>Historical Downloads</span>
                        {history.length > 0 && (
                        <button onClick={clearHistory} className="text-rose-400 hover:bg-rose-500/20 p-1.5 rounded transition-colors" title="Wipe History">
                            <Trash2Icon />
                        </button>
                        )}
                    </div>
                    {history.slice(0, 50).map(h => (
                        <div key={h.hash_id} className="bg-slate-950 border border-slate-800 p-2 rounded text-xs flex flex-col gap-1">
                            <div className="flex justify-between items-center">
                                <span className={`font-bold ${h.status === 'completed' ? 'text-emerald-400' : h.status === 'error' ? 'text-rose-400' : 'text-slate-300'}`}>{h.status.toUpperCase()}</span>
                                <span className="text-slate-500">{new Date(h.created_at).toLocaleTimeString()}</span>
                            </div>
                            <div className="text-slate-400 truncate">{h.url}</div>
                            <div className="flex justify-between font-mono text-slate-500 mt-1">
                                <span>{h.start_time} - {h.end_time}</span>
                                <span>{h.tag}</span>
                            </div>
                        </div>
                    ))}
                </div>
            </div>
        </div>
    );
}
