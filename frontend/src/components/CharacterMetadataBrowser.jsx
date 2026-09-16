import React, { useEffect, useMemo, useState } from 'react';
import { API_BASE } from '../config';

const DEFAULT_FIELDS = [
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

const fieldRows = (candidate) => [
    ['name', 'Name', candidate?.name],
    ['alias', 'Aliases', (candidate?.aliases || []).join(', ')],
    ['gender', 'Gender', candidate?.gender],
    ['nationality', 'Country', candidate?.country],
    ['metadata.birthdate', 'Birth date', candidate?.birthdate],
    ['metadata.death_date', 'Death date', candidate?.death_date],
    ['metadata.ethnicity', 'Ethnicity', candidate?.ethnicity],
    ['metadata.height', 'Height', candidate?.height],
    ['metadata.weight', 'Weight', candidate?.weight],
    ['metadata.hair_color', 'Hair', candidate?.hair_color],
    ['metadata.eye_color', 'Eyes', candidate?.eye_color],
    ['metadata.career_start', 'Career start', candidate?.career_start],
    ['metadata.career_end', 'Career end', candidate?.career_end],
    ['bio', 'Details', candidate?.details],
].filter(([, , value]) => value);

export default function CharacterMetadataBrowser({ isOpen, onClose, targetCharacter = null, onImported }) {
    const [providers, setProviders] = useState([]);
    const [providerId, setProviderId] = useState('');
    const [runtimeProviderId, setRuntimeProviderId] = useState('');
    const [query, setQuery] = useState('');
    const [results, setResults] = useState([]);
    const [candidate, setCandidate] = useState(null);
    const [selectedFields, setSelectedFields] = useState(DEFAULT_FIELDS);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const [error, setError] = useState('');
    const [showRaw, setShowRaw] = useState(false);

    const selectedProvider = useMemo(
        () => providers.find((provider) => provider.package_id === providerId),
        [providers, providerId]
    );

    const loadProviders = async () => {
        const response = await fetch(`${API_BASE}/api/metadata/community/providers?channel=develop&limit=300`);
        const data = await readJson(response, 'Failed to load Stash metadata providers');
        const available = Array.isArray(data.providers) ? data.providers : [];
        setProviders(available);
        const preferredProvider = available.find(
            (provider) => provider.supports_name_search && provider.compatibility?.status === 'supported' && provider.installed
        ) || available.find(
            (provider) => provider.supports_name_search && provider.compatibility?.status === 'supported'
        ) || available.find((provider) => provider.supports_name_search) || available[0];
        setProviderId((current) => current || preferredProvider?.package_id || '');
    };

    const ensureProvider = async (provider) => {
        if (!provider) throw new Error('Choose a provider first.');
        let pluginId = provider.provider_id;
        if (!provider.installed) {
            setMessage(`Installing ${provider.scraper_name || provider.name}…`);
            const response = await fetch(`${API_BASE}/api/plugins/community/install`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ package_id: provider.package_id, channel: 'develop' }),
            });
            const plugin = await readJson(response, `Failed to install ${provider.name}`);
            pluginId = plugin.id;
            setProviders((current) => current.map((item) => item.package_id === provider.package_id
                ? { ...item, installed: true, enabled: true, provider_id: plugin.id, installed_version: plugin.version }
                : item));
        } else if (!provider.enabled) {
            const response = await fetch(`${API_BASE}/api/plugins/${encodeURIComponent(provider.provider_id)}/enabled`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ enabled: true }),
            });
            await readJson(response, `Failed to enable ${provider.name}`);
            setProviders((current) => current.map((item) => item.package_id === provider.package_id
                ? { ...item, enabled: true }
                : item));
        }
        setRuntimeProviderId(pluginId);
        return pluginId;
    };

    useEffect(() => {
        if (!isOpen) return;
        setQuery(targetCharacter?.name || '');
        setResults([]);
        setCandidate(null);
        setSelectedFields(DEFAULT_FIELDS);
        setRuntimeProviderId('');
        setError('');
        setMessage('');
        setShowRaw(false);
        loadProviders().catch((err) => setError(err.message));
    }, [isOpen, targetCharacter?.id, targetCharacter?.name]);

    if (!isOpen) return null;

    const runSearch = async (event) => {
        event?.preventDefault();
        if (!providerId || !query.trim()) return;
        setBusy(true);
        setError('');
        setMessage('');
        setResults([]);
        setCandidate(null);
        try {
            const provider = selectedProvider;
            const isUrl = /^https?:\/\//i.test(query.trim());
            if (isUrl && !provider?.supports_url_lookup) {
                throw new Error(`${provider?.scraper_name || provider?.name || 'This provider'} does not support profile URL lookup.`);
            }
            if (!isUrl && !provider?.supports_name_search) {
                throw new Error(`${provider?.scraper_name || provider?.name || 'This provider'} supports URL lookup only.`);
            }
            const activeProviderId = await ensureProvider(provider);
            setMessage('');
            if (isUrl) {
                const seed = { source_url: query.trim() };
                const response = await fetch(`${API_BASE}/api/metadata/performers/details`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ provider_id: activeProviderId, candidate: seed }),
                });
                const detail = await readJson(response, 'Profile lookup failed');
                setResults([detail]);
                setCandidate(detail);
            } else {
                const response = await fetch(`${API_BASE}/api/metadata/performers/search`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ provider_id: activeProviderId, query: query.trim() }),
                });
                const data = await readJson(response, 'Metadata search failed');
                setResults(Array.isArray(data.results) ? data.results : []);
                if (!data.results?.length) setMessage('No matches returned by this provider.');
            }
        } catch (err) {
            setError(err.message);
        } finally {
            setBusy(false);
        }
    };

    const inspectCandidate = async (item) => {
        setBusy(true);
        setError('');
        try {
            const activeProviderId = item.provider_id || runtimeProviderId || await ensureProvider(selectedProvider);
            const response = await fetch(`${API_BASE}/api/metadata/performers/details`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ provider_id: activeProviderId, candidate: item }),
            });
            setCandidate(await readJson(response, 'Failed to load performer details'));
        } catch (err) {
            setError(err.message);
        } finally {
            setBusy(false);
        }
    };

    const toggleField = (field) => {
        setSelectedFields((current) => current.includes(field)
            ? current.filter((value) => value !== field)
            : [...current, field]);
    };

    const importCandidate = async () => {
        if (!candidate) return;
        setBusy(true);
        setError('');
        try {
            const activeProviderId = candidate.provider_id || runtimeProviderId || await ensureProvider(selectedProvider);
            const response = await fetch(`${API_BASE}/api/metadata/performers/import`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    provider_id: activeProviderId,
                    candidate,
                    character_id: targetCharacter?.id || null,
                    fields: selectedFields,
                }),
            });
            const data = await readJson(response, 'Failed to import metadata');
            setMessage(targetCharacter ? 'Character metadata updated.' : 'Character created from metadata.');
            onImported?.(data);
        } catch (err) {
            setError(err.message);
        } finally {
            setBusy(false);
        }
    };

    const rows = fieldRows(candidate);
    const installedCount = providers.filter((provider) => provider.installed).length;

    return (
        <div className="fixed inset-0 z-[650] bg-black/75 backdrop-blur-md flex items-center justify-center p-4" onMouseDown={(event) => event.target === event.currentTarget && onClose?.()}>
            <div className="character-metadata-surface w-full max-w-6xl max-h-[90vh] overflow-hidden rounded-3xl border border-pink-400/20 bg-slate-950/95 shadow-2xl flex flex-col">
                <div className="px-6 py-4 border-b border-white/10 flex items-center gap-4">
                    <div className="flex-1 min-w-0">
                        <div className="text-[11px] uppercase tracking-[0.24em] text-pink-400 font-black">Metadata Providers</div>
                        <h2 className="text-xl font-black text-white truncate">{targetCharacter ? `Update ${targetCharacter.name}` : 'Create character from metadata'}</h2>
                    </div>
                    <button type="button" onClick={onClose} className="w-9 h-9 rounded-full border border-white/10 bg-white/5 hover:bg-white/10 text-slate-300">×</button>
                </div>

                <div className="p-6 overflow-y-auto space-y-5">
                    <div className="rounded-2xl border border-cyan-400/20 bg-cyan-500/5 p-4 flex items-center justify-between gap-4">
                        <div>
                            <div className="font-bold text-cyan-200">{providers.length} Stash character providers available</div>
                            <div className="text-xs text-slate-400 mt-1">{installedCount} installed. Any other provider is installed automatically the first time you use it.</div>
                        </div>
                        <div className="text-[10px] uppercase tracking-[0.18em] text-cyan-300/80 border border-cyan-400/20 rounded-full px-3 py-1">CommunityScrapers</div>
                    </div>

                    <form onSubmit={runSearch} className="grid grid-cols-1 md:grid-cols-[240px_1fr_auto] gap-3">
                        <select value={providerId} onChange={(event) => setProviderId(event.target.value)} className="bg-slate-900 border border-white/10 rounded-xl px-3 py-2 text-sm outline-none focus:border-pink-400/50">
                            <option value="">Choose provider…</option>
                            {providers.map((provider) => (
                                <option key={provider.package_id} value={provider.package_id}>
                                    {provider.scraper_name || provider.name}{provider.supports_name_search ? ' · Search' : ' · URL only'}{provider.installed ? ' · Installed' : ''}
                                </option>
                            ))}
                        </select>
                        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name or a supported profile URL…" className="bg-slate-900 border border-white/10 rounded-xl px-4 py-2 text-sm outline-none focus:border-pink-400/50" />
                        <button disabled={busy || !providerId || !query.trim()} className="px-5 py-2 rounded-xl bg-pink-600/80 hover:bg-pink-500 text-white font-bold disabled:opacity-40">{busy ? 'Working…' : 'Search'}</button>
                    </form>

                    {selectedProvider && (
                        <div className="space-y-2">
                            <div className="text-[11px] text-slate-500 flex flex-wrap gap-x-4 gap-y-1">
                                <span>Stash CommunityScrapers</span>
                                <span>Capabilities: {(selectedProvider.capabilities || []).join(', ') || 'none'}</span>
                                <span>{selectedProvider.installed ? 'Installed' : 'Installs on first use'}</span>
                                <span className={selectedProvider.compatibility?.status === 'partial' ? 'text-amber-300' : 'text-emerald-300'}>{selectedProvider.compatibility?.status || 'unknown'} compatibility</span>
                            </div>
                            {selectedProvider.package_id === 'WikiData' && (
                                <div className="text-[11px] text-amber-300/80">
                                    Stash&apos;s current Wikidata name query has its own performer scope. For general public figures, paste a Wikidata profile URL for an exact lookup.
                                </div>
                            )}
                        </div>
                    )}

                    {error && <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-200 px-4 py-3 text-sm">{error}</div>}
                    {message && <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 text-emerald-200 px-4 py-3 text-sm">{message}</div>}

                    <div className="grid grid-cols-1 lg:grid-cols-[0.8fr_1.2fr] gap-5 min-h-[360px]">
                        <div className="rounded-2xl border border-white/10 bg-black/20 overflow-hidden">
                            <div className="px-4 py-3 border-b border-white/10 text-xs uppercase tracking-widest font-black text-slate-400">Matches</div>
                            <div className="max-h-[480px] overflow-y-auto divide-y divide-white/5">
                                {results.map((item, index) => (
                                    <button key={`${item.external_id || item.source_url || item.name}-${index}`} type="button" onClick={() => inspectCandidate(item)} className={`w-full text-left p-4 hover:bg-white/5 transition-colors ${candidate?.source_url === item.source_url ? 'bg-pink-500/10' : ''}`}>
                                        <div className="font-bold text-white">{item.name || 'Unnamed result'}</div>
                                        <div className="text-xs text-slate-500 truncate mt-1">{item.source_url || item.external_id || 'No external identity'}</div>
                                    </button>
                                ))}
                                {!results.length && <div className="p-6 text-sm text-slate-600">Search results will appear here.</div>}
                            </div>
                        </div>

                        <div className="rounded-2xl border border-white/10 bg-black/20 overflow-hidden">
                            <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
                                <span className="text-xs uppercase tracking-widest font-black text-slate-400">Current ↔ Incoming</span>
                                {candidate && <button type="button" onClick={() => setShowRaw((value) => !value)} className="text-[11px] text-cyan-300 hover:text-cyan-200">{showRaw ? 'Hide raw' : 'Raw data'}</button>}
                            </div>
                            {!candidate ? (
                                <div className="p-8 text-sm text-slate-600">Choose a result to inspect all returned fields before applying anything.</div>
                            ) : showRaw ? (
                                <pre className="p-4 text-[11px] text-slate-300 overflow-auto max-h-[480px] whitespace-pre-wrap">{JSON.stringify(candidate.raw || candidate, null, 2)}</pre>
                            ) : (
                                <div className="p-4 space-y-4">
                                    <div className="flex gap-4 items-start">
                                        {candidate.image_url && <img src={candidate.image_url} alt="" className="w-24 h-32 rounded-xl object-cover border border-white/10 bg-slate-900" />}
                                        <div className="min-w-0">
                                            <h3 className="text-2xl font-black text-white">{candidate.name}</h3>
                                            <div className="text-xs text-slate-500 mt-1 break-all">{candidate.source_url}</div>
                                            <div className="text-xs text-pink-300 mt-2">{candidate.provider_name} · {candidate.external_id || 'no external id'}</div>
                                        </div>
                                    </div>
                                    <div className="divide-y divide-white/5 rounded-xl border border-white/5 overflow-hidden">
                                        {rows.map(([field, label, value], index) => (
                                            <label key={`${field}-${label}-${index}`} className="grid grid-cols-[28px_120px_1fr] gap-3 p-3 bg-white/[0.02] hover:bg-white/[0.04] items-start cursor-pointer">
                                                <input type="checkbox" checked={selectedFields.includes(field)} onChange={() => toggleField(field)} className="mt-1 accent-pink-500" />
                                                <span className="text-xs font-bold text-slate-400">{label}</span>
                                                <div className="min-w-0">
                                                    {targetCharacter && <div className="text-[11px] text-slate-600 mb-1">Current: {label === 'Name' ? targetCharacter.name : label === 'Aliases' ? targetCharacter.alias : label === 'Gender' ? targetCharacter.gender : label === 'Country' ? targetCharacter.nationality : label === 'Details' ? targetCharacter.bio : '—'}</div>}
                                                    <div className="text-sm text-slate-200 whitespace-pre-wrap break-words line-clamp-5">{String(value)}</div>
                                                </div>
                                            </label>
                                        ))}
                                    </div>
                                    <button type="button" disabled={busy || !selectedFields.length} onClick={importCandidate} className="w-full py-3 rounded-xl bg-gradient-to-r from-pink-600 to-rose-600 text-white font-black tracking-wide disabled:opacity-40">
                                        {targetCharacter ? 'Apply selected fields' : 'Create character from selected fields'}
                                    </button>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
