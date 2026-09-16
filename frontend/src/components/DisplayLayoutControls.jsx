import React from 'react';

export default function DisplayLayoutControls({
    layoutMode,
    values,
    onChange,
    cardRadius,
    cardRadiusInherited = false,
    onCardRadiusChange,
    onCardRadiusReset,
    className = '',
}) {
    const isList = layoutMode === 'list';
    const cols = Number(values?.cols ?? 4);
    const gap = Number(values?.gap ?? 16);
    const zoom = Number(values?.zoom ?? 100);
    const padding = Number(values?.padding ?? values?.itemPadding ?? 8);

    if (isList) {
        return (
            <div className={`gallery-display-strip__controls ${className}`.trim()}>
                <span className="appearance-setting-muted text-xs">List view uses column sizing instead of card layout controls.</span>
            </div>
        );
    }

    return (
        <div className={`gallery-display-strip__controls ${className}`.trim()}>
            <label className="gallery-display-control">
                <span><b>Columns</b><em>{cols}</em></span>
                <input type="range" min="1" max="12" value={cols} onChange={event => onChange?.({ cols: Number(event.target.value) })} />
            </label>
            <label className="gallery-display-control">
                <span><b>Gap</b><em>{gap}px</em></span>
                <input type="range" min="0" max="64" step="2" value={gap} onChange={event => onChange?.({ gap: Number(event.target.value) })} />
            </label>
            <label className="gallery-display-control">
                <span><b>Zoom</b><em>{zoom}%</em></span>
                <input type="range" min="60" max="160" step="5" value={zoom} onChange={event => onChange?.({ zoom: Number(event.target.value) })} />
            </label>
            <label className="gallery-display-control">
                <span><b>Padding</b><em>{padding}px</em></span>
                <input type="range" min="0" max="32" step="1" value={padding} onChange={event => onChange?.({ padding: Number(event.target.value), itemPadding: Number(event.target.value) })} />
            </label>
            {cardRadius !== undefined && cardRadius !== null && (
                <label className="gallery-display-control">
                    <span>
                        <b>Round</b>
                        <span className="gallery-display-control__value-row">
                            {cardRadiusInherited && <small>Global</small>}
                            <em>{Number(cardRadius)}px</em>
                        </span>
                    </span>
                    <div className="gallery-display-control__range-row">
                        <input
                            type="range"
                            min="0"
                            max="64"
                            step="1"
                            value={Number(cardRadius)}
                            onChange={event => onCardRadiusChange?.(Number(event.target.value))}
                        />
                        {onCardRadiusReset && (
                            <button
                                type="button"
                                className={`gallery-display-control__inherit ${cardRadiusInherited ? 'is-active' : ''}`}
                                onClick={(event) => {
                                    event.preventDefault();
                                    onCardRadiusReset();
                                }}
                                title="Use global card radius"
                            >
                                Global
                            </button>
                        )}
                    </div>
                </label>
            )}
        </div>
    );
}
