export const PRESENTATION_TRANSITIONS = Object.freeze([
    'none',
    'fade',
    'slide',
    'burn',
    'mask',
    'morph',
    'ken-burns',
    'glitch',
]);

export const PRESENTATION_DIRECTIONS = Object.freeze([
    'left',
    'right',
    'up',
    'down',
    'up-left',
    'up-right',
    'down-left',
    'down-right',
]);

export const AMBIENT_MOTIONS = Object.freeze([
    'none',
    'slow-zoom',
    'breathing',
    'float',
    'glow',
    'shimmer',
    'slow-pan',
    'parallax',
]);

export const SHADER_TRANSITIONS = Object.freeze(['burn', 'morph']);

export const usesShaderTransition = (transition) => SHADER_TRANSITIONS.includes(transition);

const DEFAULT_TIMING = Object.freeze({
    mode: 'fixed',
    fixedMs: 5000,
    minMs: 3000,
    maxMs: 10000,
    excludedRanges: [],
});

const DEFAULT_SEQUENCE = Object.freeze({
    mode: 'sequential',
    loop: true,
    avoidImmediateRepeat: true,
    noRecentRepeat: 0,
});

const DEFAULT_AMBIENT = Object.freeze({
    type: 'none',
    durationMs: 12000,
});

const clampMs = (value, fallback) => Math.max(1200, Number.isFinite(Number(value)) ? Number(value) : fallback);

const sanitizeRanges = (ranges, minMs, maxMs) => (Array.isArray(ranges) ? ranges : [])
    .map(range => {
        const start = clampMs(range?.minMs, minMs);
        const end = clampMs(range?.maxMs, start);
        return { minMs: Math.max(minMs, Math.min(start, end)), maxMs: Math.min(maxMs, Math.max(start, end)) };
    })
    .filter(range => range.minMs <= range.maxMs);

const sanitizeOrderedValues = (values, allowed, fallback) => {
    const source = Array.isArray(values) ? values : [];
    const seen = new Set();
    const result = [];
    source.forEach(value => {
        if (!allowed.includes(value) || seen.has(value)) return;
        seen.add(value);
        result.push(value);
    });
    return result.length > 0 ? result : [...fallback];
};

export function createDefaultPresentation(overrides = {}) {
    return {
        displayMode: 'single',
        transition: 'fade',
        transitions: ['fade'],
        transitionMode: 'sequence',
        directions: ['left'],
        directionMode: 'sequence',
        intervalMs: 5000,
        autoPlay: true,
        wheelEnabled: true,
        carouselDurationMs: 24000,
        carouselDirection: 'left',
        mosaicLimit: 12,
        ...overrides,
        timing: { ...DEFAULT_TIMING, ...(overrides.timing || {}) },
        sequence: { ...DEFAULT_SEQUENCE, ...(overrides.sequence || {}) },
        ambient: { ...DEFAULT_AMBIENT, ...(overrides.ambient || {}) },
    };
}

export function normalizePresentation(value = {}) {
    const legacyTransition = PRESENTATION_TRANSITIONS.includes(value.transition) ? value.transition : 'fade';
    const transitions = sanitizeOrderedValues(value.transitions, PRESENTATION_TRANSITIONS, [legacyTransition]);
    const directions = sanitizeOrderedValues(value.directions, PRESENTATION_DIRECTIONS, ['left']);
    const fixedMs = clampMs(value.timing?.fixedMs ?? value.intervalMs, 5000);
    const rawMinMs = clampMs(value.timing?.minMs, 3000);
    const rawMaxMs = clampMs(value.timing?.maxMs, 10000);
    const minMs = Math.min(rawMinMs, rawMaxMs);
    const maxMs = Math.max(rawMinMs, rawMaxMs);
    const timingMode = value.timing?.mode === 'random' ? 'random' : 'fixed';
    const sequenceMode = ['sequential', 'shuffle', 'random'].includes(value.sequence?.mode)
        ? value.sequence.mode
        : 'sequential';
    const ambientType = AMBIENT_MOTIONS.includes(value.ambient?.type) ? value.ambient.type : 'none';

    return createDefaultPresentation({
        ...value,
        transition: transitions[0],
        transitions,
        transitionMode: value.transitionMode === 'shuffle' ? 'shuffle' : 'sequence',
        directions,
        directionMode: value.directionMode === 'shuffle' ? 'shuffle' : 'sequence',
        intervalMs: fixedMs,
        timing: {
            ...value.timing,
            mode: timingMode,
            fixedMs,
            minMs,
            maxMs,
            excludedRanges: sanitizeRanges(value.timing?.excludedRanges, minMs, maxMs),
        },
        sequence: {
            ...value.sequence,
            mode: sequenceMode,
            loop: value.sequence?.loop !== false,
            avoidImmediateRepeat: value.sequence?.avoidImmediateRepeat !== false,
            noRecentRepeat: Math.max(0, Math.floor(Number(value.sequence?.noRecentRepeat) || 0)),
        },
        wheelEnabled: value.wheelEnabled !== false,
        carouselDurationMs: Math.max(4000, Number(value.carouselDurationMs) || 24000),
        carouselDirection: ['left', 'right', 'up', 'down'].includes(value.carouselDirection) ? value.carouselDirection : 'left',
        mosaicLimit: Math.max(1, Math.min(40, Math.floor(Number(value.mosaicLimit) || 12))),
        ambient: {
            ...value.ambient,
            type: ambientType,
            durationMs: Math.max(3000, Number(value.ambient?.durationMs) || 12000),
        },
    });
}

