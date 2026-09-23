export const ui = {
  background: '#0f172a',
  backgroundDeep: '#0b1220',
  bar: 'rgba(15,23,42,0.88)',
  panel: 'rgba(15,23,42,0.94)',
  raised: 'rgba(30,41,59,0.82)',
  soft: 'rgba(30,41,59,0.48)',
  input: '#10192b',
  stroke: 'rgba(51,65,85,0.80)',
  hairline: 'rgba(51,65,85,0.40)',
  text: '#f1f5f9',
  textSecondary: '#94a3b8',
  textMuted: '#475569',
  textFaint: '#334155',
  accent: '#6366f1',
  operation: '#60a5fa',
  success: '#34d399',
  warning: '#fbbf24',
  error: '#fb7185',
  info: '#38bdf8',
} as const;

export const section = {
  home: '#f59e0b',
  gallery: '#38bdf8',
  data: '#22d3ee',
  sync: '#34d399',
  characters: '#fb7185',
  tags: '#22d3ee',
  albums: '#fbbf24',
  studios: '#a78bfa',
  settings: '#94a3b8',
} as const;

export const radius = {
  global: 0,
  xs: 0,
  sm: 0,
  md: 0,
  lg: 0,
  xl: 0,
  mediaCard: 8,
} as const;

export const motion = {
  fast: 140,
  standard: 220,
  pageSlide: 320,
  pageFade: 180,
  brandSweep: 14000,
  easing: [0.2, 0.8, 0.2, 1] as const,
  pageEasing: [0.22, 1, 0.36, 1] as const,
  navSpring: {
    stiffness: 430,
    damping: 34,
    mass: 0.72,
  },
} as const;

export function withAlpha(hex: string, alpha: number) {
  const normalized = hex.replace('#', '');
  if (normalized.length !== 6) return hex;
  const value = Math.max(0, Math.min(255, Math.round(alpha * 255)))
    .toString(16)
    .padStart(2, '0');
  return `#${normalized}${value}`;
}

export function getResponsiveLayout(width: number, height: number) {
  const shortest = Math.min(width, height);
  const isTablet = shortest >= 600;
  const isLandscape = width > height;
  const useBottomNav = width < 680;
  const isWide = width >= 980;
  return {
    isTablet,
    isLandscape,
    useBottomNav,
    isWide,
    contentPadding: width >= 1100 ? 28 : width >= 680 ? 22 : 14,
    contentMaxWidth: isWide ? 1240 : 980,
  };
}
