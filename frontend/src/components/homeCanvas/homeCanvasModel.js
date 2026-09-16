import { createDefaultPresentation } from './presentationEngine.js';

export const HOME_CANVAS_SCHEMA_VERSION = 7;
export const HOME_GRID_SIZE = 16;

export const CANVAS_BREAKPOINTS = Object.freeze({
    desktop: Object.freeze({ id: 'desktop', label: 'Desktop', width: 1600, minHeight: 960 }),
    tablet: Object.freeze({ id: 'tablet', label: 'Tablet', width: 800, minHeight: 900 }),
    mobile: Object.freeze({ id: 'mobile', label: 'Mobile', width: 360, minHeight: 800 }),
});

const RESPONSIVE_BREAKPOINT_IDS = Object.freeze(['tablet', 'mobile']);
const GEOMETRY_KEYS = Object.freeze(['x', 'y', 'width', 'height']);

export const CANVAS_ITEM_TYPES = Object.freeze({
    WIDGET: 'widget',
    TEXT: 'text',
    SHAPE: 'shape',
    CONTAINER: 'container',
    CONNECTOR: 'connector',
    SHORTCUT: 'shortcut',
    INTERACTIVE: 'interactive',
});

export const ANCHOR_POINTS = Object.freeze(['top', 'right', 'bottom', 'left']);

export const SHAPE_KINDS = Object.freeze([
    'rectangle', 'rounded-rectangle', 'square', 'circle', 'line',
    'arrow', 'divider', 'dashed-line', 'highlight-box', 'path',
]);

export const SIZE_PRESETS = Object.freeze([
    { id: 'landscape-s', label: 'Landscape S', width: 320, height: 176 },
    { id: 'landscape-m', label: 'Landscape M', width: 480, height: 272 },
    { id: 'landscape-l', label: 'Landscape L', width: 640, height: 352 },
    { id: 'portrait-s', label: 'Portrait S', width: 176, height: 320 },
    { id: 'portrait-m', label: 'Portrait M', width: 272, height: 480 },
    { id: 'portrait-l', label: 'Portrait L', width: 352, height: 640 },
    { id: 'square-s', label: 'Square S', width: 192, height: 192 },
    { id: 'square-m', label: 'Square M', width: 320, height: 320 },
    { id: 'square-l', label: 'Square L', width: 480, height: 480 },
]);

const DEFAULT_LOCK = Object.freeze({ all: false, position: false, resize: false, content: false });
const DEFAULT_VISIBILITY = Object.freeze({ desktop: true, tablet: true, mobile: true });
const DEFAULT_STYLE = Object.freeze({
    opacity: 1,
    background: 'color-mix(in srgb, var(--ui-surface-raised) 88%, transparent)',
    borderColor: 'var(--ui-stroke)',
    borderWidth: 1,
    radius: 18,
    color: 'var(--ui-text)',
    padding: 0,
    boxShadow: 'none',
    mediaFit: 'cover',
    mediaPosition: 'center',
});
const DEFAULT_TEXT_STYLE = Object.freeze({
    fontFamily: 'inherit',
    fontSize: 13,
    fontWeight: 700,
    color: '#ffffff',
    textAlign: 'left',
});
const DEFAULT_TITLE_CONFIG = Object.freeze({
    visible: true,
    position: 'overlay-bottom',
    visibility: 'always',
    animation: 'none',
    animationDirection: 'ltr',
    slotSize: 34,
    sideSlotSize: 112,
    shadow: '0 2px 10px #000000',
    outlineWidth: 0,
    outlineColor: '#000000',
    backgroundEnabled: false,
    background: 'rgba(0,0,0,.58)',
    paddingX: 6,
    paddingY: 3,
    borderWidth: 0,
    borderColor: 'rgba(255,255,255,.16)',
    radius: 6,
});

const cloneValue = (value) => (
    typeof structuredClone === 'function'
        ? structuredClone(value)
        : JSON.parse(JSON.stringify(value))
);

const itemGeometry = (item) => ({
    x: Number.isFinite(Number(item?.x)) ? Number(item.x) : 0,
    y: Number.isFinite(Number(item?.y)) ? Number(item.y) : 0,
    width: Math.max(8, Number(item?.width) || 320),
    height: Math.max(8, Number(item?.height) || 192),
});

const withoutGeometry = (item) => {
    const next = { ...item };
    GEOMETRY_KEYS.forEach(key => delete next[key]);
    delete next.hiddenByBreakpoint;
    return next;
};

const normalizeLayoutGeometry = (geometry, itemIds) => {
    const result = {};
    if (!geometry || typeof geometry !== 'object' || Array.isArray(geometry)) return result;
    for (const [itemId, value] of Object.entries(geometry)) {
        if (!itemIds.has(itemId) || !value || typeof value !== 'object' || Array.isArray(value)) continue;
        result[itemId] = itemGeometry(value);
    }
    return result;
};

const createGeneratedBreakpointLayout = (scene, breakpoint) => {
    const preset = CANVAS_BREAKPOINTS[breakpoint] || CANVAS_BREAKPOINTS.desktop;
    const baseWidth = Math.max(320, Number(scene?.width) || CANVAS_BREAKPOINTS.desktop.width);
    const targetWidth = breakpoint === 'desktop'
        ? baseWidth
        : Math.min(baseWidth, preset.width);
    const scale = Math.min(1, targetWidth / baseWidth);
    const geometry = {};
    let contentBottom = 0;

    for (const item of (scene?.items || [])) {
        const base = itemGeometry(item);
        const next = {
            x: Math.max(0, Math.round(base.x * scale)),
            y: Math.max(0, Math.round(base.y * scale)),
            width: Math.max(8, Math.round(base.width * scale)),
            height: Math.max(8, Math.round(base.height * scale)),
        };
        geometry[item.id] = next;
        contentBottom = Math.max(contentBottom, next.y + next.height);
    }

    const scaledHeight = Math.round(Math.max(640, Number(scene?.height) || 960) * scale);
    return {
        width: targetWidth,
        height: Math.max(preset.minHeight, scaledHeight, contentBottom + 64),
        geometry,
    };
};

const normalizeBreakpointLayouts = (scene) => {
    const itemIds = new Set((scene?.items || []).map(item => item.id));
    const layouts = {};
    for (const breakpoint of RESPONSIVE_BREAKPOINT_IDS) {
        const raw = scene?.layouts?.[breakpoint];
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        const preset = CANVAS_BREAKPOINTS[breakpoint];
        layouts[breakpoint] = {
            width: Math.max(320, Number(raw.width) || preset.width),
            height: Math.max(480, Number(raw.height) || preset.minHeight),
            geometry: normalizeLayoutGeometry(raw.geometry, itemIds),
        };
    }
    return layouts;
};

const normalizeCanvasTemplate = (template, index = 0) => {
    if (!template || typeof template !== 'object' || Array.isArray(template)) return null;
    const items = (Array.isArray(template.items) ? template.items : [])
        .filter(item => item && Object.values(CANVAS_ITEM_TYPES).includes(item.type))
        .map(item => createCanvasItem(item.type, item));
    if (items.length === 0) return null;
    return {
        id: String(template.id || `template-${index + 1}`),
        name: String(template.name || `Template ${index + 1}`),
        items,
    };
};

export const getCanvasBreakpointForWidth = (width) => {
    const value = Math.max(0, Number(width) || 0);
    if (value <= 600) return 'mobile';
    if (value <= 1100) return 'tablet';
    return 'desktop';
};

