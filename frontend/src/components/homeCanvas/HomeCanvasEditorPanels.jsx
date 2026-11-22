import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { API_BASE } from '../../config';
import { APP_NAV_ITEMS, CREATIVE_SUITE_SURFACES, HOME_SHORTCUT_ACTIONS } from '../../config/appSurfaces';
import SectionCommandBar from '../SectionCommandBar';
import {
    ANCHOR_POINTS,
    CANVAS_BREAKPOINTS,
    CANVAS_ITEM_TYPES,
    SHAPE_KINDS,
    SIZE_PRESETS,
    collectEntityValues,
    makeCanvasId,
} from './homeCanvasModel';
import {
    AMBIENT_MOTIONS,
    PRESENTATION_DIRECTIONS,
    PRESENTATION_TRANSITIONS,
    normalizePresentation,
} from './presentationEngine';

const SAVE_LABELS = {
    loading: 'Loading…',
    dirty: 'Unsaved',
    saving: 'Saving…',
    saved: 'Saved',
    conflict: 'Reload required',
    error: 'Save failed',
};

const EMPTY_HOME_ENTITY_CATALOG = { albums: [], tags: [], characters: [] };
const DEFAULT_EDITOR_SHORTCUTS = Object.freeze({
    delete: 'Delete',
    duplicate: 'Ctrl+D',
    group: 'Ctrl+G',
    ungroup: 'Ctrl+Shift+G',
    save: 'Ctrl+S',
    deselect: 'Escape',
});
const EDITOR_SHORTCUT_ROWS = Object.freeze([
    ['delete', 'Delete'],
    ['duplicate', 'Duplicate'],
    ['group', 'Group'],
    ['ungroup', 'Ungroup'],
    ['save', 'Save'],
    ['deselect', 'Deselect'],
]);

const shortcutDisplayLabel = (value) => String(value || '')
    .replace(/Control/gi, 'Ctrl')
    .replace(/Shift/gi, '⇧')
    .replace(/Delete/gi, 'Del')
    .replace(/Escape/gi, 'Esc')
    .replace(/\+/g, ' ');

const shortcutValueFromKeyEvent = (event) => {
    const key = event.key === ' ' ? 'Space' : String(event.key || '');
    if (!key || ['Control', 'Shift', 'Alt', 'Meta'].includes(key)) return '';
    const parts = [];
    if (event.ctrlKey || event.metaKey) parts.push('Ctrl');
    if (event.shiftKey) parts.push('Shift');
    if (event.altKey) parts.push('Alt');
    parts.push(key.length === 1 ? key.toUpperCase() : key);
    return parts.join('+');
};

function mergeCatalogEntities(catalogEntries, mediaList, entityType) {
    const mediaEntities = collectEntityValues(mediaList, entityType);
    const counts = new Map(mediaEntities.map(entry => [String(entry.label || '').trim().toLowerCase(), entry.count]));
    const merged = new Map();

    (Array.isArray(catalogEntries) ? catalogEntries : []).forEach(entry => {
        const label = String(entry?.name || '').trim();
        if (!label) return;
        merged.set(label.toLowerCase(), {
            value: label,
            label,
            count: entityType === 'character' ? Number(entry.media_count) || 0 : (counts.get(label.toLowerCase()) || 0),
        });
    });
    mediaEntities.forEach(entry => {
        const label = String(entry.label || '').trim();
        if (!label || merged.has(label.toLowerCase())) return;
        merged.set(label.toLowerCase(), { value: label, label, count: entry.count });
    });

    return [...merged.values()].sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }));
}

function useHomeEntityCatalog(enabled = true) {
    const [catalog, setCatalog] = useState(EMPTY_HOME_ENTITY_CATALOG);

    useEffect(() => {
        if (!enabled) return undefined;
        let cancelled = false;

        const refresh = async (event = null) => {
            const catalogs = event?.detail?.catalogs;
            if (
                Array.isArray(event?.detail?.ids)
                && !catalogs?.some(name => ['albums', 'tags', 'characters'].includes(name))
            ) return;
            const requests = [
                fetch(`${API_BASE}/api/manage/sources/albums`).then(response => response.ok ? response.json() : []),
                fetch(`${API_BASE}/api/manage/sources/tags`).then(response => response.ok ? response.json() : []),
                fetch(`${API_BASE}/api/characters`).then(response => response.ok ? response.json() : []),
            ];
            const [albums, tags, characters] = await Promise.all(requests).catch(() => [[], [], []]);
            if (cancelled) return;
            setCatalog({
                albums: Array.isArray(albums) ? albums.filter(entry => entry?.is_active !== 0 && entry?.is_active !== false) : [],
                tags: Array.isArray(tags) ? tags.filter(entry => entry?.is_active !== 0 && entry?.is_active !== false) : [],
                characters: Array.isArray(characters) ? characters : [],
            });
        };

        refresh();
        window.addEventListener('media-needs-refresh', refresh);
        return () => {
            cancelled = true;
            window.removeEventListener('media-needs-refresh', refresh);
        };
    }, [enabled]);

    return catalog;
}

