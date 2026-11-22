import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { API_BASE } from '../config';
import { useSettings } from '../context/SettingsContext';
import { notifyActivity } from '../lib/activityCenter';
import { DynamicBackground } from './DynamicBackground';
import { HomeCanvasItem } from './homeCanvas/HomeCanvasItem';
import { HomeCanvasInspector, HomeCanvasToolbar, HomeMediaPicker } from './homeCanvas/HomeCanvasEditorPanels';
import {
    CANVAS_ITEM_TYPES,
    HOME_GRID_SIZE,
    anchorPointForItem,
    applySmartGuideSnap,
    cloneCanvasItems,
    collectDescendantIds,
    createCanvasItem,
    createCanvasScene,
    createCanvasTemplate,
    createDefaultCanvasDocument,
    duplicateCanvasScene,
    findContainingContainer,
    getActiveSceneForBreakpoint,
    getCanvasBreakpointForWidth,
    getGroupMemberIds,
    getItemGridSize,
    hasCanvasBreakpointLayout,
    instantiateCanvasTemplate,
    makeGroupId,
    normalizeCanvasDocument,
    removeCanvasScene,
    renameCanvasScene,
    replaceActiveSceneItems,
    resetActiveSceneBreakpointLayout,
    resolveWidgetMedia,
    resolveConnectorGeometry,
    setActiveCanvasScene,
    snapValue,
} from './homeCanvas/homeCanvasModel';
import './homeCanvas/HomeCanvas.css';

const DEFAULT_CONFIG = {
    background: { type: 'particles' },
    page: {
        showToolbar: true,
        showStatusBar: true,
        showBackground: true,
        shortcuts: {
            delete: 'Delete',
            duplicate: 'Ctrl+D',
            group: 'Ctrl+G',
            ungroup: 'Ctrl+Shift+G',
            save: 'Ctrl+S',
            deselect: 'Escape',
        },
    },
    sections: [],
    welcomeTitle: 'Welcome to Workspace',
    welcomeSubtitle: 'Immerse yourself in your infinite library',
};

const normalizeShortcut = (value = '') => String(value)
    .split('+')
    .map(part => part.trim().toLowerCase())
    .filter(Boolean)
    .join('+');

const shortcutFromEvent = (event) => {
    const key = event.key === ' ' ? 'space' : String(event.key || '').toLowerCase();
    if (!key || ['control', 'shift', 'alt', 'meta'].includes(key)) return '';
    const parts = [];
    if (event.ctrlKey || event.metaKey) parts.push('ctrl');
    if (event.shiftKey) parts.push('shift');
    if (event.altKey) parts.push('alt');
    parts.push(key === 'esc' ? 'escape' : key);
    return parts.join('+');
};

const isFormControl = (target) => (
    target instanceof Element && Boolean(target.closest('input, textarea, select, button'))
);

const cloneDocumentValue = (value) => (
    typeof structuredClone === 'function'
        ? structuredClone(value)
        : JSON.parse(JSON.stringify(value))
);

const DRAW_SNAP_RADIUS = 14;

function getCanvasItemSnapPoints(item) {
    if (!item || item.type === CANVAS_ITEM_TYPES.CONNECTOR || item.hiddenByBreakpoint) return [];
    const left = Number(item.x) || 0;
    const top = Number(item.y) || 0;
    const width = Math.max(0, Number(item.width) || 0);
    const height = Math.max(0, Number(item.height) || 0);
    const right = left + width;
    const bottom = top + height;
    const centerX = left + (width / 2);
    const centerY = top + (height / 2);
    return [
        { x: left, y: top },
        { x: centerX, y: top },
        { x: right, y: top },
        { x: right, y: centerY },
        { x: right, y: bottom },
        { x: centerX, y: bottom },
        { x: left, y: bottom },
        { x: left, y: centerY },
        { x: centerX, y: centerY },
    ];
}

function snapDrawPoint(point, sceneItems = []) {
    let nearest = null;
    let nearestDistance = DRAW_SNAP_RADIUS;
    for (const item of sceneItems) {
        for (const candidate of getCanvasItemSnapPoints(item)) {
            const distance = Math.hypot(point.x - candidate.x, point.y - candidate.y);
            if (distance <= nearestDistance) {
                nearest = candidate;
                nearestDistance = distance;
            }
        }
    }
    if (nearest) return nearest;
    return {
        x: Math.max(0, snapValue(point.x, HOME_GRID_SIZE)),
        y: Math.max(0, snapValue(point.y, HOME_GRID_SIZE)),
    };
}

function connectorEndpointAtPoint(point, sceneItems = [], excludeItemId = null, tolerance = 18) {
    let best = null;
    for (const item of sceneItems) {
        if (!item || item.id === excludeItemId || item.type === CANVAS_ITEM_TYPES.CONNECTOR || item.hidden || item.hiddenByBreakpoint) continue;
        const left = Number(item.x) || 0;
        const top = Number(item.y) || 0;
        const width = Math.max(1, Number(item.width) || 1);
        const height = Math.max(1, Number(item.height) || 1);
        const right = left + width;
        const bottom = top + height;
        if (point.x < left - tolerance || point.x > right + tolerance || point.y < top - tolerance || point.y > bottom + tolerance) continue;
        const candidates = [
            { anchor: 'top', distance: Math.abs(point.y - top), axis: Math.min(width, Math.max(0, point.x - left)), length: width },
            { anchor: 'right', distance: Math.abs(point.x - right), axis: Math.min(height, Math.max(0, point.y - top)), length: height },
            { anchor: 'bottom', distance: Math.abs(point.y - bottom), axis: Math.min(width, Math.max(0, point.x - left)), length: width },
            { anchor: 'left', distance: Math.abs(point.x - left), axis: Math.min(height, Math.max(0, point.y - top)), length: height },
        ];
        candidates.sort((a, b) => a.distance - b.distance);
        const candidate = candidates[0];
        if (candidate.distance > tolerance) continue;
        const snappedAxis = Math.round(candidate.axis / 2) * 2;
        const result = {
            itemId: item.id,
            anchor: candidate.anchor,
            offset: candidate.length > 0 ? Math.min(1, Math.max(0, snappedAxis / candidate.length)) : 0.5,
            score: candidate.distance,
        };
        if (!best || result.score < best.score) best = result;
    }
    if (!best) return null;
    return { itemId: best.itemId, anchor: best.anchor, offset: best.offset };
}

function addStatValues(target, value) {
    if (value === null || value === undefined || value === '') return;
    if (Array.isArray(value)) {
        value.forEach(entry => addStatValues(target, entry));
        return;
    }
    if (typeof value === 'object') {
        addStatValues(target, value.name ?? value.label ?? value.title ?? value.id);
        return;
    }
    if (typeof value === 'string') {
        const trimmed = value.trim();
        if (!trimmed) return;
        if ((trimmed.startsWith('[') && trimmed.endsWith(']')) || (trimmed.startsWith('{') && trimmed.endsWith('}'))) {
            try {
                addStatValues(target, JSON.parse(trimmed));
                return;
            } catch {
                // Fall through to delimited text.
            }
        }
        trimmed.split(',').map(entry => entry.trim()).filter(Boolean).forEach(entry => target.add(entry.toLowerCase()));
        return;
    }
    target.add(String(value).toLowerCase());
}

function resizeGeometry(item, direction, dx, dy) {
    const grid = getItemGridSize(item);
    const minWidth = item.type === CANVAS_ITEM_TYPES.SHAPE ? 16 : 64;
    const minHeight = item.type === CANVAS_ITEM_TYPES.SHAPE ? 8 : 48;
    let x = item.x;
    let y = item.y;
    let width = item.width;
    let height = item.height;

    if (direction.includes('e')) width = Math.max(minWidth, snapValue(item.width + dx, grid));
    if (direction.includes('s')) height = Math.max(minHeight, snapValue(item.height + dy, grid));
    if (direction.includes('w')) {
        width = Math.max(minWidth, snapValue(item.width - dx, grid));
        x = snapValue(item.x + item.width - width, grid);
    }
    if (direction.includes('n')) {
        height = Math.max(minHeight, snapValue(item.height - dy, grid));
        y = snapValue(item.y + item.height - height, grid);
    }
    return { x, y, width, height };
}

