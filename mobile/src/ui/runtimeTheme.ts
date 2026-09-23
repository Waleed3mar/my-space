import type { PresentationSnapshot } from '../services/devicePreferencesService';
import { radius as staticRadius, section as staticSection, ui as staticUi } from './theme';

export type RuntimeThemeId = 'dark_default' | 'white_default' | 'apple_glass';
export type CardSurfaceStyle = 'bordered' | 'floating';
export type CardHoverStyle = 'none' | 'zoom' | 'lift' | 'glow';
export type RoundedOverride = 'inherit' | 'on' | 'off';

export type RuntimeUiTokens = { [Key in keyof typeof staticUi]: string };
export type RuntimeRadiusTokens = { [Key in keyof typeof staticRadius]: number };
export type RuntimeSectionTokens = { [Key in keyof typeof staticSection]: string } & {
  mods: string;
  tools: string;
  automation: string;
};

export type RuntimeBaseTokens = {
  root: string;
  panel: string;
  elevated: string;
  card: string;
  input: string;
  header: string;
  overlay: string;
  border: string;
  borderSubtle: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
};

export type RuntimeThemeEffects = {
  colorScheme: 'dark' | 'light';
  statusBarStyle: 'light-content' | 'dark-content';
  blur: number;
  panelBlur: number;
  glassBackground: string;
  accentGlow: string;
  shadowColor: string;
  shadowOpacity: number;
};

export type ResolvedRoundedUi = {
  enabled: boolean;
  configuredRadius: number;
  globalRadius: number;
  overrides: {
    activityBar: RoundedOverride;
    galleryToolbar: RoundedOverride;
    sectionToolbar: RoundedOverride;
  };
  componentRadius: {
    activityBar: number;
    galleryToolbar: number;
    sectionToolbar: number;
  };
};

export type ResolvedCardPresentation = {
  style: CardSurfaceStyle;
  hover: CardHoverStyle;
  radius: number;
  radiusInherited: boolean;
  configuredGlobalRadius: number;
};

export type RuntimeTheme = {
  id: RuntimeThemeId;
  base: RuntimeBaseTokens;
  ui: RuntimeUiTokens;
  section: RuntimeSectionTokens;
  radius: RuntimeRadiusTokens;
  effects: RuntimeThemeEffects;
  rounded: ResolvedRoundedUi;
  resolveCard: (sectionId?: string) => ResolvedCardPresentation;
};

const SECTION_TOKENS: RuntimeSectionTokens = {
  ...staticSection,
  mods: '#8b5cf6',
  tools: '#ec4899',
  automation: '#34d399',
};

const DARK_UI: RuntimeUiTokens = { ...staticUi };

const BASE_TOKENS: Record<RuntimeThemeId, RuntimeBaseTokens> = {
  dark_default: {
    root: '#0f172a',
    panel: 'rgba(0,0,0,0.50)',
    elevated: '#1e293b',
    card: 'rgba(15,23,42,0.95)',
    input: '#0f172a',
    header: 'rgba(15,23,42,0.92)',
    overlay: 'rgba(15,23,42,0.95)',
    border: 'rgba(51,65,85,0.80)',
    borderSubtle: 'rgba(51,65,85,0.40)',
    text: '#f1f5f9',
    textSecondary: '#94a3b8',
    textMuted: '#475569',
    accent: '#6366f1',
  },
  white_default: {
    root: '#f8fafc',
    panel: 'rgba(255,255,255,0.90)',
    elevated: '#ffffff',
    card: '#ffffff',
    input: '#f1f5f9',
    header: 'rgba(248,250,252,0.95)',
    overlay: 'rgba(255,255,255,0.95)',
    border: 'rgba(203,213,225,0.90)',
    borderSubtle: 'rgba(226,232,240,0.80)',
    text: '#0f172a',
    textSecondary: '#475569',
    textMuted: '#94a3b8',
    accent: '#4f46e5',
  },
  apple_glass: {
    root: '#050505',
    panel: 'rgba(255,255,255,0.06)',
    elevated: 'rgba(255,255,255,0.10)',
    card: 'rgba(255,255,255,0.04)',
    input: 'rgba(255,255,255,0.07)',
    header: 'rgba(0,0,0,0.40)',
    overlay: 'rgba(0,0,0,0.75)',
    border: 'rgba(255,255,255,0.12)',
    borderSubtle: 'rgba(255,255,255,0.06)',
    text: '#f5f5f7',
    textSecondary: 'rgba(235,235,245,0.60)',
    textMuted: 'rgba(235,235,245,0.30)',
    accent: 'rgba(10,132,255,0.90)',
  },
};

