import assert from 'node:assert/strict';
import {
    CANVAS_BREAKPOINTS,
    CANVAS_ITEM_TYPES,
    HOME_CANVAS_SCHEMA_VERSION,
    applySmartGuideSnap,
    cloneCanvasItems,
    collectDescendantIds,
    createCanvasItem,
    createCanvasScene,
    createCanvasTemplate,
    createDefaultCanvasDocument,
    duplicateCanvasScene,
    evaluateSmartSourceExpression,
    findContainingContainer,
    getActiveScene,
    getActiveSceneForBreakpoint,
    getCanvasBreakpointForWidth,
    getGroupMemberIds,
    getItemGridSize,
    hasCanvasBreakpointLayout,
    instantiateCanvasTemplate,
    normalizeCanvasDocument,
    removeCanvasScene,
    renameCanvasScene,
    replaceActiveSceneItems,
    resetActiveSceneBreakpointLayout,
    resolveConnectorGeometry,
    resolveWidgetMedia,
    setActiveCanvasScene,
    snapValue,
} from '../src/components/homeCanvas/homeCanvasModel.js';
import {
    buildTransitionMotion,
    getDirectionForStep,
    getNextIntervalMs,
    getNextMediaIndex,
    getTransitionForStep,
    normalizePresentation,
    usesShaderTransition,
} from '../src/components/homeCanvas/presentationEngine.js';

const migrated = createDefaultCanvasDocument({
    welcomeTitle: 'Home',
    welcomeSubtitle: 'Library',
    sections: [{ id: 'legacy', type: 'tag', value: 'Blue', mediaType: 'images', limit: 2 }],
});
const migratedWidget = migrated.scenes[0].items.find(item => item.type === CANVAS_ITEM_TYPES.WIDGET);
assert.equal(migratedWidget.source.kind, 'legacyRules');
assert.equal(migratedWidget.source.rules[0].type, 'tag');

const media = [
    { id: 1, file_type: 'image', tags: '["Blue"]', source_available: true },
    { id: 2, file_type: 'image', tags: '["Blue"]', is_hidden: true, source_available: true },
    { id: 3, file_type: 'video', tags: '["Blue"]', source_available: true },
];
assert.deepEqual(resolveWidgetMedia(migratedWidget, media).map(item => item.id), [1]);

const direct = createCanvasItem(CANVAS_ITEM_TYPES.WIDGET, { source: { kind: 'media', mediaIds: [3, 1] } });
assert.deepEqual(resolveWidgetMedia(direct, media).map(item => item.id), [3, 1]);
assert.equal(direct.titleConfig.visible, true);
assert.equal(direct.titleConfig.position, 'overlay-bottom');

const seededPath = createCanvasItem(CANVAS_ITEM_TYPES.SHAPE, { shapeKind: 'path', pathPoints: [] });
assert.equal(seededPath.pathPoints.length, 3);

assert.equal(snapValue(23, 16), 16);
assert.equal(getItemGridSize(createCanvasItem(CANVAS_ITEM_TYPES.WIDGET)), 16);
assert.equal(getItemGridSize(createCanvasItem(CANVAS_ITEM_TYPES.SHAPE)), 1);

const frame = createCanvasItem(CANVAS_ITEM_TYPES.CONTAINER, { id: 'frame', x: 0, y: 0, width: 400, height: 400 });
const child = createCanvasItem(CANVAS_ITEM_TYPES.WIDGET, { id: 'child', parentId: 'frame', x: 40, y: 40 });
const grandchild = createCanvasItem(CANVAS_ITEM_TYPES.TEXT, { id: 'grandchild', parentId: 'child', x: 60, y: 60 });
const moving = createCanvasItem(CANVAS_ITEM_TYPES.WIDGET, { id: 'moving', x: 120, y: 120, width: 80, height: 80 });
const items = [frame, child, grandchild, moving];
assert.deepEqual([...collectDescendantIds(items, 'frame')].sort(), ['child', 'grandchild']);
assert.equal(findContainingContainer(items, moving)?.id, 'frame');

