import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { API_BASE } from '../config';
import { APP_NAV_ITEMS } from '../config/appSurfaces';

const GROUP_LIMIT = 6;

const asStrings = (value) => {
    if (Array.isArray(value)) return value.map(entry => String(entry || '')).filter(Boolean);
    if (value === null || value === undefined || value === '') return [];
    if (typeof value === 'string') {
        try {
            const parsed = JSON.parse(value);
            if (Array.isArray(parsed)) return parsed.map(entry => String(entry || '')).filter(Boolean);
        } catch {
            return value.split(',').map(entry => entry.trim()).filter(Boolean);
        }
    }
    return [String(value)];
};

const searchable = (...values) => values
    .flatMap(asStrings)
    .map(value => value.trim().toLowerCase())
    .filter(Boolean)
    .join(' ');

const scoreCandidate = (candidate, query) => {
    if (!query) return 1;
    const label = String(candidate.label || '').toLowerCase();
    if (label === query) return 100;
    if (label.startsWith(query)) return 80;
    if (label.includes(query)) return 60;
    if (candidate.searchText.startsWith(query)) return 40;
    if (candidate.searchText.includes(query)) return 20;
    return 0;
};

const ranked = (items, query, limit = GROUP_LIMIT) => items
    .map(item => ({ item, score: scoreCandidate(item, query) }))
    .filter(entry => entry.score > 0)
    .sort((left, right) => right.score - left.score || left.item.label.localeCompare(right.item.label))
    .slice(0, limit)
    .map(entry => entry.item);

const requireJson = async (url) => {
    const response = await fetch(url);
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error(body?.detail || `HTTP ${response.status}`);
    return body;
};

const mediaLabel = (media) => String(media?.file_name || media?.title || media?.name || media?.file_path || `Media ${media?.id ?? ''}`).trim();

const mediaLocation = (media) => {
    const parts = String(media?.file_path || '').split(/[\\/]+/).filter(Boolean);
    if (parts.length < 2) return '';
    return parts.slice(Math.max(0, parts.length - 3), -1).join(' / ');
};

