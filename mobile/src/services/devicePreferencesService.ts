import { getDesktopSetting } from './syncService';
import { getMeta, setMeta } from '../storage/database';

export type PreferenceMode = 'local' | 'desktop';
export type GalleryLayoutMode = 'masonry' | 'grid' | 'list';

export type GalleryPresentationSettings = {
  layoutMode: GalleryLayoutMode;
  cols: number;
  gap: number;
  zoom: number;
  itemPadding: number;
  mediaBorderRadius: number;
  isBlurred: boolean;
  showMediaName: boolean;
  hoverAutoplay: boolean;
  showBottomBar: boolean;
  topBarWidth: number;
  topBarHeight: number;
  bottomBarHeight: number;
};

export type PresentationSnapshot = {
  globalSettings: Record<string, unknown>;
  gallerySettings: GalleryPresentationSettings;
  sectionViewSettings: Record<string, unknown>;
};

export type HomeConfig = {
  background?: Record<string, unknown>;
  page?: {
    showToolbar?: boolean;
    showStatusBar?: boolean;
    showBackground?: boolean;
    shortcuts?: Record<string, string>;
    [key: string]: unknown;
  };
  sections?: unknown[];
  welcomeTitle?: string;
  welcomeSubtitle?: string;
  canvasDocument?: Record<string, unknown>;
  [key: string]: unknown;
};

export type ResolvedPreferences = {
  appearanceMode: PreferenceMode;
  homeMode: PreferenceMode;
  sectionSwipeNavigationEnabled: boolean;
  presentation: PresentationSnapshot;
  home: HomeConfig;
  desktopPresentationAvailable: boolean;
  desktopHomeAvailable: boolean;
};

const PRESENTATION_MODE_KEY = 'preferences.presentation.mode.v1';
const PRESENTATION_LOCAL_KEY = 'preferences.presentation.local.v1';
const PRESENTATION_DESKTOP_CACHE_KEY = 'preferences.presentation.desktop_cache.v1';
const HOME_MODE_KEY = 'preferences.home.mode.v1';
const HOME_LOCAL_KEY = 'preferences.home.local.v1';
const HOME_DESKTOP_CACHE_KEY = 'preferences.home.desktop_cache.v1';
const SECTION_SWIPE_NAVIGATION_KEY = 'preferences.navigation.section_swipe.v1';

export const DEFAULT_PRESENTATION: PresentationSnapshot = {
  globalSettings: {
    language: 'en',
    theme: 'dark_default',
    enableAnimations: true,
    navCardAnimation: 'slide',
    pageTransitionAnimation: 'slide',
    brandNeonAnimation: true,
    brandAnimationMode: 'sweep',
    brandAnimationDuration: 14,
    brandText: 'MY SPACE',
    viewerZoomMode: 'fit',
    openSurfaceAnimation: 'morph',
    roundedUI: { enabled: false, radius: 16, overrides: {} },
  },
  gallerySettings: {
    layoutMode: 'masonry',
    cols: 4,
    gap: 16,
    zoom: 100,
    itemPadding: 8,
    mediaBorderRadius: 0,
    isBlurred: false,
    showMediaName: true,
    hoverAutoplay: true,
    showBottomBar: true,
    topBarWidth: 1000,
    topBarHeight: 64,
    bottomBarHeight: 40,
  },
  sectionViewSettings: {},
};

export const DEFAULT_HOME_CONFIG: HomeConfig = {
  background: { type: 'particles' },
  page: {
    showToolbar: true,
    showStatusBar: true,
    showBackground: true,
    shortcuts: {
      delete: 'Delete',
      duplicate: 'Ctrl+D',
      group: 'Ctrl+G',
      ungroup: 'Ctrl+Shift+G',
      save: 'Ctrl+S',
      deselect: 'Escape',
    },
  },
  sections: [],
  welcomeTitle: 'Welcome to Workspace',
  welcomeSubtitle: 'Immerse yourself in your infinite library',
};