const smartExpression = {
    type: 'group',
    operator: 'OR',
    children: [
        { type: 'condition', field: 'tag', operation: 'equals', value: 'Blue' },
        {
            type: 'group',
            operator: 'AND',
            children: [
                { type: 'condition', field: 'fileType', operation: 'equals', value: 'video' },
                { type: 'condition', field: 'favorite', operation: 'equals', value: 'true' },
            ],
        },
    ],
};
assert.equal(evaluateSmartSourceExpression(smartExpression, media[0]), true);
assert.equal(evaluateSmartSourceExpression({ type: 'condition', field: 'tag', operation: 'equals', value: 'Blue', negate: true }, media[0]), false);

const smartWidget = createCanvasItem(CANVAS_ITEM_TYPES.WIDGET, { source: { kind: 'smart', expression: smartExpression } });
const smartMedia = [
    ...media,
    { id: 4, file_type: 'video', tags: '[]', is_favorite: 1, source_available: true },
];
assert.deepEqual(resolveWidgetMedia(smartWidget, smartMedia).map(item => item.id), [1, 3, 4]);

const groupedA = createCanvasItem(CANVAS_ITEM_TYPES.TEXT, { id: 'ga', groupId: 'group-a' });
const groupedB = createCanvasItem(CANVAS_ITEM_TYPES.TEXT, { id: 'gb', groupId: 'group-a' });
assert.deepEqual([...getGroupMemberIds([groupedA, groupedB], 'ga')].sort(), ['ga', 'gb']);

const pathShape = createCanvasItem(CANVAS_ITEM_TYPES.SHAPE, {
    id: 'path-shape',
    shapeKind: 'path',
    pathPoints: [{ x: -0.2, y: 0.25 }, { x: 0.5, y: 0.75 }, { x: 1.4, y: 1.2 }],
    pathClosed: true,
    pathSmoothing: 0.7,
});
const normalizedV4 = normalizeCanvasDocument({
    schemaVersion: 3,
    activeSceneId: 'path-scene',
    scenes: [{ id: 'path-scene', name: 'Path', width: 900, height: 700, items: [pathShape] }],
});
assert.equal(normalizedV4.schemaVersion, HOME_CANVAS_SCHEMA_VERSION);
assert.equal(normalizedV4.scenes[0].items[0].shapeKind, 'path');
assert.deepEqual(normalizedV4.scenes[0].items[0].pathPoints, [
    { x: 0, y: 0.25 },
    { x: 0.5, y: 0.75 },
    { x: 1, y: 1 },
]);
assert.equal(normalizedV4.scenes[0].items[0].pathClosed, true);
assert.equal(normalizedV4.scenes[0].items[0].pathSmoothing, 0.7);

assert.equal(HOME_CANVAS_SCHEMA_VERSION, 7);
assert.equal(CANVAS_BREAKPOINTS.tablet.width, 800);
assert.equal(CANVAS_BREAKPOINTS.mobile.width, 360);
assert.equal(getCanvasBreakpointForWidth(1400), 'desktop');
assert.equal(getCanvasBreakpointForWidth(900), 'tablet');
assert.equal(getCanvasBreakpointForWidth(430), 'mobile');

let responsiveDocument = normalizeCanvasDocument({
    schemaVersion: 4,
    activeSceneId: 'responsive-scene',
    scenes: [{
        id: 'responsive-scene',
        name: 'Responsive',
        width: 1600,
        height: 960,
        items: [
            createCanvasItem(CANVAS_ITEM_TYPES.WIDGET, { id: 'responsive-widget', x: 160, y: 96, width: 640, height: 320 }),
        ],
    }],
});
const generatedMobile = getActiveSceneForBreakpoint(responsiveDocument, 'mobile');
assert.equal(generatedMobile.width, 360);
assert.equal(generatedMobile.items[0].x, 36);
assert.equal(generatedMobile.items[0].width, 144);
assert.equal(hasCanvasBreakpointLayout(responsiveDocument, 'mobile'), false);

