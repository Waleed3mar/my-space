import React, { useState, useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { API_BASE } from '../config';
import { MediaSelectorModal } from './MediaSelectorModal';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { notifyActivity } from '../lib/activityCenter';

const XIcon = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="w-5 h-5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>;
const ImageIcon = ({ className }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className}><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>;
const ScrapeIcon = ({ className = 'w-4 h-4' }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className}><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/><path d="M8 8h6M8 11h4M8 14h5"/></svg>;

const SCRAPE_IMPORT_FIELDS = [
    'name', 'alias', 'gender', 'nationality', 'bio',
    'metadata.birthdate', 'metadata.death_date', 'metadata.ethnicity',
    'metadata.eye_color', 'metadata.hair_color', 'metadata.height',
    'metadata.weight', 'metadata.career_start', 'metadata.career_end',
];

const readJson = async (response, fallback) => {
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || fallback || `Request failed (${response.status})`);
    return data;
};

const normalizeScrapedGender = (value) => {
    const normalized = String(value || '').trim().toLowerCase();
    if (!normalized) return '';
    if (normalized === 'female' || normalized === 'woman' || normalized === 'f') return 'Female';
    if (normalized === 'male' || normalized === 'man' || normalized === 'm') return 'Male';
    if (normalized === 'other' || normalized === 'non-binary' || normalized === 'nonbinary') return 'Other';
    return '';
};

const ageFromBirthdate = (value) => {
    if (!value) return '';
    const birthDate = new Date(value);
    if (Number.isNaN(birthDate.getTime())) return '';
    const today = new Date();
    let age = today.getFullYear() - birthDate.getFullYear();
    const birthdayHasPassed = today.getMonth() > birthDate.getMonth()
        || (today.getMonth() === birthDate.getMonth() && today.getDate() >= birthDate.getDate());
    if (!birthdayHasPassed) age -= 1;
    return age >= 0 ? age : '';
};

const aliasesToField = (aliases) => {
    if (!Array.isArray(aliases)) return '';
    return aliases
        .map((alias) => String(alias || '').trim())
        .filter(Boolean)
        .filter((alias, index, all) => all.indexOf(alias) === index)
        .join(', ');
};

const EMPTY_CHARACTER = {
    name: "",
    alias: "",
    age: "",
    gender: "",
    race: "",
    nationality: "",
    rating: 0,
    bio: ""
};

const characterToForm = (character) => ({
    name: character?.name || "",
    alias: character?.alias || "",
    age: character?.age ?? "",
    gender: character?.gender || "",
    race: character?.race || "",
    nationality: character?.nationality || "",
    rating: Number(character?.rating || 0),
    bio: character?.bio || ""
});

