import React, { useState } from 'react';
import { PerchanceDashboard } from './PerchanceDashboard';
import { VideoEater } from './VideoEater';
import { motion, AnimatePresence } from 'framer-motion';

export function ToolsDashboard({ isActive }) {
    const [subTab, setSubTab] = useState('video-eater');
    
    if (!isActive) return null;

    return (
        <div className="h-full w-full bg-[#0a0f18] flex flex-col overflow-hidden">
            {/* Nav Header */}
            <div className="flex bg-slate-950 border-b border-slate-800 p-2 gap-2 shrink-0 relative z-10 shadow-md">
                <button
                    onClick={() => setSubTab('video-eater')}
                    className={`px-4 py-2 rounded-lg text-sm font-bold tracking-widest transition-all ${subTab === 'video-eater' ? 'bg-indigo-600 shadow-[0_0_15px_rgba(79,70,229,0.5)] text-white' : 'text-slate-500 hover:text-slate-300 hover:bg-slate-900 border border-transparent'}`}
                >
                    VIDEO EATER
                </button>
                <button
                    onClick={() => setSubTab('perchance')}
                    className={`px-4 py-2 rounded-lg text-sm font-bold tracking-widest transition-all ${subTab === 'perchance' ? 'bg-indigo-600 shadow-[0_0_15px_rgba(79,70,229,0.5)] text-white' : 'text-slate-500 hover:text-slate-300 hover:bg-slate-900 border border-transparent'}`}
                >
                    PERCHANCE TOOLS
                </button>
            </div>
            
            {/* Content Area */}
            <div className="flex-1 relative overflow-hidden bg-slate-900/50">
                <AnimatePresence mode="wait">
                    {subTab === 'video-eater' && (
                        <motion.div 
                            key="video-eater"
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -10 }}
                            className="absolute inset-0"
                        >
                            <VideoEater />
                        </motion.div>
                    )}
                    {subTab === 'perchance' && (
                        <motion.div 
                            key="perchance"
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -10 }}
                            className="absolute inset-0"
                        >
                            <PerchanceDashboard isActive={true} />
                        </motion.div>
                    )}
                </AnimatePresence>
            </div>
        </div>
    );
}
