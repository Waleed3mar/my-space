import React, { useCallback, useEffect, useState } from 'react';
import { API_BASE } from '../config';

const COMMUNITY_PAGE_SIZE = 40;

const jsonOrThrow = async (response, fallback) => {
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || fallback || `Request failed (${response.status})`);
    return data;
};

export default function PluginsManager() {
    const [plugins, setPlugins] = useState([]);
    const [query, setQuery] = useState('');
    const [packages, setPackages] = useState([]);
    const [catalogOffset, setCatalogOffset] = useState(0);
    const [catalogTotal, setCatalogTotal] = useState(0);
    const [catalogHasMore, setCatalogHasMore] = useState(false);
    const [busyId, setBusyId] = useState('');
    const [pluginsLoading, setPluginsLoading] = useState(true);
    const [error, setError] = useState('');
    const [message, setMessage] = useState('');

    const loadPlugins = useCallback(async () => {
        setPluginsLoading(true);
        try {
            const response = await fetch(`${API_BASE}/api/plugins`);
            setPlugins(await jsonOrThrow(response, 'Failed to load plugins'));
        } finally {
            setPluginsLoading(false);
        }
    }, []);

    const loadCommunityPage = useCallback(async (nextOffset = 0, searchQuery = '') => {
        setError('');
        setMessage('');
        setBusyId('community-search');
        try {
            const params = new URLSearchParams({
                channel: 'develop',
                query: searchQuery,
                offset: String(nextOffset),
                limit: String(COMMUNITY_PAGE_SIZE),
            });
            const response = await fetch(`${API_BASE}/api/plugins/community/packages?${params.toString()}`);
            const data = await jsonOrThrow(response, 'CommunityScrapers search failed');
            setPackages(data.packages || []);
            setCatalogOffset(data.offset || 0);
            setCatalogTotal(data.total || 0);
            setCatalogHasMore(Boolean(data.has_more));
        } finally {
            setBusyId('');
        }
    }, []);

    useEffect(() => {
        loadPlugins().catch((err) => setError(err.message));
        loadCommunityPage(0, '').catch((err) => setError(err.message));
    }, [loadCommunityPage, loadPlugins]);

    const searchCommunity = async (event) => {
        event?.preventDefault();
        setError('');
        setMessage('');
        try {
            await loadCommunityPage(0, query);
        } catch (err) {
            setError(err.message);
        }
    };

    const install = async (packageId) => {
        setBusyId(packageId);
        setError('');
        setMessage('');
        try {
            const response = await fetch(`${API_BASE}/api/plugins/community/install`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ package_id: packageId, channel: 'develop' }),
            });
            const plugin = await jsonOrThrow(response, 'Plugin install failed');
            setMessage(`${plugin.name} installed and verified.`);
            await loadPlugins();
        } catch (err) {
            setError(err.message);
        } finally {
            setBusyId('');
        }
    };

    const setEnabled = async (plugin, enabled) => {
        setBusyId(plugin.id);
        setError('');
        try {
            const response = await fetch(`${API_BASE}/api/plugins/${encodeURIComponent(plugin.id)}/enabled`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ enabled }),
            });
            await jsonOrThrow(response, 'Plugin state update failed');
            await loadPlugins();
        } catch (err) {
            setError(err.message);
        } finally {
            setBusyId('');
        }
    };

    const installedPackageIds = new Set(
        plugins
            .map((plugin) => plugin.manifest?.source?.package_id)
            .filter(Boolean),
    );

    return (
        <div className="space-y-8 animate-fade-in pb-12">
            <div className="border-b border-white/10 pb-4">
                <h3 className="text-3xl font-bold text-white">Plugins</h3>
                <p className="text-sm text-slate-400 mt-1">Local capability packages. Metadata scrapers are the first plugin category.</p>
            </div>

            {error && <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-200 px-4 py-3 text-sm">{error}</div>}
            {message && <div role="status" aria-live="polite" className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 text-emerald-200 px-4 py-3 text-sm">{message}</div>}

            <section className="space-y-3">
                <div>
                    <h4 className="text-lg font-bold text-white">Installed</h4>
                    <p className="text-xs text-slate-500">Capabilities and permissions are declared by the My Space wrapper manifest.</p>
                </div>
                <div className="space-y-3">
                    {plugins.map((plugin) => (
                        <div key={plugin.id} className="rounded-2xl border border-white/10 bg-black/20 p-4 flex gap-4 items-start">
                            <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                    <span className="font-bold text-white">{plugin.name}</span>
                                    <span className="text-[10px] uppercase tracking-widest px-2 py-0.5 rounded-full bg-cyan-500/10 border border-cyan-500/20 text-cyan-300">{plugin.category}</span>
                                    <span className="text-xs text-slate-600">v{plugin.version || 'unknown'}</span>
                                </div>
                                <div className="text-xs text-slate-500 mt-2 break-all">{plugin.id}</div>
                                <div className="flex gap-2 flex-wrap mt-3">
                                    {(plugin.manifest?.capabilities || []).map((capability) => <span key={capability} className="text-[10px] px-2 py-1 rounded-lg bg-white/5 text-slate-300">{capability}</span>)}
                                </div>
                                {!!plugin.manifest?.content_types?.length && (
                                    <div className="flex gap-2 flex-wrap mt-2">
                                        {plugin.manifest.content_types.map((type) => <span key={type} className="text-[10px] px-2 py-1 rounded-lg border border-cyan-500/20 text-cyan-300 bg-cyan-500/5">{type}</span>)}
                                        <span className={`text-[10px] px-2 py-1 rounded-lg border ${plugin.manifest?.compatibility?.status === 'partial' ? 'border-amber-500/30 text-amber-300 bg-amber-500/5' : 'border-emerald-500/20 text-emerald-300 bg-emerald-500/5'}`}>
                                            {plugin.manifest?.compatibility?.status === 'partial' ? 'Partial compatibility' : 'Supported'}
                                        </span>
                                    </div>
                                )}
                                {!!plugin.manifest?.compatibility?.unsupported_driver_features?.length && (
                                    <div className="text-[10px] text-amber-300 mt-2">Needs browser driver: {plugin.manifest.compatibility.unsupported_driver_features.join(', ')}</div>
                                )}
                                {!!plugin.manifest?.compatibility?.unsupported_postprocess?.length && (
                                    <div className="text-[10px] text-amber-300 mt-1">Unsupported post-process: {plugin.manifest.compatibility.unsupported_postprocess.join(', ')}</div>
                                )}
                                <div className="flex gap-2 flex-wrap mt-2">
                                    {(plugin.manifest?.permissions || []).map((permission) => <span key={permission} className={`text-[10px] px-2 py-1 rounded-lg border ${permission === 'execute-script' ? 'border-amber-500/30 text-amber-300 bg-amber-500/5' : 'border-white/10 text-slate-400'}`}>permission: {permission}</span>)}
                                </div>
                            </div>
                            <label className="flex items-center gap-2 text-xs text-slate-400 cursor-pointer">
                                <input type="checkbox" checked={plugin.enabled} disabled={busyId === plugin.id} onChange={(event) => setEnabled(plugin, event.target.checked)} className="accent-indigo-500" />
                                Enabled
                            </label>
                        </div>
                    ))}
                    {pluginsLoading && <div role="status" className="rounded-2xl border border-dashed border-white/10 p-6 text-sm text-slate-500">Loading installed plugins…</div>}
                    {!pluginsLoading && !plugins.length && <div className="rounded-2xl border border-dashed border-white/10 p-6 text-sm text-slate-600">No plugins installed.</div>}
                </div>
            </section>

            <section className="space-y-4 border-t border-white/10 pt-8">
                <div>
                    <h4 className="text-lg font-bold text-white">Stash CommunityScrapers</h4>
                    <p className="text-xs text-slate-500">Browse the complete develop catalog. Packages are SHA-256 verified when installed, then inspected and wrapped as My Space plugins.</p>
                </div>
                <form onSubmit={searchCommunity} className="flex gap-3">
                    <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search package name…" className="flex-1 bg-neutral-950 border border-white/10 rounded-xl px-4 py-2 outline-none focus:border-indigo-500/50" />
                    <button disabled={busyId === 'community-search'} className="px-5 py-2 rounded-xl bg-indigo-600/30 border border-indigo-500/30 hover:bg-indigo-600/50 text-indigo-100 font-bold disabled:opacity-40">Search / Browse</button>
                </form>
                <div className="flex items-center justify-between gap-3 text-xs text-slate-500">
                    <span>
                        {busyId === 'community-search'
                            ? 'Loading community catalog…'
                            : catalogTotal
                                ? `Showing ${catalogOffset + 1}-${Math.min(catalogOffset + packages.length, catalogTotal)} of ${catalogTotal}`
                                : 'No matching packages'}
                    </span>
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            disabled={catalogOffset === 0 || busyId === 'community-search'}
                            onClick={() => loadCommunityPage(Math.max(0, catalogOffset - COMMUNITY_PAGE_SIZE), query).catch((err) => setError(err.message))}
                            className="px-3 py-1.5 rounded-lg border border-white/10 bg-white/5 hover:bg-white/10 disabled:opacity-30"
                        >
                            Previous
                        </button>
                        <button
                            type="button"
                            disabled={!catalogHasMore || busyId === 'community-search'}
                            onClick={() => loadCommunityPage(catalogOffset + COMMUNITY_PAGE_SIZE, query).catch((err) => setError(err.message))}
                            className="px-3 py-1.5 rounded-lg border border-white/10 bg-white/5 hover:bg-white/10 disabled:opacity-30"
                        >
                            Next
                        </button>
                    </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {packages.map((pkg) => {
                        const installed = installedPackageIds.has(pkg.id);
                        return (
                            <div key={pkg.id} className="rounded-xl border border-white/10 bg-black/20 p-4 flex items-center gap-3">
                                <div className="flex-1 min-w-0">
                                    <div className="font-bold text-white truncate">{pkg.name}</div>
                                    <div className="text-[11px] text-slate-500">{pkg.id} · {pkg.version}</div>
                                    {!!pkg.requires?.length && <div className="text-[10px] text-amber-300 mt-1">Requires: {pkg.requires.join(', ')}</div>}
                                </div>
                                <button
                                    type="button"
                                    disabled={installed || busyId === pkg.id}
                                    onClick={() => install(pkg.id)}
                                    className="px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-sm disabled:opacity-40"
                                >
                                    {installed ? 'Installed' : busyId === pkg.id ? 'Installing…' : 'Install'}
                                </button>
                            </div>
                        );
                    })}
                    {busyId !== 'community-search' && packages.length === 0 && (
                        <div className="md:col-span-2 rounded-2xl border border-dashed border-white/10 p-8 text-center text-sm text-slate-600">
                            No community packages match this search.
                        </div>
                    )}
                </div>
            </section>
        </div>
    );
}