const WHITE_UI: RuntimeUiTokens = {
  background: '#f8fafc',
  backgroundDeep: '#eef2f7',
  bar: 'rgba(248,250,252,0.95)',
  panel: 'rgba(255,255,255,0.94)',
  raised: 'rgba(255,255,255,0.82)',
  soft: 'rgba(255,255,255,0.48)',
  input: '#f1f5f9',
  stroke: 'rgba(203,213,225,0.90)',
  hairline: 'rgba(226,232,240,0.80)',
  text: '#0f172a',
  textSecondary: '#475569',
  textMuted: '#94a3b8',
  textFaint: '#cbd5e1',
  accent: '#4f46e5',
  operation: staticUi.operation,
  success: staticUi.success,
  warning: staticUi.warning,
  error: staticUi.error,
  info: staticUi.info,
};

const APPLE_GLASS_UI: RuntimeUiTokens = {
  background: '#050505',
  backgroundDeep: '#000000',
  bar: 'rgba(0,0,0,0.40)',
  panel: 'rgba(255,255,255,0.06)',
  raised: 'rgba(255,255,255,0.10)',
  soft: 'rgba(255,255,255,0.06)',
  input: 'rgba(255,255,255,0.07)',
  stroke: 'rgba(255,255,255,0.12)',
  hairline: 'rgba(255,255,255,0.06)',
  text: '#f5f5f7',
  textSecondary: 'rgba(235,235,245,0.60)',
  textMuted: 'rgba(235,235,245,0.30)',
  textFaint: 'rgba(235,235,245,0.18)',
  // Keep the native accent as a six-digit colour so existing withAlpha() call
  // sites continue to work. Desktop renders the same RGB at 90% opacity.
  accent: '#0a84ff',
  operation: staticUi.operation,
  success: staticUi.success,
  warning: staticUi.warning,
  error: staticUi.error,
  info: staticUi.info,
};

