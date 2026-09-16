export const OPEN_SURFACE_ANIMATION = Object.freeze({
    MORPH: 'morph',
    FADE: 'fade',
    NONE: 'none',
});

const MORPH_TRANSITION = {
    type: 'spring',
    stiffness: 320,
    damping: 32,
    mass: 0.9,
};

const FADE_EASE = [0.22, 1, 0.36, 1];

/**
 * Shared contract for every card -> detail/window transition in My Space.
 * Future tag/album/detail surfaces should use these helpers too.
 */
export function getOpenSurfaceMode(globalSettings, enableAnimations = true) {
    if (!enableAnimations || globalSettings?.enableAnimations === false) {
        return OPEN_SURFACE_ANIMATION.NONE;
    }

    return globalSettings?.openSurfaceAnimation === OPEN_SURFACE_ANIMATION.FADE
        ? OPEN_SURFACE_ANIMATION.FADE
        : OPEN_SURFACE_ANIMATION.MORPH;
}

export function getSurfaceLayoutId(kind, id) {
    return `open-surface-${kind}-${id}`;
}

export function getSurfaceLayoutProps(mode, kind, id) {
    if (mode !== OPEN_SURFACE_ANIMATION.MORPH || id == null) return {};

    return {
        layoutId: getSurfaceLayoutId(kind, id),
        transition: { layout: MORPH_TRANSITION },
    };
}

export function getSurfaceBackdropMotion(mode) {
    if (mode === OPEN_SURFACE_ANIMATION.NONE) {
        return { initial: false };
    }

    return {
        initial: { opacity: 0 },
        animate: { opacity: 1 },
        exit: { opacity: 0 },
        transition: {
            duration: mode === OPEN_SURFACE_ANIMATION.FADE ? 0.2 : 0.18,
            ease: FADE_EASE,
        },
    };
}

export function getSurfaceContentMotion(mode) {
    if (mode === OPEN_SURFACE_ANIMATION.NONE) {
        return { initial: false };
    }

    if (mode !== OPEN_SURFACE_ANIMATION.FADE) {
        return {};
    }

    return {
        initial: { opacity: 0 },
        animate: { opacity: 1 },
        exit: { opacity: 0 },
        transition: {
            duration: 0.22,
            ease: FADE_EASE,
        },
    };
}
