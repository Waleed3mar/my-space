import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { API_BASE } from '../config';
import { MediaSelectorModal } from './MediaSelectorModal';

const XIcon = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="w-5 h-5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>;
const ImageIcon = ({ className }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className}><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>;

export default function CharacterCreator({ isOpen, onClose, onCreated, mediaList = [] }) {
    const [newChar, setNewChar] = useState({
        name: "",
        alias: "",
        age: "",
        gender: "",
        race: "",
        nationality: "",
        rating: 0,
        bio: ""
    });

    const [avatarFile, setAvatarFile] = useState(null);
    const [bannerFile, setBannerFile] = useState(null);
    const [avatarAssetId, setAvatarAssetId] = useState(null);
    const [bannerAssetId, setBannerAssetId] = useState(null);
    const [selectorType, setSelectorType] = useState(null);
    const [avatarPreview, setAvatarPreview] = useState(null);
    const [bannerPreview, setBannerPreview] = useState(null);

    useEffect(() => () => {
        if (avatarPreview) URL.revokeObjectURL(avatarPreview);
    }, [avatarPreview]);

    useEffect(() => () => {
        if (bannerPreview) URL.revokeObjectURL(bannerPreview);
    }, [bannerPreview]);

    const handleAvatarFileChange = (file) => {
        setAvatarFile(file || null);
        setAvatarPreview(file ? URL.createObjectURL(file) : null);
        setAvatarAssetId(null);
    };

    const handleBannerFileChange = (file) => {
        setBannerFile(file || null);
        setBannerPreview(file ? URL.createObjectURL(file) : null);
        setBannerAssetId(null);
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        
        let finalAvatarId = avatarAssetId;
        let finalBannerId = bannerAssetId;

        // Upload files if needed
        const upload = async (file) => {
            const formData = new FormData();
            formData.append('file', file);
            const res = await fetch(`${API_BASE}/api/upload_asset`, { method: 'POST', body: formData });
            const data = await res.json();
            return data.asset_id;
        };

        if (avatarFile) finalAvatarId = await upload(avatarFile);
        if (bannerFile) finalBannerId = await upload(bannerFile);

        const payload = {
            ...newChar,
            age: newChar.age ? parseInt(newChar.age, 10) : null,
            rating: newChar.rating ? parseInt(newChar.rating, 10) : 0,
            avatar_id: finalAvatarId,
            banner_id: finalBannerId,
            tags: JSON.stringify([]),
            custom_fields: JSON.stringify({ bio: newChar.bio })
        };

        try {
            const res = await fetch(`${API_BASE}/api/characters`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            
            if (!res.ok) {
                const errData = await res.json();
                console.error("API Error Response:", errData);
                alert("Failed to create character: " + (errData.detail || 'Unknown error'));
                return;
            }
            
            const data = await res.json();
            if (onCreated) onCreated(data);
            onClose();
        } catch (error) {
            console.error("Failed to create character:", error);
            alert("Failed to create character. Please check the connection.");
        }
    };

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-[500] flex items-center justify-center bg-black/80 backdrop-blur-md p-4 overflow-y-auto">
            <motion.div 
                initial={{ opacity: 0, y: 20, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 20, scale: 0.95 }}
                className="bg-slate-900 border border-slate-700 rounded-2xl p-6 w-full max-w-2xl shadow-2xl relative my-8"
            >
                <button onClick={onClose} className="absolute top-4 right-4 text-slate-400 hover:text-white bg-slate-800 p-1.5 rounded-lg transition-colors z-10"><XIcon /></button>
                <h2 className="text-2xl font-black text-transparent bg-clip-text bg-gradient-to-r from-pink-400 to-rose-600 uppercase tracking-widest mb-6">Create Character</h2>
                
                <form onSubmit={handleSubmit} className="flex flex-col gap-6">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div className="flex flex-col gap-4">
                            <div className="flex flex-col gap-1.5">
                                <label className="text-xs font-bold text-slate-400 uppercase tracking-widest">Name *</label>
                                <input required value={newChar.name} onChange={e => setNewChar({...newChar, name: e.target.value})} type="text" className="bg-slate-800 border-2 border-slate-700 focus:border-pink-500 outline-none text-white rounded-xl px-4 py-2 transition-all" placeholder="e.g. Lara Croft" />
                            </div>
                            <div className="flex flex-col gap-1.5">
                                <label className="text-xs font-bold text-slate-400 uppercase tracking-widest">Alias</label>
                                <input value={newChar.alias} onChange={e => setNewChar({...newChar, alias: e.target.value})} type="text" className="bg-slate-800 border-2 border-slate-700 focus:border-pink-500 outline-none text-white rounded-xl px-4 py-2 transition-all" placeholder="Nickname..." />
                            </div>
                            <div className="flex gap-4">
                                <div className="flex flex-col gap-1.5 w-1/3">
                                    <label className="text-xs font-bold text-slate-400 uppercase tracking-widest">Age</label>
                                    <input value={newChar.age} onChange={e => setNewChar({...newChar, age: e.target.value})} type="number" className="bg-slate-800 border-2 border-slate-700 focus:border-pink-500 outline-none text-white rounded-xl px-4 py-2 transition-all" placeholder="24" />
                                </div>
                                <div className="flex flex-col gap-1.5 flex-1">
                                    <label className="text-xs font-bold text-slate-400 uppercase tracking-widest">Gender</label>
                                    <select value={newChar.gender} onChange={e => setNewChar({...newChar, gender: e.target.value})} className="bg-slate-800 border-2 border-slate-700 focus:border-pink-500 text-white rounded-xl px-4 py-2 transition-all outline-none cursor-pointer">
                                        <option value="">Unknown</option>
                                        <option value="Female">Female</option>
                                        <option value="Male">Male</option>
                                        <option value="Other">Other</option>
                                    </select>
                                </div>
                            </div>
                        </div>
                        
                        <div className="flex flex-col gap-4">
                            <div className="flex flex-col gap-1.5">
                                <div className="flex justify-between items-end">
                                    <label className="text-xs font-bold text-slate-400 uppercase tracking-widest">Avatar</label>
                                    <button type="button" onClick={() => setSelectorType('avatar')} className="text-[10px] bg-slate-800 hover:bg-slate-700 text-pink-400 px-2 py-0.5 rounded font-bold transition-all uppercase tracking-widest">Gallery</button>
                                </div>
                                <div className="bg-slate-800 border border-slate-700 rounded-xl p-2 flex items-center justify-center relative overflow-hidden h-32 group hover:border-pink-500 transition-colors">
                                    {avatarPreview ? <img src={avatarPreview} className="w-full h-full object-cover" /> : avatarAssetId ? <img src={`${API_BASE}/api/thumbnail/${avatarAssetId}`} className="w-full h-full object-cover" /> : <ImageIcon className="opacity-20 w-8 h-8"/>}
                                    <input type="file" accept="image/*" onChange={e => handleAvatarFileChange(e.target.files[0])} className="absolute inset-0 opacity-0 cursor-pointer" />
                                </div>
                            </div>
                            <div className="flex flex-col gap-1.5">
                                <div className="flex justify-between items-end">
                                    <label className="text-xs font-bold text-slate-400 uppercase tracking-widest">Banner</label>
                                    <button type="button" onClick={() => setSelectorType('banner')} className="text-[10px] bg-slate-800 hover:bg-slate-700 text-pink-400 px-2 py-0.5 rounded font-bold transition-all uppercase tracking-widest">Gallery</button>
                                </div>
                                <div className="bg-slate-800 border border-slate-700 rounded-xl p-2 flex items-center justify-center relative overflow-hidden h-32 group hover:border-pink-500 transition-colors">
                                    {bannerPreview ? <img src={bannerPreview} className="w-full h-full object-cover" /> : bannerAssetId ? <img src={`${API_BASE}/api/thumbnail/${bannerAssetId}`} className="w-full h-full object-cover" /> : <ImageIcon className="opacity-20 w-8 h-8"/>}
                                    <input type="file" accept="image/*" onChange={e => handleBannerFileChange(e.target.files[0])} className="absolute inset-0 opacity-0 cursor-pointer" />
                                </div>
                            </div>
                        </div>
                    </div>
                    
                    <div className="flex flex-col gap-1.5">
                        <label className="text-xs font-bold text-slate-400 uppercase tracking-widest">Biography</label>
                        <textarea value={newChar.bio} onChange={e => setNewChar({...newChar, bio: e.target.value})} className="bg-slate-800 border-2 border-slate-700 focus:border-pink-500 outline-none text-white rounded-xl px-4 py-2 transition-all min-h-[80px] resize-none" placeholder="Notes..."></textarea>
                    </div>
                    
                    <button type="submit" className="w-full bg-gradient-to-r from-pink-600 to-rose-600 hover:from-pink-500 hover:to-rose-500 text-white font-black tracking-widest uppercase py-3 rounded-xl shadow-lg transition-all">
                        CREATE CHARACTER
                    </button>
                </form>
                
                <MediaSelectorModal 
                    mediaList={mediaList}
                    isOpen={selectorType !== null}
                    onClose={() => setSelectorType(null)}
                    onSelect={(id) => {
                        if (selectorType === 'avatar') {
                            setAvatarAssetId(id);
                            setAvatarFile(null);
                            setAvatarPreview(null);
                        } else if (selectorType === 'banner') {
                            setBannerAssetId(id);
                            setBannerFile(null);
                            setBannerPreview(null);
                        }
                        setSelectorType(null);
                    }}
                />
            </motion.div>
        </div>
    );
}