responsiveDocument = replaceActiveSceneItems(responsiveDocument, [
    { ...generatedMobile.items[0], x: 24, y: 120, width: 300, height: 220, title: 'Shared title' },
], 'mobile');
assert.equal(hasCanvasBreakpointLayout(responsiveDocument, 'mobile'), true);
assert.equal(getActiveScene(responsiveDocument).items[0].x, 160);
assert.equal(getActiveScene(responsiveDocument).items[0].width, 640);
assert.equal(getActiveScene(responsiveDocument).items[0].title, 'Shared title');
assert.equal(getActiveSceneForBreakpoint(responsiveDocument, 'mobile').items[0].x, 24);
assert.equal(getActiveSceneForBreakpoint(responsiveDocument, 'mobile').items[0].width, 300);

responsiveDocument = resetActiveSceneBreakpointLayout(responsiveDocument, 'mobile');
assert.equal(hasCanvasBreakpointLayout(responsiveDocument, 'mobile'), false);
assert.equal(getActiveSceneForBreakpoint(responsiveDocument, 'mobile').items[0].x, 36);

let visibilityDocument = normalizeCanvasDocument({
    schemaVersion: 4,
    activeSceneId: 'visibility-scene',
    scenes: [{
        id: 'visibility-scene',
        name: 'Visibility',
        width: 1200,
        height: 800,
        items: [createCanvasItem(CANVAS_ITEM_TYPES.TEXT, {
            id: 'visibility-item',
            visibility: { desktop: true, tablet: true, mobile: false },
        })],
    }],
});
assert.equal(getActiveSceneForBreakpoint(visibilityDocument, 'desktop').items[0].hiddenByBreakpoint, undefined);
assert.equal(getActiveSceneForBreakpoint(visibilityDocument, 'tablet').items[0].hiddenByBreakpoint, false);
assert.equal(getActiveSceneForBreakpoint(visibilityDocument, 'mobile').items[0].hiddenByBreakpoint, true);
const mobileVisibilityItem = getActiveSceneForBreakpoint(visibilityDocument, 'mobile').items[0];
visibilityDocument = replaceActiveSceneItems(visibilityDocument, [{ ...mobileVisibilityItem, content: 'Still shared' }], 'mobile');
assert.equal(getActiveScene(visibilityDocument).items[0].content, 'Still shared');
assert.equal('hiddenByBreakpoint' in getActiveScene(visibilityDocument).items[0], false);

const templateSource = [
    createCanvasItem(CANVAS_ITEM_TYPES.CONTAINER, { id: 'template-frame', x: 200, y: 300, width: 420, height: 260 }),
    createCanvasItem(CANVAS_ITEM_TYPES.WIDGET, { id: 'template-widget', parentId: 'template-frame', x: 240, y: 340, width: 280, height: 160 }),
    createCanvasItem(CANVAS_ITEM_TYPES.CONNECTOR, {
        id: 'template-connector',
        connector: {
            start: { itemId: 'template-frame', anchor: 'right' },
            end: { itemId: 'template-widget', anchor: 'left' },
            arrow: 'end',
        },
    }),
];
const savedTemplate = createCanvasTemplate(templateSource, 'Feature block');
assert.equal(savedTemplate.name, 'Feature block');
assert.equal(savedTemplate.items.length, 3);
assert.equal(savedTemplate.items[0].x, 0);
assert.equal(savedTemplate.items[0].y, 0);
assert.equal(savedTemplate.items[1].parentId, savedTemplate.items[0].id);
assert.equal(savedTemplate.items[2].connector.start.itemId, savedTemplate.items[0].id);
assert.equal(savedTemplate.items[2].connector.end.itemId, savedTemplate.items[1].id);
const instantiatedTemplate = instantiateCanvasTemplate(savedTemplate, 96, 128, 70);
assert.equal(instantiatedTemplate.length, 3);
assert.equal(instantiatedTemplate[0].x, 96);
assert.equal(instantiatedTemplate[0].y, 128);
assert.equal(instantiatedTemplate[0].z, 70);
assert.equal(instantiatedTemplate[1].parentId, instantiatedTemplate[0].id);
assert.equal(instantiatedTemplate[2].connector.start.itemId, instantiatedTemplate[0].id);
assert.equal(instantiatedTemplate[2].connector.end.itemId, instantiatedTemplate[1].id);

