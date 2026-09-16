import { useState, useEffect, useMemo, useRef } from 'react';
import { API_BASE } from '../../config';
import { confirmActivity, notifyActivity } from '../../lib/activityCenter';

// Reusing Icons
const PlayIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>;
const PauseIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg>;
const Trash2Icon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>;
const CheckCircleIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>;

function parseSmartTime(timeStr) {
    try {
        if (!timeStr) return null;
        const raw = timeStr.toString().trim().replace(',', '.');
        let h = 0, m = 0, s = 0;

        if (raw.includes(':')) {
            const parts = raw.split(':');
            if (parts.length === 2) {
                m = Number(parts[0]);
                s = Number(parts[1]);
            } else if (parts.length === 3) {
                h = Number(parts[0]);
                m = Number(parts[1]);
                s = Number(parts[2]);
            } else return null;
        } else {
            const parts = raw.split('.');
            if (parts.some(part => !/^\d+$/.test(part))) return null;
            const numbers = parts.map(Number);
            if (numbers.length === 1) s = numbers[0];
            else if (numbers.length === 2) [m, s] = numbers;
            else if (numbers.length === 3) [h, m, s] = numbers;
            else return null;
        }

        if (![h, m, s].every(value => Number.isFinite(value) && value >= 0)) return null;
        const total = h * 3600 + m * 60 + s;
        h = Math.floor(total / 3600);
        m = Math.floor((total % 3600) / 60);
        s = total % 60;
        const secondText = Number.isInteger(s)
            ? String(s).padStart(2, '0')
            : s.toFixed(3).replace(/0+$/, '').replace(/[.]$/, '').padStart(4, '0');
        return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${secondText}`;
    } catch {
        return null;
    }
}

function normalizedTimeToSeconds(value) {
    if (!value) return null;
    const parts = String(value).split(':').map(Number);
    if (parts.length !== 3 || parts.some(part => !Number.isFinite(part))) return null;
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
}

function taskMatchesSegment(task, url, start, end) {
    if (!task) return false;
    if (task.meta?.kind === 'video_eater') {
        return task.meta.url === url && task.meta.start === start && task.meta.end === end;
    }
    return task.name?.includes(start) && task.name?.includes(end);
}

export function VideoEater({ isActive = true }) {
    const [editorText, setEditorText] = useState(() => localStorage.getItem('videoEaterScript') || "");
    const [history, setHistory] = useState([]);
    const [queueData, setQueueData] = useState({ queue: [], active: 0, max_concurrent: 1 });
    const extensionInboxBusyRef = useRef(false);
    const extensionInboxSeenRef = useRef(localStorage.getItem('videoEaterExtensionInboxSeen') || '');

    // Save editor content on change
    useEffect(() => {
        localStorage.setItem('videoEaterScript', editorText);
    }, [editorText]);


    const fetchExtensionInbox = async () => {
        if (extensionInboxBusyRef.current) return;
        extensionInboxBusyRef.current = true;
        try {
            const res = await fetch(`${API_BASE}/api/settings/video_eater_extension_inbox`);
            if (!res.ok) return;
            const data = await res.json();
            if (!data?.value) return;

            let envelope;
            try {
                envelope = JSON.parse(data.value);
            } catch {
                return;
            }
            if (!envelope?.id || !envelope?.text || envelope.id === extensionInboxSeenRef.current) return;

            const incomingText = envelope.text.trim();
            if (!incomingText) return;
            setEditorText(current => current.trim()
                ? `${current.trimEnd()}\n\n${incomingText}`
                : incomingText
            );
            extensionInboxSeenRef.current = envelope.id;
            localStorage.setItem('videoEaterExtensionInboxSeen', envelope.id);

            await fetch(`${API_BASE}/api/settings/video_eater_extension_inbox`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ value: '' })
            });
        } catch (e) {
            console.error('Failed to receive Video Clipper payload', e);
        } finally {
            extensionInboxBusyRef.current = false;
        }
    };

    // Fetch History & Queue
    const fetchHistory = async () => {
        try {
            const hRes = await fetch(`${API_BASE}/api/tools/video_eater/history`);
            if (!hRes.ok) throw new Error(`History request failed (${hRes.status})`);
            const historyData = await hRes.json();
            setHistory(Array.isArray(historyData) ? historyData : []);
            
            const qRes = await fetch(`${API_BASE}/api/tasks`);
            if (!qRes.ok) throw new Error(`Task queue request failed (${qRes.status})`);
            const taskData = await qRes.json();
            setQueueData({
                ...taskData,
                queue: Array.isArray(taskData?.queue) ? taskData.queue : []
            });
        } catch (e) {
            console.error('Failed to fetch history', e);
        }
    };

    const clearHistory = async () => {
        const confirmed = await confirmActivity('This clears the Video Eater download-history records. Downloaded media files are not removed.', {
            title: 'Clear Video Eater history?',
            confirmLabel: 'Clear history',
            tone: 'danger',
        });
        if (!confirmed) return;
        try {
            const response = await fetch(`${API_BASE}/api/tools/video_eater/history`, { method: 'DELETE' });
            if (!response.ok) throw new Error(`History clear failed (${response.status})`);
            await fetchHistory();
            notifyActivity({ level: 'success', source: 'Creative Suite', title: 'Video Eater history cleared', message: 'Download history records were removed.' });
        } catch (e) {
            console.error('Failed to clear history', e);
            notifyActivity({ level: 'error', source: 'Creative Suite', title: 'History clear failed', message: e.message || 'Could not clear Video Eater history.' });
        }
    };

    const handleDownloadNow = async () => {
        // Enqueue valid segments not yet processed
        if (!parsedTree || parsedTree.length === 0) return;
        
        let queuedCount = 0;
        let failedCount = 0;
        for (const job of parsedTree) {
            const { url, globalTag, segments } = job;
            // Filter out segments that are already pending/running/done
            const newSegments = segments.filter(seg => {
                const isCompleted = history.some(h => h.url === url && h.start_time === seg.start && h.end_time === seg.end && h.status === 'completed');
                const isDownloading = [queueData.current_task, ...queueData.queue].some(q => taskMatchesSegment(q, url, seg.start, seg.end));
                const inHistoryQueue = history.some(h => h.url === url && h.start_time === seg.start && h.end_time === seg.end && h.status !== 'error');
                return !isCompleted && !isDownloading && !inHistoryQueue;
            });

            if (newSegments.length > 0) {
                try {
                    const response = await fetch(`${API_BASE}/api/tools/video_eater/eat`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ url, global_tag: globalTag, segments: newSegments.map(s => ({start: s.start, end: s.end, tag: s.tag})) })
                    });
                    if (!response.ok) throw new Error(`Queue request failed (${response.status})`);
                    queuedCount += newSegments.length;
                } catch (error) {
                    failedCount += newSegments.length;
                    console.error('Enqueuing failed', error);
                }
            }
        }
        
        // Always ensure queue is unpaused when manually triggered
        if (queueData.is_paused) {
            try {
                const response = await fetch(`${API_BASE}/api/tasks/resume`, { method: 'POST' });
                if (!response.ok) throw new Error(`Resume request failed (${response.status})`);
            } catch (e) {
                console.error('Failed to resume', e);
                notifyActivity({ level: 'error', source: 'Creative Suite', title: 'Queue resume failed', message: e.message || 'Could not resume the task queue.' });
            }
        }
        
        if (queuedCount > 0) {
            await fetchHistory();
            window.dispatchEvent(new Event('my-space-task-queue-changed'));
            notifyActivity({
                level: failedCount ? 'warning' : 'success',
                source: 'Creative Suite',
                title: failedCount ? 'Video Eater queued with issues' : 'Video Eater queued',
                message: failedCount ? `${queuedCount} segment(s) queued · ${failedCount} failed to queue` : `${queuedCount} segment(s) added to the task queue.`,
            });
        } else {
            notifyActivity({ level: 'info', source: 'Creative Suite', title: 'Nothing new to queue', message: 'Every valid staged segment is already queued or present in history.' });
        }
    };

    const handleRedownload = async (url, globalTag, segment) => {
        try {
            const response = await fetch(`${API_BASE}/api/tools/video_eater/eat`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ 
                    url, 
                    global_tag: globalTag, 
                    segments: [{start: segment.start, end: segment.end, tag: segment.tag}] 
                })
            });
            if (!response.ok) throw new Error(`Queue request failed (${response.status})`);
            if (queueData.is_paused) {
                const resumeResponse = await fetch(`${API_BASE}/api/tasks/resume`, { method: 'POST' });
                if (!resumeResponse.ok) throw new Error(`Resume request failed (${resumeResponse.status})`);
            }
            await fetchHistory();
            window.dispatchEvent(new Event('my-space-task-queue-changed'));
            notifyActivity({ level: 'success', source: 'Creative Suite', title: 'Segment requeued', message: `${segment.start} → ${segment.end}` });
        } catch (error) {
            console.error('Enqueuing failed', error);
            notifyActivity({ level: 'error', source: 'Creative Suite', title: 'Segment queue failed', message: error.message || 'Could not queue the segment.' });
        }
    };

    const togglePause = async () => {
        try {
            const endpoint = queueData.is_paused ? 'resume' : 'pause';
            const response = await fetch(`${API_BASE}/api/tasks/${endpoint}`, { method: 'POST' });
            if (!response.ok) throw new Error(`Queue ${endpoint} failed (${response.status})`);
            await fetchHistory();
        } catch (e) {
            console.error('Failed to toggle pause', e);
            notifyActivity({ level: 'error', source: 'Creative Suite', title: 'Queue control failed', message: e.message || 'Could not change queue state.' });
        }
    };

    useEffect(() => {
        if (!isActive) return undefined;
        const poll = () => {
            if (!document.hidden) fetchHistory();
        };
        poll();
        const interval = setInterval(poll, 10000); // fallback poll; global Activity Center handles live task feedback
        document.addEventListener('visibilitychange', poll);
        return () => {
            clearInterval(interval);
            document.removeEventListener('visibilitychange', poll);
        };
    }, [isActive]);


    useEffect(() => {
        if (!isActive) return undefined;
        const pollInbox = () => {
            if (!document.hidden) fetchExtensionInbox();
        };
        pollInbox();
        const interval = setInterval(pollInbox, 2500);
        document.addEventListener('visibilitychange', pollInbox);
        return () => {
            clearInterval(interval);
            document.removeEventListener('visibilitychange', pollInbox);
        };
    }, [isActive]);

    // Client Side Parser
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
                currentJob = { url: line, globalTag: "", segments: [], errors: [] };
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

                const startSeconds = normalizedTimeToSeconds(sTime);
                const endSeconds = normalizedTimeToSeconds(eTime);
                if (!sTime || !eTime) {
                    currentJob.errors.push({ lineIndex: i, text: "Invalid time format (Use 1.20, 2:30:15, etc.)" });
                } else if (startSeconds === null || endSeconds === null || endSeconds <= startSeconds) {
                    currentJob.errors.push({ lineIndex: i, text: "End time must be later than start time" });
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
        <div className="section-theme-surface tools-theme-surface video-eater-layout flex h-full w-full grid grid-cols-3 gap-4 p-4 overflow-hidden">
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
                                        const inQueue = [queueData.current_task, ...queueData.queue].some(q => taskMatchesSegment(q, job.url, s.start, s.end));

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
                        <span className="text-slate-500 text-xs" title="Serial execution keeps task progress and cancellation deterministic">Queue: Serial</span>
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
