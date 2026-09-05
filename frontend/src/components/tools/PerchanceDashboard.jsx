import React, { useState, useEffect, useMemo, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";

export function PerchanceDashboard({ isActive }) {
  const [sessions, setSessions] = useState([]);
  const [selectedSession, setSelectedSession] = useState(null);
  const [activeImage, setActiveImage] = useState(null);
  const [displayedCount, setDisplayedCount] = useState(70);

  const fetchSessions = async () => {
    try {
      const res = await fetch("http://localhost:8000/api/tools/perchance");
      const data = await res.json();
      setSessions(data);
    } catch (err) {
      console.error("Error fetching sessions:", err);
    }
  };

  useEffect(() => {
    if (isActive) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- refresh sessions when the tool tab becomes active
      fetchSessions();
      // Optional: Poll for updates
      const interval = setInterval(fetchSessions, 5000);
      return () => clearInterval(interval);
    }
  }, [isActive]);

  const openSession = async (id) => {
    try {
        const res = await fetch(`http://localhost:8000/api/tools/perchance/${id}`);
        const data = await res.json();
        const initialImages = [...(data.images || [])].sort((a, b) => b.id - a.id);
        setSelectedSession(data);
        setActiveImage(initialImages[0] || null);
        setDisplayedCount(70);
    } catch (err) {
        console.error("Error fetching session details:", err);
    }
  };

  // --- Logic for Detail Overlay (Moved from misplaced location) ---
  // Lazy Loading & Sorting
  const loadMoreRef = useRef(null);

  const sortedImages = useMemo(() => {
      if (!selectedSession || !selectedSession.images) return [];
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
      if (!confirm("Are you sure you want to delete this session?")) return;
      try {
          const res = await fetch(`http://localhost:8000/api/tools/perchance/${selectedSession.id}`, { method: 'DELETE' });
          if (res.ok) {
              setSelectedSession(null);
              fetchSessions();
          } else {
              alert("Failed to delete session");
          }
      } catch (e) {
          console.error(e);
          alert("Error deleting session");
      }
  };
  // ---------------------------------------------------------------

  return (
    <div className="flex flex-col h-full bg-slate-950 text-white p-6 gap-6 relative">
      <div className="flex items-center justify-between border-b border-indigo-500/30 pb-4">
        <h2 className="text-3xl font-bold tracking-tighter text-indigo-400">PERCHANCE <span className="text-white text-lg font-normal opacity-50">Creative Suite</span></h2>
        <div className="text-xs text-indigo-300 bg-indigo-500/10 px-3 py-1 rounded-full border border-indigo-500/20">
            Link Output Folder to: backend/tools_data/perchance
        </div>
      </div>

      {/* Grid of Sessions */}
      <div className="flex-1 overflow-y-auto pr-2 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 auto-rows-max pb-20">
        {sessions.map((session, index) => (
            <motion.div
                key={session.id}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: index * 0.05 }}
                className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden group cursor-pointer hover:border-indigo-500/50 hover:shadow-lg hover:shadow-indigo-500/10 transition-all"
                onClick={() => openSession(session.id)}
            >
                <div className="aspect-square bg-slate-800 relative overflow-hidden">
                    {session.thumbnail ? (
                        <img 
                            src={`http://localhost:8000/api/serve?filepath=${encodeURIComponent(session.thumbnail)}`} 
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
            <div className="fixed inset-0 z-50 flex items-center justify-center p-8">
                <motion.div 
                    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                    className="absolute inset-0 bg-black/90 backdrop-blur-sm"
                    onClick={() => setSelectedSession(null)}
                />
                
                <motion.div 
                    initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }}
                    className="bg-slate-900 border border-slate-700 w-full max-w-6xl h-[85vh] rounded-2xl shadow-2xl z-10 flex overflow-hidden relative"
                >
                         {/* Close Button */}
                        <button 
                            onClick={() => setSelectedSession(null)}
                            className="absolute top-4 right-4 z-50 p-2 bg-black/50 hover:bg-white/20 rounded-full text-white/50 hover:text-white transition-colors"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                        </button>

                        {/* Sidebar Info */}
                        <div className="w-80 bg-slate-950 border-r border-slate-800 p-6 flex flex-col gap-6 overflow-y-auto">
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
                                     <a href={selectedSession.generator_url} target="_blank" className="text-xs text-blue-500 hover:text-blue-400 hover:underline block truncate mt-1">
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
                        <div className="flex-1 overflow-y-auto p-6 bg-slate-900">
                             <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                                {visibleImages.map((img) => (
                                    <div 
                                        key={img.id} 
                                        className={`rounded-lg overflow-hidden border bg-black/50 cursor-pointer transition-all ${activeImage && activeImage.id === img.id ? 'border-indigo-500 ring-2 ring-indigo-500/50' : 'border-slate-800 hover:border-slate-600'}`}
                                        onClick={() => setActiveImage(img)}
                                    >
                                        <img 
                                            src={`http://localhost:8000/api/serve?filepath=${encodeURIComponent(img.file_path)}`} 
                                            className="w-full h-auto object-cover"
                                            loading="lazy"
                                        />
                                        <div className="p-2 text-xs text-slate-600 font-mono truncate">{img.file_path.split('\\').pop()}</div>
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