const templateDocument = normalizeCanvasDocument({
    schemaVersion: 5,
    activeSceneId: 'template-scene',
    templates: [savedTemplate],
    scenes: [{ id: 'template-scene', name: 'Template scene', width: 1200, height: 800, items: [] }],
});
assert.equal(templateDocument.templates.length, 1);
assert.equal(templateDocument.templates[0].name, 'Feature block');

const left = createCanvasItem(CANVAS_ITEM_TYPES.WIDGET, { id: 'left', x: 100, y: 100, width: 200, height: 100 });
const right = createCanvasItem(CANVAS_ITEM_TYPES.WIDGET, { id: 'right', x: 500, y: 140, width: 200, height: 100 });
const connector = createCanvasItem(CANVAS_ITEM_TYPES.CONNECTOR, {
    connector: {
        start: { itemId: 'left', anchor: 'right' },
        end: { itemId: 'right', anchor: 'left' },
        arrow: 'end',
    },
});
assert.deepEqual(resolveConnectorGeometry(connector, [left, right]), {
    x: 286, y: 136, width: 228, height: 68, x1: 14, y1: 14, x2: 214, y2: 54,
    points: [
        { x: 14, y: 14 },
        { x: 114, y: 14 },
        { x: 114, y: 54 },
        { x: 214, y: 54 },
    ],
});
assert.equal(connector.connector.kind, 'arrow');
assert.equal(connector.connector.routing, 'orthogonal');
assert.equal(connector.connector.start.offset, 0.5);
assert.equal(connector.connector.lineStyle, 'solid');

const alignedConnector = createCanvasItem(CANVAS_ITEM_TYPES.CONNECTOR, {
    connector: {
        start: { itemId: 'left', anchor: 'right', offset: 0.2 },
        end: { itemId: 'right', anchor: 'left', offset: 0.1 },
        arrow: 'none',
        lineStyle: 'dashed',
        label: 'TEST',
    },
});
const alignedGeometry = resolveConnectorGeometry(alignedConnector, [left, right]);
assert.ok(alignedGeometry.width >= 28);
assert.ok(alignedGeometry.height >= 28);
assert.equal(alignedConnector.connector.start.offset, 0.2);
assert.equal(alignedConnector.connector.arrow, 'none');
assert.equal(alignedConnector.connector.lineStyle, 'dashed');

const rightAligned = createCanvasItem(CANVAS_ITEM_TYPES.WIDGET, { id: 'right-aligned', x: 500, y: 100, width: 200, height: 100 });
const straightConnector = createCanvasItem(CANVAS_ITEM_TYPES.CONNECTOR, {
    connector: {
        start: { itemId: 'left', anchor: 'right', offset: 0.5 },
        end: { itemId: 'right-aligned', anchor: 'left', offset: 0.5 },
        arrow: 'end',
    },
});
const straightGeometry = resolveConnectorGeometry(straightConnector, [left, rightAligned]);
assert.equal(straightGeometry.y1, straightGeometry.y2);
assert.ok(straightGeometry.height >= 28);