export const HomeDashboard = ({ onSelectMedia, onShortcutInvoke, mediaList, enableAnimations = true }) => {
    const { globalSettings } = useSettings();
    const [config, setConfig] = useState(DEFAULT_CONFIG);
    const [canvasDocument, setCanvasDocument] = useState(() => createDefaultCanvasDocument(DEFAULT_CONFIG));
    const [editMode, setEditMode] = useState(false);
    const [selectedIds, setSelectedIds] = useState([]);
    const [guides, setGuides] = useState({ vertical: [], horizontal: [] });
    const [selectionRect, setSelectionRect] = useState(null);
    const [pickerOpen, setPickerOpen] = useState(false);
    const [editorTool, setEditorTool] = useState('select');
    const [drawPathPreview, setDrawPathPreview] = useState(null);
    const [connectorKeyActive, setConnectorKeyActive] = useState(false);
    const [connectorPreview, setConnectorPreview] = useState(null);
    const [statusPortalTarget, setStatusPortalTarget] = useState(null);
    const [contextMenu, setContextMenu] = useState(null);
    const [viewportWidth, setViewportWidth] = useState(() => (
        typeof window !== 'undefined' ? window.innerWidth : 1600
    ));
    const [editorBreakpoint, setEditorBreakpoint] = useState('desktop');
    const [loaded, setLoaded] = useState(false);
    const [saveState, setSaveState] = useState('loading');
    const [dirtyVersion, setDirtyVersion] = useState(0);
    const [, setHistoryVersion] = useState(0);
    const documentRef = useRef(canvasDocument);
    const configRef = useRef(config);
    const homeEtagRef = useRef(null);
    const saveConflictRef = useRef(false);
    const saveStateRef = useRef(saveState);
    const loadedRef = useRef(loaded);
    const dirtyVersionRef = useRef(dirtyVersion);
    const persistDocumentRef = useRef(null);
    const savePromiseRef = useRef(Promise.resolve(true));
    const scrollerRef = useRef(null);
    const stageRef = useRef(null);
    const interactionRef = useRef(null);
    const drawSessionRef = useRef(null);
    const historyRef = useRef({ undo: [], redo: [] });
    const clipboardRef = useRef({ items: [], pasteCount: 0 });

    const autoBreakpoint = useMemo(() => getCanvasBreakpointForWidth(viewportWidth), [viewportWidth]);
    const activeBreakpoint = editMode ? editorBreakpoint : autoBreakpoint;
    const scene = useMemo(
        () => getActiveSceneForBreakpoint(canvasDocument, activeBreakpoint),
        [activeBreakpoint, canvasDocument],
    );
    const items = useMemo(() => scene?.items || [], [scene]);
    const selectedId = selectedIds[selectedIds.length - 1] || null;
    const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
    const selectedItems = useMemo(() => items.filter(item => selectedIdSet.has(item.id)), [items, selectedIdSet]);
    const selectedItem = items.find(item => item.id === selectedId) || null;
    const selectedWidgetSource = selectedItem?.type === CANVAS_ITEM_TYPES.WIDGET ? selectedItem.source : null;
    const selectedWidgetMediaCount = useMemo(
        () => (selectedWidgetSource ? resolveWidgetMedia({ source: selectedWidgetSource }, mediaList).length : 0),
        [selectedWidgetSource, mediaList],
    );
    const canUngroup = selectedItems.some(item => Boolean(item.groupId));
    const canUndo = historyRef.current.undo.length > 0;
    const canRedo = historyRef.current.redo.length > 0;
    const canResetBreakpoint = hasCanvasBreakpointLayout(canvasDocument, activeBreakpoint);
    const homeStats = useMemo(() => {
        const tags = new Set();
        const albums = new Set();
        for (const media of Array.isArray(mediaList) ? mediaList : []) {
            addStatValues(tags, media?.tags ?? media?.tag_names);
            addStatValues(albums, media?.albums ?? media?.album ?? media?.album_name);
        }
        return {
            items: items.filter(item => item.type !== CANVAS_ITEM_TYPES.CONNECTOR).length,
            widgets: items.filter(item => item.type === CANVAS_ITEM_TYPES.WIDGET).length,
            media: Array.isArray(mediaList) ? mediaList.length : 0,
            tags: tags.size,
            albums: albums.size,
        };
    }, [items, mediaList]);
    const roundedUI = globalSettings?.roundedUI || {};
    const pageSettings = useMemo(() => ({
        ...DEFAULT_CONFIG.page,
        ...(config.page || {}),
        shortcuts: {
            ...DEFAULT_CONFIG.page.shortcuts,
            ...(config.page?.shortcuts || {}),
        },
    }), [config.page]);
    const sectionToolbarOverride = roundedUI.overrides?.sectionToolbar || roundedUI.overrides?.galleryToolbar || 'inherit';
    const toolbarRounded = sectionToolbarOverride === 'on' || (sectionToolbarOverride === 'inherit' && roundedUI.enabled);
    const toolbarRadius = Math.max(0, Math.min(32, Number(roundedUI.radius ?? 16) || 0));

    const getWorkingScene = useCallback((document = documentRef.current) => (
        getActiveSceneForBreakpoint(document, activeBreakpoint)
    ), [activeBreakpoint]);

    const replaceDocument = useCallback((nextDocument, markDirty = false) => {
        documentRef.current = nextDocument;
        setCanvasDocument(nextDocument);
        if (markDirty) {
            setSaveState(saveConflictRef.current ? 'conflict' : 'dirty');
            setDirtyVersion(version => version + 1);
        }
    }, []);

    const pushHistorySnapshot = useCallback((document) => {
        if (!document) return;
        const history = historyRef.current;
        history.undo.push(cloneDocumentValue(document));
        if (history.undo.length > 100) history.undo.shift();
        history.redo = [];
        setHistoryVersion(version => version + 1);
    }, []);

    const commitDocument = useCallback((nextDocument, historyBase = documentRef.current) => {
        if (!nextDocument || nextDocument === historyBase) return;
        pushHistorySnapshot(historyBase);
        replaceDocument(nextDocument, true);
    }, [pushHistorySnapshot, replaceDocument]);

    const replaceItems = useCallback((nextItems, markDirty = false, historyBase = documentRef.current) => {
        const nextDocument = replaceActiveSceneItems(documentRef.current, nextItems, activeBreakpoint);
        if (markDirty) commitDocument(nextDocument, historyBase);
        else replaceDocument(nextDocument, false);
    }, [activeBreakpoint, commitDocument, replaceDocument]);

    const persistDocument = useCallback((documentToSave = documentRef.current) => {
        if (!loaded || saveConflictRef.current) return Promise.resolve(false);
        const runSave = async () => {
            setSaveState('saving');
            const nextConfig = { ...configRef.current, canvasDocument: documentToSave };
            try {
                const etag = homeEtagRef.current;
                if (!etag) throw new Error('Home version is unavailable. Reload Home before saving.');
                const response = await fetch(`${API_BASE}/api/settings/home_config`, {
                    method: 'PUT',
                    headers: {
                        'Content-Type': 'application/json',
                        'If-Match': etag,
                    },
                    body: JSON.stringify({ value: JSON.stringify(nextConfig) }),
                });
                if ([409, 412, 428].includes(response.status)) {
                    const data = await response.json().catch(() => ({}));
                    const error = new Error(data.detail || 'Home changed on another device. Reload before saving.');
                    error.code = 'HOME_CONFIG_CONFLICT';
                    throw error;
                }
                if (!response.ok) throw new Error(`Home settings save failed (${response.status})`);
                homeEtagRef.current = response.headers.get('ETag') || etag;
                saveConflictRef.current = false;
                const isLatestDocument = documentToSave === documentRef.current;
                const localConfig = isLatestDocument
                    ? nextConfig
                    : { ...nextConfig, canvasDocument: documentRef.current };
                configRef.current = localConfig;
                setConfig(localConfig);
                setSaveState(isLatestDocument ? 'saved' : 'dirty');
                return true;
            } catch (error) {
                const isConflict = error?.code === 'HOME_CONFIG_CONFLICT';
                if (isConflict) saveConflictRef.current = true;
                setSaveState(isConflict ? 'conflict' : 'error');
                notifyActivity({
                    level: 'error', source: 'Home', title: 'Could not save Home canvas',
                    message: error.message || 'The Home canvas could not be saved.',
                });
                return false;
            }
        };

        const queued = savePromiseRef.current.catch(() => false).then(runSave);
        savePromiseRef.current = queued;
        return queued;
    }, [loaded]);
    persistDocumentRef.current = persistDocument;
    saveStateRef.current = saveState;
    loadedRef.current = loaded;
    dirtyVersionRef.current = dirtyVersion;

    useEffect(() => {
        let cancelled = false;
        const loadHome = async () => {
            try {
                const response = await fetch(`${API_BASE}/api/settings/home_config`);
                if (!response.ok) throw new Error(`Home settings request failed (${response.status})`);
                const etag = response.headers.get('ETag');
                if (!etag) throw new Error('Home settings version header is missing.');
                const data = await response.json();
                let parsed = {};
                if (data?.value) {
                    parsed = JSON.parse(data.value);
                    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) parsed = {};
                }
                const merged = {
                    ...DEFAULT_CONFIG,
                    ...parsed,
                    background: { ...DEFAULT_CONFIG.background, ...(parsed.background || {}) },
                    page: { ...DEFAULT_CONFIG.page, ...(parsed.page || {}) },
                    sections: Array.isArray(parsed.sections) ? parsed.sections : [],
                };
                const document = normalizeCanvasDocument(parsed.canvasDocument, merged);
                if (cancelled) return;
                homeEtagRef.current = etag;
                saveConflictRef.current = false;
                configRef.current = merged;
                documentRef.current = document;
                setConfig(merged);
                setCanvasDocument(document);
                historyRef.current = { undo: [], redo: [] };
                setHistoryVersion(version => version + 1);
                setSaveState('saved');
            } catch (error) {
                if (cancelled) return;
                homeEtagRef.current = null;
                saveConflictRef.current = false;
                const document = createDefaultCanvasDocument(DEFAULT_CONFIG);
                configRef.current = DEFAULT_CONFIG;
                documentRef.current = document;
                setCanvasDocument(document);
                historyRef.current = { undo: [], redo: [] };
                setHistoryVersion(version => version + 1);
                setSaveState('error');
                console.error('Home load failed:', error);
            } finally {
                if (!cancelled) setLoaded(true);
            }
        };
        loadHome();
        return () => { cancelled = true; };
    }, []);

    useEffect(() => {
        const node = scrollerRef.current;
        if (!node) return undefined;
        const updateWidth = () => setViewportWidth(node.clientWidth || window.innerWidth || 1600);
        updateWidth();
        if (typeof ResizeObserver === 'function') {
            const observer = new ResizeObserver(updateWidth);
            observer.observe(node);
            return () => observer.disconnect();
        }
        window.addEventListener('resize', updateWidth);
        return () => window.removeEventListener('resize', updateWidth);
    }, []);

    useEffect(() => {
        if (!loaded || dirtyVersion === 0 || saveState !== 'dirty') return undefined;
        const timer = window.setTimeout(() => persistDocument(documentRef.current), 700);
        return () => window.clearTimeout(timer);
    }, [dirtyVersion, loaded, persistDocument, saveState]);

    useEffect(() => {
        const onFlushRequest = (event) => {
            const detail = event.detail;
            if (!detail || typeof detail.complete !== 'function') return;
            detail.handled = true;
            const complete = detail.complete;
            if (!loadedRef.current || saveConflictRef.current) {
                complete(!saveConflictRef.current);
                return;
            }
            if (
                saveStateRef.current === 'saved'
                || (saveStateRef.current === 'error' && dirtyVersionRef.current === 0)
            ) {
                complete(true);
                return;
            }
            Promise.resolve(persistDocumentRef.current?.(documentRef.current))
                .then(result => complete(result !== false))
                .catch(() => complete(false));
        };
        window.addEventListener('home-flush-request', onFlushRequest);
        return () => window.removeEventListener('home-flush-request', onFlushRequest);
    }, []);

    const releaseCapturedPointer = useCallback((session) => {
        if (!session?.captureTarget && !session?.stageElement) return;
        const target = session.captureTarget || session.stageElement;
        const pointerId = session.pointerId;
        if (pointerId === undefined || pointerId === null) return;
        try {
            if (target?.hasPointerCapture?.(pointerId)) target.releasePointerCapture(pointerId);
        } catch {
            // The browser may already have released capture for this pointer.
        }
    }, []);

    const resetPointerSessions = useCallback(() => {
        releaseCapturedPointer(interactionRef.current);
        releaseCapturedPointer(drawSessionRef.current);
        interactionRef.current = null;
        drawSessionRef.current = null;
        setConnectorPreview(null);
    }, [releaseCapturedPointer]);

    const clearEditorTransientState = useCallback(() => {
        resetPointerSessions();
        setSelectedIds([]);
        setPickerOpen(false);
        setSelectionRect(null);
        setDrawPathPreview(null);
        setConnectorPreview(null);
        setConnectorKeyActive(false);
        setGuides({ vertical: [], horizontal: [] });
    }, [resetPointerSessions]);

    const undoDocument = useCallback(() => {
        const history = historyRef.current;
        const previous = history.undo.pop();
        if (!previous) return;
        history.redo.push(cloneDocumentValue(documentRef.current));
        replaceDocument(previous, true);
        clearEditorTransientState();
        setHistoryVersion(version => version + 1);
    }, [clearEditorTransientState, replaceDocument]);

    const redoDocument = useCallback(() => {
        const history = historyRef.current;
        const next = history.redo.pop();
        if (!next) return;
        history.undo.push(cloneDocumentValue(documentRef.current));
        replaceDocument(next, true);
        clearEditorTransientState();
        setHistoryVersion(version => version + 1);
    }, [clearEditorTransientState, replaceDocument]);

    const changeEditorTool = useCallback((tool) => {
        const nextTool = tool === 'draw' ? 'draw' : 'select';
        resetPointerSessions();
        setSelectionRect(null);
        setDrawPathPreview(null);
        setGuides({ vertical: [], horizontal: [] });
        if (nextTool === 'draw') {
            setSelectedIds([]);
            setPickerOpen(false);
        }
        setEditorTool(nextTool);
    }, [resetPointerSessions]);

    const changeBreakpoint = useCallback((breakpoint) => {
        if (!['desktop', 'tablet', 'mobile'].includes(breakpoint)) return;
        resetPointerSessions();
        setSelectionRect(null);
        setDrawPathPreview(null);
        setGuides({ vertical: [], horizontal: [] });
        setSelectedIds([]);
        setPickerOpen(false);
        setEditorBreakpoint(breakpoint);
    }, [resetPointerSessions]);

    const resetBreakpointLayout = useCallback(() => {
        if (activeBreakpoint === 'desktop') return;
        const current = documentRef.current;
        const next = resetActiveSceneBreakpointLayout(current, activeBreakpoint);
        if (next === current) return;
        commitDocument(next, current);
        clearEditorTransientState();
    }, [activeBreakpoint, clearEditorTransientState, commitDocument]);

    const switchScene = useCallback((sceneId) => {
        const current = documentRef.current;
        const next = setActiveCanvasScene(current, sceneId);
        if (next === current) return;
        commitDocument(next, current);
        clearEditorTransientState();
    }, [clearEditorTransientState, commitDocument]);

    const addScene = useCallback(() => {
        const current = documentRef.current;
        const next = createCanvasScene(current);
        commitDocument(next, current);
        clearEditorTransientState();
    }, [clearEditorTransientState, commitDocument]);

    const renameScene = useCallback((sceneId, name) => {
        const current = documentRef.current;
        const next = renameCanvasScene(current, sceneId, name);
        if (next === current) return;
        commitDocument(next, current);
    }, [commitDocument]);

    const copyScene = useCallback(() => {
        const current = documentRef.current;
        const next = duplicateCanvasScene(current);
        if (next === current) return;
        commitDocument(next, current);
        clearEditorTransientState();
    }, [clearEditorTransientState, commitDocument]);

    const deleteScene = useCallback(() => {
        const current = documentRef.current;
        const next = removeCanvasScene(current);
        if (next === current) return;
        commitDocument(next, current);
        clearEditorTransientState();
    }, [clearEditorTransientState, commitDocument]);

    const patchItem = useCallback((itemId, patch, markDirty = true) => {
        const currentScene = getWorkingScene();
        if (!currentScene) return;
        const nextItems = currentScene.items.map(item => item.id === itemId ? { ...item, ...patch } : item);
        replaceItems(nextItems, markDirty);
    }, [getWorkingScene, replaceItems]);

    const patchHomeConfig = useCallback((patch) => {
        const current = configRef.current || DEFAULT_CONFIG;
        const next = {
            ...current,
            ...patch,
            background: patch.background ? { ...(current.background || {}), ...patch.background } : current.background,
            page: patch.page ? { ...DEFAULT_CONFIG.page, ...(current.page || {}), ...patch.page } : (current.page || DEFAULT_CONFIG.page),
        };
        configRef.current = next;
        setConfig(next);
        setSaveState(saveConflictRef.current ? 'conflict' : 'dirty');
        setDirtyVersion(version => version + 1);
    }, []);

    const addItem = useCallback((type) => {
        const currentScene = getWorkingScene();
        if (!currentScene) return;
        const scroll = scrollerRef.current;
        const x = snapValue((scroll?.scrollLeft || 0) + 96);
        const y = snapValue((scroll?.scrollTop || 0) + 96);
        const maxZ = currentScene.items.reduce((max, item) => Math.max(max, Number(item.z) || 0), 0);
        const item = createCanvasItem(type, { x, y, z: type === CANVAS_ITEM_TYPES.CONTAINER ? 1 : maxZ + 1 });
        replaceItems([...currentScene.items, item], true);
        setSelectedIds([item.id]);
    }, [getWorkingScene, replaceItems]);

    const selectItem = useCallback((itemId, event) => {
        const currentScene = getWorkingScene();
        if (!currentScene) return;
        const memberIds = getGroupMemberIds(currentScene.items, itemId);
        const ids = [...memberIds];
        const additive = Boolean(event?.shiftKey || event?.ctrlKey || event?.metaKey);
        setSelectedIds(current => {
            if (!additive) return ids;
            const next = new Set(current);
            const allSelected = ids.every(id => next.has(id));
            ids.forEach(id => allSelected ? next.delete(id) : next.add(id));
            return [...next];
        });
    }, [getWorkingScene]);

    const deleteSelected = useCallback(() => {
        const currentScene = getWorkingScene();
        if (!currentScene || selectedIds.length === 0) return;
        const deleting = new Set(selectedIds);
        const nextItems = currentScene.items
            .filter(item => !deleting.has(item.id))
            .filter(item => item.type !== CANVAS_ITEM_TYPES.CONNECTOR || (
                !deleting.has(item.connector?.start?.itemId) && !deleting.has(item.connector?.end?.itemId)
            ))
            .map(item => deleting.has(item.parentId) ? { ...item, parentId: null } : item);
        replaceItems(nextItems, true);
        setSelectedIds([]);
    }, [getWorkingScene, replaceItems, selectedIds]);

    const duplicateSelected = useCallback(() => {
        const currentScene = getWorkingScene();
        if (!currentScene || selectedIds.length === 0) return;
        const sourceItems = currentScene.items.filter(item => selectedIdSet.has(item.id));
        const maxZ = currentScene.items.reduce((max, item) => Math.max(max, Number(item.z) || 0), 0);
        const clones = cloneCanvasItems(sourceItems, {
            offset: HOME_GRID_SIZE * 2,
            zStart: maxZ + 1,
        });
        replaceItems([...currentScene.items, ...clones], true);
        setSelectedIds(clones.map(item => item.id));
    }, [getWorkingScene, replaceItems, selectedIdSet, selectedIds]);

    const copySelected = useCallback(() => {
        const currentScene = getWorkingScene();
        if (!currentScene || selectedIds.length === 0) return;
        const selected = new Set(selectedIds);
        const sourceItems = currentScene.items.filter(item => (
            selected.has(item.id)
            || (item.type === CANVAS_ITEM_TYPES.CONNECTOR
                && selected.has(item.connector?.start?.itemId)
                && selected.has(item.connector?.end?.itemId))
        ));
        clipboardRef.current = {
            items: cloneDocumentValue(sourceItems),
            pasteCount: 0,
        };
    }, [getWorkingScene, selectedIds]);

    const pasteClipboard = useCallback(() => {
        const currentScene = getWorkingScene();
        const clipboard = clipboardRef.current;
        if (!currentScene || !Array.isArray(clipboard.items) || clipboard.items.length === 0) return;
        const maxZ = currentScene.items.reduce((max, item) => Math.max(max, Number(item.z) || 0), 0);
        const nextPasteCount = clipboard.pasteCount + 1;
        const clones = cloneCanvasItems(clipboard.items, {
            offset: HOME_GRID_SIZE * 2 * nextPasteCount,
            zStart: maxZ + 1,
        });
        clipboardRef.current = { ...clipboard, pasteCount: nextPasteCount };
        replaceItems([...currentScene.items, ...clones], true);
        setSelectedIds(clones.map(item => item.id));
    }, [getWorkingScene, replaceItems]);

    const cutSelected = useCallback(() => {
        const currentScene = getWorkingScene();
        if (!currentScene || selectedIds.length === 0) return;
        const selected = new Set(selectedIds);
        const sourceItems = currentScene.items.filter(item => (
            selected.has(item.id)
            || (item.type === CANVAS_ITEM_TYPES.CONNECTOR
                && selected.has(item.connector?.start?.itemId)
                && selected.has(item.connector?.end?.itemId))
        ));
        clipboardRef.current = { items: cloneDocumentValue(sourceItems), pasteCount: 0 };
        const deleting = new Set(selectedIds);
        const nextItems = currentScene.items
            .filter(item => !deleting.has(item.id))
            .filter(item => item.type !== CANVAS_ITEM_TYPES.CONNECTOR || (
                !deleting.has(item.connector?.start?.itemId) && !deleting.has(item.connector?.end?.itemId)
            ))
            .map(item => deleting.has(item.parentId) ? { ...item, parentId: null } : item);
        replaceItems(nextItems, true);
        setSelectedIds([]);
    }, [getWorkingScene, replaceItems, selectedIds]);

    const alignSelected = useCallback((action, scope = 'page') => {
        const currentScene = getWorkingScene();
        if (!currentScene || selectedIds.length === 0) return;
        const selected = currentScene.items.filter(item => selectedIdSet.has(item.id) && item.type !== CANVAS_ITEM_TYPES.CONNECTOR);
        if (selected.length === 0) return;
        const anchor = currentScene.items.find(item => item.id === selectedId && item.type !== CANVAS_ITEM_TYPES.CONNECTOR) || selected[selected.length - 1];
        const pageWidth = Math.max(1, Number(currentScene.width) || 1600);
        const pageHeight = Math.max(1, Number(currentScene.height) || 960);
        const selectedSet = new Set(selected.map(item => item.id));
        const nextItems = currentScene.items.map(item => {
            if (!selectedSet.has(item.id) || item.lock?.all || item.lock?.position) return item;
            if (scope === 'anchor' && item.id === anchor.id) return item;
            const reference = scope === 'anchor' ? anchor : null;
            let x = item.x;
            let y = item.y;
            if (action === 'left') x = reference ? reference.x : 0;
            else if (action === 'hcenter') x = reference ? reference.x + ((reference.width - item.width) / 2) : (pageWidth - item.width) / 2;
            else if (action === 'right') x = reference ? reference.x + reference.width - item.width : pageWidth - item.width;
            else if (action === 'top') y = reference ? reference.y : 0;
            else if (action === 'vcenter') y = reference ? reference.y + ((reference.height - item.height) / 2) : (pageHeight - item.height) / 2;
            else if (action === 'bottom') y = reference ? reference.y + reference.height - item.height : pageHeight - item.height;
            const grid = getItemGridSize(item);
            return { ...item, x: Math.max(0, snapValue(x, grid)), y: Math.max(0, snapValue(y, grid)) };
        });
        replaceItems(nextItems, true);
    }, [getWorkingScene, replaceItems, selectedId, selectedIdSet, selectedIds.length]);

    const distributeSelected = useCallback((axis) => {
        const currentScene = getWorkingScene();
        if (!currentScene) return;
        const selected = currentScene.items
            .filter(item => selectedIdSet.has(item.id) && item.type !== CANVAS_ITEM_TYPES.CONNECTOR && !item.lock?.all && !item.lock?.position)
            .sort((a, b) => axis === 'horizontal' ? a.x - b.x : a.y - b.y);
        if (selected.length < 3) return;
        const first = selected[0];
        const last = selected[selected.length - 1];
        const totalSize = selected.reduce((sum, item) => sum + (axis === 'horizontal' ? item.width : item.height), 0);
        const span = axis === 'horizontal'
            ? (last.x + last.width) - first.x
            : (last.y + last.height) - first.y;
        const gap = Math.max(0, (span - totalSize) / (selected.length - 1));
        const positions = new Map([[first.id, axis === 'horizontal' ? first.x : first.y]]);
        let cursor = (axis === 'horizontal' ? first.x + first.width : first.y + first.height) + gap;
        selected.slice(1, -1).forEach(item => {
            positions.set(item.id, cursor);
            cursor += (axis === 'horizontal' ? item.width : item.height) + gap;
        });
        const nextItems = currentScene.items.map(item => {
            if (!positions.has(item.id) || item.id === first.id) return item;
            const grid = getItemGridSize(item);
            const value = Math.max(0, snapValue(positions.get(item.id), grid));
            return axis === 'horizontal' ? { ...item, x: value } : { ...item, y: value };
        });
        replaceItems(nextItems, true);
    }, [getWorkingScene, replaceItems, selectedIdSet]);

    const openItemContextMenu = useCallback((event, item) => {
        if (!editMode) return;
        event.preventDefault();
        event.stopPropagation();
        if (!selectedIdSet.has(item.id)) {
            const currentScene = getWorkingScene();
            if (currentScene) setSelectedIds([...getGroupMemberIds(currentScene.items, item.id)]);
        }
        setContextMenu({
            x: Math.max(8, Math.min(event.clientX, (window.innerWidth || event.clientX + 220) - 212)),
            y: Math.max(8, Math.min(event.clientY, (window.innerHeight || event.clientY + 300) - 270)),
            kind: 'item',
        });
    }, [editMode, getWorkingScene, selectedIdSet]);

    const openStageContextMenu = useCallback((event) => {
        if (!editMode) return;
        event.preventDefault();
        if (event.target !== event.currentTarget) return;
        setContextMenu({
            x: Math.max(8, Math.min(event.clientX, (window.innerWidth || event.clientX + 220) - 212)),
            y: Math.max(8, Math.min(event.clientY, (window.innerHeight || event.clientY + 300) - 270)),
            kind: 'canvas',
        });
    }, [editMode]);

    const groupSelected = useCallback(() => {
        const currentScene = getWorkingScene();
        if (!currentScene) return;
        const groupable = selectedIds.filter(id => currentScene.items.some(item => item.id === id && item.type !== CANVAS_ITEM_TYPES.CONNECTOR));
        if (groupable.length < 2) return;
        const groupId = makeGroupId();
        const groupableSet = new Set(groupable);
        replaceItems(currentScene.items.map(item => groupableSet.has(item.id) ? { ...item, groupId } : item), true);
        setSelectedIds(groupable);
    }, [getWorkingScene, replaceItems, selectedIds]);

    const ungroupSelected = useCallback(() => {
        const currentScene = getWorkingScene();
        if (!currentScene) return;
        const selectedGroups = new Set(currentScene.items.filter(item => selectedIdSet.has(item.id) && item.groupId).map(item => item.groupId));
        if (selectedGroups.size === 0) return;
        replaceItems(currentScene.items.map(item => selectedGroups.has(item.groupId) ? { ...item, groupId: null } : item), true);
    }, [getWorkingScene, replaceItems, selectedIdSet]);

    const createConnectorBetween = useCallback((startEndpoint, endEndpoint, historyBase = documentRef.current) => {
        const currentScene = getWorkingScene();
        if (!currentScene || !startEndpoint?.itemId || !endEndpoint?.itemId || startEndpoint.itemId === endEndpoint.itemId) return null;
        const startItem = currentScene.items.find(item => item.id === startEndpoint.itemId && item.type !== CANVAS_ITEM_TYPES.CONNECTOR);
        const endItem = currentScene.items.find(item => item.id === endEndpoint.itemId && item.type !== CANVAS_ITEM_TYPES.CONNECTOR);
        if (!startItem || !endItem) return null;
        const connector = createCanvasItem(CANVAS_ITEM_TYPES.CONNECTOR, {
            connector: {
                start: { itemId: startItem.id, anchor: startEndpoint.anchor || 'right', offset: startEndpoint.offset ?? 0.5 },
                end: { itemId: endItem.id, anchor: endEndpoint.anchor || 'left', offset: endEndpoint.offset ?? 0.5 },
                kind: 'arrow',
                routing: 'orthogonal',
                arrow: 'end',
                lineStyle: 'solid',
            },
            z: Math.max(2, Math.min(Number(startItem.z) || 10, Number(endItem.z) || 10) - 1),
        });
        replaceItems([...currentScene.items, connector], true, historyBase);
        setSelectedIds([connector.id]);
        return connector.id;
    }, [getWorkingScene, replaceItems]);

    const addConnector = useCallback(() => {
        const currentScene = getWorkingScene();
        if (!currentScene) return;
        const endpoints = currentScene.items.filter(item => selectedIdSet.has(item.id) && item.type !== CANVAS_ITEM_TYPES.CONNECTOR);
        if (endpoints.length !== 2) return;
        const [startItem, endItem] = endpoints;
        const dx = (endItem.x + endItem.width / 2) - (startItem.x + startItem.width / 2);
        const dy = (endItem.y + endItem.height / 2) - (startItem.y + startItem.height / 2);
        const horizontal = Math.abs(dx) >= Math.abs(dy);
        const startAnchor = horizontal ? (dx >= 0 ? 'right' : 'left') : (dy >= 0 ? 'bottom' : 'top');
        const endAnchor = horizontal ? (dx >= 0 ? 'left' : 'right') : (dy >= 0 ? 'top' : 'bottom');
        createConnectorBetween(
            { itemId: startItem.id, anchor: startAnchor, offset: 0.5 },
            { itemId: endItem.id, anchor: endAnchor, offset: 0.5 },
        );
    }, [createConnectorBetween, getWorkingScene, selectedIdSet]);

    const addTemplate = useCallback((templateId) => {
        const currentScene = getWorkingScene();
        if (!currentScene) return;
        const scroll = scrollerRef.current;
        const x = snapValue((scroll?.scrollLeft || 0) + 96);
        const y = snapValue((scroll?.scrollTop || 0) + 120);
        const maxZ = currentScene.items.reduce((max, item) => Math.max(max, Number(item.z) || 0), 0);
        if (String(templateId).startsWith('custom:')) {
            const customId = String(templateId).slice('custom:'.length);
            const template = (documentRef.current.templates || []).find(entry => entry.id === customId);
            if (!template) return;
            const clones = instantiateCanvasTemplate(template, x, y, maxZ + 1);
            if (clones.length === 0) return;
            replaceItems([...currentScene.items, ...clones], true);
            setSelectedIds(clones.map(item => item.id));
            return;
        }
        const common = { x, y, z: maxZ + 1 };
        let item;
        if (templateId === 'grid') {
            item = createCanvasItem(CANVAS_ITEM_TYPES.WIDGET, { ...common, name: 'Media Grid', title: 'Media Grid', width: 640, height: 384, presentation: { displayMode: 'grid', transition: 'none', autoPlay: false, gridLimit: 12 } });
        } else if (templateId === 'entities') {
            item = createCanvasItem(CANVAS_ITEM_TYPES.WIDGET, { ...common, name: 'Entity List', title: 'Tags', width: 560, height: 208, source: { kind: 'smart', expression: { type: 'group', operator: 'AND', children: [] }, limit: 0 }, presentation: { displayMode: 'entity-list', entityType: 'tag', entityLimit: 24, transition: 'none', autoPlay: false } });
        } else if (templateId === 'stack') {
            item = createCanvasItem(CANVAS_ITEM_TYPES.WIDGET, {
                ...common,
                name: 'Photo Stack',
                title: 'Photo Stack',
                width: 520,
                height: 360,
                presentation: {
                    displayMode: 'stack',
                    transitions: ['slide', 'fade'],
                    transition: 'slide',
                    transitionMode: 'sequence',
                    directions: ['left', 'right'],
                    directionMode: 'sequence',
                    intervalMs: 5000,
                    timing: { mode: 'fixed', fixedMs: 5000, minMs: 3000, maxMs: 10000, excludedRanges: [] },
                    sequence: { mode: 'sequential', loop: true, avoidImmediateRepeat: true, noRecentRepeat: 0 },
                    autoPlay: true,
                    wheelEnabled: true,
                    ambient: { type: 'none', durationMs: 12000 },
                },
            });
        } else {
            item = createCanvasItem(CANVAS_ITEM_TYPES.WIDGET, { ...common, name: 'Hero Slideshow', title: 'Featured', width: 768, height: 432, presentation: { displayMode: 'slideshow', transition: 'fade', intervalMs: 5000, autoPlay: true } });
        }
        replaceItems([...currentScene.items, item], true);
        setSelectedIds([item.id]);
    }, [getWorkingScene, replaceItems]);

    const saveSelectionAsTemplate = useCallback((name) => {
        const currentScene = getWorkingScene();
        if (!currentScene || selectedIds.length === 0) return;
        const selected = new Set(selectedIds);
        const sourceItems = currentScene.items.filter(item => (
            selected.has(item.id)
            || (item.type === CANVAS_ITEM_TYPES.CONNECTOR
                && selected.has(item.connector?.start?.itemId)
                && selected.has(item.connector?.end?.itemId))
        ));
        const template = createCanvasTemplate(sourceItems, name);
        if (!template) return;
        const current = documentRef.current;
        commitDocument({
            ...current,
            templates: [...(Array.isArray(current.templates) ? current.templates : []), template],
        }, current);
        notifyActivity({
            level: 'success',
            source: 'Home',
            title: 'Template saved',
            message: `${template.name} is available from the Home template menu.`,
        });
    }, [commitDocument, getWorkingScene, selectedIds]);

    const changeZOrder = useCallback((action) => {
        const currentScene = getWorkingScene();
        if (!currentScene || !selectedId) return;
        const selected = currentScene.items.find(item => item.id === selectedId);
        if (!selected) return;
        const sorted = [...currentScene.items].sort((a, b) => (Number(a.z) || 0) - (Number(b.z) || 0));
        const index = sorted.findIndex(item => item.id === selectedId);
        let nextItems = currentScene.items;

        if (action === 'front' || action === 'back') {
            const targetZ = action === 'front'
                ? Math.max(...currentScene.items.map(item => Number(item.z) || 0)) + 1
                : Math.min(...currentScene.items.map(item => Number(item.z) || 0)) - 1;
            nextItems = currentScene.items.map(item => item.id === selectedId ? { ...item, z: targetZ } : item);
        } else {
            const neighborIndex = action === 'forward' ? index + 1 : index - 1;
            const neighbor = sorted[neighborIndex];
            if (!neighbor) return;
            nextItems = currentScene.items.map(item => {
                if (item.id === selected.id) return { ...item, z: neighbor.z };
                if (item.id === neighbor.id) return { ...item, z: selected.z };
                return item;
            });
        }
        replaceItems(nextItems, true);
    }, [getWorkingScene, replaceItems, selectedId]);

    const beginMove = useCallback((event, item) => {
        if (!editMode || item.lock?.all || item.lock?.position) return;
        const currentScene = getWorkingScene();
        if (!currentScene) return;
        const rootIds = selectedIdSet.has(item.id)
            ? selectedIds.filter(id => currentScene.items.some(candidate => candidate.id === id && candidate.type !== CANVAS_ITEM_TYPES.CONNECTOR))
            : [...getGroupMemberIds(currentScene.items, item.id)].filter(id => currentScene.items.some(candidate => candidate.id === id && candidate.type !== CANVAS_ITEM_TYPES.CONNECTOR));
        const affectedIds = new Set(rootIds);
        for (const rootId of rootIds) {
            const rootItem = currentScene.items.find(candidate => candidate.id === rootId);
            if (rootItem?.type === CANVAS_ITEM_TYPES.CONTAINER) {
                collectDescendantIds(currentScene.items, rootId).forEach(id => affectedIds.add(id));
            }
        }
        const startItems = new Map(currentScene.items
            .filter(candidate => affectedIds.has(candidate.id))
            .map(candidate => [candidate.id, { ...candidate }]));
        try { event.currentTarget?.setPointerCapture?.(event.pointerId); } catch { /* Browser may already have released capture. */ }
        interactionRef.current = {
            mode: 'move', itemId: item.id,
            startClientX: event.clientX, startClientY: event.clientY,
            startItems, affectedIds, rootIds, changed: false,
            startDocument: documentRef.current,
            pointerId: event.pointerId,
            captureTarget: event.currentTarget,
        };
    }, [editMode, getWorkingScene, selectedIdSet, selectedIds]);

    const beginResize = useCallback((event, item, direction) => {
        if (!editMode || item.lock?.all || item.lock?.resize) return;
        try { event.currentTarget?.setPointerCapture?.(event.pointerId); } catch { /* Browser may already have released capture. */ }
        interactionRef.current = {
            mode: 'resize', itemId: item.id, direction,
            startClientX: event.clientX, startClientY: event.clientY,
            startItem: { ...item }, changed: false,
            startDocument: documentRef.current,
            pointerId: event.pointerId,
            captureTarget: event.currentTarget,
        };
    }, [editMode]);

    const beginPathPointMove = useCallback((event, item, pointIndex) => {
        if (!editMode || item.lock?.all || item.lock?.position || item.shapeKind !== 'path') return;
        const point = item.pathPoints?.[pointIndex];
        if (!point) return;
        try { event.currentTarget?.setPointerCapture?.(event.pointerId); } catch { /* Browser may already have released capture. */ }
        interactionRef.current = {
            mode: 'path-point',
            itemId: item.id,
            pointIndex,
            startClientX: event.clientX,
            startClientY: event.clientY,
            startItem: cloneDocumentValue(item),
            changed: false,
            startDocument: documentRef.current,
            pointerId: event.pointerId,
            captureTarget: event.currentTarget,
        };
    }, [editMode]);

    const beginConnectorGesture = useCallback((event, item, endpoint) => {
        if (!editMode || editorTool !== 'select' || item.type === CANVAS_ITEM_TYPES.CONNECTOR || !endpoint?.anchor) return;
        event.preventDefault();
        event.stopPropagation();
        const startEndpoint = {
            itemId: item.id,
            anchor: endpoint.anchor,
            offset: Math.min(1, Math.max(0, Number(endpoint.offset) || 0)),
        };
        const startPoint = anchorPointForItem(item, startEndpoint.anchor, startEndpoint.offset);
        if (!startPoint) return;
        try { event.currentTarget?.setPointerCapture?.(event.pointerId); } catch { /* Capture is only a reliability aid. */ }
        interactionRef.current = {
            mode: 'connector-create',
            startEndpoint,
            startPoint,
            startClientX: event.clientX,
            startClientY: event.clientY,
            changed: false,
            startDocument: documentRef.current,
            pointerId: event.pointerId,
            captureTarget: event.currentTarget,
        };
        setConnectorPreview({ start: startPoint, end: startPoint, target: null });
    }, [editMode, editorTool]);

    const beginStagePointer = useCallback((event) => {
        if (!editMode || event.button !== 0) return;
        const rect = event.currentTarget.getBoundingClientRect();
        const startX = event.clientX - rect.left;
        const startY = event.clientY - rect.top;
        if (editorTool === 'draw') {
            event.preventDefault();
            const currentScene = getWorkingScene();
            if (!currentScene) return;
            const point = snapDrawPoint({ x: startX, y: startY }, currentScene.items);
            const session = drawSessionRef.current;
            if (!session) {
                try { event.currentTarget?.setPointerCapture?.(event.pointerId); } catch { /* Capture is only a reliability aid. */ }
                drawSessionRef.current = {
                    stageElement: event.currentTarget,
                    points: [point],
                    startDocument: documentRef.current,
                    pointerId: event.pointerId,
                    pointerDown: true,
                    freehand: false,
                };
                setDrawPathPreview([point, point]);
            } else {
                const last = session.points[session.points.length - 1];
                if (Math.hypot(point.x - last.x, point.y - last.y) >= 1) session.points = [...session.points, point];
                try { event.currentTarget?.setPointerCapture?.(event.pointerId); } catch { /* Capture is only a reliability aid. */ }
                session.stageElement = event.currentTarget;
                session.pointerId = event.pointerId;
                session.pointerDown = true;
                session.freehand = false;
                setDrawPathPreview([...session.points, point]);
            }
            setSelectedIds([]);
            setSelectionRect(null);
            return;
        }
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        const additive = Boolean(event.shiftKey || event.ctrlKey || event.metaKey);
        interactionRef.current = {
            mode: 'marquee',
            stageRect: rect,
            startClientX: event.clientX,
            startClientY: event.clientY,
            startX,
            startY,
            currentRect: { x: startX, y: startY, width: 0, height: 0 },
            additive,
            changed: false,
            pointerId: event.pointerId,
            captureTarget: null,
        };
        setSelectionRect({ x: startX, y: startY, width: 0, height: 0 });
        if (!additive) setSelectedIds([]);
    }, [editMode, editorTool, getWorkingScene]);

    const finishDrawPath = useCallback(() => {
        const session = drawSessionRef.current;
        if (!session) return;
        const currentScene = getWorkingScene();
        const points = session.points || [];
        releaseCapturedPointer(session);
        drawSessionRef.current = null;
        setDrawPathPreview(null);
        if (!currentScene || points.length < 2) return;
        const deduped = points.filter((point, index) => (
            index === 0 || Math.hypot(point.x - points[index - 1].x, point.y - points[index - 1].y) >= 1
        ));
        if (deduped.length < 2) return;
        const minX = Math.min(...deduped.map(point => point.x));
        const minY = Math.min(...deduped.map(point => point.y));
        const maxX = Math.max(...deduped.map(point => point.x));
        const maxY = Math.max(...deduped.map(point => point.y));
        const x = Math.max(0, Math.floor(minX - 3));
        const y = Math.max(0, Math.floor(minY - 3));
        const width = Math.max(8, Math.ceil(maxX - x + 3));
        const height = Math.max(8, Math.ceil(maxY - y + 3));
        const maxZ = currentScene.items.reduce((max, item) => Math.max(max, Number(item.z) || 0), 0);
        const item = createCanvasItem(CANVAS_ITEM_TYPES.SHAPE, {
            name: 'Point Path',
            shapeKind: 'path',
            x,
            y,
            width,
            height,
            z: maxZ + 1,
            pathPoints: deduped.map(point => ({
                x: Math.min(1, Math.max(0, (point.x - x) / width)),
                y: Math.min(1, Math.max(0, (point.y - y) / height)),
            })),
            pathClosed: false,
            pathSmoothing: 0,
        });
        replaceItems([...currentScene.items, item], true, session.startDocument);
        setSelectedIds([item.id]);
    }, [getWorkingScene, releaseCapturedPointer, replaceItems]);

    useEffect(() => {
        if (!editMode) return undefined;

        const handlePointerMove = (event) => {
            const drawSession = drawSessionRef.current;
            if (editorTool === 'draw' && drawSession?.stageElement) {
                const currentScene = getWorkingScene();
                if (currentScene) {
                    const rect = drawSession.stageElement.getBoundingClientRect();
                    const hoverPoint = snapDrawPoint({
                        x: event.clientX - rect.left,
                        y: event.clientY - rect.top,
                    }, currentScene.items);
                    if (drawSession.pointerDown && drawSession.pointerId === event.pointerId && (event.buttons & 1) === 1) {
                        const lastPoint = drawSession.points[drawSession.points.length - 1];
                        if (!lastPoint || Math.hypot(hoverPoint.x - lastPoint.x, hoverPoint.y - lastPoint.y) >= 1) {
                            drawSession.points = [...drawSession.points, hoverPoint];
                            drawSession.freehand = true;
                        }
                    }
                    setDrawPathPreview([...drawSession.points, hoverPoint]);
                }
            }
            const interaction = interactionRef.current;
            if (!interaction) return;
            const currentScene = getWorkingScene();
            if (!currentScene) return;
            if (interaction.mode === 'connector-create') {
                const stageBounds = stageRef.current?.getBoundingClientRect?.();
                if (!stageBounds) return;
                const cursorPoint = {
                    x: event.clientX - stageBounds.left,
                    y: event.clientY - stageBounds.top,
                };
                const target = connectorEndpointAtPoint(cursorPoint, currentScene.items, interaction.startEndpoint.itemId);
                const targetItem = target ? currentScene.items.find(item => item.id === target.itemId) : null;
                const endPoint = targetItem
                    ? anchorPointForItem(targetItem, target.anchor, target.offset)
                    : cursorPoint;
                interaction.changed = true;
                interaction.targetEndpoint = target;
                setConnectorPreview({ start: interaction.startPoint, end: endPoint, target });
                return;
            }
            const dx = event.clientX - interaction.startClientX;
            const dy = event.clientY - interaction.startClientY;

            if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
            interaction.changed = true;

            if (interaction.mode === 'marquee') {
                const currentX = event.clientX - interaction.stageRect.left;
                const currentY = event.clientY - interaction.stageRect.top;
                const rect = {
                    x: Math.min(interaction.startX, currentX),
                    y: Math.min(interaction.startY, currentY),
                    width: Math.abs(currentX - interaction.startX),
                    height: Math.abs(currentY - interaction.startY),
                };
                interaction.currentRect = rect;
                setSelectionRect(rect);
                return;
            }

            if (interaction.mode === 'move') {
                const start = interaction.startItems.get(interaction.itemId);
                if (!start) return;
                const grid = getItemGridSize(start);
                const snappedX = Math.max(0, snapValue(start.x + dx, grid));
                const snappedY = Math.max(0, snapValue(start.y + dy, grid));
                const smartSnap = applySmartGuideSnap(
                    { ...start, x: snappedX, y: snappedY },
                    currentScene.items,
                    interaction.affectedIds,
                );
                const x = Math.max(0, smartSnap.x);
                const y = Math.max(0, smartSnap.y);
                setGuides(smartSnap.guides);
                const actualDx = x - start.x;
                const actualDy = y - start.y;
                const nextItems = currentScene.items.map(item => {
                    const initial = interaction.startItems.get(item.id);
                    if (!initial) return item;
                    return {
                        ...item,
                        x: item.id === interaction.itemId ? x : Math.max(0, initial.x + actualDx),
                        y: item.id === interaction.itemId ? y : Math.max(0, initial.y + actualDy),
                    };
                });
                replaceItems(nextItems, false);
            } else if (interaction.mode === 'resize') {
                setGuides({ vertical: [], horizontal: [] });
                const geometry = resizeGeometry(interaction.startItem, interaction.direction, dx, dy);
                const nextItems = currentScene.items.map(item => (
                    item.id === interaction.itemId ? { ...item, ...geometry } : item
                ));
                replaceItems(nextItems, false);
            } else if (interaction.mode === 'path-point') {
                setGuides({ vertical: [], horizontal: [] });
                const startItem = interaction.startItem;
                const width = Math.max(1, Number(startItem.width) || 1);
                const height = Math.max(1, Number(startItem.height) || 1);
                const startPoint = startItem.pathPoints?.[interaction.pointIndex];
                if (!startPoint) return;
                const nextPoint = {
                    x: Math.min(1, Math.max(0, Number(startPoint.x) + (dx / width))),
                    y: Math.min(1, Math.max(0, Number(startPoint.y) + (dy / height))),
                };
                const nextItems = currentScene.items.map(item => {
                    if (item.id !== interaction.itemId) return item;
                    const pathPoints = [...(item.pathPoints || [])];
                    pathPoints[interaction.pointIndex] = nextPoint;
                    return { ...item, pathPoints };
                });
                replaceItems(nextItems, false);
            }
        };

        const handlePointerUp = (event) => {
            const drawSession = drawSessionRef.current;
            if (editorTool === 'draw' && drawSession?.pointerDown && (drawSession.pointerId === event.pointerId || event.pointerId === undefined)) {
                releaseCapturedPointer(drawSession);
                drawSession.pointerDown = false;
                drawSession.pointerId = null;
                if (drawSession.freehand && drawSession.points.length > 1) {
                    finishDrawPath();
                    return;
                }
            }
            const interaction = interactionRef.current;
            interactionRef.current = null;
            setGuides({ vertical: [], horizontal: [] });
            if (interaction?.mode === 'connector-create') setConnectorPreview(null);
            if (!interaction) return;
            releaseCapturedPointer(interaction);
            const currentScene = getWorkingScene();
            if (!currentScene) return;

            if (interaction.mode === 'connector-create') {
                const stageBounds = stageRef.current?.getBoundingClientRect?.();
                if (!stageBounds) return;
                const cursorPoint = {
                    x: event.clientX - stageBounds.left,
                    y: event.clientY - stageBounds.top,
                };
                const target = connectorEndpointAtPoint(cursorPoint, currentScene.items, interaction.startEndpoint.itemId)
                    || interaction.targetEndpoint;
                if (target) createConnectorBetween(interaction.startEndpoint, target, interaction.startDocument);
                return;
            }

            if (interaction.mode === 'marquee') {
                const rect = interaction.currentRect;
                setSelectionRect(null);
                if (!interaction.changed || !rect) return;
                const hitIds = currentScene.items
                    .filter(item => item.type !== CANVAS_ITEM_TYPES.CONNECTOR && !item.hidden && !item.hiddenByBreakpoint)
                    .filter(item => (
                        item.x < rect.x + rect.width
                        && item.x + item.width > rect.x
                        && item.y < rect.y + rect.height
                        && item.y + item.height > rect.y
                    ))
                    .flatMap(item => [...getGroupMemberIds(currentScene.items, item.id)]);
                setSelectedIds(current => {
                    if (!interaction.additive) return [...new Set(hitIds)];
                    return [...new Set([...current, ...hitIds])];
                });
                return;
            }

            if (!interaction.changed) return;
            let nextItems = currentScene.items;
            if (interaction.mode === 'move') {
                const parentById = new Map();
                for (const rootId of interaction.rootIds || [interaction.itemId]) {
                    const moved = currentScene.items.find(item => item.id === rootId);
                    const container = findContainingContainer(currentScene.items, moved);
                    parentById.set(rootId, container?.id || null);
                }
                nextItems = currentScene.items.map(item => parentById.has(item.id) ? { ...item, parentId: parentById.get(item.id) } : item);
            }
            replaceItems(nextItems, true, interaction.startDocument);
        };

        const cancelActivePointerWork = () => {
            resetPointerSessions();
            setSelectionRect(null);
            setDrawPathPreview(null);
            setConnectorPreview(null);
            setConnectorKeyActive(false);
            setGuides({ vertical: [], horizontal: [] });
        };

        const handleLostPointerCapture = (event) => {
            const interaction = interactionRef.current;
            const drawSession = drawSessionRef.current;
            const ownsInteractionCapture = interaction?.captureTarget === event.target && interaction?.pointerId === event.pointerId;
            const ownsDrawCapture = drawSession?.stageElement === event.target && drawSession?.pointerId === event.pointerId;
            if (ownsInteractionCapture || ownsDrawCapture) handlePointerUp(event);
        };

        const handleVisibilityChange = () => {
            if (document.visibilityState !== 'visible') cancelActivePointerWork();
        };

        window.addEventListener('pointermove', handlePointerMove);
        window.addEventListener('pointerup', handlePointerUp);
        window.addEventListener('pointercancel', handlePointerUp);
        window.addEventListener('mouseup', handlePointerUp);
        window.addEventListener('blur', cancelActivePointerWork);
        document.addEventListener('lostpointercapture', handleLostPointerCapture, true);
        document.addEventListener('visibilitychange', handleVisibilityChange);
        return () => {
            window.removeEventListener('pointermove', handlePointerMove);
            window.removeEventListener('pointerup', handlePointerUp);
            window.removeEventListener('pointercancel', handlePointerUp);
            window.removeEventListener('mouseup', handlePointerUp);
            window.removeEventListener('blur', cancelActivePointerWork);
            document.removeEventListener('lostpointercapture', handleLostPointerCapture, true);
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            cancelActivePointerWork();
        };
    }, [createConnectorBetween, editMode, editorTool, finishDrawPath, getWorkingScene, releaseCapturedPointer, replaceItems, resetPointerSessions]);

    const toggleEditMode = useCallback(() => {
        if (editMode) {
            persistDocument(documentRef.current);
            resetPointerSessions();
            setSelectedIds([]);
            setPickerOpen(false);
            setSelectionRect(null);
            setDrawPathPreview(null);
            setGuides({ vertical: [], horizontal: [] });
            setContextMenu(null);
            setEditorTool('select');
        } else {
            setEditorBreakpoint(autoBreakpoint);
        }
        setEditMode(value => !value);
    }, [autoBreakpoint, editMode, persistDocument, resetPointerSessions]);

    useEffect(() => {
        const handleKeyDown = (event) => {
            if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'e') {
                event.preventDefault();
                toggleEditMode();
                return;
            }
            if (editMode && !event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === 'x' && !isFormControl(event.target)) {
                event.preventDefault();
                setConnectorKeyActive(true);
                return;
            }
            if (!editMode || isFormControl(event.target)) return;
            const key = event.key.toLowerCase();
            const shortcut = normalizeShortcut(shortcutFromEvent(event));
            const matchesShortcut = (action) => shortcut === normalizeShortcut(pageSettings.shortcuts?.[action]);
            if (editorTool === 'draw' && drawSessionRef.current) {
                if (event.key === 'Enter') {
                    event.preventDefault();
                    finishDrawPath();
                    return;
                }
                if (event.key === 'Backspace') {
                    event.preventDefault();
                    const session = drawSessionRef.current;
                    if (session.points.length > 1) {
                        session.points = session.points.slice(0, -1);
                        setDrawPathPreview([...session.points, session.points[session.points.length - 1]]);
                    } else {
                        resetPointerSessions();
                        setDrawPathPreview(null);
                    }
                    return;
                }
                if (event.key === 'Escape') {
                    event.preventDefault();
                    resetPointerSessions();
                    setDrawPathPreview(null);
                    return;
                }
            }
            if (matchesShortcut('save')) {
                event.preventDefault();
                persistDocument(documentRef.current);
            } else if (event.ctrlKey && event.shiftKey && key === 'z') {
                event.preventDefault();
                redoDocument();
            } else if (event.ctrlKey && (key === 'z')) {
                event.preventDefault();
                undoDocument();
            } else if (event.ctrlKey && key === 'y') {
                event.preventDefault();
                redoDocument();
            } else if (event.ctrlKey && key === 'c') {
                event.preventDefault();
                copySelected();
            } else if (event.ctrlKey && key === 'x') {
                event.preventDefault();
                cutSelected();
            } else if (event.ctrlKey && key === 'v') {
                event.preventDefault();
                pasteClipboard();
            } else if (matchesShortcut('delete')) {
                event.preventDefault();
                deleteSelected();
            } else if (matchesShortcut('duplicate')) {
                event.preventDefault();
                duplicateSelected();
            } else if (matchesShortcut('ungroup')) {
                event.preventDefault();
                ungroupSelected();
            } else if (matchesShortcut('group')) {
                event.preventDefault();
                groupSelected();
            } else if (matchesShortcut('deselect')) {
                setContextMenu(null);
                setSelectedIds([]);
                setPickerOpen(false);
                setSelectionRect(null);
                setDrawPathPreview(null);
                setConnectorPreview(null);
                setConnectorKeyActive(false);
                resetPointerSessions();
                if (editorTool === 'draw') setEditorTool('select');
            }
        };
        const handleKeyUp = (event) => {
            if (event.key.toLowerCase() === 'x') setConnectorKeyActive(false);
        };
        window.addEventListener('keydown', handleKeyDown);
        window.addEventListener('keyup', handleKeyUp);
        return () => {
            window.removeEventListener('keydown', handleKeyDown);
            window.removeEventListener('keyup', handleKeyUp);
        };
    }, [copySelected, cutSelected, deleteSelected, duplicateSelected, editMode, editorTool, finishDrawPath, groupSelected, pageSettings.shortcuts, pasteClipboard, persistDocument, redoDocument, resetPointerSessions, toggleEditMode, undoDocument, ungroupSelected]);

    useEffect(() => {
        if (!contextMenu) return undefined;
        const close = () => setContextMenu(null);
        window.addEventListener('pointerdown', close);
        window.addEventListener('blur', close);
        window.addEventListener('scroll', close, true);
        return () => {
            window.removeEventListener('pointerdown', close);
            window.removeEventListener('blur', close);
            window.removeEventListener('scroll', close, true);
        };
    }, [contextMenu]);

    useEffect(() => {
        const syncPortal = () => setStatusPortalTarget(document.getElementById('status-bar-portal-target'));
        const timer = window.setTimeout(syncPortal, 0);
        const observer = new MutationObserver(syncPortal);
        observer.observe(document.body, { childList: true, subtree: true });
        return () => {
            window.clearTimeout(timer);
            observer.disconnect();
        };
    }, []);

    const applyMediaBinding = useCallback((mediaIds) => {
        if (!selectedItem || selectedItem.type !== CANVAS_ITEM_TYPES.WIDGET) return;
        const presentation = selectedItem.presentation || {};
        const preservesDisplayMode = ['stack', 'grid', 'carousel', 'mosaic', 'cube', 'entity-list'].includes(presentation.displayMode);
        patchItem(selectedItem.id, {
            source: { kind: 'media', mediaIds },
            presentation: {
                ...presentation,
                displayMode: preservesDisplayMode
                    ? presentation.displayMode
                    : (mediaIds.length > 1 ? 'slideshow' : 'single'),
            },
        }, true);
        setPickerOpen(false);
    }, [patchItem, selectedItem]);

    const handleInteractionAction = useCallback((action) => {
        if (action?.type === 'openGallery') {
            window.dispatchEvent(new CustomEvent('switch-to-gallery', {
                detail: {
                    type: 'openGallery',
                    entityType: action.entityType || null,
                    value: action.entity?.label || null,
                    mediaId: action.media?.id ?? null,
                },
            }));
            return;
        }
        if (action?.type === 'shortcut') {
            const shortcut = action.shortcut || action.item?.shortcut || {};
            if (onShortcutInvoke) {
                onShortcutInvoke(shortcut);
                return;
            }
            const target = String(shortcut.target || '').trim();
            if (!target) return;
            if (shortcut.targetKind === 'url') {
                if (window.electronAPI?.openExternal) {
                    window.electronAPI.openExternal(target).catch(error => console.error('Could not open external link:', error));
                    return;
                }
                if (shortcut.openInNewWindow) window.open(target, '_blank', 'noopener,noreferrer');
                else window.location.assign(target);
                return;
            }
            if (shortcut.targetKind === 'path') {
                fetch(`${API_BASE}/api/tools/open_file`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ file_path: target }),
                }).catch(error => console.error('Could not open shortcut path:', error));
                return;
            }
            window.dispatchEvent(new CustomEvent('my-space-navigate', { detail: { tab: target } }));
        }
    }, [onShortcutInvoke]);

    const sortedItems = useMemo(
        () => [...items]
            .sort((a, b) => (Number(a.z) || 0) - (Number(b.z) || 0))
            .map(item => item.type === CANVAS_ITEM_TYPES.CONNECTOR
                ? { ...item, connectorGeometry: resolveConnectorGeometry(item, items) }
                : item),
        [items],
    );

    return (
        <div className="home-canvas-root home-dashboard">
            <div className="home-canvas-background">
                {pageSettings.showBackground !== false && (
                    <DynamicBackground
                        config={config.background}
                        mediaList={mediaList}
                        enableAnimations={enableAnimations}
                    />
                )}
            </div>

            <div ref={scrollerRef} className="home-canvas-scroller custom-scrollbar">
                <div
                    ref={stageRef}
                    className={`home-canvas-stage ${editMode ? 'is-editing' : ''} ${editMode && editorTool === 'draw' ? 'is-drawing' : ''} ${editMode && connectorKeyActive ? 'is-connecting' : ''}`}
                    style={{
                        '--home-scene-width': `${scene?.width || 1600}px`,
                        '--home-scene-height': `${scene?.height || 960}px`,
                    }}
                    onPointerDown={beginStagePointer}
                    onContextMenu={openStageContextMenu}
                    onDoubleClick={() => editorTool === 'draw' && finishDrawPath()}
                >
                    {editMode && guides.vertical.map((x, index) => <div key={`v-${index}-${x}`} className="home-canvas-guide is-vertical" style={{ left: `${x}px` }} />)}
                    {editMode && guides.horizontal.map((y, index) => <div key={`h-${index}-${y}`} className="home-canvas-guide is-horizontal" style={{ top: `${y}px` }} />)}
                    {editMode && selectionRect && (
                        <div className="home-canvas-selection-rect" style={{ left: selectionRect.x, top: selectionRect.y, width: selectionRect.width, height: selectionRect.height }} />
                    )}
                    {editMode && drawPathPreview?.length > 0 && (
                        <svg className="home-canvas-draw-preview" aria-hidden="true">
                            <polyline points={drawPathPreview.map(point => `${point.x},${point.y}`).join(' ')} />
                            {drawPathPreview.slice(0, -1).map((point, index) => (
                                <circle key={`${point.x}-${point.y}-${index}`} cx={point.x} cy={point.y} r="4" />
                            ))}
                        </svg>
                    )}
                    {editMode && connectorPreview && (
                        <svg className="home-canvas-connector-preview" aria-hidden="true">
                            <polyline points={[
                                connectorPreview.start,
                                { x: connectorPreview.end.x, y: connectorPreview.start.y },
                                connectorPreview.end,
                            ].map(point => `${point.x},${point.y}`).join(' ')} />
                            <circle cx={connectorPreview.start.x} cy={connectorPreview.start.y} r="4" />
                            <circle className={connectorPreview.target ? 'is-target' : ''} cx={connectorPreview.end.x} cy={connectorPreview.end.y} r="5" />
                        </svg>
                    )}
                    {sortedItems.map(item => (
                        <HomeCanvasItem
                            key={item.id}
                            item={item}
                            mediaList={mediaList}
                            editMode={editMode}
                            editorTool={editorTool}
                            connectorMode={connectorKeyActive || Boolean(connectorPreview)}
                            selected={selectedIdSet.has(item.id)}
                            enableAnimations={enableAnimations}
                            onSelectMedia={onSelectMedia}
                            onInteractionAction={handleInteractionAction}
                            onSelect={selectItem}
                            onMoveStart={beginMove}
                            onResizeStart={beginResize}
                            onPathPointStart={beginPathPointMove}
                            onConnectorStart={beginConnectorGesture}
                            onContextMenu={openItemContextMenu}
                        />
                    ))}
                </div>
            </div>

            {(editMode || pageSettings.showToolbar !== false) && <HomeCanvasToolbar
                editMode={editMode}
                saveState={saveState}
                breakpoint={activeBreakpoint}
                canResetBreakpoint={canResetBreakpoint}
                selectionCount={selectedItems.filter(item => item.type !== CANVAS_ITEM_TYPES.CONNECTOR).length}
                canUngroup={canUngroup}
                scenes={canvasDocument.scenes || []}
                activeSceneId={canvasDocument.activeSceneId}
                editorTool={editorTool}
                canUndo={canUndo}
                canRedo={canRedo}
                templates={canvasDocument.templates || []}
                onToggleEdit={toggleEditMode}
                onSave={() => persistDocument(documentRef.current)}
                onUndo={undoDocument}
                onRedo={redoDocument}
                onAddItem={addItem}
                onAddConnector={addConnector}
                onGroup={groupSelected}
                onUngroup={ungroupSelected}
                onAddTemplate={addTemplate}
                onSaveTemplate={saveSelectionAsTemplate}
                onToolChange={changeEditorTool}
                onBreakpointChange={changeBreakpoint}
                onResetBreakpoint={resetBreakpointLayout}
                onSceneChange={switchScene}
                onCreateScene={addScene}
                onRenameScene={renameScene}
                onDuplicateScene={copyScene}
                onDeleteScene={deleteScene}
                onAlign={alignSelected}
                onDistribute={distributeSelected}
                rounded={toolbarRounded}
                radius={toolbarRadius}
            />}

            {editMode && (
                <HomeCanvasInspector
                    item={selectedItem}
                    breakpoint={activeBreakpoint}
                    selectedItems={selectedItems}
                    allItems={items}
                    mediaList={mediaList}
                    onPatch={(patch) => selectedItem && patchItem(selectedItem.id, patch, true)}
                    onDelete={deleteSelected}
                    onDuplicate={duplicateSelected}
                    onZAction={changeZOrder}
                    onOpenMediaPicker={() => setPickerOpen(true)}
                    onGroup={groupSelected}
                    onUngroup={ungroupSelected}
                    pageConfig={pageSettings}
                    backgroundConfig={config.background || DEFAULT_CONFIG.background}
                    onPagePatch={(patch) => patchHomeConfig({ page: patch })}
                    onBackgroundPatch={(patch) => patchHomeConfig({ background: patch })}
                />
            )}

            {editMode && pickerOpen && selectedItem?.type === CANVAS_ITEM_TYPES.WIDGET && (
                <HomeMediaPicker
                    isOpen
                    mediaList={mediaList}
                    initialIds={selectedItem?.source?.kind === 'media' ? selectedItem.source.mediaIds : []}
                    onClose={() => setPickerOpen(false)}
                    onApply={applyMediaBinding}
                />
            )}

            {editMode && contextMenu && (
                <div
                    className="home-canvas-context-menu"
                    style={{ left: contextMenu.x, top: contextMenu.y }}
                    onPointerDown={event => event.stopPropagation()}
                    role="menu"
                >
                    <button type="button" disabled={selectedIds.length === 0} onClick={() => { copySelected(); setContextMenu(null); }}>Copy <kbd>Ctrl C</kbd></button>
                    <button type="button" disabled={selectedIds.length === 0} onClick={() => { cutSelected(); setContextMenu(null); }}>Cut <kbd>Ctrl X</kbd></button>
                    <button type="button" disabled={!clipboardRef.current.items?.length} onClick={() => { pasteClipboard(); setContextMenu(null); }}>Paste <kbd>Ctrl V</kbd></button>
                    <span className="home-canvas-context-menu__divider" />
                    <button type="button" disabled={selectedIds.length === 0} onClick={() => { duplicateSelected(); setContextMenu(null); }}>Duplicate <kbd>Ctrl D</kbd></button>
                    <button type="button" disabled={selectedIds.length < 2} onClick={() => { groupSelected(); setContextMenu(null); }}>Group</button>
                    <button type="button" disabled={!canUngroup} onClick={() => { ungroupSelected(); setContextMenu(null); }}>Ungroup</button>
                    <span className="home-canvas-context-menu__divider" />
                    <button type="button" className="is-danger" disabled={selectedIds.length === 0} onClick={() => { deleteSelected(); setContextMenu(null); }}>Delete</button>
                </div>
            )}

            {statusPortalTarget && (editMode || pageSettings.showStatusBar !== false) && createPortal(
                <div className="activity-context-strip home-canvas-status-strip">
                    {selectedItem ? (
                        <>
                            <span><b>{selectedItem.name || selectedItem.type}</b></span>
                            <span>Type <b>{selectedItem.type}</b></span>
                            <span>Size <b>{Math.round(selectedItem.width)} × {Math.round(selectedItem.height)}</b></span>
                            <span>Pos <b>{Math.round(selectedItem.x)}, {Math.round(selectedItem.y)}</b></span>
                            <span>Layer <b>{selectedItem.z || 0}</b></span>
                            {selectedItems.length > 1 && <span>Selected <b>{selectedItems.length}</b></span>}
                            {selectedItem.type === CANVAS_ITEM_TYPES.WIDGET && (
                                <span>Media <b>{selectedWidgetMediaCount}</b></span>
                            )}
                        </>
                    ) : (
                        <>
                            <span>Scene <b>{scene?.name || 'Home'}</b></span>
                            <span>Layout <b>{activeBreakpoint}</b></span>
                            <span>Widgets <b>{homeStats.widgets}</b></span>
                            <span>Items <b>{homeStats.items}</b></span>
                            <span>Media <b>{homeStats.media}</b></span>
                            <span>Tags <b>{homeStats.tags}</b></span>
                            <span>Albums <b>{homeStats.albums}</b></span>
                        </>
                    )}
                    {!editMode && (
                        <button
                            type="button"
                            className="home-canvas-status-edit-button"
                            title="Edit Home (Ctrl+Shift+E)"
                            onClick={(event) => {
                                event.stopPropagation();
                                toggleEditMode();
                            }}
                        >
                            <span aria-hidden="true">✦</span>
                            Edit Home
                        </button>
                    )}
                </div>,
                statusPortalTarget,
            )}
        </div>
    );
};