function parseJson<T>(value: string | null, fallback: T): T {
  if (!value) return fallback;
  try {
    const parsed = JSON.parse(value) as T;
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function normalizePresentation(value: Partial<PresentationSnapshot> | null | undefined): PresentationSnapshot {
  const gallery = value?.gallerySettings ?? ({} as Partial<GalleryPresentationSettings>);
  return {
    globalSettings: {
      ...DEFAULT_PRESENTATION.globalSettings,
      ...(value?.globalSettings ?? {}),
    },
    gallerySettings: {
      ...DEFAULT_PRESENTATION.gallerySettings,
      ...gallery,
      layoutMode: ['masonry', 'grid', 'list'].includes(String(gallery.layoutMode))
        ? gallery.layoutMode as GalleryLayoutMode
        : DEFAULT_PRESENTATION.gallerySettings.layoutMode,
      cols: Math.max(1, Math.min(12, Number(gallery.cols ?? DEFAULT_PRESENTATION.gallerySettings.cols))),
      gap: Math.max(0, Math.min(64, Number(gallery.gap ?? DEFAULT_PRESENTATION.gallerySettings.gap))),
      zoom: Math.max(50, Math.min(180, Number(gallery.zoom ?? DEFAULT_PRESENTATION.gallerySettings.zoom))),
      itemPadding: Math.max(0, Math.min(32, Number(gallery.itemPadding ?? DEFAULT_PRESENTATION.gallerySettings.itemPadding))),
      mediaBorderRadius: Math.max(0, Math.min(64, Number(gallery.mediaBorderRadius ?? DEFAULT_PRESENTATION.gallerySettings.mediaBorderRadius))),
      topBarWidth: Math.max(320, Math.min(2000, Number(gallery.topBarWidth ?? DEFAULT_PRESENTATION.gallerySettings.topBarWidth))),
      topBarHeight: Math.max(40, Math.min(200, Number(gallery.topBarHeight ?? DEFAULT_PRESENTATION.gallerySettings.topBarHeight))),
      bottomBarHeight: Math.max(20, Math.min(150, Number(gallery.bottomBarHeight ?? DEFAULT_PRESENTATION.gallerySettings.bottomBarHeight))),
    },
    sectionViewSettings: {
      ...(value?.sectionViewSettings ?? {}),
    },
  };
}

function normalizeHome(value: HomeConfig | null | undefined): HomeConfig {
  return {
    ...DEFAULT_HOME_CONFIG,
    ...(value ?? {}),
    background: {
      ...DEFAULT_HOME_CONFIG.background,
      ...(value?.background ?? {}),
    },
    page: {
      ...DEFAULT_HOME_CONFIG.page,
      ...(value?.page ?? {}),
      shortcuts: {
        ...DEFAULT_HOME_CONFIG.page?.shortcuts,
        ...(value?.page?.shortcuts ?? {}),
      },
    },
  };
}

async function readMode(key: string): Promise<PreferenceMode> {
  return (await getMeta(key)) === 'desktop' ? 'desktop' : 'local';
}

export async function loadLocalPresentation() {
  return normalizePresentation(parseJson<PresentationSnapshot | null>(await getMeta(PRESENTATION_LOCAL_KEY), null));
}

export async function saveLocalPresentation(snapshot: PresentationSnapshot) {
  const normalized = normalizePresentation(snapshot);
  await setMeta(PRESENTATION_LOCAL_KEY, JSON.stringify(normalized));
  return normalized;
}

export async function patchLocalGallerySettings(patch: Partial<GalleryPresentationSettings>) {
  const local = await loadLocalPresentation();
  return saveLocalPresentation({
    ...local,
    gallerySettings: {
      ...local.gallerySettings,
      ...patch,
    },
  });
}

export async function patchLocalGlobalSettings(patch: Record<string, unknown>) {
  const local = await loadLocalPresentation();
  return saveLocalPresentation({
    ...local,
    globalSettings: {
      ...local.globalSettings,
      ...patch,
    },
  });
}

export async function patchLocalSectionViewSettings(sectionId: string, patch: Record<string, unknown>) {
  const local = await loadLocalPresentation();
  const current = local.sectionViewSettings[sectionId];
  const section = current && typeof current === 'object' && !Array.isArray(current)
    ? current as Record<string, unknown>
    : {};
  return saveLocalPresentation({
    ...local,
    sectionViewSettings: {
      ...local.sectionViewSettings,
      [sectionId]: {
        ...section,
        ...patch,
      },
    },
  });
}

export async function setAppearancePreferenceMode(mode: PreferenceMode) {
  await setMeta(PRESENTATION_MODE_KEY, mode);
}

export async function refreshDesktopPresentation() {
  const remote = await getDesktopSetting('presentation_config');
  const parsed = parseJson<PresentationSnapshot | null>(remote.value, null);
  if (!parsed) throw new Error('Desktop presentation settings have not been published yet.');
  const normalized = normalizePresentation(parsed);
  await setMeta(PRESENTATION_DESKTOP_CACHE_KEY, JSON.stringify(normalized));
  return normalized;
}

export async function loadLocalHome() {
  return normalizeHome(parseJson<HomeConfig | null>(await getMeta(HOME_LOCAL_KEY), null));
}

export async function saveLocalHome(config: HomeConfig) {
  const normalized = normalizeHome(config);
  await setMeta(HOME_LOCAL_KEY, JSON.stringify(normalized));
  return normalized;
}

export async function setHomePreferenceMode(mode: PreferenceMode) {
  await setMeta(HOME_MODE_KEY, mode);
}

export async function setSectionSwipeNavigationEnabled(enabled: boolean) {
  await setMeta(SECTION_SWIPE_NAVIGATION_KEY, enabled ? '1' : '0');
}

async function loadSectionSwipeNavigationEnabled() {
  return (await getMeta(SECTION_SWIPE_NAVIGATION_KEY)) !== '0';
}

export async function refreshDesktopHome() {
  const remote = await getDesktopSetting('home_config');
  const parsed = parseJson<HomeConfig | null>(remote.value, null);
  if (!parsed) throw new Error('Desktop Home has no saved configuration yet.');
  const normalized = normalizeHome(parsed);
  await setMeta(HOME_DESKTOP_CACHE_KEY, JSON.stringify(normalized));
  return normalized;
}

export async function loadResolvedPreferences(options?: { refreshDesktop?: boolean }): Promise<ResolvedPreferences> {
  const [appearanceMode, homeMode, sectionSwipeNavigationEnabled, localPresentation, localHome] = await Promise.all([
    readMode(PRESENTATION_MODE_KEY),
    readMode(HOME_MODE_KEY),
    loadSectionSwipeNavigationEnabled(),
    loadLocalPresentation(),
    loadLocalHome(),
  ]);

  let desktopPresentation = normalizePresentation(
    parseJson<PresentationSnapshot | null>(await getMeta(PRESENTATION_DESKTOP_CACHE_KEY), null),
  );
  let desktopHome = normalizeHome(parseJson<HomeConfig | null>(await getMeta(HOME_DESKTOP_CACHE_KEY), null));
  let desktopPresentationAvailable = Boolean(await getMeta(PRESENTATION_DESKTOP_CACHE_KEY));
  let desktopHomeAvailable = Boolean(await getMeta(HOME_DESKTOP_CACHE_KEY));

  if (options?.refreshDesktop && appearanceMode === 'desktop') {
    try {
      desktopPresentation = await refreshDesktopPresentation();
      desktopPresentationAvailable = true;
    } catch {
      // Keep the last cached desktop presentation when the peer is temporarily offline.
    }
  }
  if (options?.refreshDesktop && homeMode === 'desktop') {
    try {
      desktopHome = await refreshDesktopHome();
      desktopHomeAvailable = true;
    } catch {
      // Keep the last cached desktop Home when the peer is temporarily offline.
    }
  }

  return {
    appearanceMode,
    homeMode,
    sectionSwipeNavigationEnabled,
    presentation: appearanceMode === 'desktop' && desktopPresentationAvailable ? desktopPresentation : localPresentation,
    home: homeMode === 'desktop' && desktopHomeAvailable ? desktopHome : localHome,
    desktopPresentationAvailable,
    desktopHomeAvailable,
  };
}
