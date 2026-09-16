import React from 'react';
import { resolveCardPresentation } from '../utils/cardPresentation';

export default function QuickCardControls({
    section,
    globalSettings,
    updateGlobalSettings,
}) {
    const cardSettings = globalSettings?.cardPresentation || {};
    const sectionSettings = cardSettings.sections?.[section] || {};
    const resolved = resolveCardPresentation(globalSettings, section);

    const patchCardPresentation = (updates) => updateGlobalSettings?.({
        cardPresentation: {
            ...cardSettings,
            ...updates,
        },
    });

    const patchSection = (updates) => patchCardPresentation({
        sections: {
            ...(cardSettings.sections || {}),
            [section]: {
                ...sectionSettings,
                ...updates,
            },
        },
    });

    const setRadiusMode = (mode) => {
        if (mode === 'inherit') {
            patchSection({ radius: 'inherit' });
            return;
        }
        patchSection({ radius: resolved.radius });
    };

    return (
        <div className="quick-card-controls">
            <label className="quick-card-control">
                <span>Card style</span>
                <select
                    value={sectionSettings.style || 'inherit'}
                    onChange={event => patchSection({ style: event.target.value })}
                    className="appearance-select"
                >
                    <option value="inherit">Use global</option>
                    <option value="bordered">Bordered</option>
                    <option value="floating">Floating</option>
                </select>
            </label>

            <label className="quick-card-control">
                <span>Card hover</span>
                <select
                    value={sectionSettings.hover || 'inherit'}
                    onChange={event => patchSection({ hover: event.target.value })}
                    className="appearance-select"
                >
                    <option value="inherit">Use global</option>
                    <option value="none">None</option>
                    <option value="zoom">Subtle zoom</option>
                    <option value="lift">Lift</option>
                    <option value="glow">Glow</option>
                </select>
            </label>

            <div className="quick-card-control quick-card-control--radius">
                <div className="quick-card-control__header">
                    <span>Card roundness</span>
                    <select
                        value={resolved.radiusInherited ? 'inherit' : 'local'}
                        onChange={event => setRadiusMode(event.target.value)}
                        className="appearance-select quick-card-radius-mode"
                    >
                        <option value="inherit">Use global</option>
                        <option value="local">Local</option>
                    </select>
                </div>
                <div className="quick-card-radius-row">
                    <input
                        type="range"
                        min="0"
                        max="64"
                        step="1"
                        value={resolved.radius}
                        onChange={event => patchSection({ radius: Number(event.target.value) })}
                        className="appearance-range"
                    />
                    <em>{resolved.radius}px</em>
                </div>
            </div>

            <div className="quick-card-control quick-card-control--motion">
                <div className="quick-card-control__header">
                    <span>Animations</span>
                    <button
                        type="button"
                        className={`settings-toggle settings-toggle--compact ${globalSettings?.enableAnimations ? 'is-on' : ''}`}
                        onClick={() => updateGlobalSettings?.({ enableAnimations: !globalSettings?.enableAnimations })}
                        aria-pressed={Boolean(globalSettings?.enableAnimations)}
                        title="Toggle interface animations"
                    >
                        <span />
                    </button>
                </div>
                <div className="quick-card-motion-grid">
                    <label>
                        <span>Page</span>
                        <select
                            value={globalSettings?.pageTransitionAnimation || 'slide'}
                            onChange={event => updateGlobalSettings?.({ pageTransitionAnimation: event.target.value })}
                            className="appearance-select"
                            disabled={!globalSettings?.enableAnimations}
                        >
                            <option value="none">None</option>
                            <option value="fade">Fade</option>
                            <option value="slide">Directional slide</option>
                        </select>
                    </label>
                    <label>
                        <span>Open</span>
                        <select
                            value={globalSettings?.openSurfaceAnimation || 'morph'}
                            onChange={event => updateGlobalSettings?.({ openSurfaceAnimation: event.target.value })}
                            className="appearance-select"
                            disabled={!globalSettings?.enableAnimations}
                        >
                            <option value="morph">Card becomes window</option>
                            <option value="fade">Fade</option>
                            <option value="none">None</option>
                        </select>
                    </label>
                </div>
            </div>
        </div>
    );
}