export const makeCanvasId = (prefix = 'item') => (
    globalThis.crypto?.randomUUID
        ? `${prefix}-${globalThis.crypto.randomUUID()}`
        : `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
);

export const snapValue = (value, grid = HOME_GRID_SIZE) => {
    if (!Number.isFinite(Number(value))) return 0;
    if (grid <= 1) return Math.round(Number(value));
    return Math.round(Number(value) / grid) * grid;
};

export const getItemGridSize = (item) => (
    item?.type === CANVAS_ITEM_TYPES.SHAPE ? 1 : HOME_GRID_SIZE
);

export function createCanvasItem(type, overrides = {}) {
    const common = {
        id: makeCanvasId(type), type,
        name: type === CANVAS_ITEM_TYPES.WIDGET ? 'Media Widget' : 'Canvas Item',
        x: 64, y: 64, width: 320, height: 192, z: 10, rotation: 0,
        parentId: null, hidden: false,
        visibility: { ...DEFAULT_VISIBILITY },
        lock: { ...DEFAULT_LOCK },
        style: { ...DEFAULT_STYLE },
        textStyle: { ...DEFAULT_TEXT_STYLE },
        customCss: '',
    };

    let specific = {};
    if (type === CANVAS_ITEM_TYPES.WIDGET) {
        specific = {
            title: 'Media Widget',
            titleConfig: { ...DEFAULT_TITLE_CONFIG },
            source: { kind: 'media', mediaIds: [] },
            presentation: createDefaultPresentation(),
            interaction: { click: 'openViewer' },
        };
    } else if (type === CANVAS_ITEM_TYPES.TEXT) {
        specific = {
            name: 'Text', width: 448, height: 96,
            content: 'Edit this text from the inspector.',
            style: { ...DEFAULT_STYLE, background: 'transparent', borderColor: 'transparent', borderWidth: 0, fontSize: 30, fontWeight: 700, textAlign: 'left' },
        };
    } else if (type === CANVAS_ITEM_TYPES.SHAPE) {
        specific = {
            name: 'Shape', width: 224, height: 144, shapeKind: 'rectangle', label: '',
            pathPoints: [], pathClosed: false, pathSmoothing: 0.35,
            style: { ...DEFAULT_STYLE, background: 'color-mix(in srgb, var(--section-home) 10%, transparent)', borderColor: 'color-mix(in srgb, var(--section-home) 72%, var(--ui-stroke))', borderWidth: 2 },
        };
    } else if (type === CANVAS_ITEM_TYPES.CONTAINER) {
        specific = {
            name: 'Section', title: 'Section', width: 640, height: 352, z: 1,
            clip: false, padding: 16,
            style: { ...DEFAULT_STYLE, background: 'color-mix(in srgb, var(--ui-surface-soft) 48%, transparent)', borderColor: 'color-mix(in srgb, var(--section-home) 28%, var(--ui-stroke))', radius: 24 },
        };
    } else if (type === CANVAS_ITEM_TYPES.CONNECTOR) {
        specific = {
            name: 'Connector', width: 8, height: 8, z: 5,
            connector: {
                start: { itemId: null, anchor: 'right', offset: 0.5 },
                end: { itemId: null, anchor: 'left', offset: 0.5 },
                kind: 'arrow',
                routing: 'orthogonal',
                arrow: 'end',
                lineStyle: 'solid',
                sameEdgeSpacing: 48,
                label: '',
                labelStyle: 'gap',
                labelPosition: 0.5,
                labelBackground: 'var(--t-bg-root)',
                labelBorderColor: 'var(--ui-stroke)',
                labelBorderWidth: 1,
                labelRadius: 6,
                labelPaddingX: 6,
                labelPaddingY: 3,
            },
            style: { ...DEFAULT_STYLE, background: 'transparent', borderColor: 'var(--section-home)', borderWidth: 2, radius: 0 },
        };
    } else if (type === CANVAS_ITEM_TYPES.SHORTCUT) {
        specific = {
            name: 'Shortcut', width: 112, height: 112,
            shortcut: {
                targetKind: 'internal',
                target: 'gallery',
                detailType: 'none',
                detailValue: '',
                behavior: 'navigate',
                actionId: 'add-media',
                frameMode: 'tile',
                openInNewWindow: false,
                icon: '↗',
                showLabel: true,
            },
            textStyle: { ...DEFAULT_TEXT_STYLE, fontSize: 11, textAlign: 'center' },
            style: {
                ...DEFAULT_STYLE,
                background: 'color-mix(in srgb, var(--ui-surface-raised) 86%, transparent)',
                radius: 22,
                padding: 10,
                boxShadow: 'var(--ui-shadow-raised)',
            },
        };
    } else if (type === CANVAS_ITEM_TYPES.INTERACTIVE) {
        specific = {
            name: 'Interactive', width: 336, height: 176,
            interactive: {
                mode: 'expand',
                direction: 'right',
                combo: 'quick-actions',
                animation: 'spring',
                title: 'Interactive Space',
                description: 'Click to reveal this space.',
                expandedSize: 1.65,
            },
            textStyle: { ...DEFAULT_TEXT_STYLE, fontSize: 14 },
            style: {
                ...DEFAULT_STYLE,
                background: 'color-mix(in srgb, var(--ui-surface-raised) 90%, transparent)',
                radius: 22,
                padding: 14,
                boxShadow: 'var(--ui-shadow-raised)',
            },
        };
    }

    const result = {
        ...common, ...specific, ...overrides,
        visibility: { ...DEFAULT_VISIBILITY, ...(overrides.visibility || {}) },
        lock: { ...DEFAULT_LOCK, ...(specific.lock || {}), ...(overrides.lock || {}) },
        style: { ...DEFAULT_STYLE, ...(specific.style || {}), ...(overrides.style || {}) },
        textStyle: { ...DEFAULT_TEXT_STYLE, ...(specific.textStyle || {}), ...(overrides.textStyle || {}) },
    };
    result.x = Number.isFinite(Number(result.x)) ? Number(result.x) : 0;
    result.y = Number.isFinite(Number(result.y)) ? Number(result.y) : 0;
    result.width = Math.max(8, Number(result.width) || 320);
    result.height = Math.max(8, Number(result.height) || 192);
    result.z = Number.isFinite(Number(result.z)) ? Number(result.z) : 10;
    result.rotation = Number.isFinite(Number(result.rotation)) ? Number(result.rotation) : 0;
    if (type === CANVAS_ITEM_TYPES.SHAPE) {
        result.pathPoints = (Array.isArray(result.pathPoints) ? result.pathPoints : [])
            .map(point => ({
                x: Math.min(1, Math.max(0, Number(point?.x) || 0)),
                y: Math.min(1, Math.max(0, Number(point?.y) || 0)),
            }));
        if (result.shapeKind === 'path' && result.pathPoints.length === 0) {
            result.pathPoints = [
                { x: 0.08, y: 0.72 },
                { x: 0.5, y: 0.24 },
                { x: 0.92, y: 0.68 },
            ];
        }
        result.pathClosed = Boolean(result.pathClosed);
        result.pathSmoothing = Math.min(1, Math.max(0, Number(result.pathSmoothing) || 0));
    }
    if (type === CANVAS_ITEM_TYPES.WIDGET) {
        const currentTitle = result.titleConfig || {};
        result.titleConfig = {
            ...DEFAULT_TITLE_CONFIG,
            ...currentTitle,
            visible: currentTitle.visible !== false,
            position: ['overlay-bottom', 'overlay-top', 'above', 'below', 'left', 'right'].includes(currentTitle.position)
                ? currentTitle.position
                : 'overlay-bottom',
            visibility: ['always', 'hover', 'animated'].includes(currentTitle.visibility) ? currentTitle.visibility : 'always',
            animation: ['none', 'shimmer', 'pulse', 'float'].includes(currentTitle.animation) ? currentTitle.animation : 'none',
            animationDirection: currentTitle.animationDirection === 'rtl' ? 'rtl' : 'ltr',
            slotSize: Math.max(18, Math.min(160, Number(currentTitle.slotSize) || DEFAULT_TITLE_CONFIG.slotSize)),
            sideSlotSize: Math.max(42, Math.min(320, Number(currentTitle.sideSlotSize) || DEFAULT_TITLE_CONFIG.sideSlotSize)),
            outlineWidth: Math.max(0, Math.min(8, Number(currentTitle.outlineWidth) || 0)),
            paddingX: Math.max(0, Math.min(80, Number(currentTitle.paddingX) || 0)),
            paddingY: Math.max(0, Math.min(80, Number(currentTitle.paddingY) || 0)),
            borderWidth: Math.max(0, Math.min(12, Number(currentTitle.borderWidth) || 0)),
            radius: Math.max(0, Math.min(80, Number(currentTitle.radius) || 0)),
            backgroundEnabled: Boolean(currentTitle.backgroundEnabled),
        };
    }
    if (type === CANVAS_ITEM_TYPES.CONNECTOR) {
        const currentConnector = result.connector || {};
        const legacyArrow = ['none', 'start', 'end', 'both'].includes(currentConnector.arrow) ? currentConnector.arrow : 'end';
        const normalizeOffset = value => Math.min(1, Math.max(0, Number.isFinite(Number(value)) ? Number(value) : 0.5));
        result.connector = {
            ...currentConnector,
            start: {
                itemId: currentConnector.start?.itemId || null,
                anchor: ANCHOR_POINTS.includes(currentConnector.start?.anchor) ? currentConnector.start.anchor : 'right',
                offset: normalizeOffset(currentConnector.start?.offset),
            },
            end: {
                itemId: currentConnector.end?.itemId || null,
                anchor: ANCHOR_POINTS.includes(currentConnector.end?.anchor) ? currentConnector.end.anchor : 'left',
                offset: normalizeOffset(currentConnector.end?.offset),
            },
            kind: ['arrow', 'line'].includes(currentConnector.kind) ? currentConnector.kind : (legacyArrow === 'none' ? 'line' : 'arrow'),
            routing: 'orthogonal',
            arrow: legacyArrow,
            lineStyle: ['solid', 'dashed', 'double'].includes(currentConnector.lineStyle) ? currentConnector.lineStyle : 'solid',
            sameEdgeSpacing: Math.max(0, Math.min(400,
                Number.isFinite(Number(currentConnector.sameEdgeSpacing)) ? Number(currentConnector.sameEdgeSpacing) : 48,
            )),
            label: String(currentConnector.label || ''),
            labelStyle: currentConnector.labelStyle === 'box' ? 'box' : 'gap',
            labelPosition: Math.min(1, Math.max(0, Number(currentConnector.labelPosition) || 0.5)),
            labelBackground: String(currentConnector.labelBackground || 'var(--t-bg-root)'),
            labelBorderColor: String(currentConnector.labelBorderColor || 'var(--ui-stroke)'),
            labelBorderWidth: Math.max(0, Math.min(12, Number(currentConnector.labelBorderWidth) || 0)),
            labelRadius: Math.max(0, Math.min(80, Number(currentConnector.labelRadius) || 0)),
            labelPaddingX: Math.max(0, Math.min(80, Number(currentConnector.labelPaddingX) || 0)),
            labelPaddingY: Math.max(0, Math.min(80, Number(currentConnector.labelPaddingY) || 0)),
        };
    }
    if (type === CANVAS_ITEM_TYPES.SHORTCUT) {
        result.shortcut = {
            targetKind: ['internal', 'url', 'path', 'action'].includes(result.shortcut?.targetKind) ? result.shortcut.targetKind : 'internal',
            target: String(result.shortcut?.target || 'gallery'),
            detailType: ['none', 'album', 'tag', 'character', 'media', 'tool'].includes(result.shortcut?.detailType) ? result.shortcut.detailType : 'none',
            detailValue: String(result.shortcut?.detailValue || ''),
            behavior: ['navigate', 'filter', 'viewer-home', 'viewer-destination', 'profile', 'gallery'].includes(result.shortcut?.behavior) ? result.shortcut.behavior : 'navigate',
            actionId: String(result.shortcut?.actionId || 'add-media'),
            frameMode: result.shortcut?.frameMode === 'bare' ? 'bare' : 'tile',
            openInNewWindow: Boolean(result.shortcut?.openInNewWindow),
            icon: String(result.shortcut?.icon || '↗').slice(0, 12),
            showLabel: result.shortcut?.showLabel !== false,
        };
    }
    if (type === CANVAS_ITEM_TYPES.INTERACTIVE) {
        result.interactive = {
            mode: ['expand', 'modal', 'reveal'].includes(result.interactive?.mode) ? result.interactive.mode : 'expand',
            direction: ['left', 'right', 'up', 'down'].includes(result.interactive?.direction) ? result.interactive.direction : 'right',
            combo: ['quick-actions', 'media-strip', 'mini-dashboard', 'mixed'].includes(result.interactive?.combo) ? result.interactive.combo : 'quick-actions',
            animation: ['spring', 'slide', 'fade', 'none'].includes(result.interactive?.animation) ? result.interactive.animation : 'spring',
            title: String(result.interactive?.title || result.name || 'Interactive Space'),
            description: String(result.interactive?.description || ''),
            expandedSize: Math.min(2.5, Math.max(1.15, Number(result.interactive?.expandedSize) || 1.65)),
        };
    }
    result.customCss = String(result.customCss || '');
    return result;
}

const sectionRules = (section) => {
    if (Array.isArray(section?.rules) && section.rules.length > 0) return section.rules;
    if (section?.type || section?.value) return [{ type: section.type, value: section.value }];
    return [];
};

const legacyTitle = (section, rules) => {
    const title = String(section?.title || '').trim();
    if (title) return title;
    const value = rules[0]?.value;
    if (!value) return 'Media';
    if (rules[0]?.type === 'folder') {
        return String(value).split(/\\|\//).filter(Boolean).pop() || String(value);
    }
    return String(value);
};

function legacySectionsToItems(config = {}) {
    const sections = Array.isArray(config.sections) ? config.sections : [];
    return sections.map((section, index) => {
        const rules = sectionRules(section);
        const speedToMs = { slow: 7000, normal: 5000, fast: 3000 };
        return createCanvasItem(CANVAS_ITEM_TYPES.WIDGET, {
            id: section?.id ? `legacy-${section.id}` : makeCanvasId('legacy-widget'),
            name: legacyTitle(section, rules),
            title: legacyTitle(section, rules),
            x: 64,
            y: 288 + (index * 304),
            width: 768,
            height: 256,
            z: 10 + index,
            source: {
                kind: 'legacyRules',
                rules,
                mediaType: section?.mediaType || 'all',
                limit: Number.isFinite(Number(section?.limit)) ? Math.max(0, Number(section.limit)) : 30,
            },
            presentation: {
                ...createDefaultPresentation(),
                displayMode: 'slideshow',
                transition: 'fade',
                transitions: ['fade'],
                intervalMs: speedToMs[section?.speed] || 5000,
                timing: {
                    mode: 'fixed',
                    fixedMs: speedToMs[section?.speed] || 5000,
                    minMs: 3000,
                    maxMs: 10000,
                    excludedRanges: [],
                },
                autoPlay: true,
            },
        });
    });
}

export function createDefaultCanvasDocument(config = {}) {
    const items = [];
    const welcomeTitle = String(config.welcomeTitle || 'Welcome to Workspace').trim();
    const welcomeSubtitle = String(config.welcomeSubtitle || 'Immerse yourself in your infinite library').trim();

    if (welcomeTitle) {
        items.push(createCanvasItem(CANVAS_ITEM_TYPES.TEXT, {
            id: 'home-welcome-title', name: 'Welcome title',
            x: 64, y: 64, width: 768, height: 80, z: 20,
            content: welcomeTitle,
            style: {
                ...DEFAULT_STYLE, background: 'transparent', borderColor: 'transparent', borderWidth: 0,
                color: 'var(--ui-text)', fontSize: 48, fontWeight: 800, textAlign: 'left',
            },
        }));
    }
    if (welcomeSubtitle) {
        items.push(createCanvasItem(CANVAS_ITEM_TYPES.TEXT, {
            id: 'home-welcome-subtitle', name: 'Welcome subtitle',
            x: 64, y: 152, width: 704, height: 64, z: 20,
            content: welcomeSubtitle,
            style: {
                ...DEFAULT_STYLE, background: 'transparent', borderColor: 'transparent', borderWidth: 0,
                color: 'var(--ui-text-secondary)', fontSize: 20, fontWeight: 400, textAlign: 'left',
            },
        }));
    }

    items.push(...legacySectionsToItems(config));
    const legacyCount = Array.isArray(config.sections) ? config.sections.length : 0;
    return {
        schemaVersion: HOME_CANVAS_SCHEMA_VERSION,
        activeSceneId: 'main',
        templates: [],
        scenes: [{
            id: 'main', name: 'Main Home', width: 1600,
            height: Math.max(960, 640 + legacyCount * 304),
            items,
        }],
    };
}

export function normalizeCanvasDocument(value, legacyConfig = {}) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return createDefaultCanvasDocument(legacyConfig);
    }
    const rawScenes = Array.isArray(value.scenes) ? value.scenes : [];
    if (rawScenes.length === 0) return createDefaultCanvasDocument(legacyConfig);

    const scenes = rawScenes.map((scene, sceneIndex) => ({
        ...scene,
        id: String(scene?.id || `scene-${sceneIndex + 1}`),
        name: String(scene?.name || `Scene ${sceneIndex + 1}`),
        width: Math.max(640, Number(scene?.width) || 1600),
        height: Math.max(640, Number(scene?.height) || 960),
        items: (Array.isArray(scene?.items) ? scene.items : [])
            .filter(item => item && Object.values(CANVAS_ITEM_TYPES).includes(item.type))
            .map(item => createCanvasItem(item.type, item)),
    })).map(scene => ({
        ...scene,
        layouts: normalizeBreakpointLayouts(scene),
    }));

    const activeSceneId = scenes.some(scene => scene.id === value.activeSceneId)
        ? value.activeSceneId
        : scenes[0].id;
    const templates = (Array.isArray(value.templates) ? value.templates : [])
        .map((template, index) => normalizeCanvasTemplate(template, index))
        .filter(Boolean);
    return { ...value, schemaVersion: HOME_CANVAS_SCHEMA_VERSION, activeSceneId, scenes, templates };
}

export const getActiveScene = (document) => {
    const scenes = Array.isArray(document?.scenes) ? document.scenes : [];
    return scenes.find(scene => scene.id === document?.activeSceneId) || scenes[0] || null;
};

export function getSceneForBreakpoint(scene, breakpoint = 'desktop') {
    if (!scene) return null;
    if (breakpoint === 'desktop' || !CANVAS_BREAKPOINTS[breakpoint]) return scene;
    const fallback = createGeneratedBreakpointLayout(scene, breakpoint);
    const stored = scene.layouts?.[breakpoint];
    const layout = stored ? {
        ...fallback,
        ...stored,
        geometry: { ...fallback.geometry, ...(stored.geometry || {}) },
    } : fallback;
    const baseWidth = Math.max(320, Number(scene.width) || CANVAS_BREAKPOINTS.desktop.width);
    const responsiveScale = Math.min(1, Math.max(0.2, Number(layout.width) / baseWidth));
    return {
        ...scene,
        width: layout.width,
        height: layout.height,
        items: (scene.items || []).map(item => ({
            ...item,
            ...(layout.geometry[item.id] || itemGeometry(item)),
            responsiveScale,
            hiddenByBreakpoint: item.visibility?.[breakpoint] === false,
        })),
    };
}

export function getActiveSceneForBreakpoint(document, breakpoint = 'desktop') {
    return getSceneForBreakpoint(getActiveScene(document), breakpoint);
}

export function hasCanvasBreakpointLayout(document, breakpoint = 'desktop') {
    if (breakpoint === 'desktop') return false;
    const scene = getActiveScene(document);
    return Boolean(scene?.layouts?.[breakpoint]);
}

export function resetActiveSceneBreakpointLayout(document, breakpoint = 'desktop') {
    if (breakpoint === 'desktop') return document;
    const scene = getActiveScene(document);
    if (!scene?.layouts?.[breakpoint]) return document;
    const layouts = { ...(scene.layouts || {}) };
    delete layouts[breakpoint];
    return {
        ...document,
        scenes: document.scenes.map(candidate => (
            candidate.id === scene.id ? { ...candidate, layouts } : candidate
        )),
    };
}

export function replaceActiveSceneItems(document, items, breakpoint = 'desktop') {
    const scene = getActiveScene(document);
    if (!scene) return document;
    if (breakpoint !== 'desktop' && CANVAS_BREAKPOINTS[breakpoint]) {
        const effectiveItems = Array.isArray(items) ? items : [];
        const baseById = new Map((scene.items || []).map(item => [item.id, item]));
        const nextBaseItems = effectiveItems.map(item => {
            const base = baseById.get(item.id);
            if (!base) return createCanvasItem(item.type, item);
            return createCanvasItem(item.type, {
                ...withoutGeometry(item),
                ...itemGeometry(base),
            });
        });
        const generated = createGeneratedBreakpointLayout({ ...scene, items: nextBaseItems }, breakpoint);
        const currentLayout = scene.layouts?.[breakpoint] || generated;
        const geometry = Object.fromEntries(effectiveItems.map(item => [item.id, itemGeometry(item)]));
        const layout = {
            width: Math.max(320, Number(currentLayout.width) || generated.width),
            height: Math.max(
                480,
                Number(currentLayout.height) || generated.height,
                ...effectiveItems.map(item => (Number(item.y) || 0) + (Number(item.height) || 0) + 64),
            ),
            geometry,
        };
        return {
            ...document,
            scenes: document.scenes.map(candidate => (
                candidate.id === scene.id
                    ? (() => {
                        const nextScene = { ...candidate, items: nextBaseItems };
                        return {
                            ...nextScene,
                            layouts: { ...normalizeBreakpointLayouts(nextScene), [breakpoint]: layout },
                        };
                    })()
                    : candidate
            )),
        };
    }
    return {
        ...document,
        scenes: document.scenes.map(candidate => (
            candidate.id === scene.id ? { ...candidate, items } : candidate
        )),
    };
}

export function createCanvasScene(document, name = '') {
    const active = getActiveScene(document);
    const index = (Array.isArray(document?.scenes) ? document.scenes.length : 0) + 1;
    const scene = {
        id: makeCanvasId('scene'),
        name: String(name || `Scene ${index}`),
        width: Math.max(640, Number(active?.width) || 1600),
        height: Math.max(640, Number(active?.height) || 960),
        layouts: {},
        items: [],
    };
    return {
        ...document,
        activeSceneId: scene.id,
        scenes: [...(Array.isArray(document?.scenes) ? document.scenes : []), scene],
    };
}

export function setActiveCanvasScene(document, sceneId) {
    if (!(document?.scenes || []).some(scene => scene.id === sceneId)) return document;
    return { ...document, activeSceneId: sceneId };
}

export function renameCanvasScene(document, sceneId, name) {
    const nextName = String(name || '').trim();
    if (!nextName) return document;
    return {
        ...document,
        scenes: (document.scenes || []).map(scene => scene.id === sceneId ? { ...scene, name: nextName } : scene),
    };
}

export function duplicateCanvasScene(document, sceneId = document?.activeSceneId) {
    const source = (document?.scenes || []).find(scene => scene.id === sceneId);
    if (!source) return document;
    const items = cloneCanvasItems(source.items, {
        offset: 0,
        rename: false,
        preserveExternalConnectorEndpoints: false,
    });
    const idMap = new Map(source.items.map((item, index) => [item.id, items[index]?.id]));
    const layouts = Object.fromEntries(Object.entries(source.layouts || {}).map(([breakpoint, layout]) => [
        breakpoint,
        {
            ...cloneValue(layout),
            geometry: Object.fromEntries(Object.entries(layout?.geometry || {})
                .map(([itemId, geometry]) => [idMap.get(itemId), cloneValue(geometry)])
                .filter(([itemId]) => Boolean(itemId))),
        },
    ]));
    const duplicate = {
        ...cloneValue(source),
        id: makeCanvasId('scene'),
        name: `${source.name || 'Scene'} Copy`,
        layouts,
        items,
    };
    return {
        ...document,
        activeSceneId: duplicate.id,
        scenes: [...document.scenes, duplicate],
    };
}

export function removeCanvasScene(document, sceneId = document?.activeSceneId) {
    const scenes = Array.isArray(document?.scenes) ? document.scenes : [];
    if (scenes.length <= 1 || !scenes.some(scene => scene.id === sceneId)) return document;
    const removedIndex = scenes.findIndex(scene => scene.id === sceneId);
    const nextScenes = scenes.filter(scene => scene.id !== sceneId);
    const fallback = nextScenes[Math.min(removedIndex, nextScenes.length - 1)] || nextScenes[0];
    return { ...document, activeSceneId: fallback.id, scenes: nextScenes };
}

export function cloneCanvasItem(item, offset = HOME_GRID_SIZE * 2) {
    const clone = cloneValue(item);
    clone.id = makeCanvasId(item.type);
    clone.name = `${item.name || item.type} Copy`;
    clone.x = Number(item.x || 0) + offset;
    clone.y = Number(item.y || 0) + offset;
    clone.parentId = null;
    clone.z = Number(item.z || 0) + 1;
    return createCanvasItem(clone.type, clone);
}

export function cloneCanvasItems(items, {
    offset = HOME_GRID_SIZE * 2,
    zStart = null,
    rename = true,
    preserveExternalConnectorEndpoints = true,
} = {}) {
    const sourceItems = Array.isArray(items) ? items.filter(Boolean) : [];
    const idMap = new Map();
    const groupMap = new Map();
    const clones = sourceItems.map((item, index) => {
        const clone = cloneValue(item);
        clone.id = makeCanvasId(item.type);
        idMap.set(item.id, clone.id);
        if (rename) clone.name = `${item.name || item.type} Copy`;
        clone.x = Number(item.x || 0) + offset;
        clone.y = Number(item.y || 0) + offset;
        if (zStart !== null && zStart !== undefined && Number.isFinite(Number(zStart))) {
            clone.z = Number(zStart) + index;
        }
        if (item.groupId) {
            if (!groupMap.has(item.groupId)) groupMap.set(item.groupId, makeGroupId());
            clone.groupId = groupMap.get(item.groupId);
        }
        return clone;
    });

    sourceItems.forEach((item, index) => {
        const clone = clones[index];
        clone.parentId = item.parentId && idMap.has(item.parentId)
            ? idMap.get(item.parentId)
            : null;
        if (item.type === CANVAS_ITEM_TYPES.CONNECTOR) {
            const remapEndpoint = (endpoint = {}) => ({
                ...endpoint,
                itemId: idMap.get(endpoint.itemId)
                    || (preserveExternalConnectorEndpoints ? endpoint.itemId || null : null),
            });
            clone.connector = {
                ...item.connector,
                start: remapEndpoint(item.connector?.start),
                end: remapEndpoint(item.connector?.end),
            };
        }
    });

    return clones.map(item => createCanvasItem(item.type, item));
}

export function createCanvasTemplate(items, name = '') {
    const sourceItems = Array.isArray(items) ? items.filter(Boolean) : [];
    if (sourceItems.length === 0) return null;
    const clones = cloneCanvasItems(sourceItems, {
        offset: 0,
        rename: false,
        preserveExternalConnectorEndpoints: false,
    });
    const positioned = clones.filter(item => item.type !== CANVAS_ITEM_TYPES.CONNECTOR);
    const minX = positioned.length > 0 ? Math.min(...positioned.map(item => Number(item.x) || 0)) : 0;
    const minY = positioned.length > 0 ? Math.min(...positioned.map(item => Number(item.y) || 0)) : 0;
    const normalizedItems = clones.map(item => createCanvasItem(item.type, {
        ...item,
        x: Math.max(0, (Number(item.x) || 0) - minX),
        y: Math.max(0, (Number(item.y) || 0) - minY),
    }));
    return {
        id: makeCanvasId('template'),
        name: String(name || 'Custom Template').trim() || 'Custom Template',
        items: normalizedItems,
    };
}

export function instantiateCanvasTemplate(template, x = 64, y = 64, zStart = null) {
    const normalized = normalizeCanvasTemplate(template);
    if (!normalized) return [];
    return cloneCanvasItems(normalized.items, {
        offset: 0,
        zStart,
        rename: false,
        preserveExternalConnectorEndpoints: false,
    }).map(item => createCanvasItem(item.type, {
        ...item,
        x: (Number(item.x) || 0) + (Number(x) || 0),
        y: (Number(item.y) || 0) + (Number(y) || 0),
    }));
}

export const makeGroupId = () => makeCanvasId('group');

export function getGroupMemberIds(items, itemId) {
    const item = (Array.isArray(items) ? items : []).find(candidate => candidate.id === itemId);
    if (!item?.groupId) return new Set(item ? [item.id] : []);
    return new Set(items.filter(candidate => candidate.groupId === item.groupId).map(candidate => candidate.id));
}

const normalizeFsPath = (value = '') => String(value)
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase();

const isPathInsideFolder = (filePath, folderPath) => {
    const file = normalizeFsPath(filePath);
    const folder = normalizeFsPath(folderPath);
    return Boolean(folder) && (file === folder || file.startsWith(`${folder}/`));
};

const parseList = (value) => {
    if (Array.isArray(value)) return value;
    if (typeof value !== 'string' || !value.trim()) return [];
    try {
        const parsed = JSON.parse(value);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
};

const legacyRuleMatches = (media, rule) => {
    if (!rule?.type || !rule?.value) return true;
    const expected = String(rule.value).toLowerCase();
    if (rule.type === 'folder') return isPathInsideFolder(media.file_path, rule.value);
    if (rule.type === 'album') return String(media.album || '').toLowerCase() === expected;
    if (rule.type === 'tag') {
        return parseList(media.tags).some(value => String(value).toLowerCase() === expected);
    }
    if (rule.type === 'character') {
        return parseList(media.characters).some(value => String(value).toLowerCase() === expected);
    }
    return false;
};

const normalizedValues = (value) => parseList(value).map(item => String(item).trim()).filter(Boolean);

const smartFieldValues = (media, field) => {
    if (field === 'tag') return normalizedValues(media.tags);
    if (field === 'character') return normalizedValues(media.characters);
    if (field === 'album') return media.album ? [String(media.album)] : [];
    if (field === 'folder') return media.file_path ? [String(media.file_path)] : [];
    if (field === 'fileType') return media.file_type ? [String(media.file_type)] : [];
    if (field === 'favorite') return [media.is_favorite ? 'true' : 'false'];
    if (field === 'mediaId') return media.id === undefined ? [] : [String(media.id)];
    return [];
};

const smartConditionMatches = (media, node) => {
    const values = smartFieldValues(media, node.field);
    const expected = String(node.value ?? '').trim().toLowerCase();
    if (!expected && node.field !== 'favorite') return false;
    const operation = node.operation || 'equals';
    const matches = values.some(raw => {
        const value = String(raw).toLowerCase();
        if (node.field === 'folder') return operation === 'contains'
            ? value.includes(expected)
            : isPathInsideFolder(value, expected);
        if (operation === 'contains') return value.includes(expected);
        if (operation === 'startsWith') return value.startsWith(expected);
        return value === expected;
    });
    return node.negate ? !matches : matches;
};

export function evaluateSmartSourceExpression(expression, media) {
    if (!expression || typeof expression !== 'object') return true;
    if (expression.type === 'condition') return smartConditionMatches(media, expression);
    const children = Array.isArray(expression.children) ? expression.children.filter(Boolean) : [];
    if (children.length === 0) return true;
    const operator = expression.operator === 'OR' ? 'OR' : 'AND';
    const result = operator === 'OR'
        ? children.some(child => evaluateSmartSourceExpression(child, media))
        : children.every(child => evaluateSmartSourceExpression(child, media));
    return expression.negate ? !result : result;
}

const SOURCE_RESOLVERS = Object.freeze({
    media: (source, mediaList) => {
        const byId = new Map(mediaList.map(media => [Number(media.id), media]));
        return (Array.isArray(source?.mediaIds) ? source.mediaIds : [])
            .map(id => byId.get(Number(id)))
            .filter(Boolean);
    },
    legacyRules: (source, mediaList) => {
        const rules = Array.isArray(source?.rules)
            ? source.rules.filter(rule => rule?.type && rule?.value)
            : [];
        if (rules.length === 0) return [];
        const filtered = mediaList.filter(media => {
            if (source.mediaType === 'images' && media.file_type !== 'image') return false;
            if (source.mediaType === 'videos' && media.file_type !== 'video') return false;
            return rules.every(rule => legacyRuleMatches(media, rule));
        });
        const limit = Number(source?.limit);
        return Number.isFinite(limit) && limit > 0 ? filtered.slice(0, limit) : filtered;
    },
    smart: (source, mediaList) => {
        const filtered = mediaList.filter(media => evaluateSmartSourceExpression(source.expression, media));
        const limit = Number(source?.limit);
        return Number.isFinite(limit) && limit > 0 ? filtered.slice(0, limit) : filtered;
    },
});

export function resolveWidgetMedia(item, mediaList = []) {
    const available = (Array.isArray(mediaList) ? mediaList : [])
        .filter(media => media && !media.is_hidden && media.source_available !== false);
    const source = item?.source || { kind: 'media', mediaIds: [] };
    const resolver = SOURCE_RESOLVERS[source.kind];
    return resolver ? resolver(source, available) : [];
}

export function collectEntityValues(mediaList = [], entityType = 'tag') {
    const values = new Map();
    for (const media of mediaList) {
        for (const raw of smartFieldValues(media, entityType)) {
            const label = String(raw).trim();
            if (!label) continue;
            const key = label.toLowerCase();
            const current = values.get(key) || { label, count: 0 };
            current.count += 1;
            values.set(key, current);
        }
    }
    return [...values.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

export function anchorPointForItem(item, anchor = 'right', offset = 0.5) {
    if (!item) return null;
    const left = Number(item.x) || 0;
    const top = Number(item.y) || 0;
    const width = Math.max(1, Number(item.width) || 1);
    const height = Math.max(1, Number(item.height) || 1);
    const ratio = Math.min(1, Math.max(0, Number.isFinite(Number(offset)) ? Number(offset) : 0.5));
    if (anchor === 'top') return { x: left + width * ratio, y: top };
    if (anchor === 'bottom') return { x: left + width * ratio, y: top + height };
    if (anchor === 'left') return { x: left, y: top + height * ratio };
    return { x: left + width, y: top + height * ratio };
}

const CONNECTOR_ROUTE_CLEARANCE = HOME_GRID_SIZE;
const CONNECTOR_ROUTE_BEND_PENALTY = HOME_GRID_SIZE;
const CONNECTOR_ROUTE_EPSILON = 0.001;

const connectorAnchorVector = (anchor) => {
    if (anchor === 'top') return { x: 0, y: -1 };
    if (anchor === 'bottom') return { x: 0, y: 1 };
    if (anchor === 'left') return { x: -1, y: 0 };
    return { x: 1, y: 0 };
};

const moveConnectorPoint = (point, anchor, distance) => {
    const vector = connectorAnchorVector(anchor);
    return {
        x: point.x + (vector.x * distance),
        y: point.y + (vector.y * distance),
    };
};

const connectorRectForItem = (item, padding = 0) => {
    const left = Number(item?.x) || 0;
    const top = Number(item?.y) || 0;
    const width = Math.max(1, Number(item?.width) || 1);
    const height = Math.max(1, Number(item?.height) || 1);
    return {
        itemId: item?.id,
        left: left - padding,
        top: top - padding,
        right: left + width + padding,
        bottom: top + height + padding,
    };
};

const pointInsideConnectorRect = (point, rect) => (
    point.x > rect.left + CONNECTOR_ROUTE_EPSILON
    && point.x < rect.right - CONNECTOR_ROUTE_EPSILON
    && point.y > rect.top + CONNECTOR_ROUTE_EPSILON
    && point.y < rect.bottom - CONNECTOR_ROUTE_EPSILON
);

const connectorRangesOverlap = (a1, a2, b1, b2) => (
    Math.max(Math.min(a1, a2), Math.min(b1, b2))
    < Math.min(Math.max(a1, a2), Math.max(b1, b2)) - CONNECTOR_ROUTE_EPSILON
);

const connectorSegmentHitsRect = (a, b, rect) => {
    if (Math.abs(a.x - b.x) <= CONNECTOR_ROUTE_EPSILON) {
        if (a.x <= rect.left + CONNECTOR_ROUTE_EPSILON || a.x >= rect.right - CONNECTOR_ROUTE_EPSILON) return false;
        return connectorRangesOverlap(a.y, b.y, rect.top, rect.bottom);
    }
    if (Math.abs(a.y - b.y) <= CONNECTOR_ROUTE_EPSILON) {
        if (a.y <= rect.top + CONNECTOR_ROUTE_EPSILON || a.y >= rect.bottom - CONNECTOR_ROUTE_EPSILON) return false;
        return connectorRangesOverlap(a.x, b.x, rect.left, rect.right);
    }
    return true;
};

const connectorSegmentIsClear = (a, b, rects) => (
    !rects.some(rect => connectorSegmentHitsRect(a, b, rect))
);

const connectorPathIsClear = (points, rects) => {
    for (let index = 1; index < points.length; index += 1) {
        if (!connectorSegmentIsClear(points[index - 1], points[index], rects)) return false;
    }
    return true;
};

const connectorAncestorIds = (items, endpointIds) => {
    const byId = new Map(items.map(item => [item?.id, item]));
    const ancestors = new Set();
    for (const endpointId of endpointIds) {
        let current = byId.get(endpointId);
        const visited = new Set();
        while (current?.parentId && !visited.has(current.parentId)) {
            visited.add(current.parentId);
            ancestors.add(current.parentId);
            current = byId.get(current.parentId);
        }
    }
    return ancestors;
};

const connectorObstacleRects = (items, connection, {
    endpointPadding = 0,
    obstaclePadding = CONNECTOR_ROUTE_CLEARANCE,
} = {}) => {
    const endpointIds = new Set([connection.start?.itemId, connection.end?.itemId].filter(Boolean));
    const ancestorIds = connectorAncestorIds(items, endpointIds);
    return items
        .filter(item => (
            item
            && item.type !== CANVAS_ITEM_TYPES.CONNECTOR
            && !ancestorIds.has(item.id)
            && (endpointIds.has(item.id) || (!item.hidden && !item.hiddenByBreakpoint))
        ))
        .map(item => connectorRectForItem(item, endpointIds.has(item.id) ? endpointPadding : obstaclePadding));
};

const compactConnectorRoute = (points) => {
    const compact = [];
    for (const point of points) {
        const previous = compact.at(-1);
        if (previous && previous.x === point.x && previous.y === point.y) continue;
        compact.push(point);
        while (compact.length >= 3) {
            const a = compact[compact.length - 3];
            const b = compact[compact.length - 2];
            const c = compact[compact.length - 1];
            const sameX = a.x === b.x && b.x === c.x;
            const sameY = a.y === b.y && b.y === c.y;
            if (!sameX && !sameY) break;
            compact.splice(compact.length - 2, 1);
        }
    }
    return compact;
};

const routeConnectorAroundObstacles = (start, end, rects) => {
    const xs = new Set([start.x, end.x]);
    const ys = new Set([start.y, end.y]);
    for (const rect of rects) {
        xs.add(rect.left);
        xs.add(rect.right);
        ys.add(rect.top);
        ys.add(rect.bottom);
    }

    const xValues = [...xs].sort((a, b) => a - b);
    const yValues = [...ys].sort((a, b) => a - b);
    const nodes = [];
    const indexByKey = new Map();
    const keyFor = (x, y) => `${x}|${y}`;

    for (const x of xValues) {
        for (const y of yValues) {
            const point = { x, y };
            if (rects.some(rect => pointInsideConnectorRect(point, rect))) continue;
            const index = nodes.length;
            nodes.push(point);
            indexByKey.set(keyFor(x, y), index);
        }
    }

    const startIndex = indexByKey.get(keyFor(start.x, start.y));
    const endIndex = indexByKey.get(keyFor(end.x, end.y));
    if (startIndex == null || endIndex == null) return null;

    const edges = Array.from({ length: nodes.length }, () => []);
    const connectVisibleNeighbors = (groups, coordinate, direction) => {
        for (const indexes of groups.values()) {
            indexes.sort((a, b) => nodes[a][coordinate] - nodes[b][coordinate]);
            for (let index = 1; index < indexes.length; index += 1) {
                const from = indexes[index - 1];
                const to = indexes[index];
                const a = nodes[from];
                const b = nodes[to];
                if (!connectorSegmentIsClear(a, b, rects)) continue;
                const distance = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
                edges[from].push({ to, distance, direction });
                edges[to].push({ to: from, distance, direction });
            }
        }
    };

    const byX = new Map();
    const byY = new Map();
    nodes.forEach((point, index) => {
        const xGroup = byX.get(point.x) || [];
        xGroup.push(index);
        byX.set(point.x, xGroup);
        const yGroup = byY.get(point.y) || [];
        yGroup.push(index);
        byY.set(point.y, yGroup);
    });
    connectVisibleNeighbors(byX, 'y', 'V');
    connectVisibleNeighbors(byY, 'x', 'H');

    const heap = [];
    const pushHeap = (entry) => {
        heap.push(entry);
        let index = heap.length - 1;
        while (index > 0) {
            const parent = Math.floor((index - 1) / 2);
            if (heap[parent].cost <= heap[index].cost) break;
            [heap[parent], heap[index]] = [heap[index], heap[parent]];
            index = parent;
        }
    };
    const popHeap = () => {
        if (heap.length === 0) return null;
        const root = heap[0];
        const last = heap.pop();
        if (heap.length > 0) {
            heap[0] = last;
            let index = 0;
            while (true) {
                const left = (index * 2) + 1;
                const right = left + 1;
                let smallest = index;
                if (left < heap.length && heap[left].cost < heap[smallest].cost) smallest = left;
                if (right < heap.length && heap[right].cost < heap[smallest].cost) smallest = right;
                if (smallest === index) break;
                [heap[index], heap[smallest]] = [heap[smallest], heap[index]];
                index = smallest;
            }
        }
        return root;
    };

    const distanceByState = new Map();
    const previousByState = new Map();
    const stateKey = (nodeIndex, direction) => `${nodeIndex}:${direction}`;
    const initialState = stateKey(startIndex, 'N');
    distanceByState.set(initialState, 0);
    pushHeap({ nodeIndex: startIndex, direction: 'N', cost: 0, key: initialState });
    let finalState = null;

    while (heap.length > 0) {
        const current = popHeap();
        if (!current || current.cost !== distanceByState.get(current.key)) continue;
        if (current.nodeIndex === endIndex) {
            finalState = current.key;
            break;
        }
        for (const edge of edges[current.nodeIndex]) {
            const bendCost = current.direction !== 'N' && current.direction !== edge.direction
                ? CONNECTOR_ROUTE_BEND_PENALTY
                : 0;
            const nextCost = current.cost + edge.distance + bendCost;
            const nextKey = stateKey(edge.to, edge.direction);
            if (nextCost >= (distanceByState.get(nextKey) ?? Number.POSITIVE_INFINITY)) continue;
            distanceByState.set(nextKey, nextCost);
            previousByState.set(nextKey, current.key);
            pushHeap({ nodeIndex: edge.to, direction: edge.direction, cost: nextCost, key: nextKey });
        }
    }

    if (!finalState) return null;
    const route = [];
    let cursor = finalState;
    while (cursor) {
        const [nodeIndex] = cursor.split(':');
        route.push(nodes[Number(nodeIndex)]);
        cursor = previousByState.get(cursor) || null;
    }
    route.reverse();
    return compactConnectorRoute(route);
};

export function resolveConnectorGeometry(connectorItem, items = []) {
    const connection = connectorItem?.connector || {};
    const startItem = items.find(item => item.id === connection.start?.itemId);
    const endItem = items.find(item => item.id === connection.end?.itemId);
    const start = anchorPointForItem(startItem, connection.start?.anchor || 'right', connection.start?.offset ?? 0.5);
    const end = anchorPointForItem(endItem, connection.end?.anchor || 'left', connection.end?.offset ?? 0.5);
    if (!start || !end) return null;
    const startAnchor = connection.start?.anchor || 'right';
    const endAnchor = connection.end?.anchor || 'left';
    const startHorizontal = startAnchor === 'left' || startAnchor === 'right';
    const endHorizontal = endAnchor === 'left' || endAnchor === 'right';
    const sameEdgeSpacing = Math.max(0, Math.min(400,
        Number.isFinite(Number(connection.sameEdgeSpacing)) ? Number(connection.sameEdgeSpacing) : 48,
    ));
    let points;

    if (startAnchor === endAnchor && startAnchor === 'right') {
        const outsideX = Math.max(start.x, end.x) + sameEdgeSpacing;
        points = [start, { x: outsideX, y: start.y }, { x: outsideX, y: end.y }, end];
    } else if (startAnchor === endAnchor && startAnchor === 'left') {
        const outsideX = Math.min(start.x, end.x) - sameEdgeSpacing;
        points = [start, { x: outsideX, y: start.y }, { x: outsideX, y: end.y }, end];
    } else if (startAnchor === endAnchor && startAnchor === 'top') {
        const outsideY = Math.min(start.y, end.y) - sameEdgeSpacing;
        points = [start, { x: start.x, y: outsideY }, { x: end.x, y: outsideY }, end];
    } else if (startAnchor === endAnchor && startAnchor === 'bottom') {
        const outsideY = Math.max(start.y, end.y) + sameEdgeSpacing;
        points = [start, { x: start.x, y: outsideY }, { x: end.x, y: outsideY }, end];
    } else if (startHorizontal && endHorizontal) {
        const middleX = snapValue((start.x + end.x) / 2, HOME_GRID_SIZE);
        points = [start, { x: middleX, y: start.y }, { x: middleX, y: end.y }, end];
    } else if (!startHorizontal && !endHorizontal) {
        const middleY = snapValue((start.y + end.y) / 2, HOME_GRID_SIZE);
        points = [start, { x: start.x, y: middleY }, { x: end.x, y: middleY }, end];
    } else if (startHorizontal) {
        points = [start, { x: end.x, y: start.y }, end];
    } else {
        points = [start, { x: start.x, y: end.y }, end];
    }

    const validationRects = connectorObstacleRects(items, connection, {
        endpointPadding: 0,
        obstaclePadding: CONNECTOR_ROUTE_CLEARANCE,
    });
    if (!connectorPathIsClear(points, validationRects)) {
        const endpointClearance = startAnchor === endAnchor ? sameEdgeSpacing : CONNECTOR_ROUTE_CLEARANCE;
        const startExit = moveConnectorPoint(start, startAnchor, endpointClearance);
        const endExit = moveConnectorPoint(end, endAnchor, endpointClearance);
        const routingRects = connectorObstacleRects(items, connection, {
            endpointPadding: endpointClearance,
            obstaclePadding: CONNECTOR_ROUTE_CLEARANCE,
        });
        const routed = routeConnectorAroundObstacles(startExit, endExit, routingRects);
        if (routed) points = compactConnectorRoute([start, ...routed, end]);
    }

    const compactPoints = points.filter((point, index) => (
        index === 0 || point.x !== points[index - 1].x || point.y !== points[index - 1].y
    ));
    const minX = Math.min(...compactPoints.map(point => point.x));
    const minY = Math.min(...compactPoints.map(point => point.y));
    const maxX = Math.max(...compactPoints.map(point => point.x));
    const maxY = Math.max(...compactPoints.map(point => point.y));
    const padding = Math.max(14, (Math.max(1, Number(connectorItem?.style?.borderWidth) || 2) * 5));
    const x = minX - padding;
    const y = minY - padding;
    return {
        x,
        y,
        width: Math.max(1, maxX - minX) + (padding * 2),
        height: Math.max(1, maxY - minY) + (padding * 2),
        x1: start.x - x,
        y1: start.y - y,
        x2: end.x - x,
        y2: end.y - y,
        points: compactPoints.map(point => ({ x: point.x - x, y: point.y - y })),
    };
}

const alignmentCoordinates = (item) => ({
    x: [item.x, item.x + item.width / 2, item.x + item.width],
    y: [item.y, item.y + item.height / 2, item.y + item.height],
});

export function applySmartGuideSnap(movingItem, items = [], ignoredIds = new Set(), threshold = 7) {
    if (!movingItem) return { x: 0, y: 0, guides: { vertical: [], horizontal: [] } };
    const moving = alignmentCoordinates(movingItem);
    let bestX = null;
    let bestY = null;

    for (const candidate of items) {
        if (!candidate || candidate.hidden || candidate.hiddenByBreakpoint || candidate.type === CANVAS_ITEM_TYPES.CONNECTOR || ignoredIds.has(candidate.id)) continue;
        const target = alignmentCoordinates(candidate);
        for (const sourceCoord of moving.x) {
            for (const targetCoord of target.x) {
                const delta = targetCoord - sourceCoord;
                if (Math.abs(delta) <= threshold && (!bestX || Math.abs(delta) < Math.abs(bestX.delta))) {
                    bestX = { delta, coord: targetCoord };
                }
            }
        }
        for (const sourceCoord of moving.y) {
            for (const targetCoord of target.y) {
                const delta = targetCoord - sourceCoord;
                if (Math.abs(delta) <= threshold && (!bestY || Math.abs(delta) < Math.abs(bestY.delta))) {
                    bestY = { delta, coord: targetCoord };
                }
            }
        }
    }

    return {
        x: movingItem.x + (bestX?.delta || 0),
        y: movingItem.y + (bestY?.delta || 0),
        guides: {
            vertical: bestX ? [bestX.coord] : [],
            horizontal: bestY ? [bestY.coord] : [],
        },
    };
}

export function collectDescendantIds(items, parentId) {
    const descendants = new Set();
    let changed = true;
    while (changed) {
        changed = false;
        for (const item of items) {
            if (!item.parentId || descendants.has(item.id)) continue;
            if (item.parentId === parentId || descendants.has(item.parentId)) {
                descendants.add(item.id);
                changed = true;
            }
        }
    }
    return descendants;
}

export function findContainingContainer(items, movingItem) {
    if (!movingItem) return null;
    const descendants = movingItem.type === CANVAS_ITEM_TYPES.CONTAINER
        ? collectDescendantIds(items, movingItem.id)
        : new Set();
    const centerX = movingItem.x + (movingItem.width / 2);
    const centerY = movingItem.y + (movingItem.height / 2);
    return items
        .filter(candidate => (
            candidate.type === CANVAS_ITEM_TYPES.CONTAINER
            && candidate.id !== movingItem.id
            && !candidate.hidden
            && !candidate.hiddenByBreakpoint
            && !descendants.has(candidate.id)
            && centerX >= candidate.x
            && centerX <= candidate.x + candidate.width
            && centerY >= candidate.y
            && centerY <= candidate.y + candidate.height
        ))
        .sort((a, b) => (a.width * a.height) - (b.width * b.height) || b.z - a.z)[0] || null;
}
