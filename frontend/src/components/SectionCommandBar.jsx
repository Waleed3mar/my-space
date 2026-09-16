import React from 'react';

export default function SectionCommandBar({
  children,
  collapsed = false,
  minimized = false,
  rounded = false,
  radius = 16,
  width = 1000,
  minWidth = '320px',
  maxWidth = 'calc(100% - 16px)',
  hidden = false,
  className = '',
  style = {},
  onToggleCollapse,
  collapseTitle,
  ...rest
}) {
  const resolvedWidth = typeof width === 'number' ? `${width}px` : width;
  const shellStyle = {
    width: resolvedWidth,
    minWidth,
    maxWidth,
    '--gallery-toolbar-radius': `${Math.max(0, Math.min(32, Number(radius) || 0))}px`,
    ...style,
  };

  return (
    <div
      className={`section-command-bar gallery-command-bar flex flex-col gap-2 p-2 ${rounded ? 'gallery-command-bar--rounded' : 'gallery-command-bar--square'} ${minimized ? 'is-minimized' : ''} ${hidden ? 'gallery-command-bar--viewer-hidden' : ''} ${className}`.trim()}
      style={shellStyle}
      {...rest}
    >
      {onToggleCollapse && (
        <button
          type="button"
          className="gallery-toolbar-collapse"
          onClick={onToggleCollapse}
          title={collapseTitle || (collapsed ? 'Show toolbar' : 'Hide toolbar')}
          aria-label={collapseTitle || (collapsed ? 'Show toolbar' : 'Hide toolbar')}
          aria-expanded={!collapsed}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            className={`w-3.5 h-3.5 transition-transform ${minimized ? 'rotate-180' : ''}`}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M5 15l7-7 7 7" />
          </svg>
        </button>
      )}
      {children}
    </div>
  );
}
