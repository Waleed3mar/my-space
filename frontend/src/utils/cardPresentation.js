const DEFAULT_CARD_PRESENTATION = {
    style: 'bordered',
    hover: 'zoom',
    radius: 16,
};

export const resolveCardPresentation = (globalSettings, section) => {
    const cardSettings = globalSettings?.cardPresentation || {};
    const sectionSettings = cardSettings.sections?.[section] || {};
    const roundedUI = globalSettings?.roundedUI || {};
    const style = sectionSettings.style && sectionSettings.style !== 'inherit'
        ? sectionSettings.style
        : (cardSettings.style || DEFAULT_CARD_PRESENTATION.style);
    const hover = sectionSettings.hover && sectionSettings.hover !== 'inherit'
        ? sectionSettings.hover
        : (cardSettings.hover || DEFAULT_CARD_PRESENTATION.hover);
    const sectionRadius = sectionSettings.radius;
    const configuredSharedRadius = Math.max(0, Math.min(32, Number(roundedUI.radius ?? DEFAULT_CARD_PRESENTATION.radius) || 0));
    const globalRadius = roundedUI.enabled ? configuredSharedRadius : 0;
    const radius = sectionRadius !== undefined && sectionRadius !== null && sectionRadius !== 'inherit'
        ? Number(sectionRadius)
        : globalRadius;

    return {
        style,
        hover,
        radius: Math.max(0, Math.min(64, Number.isFinite(radius) ? radius : DEFAULT_CARD_PRESENTATION.radius)),
        radiusInherited: sectionRadius === undefined || sectionRadius === null || sectionRadius === 'inherit',
    };
};

export const cardPresentationClasses = ({ style, hover }) => [
    'app-card-presentation',
    `app-card-presentation--${style || DEFAULT_CARD_PRESENTATION.style}`,
    `app-card-hover--${hover || DEFAULT_CARD_PRESENTATION.hover}`,
].join(' ');