const isExcludedInterval = (value, ranges) => ranges.some(range => value >= range.minMs && value <= range.maxMs);

export function getNextIntervalMs(presentation, random = Math.random) {
    const config = normalizePresentation(presentation);
    if (config.timing.mode !== 'random') return config.timing.fixedMs;

    const { minMs, maxMs, excludedRanges } = config.timing;
    const pick = () => Math.round(minMs + ((maxMs - minMs) * Math.min(0.999999, Math.max(0, random()))));
    for (let attempt = 0; attempt < 24; attempt += 1) {
        const candidate = pick();
        if (!isExcludedInterval(candidate, excludedRanges)) return candidate;
    }

    for (let candidate = minMs; candidate <= maxMs; candidate += 100) {
        if (!isExcludedInterval(candidate, excludedRanges)) return candidate;
    }
    return minMs;
}

const chooseConfiguredValue = (values, mode, step, random) => {
    if (!values.length) return null;
    if (mode === 'shuffle') {
        return values[Math.min(values.length - 1, Math.floor(Math.min(0.999999, Math.max(0, random())) * values.length))];
    }
    return values[Math.abs(step) % values.length];
};

export function getTransitionForStep(presentation, step = 0, random = Math.random) {
    const config = normalizePresentation(presentation);
    return chooseConfiguredValue(config.transitions, config.transitionMode, step, random) || 'fade';
}

export function getDirectionForStep(presentation, step = 0, random = Math.random) {
    const config = normalizePresentation(presentation);
    return chooseConfiguredValue(config.directions, config.directionMode, step, random) || 'left';
}

export function getDirectionVector(direction = 'left') {
    const vectors = {
        left: { x: -1, y: 0 },
        right: { x: 1, y: 0 },
        up: { x: 0, y: -1 },
        down: { x: 0, y: 1 },
        'up-left': { x: -1, y: -1 },
        'up-right': { x: 1, y: -1 },
        'down-left': { x: -1, y: 1 },
        'down-right': { x: 1, y: 1 },
    };
    return vectors[direction] || vectors.left;
}

const directionalInset = (direction, amount = '100%') => {
    if (direction === 'right') return `inset(0 0 0 ${amount})`;
    if (direction === 'up') return `inset(0 0 ${amount} 0)`;
    if (direction === 'down') return `inset(${amount} 0 0 0)`;
    if (direction === 'up-left') return `polygon(0 0, 0 0, 0 0)`;
    if (direction === 'up-right') return `polygon(100% 0, 100% 0, 100% 0)`;
    if (direction === 'down-left') return `polygon(0 100%, 0 100%, 0 100%)`;
    if (direction === 'down-right') return `polygon(100% 100%, 100% 100%, 100% 100%)`;
    return `inset(0 ${amount} 0 0)`;
};