function ToolbarChevron({ open = false }) {
    return (
        <svg className={`home-canvas-toolbar__chevron ${open ? 'is-open' : ''}`} viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4 6.25 8 10l4-3.75" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    );
}

export function HomeCanvasToolbar({
    editMode,
    saveState,
    breakpoint = 'desktop',
    canResetBreakpoint = false,
    selectionCount = 0,
    canUngroup = false,
    templates = [],
    scenes = [],
    activeSceneId = '',
    editorTool = 'select',
    canUndo = false,
    canRedo = false,
    onToggleEdit,
    onSave,
    onUndo,
    onRedo,
    onAddItem,
    onAddConnector,
    onGroup,
    onUngroup,
    onAddTemplate,
    onSaveTemplate,
    onToolChange,
    onBreakpointChange,
    onResetBreakpoint,
    onSceneChange,
    onCreateScene,
    onRenameScene,
    onDuplicateScene,
    onDeleteScene,
    onAlign,
    onDistribute,
    rounded = true,
    radius = 16,
}) {
    const activeScene = scenes.find(scene => scene.id === activeSceneId) || scenes[0] || null;
    const [renameSceneId, setRenameSceneId] = useState(null);
    const [renameValue, setRenameValue] = useState('');
    const [templateNameOpen, setTemplateNameOpen] = useState(false);
    const [templateName, setTemplateName] = useState('');
    const [toolbarCollapsed, setToolbarCollapsed] = useState(false);
    const [openTray, setOpenTray] = useState(null);
    const [arrangeScope, setArrangeScope] = useState('page');

    const startRenameScene = () => {
        if (!activeScene) return;
        setRenameSceneId(activeScene.id);
        setRenameValue(activeScene.name || 'Scene');
    };

    const finishRenameScene = () => {
        const nextName = renameValue.trim();
        if (renameSceneId && nextName) onRenameScene?.(renameSceneId, nextName);
        setRenameSceneId(null);
        setRenameValue('');
    };

    const cancelRenameScene = () => {
        setRenameSceneId(null);
        setRenameValue('');
    };

    const finishSaveTemplate = () => {
        const nextName = templateName.trim();
        if (nextName) onSaveTemplate?.(nextName);
        setTemplateNameOpen(false);
        setTemplateName('');
    };

    if (!editMode) {
        return null;
    }

    const toggleTray = (tray) => setOpenTray(current => current === tray ? null : tray);
    const closeTray = () => setOpenTray(null);

    return (
        <div className="home-canvas-toolbar-shell">
            <SectionCommandBar
                collapsed={toolbarCollapsed}
                minimized={toolbarCollapsed}
                rounded={rounded}
                radius={radius}
                width="100%"
                minWidth="0"
                maxWidth="calc(100vw - 24px)"
                className="home-canvas-command-bar"
                onToggleCollapse={() => {
                    setToolbarCollapsed(value => !value);
                    closeTray();
                }}
                collapseTitle={toolbarCollapsed ? 'Show Home tools' : 'Hide Home tools'}
            >
                <div className={`entity-toolbar home-canvas-toolbar ${toolbarCollapsed ? 'hidden' : ''}`} role="toolbar" aria-label="Home canvas tools">
                    <div className="entity-toolbar__zone entity-toolbar__zone--scope home-canvas-toolbar__scope">
                        <select
                            className="home-canvas-toolbar__scene-select"
                            value={activeSceneId}
                            onChange={event => {
                                cancelRenameScene();
                                onSceneChange?.(event.target.value);
                            }}
                            aria-label="Active Home scene"
                        >
                            {scenes.map(scene => <option key={scene.id} value={scene.id}>{scene.name}</option>)}
                        </select>
                        <button type="button" className={`entity-toolbar__trigger home-canvas-toolbar__trigger ${openTray === 'scene' ? 'is-active' : ''}`} onClick={() => toggleTray('scene')} aria-expanded={openTray === 'scene'} title="Scene tools">
                            <span>Scene</span><ToolbarChevron open={openTray === 'scene'} />
                        </button>
                    </div>

                    <div className="entity-toolbar__zone entity-toolbar__zone--work home-canvas-toolbar__work">
                        <button type="button" className={`entity-toolbar__icon-button ${editorTool === 'select' ? 'is-active' : ''}`} onClick={() => { closeTray(); onToolChange?.('select'); }} title="Select tool" aria-label="Select tool">↖</button>
                        <button type="button" className={`entity-toolbar__icon-button ${editorTool === 'draw' ? 'is-active' : ''}`} onClick={() => { closeTray(); onToolChange?.('draw'); }} title="Point path tool" aria-label="Point path tool">⌁</button>
                        <button type="button" className={`entity-toolbar__trigger home-canvas-toolbar__trigger ${openTray === 'add' ? 'is-active' : ''}`} onClick={() => toggleTray('add')} aria-expanded={openTray === 'add'} title="Add items"><span>Add</span><ToolbarChevron open={openTray === 'add'} /></button>
                        <button type="button" className={`entity-toolbar__trigger home-canvas-toolbar__trigger ${openTray === 'arrange' ? 'is-active' : ''}`} onClick={() => toggleTray('arrange')} aria-expanded={openTray === 'arrange'} title="Arrange selection"><span>Arrange</span><ToolbarChevron open={openTray === 'arrange'} /></button>
                        <button type="button" className={`entity-toolbar__trigger home-canvas-toolbar__trigger ${openTray === 'templates' ? 'is-active' : ''}`} onClick={() => toggleTray('templates')} aria-expanded={openTray === 'templates'} title="Templates"><span>Templates</span><ToolbarChevron open={openTray === 'templates'} /></button>
                    </div>

                    <div className="entity-toolbar__zone entity-toolbar__zone--view home-canvas-toolbar__view">
                        <button type="button" className={`entity-toolbar__trigger home-canvas-toolbar__trigger ${openTray === 'viewport' ? 'is-active' : ''}`} onClick={() => toggleTray('viewport')} aria-expanded={openTray === 'viewport'} title="Responsive layout"><span>{CANVAS_BREAKPOINTS[breakpoint]?.label || breakpoint}</span><ToolbarChevron open={openTray === 'viewport'} /></button>
                        <button type="button" className="entity-toolbar__icon-button" disabled={!canUndo} onClick={onUndo} title="Undo (Ctrl+Z)" aria-label="Undo">↶</button>
                        <button type="button" className="entity-toolbar__icon-button" disabled={!canRedo} onClick={onRedo} title="Redo (Ctrl+Shift+Z / Ctrl+Y)" aria-label="Redo">↷</button>
                        <button type="button" className="entity-toolbar__icon-button" onClick={onSave} title="Save now" aria-label="Save now">✓</button>
                        <span className={`home-canvas-save-state is-${saveState}`}>{SAVE_LABELS[saveState] || saveState}</span>
                        <button type="button" className="home-canvas-toolbar__done" onClick={onToggleEdit} title="Done editing" aria-label="Done editing">⏎</button>
                    </div>
                </div>

                <AnimatePresence initial={false}>
                    {openTray && !toolbarCollapsed && (
                        <motion.div
                            key={openTray}
                            initial={{ opacity: 0, y: -5 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -5 }}
                            transition={{ duration: 0.16 }}
                            className="entity-toolbar-tray home-canvas-toolbar-tray"
                        >
                            {openTray === 'scene' && (
                                <div className="home-canvas-toolbar-tray__row">
                                    {renameSceneId === activeSceneId ? (
                                        <div className="home-canvas-toolbar__rename">
                                            <input
                                                autoFocus
                                                value={renameValue}
                                                aria-label="Scene name"
                                                onChange={event => setRenameValue(event.target.value)}
                                                onKeyDown={event => {
                                                    if (event.key === 'Enter') { event.preventDefault(); finishRenameScene(); }
                                                    else if (event.key === 'Escape') { event.preventDefault(); cancelRenameScene(); }
                                                }}
                                            />
                                            <button type="button" onClick={finishRenameScene}>Save name</button>
                                        </div>
                                    ) : (
                                        <>
                                            <button type="button" onClick={onCreateScene}>＋ New scene</button>
                                            <button type="button" onClick={startRenameScene}>✎ Rename</button>
                                            <button type="button" onClick={onDuplicateScene}>⧉ Duplicate</button>
                                            <button type="button" disabled={scenes.length <= 1} onClick={onDeleteScene}>− Delete</button>
                                        </>
                                    )}
                                </div>
                            )}
                            {openTray === 'add' && (
                                <div className="home-canvas-toolbar-tray__row">
                                    <button type="button" onClick={() => onAddItem(CANVAS_ITEM_TYPES.WIDGET)}>＋ Widget</button>
                                    <button type="button" onClick={() => onAddItem(CANVAS_ITEM_TYPES.TEXT)}>＋ Text</button>
                                    <button type="button" onClick={() => onAddItem(CANVAS_ITEM_TYPES.SHAPE)}>＋ Shape</button>
                                    <button type="button" onClick={() => onAddItem(CANVAS_ITEM_TYPES.CONTAINER)}>＋ Section</button>
                                    <button type="button" onClick={() => onAddItem(CANVAS_ITEM_TYPES.SHORTCUT)}>＋ Shortcut</button>
                                    <button type="button" onClick={() => onAddItem(CANVAS_ITEM_TYPES.INTERACTIVE)}>＋ Interactive</button>
                                    <button type="button" disabled={selectionCount !== 2} onClick={onAddConnector}>＋ Connector</button>
                                </div>
                            )}
                            {openTray === 'arrange' && (
                                <div className="home-canvas-arrange-tray">
                                    <div className="home-canvas-arrange-tray__scope" aria-label="Alignment reference">
                                        <span>Align to</span>
                                        <button type="button" className={arrangeScope === 'page' ? 'is-active' : ''} onClick={() => setArrangeScope('page')}>▣ Page</button>
                                        <button type="button" className={arrangeScope === 'anchor' ? 'is-active' : ''} disabled={selectionCount < 2} onClick={() => setArrangeScope('anchor')}>◈ Anchor</button>
                                    </div>
                                    <div className="home-canvas-arrange-tray__group">
                                        <span>Alignment</span>
                                        <div className="home-canvas-arrange-tray__icons">
                                            <button type="button" disabled={selectionCount < (arrangeScope === 'anchor' ? 2 : 1)} onClick={() => onAlign?.('left', arrangeScope)} title="Align left" aria-label="Align left">⇤</button>
                                            <button type="button" disabled={selectionCount < (arrangeScope === 'anchor' ? 2 : 1)} onClick={() => onAlign?.('hcenter', arrangeScope)} title="Align horizontal center" aria-label="Align horizontal center">↔</button>
                                            <button type="button" disabled={selectionCount < (arrangeScope === 'anchor' ? 2 : 1)} onClick={() => onAlign?.('right', arrangeScope)} title="Align right" aria-label="Align right">⇥</button>
                                            <button type="button" disabled={selectionCount < (arrangeScope === 'anchor' ? 2 : 1)} onClick={() => onAlign?.('top', arrangeScope)} title="Align top" aria-label="Align top">↥</button>
                                            <button type="button" disabled={selectionCount < (arrangeScope === 'anchor' ? 2 : 1)} onClick={() => onAlign?.('vcenter', arrangeScope)} title="Align vertical center" aria-label="Align vertical center">↕</button>
                                            <button type="button" disabled={selectionCount < (arrangeScope === 'anchor' ? 2 : 1)} onClick={() => onAlign?.('bottom', arrangeScope)} title="Align bottom" aria-label="Align bottom">↧</button>
                                        </div>
                                    </div>
                                    <div className="home-canvas-arrange-tray__group">
                                        <span>Distribute</span>
                                        <div className="home-canvas-arrange-tray__icons">
                                            <button type="button" disabled={selectionCount < 3} onClick={() => onDistribute?.('horizontal')} title="Distribute horizontally" aria-label="Distribute horizontally">⇆</button>
                                            <button type="button" disabled={selectionCount < 3} onClick={() => onDistribute?.('vertical')} title="Distribute vertically" aria-label="Distribute vertically">⇅</button>
                                        </div>
                                    </div>
                                    <div className="home-canvas-arrange-tray__group">
                                        <span>Group</span>
                                        <div className="home-canvas-arrange-tray__icons">
                                            <button type="button" disabled={selectionCount < 2} onClick={onGroup} title="Group selection">⌘</button>
                                            <button type="button" disabled={!canUngroup} onClick={onUngroup} title="Ungroup">⌁</button>
                                        </div>
                                    </div>
                                    <span className="home-canvas-toolbar-tray__hint">Anchor = last selected item; it stays fixed.</span>
                                </div>
                            )}
                            {openTray === 'templates' && (
                                <div className="home-canvas-toolbar-tray__row">
                                    <select
                                        className="home-canvas-toolbar__template"
                                        defaultValue=""
                                        onChange={event => {
                                            if (event.target.value) onAddTemplate?.(event.target.value);
                                            event.target.value = '';
                                        }}
                                        aria-label="Add Home template"
                                    >
                                        <option value="">Insert template…</option>
                                        <optgroup label="Built in">
                                            <option value="hero">Hero Slideshow</option>
                                            <option value="stack">Photo Stack</option>
                                            <option value="grid">Media Grid</option>
                                            <option value="entities">Entity List</option>
                                        </optgroup>
                                        {templates.length > 0 && (
                                            <optgroup label="My templates">
                                                {templates.map(template => <option key={template.id} value={`custom:${template.id}`}>{template.name}</option>)}
                                            </optgroup>
                                        )}
                                    </select>
                                    {templateNameOpen ? (
                                        <div className="home-canvas-toolbar__template-save">
                                            <input
                                                autoFocus
                                                value={templateName}
                                                placeholder="Template name"
                                                aria-label="Custom template name"
                                                onChange={event => setTemplateName(event.target.value)}
                                                onKeyDown={event => {
                                                    if (event.key === 'Enter') { event.preventDefault(); finishSaveTemplate(); }
                                                    else if (event.key === 'Escape') { event.preventDefault(); setTemplateNameOpen(false); setTemplateName(''); }
                                                }}
                                            />
                                            <button type="button" disabled={!templateName.trim()} onClick={finishSaveTemplate}>Save</button>
                                        </div>
                                    ) : (
                                        <button type="button" disabled={selectionCount < 1} onClick={() => setTemplateNameOpen(true)}>Save selection as template</button>
                                    )}
                                </div>
                            )}
                            {openTray === 'viewport' && (
                                <div className="home-canvas-toolbar-tray__row">
                                    {Object.values(CANVAS_BREAKPOINTS).map(option => (
                                        <button key={option.id} type="button" className={breakpoint === option.id ? 'is-active' : ''} onClick={() => onBreakpointChange?.(option.id)}>{option.label}</button>
                                    ))}
                                    <button type="button" disabled={breakpoint === 'desktop' || !canResetBreakpoint} onClick={onResetBreakpoint}>Reset from Desktop</button>
                                </div>
                            )}
                        </motion.div>
                    )}
                </AnimatePresence>
            </SectionCommandBar>
        </div>
    );
}

function InspectorField({ label, children, wide = false }) {
    return (
        <label className={`home-canvas-inspector__field ${wide ? 'is-wide' : ''}`}>
            <span>{label}</span>
            {children}
        </label>
    );
}

function InspectorSection({ title, children, defaultOpen = false, nested = false, badge = null }) {
    const [open, setOpen] = useState(defaultOpen);
    return (
        <section className={`home-canvas-inspector__section ${nested ? 'is-nested' : ''} ${open ? 'is-open' : ''}`}>
            <button
                type="button"
                className="home-canvas-inspector__section-toggle"
                onClick={() => setOpen(value => !value)}
                aria-expanded={open}
            >
                <span>{title}</span>
                <span className="home-canvas-inspector__section-meta">
                    {badge && <small>{badge}</small>}
                    <b>{open ? '−' : '+'}</b>
                </span>
            </button>
            {open && <div className="home-canvas-inspector__section-body">{children}</div>}
        </section>
    );
}

const PRESENTATION_LABELS = {
    fade: 'Fade',
    slide: 'Slide',
    burn: 'Burn Reveal',
    mask: 'Mask Reveal',
    morph: 'Morph',
    'ken-burns': 'Ken Burns',
    glitch: 'Glitch',
    left: 'Left',
    right: 'Right',
    up: 'Up',
    down: 'Down',
    'up-left': 'Up Left',
    'up-right': 'Up Right',
    'down-left': 'Down Left',
    'down-right': 'Down Right',
    none: 'None',
    'slow-zoom': 'Slow Zoom',
    breathing: 'Breathing Scale',
    float: 'Slight Float',
    glow: 'Subtle Glow',
    shimmer: 'Shimmer',
    'slow-pan': 'Slow Pan',
    parallax: 'Tiny Parallax',
};

function OrderedToggleList({ options, values, onChange }) {
    const enabled = Array.isArray(values) ? values : [];
    const toggle = (option) => {
        if (enabled.includes(option)) {
            if (enabled.length <= 1) return;
            onChange(enabled.filter(value => value !== option));
        } else {
            onChange([...enabled, option]);
        }
    };
    const move = (option, delta) => {
        const index = enabled.indexOf(option);
        const target = index + delta;
        if (index < 0 || target < 0 || target >= enabled.length) return;
        const next = [...enabled];
        [next[index], next[target]] = [next[target], next[index]];
        onChange(next);
    };

    return (
        <div className="home-canvas-motion-list">
            {options.map(option => {
                const active = enabled.includes(option);
                const order = enabled.indexOf(option);
                return (
                    <div key={option} className={`home-canvas-motion-list__row ${active ? 'is-active' : ''}`}>
                        <button type="button" className="home-canvas-motion-list__toggle" onClick={() => toggle(option)} aria-pressed={active}>
                            <b aria-hidden="true">{active ? '●' : '○'}</b>
                            <span>{PRESENTATION_LABELS[option] || option}</span>
                        </button>
                        {active && (
                            <div>
                                <small>{order + 1}</small>
                                <button type="button" disabled={order <= 0} onClick={() => move(option, -1)} aria-label={`Move ${option} up`}>↑</button>
                                <button type="button" disabled={order >= enabled.length - 1} onClick={() => move(option, 1)} aria-label={`Move ${option} down`}>↓</button>
                            </div>
                        )}
                    </div>
                );
            })}
        </div>
    );
}

const rangesToText = (ranges = []) => ranges
    .map(range => `${Number(range.minMs || 0) / 1000}-${Number(range.maxMs || 0) / 1000}`)
    .join(', ');

const textToRanges = (value) => String(value || '')
    .split(',')
    .map(chunk => chunk.trim())
    .filter(Boolean)
    .map(chunk => {
        const [startRaw, endRaw] = chunk.split('-').map(part => Number(part.trim()));
        if (!Number.isFinite(startRaw)) return null;
        const end = Number.isFinite(endRaw) ? endRaw : startRaw;
        return {
            minMs: Math.max(1200, Math.min(startRaw, end) * 1000),
            maxMs: Math.max(1200, Math.max(startRaw, end) * 1000),
        };
    })
    .filter(Boolean);

function ExcludedRangesField({ ranges, onChange }) {
    const serialized = rangesToText(ranges);
    return (
        <InspectorField label="Exclude seconds" wide>
            <input
                key={serialized}
                defaultValue={serialized}
                placeholder="5-7, 10-12"
                onBlur={event => onChange(textToRanges(event.target.value))}
                title="Comma-separated ranges in seconds, for example: 5-7, 10-12"
            />
        </InspectorField>
    );
}

const numberValue = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;

const MATERIAL_COLORS = Object.freeze([
    '#F44336', '#E91E63', '#9C27B0', '#673AB7', '#3F51B5', '#2196F3',
    '#03A9F4', '#00BCD4', '#009688', '#4CAF50', '#8BC34A', '#CDDC39',
    '#FFEB3B', '#FFC107', '#FF9800', '#FF5722', '#795548', '#9E9E9E',
    '#607D8B', '#FFFFFF', '#212121', '#000000',
]);

const colorInputValue = (value, fallback = '#000000') => /^#[0-9a-f]{6}$/i.test(String(value || '')) ? value : fallback;

function ColorControl({ label, value, onChange, allowTransparent = false }) {
    return (
        <div className="home-canvas-color-control">
            <div className="home-canvas-color-control__head">
                <span>{label}</span>
                <label className="home-canvas-color-control__custom" title="Custom color">
                    <span style={{ background: value || 'transparent' }} />
                    <input type="color" value={colorInputValue(value)} onChange={event => onChange(event.target.value)} />
                </label>
            </div>
            <div className="home-canvas-color-control__swatches">
                {allowTransparent && <button type="button" className={`is-transparent ${value === 'transparent' ? 'is-active' : ''}`} onClick={() => onChange('transparent')} title="Transparent" aria-label="Transparent">∅</button>}
                {MATERIAL_COLORS.map(color => (
                    <button
                        key={color}
                        type="button"
                        className={String(value).toLowerCase() === color.toLowerCase() ? 'is-active' : ''}
                        style={{ '--swatch': color }}
                        onClick={() => onChange(color)}
                        title={color}
                        aria-label={`Use ${color}`}
                    />
                ))}
            </div>
        </div>
    );
}

function TextStyleControls({ value = {}, onChange }) {
    const patch = (key, nextValue) => onChange({ ...value, [key]: nextValue });
    return (
        <div className="home-canvas-text-style">
            <div className="home-canvas-inspector__grid">
                <InspectorField label="Font">
                    <select value={value.fontFamily || 'inherit'} onChange={event => patch('fontFamily', event.target.value)}>
                        <option value="inherit">Theme / Default</option>
                        <option value="Inter, system-ui, sans-serif">Inter / System</option>
                        <option value="Arial, sans-serif">Arial</option>
                        <option value="'Segoe UI', sans-serif">Segoe UI</option>
                        <option value="Georgia, serif">Georgia</option>
                        <option value="'Courier New', monospace">Courier New</option>
                    </select>
                </InspectorField>
                <InspectorField label="Size px"><input type="number" min="8" max="160" value={value.fontSize || 13} onChange={event => patch('fontSize', Math.max(8, numberValue(event.target.value, 13)))} /></InspectorField>
                <InspectorField label="Weight">
                    <select value={value.fontWeight || 700} onChange={event => patch('fontWeight', Number(event.target.value))}>
                        {[300, 400, 500, 600, 700, 800, 900].map(weight => <option key={weight} value={weight}>{weight}</option>)}
                    </select>
                </InspectorField>
                <InspectorField label="Align">
                    <select value={value.textAlign || 'left'} onChange={event => patch('textAlign', event.target.value)}>
                        <option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
                    </select>
                </InspectorField>
            </div>
            <ColorControl label="Text color" value={value.color || '#ffffff'} onChange={next => patch('color', next)} />
        </div>
    );
}

const makeCondition = () => ({
    id: makeCanvasId('condition'),
    type: 'condition',
    field: 'tag',
    operation: 'equals',
    value: '',
    negate: false,
});

const makeGroup = () => ({
    id: makeCanvasId('expression'),
    type: 'group',
    operator: 'AND',
    children: [makeCondition()],
    negate: false,
});

function SmartExpressionEditor({ node, onChange, onRemove, mediaList, depth = 0 }) {
    if (node?.type === 'condition') {
        const suggestions = ['tag', 'character', 'album'].includes(node.field)
            ? collectEntityValues(mediaList, node.field).slice(0, 80)
            : [];
        const listId = `smart-values-${String(node.id || depth).replace(/[^a-zA-Z0-9_-]/g, '')}`;
        return (
            <div className="home-smart-source__condition">
                <select value={node.field || 'tag'} onChange={e => onChange({ ...node, field: e.target.value, value: '' })}>
                    <option value="tag">Tag</option>
                    <option value="character">Character</option>
                    <option value="album">Album</option>
                    <option value="folder">Folder</option>
                    <option value="fileType">Media type</option>
                    <option value="favorite">Favorite</option>
                    <option value="mediaId">Media ID</option>
                </select>
                <select value={node.operation || 'equals'} onChange={e => onChange({ ...node, operation: e.target.value })}>
                    <option value="equals">Equals</option>
                    <option value="contains">Contains</option>
                    <option value="startsWith">Starts with</option>
                </select>
                {node.field === 'favorite' ? (
                    <select value={String(node.value ?? 'true')} onChange={e => onChange({ ...node, value: e.target.value })}>
                        <option value="true">Yes</option>
                        <option value="false">No</option>
                    </select>
                ) : node.field === 'fileType' ? (
                    <select value={node.value || ''} onChange={e => onChange({ ...node, value: e.target.value })}>
                        <option value="">Choose type</option>
                        <option value="image">Image</option>
                        <option value="video">Video</option>
                    </select>
                ) : (
                    <>
                        <input list={suggestions.length ? listId : undefined} value={node.value || ''} onChange={e => onChange({ ...node, value: e.target.value })} placeholder="Value" />
                        {suggestions.length > 0 && <datalist id={listId}>{suggestions.map(value => <option key={value.label} value={value.label} />)}</datalist>}
                    </>
                )}
                <button type="button" className={`home-canvas-toggle-chip home-smart-source__not ${node.negate ? 'is-active' : ''}`} onClick={() => onChange({ ...node, negate: !node.negate })}>¬ NOT</button>
                <button type="button" className="is-danger" onClick={onRemove} title="Remove condition">×</button>
            </div>
        );
    }

    const group = node?.type === 'group' ? node : makeGroup();
    const children = Array.isArray(group.children) ? group.children : [];
    const patchChild = (index, child) => onChange({ ...group, children: children.map((value, childIndex) => childIndex === index ? child : value) });
    const removeChild = (index) => onChange({ ...group, children: children.filter((_, childIndex) => childIndex !== index) });
    return (
        <div className={`home-smart-source__group depth-${Math.min(depth, 3)}`}>
            <div className="home-smart-source__group-head">
                <select value={group.operator || 'AND'} onChange={e => onChange({ ...group, operator: e.target.value })}>
                    <option value="AND">AND</option>
                    <option value="OR">OR</option>
                </select>
                <button type="button" className={`home-canvas-toggle-chip ${group.negate ? 'is-active' : ''}`} onClick={() => onChange({ ...group, negate: !group.negate })}>¬ NOT group</button>
                {onRemove && <button type="button" className="is-danger" onClick={onRemove}>Remove group</button>}
            </div>
            <div className="home-smart-source__children">
                {children.map((child, index) => (
                    <SmartExpressionEditor
                        key={child.id || `${depth}-${index}`}
                        node={child}
                        onChange={value => patchChild(index, value)}
                        onRemove={() => removeChild(index)}
                        mediaList={mediaList}
                        depth={depth + 1}
                    />
                ))}
            </div>
            <div className="home-smart-source__add">
                <button type="button" onClick={() => onChange({ ...group, children: [...children, makeCondition()] })}>+ Condition</button>
                <button type="button" onClick={() => onChange({ ...group, children: [...children, makeGroup()] })}>+ Group</button>
            </div>
        </div>
    );
}

export function HomeCanvasInspector({
    item,
    breakpoint = 'desktop',
    selectedItems = [],
    allItems = [],
    mediaList = [],
    pageConfig = {},
    backgroundConfig = {},
    onPatch,
    onDelete,
    onDuplicate,
    onZAction,
    onOpenMediaPicker,
    onGroup,
    onUngroup,
    onPagePatch,
    onBackgroundPatch,
}) {
    const [renaming, setRenaming] = useState(false);
    const [editingShortcuts, setEditingShortcuts] = useState(false);
    const [backgroundMediaPickerOpen, setBackgroundMediaPickerOpen] = useState(false);
    const [backgroundUrl, setBackgroundUrl] = useState(backgroundConfig.sourceUrl || '');
    const [backgroundImportState, setBackgroundImportState] = useState('idle');
    const [backgroundImportError, setBackgroundImportError] = useState('');
    const entityCatalog = useHomeEntityCatalog(Boolean(item));

    useEffect(() => {
        setBackgroundUrl(backgroundConfig.sourceUrl || '');
    }, [backgroundConfig.sourceUrl]);

    const backgroundSourceKind = backgroundConfig.sourceKind
        || (backgroundConfig.mediaId ? 'library' : backgroundConfig.sourceUrl ? 'url' : backgroundConfig.filePath ? 'file' : 'library');
    const backgroundAccept = backgroundConfig.type === 'video'
        ? 'video/*,.mkv,.webm,.mp4,.mov,.avi,.m4v'
        : 'image/*,.gif,.webp,.avif,.jfif';

    const applyImportedBackground = (payload, sourceKind, sourceUrl = '') => {
        onBackgroundPatch?.({
            filePath: payload.file_path,
            fileName: payload.file_name || '',
            type: payload.background_type || backgroundConfig.type || 'gif',
            sourceKind,
            sourceUrl,
            mediaId: null,
        });
    };

    const importBackgroundFile = async (file) => {
        if (!file) return;
        setBackgroundImportError('');
        setBackgroundImportState('loading');
        try {
            const form = new FormData();
            form.append('file', file);
            const response = await fetch(`${API_BASE}/api/home/background/import-file`, { method: 'POST', body: form });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(payload.detail || `Import failed: HTTP ${response.status}`);
            applyImportedBackground(payload, 'file');
            setBackgroundImportState('saved');
        } catch (error) {
            setBackgroundImportError(error.message || 'Could not import background file');
            setBackgroundImportState('error');
        }
    };

    const importBackgroundUrl = async () => {
        const url = backgroundUrl.trim();
        if (!url) return;
        setBackgroundImportError('');
        setBackgroundImportState('loading');
        try {
            const response = await fetch(`${API_BASE}/api/home/background/import-url`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ url }),
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(payload.detail || `Download failed: HTTP ${response.status}`);
            applyImportedBackground(payload, 'url', url);
            setBackgroundImportState('saved');
        } catch (error) {
            setBackgroundImportError(error.message || 'Could not cache background URL');
            setBackgroundImportState('error');
        }
    };

    if (!item) {
        const shortcutConfig = { ...DEFAULT_EDITOR_SHORTCUTS, ...(pageConfig.shortcuts || {}) };
        return (
            <aside className="home-canvas-inspector is-empty">
                <div className="home-canvas-inspector__eyebrow">Canvas</div>
                <h3>Page settings</h3>
                <InspectorSection title="Page & Chrome" defaultOpen>
                    <div className="home-canvas-inspector__checks home-canvas-inspector__checks--inline">
                        <button type="button" className={`home-canvas-toggle-chip ${pageConfig.showToolbar !== false ? 'is-active' : ''}`} onClick={() => onPagePatch?.({ showToolbar: pageConfig.showToolbar === false })}>▱ Top bar</button>
                        <button type="button" className={`home-canvas-toggle-chip ${pageConfig.showStatusBar !== false ? 'is-active' : ''}`} onClick={() => onPagePatch?.({ showStatusBar: pageConfig.showStatusBar === false })}>▔ Status bar</button>
                        <button type="button" className={`home-canvas-toggle-chip ${pageConfig.showBackground !== false ? 'is-active' : ''}`} onClick={() => onPagePatch?.({ showBackground: pageConfig.showBackground === false })}>◌ Background</button>
                    </div>
                    {pageConfig.showBackground !== false && (
                        <>
                            <InspectorField label="Background type" wide>
                                <select value={backgroundConfig.type || 'particles'} onChange={event => onBackgroundPatch?.({ type: event.target.value })}>
                                    <option value="none">None</option>
                                    <option value="particles">Particles</option>
                                    <option value="video">Video</option>
                                    <option value="gif">Image / GIF</option>
                                    <option value="album">Album slideshow</option>
                                </select>
                            </InspectorField>
                            {['video', 'gif'].includes(backgroundConfig.type) && (
                                <div className="home-background-source" role="group" aria-label="Background source">
                                    <div className="home-background-source__tabs">
                                        <button type="button" className={backgroundSourceKind === 'library' ? 'is-active' : ''} onClick={() => { onBackgroundPatch?.({ sourceKind: 'library' }); setBackgroundMediaPickerOpen(true); }}>Library</button>
                                        <label className={backgroundSourceKind === 'file' ? 'is-active' : ''}>
                                            Browse
                                            <input type="file" accept={backgroundAccept} onChange={event => { importBackgroundFile(event.target.files?.[0]); event.target.value = ''; }} />
                                        </label>
                                        <button type="button" className={backgroundSourceKind === 'url' ? 'is-active' : ''} onClick={() => onBackgroundPatch?.({ sourceKind: 'url' })}>URL</button>
                                    </div>

                                    {backgroundSourceKind === 'library' && (
                                        <div className="home-background-source__row">
                                            <span title={backgroundConfig.filePath || ''}>{backgroundConfig.fileName || (backgroundConfig.mediaId ? `Media #${backgroundConfig.mediaId}` : 'No media selected')}</span>
                                            <button type="button" onClick={() => setBackgroundMediaPickerOpen(true)}>Choose</button>
                                        </div>
                                    )}

                                    {backgroundSourceKind === 'file' && (
                                        <div className="home-background-source__row">
                                            <span title={backgroundConfig.filePath || ''}>{backgroundConfig.fileName || 'Choose an image, GIF, or video from your device'}</span>
                                            <label className="home-background-source__browse-button">
                                                Browse
                                                <input type="file" accept={backgroundAccept} onChange={event => { importBackgroundFile(event.target.files?.[0]); event.target.value = ''; }} />
                                            </label>
                                        </div>
                                    )}

                                    {backgroundSourceKind === 'url' && (
                                        <div className="home-background-source__url">
                                            <input value={backgroundUrl} onChange={event => setBackgroundUrl(event.target.value)} placeholder="https://example.com/background.jpg" />
                                            <button type="button" disabled={backgroundImportState === 'loading' || !backgroundUrl.trim()} onClick={importBackgroundUrl}>{backgroundImportState === 'loading' ? 'Saving…' : 'Download & save'}</button>
                                        </div>
                                    )}

                                    {backgroundConfig.filePath && <small className="home-background-source__saved">Saved locally: {backgroundConfig.fileName || backgroundConfig.filePath}</small>}
                                    {backgroundImportError && <small className="home-background-source__error">{backgroundImportError}</small>}
                                </div>
                            )}
                            {backgroundConfig.type === 'album' && (
                                <>
                                    <InspectorField label="Album name" wide>
                                        <input value={backgroundConfig.albumName || ''} placeholder="My Space album" onChange={event => onBackgroundPatch?.({ albumName: event.target.value })} />
                                    </InspectorField>
                                    <InspectorField label="Legacy folder path" wide>
                                        <input value={backgroundConfig.filePath || ''} placeholder="Optional folder path" onChange={event => onBackgroundPatch?.({ filePath: event.target.value })} />
                                    </InspectorField>
                                </>
                            )}
                        </>
                    )}
                </InspectorSection>
                {backgroundMediaPickerOpen && (
                    <HomeMediaPicker
                        isOpen
                        mediaList={mediaList}
                        initialIds={backgroundConfig.mediaId ? [backgroundConfig.mediaId] : []}
                        selectionMode="single"
                        allowedFileTypes={backgroundConfig.type === 'video' ? ['video'] : ['image']}
                        eyebrow="Page background"
                        title="Choose background media"
                        onClose={() => setBackgroundMediaPickerOpen(false)}
                        onApply={selectedIds => {
                            const media = mediaList.find(entry => Number(entry.id) === Number(selectedIds[0]));
                            if (media) {
                                onBackgroundPatch?.({
                                    sourceKind: 'library',
                                    mediaId: Number(media.id),
                                    filePath: media.file_path,
                                    fileName: media.file_name || '',
                                    sourceUrl: '',
                                    type: media.file_type === 'video' ? 'video' : 'gif',
                                });
                            }
                            setBackgroundMediaPickerOpen(false);
                        }}
                    />
                )}
                <p>Select an item for its settings. Hold <kbd>X</kbd> to reveal connector rails, then drag between edges. Shapes use fine 1px positioning.</p>
                <div className={`home-canvas-shortcuts ${editingShortcuts ? 'is-editing' : ''}`}>
                    <div className="home-canvas-shortcuts__head">
                        <span>Keyboard shortcuts</span>
                        <button type="button" onClick={() => setEditingShortcuts(value => !value)}>{editingShortcuts ? 'Done' : 'Edit'}</button>
                    </div>
                    {EDITOR_SHORTCUT_ROWS.map(([shortcutId, label]) => (
                        <div className="home-canvas-shortcuts__row" key={shortcutId}>
                            {editingShortcuts ? (
                                <button
                                    type="button"
                                    className="home-canvas-shortcuts__key-edit"
                                    title="Click, then press the new shortcut"
                                    onKeyDown={event => {
                                        event.preventDefault();
                                        event.stopPropagation();
                                        const nextValue = shortcutValueFromKeyEvent(event);
                                        if (!nextValue) return;
                                        onPagePatch?.({ shortcuts: { ...shortcutConfig, [shortcutId]: nextValue } });
                                    }}
                                >
                                    {shortcutDisplayLabel(shortcutConfig[shortcutId])}
                                </button>
                            ) : (
                                <kbd>{shortcutDisplayLabel(shortcutConfig[shortcutId])}</kbd>
                            )}
                            <span>{label}</span>
                        </div>
                    ))}
                </div>
            </aside>
        );
    }

    const style = item.style || {};
    const lock = item.lock || {};
    const visibility = { desktop: true, tablet: true, mobile: true, ...(item.visibility || {}) };
    const presentation = item.presentation || {};
    const presentationConfig = normalizePresentation(presentation);
    const textStyle = item.textStyle || {};
    const titleConfig = item.titleConfig || {};
    const directMediaCount = item.source?.kind === 'media' && Array.isArray(item.source.mediaIds)
        ? item.source.mediaIds.length
        : null;

    return (
        <aside className="home-canvas-inspector">
            <div className="home-canvas-inspector__header">
                <div className="home-canvas-inspector__identity">
                    <div className="home-canvas-inspector__eyebrow">{item.type}</div>
                    <div className="home-canvas-inspector__name-row">
                        {renaming ? (
                            <input
                                autoFocus
                                className="home-canvas-inspector__name-input"
                                value={item.name || ''}
                                onChange={event => {
                                    const name = event.target.value;
                                    const patch = { name };
                                    if (item.type === CANVAS_ITEM_TYPES.WIDGET || item.type === CANVAS_ITEM_TYPES.CONTAINER) patch.title = name;
                                    if (item.type === CANVAS_ITEM_TYPES.INTERACTIVE) patch.interactive = { ...(item.interactive || {}), title: name };
                                    onPatch(patch);
                                }}
                                onBlur={() => setRenaming(false)}
                                onKeyDown={event => {
                                    if (event.key === 'Enter' || event.key === 'Escape') {
                                        event.preventDefault();
                                        setRenaming(false);
                                    }
                                }}
                            />
                        ) : (
                            <>
                                <h3>{item.name || item.type}</h3>
                                <button type="button" className="home-canvas-inspector__icon-button" onClick={() => setRenaming(true)} title="Rename" aria-label="Rename">✎</button>
                            </>
                        )}
                    </div>
                </div>
                <span className="home-canvas-inspector__id">#{String(item.id).slice(-6)}</span>
                <div className="home-canvas-inspector__header-tools" aria-label="Item state and actions">
                    <button type="button" className={`home-canvas-inspector__icon-button ${item.hidden ? 'is-active' : ''}`} onClick={() => onPatch({ hidden: !item.hidden })} title="Toggle View Mode visibility" aria-label="Toggle View Mode visibility">◉</button>
                    {Object.values(CANVAS_BREAKPOINTS).map(option => (
                        <button
                            key={option.id}
                            type="button"
                            className={`home-canvas-inspector__icon-button ${visibility[option.id] !== false ? 'is-active' : ''} ${breakpoint === option.id ? 'is-current' : ''}`}
                            onClick={() => onPatch({ visibility: { ...visibility, [option.id]: visibility[option.id] === false } })}
                            title={`${option.label} visibility`}
                            aria-label={`${option.label} visibility`}
                        >{option.id === 'desktop' ? '▱' : option.id === 'tablet' ? '▯' : '▥'}</button>
                    ))}
                    <button type="button" className={`home-canvas-inspector__icon-button ${lock.all ? 'is-active' : ''}`} onClick={() => onPatch({ lock: { ...lock, all: !lock.all } })} title="Lock item" aria-label="Lock item">▣</button>
                    <button type="button" className={`home-canvas-inspector__icon-button ${lock.position ? 'is-active' : ''}`} onClick={() => onPatch({ lock: { ...lock, position: !lock.position } })} title="Lock position" aria-label="Lock position">⌖</button>
                    <button type="button" className={`home-canvas-inspector__icon-button ${lock.resize ? 'is-active' : ''}`} onClick={() => onPatch({ lock: { ...lock, resize: !lock.resize } })} title="Lock resize" aria-label="Lock resize">↔</button>
                    <button type="button" className="home-canvas-inspector__icon-button" onClick={() => {
                        const current = Number(style.opacity ?? 1);
                        const next = current > 0.8 ? 0.65 : current > 0.45 ? 0.3 : 1;
                        onPatch({ style: { ...style, opacity: next } });
                    }} title={`Opacity ${Math.round((style.opacity ?? 1) * 100)}%`} aria-label="Cycle opacity">◐</button>
                    <span className="home-canvas-inspector__tool-divider" />
                    <button type="button" className="home-canvas-inspector__icon-button" onClick={onDuplicate} title="Duplicate" aria-label="Duplicate">⧉</button>
                    <button type="button" className="home-canvas-inspector__icon-button is-danger" onClick={onDelete} title="Delete" aria-label="Delete">⌫</button>
                </div>
            </div>

            {selectedItems.length > 1 && (
                <div className="home-canvas-inspector__selection">
                    <strong>{selectedItems.length} items selected</strong>
                    <div>
                        <button type="button" onClick={onGroup}>Group</button>
                        <button type="button" onClick={onUngroup}>Ungroup</button>
                    </div>
                </div>
            )}

            <InspectorSection title="Geometry" defaultOpen badge={`${Math.round(item.width)} × ${Math.round(item.height)}`}>
                <div className="home-canvas-inspector__grid">
                    <InspectorField label="X"><input type="number" value={item.x} onChange={e => onPatch({ x: numberValue(e.target.value) })} /></InspectorField>
                    <InspectorField label="Y"><input type="number" value={item.y} onChange={e => onPatch({ y: numberValue(e.target.value) })} /></InspectorField>
                    <InspectorField label="W"><input type="number" min="8" value={item.width} onChange={e => onPatch({ width: Math.max(8, numberValue(e.target.value, item.width)) })} /></InspectorField>
                    <InspectorField label="H"><input type="number" min="8" value={item.height} onChange={e => onPatch({ height: Math.max(8, numberValue(e.target.value, item.height)) })} /></InspectorField>
                    <InspectorField label="Rotate"><input type="number" value={item.rotation || 0} onChange={e => onPatch({ rotation: numberValue(e.target.value) })} /></InspectorField>
                    <InspectorField label="Layer"><input type="number" value={item.z || 0} onChange={e => onPatch({ z: numberValue(e.target.value) })} /></InspectorField>
                </div>
                <div className="home-canvas-inspector__actions four">
                    <button type="button" onClick={() => onZAction('front')}>Front</button>
                    <button type="button" onClick={() => onZAction('forward')}>Forward</button>
                    <button type="button" onClick={() => onZAction('backward')}>Backward</button>
                    <button type="button" onClick={() => onZAction('back')}>Back</button>
                </div>
            </InspectorSection>

            {item.type === CANVAS_ITEM_TYPES.WIDGET && (
                <InspectorSection title="Widget & Content" defaultOpen badge={presentationConfig.displayMode}>
                    <button type="button" className="home-canvas-inspector__media-button" onClick={onOpenMediaPicker}>
                        Choose media <span>{directMediaCount === null ? 'Legacy source' : `${directMediaCount} selected`}</span>
                    </button>
                    <InspectorField label="Content source" wide>
                        <select
                            value={item.source?.kind || 'media'}
                            onChange={e => {
                                if (e.target.value === 'smart') onPatch({ source: { kind: 'smart', expression: makeGroup(), limit: 0 } });
                                else if (e.target.value === 'media') onPatch({ source: { kind: 'media', mediaIds: [] } });
                            }}
                        >
                            <option value="media">Direct media</option>
                            <option value="smart">Smart Source</option>
                            {item.source?.kind === 'legacyRules' && <option value="legacyRules">Legacy rules</option>}
                        </select>
                    </InspectorField>
                    {item.source?.kind === 'smart' && (
                        <div className="home-smart-source">
                            <div className="home-smart-source__title">
                                <span>Smart Source expression</span>
                                <input type="number" min="0" value={item.source.limit || 0} onChange={e => onPatch({ source: { ...item.source, limit: Math.max(0, numberValue(e.target.value)) } })} title="0 = unlimited" />
                            </div>
                            <SmartExpressionEditor
                                node={item.source.expression || makeGroup()}
                                onChange={expression => onPatch({ source: { ...item.source, expression } })}
                                mediaList={mediaList}
                            />
                        </div>
                    )}
                    <div className="home-canvas-inspector__grid">
                        <InspectorField label="Display">
                            <select value={presentationConfig.displayMode} onChange={e => onPatch({ presentation: { ...presentation, displayMode: e.target.value } })}>
                                <option value="single">Single</option>
                                <option value="slideshow">Slideshow</option>
                                <option value="stack">Card Stack</option>
                                <option value="grid">Grid</option>
                                <option value="carousel">Continuous Carousel</option>
                                <option value="mosaic">Mosaic / Collage</option>
                                <option value="cube">Flip / Cube</option>
                                <option value="entity-list">Entity List</option>
                            </select>
                        </InspectorField>
                        {['slideshow', 'stack', 'carousel', 'cube'].includes(presentationConfig.displayMode) && (
                            <InspectorField label="Auto play">
                                <button type="button" className={`home-canvas-toggle-chip ${presentationConfig.autoPlay !== false ? 'is-active' : ''}`} onClick={() => onPatch({ presentation: { ...presentation, autoPlay: presentationConfig.autoPlay === false } })}>▶ Auto</button>
                            </InspectorField>
                        )}
                        {presentationConfig.displayMode === 'entity-list' && (
                            <InspectorField label="Entity type">
                                <select value={presentationConfig.entityType || 'tag'} onChange={e => onPatch({ presentation: { ...presentation, entityType: e.target.value } })}>
                                    <option value="tag">Tags</option>
                                    <option value="character">Characters</option>
                                    <option value="album">Albums</option>
                                </select>
                            </InspectorField>
                        )}
                        {presentationConfig.displayMode === 'grid' && (
                            <InspectorField label="Grid items">
                                <input type="number" min="1" max="60" value={presentationConfig.gridLimit || 12} onChange={e => onPatch({ presentation: { ...presentation, gridLimit: Math.max(1, numberValue(e.target.value, 12)) } })} />
                            </InspectorField>
                        )}
                        {presentationConfig.displayMode === 'carousel' && (
                            <>
                                <InspectorField label="Loop ms">
                                    <input type="number" min="4000" step="1000" value={presentationConfig.carouselDurationMs} onChange={e => onPatch({ presentation: { ...presentation, carouselDurationMs: Math.max(4000, numberValue(e.target.value, 24000)) } })} />
                                </InspectorField>
                                <InspectorField label="Direction">
                                    <select value={presentationConfig.carouselDirection || 'left'} onChange={e => onPatch({ presentation: { ...presentation, carouselDirection: e.target.value } })}>
                                        <option value="left">Left</option>
                                        <option value="right">Right</option>
                                        <option value="up">Up</option>
                                        <option value="down">Down</option>
                                    </select>
                                </InspectorField>
                            </>
                        )}
                        {presentationConfig.displayMode === 'mosaic' && (
                            <InspectorField label="Mosaic items">
                                <input type="number" min="1" max="40" value={presentationConfig.mosaicLimit} onChange={e => onPatch({ presentation: { ...presentation, mosaicLimit: Math.max(1, Math.min(40, numberValue(e.target.value, 12))) } })} />
                            </InspectorField>
                        )}
                    </div>

                    <InspectorSection title="Media Fit & Frame" nested defaultOpen>
                        <div className="home-canvas-inspector__grid">
                            <InspectorField label="Fit">
                                <select value={style.mediaFit || 'cover'} onChange={event => onPatch({ style: { ...style, mediaFit: event.target.value } })}>
                                    <option value="cover">Crop / Cover</option>
                                    <option value="contain">Contain</option>
                                    <option value="fill">Stretch</option>
                                    <option value="scale-down">Scale down</option>
                                    <option value="none">Original size</option>
                                </select>
                            </InspectorField>
                            <InspectorField label="Position">
                                <select value={style.mediaPosition || 'center'} onChange={event => onPatch({ style: { ...style, mediaPosition: event.target.value } })}>
                                    <option value="center">Center</option><option value="top">Top</option><option value="bottom">Bottom</option><option value="left">Left</option><option value="right">Right</option>
                                </select>
                            </InspectorField>
                            <InspectorField label="Padding px"><input type="number" min="0" max="160" value={style.padding || 0} onChange={event => onPatch({ style: { ...style, padding: Math.max(0, numberValue(event.target.value)) } })} /></InspectorField>
                            <InspectorField label="Shadow">
                                <select value={style.boxShadow || 'none'} onChange={event => onPatch({ style: { ...style, boxShadow: event.target.value } })}>
                                    <option value="none">None</option>
                                    <option value="var(--ui-shadow-raised)">Raised</option>
                                    <option value="var(--ui-shadow-floating)">Floating</option>
                                    <option value="0 14px 36px rgba(0,0,0,.35)">Soft deep</option>
                                    <option value="0 0 28px color-mix(in srgb, var(--section-home) 32%, transparent)">Accent glow</option>
                                </select>
                            </InspectorField>
                        </div>
                        <ColorControl label="Background" value={style.background} allowTransparent onChange={background => onPatch({ style: { ...style, background } })} />
                    </InspectorSection>

                    <InspectorSection title="Title" nested>
                        <button
                            type="button"
                            className={`home-canvas-toggle-chip ${titleConfig.visible !== false ? 'is-active' : ''}`}
                            onClick={() => onPatch({ titleConfig: { ...titleConfig, visible: titleConfig.visible === false } })}
                        >Aa Show title</button>
                        {titleConfig.visible !== false && (
                            <>
                                <InspectorField label="Title text" wide>
                                    <input value={item.title || ''} onChange={event => onPatch({ title: event.target.value })} />
                                </InspectorField>
                                <div className="home-canvas-inspector__grid">
                                    <InspectorField label="Position">
                                        <select value={titleConfig.position || 'overlay-bottom'} onChange={event => onPatch({ titleConfig: { ...titleConfig, position: event.target.value } })}>
                                            <option value="overlay-bottom">On card · bottom</option>
                                            <option value="overlay-top">On card · top</option>
                                            <option value="above">Above</option>
                                            <option value="below">Below</option>
                                            <option value="left">Left</option>
                                            <option value="right">Right</option>
                                        </select>
                                    </InspectorField>
                                    <InspectorField label="Visibility">
                                        <select value={titleConfig.visibility || 'always'} onChange={event => onPatch({ titleConfig: { ...titleConfig, visibility: event.target.value } })}>
                                            <option value="always">Always</option>
                                            <option value="hover">Hover only</option>
                                            <option value="animated">Animated</option>
                                        </select>
                                    </InspectorField>
                                    {['above', 'below'].includes(titleConfig.position) && (
                                        <InspectorField label="Title area px">
                                            <input type="number" min="18" max="160" value={titleConfig.slotSize || 34} onChange={event => onPatch({ titleConfig: { ...titleConfig, slotSize: Math.max(18, numberValue(event.target.value, 34)) } })} />
                                        </InspectorField>
                                    )}
                                    {['left', 'right'].includes(titleConfig.position) && (
                                        <InspectorField label="Title area px">
                                            <input type="number" min="42" max="320" value={titleConfig.sideSlotSize || 112} onChange={event => onPatch({ titleConfig: { ...titleConfig, sideSlotSize: Math.max(42, numberValue(event.target.value, 112)) } })} />
                                        </InspectorField>
                                    )}
                                    {titleConfig.visibility === 'animated' && (
                                        <>
                                            <InspectorField label="Animation">
                                                <select value={titleConfig.animation || 'shimmer'} onChange={event => onPatch({ titleConfig: { ...titleConfig, animation: event.target.value } })}>
                                                    <option value="shimmer">Shimmer</option>
                                                    <option value="pulse">Pulse</option>
                                                    <option value="float">Float</option>
                                                    <option value="none">None</option>
                                                </select>
                                            </InspectorField>
                                            <InspectorField label="Direction">
                                                <select value={titleConfig.animationDirection || 'ltr'} onChange={event => onPatch({ titleConfig: { ...titleConfig, animationDirection: event.target.value } })}>
                                                    <option value="ltr">Left → Right</option>
                                                    <option value="rtl">Right → Left</option>
                                                </select>
                                            </InspectorField>
                                        </>
                                    )}
                                </div>
                                <TextStyleControls value={textStyle} onChange={next => onPatch({ textStyle: next })} />
                                <div className="home-canvas-inspector__grid">
                                    <InspectorField label="Text shadow">
                                        <select value={titleConfig.shadow || 'none'} onChange={event => onPatch({ titleConfig: { ...titleConfig, shadow: event.target.value } })}>
                                            <option value="none">None</option>
                                            <option value="0 2px 10px #000000">Soft</option>
                                            <option value="0 3px 18px rgba(0,0,0,.8)">Deep</option>
                                            <option value="0 0 12px color-mix(in srgb, var(--section-home) 75%, transparent)">Glow</option>
                                        </select>
                                    </InspectorField>
                                    <InspectorField label="Outline px">
                                        <input type="number" min="0" max="8" step="0.5" value={titleConfig.outlineWidth || 0} onChange={event => onPatch({ titleConfig: { ...titleConfig, outlineWidth: Math.max(0, numberValue(event.target.value)) } })} />
                                    </InspectorField>
                                    <InspectorField label="Pad X">
                                        <input type="number" min="0" max="80" value={titleConfig.paddingX || 0} onChange={event => onPatch({ titleConfig: { ...titleConfig, paddingX: Math.max(0, numberValue(event.target.value)) } })} />
                                    </InspectorField>
                                    <InspectorField label="Pad Y">
                                        <input type="number" min="0" max="80" value={titleConfig.paddingY || 0} onChange={event => onPatch({ titleConfig: { ...titleConfig, paddingY: Math.max(0, numberValue(event.target.value)) } })} />
                                    </InspectorField>
                                    <InspectorField label="Border px">
                                        <input type="number" min="0" max="12" value={titleConfig.borderWidth || 0} onChange={event => onPatch({ titleConfig: { ...titleConfig, borderWidth: Math.max(0, numberValue(event.target.value)) } })} />
                                    </InspectorField>
                                    <InspectorField label="Radius">
                                        <input type="number" min="0" max="80" value={titleConfig.radius || 0} onChange={event => onPatch({ titleConfig: { ...titleConfig, radius: Math.max(0, numberValue(event.target.value)) } })} />
                                    </InspectorField>
                                </div>
                                <div className="home-canvas-inspector__checks home-canvas-inspector__checks--inline">
                                    <button type="button" className={`home-canvas-toggle-chip ${titleConfig.backgroundEnabled ? 'is-active' : ''}`} onClick={() => onPatch({ titleConfig: { ...titleConfig, backgroundEnabled: !titleConfig.backgroundEnabled } })}>▰ Background</button>
                                </div>
                                <ColorControl label="Outline" value={titleConfig.outlineColor || '#000000'} onChange={outlineColor => onPatch({ titleConfig: { ...titleConfig, outlineColor } })} />
                                {titleConfig.backgroundEnabled && <ColorControl label="Title background" value={titleConfig.background || 'rgba(0,0,0,.58)'} allowTransparent onChange={background => onPatch({ titleConfig: { ...titleConfig, background } })} />}
                                {Number(titleConfig.borderWidth) > 0 && <ColorControl label="Title border" value={titleConfig.borderColor || 'var(--ui-stroke)'} allowTransparent onChange={borderColor => onPatch({ titleConfig: { ...titleConfig, borderColor } })} />}
                            </>
                        )}
                    </InspectorSection>

                    {['slideshow', 'stack', 'cube'].includes(presentationConfig.displayMode) && (
                        <InspectorSection title="Motion & Sequence" nested>
                            <div className="home-canvas-motion-editor">
                            <h4 className="home-canvas-inspector__subheading">Timing & Sequence</h4>
                            <div className="home-canvas-inspector__grid">
                                <InspectorField label="Timing">
                                    <select
                                        value={presentationConfig.timing.mode}
                                        onChange={e => onPatch({ presentation: { ...presentation, timing: { ...presentationConfig.timing, mode: e.target.value } } })}
                                    >
                                        <option value="fixed">Fixed interval</option>
                                        <option value="random">Random interval</option>
                                    </select>
                                </InspectorField>
                                <InspectorField label="Media order">
                                    <select
                                        value={presentationConfig.sequence.mode}
                                        onChange={e => onPatch({ presentation: { ...presentation, sequence: { ...presentationConfig.sequence, mode: e.target.value } } })}
                                    >
                                        <option value="sequential">Sequential</option>
                                        <option value="shuffle">Shuffle deck</option>
                                        <option value="random">Random</option>
                                    </select>
                                </InspectorField>
                                {presentationConfig.timing.mode === 'fixed' ? (
                                    <InspectorField label="Interval ms">
                                        <input
                                            type="number"
                                            min="1200"
                                            step="100"
                                            value={presentationConfig.timing.fixedMs}
                                            onChange={e => {
                                                const fixedMs = Math.max(1200, numberValue(e.target.value, 5000));
                                                onPatch({ presentation: { ...presentation, intervalMs: fixedMs, timing: { ...presentationConfig.timing, fixedMs } } });
                                            }}
                                        />
                                    </InspectorField>
                                ) : (
                                    <>
                                        <InspectorField label="Random min ms">
                                            <input type="number" min="1200" step="100" value={presentationConfig.timing.minMs} onChange={e => onPatch({ presentation: { ...presentation, timing: { ...presentationConfig.timing, minMs: Math.max(1200, numberValue(e.target.value, 3000)) } } })} />
                                        </InspectorField>
                                        <InspectorField label="Random max ms">
                                            <input type="number" min="1200" step="100" value={presentationConfig.timing.maxMs} onChange={e => onPatch({ presentation: { ...presentation, timing: { ...presentationConfig.timing, maxMs: Math.max(1200, numberValue(e.target.value, 10000)) } } })} />
                                        </InspectorField>
                                    </>
                                )}
                                <InspectorField label="No recent repeat">
                                    <input type="number" min="0" max="50" value={presentationConfig.sequence.noRecentRepeat} onChange={e => onPatch({ presentation: { ...presentation, sequence: { ...presentationConfig.sequence, noRecentRepeat: Math.max(0, numberValue(e.target.value, 0)) } } })} />
                                </InspectorField>
                            </div>
                            {presentationConfig.timing.mode === 'random' && (
                                <ExcludedRangesField
                                    ranges={presentationConfig.timing.excludedRanges}
                                    onChange={excludedRanges => onPatch({ presentation: { ...presentation, timing: { ...presentationConfig.timing, excludedRanges } } })}
                                />
                            )}
                            <div className="home-canvas-inspector__checks home-canvas-inspector__checks--inline">
                                <button type="button" className={`home-canvas-toggle-chip ${presentationConfig.sequence.loop ? 'is-active' : ''}`} onClick={() => onPatch({ presentation: { ...presentation, sequence: { ...presentationConfig.sequence, loop: !presentationConfig.sequence.loop } } })}>↻ Loop</button>
                                <button type="button" className={`home-canvas-toggle-chip ${presentationConfig.sequence.avoidImmediateRepeat ? 'is-active' : ''}`} onClick={() => onPatch({ presentation: { ...presentation, sequence: { ...presentationConfig.sequence, avoidImmediateRepeat: !presentationConfig.sequence.avoidImmediateRepeat } } })}>≠ No instant repeat</button>
                                {presentationConfig.displayMode === 'stack' && (
                                    <button type="button" className={`home-canvas-toggle-chip ${presentationConfig.wheelEnabled ? 'is-active' : ''}`} onClick={() => onPatch({ presentation: { ...presentation, wheelEnabled: !presentationConfig.wheelEnabled } })}>↕ Wheel</button>
                                )}
                            </div>

                            <h4 className="home-canvas-inspector__subheading">Transition Sequence</h4>
                            <InspectorField label="Selection mode" wide>
                                <select value={presentationConfig.transitionMode} onChange={e => onPatch({ presentation: { ...presentation, transitionMode: e.target.value } })}>
                                    <option value="sequence">Ordered sequence</option>
                                    <option value="shuffle">Shuffle transitions</option>
                                </select>
                            </InspectorField>
                            <OrderedToggleList
                                options={PRESENTATION_TRANSITIONS}
                                values={presentationConfig.transitions}
                                onChange={transitions => onPatch({ presentation: { ...presentation, transition: transitions[0], transitions } })}
                            />

                            <h4 className="home-canvas-inspector__subheading">Direction Sequence</h4>
                            <InspectorField label="Direction mode" wide>
                                <select value={presentationConfig.directionMode} onChange={e => onPatch({ presentation: { ...presentation, directionMode: e.target.value } })}>
                                    <option value="sequence">Ordered directions</option>
                                    <option value="shuffle">Shuffle directions</option>
                                </select>
                            </InspectorField>
                            <OrderedToggleList
                                options={PRESENTATION_DIRECTIONS}
                                values={presentationConfig.directions}
                                onChange={directions => onPatch({ presentation: { ...presentation, directions } })}
                            />
                            </div>
                        </InspectorSection>
                    )}

                    <InspectorSection title="Motion, Interaction & Size" nested>
                        {presentationConfig.displayMode !== 'carousel' && (
                            <>
                                <h4 className="home-canvas-inspector__subheading">Ambient Motion</h4>
                                <div className="home-canvas-inspector__grid">
                                    <InspectorField label="Motion">
                                        <select value={presentationConfig.ambient.type} onChange={e => onPatch({ presentation: { ...presentation, ambient: { ...presentationConfig.ambient, type: e.target.value } } })}>
                                            {AMBIENT_MOTIONS.map(motion => <option key={motion} value={motion}>{PRESENTATION_LABELS[motion] || motion}</option>)}
                                        </select>
                                    </InspectorField>
                                    <InspectorField label="Duration ms">
                                        <input type="number" min="3000" step="500" value={presentationConfig.ambient.durationMs} onChange={e => onPatch({ presentation: { ...presentation, ambient: { ...presentationConfig.ambient, durationMs: Math.max(3000, numberValue(e.target.value, 12000)) } } })} />
                                    </InspectorField>
                                </div>
                            </>
                        )}
                        <h4 className="home-canvas-inspector__subheading">Interaction</h4>
                        <InspectorField label="Click action" wide>
                            <select value={item.interaction?.click || 'openViewer'} onChange={e => onPatch({ interaction: { ...(item.interaction || {}), click: e.target.value } })}>
                                <option value="openViewer">Open viewer inside Home</option>
                                <option value="openGallery">Open in Gallery</option>
                                <option value="none">None</option>
                            </select>
                        </InspectorField>
                        <h4 className="home-canvas-inspector__subheading">Size presets</h4>
                        <div className="home-canvas-size-presets">
                            {SIZE_PRESETS.map(preset => (
                                <button key={preset.id} type="button" onClick={() => onPatch({ width: preset.width, height: preset.height })}>{preset.label}</button>
                            ))}
                        </div>
                    </InspectorSection>
                </InspectorSection>
            )}

            {item.type === CANVAS_ITEM_TYPES.CONNECTOR && (
                <InspectorSection title="Smart Connector" defaultOpen>
                    <div className="home-canvas-inspector__grid">
                        <InspectorField label="Line style">
                            <select value={item.connector?.lineStyle || 'solid'} onChange={e => onPatch({ connector: { ...(item.connector || {}), lineStyle: e.target.value, routing: 'orthogonal' } })}>
                                <option value="solid">Solid</option>
                                <option value="dashed">Dashed</option>
                                <option value="double">Double</option>
                            </select>
                        </InspectorField>
                        <InspectorField label="Arrow heads">
                            <select value={item.connector?.arrow || 'none'} onChange={e => onPatch({ connector: { ...(item.connector || {}), kind: e.target.value === 'none' ? 'line' : 'arrow', arrow: e.target.value } })}>
                                <option value="none">None</option>
                                <option value="start">Start</option>
                                <option value="end">End</option>
                                <option value="both">Both</option>
                            </select>
                        </InspectorField>
                        <InspectorField label="Width px">
                            <input type="number" min="1" max="16" step="0.5" value={Math.max(1, Number(style.borderWidth) || 2)} onChange={e => onPatch({ style: { ...style, borderWidth: Math.max(1, numberValue(e.target.value, 2)) } })} />
                        </InspectorField>
                        <InspectorField label="Same-edge gap">
                            <input
                                type="number"
                                min="0"
                                max="400"
                                step="4"
                                value={item.connector?.sameEdgeSpacing ?? 48}
                                title="Extra distance outside the items when both connector ends use the same edge"
                                onChange={e => onPatch({ connector: { ...(item.connector || {}), sameEdgeSpacing: Math.max(0, Math.min(400, numberValue(e.target.value, 48))) } })}
                            />
                        </InspectorField>
                    </div>
                    <ColorControl label="Line color" value={style.borderColor || 'var(--section-home)'} onChange={borderColor => onPatch({ style: { ...style, borderColor } })} />
                    {['start', 'end'].map(endpoint => {
                        const connection = item.connector || {};
                        const endpointValue = connection[endpoint] || {};
                        return (
                            <div className="home-canvas-connector-editor" key={endpoint}>
                                <span>{endpoint === 'start' ? 'From' : 'To'}</span>
                                <select value={endpointValue.itemId || ''} onChange={e => onPatch({ connector: { ...connection, [endpoint]: { ...endpointValue, itemId: e.target.value || null } } })}>
                                    <option value="">Choose item</option>
                                    {allItems.filter(candidate => candidate.type !== CANVAS_ITEM_TYPES.CONNECTOR).map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.name || candidate.type}</option>)}
                                </select>
                                <select value={endpointValue.anchor || (endpoint === 'start' ? 'right' : 'left')} onChange={e => onPatch({ connector: { ...connection, [endpoint]: { ...endpointValue, anchor: e.target.value } } })}>
                                    {ANCHOR_POINTS.map(anchor => <option key={anchor} value={anchor}>{anchor}</option>)}
                                </select>
                                <input
                                    type="number"
                                    min="0"
                                    max="100"
                                    step="1"
                                    title="Position along edge (%)"
                                    value={Math.round((endpointValue.offset ?? 0.5) * 100)}
                                    onChange={e => onPatch({ connector: { ...connection, [endpoint]: { ...endpointValue, offset: Math.min(1, Math.max(0, numberValue(e.target.value, 50) / 100)) } } })}
                                />
                            </div>
                        );
                    })}
                    <InspectorSection title="Connector Label" nested>
                        <InspectorField label="Text" wide>
                            <input value={item.connector?.label || ''} placeholder="Optional label" onChange={e => onPatch({ connector: { ...(item.connector || {}), label: e.target.value } })} />
                        </InspectorField>
                        {item.connector?.label && (
                            <>
                                <div className="home-canvas-inspector__grid">
                                    <InspectorField label="Style">
                                        <select value={item.connector?.labelStyle || 'gap'} onChange={e => onPatch({ connector: { ...(item.connector || {}), labelStyle: e.target.value } })}>
                                            <option value="gap">Text gap</option>
                                            <option value="box">Box / card</option>
                                        </select>
                                    </InspectorField>
                                    <InspectorField label="Position %">
                                        <input type="number" min="0" max="100" value={Math.round((item.connector?.labelPosition ?? 0.5) * 100)} onChange={e => onPatch({ connector: { ...(item.connector || {}), labelPosition: Math.min(1, Math.max(0, numberValue(e.target.value, 50) / 100)) } })} />
                                    </InspectorField>
                                    <InspectorField label="Pad X"><input type="number" min="0" max="80" value={item.connector?.labelPaddingX || 0} onChange={e => onPatch({ connector: { ...(item.connector || {}), labelPaddingX: Math.max(0, numberValue(e.target.value)) } })} /></InspectorField>
                                    <InspectorField label="Pad Y"><input type="number" min="0" max="80" value={item.connector?.labelPaddingY || 0} onChange={e => onPatch({ connector: { ...(item.connector || {}), labelPaddingY: Math.max(0, numberValue(e.target.value)) } })} /></InspectorField>
                                    {item.connector?.labelStyle === 'box' && <InspectorField label="Border px"><input type="number" min="0" max="12" value={item.connector?.labelBorderWidth || 0} onChange={e => onPatch({ connector: { ...(item.connector || {}), labelBorderWidth: Math.max(0, numberValue(e.target.value)) } })} /></InspectorField>}
                                    {item.connector?.labelStyle === 'box' && <InspectorField label="Radius"><input type="number" min="0" max="80" value={item.connector?.labelRadius || 0} onChange={e => onPatch({ connector: { ...(item.connector || {}), labelRadius: Math.max(0, numberValue(e.target.value)) } })} /></InspectorField>}
                                </div>
                                <TextStyleControls value={textStyle} onChange={next => onPatch({ textStyle: next })} />
                                <ColorControl label="Label cutout" value={item.connector?.labelBackground || 'var(--t-bg-root)'} allowTransparent onChange={labelBackground => onPatch({ connector: { ...(item.connector || {}), labelBackground } })} />
                                {item.connector?.labelStyle === 'box' && <ColorControl label="Label border" value={item.connector?.labelBorderColor || 'var(--ui-stroke)'} allowTransparent onChange={labelBorderColor => onPatch({ connector: { ...(item.connector || {}), labelBorderColor } })} />}
                            </>
                        )}
                    </InspectorSection>
                    <p className="home-canvas-inspector__note">Hold X to reveal edge rails, then drag from any edge position to another item. Middle mouse drag works too. Endpoints snap in 2px steps and keep their exact edge position. Same-edge gap controls how far Right→Right, Left→Left, Top→Top and Bottom→Bottom routes step away from the items.</p>
                    <button type="button" className="is-danger home-canvas-connector-remove" onClick={onDelete}>⌫ Remove connector</button>
                </InspectorSection>
            )}

            {item.type === CANVAS_ITEM_TYPES.TEXT && (
                <InspectorSection title="Text" defaultOpen>
                    <InspectorField label="Content" wide>
                        <textarea rows="4" value={item.content || ''} onChange={e => onPatch({ content: e.target.value })} />
                    </InspectorField>
                    <TextStyleControls
                        value={{
                            fontFamily: style.fontFamily || 'inherit',
                            fontSize: style.fontSize || 30,
                            fontWeight: style.fontWeight || 700,
                            color: style.color || '#ffffff',
                            textAlign: style.textAlign || 'left',
                        }}
                        onChange={next => onPatch({ style: { ...style, ...next } })}
                    />
                </InspectorSection>
            )}

            {item.type === CANVAS_ITEM_TYPES.SHAPE && (
                <InspectorSection title="Shape" defaultOpen badge={item.shapeKind || 'rectangle'}>
                    <InspectorField label="Type" wide>
                        <select value={item.shapeKind || 'rectangle'} onChange={e => {
                            const shapeKind = e.target.value;
                            const patch = { shapeKind };
                            if (shapeKind === 'path' && (!Array.isArray(item.pathPoints) || item.pathPoints.length === 0)) {
                                patch.pathPoints = [
                                    { x: 0.08, y: 0.72 },
                                    { x: 0.5, y: 0.24 },
                                    { x: 0.92, y: 0.68 },
                                ];
                            }
                            onPatch(patch);
                        }}>
                            {SHAPE_KINDS.map(kind => <option key={kind} value={kind}>{kind}</option>)}
                        </select>
                    </InspectorField>
                    <InspectorField label="Label" wide>
                        <input value={item.label || ''} onChange={e => onPatch({ label: e.target.value })} />
                    </InspectorField>
                    {item.label && <TextStyleControls value={textStyle} onChange={next => onPatch({ textStyle: next })} />}
                    {item.shapeKind === 'path' && (
                        <>
                            <div className="home-canvas-inspector__checks home-canvas-inspector__checks--inline">
                                <button type="button" className={`home-canvas-toggle-chip ${item.pathClosed ? 'is-active' : ''}`} onClick={() => onPatch({ pathClosed: !item.pathClosed })}>⬡ Closed path</button>
                            </div>
                            <InspectorField label="Smoothing" wide>
                                <input type="range" min="0" max="1" step="0.05" value={item.pathSmoothing ?? 0.35} onChange={e => onPatch({ pathSmoothing: Number(e.target.value) })} />
                            </InspectorField>
                            <p className="home-canvas-inspector__note">Path is a point-based custom shape. Drag its visible nodes on the canvas, or use Draw for a longer snapped path. Stroke color and width use Appearance; closed paths also use the background as fill.</p>
                        </>
                    )}
                </InspectorSection>
            )}

            {item.type === CANVAS_ITEM_TYPES.CONTAINER && (
                <InspectorSection title="Section / Frame" defaultOpen>
                    <div className="home-canvas-inspector__grid">
                        <InspectorField label="Padding"><input type="number" min="0" value={item.padding || 0} onChange={e => onPatch({ padding: Math.max(0, numberValue(e.target.value)) })} /></InspectorField>
                    </div>
                    <TextStyleControls value={textStyle} onChange={next => onPatch({ textStyle: next })} />
                    <p className="home-canvas-inspector__note">Drop an item inside this frame. Moving the frame moves its contained items with it. Child clipping is reserved for a later editor phase.</p>
                </InspectorSection>
            )}

            {item.type === CANVAS_ITEM_TYPES.SHORTCUT && (
                <InspectorSection title="Shortcut" defaultOpen badge={item.shortcut?.targetKind || 'internal'}>
                    <div className="home-canvas-inspector__grid">
                        <InspectorField label="Target type">
                            <select value={item.shortcut?.targetKind || 'internal'} onChange={event => onPatch({ shortcut: { ...(item.shortcut || {}), targetKind: event.target.value } })}>
                                <option value="internal">Inside My Space</option>
                                <option value="action">Action</option>
                                <option value="url">Web URL</option>
                                <option value="path">Device path</option>
                            </select>
                        </InspectorField>
                        <InspectorField label="Icon"><input value={item.shortcut?.icon || '↗'} maxLength="12" onChange={event => onPatch({ shortcut: { ...(item.shortcut || {}), icon: event.target.value } })} /></InspectorField>
                    </div>
                    <div className="home-canvas-shortcut-frame-mode" aria-label="Shortcut frame style">
                        <button
                            type="button"
                            className={(item.shortcut?.frameMode || 'tile') === 'tile' ? 'is-active' : ''}
                            onClick={() => onPatch({
                                width: item.shortcut?.frameMode === 'bare' ? 112 : item.width,
                                height: item.shortcut?.frameMode === 'bare' ? 112 : item.height,
                                shortcut: { ...(item.shortcut || {}), frameMode: 'tile' },
                            })}
                        >Tile</button>
                        <button
                            type="button"
                            className={item.shortcut?.frameMode === 'bare' ? 'is-active' : ''}
                            onClick={() => onPatch({
                                width: 48,
                                height: 48,
                                shortcut: { ...(item.shortcut || {}), frameMode: 'bare', showLabel: false },
                            })}
                        >Bare icon</button>
                    </div>
                    {item.shortcut?.targetKind === 'internal' && (() => {
                        const shortcut = item.shortcut || {};
                        const target = shortcut.target || 'gallery';
                        const detailType = shortcut.detailType || 'none';
                        const detailTypes = target === 'gallery'
                            ? [['none', 'Whole Gallery'], ['album', 'Album'], ['tag', 'Tag'], ['character', 'Character'], ['media', 'Specific media']]
                            : target === 'characters'
                                ? [['none', 'All Characters'], ['character', 'Character']]
                                : target === 'tools'
                                    ? [['none', 'Creative Suite home'], ['tool', 'Tool']]
                                    : [['none', 'Destination home']];
                        let detailOptions = [];
                        if (detailType === 'album') detailOptions = mergeCatalogEntities(entityCatalog.albums, mediaList, 'album').map(entry => ({ value: entry.value, label: `${entry.label} (${entry.count})` }));
                        else if (detailType === 'tag') detailOptions = mergeCatalogEntities(entityCatalog.tags, mediaList, 'tag').map(entry => ({ value: entry.value, label: `${entry.label} (${entry.count})` }));
                        else if (detailType === 'character') detailOptions = mergeCatalogEntities(entityCatalog.characters, mediaList, 'character').map(entry => ({ value: entry.value, label: `${entry.label} (${entry.count})` }));
                        else if (detailType === 'media') detailOptions = [...mediaList]
                            .filter(media => media && !media.is_hidden && media.source_available !== false)
                            .sort((a, b) => Number(b.id) - Number(a.id))
                            .map(media => ({ value: String(media.id), label: media.file_name || `Media #${media.id}` }));
                        else if (detailType === 'tool') detailOptions = CREATIVE_SUITE_SURFACES.map(surface => ({ value: surface.id, label: surface.label }));

                        const supportsMediaViewer = ['album', 'tag', 'character', 'media'].includes(detailType);
                        const isCharacterTarget = target === 'characters' && detailType === 'character';
                        return (
                            <>
                                <InspectorField label="Destination" wide>
                                    <select value={target} onChange={event => onPatch({ shortcut: { ...shortcut, target: event.target.value, detailType: 'none', detailValue: '', behavior: 'navigate' } })}>
                                        {APP_NAV_ITEMS.map(destination => <option key={destination.id} value={destination.id}>{destination.label}</option>)}
                                    </select>
                                </InspectorField>
                                <div className="home-canvas-inspector__grid">
                                    <InspectorField label="Open deeper into">
                                        <select value={detailType} onChange={event => onPatch({ shortcut: { ...shortcut, detailType: event.target.value, detailValue: '', behavior: event.target.value === 'none' ? 'navigate' : 'filter' } })}>
                                            {detailTypes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                                        </select>
                                    </InspectorField>
                                    {detailType !== 'none' && (
                                        <InspectorField label="Target">
                                            <select value={shortcut.detailValue || ''} onChange={event => onPatch({ shortcut: { ...shortcut, detailValue: event.target.value } })}>
                                                <option value="">Choose…</option>
                                                {detailOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                                            </select>
                                        </InspectorField>
                                    )}
                                </div>
                                <InspectorField label="Behavior" wide>
                                    <select value={shortcut.behavior || 'navigate'} onChange={event => onPatch({ shortcut: { ...shortcut, behavior: event.target.value } })}>
                                        <option value="navigate">Open destination</option>
                                        {detailType !== 'none' && <option value="filter">Open with this filter / target</option>}
                                        {isCharacterTarget && <option value="profile">Open character profile</option>}
                                        {supportsMediaViewer && <option value="viewer-home">Open related media viewer here in Home</option>}
                                        {supportsMediaViewer && <option value="viewer-destination">Open related media viewer in destination</option>}
                                        {detailType === 'character' && <option value="gallery">Open Gallery filtered by character</option>}
                                    </select>
                                </InspectorField>
                            </>
                        );
                    })()}
                    {item.shortcut?.targetKind === 'action' && (
                        <InspectorField label="Action" wide>
                            <select value={item.shortcut?.actionId || 'add-media'} onChange={event => onPatch({ shortcut: { ...(item.shortcut || {}), actionId: event.target.value } })}>
                                {HOME_SHORTCUT_ACTIONS.map(action => <option key={action.id} value={action.id}>{action.label}</option>)}
                            </select>
                        </InspectorField>
                    )}
                    {!['internal', 'action'].includes(item.shortcut?.targetKind || 'internal') && (
                        <InspectorField label={item.shortcut?.targetKind === 'path' ? 'Path' : 'URL'} wide>
                            <input value={item.shortcut?.target || ''} placeholder={item.shortcut?.targetKind === 'path' ? 'C:\\path\\to\\file-or-folder' : 'https://…'} onChange={event => onPatch({ shortcut: { ...(item.shortcut || {}), target: event.target.value } })} />
                        </InspectorField>
                    )}
                    {item.shortcut?.targetKind === 'url' && (
                        <button type="button" className={`home-canvas-toggle-chip ${item.shortcut?.openInNewWindow ? 'is-active' : ''}`} onClick={() => onPatch({ shortcut: { ...(item.shortcut || {}), openInNewWindow: !item.shortcut?.openInNewWindow } })}>↗ Open in new window</button>
                    )}
                    {item.shortcut?.frameMode !== 'bare' && <button type="button" className={`home-canvas-toggle-chip ${item.shortcut?.showLabel !== false ? 'is-active' : ''}`} onClick={() => onPatch({ shortcut: { ...(item.shortcut || {}), showLabel: item.shortcut?.showLabel === false } })}>Aa Show label</button>}
                    <TextStyleControls value={textStyle} onChange={next => onPatch({ textStyle: next })} />
                </InspectorSection>
            )}

            {item.type === CANVAS_ITEM_TYPES.INTERACTIVE && (
                <InspectorSection title="Interactive Space" defaultOpen badge={item.interactive?.mode || 'expand'}>
                    <div className="home-canvas-inspector__grid">
                        <InspectorField label="Behavior">
                            <select value={item.interactive?.mode || 'expand'} onChange={event => onPatch({ interactive: { ...(item.interactive || {}), mode: event.target.value } })}>
                                <option value="expand">Expandable panel</option>
                                <option value="modal">Modal launcher</option>
                                <option value="reveal">Compact reveal</option>
                            </select>
                        </InspectorField>
                        <InspectorField label="Direction">
                            <select value={item.interactive?.direction || 'right'} onChange={event => onPatch({ interactive: { ...(item.interactive || {}), direction: event.target.value } })}>
                                <option value="right">Right</option><option value="left">Left</option><option value="down">Down</option><option value="up">Up</option>
                            </select>
                        </InspectorField>
                        <InspectorField label="Combo">
                            <select value={item.interactive?.combo || 'quick-actions'} onChange={event => onPatch({ interactive: { ...(item.interactive || {}), combo: event.target.value } })}>
                                <option value="quick-actions">Quick actions</option>
                                <option value="media-strip">Media strip</option>
                                <option value="mini-dashboard">Mini dashboard</option>
                                <option value="mixed">Mixed mini-home</option>
                            </select>
                        </InspectorField>
                        <InspectorField label="Animation">
                            <select value={item.interactive?.animation || 'spring'} onChange={event => onPatch({ interactive: { ...(item.interactive || {}), animation: event.target.value } })}>
                                <option value="spring">Spring</option>
                                <option value="slide">Slide</option>
                                <option value="fade">Fade</option>
                                <option value="none">None</option>
                            </select>
                        </InspectorField>
                        {item.interactive?.mode === 'expand' && <InspectorField label="Expand ×"><input type="number" min="1.15" max="2.5" step="0.05" value={item.interactive?.expandedSize || 1.65} onChange={event => onPatch({ interactive: { ...(item.interactive || {}), expandedSize: Math.min(2.5, Math.max(1.15, numberValue(event.target.value, 1.65))) } })} /></InspectorField>}
                    </div>
                    <InspectorField label="Description" wide><textarea rows="3" value={item.interactive?.description || ''} onChange={event => onPatch({ interactive: { ...(item.interactive || {}), description: event.target.value } })} /></InspectorField>
                    <TextStyleControls value={textStyle} onChange={next => onPatch({ textStyle: next })} />
                    <p className="home-canvas-inspector__note">Other useful interaction patterns for this element are tabs, an action wheel, accordion stacks, a dock/flyout, a context palette, or a nested mini-scene. The current first set covers expand, modal and compact reveal.</p>
                </InspectorSection>
            )}

            <InspectorSection title="Appearance">
                <ColorControl label="Background" value={style.background} allowTransparent onChange={background => onPatch({ style: { ...style, background } })} />
                <ColorControl label="Border" value={style.borderColor} allowTransparent onChange={borderColor => onPatch({ style: { ...style, borderColor } })} />
                <div className="home-canvas-inspector__grid">
                    <InspectorField label="Border px"><input type="number" min="0" value={style.borderWidth ?? 1} onChange={e => onPatch({ style: { ...style, borderWidth: Math.max(0, numberValue(e.target.value)) } })} /></InspectorField>
                    <InspectorField label="Radius"><input type="number" min="0" value={style.radius ?? 0} onChange={e => onPatch({ style: { ...style, radius: Math.max(0, numberValue(e.target.value)) } })} /></InspectorField>
                    {item.type !== CANVAS_ITEM_TYPES.WIDGET && <InspectorField label="Padding"><input type="number" min="0" value={style.padding ?? 0} onChange={e => onPatch({ style: { ...style, padding: Math.max(0, numberValue(e.target.value)) } })} /></InspectorField>}
                    <InspectorField label="Shadow">
                        <select value={style.boxShadow || 'none'} onChange={event => onPatch({ style: { ...style, boxShadow: event.target.value } })}>
                            <option value="none">None</option><option value="var(--ui-shadow-raised)">Raised</option><option value="var(--ui-shadow-floating)">Floating</option><option value="0 14px 36px rgba(0,0,0,.35)">Soft deep</option><option value="0 0 28px color-mix(in srgb, var(--section-home) 32%, transparent)">Accent glow</option>
                        </select>
                    </InspectorField>
                </div>
                <InspectorField label={`Opacity ${Math.round((style.opacity ?? 1) * 100)}%`} wide>
                    <input type="range" min="0.05" max="1" step="0.05" value={style.opacity ?? 1} onChange={e => onPatch({ style: { ...style, opacity: Number(e.target.value) } })} />
                </InspectorField>
            </InspectorSection>

            <InspectorSection title="Custom CSS" badge="highest priority">
                <InspectorField label="Scoped declarations" wide>
                    <textarea
                        rows="6"
                        value={item.customCss || ''}
                        placeholder={'filter: saturate(1.2);\nbox-shadow: 0 0 30px rgba(0,0,0,.4);'}
                        onChange={event => onPatch({ customCss: event.target.value })}
                    />
                </InspectorField>
                <p className="home-canvas-inspector__note">Applied to this item only, after the visual controls above, so these declarations win for this element.</p>
            </InspectorSection>
        </aside>
    );
}