const lowerRightAligned = createCanvasItem(CANVAS_ITEM_TYPES.WIDGET, { id: 'lower-right-aligned', x: 100, y: 320, width: 200, height: 100 });
const sameRightConnector = createCanvasItem(CANVAS_ITEM_TYPES.CONNECTOR, {
    connector: {
        start: { itemId: 'left', anchor: 'right', offset: 0.5 },
        end: { itemId: 'lower-right-aligned', anchor: 'right', offset: 0.5 },
        arrow: 'end',
        sameEdgeSpacing: 64,
    },
});
const sameRightGeometry = resolveConnectorGeometry(sameRightConnector, [left, lowerRightAligned]);
const sameRightAbsolutePoints = sameRightGeometry.points.map(point => ({
    x: point.x + sameRightGeometry.x,
    y: point.y + sameRightGeometry.y,
}));
assert.equal(sameRightConnector.connector.sameEdgeSpacing, 64);
assert.equal(sameRightAbsolutePoints[1].x, 364);
assert.equal(sameRightAbsolutePoints[2].x, 364);
assert.equal(sameRightAbsolutePoints[0].x, 300);
assert.equal(sameRightAbsolutePoints.at(-1).x, 300);

const sideBySideUpperTarget = createCanvasItem(CANVAS_ITEM_TYPES.WIDGET, {
    id: 'side-by-side-upper-target', x: 0, y: 100, width: 300, height: 180,
});
const sideBySideLowerSource = createCanvasItem(CANVAS_ITEM_TYPES.WIDGET, {
    id: 'side-by-side-lower-source', x: 500, y: 250, width: 300, height: 180,
});
const sideBySideConnector = createCanvasItem(CANVAS_ITEM_TYPES.CONNECTOR, {
    connector: {
        start: { itemId: 'side-by-side-lower-source', anchor: 'bottom', offset: 0.5 },
        end: { itemId: 'side-by-side-upper-target', anchor: 'top', offset: 0.5 },
        arrow: 'end',
    },
});
const sideBySideGeometry = resolveConnectorGeometry(sideBySideConnector, [sideBySideUpperTarget, sideBySideLowerSource]);
const sideBySideAbsolutePoints = sideBySideGeometry.points.map(point => ({
    x: point.x + sideBySideGeometry.x,
    y: point.y + sideBySideGeometry.y,
}));
assert.deepEqual(sideBySideAbsolutePoints[0], { x: 650, y: 430 });
assert.equal(sideBySideAbsolutePoints[1].x, 650);
assert.ok(sideBySideAbsolutePoints[1].y > 430, 'bottom anchor must leave the source downward');
assert.deepEqual(sideBySideAbsolutePoints.at(-1), { x: 150, y: 100 });
assert.equal(sideBySideAbsolutePoints.at(-2).x, 150);
assert.ok(sideBySideAbsolutePoints.at(-2).y < 100, 'top anchor must approach the target from above');

const routeCrossesItemInterior = (route, item) => {
    const left = item.x;
    const top = item.y;
    const rightEdge = item.x + item.width;
    const bottom = item.y + item.height;
    return route.slice(1).some((point, index) => {
        const previous = route[index];
        if (previous.x === point.x) {
            if (previous.x <= left || previous.x >= rightEdge) return false;
            return Math.max(Math.min(previous.y, point.y), top) < Math.min(Math.max(previous.y, point.y), bottom);
        }
        if (previous.y === point.y) {
            if (previous.y <= top || previous.y >= bottom) return false;
            return Math.max(Math.min(previous.x, point.x), left) < Math.min(Math.max(previous.x, point.x), rightEdge);
        }
        return true;
    });
};
assert.equal(routeCrossesItemInterior(sideBySideAbsolutePoints, sideBySideLowerSource), false);
assert.equal(routeCrossesItemInterior(sideBySideAbsolutePoints, sideBySideUpperTarget), false);

