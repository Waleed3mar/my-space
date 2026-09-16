import React, { useState } from 'react';
import { PerchanceDashboard } from './PerchanceDashboard';
import { VideoEater } from './VideoEater';
import { motion, AnimatePresence } from 'framer-motion';
import { CREATIVE_SUITE_SURFACES } from '../../config/appSurfaces';

export function ToolsDashboard({ isActive, enableAnimations = true, externalRequest = null }) {
    const [subTab, setSubTab] = useState(() => {
        const requested = String(externalRequest?.subTab || '').trim();
        return CREATIVE_SUITE_SURFACES.some(surface => surface.id === requested) ? requested : 'video-eater';
    });
    
    if (!isActive) return null;

    return (
        <div className="section-theme-surface tools-theme-surface h-full w-full flex flex-col overflow-hidden">
            {/* Nav Header */}
            <div className="section-theme-toolbar flex border-b p-2 gap-2 shrink-0 relative z-10 shadow-md">
                {CREATIVE_SUITE_SURFACES.map(surface => (
                    <button
                        key={surface.id}
                        onClick={() => setSubTab(surface.id)}
                        className={`section-theme-tab px-4 py-2 text-sm font-bold tracking-widest ${enableAnimations ? 'transition-all' : ''} ${subTab === surface.id ? 'is-active' : ''}`}
                    >
                        {surface.label.toUpperCase()}
                    </button>
                ))}
            </div>
            
            {/* Content Area */}
            <div className="section-theme-content flex-1 relative overflow-hidden">
                <AnimatePresence mode={enableAnimations ? 'wait' : 'sync'}>
                    {subTab === 'video-eater' && (
                        <motion.div 
                            key="video-eater"
                            initial={enableAnimations ? { opacity: 0, y: 10 } : false}
                            animate={{ opacity: 1, y: 0 }}
                            exit={enableAnimations ? { opacity: 0, y: -10 } : undefined}
                            transition={{ duration: enableAnimations ? 0.18 : 0 }}
                            className="absolute inset-0"
                        >
                            <VideoEater isActive />
                        </motion.div>
                    )}
                    {subTab === 'perchance' && (
                        <motion.div 
                            key="perchance"
                            initial={enableAnimations ? { opacity: 0, y: 10 } : false}
                            animate={{ opacity: 1, y: 0 }}
                            exit={enableAnimations ? { opacity: 0, y: -10 } : undefined}
                            transition={{ duration: enableAnimations ? 0.18 : 0 }}
                            className="absolute inset-0"
                        >
                            <PerchanceDashboard isActive enableAnimations={enableAnimations} />
                        </motion.div>
                    )}
                </AnimatePresence>
            </div>
        </div>
    );
}