export default function CharacterCreator({ isOpen, onClose, onCreated, onUpdated, mediaList = [], character = null }) {
    const dialogRef = useRef(null);
    const [newChar, setNewChar] = useState(EMPTY_CHARACTER);
    const isEditing = Boolean(character?.id);

    const [avatarFile, setAvatarFile] = useState(null);
    const [bannerFile, setBannerFile] = useState(null);
    const [avatarAssetId, setAvatarAssetId] = useState(null);
    const [bannerAssetId, setBannerAssetId] = useState(null);
    const [selectorType, setSelectorType] = useState(null);
    const [avatarPreview, setAvatarPreview] = useState(null);
    const [bannerPreview, setBannerPreview] = useState(null);
    const [submitting, setSubmitting] = useState(false);
    const [scrapeProviders, setScrapeProviders] = useState([]);
    const [scrapeProviderId, setScrapeProviderId] = useState('');
    const [scrapeBusy, setScrapeBusy] = useState(false);
    const [scrapeResults, setScrapeResults] = useState([]);
    const [scrapeError, setScrapeError] = useState('');
    const [scrapeMessage, setScrapeMessage] = useState('');
    const [scrapedCandidate, setScrapedCandidate] = useState(null);
    const [scrapedRuntimeProviderId, setScrapedRuntimeProviderId] = useState('');
    const [useScrapedPortrait, setUseScrapedPortrait] = useState(false);

    useEffect(() => () => {
        if (avatarPreview) URL.revokeObjectURL(avatarPreview);
    }, [avatarPreview]);

    useEffect(() => () => {
        if (bannerPreview) URL.revokeObjectURL(bannerPreview);
    }, [bannerPreview]);

    useEffect(() => {
        if (!isOpen) return;
        setNewChar(isEditing ? characterToForm(character) : EMPTY_CHARACTER);
        setAvatarFile(null);
        setBannerFile(null);
        setAvatarAssetId(isEditing ? character.avatar_id ?? null : null);
        setBannerAssetId(isEditing ? character.banner_id ?? null : null);
        setSelectorType(null);
        setAvatarPreview(null);
        setBannerPreview(null);
        setScrapeResults([]);
        setScrapeError('');
        setScrapeMessage('');
        setScrapedCandidate(null);
        setScrapedRuntimeProviderId('');
        setUseScrapedPortrait(false);

        fetch(`${API_BASE}/api/metadata/community/providers?channel=develop&limit=300`)
            .then((response) => readJson(response, 'Failed to load Stash providers'))
            .then((data) => {
                const providers = (data.providers || []).filter((provider) => provider.supports_name_search);
                setScrapeProviders(providers);
                setScrapeProviderId((current) => {
                    if (current && providers.some((provider) => provider.package_id === current)) return current;
                    const preferred = providers.find((provider) => provider.installed && provider.compatibility?.status === 'supported')
                        || providers.find((provider) => provider.compatibility?.status === 'supported')
                        || providers[0];
                    return preferred?.package_id || '';
                });
            })
            .catch((error) => setScrapeError(error.message));
    }, [isOpen, isEditing, character]);

    const ensureScrapeProvider = async (provider) => {
        if (!provider) throw new Error('Choose a Stash provider first.');
        let runtimeId = provider.provider_id;
        if (!provider.installed) {
            setScrapeMessage(`Installing ${provider.scraper_name || provider.name}…`);
            const response = await fetch(`${API_BASE}/api/plugins/community/install`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ package_id: provider.package_id, channel: 'develop' }),
            });
            const plugin = await readJson(response, `Failed to install ${provider.name}`);
            runtimeId = plugin.id;
            setScrapeProviders((current) => current.map((item) => item.package_id === provider.package_id
                ? { ...item, installed: true, enabled: true, provider_id: plugin.id, installed_version: plugin.version }
                : item));
        } else if (!provider.enabled) {
            const response = await fetch(`${API_BASE}/api/plugins/${encodeURIComponent(provider.provider_id)}/enabled`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ enabled: true }),
            });
            await readJson(response, `Failed to enable ${provider.name}`);
            setScrapeProviders((current) => current.map((item) => item.package_id === provider.package_id
                ? { ...item, enabled: true }
                : item));
        }
        setScrapedRuntimeProviderId(runtimeId);
        return runtimeId;
    };

    const scrapeByName = async () => {
        const name = newChar.name.trim();
        const provider = scrapeProviders.find((item) => item.package_id === scrapeProviderId);
        if (!name) {
            setScrapeError('Type the character name first.');
            return;
        }
        if (!provider) {
            setScrapeError('Choose a Stash provider first.');
            return;
        }
        setScrapeBusy(true);
        setScrapeError('');
        setScrapeMessage('');
        setScrapeResults([]);
        try {
            const runtimeId = await ensureScrapeProvider(provider);
            setScrapeMessage(`Searching ${provider.scraper_name || provider.name}…`);
            const response = await fetch(`${API_BASE}/api/metadata/performers/search`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ provider_id: runtimeId, query: name }),
            });
            const data = await readJson(response, 'Metadata search failed');
            const results = Array.isArray(data.results) ? data.results : [];
            setScrapeResults(results);
            setScrapeMessage(results.length ? `${results.length} matches found.` : 'No matches returned by this provider.');
        } catch (error) {
            setScrapeError(error.message);
            setScrapeMessage('');
        } finally {
            setScrapeBusy(false);
        }
    };

    const applyScrapeResult = async (item) => {
        const provider = scrapeProviders.find((entry) => entry.package_id === scrapeProviderId);
        setScrapeBusy(true);
        setScrapeError('');
        try {
            const runtimeId = item.provider_id || scrapedRuntimeProviderId || await ensureScrapeProvider(provider);
            let candidate = item;
            if (provider?.supports_url_lookup && item.source_url) {
                const response = await fetch(`${API_BASE}/api/metadata/performers/details`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ provider_id: runtimeId, candidate: item }),
                });
                candidate = await readJson(response, 'Failed to load performer details');
            }
            setNewChar((current) => ({
                ...current,
                name: candidate.name || current.name,
                alias: aliasesToField(candidate.aliases) || current.alias,
                age: ageFromBirthdate(candidate.birthdate) || current.age,
                gender: normalizeScrapedGender(candidate.gender) || current.gender,
                nationality: candidate.country || current.nationality,
                race: candidate.ethnicity || current.race,
                bio: candidate.details || current.bio,
            }));
            setScrapedCandidate(candidate);
            setScrapedRuntimeProviderId(runtimeId);
            setUseScrapedPortrait(Boolean(candidate.image_url) && !avatarFile && !avatarAssetId);
            setScrapeResults([]);
            setScrapeMessage(`Applied metadata from ${candidate.provider_name || provider?.name || 'provider'}.`);
        } catch (error) {
            setScrapeError(error.message);
        } finally {
            setScrapeBusy(false);
        }
    };

    const handleAvatarFileChange = (file) => {
        setAvatarFile(file || null);
        setAvatarPreview(file ? URL.createObjectURL(file) : null);
        setAvatarAssetId(null);
        setUseScrapedPortrait(false);
    };

    const handleBannerFileChange = (file) => {
        setBannerFile(file || null);
        setBannerPreview(file ? URL.createObjectURL(file) : null);
        setBannerAssetId(null);
    };

    const resetForm = () => {
        setNewChar(EMPTY_CHARACTER);
        setAvatarFile(null);
        setBannerFile(null);
        setAvatarAssetId(null);
        setBannerAssetId(null);
        setSelectorType(null);
        setAvatarPreview(null);
        setBannerPreview(null);
        setScrapeResults([]);
        setScrapeError('');
        setScrapeMessage('');
        setScrapedCandidate(null);
        setScrapedRuntimeProviderId('');
        setUseScrapedPortrait(false);
    };

    const handleClose = () => {
        if (submitting) return;
        resetForm();
        onClose();
    };

    useDialogFocus({
        isOpen,
        containerRef: dialogRef,
        onClose: handleClose,
        enabled: selectorType === null,
    });

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (submitting) return;
        setSubmitting(true);

        try {
            const upload = async (file) => {
                const formData = new FormData();
                formData.append('file', file);
                const res = await fetch(`${API_BASE}/api/upload_asset`, { method: 'POST', body: formData });
                const data = await res.json().catch(() => ({}));
                if (!res.ok || !data.asset_id) {
                    throw new Error(data.detail || 'Failed to upload character artwork');
                }
                return data.asset_id;
            };

            let finalAvatarId = avatarAssetId;
            let finalBannerId = bannerAssetId;
            if (avatarFile) finalAvatarId = await upload(avatarFile);
            if (!avatarFile && useScrapedPortrait && scrapedCandidate?.image_url) {
                setScrapeMessage('Importing scraped portrait…');
                const remoteResponse = await fetch(`${API_BASE}/api/import_asset_url`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ url: scrapedCandidate.image_url }),
                });
                const remoteAsset = await readJson(remoteResponse, 'Failed to import scraped portrait');
                finalAvatarId = remoteAsset.asset_id;
            }
            if (bannerFile) finalBannerId = await upload(bannerFile);

            const payload = {
                ...newChar,
                name: newChar.name.trim(),
                age: newChar.age === '' ? null : parseInt(newChar.age, 10),
                rating: parseInt(newChar.rating, 10) || 0,
                avatar_id: finalAvatarId,
                banner_id: finalBannerId
            };
            if (!isEditing) {
                payload.tags = JSON.stringify([]);
                payload.custom_fields = JSON.stringify({});
            }

            const res = await fetch(
                isEditing ? `${API_BASE}/api/characters/${character.id}` : `${API_BASE}/api/characters`,
                {
                    method: isEditing ? 'PUT' : 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                }
            );
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                throw new Error(data.detail || 'Failed to create character');
            }

            const savedCharacterId = isEditing ? character.id : data.id;
            if (scrapedCandidate && scrapedRuntimeProviderId && savedCharacterId) {
                try {
                    const metadataResponse = await fetch(`${API_BASE}/api/metadata/performers/import`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            provider_id: scrapedRuntimeProviderId,
                            candidate: scrapedCandidate,
                            character_id: savedCharacterId,
                            fields: SCRAPE_IMPORT_FIELDS,
                        }),
                    });
                    await readJson(metadataResponse, 'Character saved, but scraped metadata could not be linked');
                } catch (metadataError) {
                    console.warn('Character saved but scraped metadata identity could not be persisted:', metadataError);
                }
            }

            if (isEditing) {
                if (onUpdated) onUpdated(data);
            } else if (onCreated) {
                onCreated(data);
            }
            resetForm();
            onClose();
        } catch (error) {
            console.error("Failed to create character:", error);
            notifyActivity({ level: 'error', source: 'Characters', title: 'Could not create character', message: error.message || 'Please check the connection.' });
        } finally {
            setSubmitting(false);
        }
    };

    if (!isOpen) return null;

    const scrapedPortraitUrl = scrapedCandidate?.image_url || '';
    const portraitSrc = avatarPreview
        || (useScrapedPortrait ? scrapedPortraitUrl : '')
        || (avatarAssetId ? `${API_BASE}/api/thumbnail/${avatarAssetId}` : '');

    return (
        <div
            className="fixed inset-0 z-[500] flex items-center justify-center bg-black/80 backdrop-blur-md p-4 overflow-y-auto"
            onMouseDown={(event) => event.target === event.currentTarget && !submitting && handleClose()}
        >
            <motion.div 
                ref={dialogRef}
                initial={{ opacity: 0, y: 20, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 20, scale: 0.95 }}
                className="character-editor-surface bg-slate-950/95 border border-white/10 rounded-3xl w-full max-w-6xl shadow-2xl relative my-8 overflow-hidden"
                role="dialog"
                aria-modal="true"
                aria-labelledby="character-editor-title"
                tabIndex={-1}
            >
                <div className="px-6 py-5 border-b border-white/10 bg-gradient-to-r from-pink-500/10 via-transparent to-cyan-500/5">
                    <button type="button" onClick={handleClose} disabled={submitting} aria-label="Close character editor" className="absolute top-4 right-4 text-slate-400 hover:text-white bg-white/5 hover:bg-white/10 border border-white/10 p-2 rounded-full transition-all z-10 disabled:opacity-40 disabled:cursor-not-allowed"><XIcon /></button>
                    <div className="text-[10px] uppercase tracking-[0.28em] font-black text-pink-400/80">Character profile</div>
                    <h2 id="character-editor-title" className="text-2xl font-black text-white uppercase tracking-widest mt-1">{isEditing ? 'Edit Character' : 'Create Character'}</h2>
                </div>

                <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-[3fr_7fr] max-h-[78vh] overflow-y-auto">
                    <aside className="p-5 lg:p-6 border-b lg:border-b-0 lg:border-r border-white/10 bg-black/20 flex flex-col gap-5">
                        <div className="flex items-center justify-between gap-3">
                            <div>
                                <div className="text-[10px] font-black uppercase tracking-[0.22em] text-slate-500">Primary portrait</div>
                                <div className="text-xs text-slate-400 mt-1">Portrait artwork is used across Character cards.</div>
                            </div>
                            {scrapedPortraitUrl && !useScrapedPortrait && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setAvatarFile(null);
                                        setAvatarPreview(null);
                                        setAvatarAssetId(null);
                                        setUseScrapedPortrait(true);
                                    }}
                                    className="shrink-0 text-[10px] font-black uppercase tracking-widest text-cyan-300 border border-cyan-400/20 bg-cyan-400/10 hover:bg-cyan-400/15 rounded-lg px-2.5 py-1.5 transition-all"
                                >
                                    Use scraped
                                </button>
                            )}
                        </div>

                        <div className="relative w-full aspect-[2/3] max-h-[52vh] rounded-2xl overflow-hidden border border-white/10 bg-slate-900/70 shadow-[0_18px_60px_rgba(0,0,0,0.35)] group">
                            {portraitSrc ? (
                                <img src={portraitSrc} alt="Character portrait" className="w-full h-full object-cover" />
                            ) : (
                                <div className="w-full h-full flex flex-col items-center justify-center text-slate-600 gap-3 bg-gradient-to-b from-white/[0.03] to-transparent">
                                    <ImageIcon className="w-12 h-12 opacity-40" />
                                    <span className="text-[10px] uppercase tracking-[0.22em] font-bold">Portrait image</span>
                                </div>
                            )}
                            <div className="absolute inset-x-0 bottom-0 p-3 bg-gradient-to-t from-black/90 via-black/55 to-transparent flex items-end gap-2 opacity-90 group-hover:opacity-100 transition-opacity">
                                <label className="cursor-pointer flex-1 text-center text-[10px] font-black uppercase tracking-widest bg-white/10 hover:bg-white/15 border border-white/10 text-white rounded-lg px-3 py-2 transition-all">
                                    Upload
                                    <input type="file" accept="image/*" onChange={e => handleAvatarFileChange(e.target.files[0])} className="hidden" />
                                </label>
                                <button type="button" onClick={() => setSelectorType('avatar')} className="flex-1 text-[10px] font-black uppercase tracking-widest bg-pink-500/15 hover:bg-pink-500/25 border border-pink-400/20 text-pink-200 rounded-lg px-3 py-2 transition-all">Gallery</button>
                                {portraitSrc && (
                                    <button
                                        type="button"
                                        title="Clear portrait"
                                        onClick={() => {
                                            setAvatarFile(null);
                                            setAvatarPreview(null);
                                            setAvatarAssetId(null);
                                            setUseScrapedPortrait(false);
                                        }}
                                        className="w-9 h-9 shrink-0 rounded-lg border border-white/10 bg-black/30 hover:bg-rose-500/20 hover:text-rose-300 text-slate-400 flex items-center justify-center transition-all"
                                    >
                                        <XIcon />
                                    </button>
                                )}
                            </div>
                            {useScrapedPortrait && scrapedPortraitUrl && (
                                <div className="absolute top-3 left-3 text-[9px] uppercase tracking-widest font-black rounded-full border border-cyan-300/20 bg-black/65 backdrop-blur px-2.5 py-1 text-cyan-200">Scraped portrait</div>
                            )}
                        </div>

                        <div className="flex flex-col gap-2">
                            <div className="flex items-center justify-between">
                                <label className="text-[10px] font-black text-slate-500 uppercase tracking-[0.22em]">Banner</label>
                                <button type="button" onClick={() => setSelectorType('banner')} className="text-[9px] font-black uppercase tracking-widest text-pink-300 hover:text-pink-200 transition-colors">Choose from gallery</button>
                            </div>
                            <label className="relative h-24 rounded-xl border border-white/10 bg-slate-900/70 overflow-hidden cursor-pointer group">
                                {bannerPreview ? <img src={bannerPreview} alt="Character banner" className="w-full h-full object-cover" /> : bannerAssetId ? <img src={`${API_BASE}/api/thumbnail/${bannerAssetId}`} alt="Character banner" className="w-full h-full object-cover" /> : <div className="w-full h-full flex items-center justify-center text-slate-600"><ImageIcon className="w-7 h-7 opacity-30" /></div>}
                                <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 flex items-center justify-center text-[9px] uppercase tracking-widest font-black text-transparent group-hover:text-white transition-all">Upload banner</div>
                                <input type="file" accept="image/*" onChange={e => handleBannerFileChange(e.target.files[0])} className="hidden" />
                            </label>
                        </div>
                    </aside>

                    <section className="p-5 lg:p-7 flex flex-col gap-5 min-w-0">
                        <div className="rounded-2xl border border-white/10 bg-white/[0.025] p-4 flex flex-col gap-3">
                            <div className="flex flex-col gap-1.5">
                                <label className="text-[10px] font-black text-slate-400 uppercase tracking-[0.22em]">Name *</label>
                                <div className="flex gap-2">
                                    <input required value={newChar.name} onChange={e => setNewChar({...newChar, name: e.target.value})} type="text" className="min-w-0 flex-1 bg-black/30 border border-white/10 focus:border-pink-500/60 outline-none text-white rounded-xl px-4 py-2.5 transition-all" placeholder="e.g. Lara Croft" />
                                    <button
                                        type="button"
                                        onClick={scrapeByName}
                                        disabled={scrapeBusy || !newChar.name.trim() || !scrapeProviderId}
                                        title="Scrape character metadata by name"
                                        className="shrink-0 w-11 h-11 rounded-xl border border-pink-500/30 bg-pink-500/10 hover:bg-pink-500/20 text-pink-300 flex items-center justify-center transition-all disabled:opacity-30 disabled:cursor-not-allowed"
                                    >
                                        <ScrapeIcon className={scrapeBusy ? 'w-4 h-4 animate-pulse' : 'w-4 h-4'} />
                                    </button>
                                </div>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_auto] gap-2 items-center">
                                <select
                                    value={scrapeProviderId}
                                    onChange={(event) => {
                                        setScrapeProviderId(event.target.value);
                                        setScrapeResults([]);
                                        setScrapeError('');
                                        setScrapeMessage('');
                                        setScrapedCandidate(null);
                                        setScrapedRuntimeProviderId('');
                                        setUseScrapedPortrait(false);
                                    }}
                                    className="min-w-0 bg-black/30 border border-white/10 focus:border-pink-500/50 outline-none text-slate-300 rounded-xl px-3 py-2 text-xs transition-all"
                                >
                                    <option value="">Choose Stash provider…</option>
                                    {scrapeProviders.map((provider) => (
                                        <option key={provider.package_id} value={provider.package_id}>
                                            {provider.scraper_name || provider.name}{provider.installed ? ' · Installed' : ''}{provider.compatibility?.status === 'partial' ? ' · Partial' : ''}
                                        </option>
                                    ))}
                                </select>
                                <div className="text-[9px] uppercase tracking-widest text-slate-600 font-bold whitespace-nowrap">Search by current name</div>
                            </div>

                            {scrapeError && <div className="text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-lg px-3 py-2">{scrapeError}</div>}
                            {scrapeMessage && !scrapeError && <div className="text-[11px] text-cyan-300/90 px-1">{scrapeMessage}</div>}
                            {!!scrapeResults.length && (
                                <div className="max-h-56 overflow-y-auto rounded-xl border border-pink-500/20 bg-black/35 divide-y divide-white/5">
                                    {scrapeResults.map((item, index) => (
                                        <button
                                            key={`${item.external_id || item.source_url || item.name}-${index}`}
                                            type="button"
                                            onClick={() => applyScrapeResult(item)}
                                            className="w-full text-left px-3 py-2.5 hover:bg-pink-500/10 transition-colors flex gap-3 items-center"
                                        >
                                            {item.image_url ? <img src={item.image_url} alt="" className="w-9 h-12 rounded-lg object-cover border border-white/10 bg-slate-900 shrink-0" /> : <div className="w-9 h-12 rounded-lg border border-white/5 bg-white/[0.025] shrink-0 flex items-center justify-center"><ImageIcon className="w-4 h-4 text-slate-700" /></div>}
                                            <div className="min-w-0">
                                                <div className="text-sm font-bold text-white truncate">{item.name || 'Unnamed result'}</div>
                                                <div className="text-[10px] text-slate-500 truncate mt-0.5">{item.source_url || item.external_id || 'No external URL'}</div>
                                            </div>
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="flex flex-col gap-1.5 md:col-span-2">
                                <label className="text-[10px] font-black text-slate-500 uppercase tracking-[0.2em]">Alias</label>
                                <input value={newChar.alias} onChange={e => setNewChar({...newChar, alias: e.target.value})} type="text" className="bg-black/25 border border-white/10 focus:border-pink-500/50 outline-none text-white rounded-xl px-4 py-2.5 transition-all" placeholder="Nickname..." />
                            </div>
                            <div className="grid grid-cols-[minmax(90px,0.75fr)_1.25fr] gap-4 md:col-span-2">
                                <div className="flex flex-col gap-1.5">
                                    <label className="text-[10px] font-black text-slate-500 uppercase tracking-[0.2em]">Age</label>
                                    <input min="0" value={newChar.age} onChange={e => setNewChar({...newChar, age: e.target.value})} type="number" className="bg-black/25 border border-white/10 focus:border-pink-500/50 outline-none text-white rounded-xl px-4 py-2.5 transition-all" placeholder="24" />
                                </div>
                                <div className="flex flex-col gap-1.5">
                                    <label className="text-[10px] font-black text-slate-500 uppercase tracking-[0.2em]">Gender</label>
                                    <select value={newChar.gender} onChange={e => setNewChar({...newChar, gender: e.target.value})} className="bg-black/25 border border-white/10 focus:border-pink-500/50 text-white rounded-xl px-4 py-2.5 transition-all outline-none cursor-pointer">
                                        <option value="">Unknown</option>
                                        <option value="Female">Female</option>
                                        <option value="Male">Male</option>
                                        <option value="Other">Other</option>
                                    </select>
                                </div>
                            </div>
                            <div className="flex flex-col gap-1.5">
                                <label className="text-[10px] font-black text-slate-500 uppercase tracking-[0.2em]">Nationality</label>
                                <input value={newChar.nationality} onChange={e => setNewChar({...newChar, nationality: e.target.value})} type="text" className="bg-black/25 border border-white/10 focus:border-pink-500/50 outline-none text-white rounded-xl px-4 py-2.5 transition-all" placeholder="Optional" />
                            </div>
                            <div className="flex flex-col gap-1.5">
                                <label className="text-[10px] font-black text-slate-500 uppercase tracking-[0.2em]">Race / Ethnicity</label>
                                <input value={newChar.race} onChange={e => setNewChar({...newChar, race: e.target.value})} type="text" className="bg-black/25 border border-white/10 focus:border-pink-500/50 outline-none text-white rounded-xl px-4 py-2.5 transition-all" placeholder="Optional" />
                            </div>
                            <div className="flex flex-col gap-1.5 md:col-span-2">
                                <label className="text-[10px] font-black text-slate-500 uppercase tracking-[0.2em]">Rating</label>
                                <select value={newChar.rating} onChange={e => setNewChar({...newChar, rating: Number(e.target.value)})} className="bg-black/25 border border-white/10 focus:border-pink-500/50 text-white rounded-xl px-4 py-2.5 transition-all outline-none cursor-pointer">
                                    {[0, 1, 2, 3, 4, 5].map(value => <option key={value} value={value}>{value} / 5</option>)}
                                </select>
                            </div>
                        </div>

                        <div className="flex flex-col gap-1.5 flex-1">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-[0.2em]">Biography</label>
                            <textarea value={newChar.bio} onChange={e => setNewChar({...newChar, bio: e.target.value})} className="bg-black/25 border border-white/10 focus:border-pink-500/50 outline-none text-white rounded-xl px-4 py-3 transition-all min-h-[140px] resize-y flex-1" placeholder="Notes, scraped biography, or character details..."></textarea>
                        </div>

                        <div className="sticky bottom-0 -mx-5 lg:-mx-7 -mb-5 lg:-mb-7 px-5 lg:px-7 py-4 border-t border-white/10 bg-slate-950/90 backdrop-blur-xl flex justify-end gap-3">
                            <button type="button" onClick={handleClose} disabled={submitting} className="px-5 py-2.5 rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-black uppercase tracking-widest transition-all disabled:opacity-40">Cancel</button>
                            <button type="submit" disabled={submitting} className="min-w-48 bg-gradient-to-r from-pink-600 to-rose-600 hover:from-pink-500 hover:to-rose-500 text-white font-black tracking-widest uppercase px-6 py-2.5 rounded-xl shadow-lg shadow-pink-950/30 transition-all disabled:opacity-60 disabled:cursor-wait">
                                {submitting ? (isEditing ? 'SAVING...' : 'CREATING...') : (isEditing ? 'SAVE CHANGES' : 'CREATE CHARACTER')}
                            </button>
                        </div>
                    </section>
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
                            setUseScrapedPortrait(false);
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
