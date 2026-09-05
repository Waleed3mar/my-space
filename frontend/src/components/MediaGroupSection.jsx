import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';

const ChevronDownIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-5 h-5" stroke="currentColor" strokeWidth="2"><polyline points="6 9 12 15 18 9"></polyline></svg>;

export function MediaGroupSection({ label, count, topOffset, children }) {
    const [isOpen, setIsOpen] = useState(true);

    return (
        <section className="flex flex-col mb-6 relative">
            {/* Sticky Header */}
            <div 
                className="sticky z-20 flex items-center justify-between cursor-pointer py-2 px-4 bg-slate-900/80 backdrop-blur-md border-y border-slate-700/50 hover:bg-slate-800 transition-colors shadow-lg"
                style={{ top: `${topOffset}px` }}
                onClick={() => setIsOpen(!isOpen)}
            >
                <div className="flex items-center gap-3">
                    <span className="text-sm font-bold text-white uppercase tracking-wider">{label}</span>
                    <span className="text-xs bg-indigo-500/20 text-indigo-300 px-2 py-0.5 rounded-full font-bold">{count} items</span>
                </div>
                <button className={`text-slate-400 transition-transform duration-300 ${isOpen ? 'rotate-180' : ''}`}>
                    <ChevronDownIcon />
                </button>
            </div>

            {/* Content Body */}
            <AnimatePresence initial={false}>
                {isOpen && (
                    <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ type: "spring", stiffness: 380, damping: 30 }}
                        className="overflow-hidden"
                    >
                        {/* Wrapper for padding to avoid animation jank */}
                        <div className="pt-4 px-2 md:px-4">
                            {children}
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
        </section>
    );
}
