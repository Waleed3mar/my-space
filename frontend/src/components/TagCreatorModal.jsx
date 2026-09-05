import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { API_BASE } from '../config';
import { MediaSelectorModal } from './MediaSelectorModal';

const XIcon = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="w-5 h-5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>;
const ImageIcon = ({ className }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className}><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>;

export function TagCreatorModal({ isOpen, onClose, onCreated, mediaList = [], allTags = [] }) {
    const [name, setName] = useState("");
    const [aliases, setAliases] = useState("");
    const [parentId, setParentId] = useState("");
    const [avatarAssetId, setAvatarAssetId] = useState(null);
    const [selectorType, setSelectorType] = useState(null);

    const handleSubmit = async (e) => {
        e.preventDefault();
        const aliasArray = aliases.split(',').map(s => s.trim()).filter(Boolean);
        
        const payload = {
            name: name.trim(),
            is_active: true,
            avatar_id: avatarAssetId,
            aliases: aliasArray,
            parent_id: parentId ? parseInt(parentId) : null
        };

        try {
            const res = await fetch(`${API_BASE}/api/manage/sources/tags`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            if (res.ok) {
                if (onCreated) onCreated();
                onClose();
            }
        } catch (error) {
            console.error("Failed to create tag:", error);
        }
    };

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-[550] flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
            <motion.div 
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                className="bg-slate-900 border border-slate-700 rounded-2xl p-6 w-full max-w-md shadow-2xl relative"
            >
                <button onClick={onClose} className="absolute top-4 right-4 text-slate-400 hover:text-white bg-slate-800 p-1.5 rounded-lg transition-colors z-10"><XIcon /></button>
                <h2 className="text-xl font-black text-transparent bg-clip-text bg-gradient-to-r from-emerald-400 to-teal-500 uppercase tracking-widest mb-6">Create Tag</h2>
                
                <form onSubmit={handleSubmit} className="flex flex-col gap-5">
                    <div className="flex flex-col gap-1.5">
                        <label className="text-xs font-bold text-slate-400 uppercase tracking-widest">Name *</label>
                        <input required value={name} onChange={e => setName(e.target.value)} type="text" className="bg-slate-800 border-2 border-slate-700 focus:border-emerald-500 outline-none text-white rounded-xl px-4 py-2 transition-all" placeholder="e.g. Action" />
                    </div>

                    <div className="flex flex-col gap-1.5">
                        <label className="text-xs font-bold text-slate-400 uppercase tracking-widest">Aliases (comma separated)</label>
                        <input value={aliases} onChange={e => setAliases(e.target.value)} type="text" className="bg-slate-800 border-2 border-slate-700 focus:border-emerald-500 outline-none text-white rounded-xl px-4 py-2 transition-all" placeholder="Adventure, Thriller..." />
                    </div>

                    <div className="flex gap-4">
                        <div className="flex flex-col gap-1.5 flex-1">
                            <label className="text-xs font-bold text-slate-400 uppercase tracking-widest">Parent Tag</label>
                            <select value={parentId} onChange={e => setParentId(e.target.value)} className="bg-slate-800 border-2 border-slate-700 focus:border-emerald-500 text-white rounded-xl px-2 py-2 transition-all outline-none cursor-pointer">
                                <option value="">None</option>
                                {allTags.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                            </select>
                        </div>
                        <div className="flex flex-col gap-1.5 flex-none w-24">
                            <label className="text-xs font-bold text-slate-400 uppercase tracking-widest">Icon</label>
                            <button type="button" onClick={() => setSelectorType('avatar')} className="bg-slate-800 border-2 border-slate-700 hover:border-emerald-500 text-white rounded-xl h-10 flex items-center justify-center transition-all overflow-hidden">
                                {avatarAssetId ? <img src={`${API_BASE}/api/thumbnail/${avatarAssetId}`} className="w-full h-full object-cover" /> : <ImageIcon className="opacity-40 w-5 h-5"/>}
                            </button>
                        </div>
                    </div>

                    <button type="submit" className="w-full bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-black tracking-widest uppercase py-3 rounded-xl shadow-lg transition-all mt-2">
                        CREATE TAG
                    </button>
                </form>

                <MediaSelectorModal 
                    mediaList={mediaList}
                    isOpen={selectorType !== null}
                    onClose={() => setSelectorType(null)}
                    onSelect={(id) => {
                        setAvatarAssetId(id);
                        setSelectorType(null);
                    }}
                />
            </motion.div>
        </div>
    );
}