export function buildTransitionMotion(name = 'fade', direction = 'left') {
    const vector = getDirectionVector(direction);
    const base = { duration: 0.52, ease: [0.22, 1, 0.36, 1] };
    if (name === 'none') {
        return { initial: false, animate: { opacity: 1 }, exit: { opacity: 1 }, transition: { duration: 0 } };
    }
    if (name === 'slide') {
        return {
            initial: { opacity: 0.45, x: `${-vector.x * 24}%`, y: `${-vector.y * 24}%` },
            animate: { opacity: 1, x: 0, y: 0 },
            exit: { opacity: 0.45, x: `${vector.x * 24}%`, y: `${vector.y * 24}%` },
            transition: base,
        };
    }
    if (name === 'burn') {
        if (direction.includes('-')) {
            const origin = `${50 - (vector.x * 50)}% ${50 - (vector.y * 50)}%`;
            return {
                initial: { opacity: 1, zIndex: 2, clipPath: `circle(0% at ${origin})`, filter: 'sepia(1) saturate(2.2) contrast(1.2) brightness(1.25)' },
                animate: { opacity: 1, zIndex: 2, clipPath: `circle(150% at ${origin})`, filter: 'sepia(0) saturate(1) contrast(1) brightness(1)' },
                exit: { opacity: 1, zIndex: 1, clipPath: 'circle(150% at 50% 50%)', filter: 'none' },
                transition: { duration: 0.72, ease: [0.36, 0, 0.2, 1] },
            };
        }
        return {
            initial: { opacity: 1, zIndex: 2, clipPath: directionalInset(direction), filter: 'sepia(1) saturate(2.2) contrast(1.2) brightness(1.25)' },
            animate: { opacity: 1, zIndex: 2, clipPath: 'inset(0 0 0 0)', filter: 'sepia(0) saturate(1) contrast(1) brightness(1)' },
            exit: { opacity: 1, zIndex: 1, clipPath: 'inset(0 0 0 0)', filter: 'none' },
            transition: { duration: 0.72, ease: [0.36, 0, 0.2, 1] },
        };
    }
    if (name === 'mask') {
        const origin = `${50 - (vector.x * 40)}% ${50 - (vector.y * 40)}%`;
        return {
            initial: { opacity: 0.5, clipPath: `circle(0% at ${origin})` },
            animate: { opacity: 1, clipPath: `circle(145% at ${origin})` },
            exit: { opacity: 0, clipPath: `circle(0% at ${50 + (vector.x * 40)}% ${50 + (vector.y * 40)}%)` },
            transition: { duration: 0.68, ease: [0.2, 0.75, 0.25, 1] },
        };
    }
    if (name === 'morph') {
        return {
            initial: { opacity: 0, scale: 1.08, filter: 'blur(18px) saturate(1.35) hue-rotate(12deg)' },
            animate: { opacity: 1, scale: 1, filter: 'blur(0px) saturate(1) hue-rotate(0deg)' },
            exit: { opacity: 0, scale: 0.96, filter: 'blur(16px) saturate(.75) hue-rotate(-10deg)' },
            transition: { duration: 0.78, ease: [0.22, 1, 0.36, 1] },
        };
    }
    if (name === 'ken-burns') {
        return {
            initial: { opacity: 0, scale: 1.12, x: `${-vector.x * 3}%`, y: `${-vector.y * 3}%` },
            animate: { opacity: 1, scale: 1, x: 0, y: 0 },
            exit: { opacity: 0, scale: 1.05, x: `${vector.x * 2}%`, y: `${vector.y * 2}%` },
            transition: { duration: 1.15, ease: 'easeOut' },
        };
    }
    if (name === 'glitch') {
        return {
            initial: { opacity: 0, x: `${-vector.x * 3}%`, y: `${-vector.y * 2}%`, scale: 1.025, filter: 'contrast(1.8) saturate(1.8) hue-rotate(32deg) blur(2px)' },
            animate: { opacity: 1, x: 0, y: 0, scale: 1, filter: 'contrast(1) saturate(1) hue-rotate(0deg) blur(0px)' },
            exit: { opacity: 0, x: `${vector.x * 2}%`, y: `${vector.y * 2}%`, scale: 0.985, filter: 'contrast(2) saturate(.65) hue-rotate(-24deg) blur(3px)' },
            transition: { duration: 0.36, ease: [0.16, 1, 0.3, 1] },
        };
    }
    return {
        initial: { opacity: 0 },
        animate: { opacity: 1 },
        exit: { opacity: 0 },
        transition: { duration: 0.48, ease: 'easeOut' },
    };
}

const randomIndex = (candidates, random) => candidates[
    Math.min(candidates.length - 1, Math.floor(Math.min(0.999999, Math.max(0, random())) * candidates.length))
];

export function getNextMediaIndex({ currentIndex = 0, count = 0, presentation = {}, recentIndices = [], random = Math.random, delta = 1 }) {
    if (count <= 1) return Math.max(0, Math.min(currentIndex, count - 1));
    const config = normalizePresentation(presentation);
    const direction = delta < 0 ? -1 : 1;
    if (config.sequence.mode === 'sequential') {
        const candidate = currentIndex + direction;
        if (candidate >= 0 && candidate < count) return candidate;
        if (!config.sequence.loop) return currentIndex;
        return candidate < 0 ? count - 1 : 0;
    }

    const recentDepth = config.sequence.mode === 'shuffle'
        ? Math.min(count - 1, Math.max(1, recentIndices.length))
        : Math.min(count - 1, Math.max(config.sequence.noRecentRepeat, config.sequence.avoidImmediateRepeat ? 1 : 0));
    const excluded = new Set(recentIndices.slice(-recentDepth));
    if (config.sequence.avoidImmediateRepeat) excluded.add(currentIndex);
    let candidates = Array.from({ length: count }, (_, index) => index).filter(index => !excluded.has(index));
    if (candidates.length === 0) candidates = Array.from({ length: count }, (_, index) => index).filter(index => index !== currentIndex);
    return randomIndex(candidates, random);
}

export function getAmbientMotionClass(presentation) {
    const config = normalizePresentation(presentation);
    return config.ambient.type === 'none' ? '' : `is-ambient-${config.ambient.type}`;
}