const blockedLeft = createCanvasItem(CANVAS_ITEM_TYPES.WIDGET, { id: 'blocked-left', x: 0, y: 100, width: 120, height: 120 });
const blockedMiddle = createCanvasItem(CANVAS_ITEM_TYPES.WIDGET, { id: 'blocked-middle', x: 240, y: 40, width: 120, height: 240 });
const blockedRight = createCanvasItem(CANVAS_ITEM_TYPES.WIDGET, { id: 'blocked-right', x: 480, y: 100, width: 120, height: 120 });
const blockedConnector = createCanvasItem(CANVAS_ITEM_TYPES.CONNECTOR, {
    connector: {
        start: { itemId: 'blocked-left', anchor: 'right', offset: 0.5 },
        end: { itemId: 'blocked-right', anchor: 'left', offset: 0.5 },
        arrow: 'end',
    },
});
const blockedGeometry = resolveConnectorGeometry(blockedConnector, [blockedLeft, blockedMiddle, blockedRight]);
const blockedAbsolutePoints = blockedGeometry.points.map(point => ({
    x: point.x + blockedGeometry.x,
    y: point.y + blockedGeometry.y,
}));
assert.equal(routeCrossesItemInterior(blockedAbsolutePoints, blockedMiddle), false, 'connector must route around an unrelated widget obstacle');
assert.ok(blockedAbsolutePoints.some(point => point.y < blockedMiddle.y || point.y > blockedMiddle.y + blockedMiddle.height));

const copyFrame = createCanvasItem(CANVAS_ITEM_TYPES.CONTAINER, { id: 'copy-frame', x: 0, y: 0, groupId: 'copy-group' });
const copyLeft = createCanvasItem(CANVAS_ITEM_TYPES.WIDGET, { id: 'copy-left', parentId: 'copy-frame', groupId: 'copy-group', x: 40, y: 40 });
const copyRight = createCanvasItem(CANVAS_ITEM_TYPES.WIDGET, { id: 'copy-right', x: 440, y: 40 });
const copyConnector = createCanvasItem(CANVAS_ITEM_TYPES.CONNECTOR, {
    id: 'copy-connector',
    connector: {
        start: { itemId: 'copy-left', anchor: 'right' },
        end: { itemId: 'copy-right', anchor: 'left' },
        arrow: 'end',
    },
});
const clonedSet = cloneCanvasItems([copyFrame, copyLeft, copyRight, copyConnector], { offset: 32, zStart: 50 });
assert.equal(clonedSet.length, 4);
assert.notEqual(clonedSet[0].id, 'copy-frame');
assert.equal(clonedSet[1].parentId, clonedSet[0].id);
assert.equal(clonedSet[0].groupId, clonedSet[1].groupId);
assert.notEqual(clonedSet[0].groupId, 'copy-group');
assert.equal(clonedSet[3].connector.start.itemId, clonedSet[1].id);
assert.equal(clonedSet[3].connector.end.itemId, clonedSet[2].id);
assert.equal(clonedSet[0].x, 32);
assert.equal(clonedSet[0].z, 50);