const HOME_MEDIA_PICKER_BATCH_SIZE = 120;

export function HomeMediaPicker({
    isOpen,
    mediaList,
    initialIds,
    onClose,
    onApply,
    selectionMode = 'multiple',
    allowedFileTypes = null,
    eyebrow = 'Content source',
    title = 'Choose media',
}) {
    const [search, setSearch] = useState('');
    const [activeFilter, setActiveFilter] = useState({ type: 'all', value: '' });
    const [expandedSections, setExpandedSections] = useState({});
    const [visibleCount, setVisibleCount] = useState(HOME_MEDIA_PICKER_BATCH_SIZE);
    const [selectedIds, setSelectedIds] = useState(
        () => new Set((Array.isArray(initialIds) ? initialIds : []).map(Number)),
    );
    const entityCatalog = useHomeEntityCatalog(isOpen);

    const availableMedia = useMemo(() => (
        (Array.isArray(mediaList) ? mediaList : [])
            .filter(media => media && !media.is_hidden && media.source_available !== false)
            .filter(media => !Array.isArray(allowedFileTypes) || allowedFileTypes.length === 0 || allowedFileTypes.includes(media.file_type))
            .sort((a, b) => Number(b.id) - Number(a.id))
    ), [allowedFileTypes, mediaList]);

    const filterSections = useMemo(() => ([
        {
            id: 'recent',
            label: 'Recently added',
            type: 'media',
            values: availableMedia.map(media => ({
                value: String(media.id),
                label: media.file_name || `Media #${media.id}`,
                count: null,
                media,
            })),
        },
        { id: 'albums', label: 'Albums', type: 'album', values: mergeCatalogEntities(entityCatalog.albums, availableMedia, 'album') },
        { id: 'tags', label: 'Tags', type: 'tag', values: mergeCatalogEntities(entityCatalog.tags, availableMedia, 'tag') },
        { id: 'characters', label: 'Characters', type: 'character', values: mergeCatalogEntities(entityCatalog.characters, availableMedia, 'character') },
        { id: 'types', label: 'Media type', type: 'fileType', values: collectEntityValues(availableMedia, 'fileType').map(entry => ({ value: entry.label, label: entry.label, count: entry.count })) },
    ]), [availableMedia, entityCatalog]);

    const filteredItems = useMemo(() => {
        const query = search.trim().toLowerCase();
        return availableMedia
            .filter(media => {
                const filterValue = String(activeFilter.value || '').trim().toLowerCase();
                if (activeFilter.type === 'all') return true;
                if (activeFilter.type === 'media') return String(media.id) === String(activeFilter.value);
                if (activeFilter.type === 'album') return String(media.album || media.album_name || '').toLowerCase() === filterValue;
                if (activeFilter.type === 'fileType') return String(media.file_type || '').toLowerCase() === filterValue;
                const raw = activeFilter.type === 'tag' ? media.tags : media.characters;
                let values = [];
                if (Array.isArray(raw)) values = raw;
                else if (raw) {
                    try { values = JSON.parse(raw); } catch { values = String(raw).split(','); }
                }
                return values.some(value => String(value).trim().toLowerCase() === filterValue);
            })
            .filter(media => !query || String(media.file_name || '').toLowerCase().includes(query) || String(media.file_path || '').toLowerCase().includes(query));
    }, [activeFilter, availableMedia, search]);

    const visibleItems = useMemo(
        () => filteredItems.slice(0, visibleCount),
        [filteredItems, visibleCount],
    );
    const allFilteredSelected = selectionMode === 'multiple'
        && filteredItems.length > 0
        && filteredItems.every(media => selectedIds.has(Number(media.id)));

    if (!isOpen) return null;

    const toggle = (id) => {
        setSelectedIds(current => {
            const next = new Set(current);
            const numericId = Number(id);
            if (selectionMode === 'single') {
                return current.has(numericId) && current.size === 1 ? new Set() : new Set([numericId]);
            }
            if (next.has(numericId)) next.delete(numericId);
            else next.add(numericId);
            return next;
        });
    };

    const toggleAllFiltered = () => {
        if (selectionMode !== 'multiple' || filteredItems.length === 0) return;
        setSelectedIds(current => {
            const next = new Set(current);
            const shouldDeselect = filteredItems.every(media => next.has(Number(media.id)));
            filteredItems.forEach(media => {
                const mediaId = Number(media.id);
                if (shouldDeselect) next.delete(mediaId);
                else next.add(mediaId);
            });
            return next;
        });
    };

    const handleGridScroll = (event) => {
        if (visibleCount >= filteredItems.length) return;
        const element = event.currentTarget;
        const distanceFromBottom = element.scrollHeight - element.scrollTop - element.clientHeight;
        if (distanceFromBottom <= 320) {
            setVisibleCount(current => Math.min(
                current + HOME_MEDIA_PICKER_BATCH_SIZE,
                filteredItems.length,
            ));
        }
    };

    return (
        <div className="home-media-picker" onPointerDown={event => event.target === event.currentTarget && onClose?.()}>
            <div className="home-media-picker__dialog">
                <div className="home-media-picker__header">
                    <div>
                        <span>{eyebrow}</span>
                        <h3>{title}</h3>
                    </div>
                    <button type="button" onClick={onClose}>✕</button>
                </div>
                <div className="home-media-picker__search">
                    <input
                        autoFocus
                        value={search}
                        onChange={e => {
                            setSearch(e.target.value);
                            setVisibleCount(HOME_MEDIA_PICKER_BATCH_SIZE);
                        }}
                        placeholder="Search file name or path…"
                    />
                    <button
                        type="button"
                        className={activeFilter.type === 'all' && !search ? 'is-active' : ''}
                        onClick={() => {
                            setActiveFilter({ type: 'all', value: '' });
                            setSearch('');
                            setVisibleCount(HOME_MEDIA_PICKER_BATCH_SIZE);
                        }}
                        title="Clear search and filters"
                    >
                        All media
                    </button>
                    {selectionMode === 'multiple' && (
                        <button
                            type="button"
                            className={allFilteredSelected ? 'is-active' : ''}
                            disabled={filteredItems.length === 0}
                            onClick={toggleAllFiltered}
                            title="Select or deselect every media item matching the current filters"
                        >
                            {allFilteredSelected ? 'Deselect filtered' : 'Select All'}
                        </button>
                    )}
                    <span>{filteredItems.length} results · {selectedIds.size} selected</span>
                </div>
                <div className="home-media-picker__filters custom-scrollbar">
                    {filterSections.map(section => {
                        const expanded = Boolean(expandedSections[section.id]);
                        const visibleValues = expanded ? section.values : section.values.slice(0, 5);
                        return (
                            <section key={section.id} className="home-media-picker__filter-section">
                                <div className="home-media-picker__filter-heading">
                                    <strong>{section.label}</strong>
                                    <small>{section.values.length}</small>
                                    {section.values.length > 5 && (
                                        <button type="button" onClick={() => setExpandedSections(current => ({ ...current, [section.id]: !expanded }))}>
                                            {expanded ? 'Show less' : 'View more'}
                                        </button>
                                    )}
                                </div>
                                <div className="home-media-picker__filter-rail">
                                    {visibleValues.map(option => {
                                        const active = activeFilter.type === section.type && String(activeFilter.value) === String(option.value);
                                        return (
                                            <button
                                                key={`${section.id}-${option.value}`}
                                                type="button"
                                                className={`home-media-picker__filter-chip ${active ? 'is-active' : ''} ${option.media ? 'has-thumb' : ''}`}
                                                onClick={() => {
                                                    setActiveFilter(active ? { type: 'all', value: '' } : { type: section.type, value: option.value });
                                                    setVisibleCount(HOME_MEDIA_PICKER_BATCH_SIZE);
                                                }}
                                                title={option.label}
                                            >
                                                {option.media && <img src={`${API_BASE}/api/thumbnail/${option.media.id}`} alt="" loading="lazy" />}
                                                <span>{option.label}</span>
                                                {option.count !== null && option.count !== undefined && <small>{option.count}</small>}
                                            </button>
                                        );
                                    })}
                                    {section.values.length === 0 && <em>No items</em>}
                                </div>
                            </section>
                        );
                    })}
                </div>
                <div className="home-media-picker__grid" onScroll={handleGridScroll}>
                    {visibleItems.map(media => {
                        const selected = selectedIds.has(Number(media.id));
                        return (
                            <button key={media.id} type="button" className={selected ? 'is-selected' : ''} onClick={() => toggle(media.id)}>
                                <img
                                    src={`${API_BASE}/api/thumbnail/${media.id}`}
                                    alt={media.file_name || 'Media'}
                                    loading="lazy"
                                    decoding="async"
                                    draggable="false"
                                />
                                <span className="home-media-picker__name">{media.file_name}</span>
                                {media.file_type === 'video' && <span className="home-media-picker__video">VIDEO</span>}
                                {selected && <span className="home-media-picker__check">✓</span>}
                            </button>
                        );
                    })}
                    {visibleItems.length < filteredItems.length && (
                        <div className="home-media-picker__more">
                            Showing {visibleItems.length} of {filteredItems.length}. Scroll to load more.
                        </div>
                    )}
                    {filteredItems.length === 0 && <div className="home-media-picker__empty">No media found.</div>}
                </div>
                <div className="home-media-picker__footer">
                    <button type="button" onClick={() => setSelectedIds(new Set())}>Clear</button>
                    <div>
                        <button type="button" onClick={onClose}>Cancel</button>
                        <button type="button" className="is-primary" disabled={selectionMode === 'single' && selectedIds.size === 0} onClick={() => onApply?.([...selectedIds])}>{selectionMode === 'single' ? 'Use media' : 'Use selected'}</button>
                    </div>
                </div>
            </div>
        </div>
    );
}
