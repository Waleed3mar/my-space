import React, { useState, useEffect, useMemo, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { API_BASE } from "../../config";
import { confirmActivity, notifyActivity } from "../../lib/activityCenter";

export function PerchanceDashboard({ isActive, enableAnimations = true }) {
  const [sessions, setSessions] = useState([]);
  const [selectedSession, setSelectedSession] = useState(null);
  const [activeImage, setActiveImage] = useState(null);
  const [displayedCount, setDisplayedCount] = useState(70);
  const lastFetchErrorRef = useRef("");

  const fetchSessions = async () => {
    try {
      const res = await fetch(`${API_BASE}/api/tools/perchance`);
      if (!res.ok) throw new Error(`Session list request failed (${res.status})`);
      const data = await res.json();
      setSessions(Array.isArray(data) ? data : []);
      lastFetchErrorRef.current = "";
    } catch (err) {
      console.error("Error fetching sessions:", err);
      if (lastFetchErrorRef.current !== err.message) {
        lastFetchErrorRef.current = err.message;
        notifyActivity({ level: 'error', source: 'Creative Suite', title: 'Perchance sessions unavailable', message: err.message || 'Could not load sessions.' });
      }
    }
  };

  useEffect(() => {
    if (!isActive) return undefined;
    const poll = () => {
      if (!document.hidden) fetchSessions();
    };
    poll();
    const interval = setInterval(poll, 5000);
    document.addEventListener('visibilitychange', poll);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [isActive]);

  const openSession = async (id) => {
    try {
        const res = await fetch(`${API_BASE}/api/tools/perchance/${id}`);
        if (!res.ok) throw new Error(`Session detail request failed (${res.status})`);
        const data = await res.json();
        const images = Array.isArray(data?.images) ? data.images : [];
        const initialImages = [...images].sort((a, b) => b.id - a.id);
        setSelectedSession({ ...data, images });
        setActiveImage(initialImages[0] || null);
        setDisplayedCount(70);
    } catch (err) {
        console.error("Error fetching session details:", err);
        notifyActivity({ level: 'error', source: 'Creative Suite', title: 'Perchance session unavailable', message: err.message || 'Could not load session details.' });
    }
  };

  // --- Logic for Detail Overlay (Moved from misplaced location) ---
  // Lazy Loading & Sorting
  const loadMoreRef = useRef(null);

  const sortedImages = useMemo(() => {
      if (!selectedSession || !Array.isArray(selectedSession.images)) return [];
      return [...selectedSession.images].sort((a, b) => b.id - a.id);
  }, [selectedSession]);

  const visibleImages = useMemo(() => {
      return sortedImages.slice(0, displayedCount);
  }, [sortedImages, displayedCount]);

  useEffect(() => {
     if (!loadMoreRef.current) return;
     const observer = new IntersectionObserver((entries) => {
         if (entries[0].isIntersecting && displayedCount < sortedImages.length) {
             setDisplayedCount(prev => prev + 70);
         }
     }, { rootMargin: '300px' });
     observer.observe(loadMoreRef.current);
     return () => observer.disconnect();
  }, [displayedCount, sortedImages.length]);

  const getActiveMeta = () => {
      // If no session selected, return empty
      if (!selectedSession) return {};
      
      // If active image has metadata, use it, else session defaults
      // Fallback: use selectedSession itself if no active image override
      try {
          // Parse metadata from the active image JSON string
          const imgMeta = (activeImage && activeImage.metadata) ? JSON.parse(activeImage.metadata) : {};
          
          return {
              // Prioritize image-specific data. If missing, show N/A to indicate it's not linked to this image
              // The user wants to see the specific seed/prompt for the image.
              prompt: imgMeta.prompt || "", 
              negative_prompt: imgMeta.negative_prompt || "",
              seed: imgMeta.seed || selectedSession.seed || "N/A",
              generator_url: selectedSession.generator_url 
          };
      } catch (e) {
          console.error("Error parsing image metadata", e);
          return { prompt: "Error parsing metadata", seed: "Error" };
      }
  };

  const displayMeta = getActiveMeta();

  const handleDelete = async () => {
      const confirmed = await confirmActivity('This removes the Perchance session and its imported session record.', {
          title: 'Delete Perchance session?',
          confirmLabel: 'Delete session',
          tone: 'danger',
      });
      if (!confirmed) return;
      try {
          const res = await fetch(`${API_BASE}/api/tools/perchance/${selectedSession.id}`, { method: 'DELETE' });
          if (res.ok) {
              setSelectedSession(null);
              fetchSessions();
              window.dispatchEvent(new Event('media-needs-refresh'));
              notifyActivity({ level: 'success', source: 'Creative Suite', title: 'Perchance session deleted', message: 'The session was removed.' });
          } else {
              throw new Error(`Delete failed (${res.status})`);
          }
      } catch (e) {
          console.error(e);
          notifyActivity({ level: 'error', source: 'Creative Suite', title: 'Delete failed', message: e.message || 'Could not delete the session.' });
      }
  };
  // ---------------------------------------------------------------

  return (
    <div className="section-theme-surface tools-theme-surface flex flex-col h-full p-3 sm:p-4 lg:p-6 gap-3 sm:gap-4 lg:gap-6 relative">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-indigo-500/30 pb-3 sm:pb-4">
        <h2 className="text-2xl sm:text-3xl font-bold tracking-tighter text-indigo-400">PERCHANCE <span className="text-white text-base sm:text-lg font-normal opacity-50">Creative Suite</span></h2>
        <div className="max-w-full truncate text-xs text-indigo-300 bg-indigo-500/10 px-3 py-1 rounded-full border border-indigo-500/20">
            Link Output Folder to: backend/tools_data/perchance
        </div>
      </div>

      {/* Grid of Sessions */}
      <div className="flex-1 overflow-y-auto pr-1 sm:pr-2 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4 auto-rows-max pb-20">
        {sessions.map((session, index) => (
            <motion.div
                key={session.id}
                initial={enableAnimations ? { opacity: 0, y: 20 } : false}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: enableAnimations ? 0.18 : 0, delay: enableAnimations ? Math.min(index, 10) * 0.04 : 0 }}
                className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden group cursor-pointer hover:border-indigo-500/50 hover:shadow-lg hover:shadow-indigo-500/10 transition-all"
                onClick={() => openSession(session.id)}
            >
                <div className="aspect-square bg-slate-800 relative overflow-hidden">
                    {session.thumbnail ? (
                        <img 
                            src={`${API_BASE}/api/serve?filepath=${encodeURIComponent(session.thumbnail)}`}
                            alt={session.title}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                        />
                    ) : (
                        <div className="w-full h-full flex items-center justify-center text-slate-700">No Image</div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-transparent to-transparent opacity-60"/>
                </div>
                <div className="p-3">
                    <h3 className="font-bold text-slate-100 truncate">{session.title || "Untitled"}</h3>
                    <p className="text-xs text-slate-500 truncate mt-1">{session.prompt}</p>
                    <div className="flex justify-between items-center mt-2">
                         <span className="text-[10px] text-indigo-400 bg-indigo-400/10 px-1.5 py-0.5 rounded">{new Date(session.created_at).toLocaleDateString()}</span>
                    </div>
                </div>
            </motion.div>
        ))}
        {sessions.length === 0 && (
            <div className="col-span-full h-64 flex flex-col items-center justify-center text-slate-600 border-2 border-dashed border-slate-800 rounded-xl">
                <div className="text-4xl mb-4 opacity-50">🎨</div>
                <p>No creative sessions found.</p>
                <p className="text-sm mt-2">Use the Browser Extension to send data here.</p>
            </div>
        )}
      </div>

      {/* Detail Overlay */}
      <AnimatePresence>
        {selectedSession && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 lg:p-8">
                <motion.div 
                    initial={enableAnimations ? { opacity: 0 } : false} animate={{ opacity: 1 }} exit={enableAnimations ? { opacity: 0 } : undefined}
                    transition={{ duration: enableAnimations ? 0.16 : 0 }}
                    className="absolute inset-0 bg-black/90 backdrop-blur-sm"
                    onClick={() => setSelectedSession(null)}
                />
                
                <motion.div 
                    initial={enableAnimations ? { opacity: 0, scale: 0.95 } : false} animate={{ opacity: 1, scale: 1 }} exit={enableAnimations ? { opacity: 0, scale: 0.95 } : undefined}
                    transition={{ duration: enableAnimations ? 0.18 : 0 }}
                    className="bg-slate-900 border border-slate-700 w-full max-w-6xl h-[92vh] md:h-[85vh] rounded-[var(--ui-radius-lg)] shadow-2xl z-10 flex flex-col md:flex-row overflow-hidden relative"
                >
                         {/* Close Button */}
                        <button 
                            onClick={() => setSelectedSession(null)}
                            className="absolute top-4 right-4 z-50 p-2 bg-black/50 hover:bg-white/20 rounded-full text-white/50 hover:text-white transition-colors"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                        </button>

                        {/* Sidebar Info */}
                        <div className="w-full md:w-80 max-h-[42%] md:max-h-none bg-slate-950 border-b md:border-b-0 md:border-r border-slate-800 p-4 sm:p-5 md:p-6 flex flex-col gap-4 md:gap-6 overflow-y-auto">
                            <div>
                                <h2 className="text-2xl font-bold text-white mb-2">{selectedSession.title}</h2>
                                <p className="text-xs text-slate-500">{new Date(selectedSession.created_at).toLocaleString()}</p>
                            </div>

                            <div className="space-y-6">
                                {/* Image Specific Details */}
                                <div>
                                    <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-3 border-b border-slate-800 pb-1">Current Image Details</h3>
                                    
                                    <div className="mb-4">
                                        <label className="text-[10px] text-indigo-400 font-bold uppercase">Prompt</label>
                                        <div className="text-xs text-slate-300 mt-1 bg-slate-900 p-2 rounded border border-slate-800 max-h-32 overflow-y-auto">
                                            {displayMeta.prompt || <span className="text-slate-600 italic">No specific prompt</span>}
                                        </div>
                                    </div>

                                    {displayMeta.negative_prompt && (
                                        <div className="mb-4">
                                            <label className="text-[10px] text-rose-400 font-bold uppercase">Negative</label>
                                            <p className="text-xs text-slate-400 mt-1 bg-slate-900 p-2 rounded border border-slate-800">{displayMeta.negative_prompt}</p>
                                        </div>
                                    )}

                                    <div className="grid grid-cols-2 gap-2">
                                        <div>
                                            <label className="text-[10px] text-slate-500 font-bold uppercase">Seed</label>
                                            <p className="text-xs text-white font-mono bg-slate-900 px-2 py-1 rounded border border-slate-800">
                                                {displayMeta.seed}
                                            </p>
                                        </div>
                                    </div>
                                </div>

                                {/* General Session Details (Collapsible) */}
                                <div className="border-t border-slate-800 pt-4">
                                    <details className="group">
                                        <summary className="flex items-center justify-between cursor-pointer list-none text-xs font-bold text-slate-400 uppercase tracking-wider hover:text-indigo-400 transition-colors">
                                            <span>General Session Data</span>
                                            <span className="transition-transform group-open:rotate-180">▼</span>
                                        </summary>
                                        
                                        <div className="mt-4 space-y-3 pl-2">
                                            <div>
                                                <label className="text-[10px] text-slate-500 font-bold uppercase">Session Prompt</label>
                                                <div className="text-xs text-slate-400 mt-1 p-2 bg-slate-950 rounded border border-slate-800/50">
                                                    {selectedSession.prompt || "N/A"}
                                                </div>
                                            </div>
                                            
                                            {selectedSession.negative_prompt && (
                                                <div>
                                                    <label className="text-[10px] text-slate-500 font-bold uppercase">Session Negative</label>
                                                    <div className="text-xs text-slate-400 mt-1 p-2 bg-slate-950 rounded border border-slate-800/50">
                                                        {selectedSession.negative_prompt}
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    </details>
                                </div>
                                
                                <div className="pt-2">
                                     <label className="text-[10px] text-slate-600 font-bold uppercase">Source</label>
                                     <a href={selectedSession.generator_url} target="_blank" rel="noreferrer" className="text-xs text-blue-500 hover:text-blue-400 hover:underline block truncate mt-1">
                                        {selectedSession.generator_url || "Unknown Source"} ↗
                                     </a>
                                </div>
                            </div>

                            <div className="mt-auto pt-6 border-t border-slate-800">
                                 <button 
                                    onClick={handleDelete}
                                    className="w-full flex items-center justify-center gap-2 bg-rose-500/10 hover:bg-rose-500/20 text-rose-500 hover:text-rose-400 py-3 rounded-lg transition-colors text-sm font-semibold"
                                >
                                    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>
                                    Delete Session
                                </button>
                            </div>
                        </div>

                        {/* Image Grid */}
                        <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4 md:p-6 bg-slate-900">
                             <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 sm:gap-4">
                                {visibleImages.map((img) => (
                                    <div 
                                        key={img.id} 
                                        className={`rounded-lg overflow-hidden border bg-black/50 cursor-pointer transition-all ${activeImage && activeImage.id === img.id ? 'border-indigo-500 ring-2 ring-indigo-500/50' : 'border-slate-800 hover:border-slate-600'}`}
                                        onClick={() => setActiveImage(img)}
                                    >
                                        <img 
                                            src={`${API_BASE}/api/serve?filepath=${encodeURIComponent(img.file_path)}`}
                                            className="w-full h-auto object-cover"
                                            loading="lazy"
                                        />
                                        <div className="p-2 text-xs text-slate-600 font-mono truncate">{img.file_path.split(/[\\/]/).pop()}</div>
                                    </div>
                                ))}
                             </div>
                             
                             {/* Infinite Scroll Trigger */}
                             {sortedImages.length > 0 && displayedCount < sortedImages.length && (
                                 <div ref={loadMoreRef} className="h-20 w-full flex items-center justify-center mt-4">
                                     <div className="w-8 h-8 border-4 border-indigo-500/30 border-t-indigo-500 rounded-full animate-spin"></div>
                                 </div>
                             )}
                        </div>
                </motion.div>
            </div>
        )}
      </AnimatePresence>
    </div>
  );
}