let sceneDocument = {
    schemaVersion: HOME_CANVAS_SCHEMA_VERSION,
    activeSceneId: 'scene-a',
    scenes: [{
        id: 'scene-a',
        name: 'Scene A',
        width: 1200,
        height: 800,
        items: [copyFrame, copyLeft, copyRight, copyConnector],
    }],
};
sceneDocument = createCanvasScene(sceneDocument, 'Scene B');
assert.equal(sceneDocument.scenes.length, 2);
assert.equal(getActiveScene(sceneDocument).name, 'Scene B');
const sceneBId = sceneDocument.activeSceneId;
sceneDocument = renameCanvasScene(sceneDocument, sceneBId, 'Renamed B');
assert.equal(getActiveScene(sceneDocument).name, 'Renamed B');
sceneDocument = setActiveCanvasScene(sceneDocument, 'scene-a');
assert.equal(getActiveScene(sceneDocument).id, 'scene-a');
const sceneAMobile = getActiveSceneForBreakpoint(sceneDocument, 'mobile');
sceneDocument = replaceActiveSceneItems(sceneDocument, sceneAMobile.items.map((item, index) => (
    index === 0 ? { ...item, x: 18, y: 24, width: 280 } : item
)), 'mobile');
sceneDocument = duplicateCanvasScene(sceneDocument, 'scene-a');
const duplicatedScene = getActiveScene(sceneDocument);
assert.equal(sceneDocument.scenes.length, 3);
assert.equal(duplicatedScene.name, 'Scene A Copy');
assert.equal(duplicatedScene.items.length, 4);
assert.notEqual(duplicatedScene.items[0].id, copyFrame.id);
assert.equal(duplicatedScene.items[1].parentId, duplicatedScene.items[0].id);
assert.equal(duplicatedScene.items[3].connector.start.itemId, duplicatedScene.items[1].id);
assert.equal(duplicatedScene.items[3].connector.end.itemId, duplicatedScene.items[2].id);
assert.equal(duplicatedScene.layouts.mobile.geometry[duplicatedScene.items[0].id].x, 18);
assert.equal(duplicatedScene.layouts.mobile.geometry[duplicatedScene.items[0].id].width, 280);
assert.equal(duplicatedScene.layouts.mobile.geometry[copyFrame.id], undefined);
sceneDocument = removeCanvasScene(sceneDocument, duplicatedScene.id);
assert.equal(sceneDocument.scenes.length, 2);
sceneDocument = removeCanvasScene(sceneDocument, sceneBId);
assert.equal(sceneDocument.scenes.length, 1);
const singleSceneDocument = removeCanvasScene(sceneDocument, 'scene-a');
assert.equal(singleSceneDocument.scenes.length, 1);

const guideTarget = createCanvasItem(CANVAS_ITEM_TYPES.WIDGET, { id: 'guide-target', x: 400, y: 400, width: 200, height: 100 });
const guideMoving = createCanvasItem(CANVAS_ITEM_TYPES.WIDGET, { id: 'guide-moving', x: 194, y: 406, width: 200, height: 100 });
const snapped = applySmartGuideSnap(guideMoving, [guideTarget, guideMoving], new Set(['guide-moving']), 7);
assert.equal(snapped.x, 200);
assert.equal(snapped.y, 400);
assert.deepEqual(snapped.guides.vertical, [400]);
assert.deepEqual(snapped.guides.horizontal, [400]);

const motionConfig = normalizePresentation({
    displayMode: 'stack',
    transitions: ['slide', 'burn', 'mask'],
    transitionMode: 'sequence',
    directions: ['left', 'down-right'],
    directionMode: 'sequence',
    timing: {
        mode: 'random',
        minMs: 3000,
        maxMs: 10000,
        excludedRanges: [{ minMs: 5000, maxMs: 7000 }],
    },
    sequence: { mode: 'random', loop: true, avoidImmediateRepeat: true, noRecentRepeat: 2 },
});
assert.equal(getTransitionForStep(motionConfig, 0, () => 0), 'slide');
assert.equal(getTransitionForStep(motionConfig, 2, () => 0), 'mask');
assert.equal(getTransitionForStep(normalizePresentation({ transitions: ['none'] }), 0, () => 0), 'none');
assert.equal(getTransitionForStep(normalizePresentation({ transitions: ['glitch'] }), 0, () => 0), 'glitch');
assert.equal(getDirectionForStep(motionConfig, 1, () => 0), 'down-right');
assert.equal(getNextIntervalMs(motionConfig, () => 0), 3000);
assert.equal(getNextIntervalMs(motionConfig, () => 0.9) >= 7000, true);
assert.equal(getNextMediaIndex({ currentIndex: 2, count: 4, presentation: { sequence: { mode: 'sequential', loop: true } }, delta: 1 }), 3);
assert.equal(getNextMediaIndex({ currentIndex: 3, count: 4, presentation: { sequence: { mode: 'sequential', loop: true } }, delta: 1 }), 0);
assert.equal(getNextMediaIndex({ currentIndex: 2, count: 4, presentation: { sequence: { mode: 'random', avoidImmediateRepeat: true, noRecentRepeat: 2 } }, recentIndices: [1, 2], random: () => 0 }), 0);
assert.equal(buildTransitionMotion('burn', 'up').animate.clipPath, 'inset(0 0 0 0)');
assert.match(buildTransitionMotion('glitch', 'left').initial.filter, /contrast/);
assert.equal(usesShaderTransition('burn'), true);
assert.equal(usesShaderTransition('morph'), true);
assert.equal(usesShaderTransition('fade'), false);