export default function CommandPalette({
    mediaList = [],
    onNavigate,
    onOpenMedia,
    onOpenCharacter,
    onOpenMetadata,
    onOpenAlbum,
}) {
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [activeIndex, setActiveIndex] = useState(0);
    const [remoteData, setRemoteData] = useState({ characters: [], tags: [], albums: [], studios: [] });
    const [loading, setLoading] = useState(false);
    const [loadIssue, setLoadIssue] = useState('');
    const inputRef = useRef(null);
    const previousFocusRef = useRef(null);
    const loadRequestRef = useRef(0);
    const deferredQuery = useDeferredValue(query.trim().toLowerCase());

    const closePalette = useCallback((restoreFocus = true) => {
        setOpen(false);
        setQuery('');
        setActiveIndex(0);
        if (restoreFocus) {
            const previous = previousFocusRef.current;
            window.requestAnimationFrame(() => previous?.focus?.());
        }
        previousFocusRef.current = null;
    }, []);

    const openPalette = useCallback(() => {
        previousFocusRef.current = document.activeElement;
        setOpen(true);
        setQuery('');
        setActiveIndex(0);
        window.requestAnimationFrame(() => inputRef.current?.focus());
    }, []);

    useEffect(() => {
        if (!open) return undefined;
        const requestId = ++loadRequestRef.current;
        setLoading(true);
        setLoadIssue('');

        Promise.allSettled([
            requireJson(`${API_BASE}/api/characters`),
            requireJson(`${API_BASE}/api/manage/sources/tags`),
            requireJson(`${API_BASE}/api/manage/sources/albums`),
            requireJson(`${API_BASE}/api/manage/sources/studios`),
        ]).then(([characters, tags, albums, studios]) => {
            if (loadRequestRef.current !== requestId) return;
            const failures = [characters, tags, albums, studios].filter(result => result.status === 'rejected').length;
            setRemoteData({
                characters: characters.status === 'fulfilled' && Array.isArray(characters.value) ? characters.value : [],
                tags: tags.status === 'fulfilled' && Array.isArray(tags.value) ? tags.value : [],
                albums: albums.status === 'fulfilled' && Array.isArray(albums.value) ? albums.value : [],
                studios: studios.status === 'fulfilled' && Array.isArray(studios.value) ? studios.value : [],
            });
            setLoadIssue(failures ? `${failures} search source${failures === 1 ? '' : 's'} could not be loaded.` : '');
        }).finally(() => {
            if (loadRequestRef.current === requestId) setLoading(false);
        });

        return () => {
            loadRequestRef.current += 1;
        };
    }, [open]);

    const actionCandidates = useMemo(() => APP_NAV_ITEMS.map(item => ({
        key: `action:${item.id}`,
        kind: 'action',
        label: `Open ${item.label}`,
        subtitle: 'Quick navigation',
        searchText: searchable(item.label, item.id, 'open navigate go'),
        payload: item,
    })), []);

    const mediaCandidates = useMemo(() => (Array.isArray(mediaList) ? mediaList : [])
        .filter(media => media && !media.is_hidden && media.source_available !== false)
        .map(media => {
            const label = mediaLabel(media);
            const context = [
                media.file_type,
                media.album || media.album_name,
                media.studio || media.studio_name,
                mediaLocation(media),
            ].filter(Boolean).join(' • ');
            return {
                key: `media:${media.id}`,
                kind: 'media',
                label,
                subtitle: context || media.file_path || 'Media',
                searchText: searchable(
                    label,
                    media.file_path,
                    media.album,
                    media.album_name,
                    media.studio,
                    media.studio_name,
                    media.tags,
                    media.tag_names,
                    media.characters,
                    media.character_list,
                ),
                payload: media,
            };
        }), [mediaList]);

    const characterCandidates = useMemo(() => remoteData.characters.map(character => ({
        key: `character:${character.id}`,
        kind: 'character',
        label: String(character.name || `Character ${character.id}`),
        subtitle: [character.nationality, character.gender].filter(Boolean).join(' • ') || 'Character',
        searchText: searchable(character.name, character.aliases, character.nationality, character.description),
        payload: character,
    })), [remoteData.characters]);

    const tagCandidates = useMemo(() => remoteData.tags.map(tag => ({
        key: `tag:${tag.id}`,
        kind: 'tag',
        label: String(tag.name || `Tag ${tag.id}`),
        subtitle: tag.parent_name ? `Tag • ${tag.parent_name}` : 'Tag',
        searchText: searchable(tag.name, tag.aliases, tag.description, tag.parent_name),
        payload: tag,
    })), [remoteData.tags]);

    const albumCandidates = useMemo(() => remoteData.albums.map(album => ({
        key: `album:${album.id}`,
        kind: 'album',
        label: String(album.name || `Album ${album.id}`),
        subtitle: album.is_active === false || album.is_active === 0 ? 'Album • Inactive' : 'Album',
        searchText: searchable(album.name, 'album'),
        payload: album,
    })), [remoteData.albums]);

    const studioCandidates = useMemo(() => remoteData.studios.map(studio => ({
        key: `studio:${studio.id}`,
        kind: 'studio',
        label: String(studio.name || `Studio ${studio.id}`),
        subtitle: studio.parent_name ? `Studio • ${studio.parent_name}` : 'Studio',
        searchText: searchable(studio.name, studio.aliases, studio.description, studio.parent_name, studio.url),
        payload: studio,
    })), [remoteData.studios]);

    const groups = useMemo(() => {
        const queryValue = deferredQuery;
        const next = [{
            id: 'actions',
            label: 'Quick actions',
            items: queryValue ? ranked(actionCandidates, queryValue, APP_NAV_ITEMS.length) : actionCandidates,
        }];

        if (queryValue) {
            next.push(
                { id: 'media', label: 'Media', items: ranked(mediaCandidates, queryValue) },
                { id: 'characters', label: 'Characters', items: ranked(characterCandidates, queryValue) },
                { id: 'tags', label: 'Tags', items: ranked(tagCandidates, queryValue) },
                { id: 'albums', label: 'Albums', items: ranked(albumCandidates, queryValue) },
                { id: 'studios', label: 'Studios', items: ranked(studioCandidates, queryValue) },
            );
        }

        let flatIndex = 0;
        return next
            .filter(group => group.items.length > 0)
            .map(group => ({
                ...group,
                items: group.items.map(item => ({ ...item, flatIndex: flatIndex++ })),
            }));
    }, [actionCandidates, albumCandidates, characterCandidates, deferredQuery, mediaCandidates, studioCandidates, tagCandidates]);

    const flatResults = useMemo(() => groups.flatMap(group => group.items), [groups]);

    useEffect(() => {
        setActiveIndex(0);
    }, [deferredQuery, open]);

    useEffect(() => {
        if (!open || !flatResults.length) return;
        const safeIndex = Math.min(activeIndex, flatResults.length - 1);
        if (safeIndex !== activeIndex) {
            setActiveIndex(safeIndex);
            return;
        }
        document.getElementById(`command-palette-result-${safeIndex}`)?.scrollIntoView({ block: 'nearest' });
    }, [activeIndex, flatResults.length, open]);

    const runResult = useCallback((result) => {
        if (!result) return;
        closePalette(false);
        if (result.kind === 'action') onNavigate?.(result.payload.id);
        else if (result.kind === 'media') onOpenMedia?.(result.payload);
        else if (result.kind === 'character') onOpenCharacter?.(result.payload);
        else if (result.kind === 'tag') onOpenMetadata?.('tags', result.payload);
        else if (result.kind === 'studio') onOpenMetadata?.('studios', result.payload);
        else if (result.kind === 'album') onOpenAlbum?.(result.payload);
    }, [closePalette, onNavigate, onOpenAlbum, onOpenCharacter, onOpenMedia, onOpenMetadata]);

    useEffect(() => {
        const handleKeyDown = (event) => {
            const commandKey = (event.ctrlKey || event.metaKey) && String(event.key || '').toLowerCase() === 'k';
            if (commandKey) {
                event.preventDefault();
                event.stopPropagation();
                if (open) closePalette();
                else openPalette();
                return;
            }
            if (!open) return;
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                closePalette();
                return;
            }
            if (event.key === 'ArrowDown' && flatResults.length) {
                event.preventDefault();
                event.stopPropagation();
                setActiveIndex(index => (index + 1) % flatResults.length);
                return;
            }
            if (event.key === 'ArrowUp' && flatResults.length) {
                event.preventDefault();
                event.stopPropagation();
                setActiveIndex(index => (index - 1 + flatResults.length) % flatResults.length);
                return;
            }
            if (event.key === 'Enter' && flatResults.length) {
                event.preventDefault();
                event.stopPropagation();
                runResult(flatResults[Math.min(activeIndex, flatResults.length - 1)]);
            }
        };
        window.addEventListener('keydown', handleKeyDown, true);
        return () => window.removeEventListener('keydown', handleKeyDown, true);
    }, [activeIndex, closePalette, flatResults, open, openPalette, runResult]);

    if (!open) return null;

    return (
        <div
            className="command-palette-overlay"
            onMouseDown={event => {
                if (event.target === event.currentTarget) closePalette();
            }}
        >
            <section className="command-palette" role="dialog" aria-modal="true" aria-labelledby="command-palette-title">
                <div className="command-palette__search-row">
                    <div className="command-palette__search-icon" aria-hidden="true">⌕</div>
                    <input
                        ref={inputRef}
                        className="command-palette__input"
                        value={query}
                        onChange={event => setQuery(event.target.value)}
                        placeholder="Search media, characters, tags, albums, studios…"
                        role="combobox"
                        aria-label="Global search"
                        aria-expanded="true"
                        aria-controls="command-palette-results"
                        aria-autocomplete="list"
                        aria-activedescendant={flatResults.length ? `command-palette-result-${Math.min(activeIndex, flatResults.length - 1)}` : undefined}
                    />
                    <kbd className="command-palette__shortcut">Esc</kbd>
                </div>

                <div className="command-palette__header">
                    <div>
                        <span id="command-palette-title">Command Palette</span>
                        <small>{deferredQuery ? 'Global Search' : 'Quick Actions'}</small>
                    </div>
                    {loading && <span className="command-palette__loading" role="status">Refreshing library…</span>}
                </div>

                <div id="command-palette-results" className="command-palette__results" role="listbox" aria-label="Command palette results">
                    {groups.map(group => (
                        <div className="command-palette__group" key={group.id}>
                            <div className="command-palette__group-label">{group.label}</div>
                            {group.items.map(result => (
                                <button
                                    id={`command-palette-result-${result.flatIndex}`}
                                    type="button"
                                    role="option"
                                    aria-selected={activeIndex === result.flatIndex}
                                    className={`command-palette__result ${activeIndex === result.flatIndex ? 'is-active' : ''}`}
                                    key={result.key}
                                    onMouseEnter={() => setActiveIndex(result.flatIndex)}
                                    onClick={() => runResult(result)}
                                >
                                    <span className={`command-palette__type command-palette__type--${result.kind}`}>{result.kind}</span>
                                    <span className="command-palette__result-copy">
                                        <strong>{result.label}</strong>
                                        <small>{result.subtitle}</small>
                                    </span>
                                    {activeIndex === result.flatIndex && <span className="command-palette__enter-hint">Enter ↵</span>}
                                </button>
                            ))}
                        </div>
                    ))}

                    {deferredQuery && !flatResults.length && !loading && (
                        <div className="command-palette__empty">No matches for “{query.trim()}”.</div>
                    )}
                </div>

                <footer className="command-palette__footer">
                    <span><kbd>↑</kbd><kbd>↓</kbd> Navigate</span>
                    <span><kbd>Enter</kbd> Open</span>
                    <span><kbd>Ctrl</kbd><kbd>K</kbd> Toggle</span>
                    {loadIssue && <span className="command-palette__issue" role="status">{loadIssue}</span>}
                </footer>
            </section>
        </div>
    );
}