const THEME_EFFECTS: Record<RuntimeThemeId, RuntimeThemeEffects> = {
  dark_default: {
    colorScheme: 'dark',
    statusBarStyle: 'light-content',
    blur: 0,
    panelBlur: 16,
    glassBackground: 'rgba(15,23,42,0.90)',
    accentGlow: 'rgba(99,102,241,0.30)',
    shadowColor: '#000000',
    shadowOpacity: 0.40,
  },
  white_default: {
    colorScheme: 'light',
    statusBarStyle: 'dark-content',
    blur: 0,
    panelBlur: 8,
    glassBackground: 'rgba(255,255,255,0.90)',
    accentGlow: 'rgba(79,70,229,0.20)',
    shadowColor: '#000000',
    shadowOpacity: 0.08,
  },
  apple_glass: {
    colorScheme: 'dark',
    statusBarStyle: 'light-content',
    blur: 40,
    panelBlur: 60,
    glassBackground: 'rgba(255,255,255,0.06)',
    accentGlow: 'rgba(10,132,255,0.35)',
    shadowColor: '#000000',
    shadowOpacity: 0.60,
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function clampNumber(value: unknown, min: number, max: number, fallback: number) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
}

function roundedOverride(value: unknown): RoundedOverride {
  return value === 'on' || value === 'off' ? value : 'inherit';
}

function cardSurfaceStyle(value: unknown, fallback: CardSurfaceStyle): CardSurfaceStyle {
  return value === 'floating' || value === 'bordered' ? value : fallback;
}

function cardHoverStyle(value: unknown, fallback: CardHoverStyle): CardHoverStyle {
  return value === 'none' || value === 'lift' || value === 'glow' || value === 'zoom' ? value : fallback;
}

export function normalizeThemeId(value: unknown): RuntimeThemeId {
  return value === 'white_default' || value === 'apple_glass' ? value : 'dark_default';
}

export function resolveRoundedUi(globalSettings: Record<string, unknown>): ResolvedRoundedUi {
  const rounded = isRecord(globalSettings.roundedUI) ? globalSettings.roundedUI : {};
  const overrides = isRecord(rounded.overrides) ? rounded.overrides : {};
  const configuredRadius = clampNumber(rounded.radius, 0, 32, 16);
  const enabled = rounded.enabled === true;
  const globalRadius = enabled ? configuredRadius : 0;
  const activityBar = roundedOverride(overrides.activityBar);
  const galleryToolbar = roundedOverride(overrides.galleryToolbar);
  const sectionToolbar = roundedOverride(overrides.sectionToolbar ?? overrides.galleryToolbar);
  const radiusFor = (override: RoundedOverride) => (
    override === 'on' ? configuredRadius : override === 'off' ? 0 : globalRadius
  );

  return {
    enabled,
    configuredRadius,
    globalRadius,
    overrides: { activityBar, galleryToolbar, sectionToolbar },
    componentRadius: {
      activityBar: radiusFor(activityBar),
      galleryToolbar: radiusFor(galleryToolbar),
      sectionToolbar: radiusFor(sectionToolbar),
    },
  };
}

export function resolveCardPresentation(
  globalSettings: Record<string, unknown>,
  rounded: ResolvedRoundedUi,
  sectionId?: string,
): ResolvedCardPresentation {
  const cardSettings = isRecord(globalSettings.cardPresentation) ? globalSettings.cardPresentation : {};
  const sections = isRecord(cardSettings.sections) ? cardSettings.sections : {};
  const sectionSettings = sectionId && isRecord(sections[sectionId]) ? sections[sectionId] : {};
  const globalStyle = cardSurfaceStyle(cardSettings.style, 'bordered');
  const globalHover = cardHoverStyle(cardSettings.hover, 'zoom');
  const style = sectionSettings.style === 'inherit'
    ? globalStyle
    : cardSurfaceStyle(sectionSettings.style, globalStyle);
  const hover = sectionSettings.hover === 'inherit'
    ? globalHover
    : cardHoverStyle(sectionSettings.hover, globalHover);
  const configuredGlobalRadius = clampNumber(cardSettings.radius, 0, 64, 16);
  const localRadius = sectionSettings.radius;
  const inheritsRadius = localRadius === undefined || localRadius === null || localRadius === 'inherit';

  // Matches frontend/src/utils/cardPresentation.js: card radius inherits the
  // effective Rounded UI radius unless the section has an explicit override.
  const resolvedRadius = inheritsRadius
    ? rounded.globalRadius
    : clampNumber(localRadius, 0, 64, configuredGlobalRadius);

  return {
    style,
    hover,
    radius: resolvedRadius,
    radiusInherited: inheritsRadius,
    configuredGlobalRadius,
  };
}

export function resolveRuntimeTheme(presentation: PresentationSnapshot): RuntimeTheme {
  const globalSettings = isRecord(presentation.globalSettings) ? presentation.globalSettings : {};
  const id = normalizeThemeId(globalSettings.theme);
  const rounded = resolveRoundedUi(globalSettings);
  const uiTokens = id === 'white_default'
    ? WHITE_UI
    : id === 'apple_glass'
      ? APPLE_GLASS_UI
      : DARK_UI;
  const radius: RuntimeRadiusTokens = {
    global: rounded.globalRadius,
    xs: rounded.globalRadius,
    sm: rounded.globalRadius,
    md: rounded.globalRadius,
    lg: rounded.globalRadius,
    xl: rounded.globalRadius,
    // Existing mobile Gallery defaults to 8px when no runtime presentation is
    // wired. Once runtime theme is used, mirror the desktop card resolver.
    mediaCard: resolveCardPresentation(globalSettings, rounded, 'gallery').radius,
  };

  return {
    id,
    base: { ...BASE_TOKENS[id] },
    ui: { ...uiTokens },
    section: { ...SECTION_TOKENS },
    radius,
    effects: { ...THEME_EFFECTS[id] },
    rounded,
    resolveCard: (sectionId?: string) => resolveCardPresentation(globalSettings, rounded, sectionId),
  };
}