const carouselPresentation = normalizePresentation({ displayMode: 'carousel', carouselDurationMs: 1500 });
assert.equal(carouselPresentation.displayMode, 'carousel');
assert.equal(carouselPresentation.carouselDurationMs, 4000);
assert.equal(carouselPresentation.carouselDirection, 'left');
assert.equal(normalizePresentation({ displayMode: 'carousel', carouselDirection: 'up' }).carouselDirection, 'up');
assert.equal(normalizePresentation({ displayMode: 'carousel', carouselDirection: 'diagonal' }).carouselDirection, 'left');
const mosaicPresentation = normalizePresentation({ displayMode: 'mosaic', mosaicLimit: 99 });
assert.equal(mosaicPresentation.displayMode, 'mosaic');
assert.equal(mosaicPresentation.mosaicLimit, 40);
const cubePresentation = normalizePresentation({ displayMode: 'cube', autoPlay: true });
assert.equal(cubePresentation.displayMode, 'cube');
assert.equal(cubePresentation.autoPlay, true);

const shortcutItem = createCanvasItem(CANVAS_ITEM_TYPES.SHORTCUT, {
    shortcut: { targetKind: 'url', target: 'https://example.com', openInNewWindow: true, icon: '★' },
    customCss: 'filter: saturate(1.2);',
});
assert.equal(shortcutItem.type, CANVAS_ITEM_TYPES.SHORTCUT);
assert.equal(shortcutItem.shortcut.targetKind, 'url');
assert.equal(shortcutItem.shortcut.openInNewWindow, true);
assert.equal(shortcutItem.style.mediaFit, 'cover');
assert.equal(shortcutItem.customCss, 'filter: saturate(1.2);');
const actionShortcut = createCanvasItem(CANVAS_ITEM_TYPES.SHORTCUT, {
    width: 48,
    height: 48,
    shortcut: { targetKind: 'action', actionId: 'add-album', frameMode: 'bare', showLabel: false },
});
assert.equal(actionShortcut.shortcut.targetKind, 'action');
assert.equal(actionShortcut.shortcut.actionId, 'add-album');
assert.equal(actionShortcut.shortcut.frameMode, 'bare');
assert.equal(actionShortcut.shortcut.showLabel, false);
assert.equal(actionShortcut.width, 48);
assert.equal(actionShortcut.height, 48);
assert.equal(createCanvasItem(CANVAS_ITEM_TYPES.WIDGET).interaction.click, 'openViewer');

const interactiveItem = createCanvasItem(CANVAS_ITEM_TYPES.INTERACTIVE, {
    interactive: { mode: 'modal', direction: 'down', combo: 'mixed', expandedSize: 9 },
});
assert.equal(interactiveItem.type, CANVAS_ITEM_TYPES.INTERACTIVE);
assert.equal(interactiveItem.interactive.mode, 'modal');
assert.equal(interactiveItem.interactive.direction, 'down');
assert.equal(interactiveItem.interactive.combo, 'mixed');
assert.equal(interactiveItem.interactive.expandedSize, 2.5);
assert.equal(interactiveItem.interactive.animation, 'spring');
assert.equal(createCanvasItem(CANVAS_ITEM_TYPES.INTERACTIVE, { interactive: { animation: 'fade' } }).interactive.animation, 'fade');
assert.equal(createCanvasItem(CANVAS_ITEM_TYPES.INTERACTIVE, { interactive: { animation: 'wild' } }).interactive.animation, 'spring');

console.log('homeCanvasModel checks passed');
