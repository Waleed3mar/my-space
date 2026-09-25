import { useEffect, useMemo, useState } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';

import type { HomeConfig, PreferenceMode } from '../services/devicePreferencesService';
import { getDesktopMediaThumbnailUri } from '../services/syncService';
import { useRuntimeTheme } from '../ui/RuntimeThemeProvider';
import { section, ui, withAlpha } from '../ui/theme';

type HomeScreenProps = {
  config: HomeConfig;
  mode: PreferenceMode;
  desktopAvailable: boolean;
  onModeChange: (mode: PreferenceMode) => Promise<void>;
  onSaveLocal: (config: HomeConfig) => Promise<void>;
  onRefreshDesktop: () => Promise<void>;
};

const BACKGROUND_TYPES = ['particles', 'none', 'video', 'gif', 'album'] as const;
type CanvasBreakpoint = 'desktop' | 'tablet' | 'mobile';

type CanvasItem = {
  id: string;
  type: string;
  name?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  z?: number;
  rotation?: number;
  hidden?: boolean;
  visibility?: Partial<Record<CanvasBreakpoint, boolean>>;
  style?: Record<string, unknown>;
  textStyle?: Record<string, unknown>;
  content?: string;
  title?: string;
  source?: { kind?: string; mediaIds?: Array<string | number> };
  presentation?: Record<string, unknown>;
};

type CanvasScene = {
  id: string;
  name?: string;
  width?: number;
  height?: number;
  items?: CanvasItem[];
  layouts?: Partial<Record<'tablet' | 'mobile', {
    width?: number;
    height?: number;
    geometry?: Record<string, { x?: number; y?: number; width?: number; height?: number }>;
  }>>;
};

type CanvasDocument = {
  schemaVersion?: number;
  activeSceneId?: string;
  scenes?: CanvasScene[];
};

export function HomeScreen({
  config,
  mode,
  desktopAvailable,
  onModeChange,
  onSaveLocal,
  onRefreshDesktop,
}: HomeScreenProps) {
  const { width } = useWindowDimensions();
  const theme = useRuntimeTheme();
  const compact = width < 760;
  const synced = mode === 'desktop';
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const page = config.page ?? {};
  const background = config.background ?? { type: 'particles' };
  const canvasDocument = (config.canvasDocument && typeof config.canvasDocument === 'object'
    ? config.canvasDocument
    : null) as CanvasDocument | null;
  const activeScene = useMemo(() => {
    const scenes = Array.isArray(canvasDocument?.scenes) ? canvasDocument.scenes : [];
    return scenes.find((scene) => scene.id === canvasDocument?.activeSceneId) ?? scenes[0] ?? null;
  }, [canvasDocument]);

  const status = useMemo(
    () => synced
      ? desktopAvailable
        ? 'Desktop Home is active. Your tablet Home remains saved separately.'
        : 'Desktop mode is saved. Connect once to refresh it; your tablet copy stays visible until a desktop Home is available.'
      : 'Tablet Home is active. Desktop Home is left unchanged.',
    [desktopAvailable, synced],
  );

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    try {
      await action();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function patchLocal(patch: Partial<HomeConfig>) {
    if (synced) return;
    await run(() => onSaveLocal({ ...config, ...patch }));
  }

  async function patchPage(patch: NonNullable<HomeConfig['page']>) {
    await patchLocal({ page: { ...page, ...patch } });
  }

  return (
    <View style={[styles.root, { backgroundColor: theme.ui.background }]}>
      {page.showBackground !== false ? (
        <View pointerEvents="none" style={styles.background}>
          <View style={styles.glowA} />
          <View style={styles.glowB} />
        </View>
      ) : null}

      <ScrollView contentContainerStyle={[styles.content, compact && styles.contentCompact]}>
        <View style={styles.topRow}>
          <View style={styles.heading}>
            <Text style={[styles.eyebrow, { color: theme.section.home }]}>HOME</Text>
            <Text style={[styles.title, { color: theme.ui.text }]}>{String(config.welcomeTitle || 'Welcome to Workspace')}</Text>
            <Text style={[styles.subtitle, { color: theme.ui.textSecondary }]}>{String(config.welcomeSubtitle || 'Immerse yourself in your infinite library')}</Text>
          </View>
          <View style={[styles.modeBox, { backgroundColor: theme.ui.panel, borderColor: theme.ui.hairline, borderRadius: theme.radius.global }]}>
            <Text style={[styles.modeLabel, { color: theme.ui.textMuted }]}>DESKTOP SYNC</Text>
            <View style={styles.modeRow}>
              <Text style={[styles.modeValue, { color: synced ? theme.section.home : theme.ui.textSecondary }]}>
                {synced ? 'Desktop' : 'Tablet'}
              </Text>
              <Switch
                value={synced}
                disabled={busy}
                onValueChange={(value) => run(() => onModeChange(value ? 'desktop' : 'local'))}
                trackColor={{ false: theme.ui.stroke, true: withAlpha(theme.section.home, 0.55) }}
                thumbColor={synced ? theme.section.home : theme.ui.textSecondary}
              />
            </View>
            {synced ? (
              <Pressable disabled={busy} onPress={() => run(onRefreshDesktop)} style={styles.refreshButton}>
                <Text style={[styles.refreshText, { color: theme.section.home }]}>Refresh desktop Home</Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        <View style={[styles.notice, { backgroundColor: theme.ui.soft, borderColor: theme.ui.hairline, borderRadius: theme.radius.global }]}>
          <Text style={[styles.noticeText, { color: theme.ui.textSecondary }]}>{status}</Text>
          {message ? <Text style={styles.errorText}>{message}</Text> : null}
        </View>

        <View style={styles.workspace}>
          {activeScene ? (
            <HomeCanvasStage
              scene={activeScene}
              viewportWidth={compact ? Math.max(320, width - 28) : Math.max(440, Math.round(width * 0.62))}
              breakpoint={width <= 600 ? 'mobile' : width <= 1100 ? 'tablet' : 'desktop'}
              background={background}
              page={page}
            />
          ) : (
            <View style={styles.preview}>
              <Text style={styles.previewEyebrow}>{synced ? 'DESKTOP HOME' : 'TABLET HOME'}</Text>
              <Text style={styles.previewTitle}>{String(config.welcomeTitle || 'Welcome to Workspace')}</Text>
              <Text style={styles.previewSubtitle}>{String(config.welcomeSubtitle || '')}</Text>
              <View style={styles.previewStats}>
                <View style={styles.statChip}><Text style={styles.statValue}>{Array.isArray(config.sections) ? config.sections.length : 0}</Text><Text style={styles.statLabel}>Sections</Text></View>
                <View style={styles.statChip}><Text style={styles.statValue}>{String(background.type || 'particles')}</Text><Text style={styles.statLabel}>Background</Text></View>
                <View style={styles.statChip}><Text style={styles.statValue}>Classic</Text><Text style={styles.statLabel}>Layout</Text></View>
              </View>
            </View>
          )}

          <View style={[styles.editor, { backgroundColor: theme.ui.panel, borderColor: theme.ui.hairline, borderRadius: theme.radius.global }]}>
            <Text style={[styles.panelTitle, { color: theme.ui.text }]}>Home options</Text>
            <Text style={[styles.panelHint, { color: theme.ui.textMuted }]}>
              {synced ? 'Desktop-synced values are read-only here. Turn sync off to restore and edit the saved tablet version.' : 'These changes are stored only for this tablet.'}
            </Text>

            <Field label="Welcome title">
              <TextInput
                editable={!synced && !busy}
                value={String(config.welcomeTitle || '')}
                onChangeText={(value) => patchLocal({ welcomeTitle: value })}
                style={[styles.input, { backgroundColor: theme.ui.input, borderColor: theme.ui.stroke, color: theme.ui.text }, synced && styles.disabled]}
                placeholderTextColor={theme.ui.textMuted}
              />
            </Field>
            <Field label="Welcome subtitle">
              <TextInput
                editable={!synced && !busy}
                value={String(config.welcomeSubtitle || '')}
                onChangeText={(value) => patchLocal({ welcomeSubtitle: value })}
                style={[styles.input, { backgroundColor: theme.ui.input, borderColor: theme.ui.stroke, color: theme.ui.text }, synced && styles.disabled]}
                placeholderTextColor={theme.ui.textMuted}
              />
            </Field>

            <Field label="Background">
              <View style={styles.chips}>
                {BACKGROUND_TYPES.map((type) => {
                  const active = background.type === type;
                  return (
                    <Pressable
                      key={type}
                      disabled={synced || busy}
                      onPress={() => patchLocal({ background: { ...background, type } })}
                      style={[styles.chip, active && styles.chipActive, synced && styles.disabled]}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>{type}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </Field>

            <ToggleRow
              label="Top toolbar"
              value={page.showToolbar !== false}
              disabled={synced || busy}
              onChange={(value) => patchPage({ showToolbar: value })}
            />
            <ToggleRow
              label="Status bar"
              value={page.showStatusBar !== false}
              disabled={synced || busy}
              onChange={(value) => patchPage({ showStatusBar: value })}
            />
            <ToggleRow
              label="Dynamic background"
              value={page.showBackground !== false}
              disabled={synced || busy}
              onChange={(value) => patchPage({ showBackground: value })}
            />
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

function HomeCanvasStage({
  scene,
  viewportWidth,
  breakpoint,
  background,
  page,
}: {
  scene: CanvasScene;
  viewportWidth: number;
  breakpoint: CanvasBreakpoint;
  background: Record<string, unknown>;
  page: NonNullable<HomeConfig['page']>;
}) {
  const baseWidth = Math.max(320, Number(scene.width) || 1600);
  const baseHeight = Math.max(480, Number(scene.height) || 960);
  const storedLayout = breakpoint === 'desktop' ? null : scene.layouts?.[breakpoint];
  const sceneWidth = breakpoint === 'desktop'
    ? baseWidth
    : Math.max(320, Number(storedLayout?.width) || Math.min(baseWidth, breakpoint === 'mobile' ? 360 : 800));
  const generatedScale = Math.min(1, sceneWidth / baseWidth);
  const visibleItems = (Array.isArray(scene.items) ? scene.items : []).filter((item) => (
    !item.hidden && item.visibility?.[breakpoint] !== false
  ));
  const geometryFor = (item: CanvasItem) => {
    const stored = breakpoint === 'desktop' ? null : storedLayout?.geometry?.[item.id];
    return {
      x: Math.max(0, Number(stored?.x ?? (breakpoint === 'desktop' ? item.x : Number(item.x || 0) * generatedScale)) || 0),
      y: Math.max(0, Number(stored?.y ?? (breakpoint === 'desktop' ? item.y : Number(item.y || 0) * generatedScale)) || 0),
      width: Math.max(8, Number(stored?.width ?? (breakpoint === 'desktop' ? item.width : Number(item.width || 320) * generatedScale)) || 320),
      height: Math.max(8, Number(stored?.height ?? (breakpoint === 'desktop' ? item.height : Number(item.height || 192) * generatedScale)) || 192),
    };
  };
  const contentBottom = visibleItems.reduce((max, item) => {
    const geometry = geometryFor(item);
    return Math.max(max, geometry.y + geometry.height);
  }, 0);
  const sceneHeight = breakpoint === 'desktop'
    ? baseHeight
    : Math.max(
      breakpoint === 'mobile' ? 800 : 900,
      Number(storedLayout?.height) || Math.round(baseHeight * generatedScale),
      contentBottom + 64,
    );
  const stageScale = Math.min(1, viewportWidth / sceneWidth);
  const stageWidth = sceneWidth * stageScale;
  const stageHeight = sceneHeight * stageScale;

  return (
    <View style={[styles.canvasFrame, { width: stageWidth }]}>
      {page.showToolbar !== false ? (
        <View style={styles.canvasToolbar}>
          <Text style={styles.canvasToolbarLabel}>HOME</Text>
          <Text style={styles.canvasToolbarMeta}>{breakpoint.toUpperCase()} · {Math.round(stageScale * 100)}%</Text>
        </View>
      ) : null}
      <View style={[styles.canvasViewport, { width: stageWidth, height: stageHeight }]}>
        {page.showBackground !== false ? <HomeCanvasBackground background={background} /> : null}
        <View
          style={[
            styles.canvasScene,
            {
              width: sceneWidth,
              height: sceneHeight,
              transform: [{ scale: stageScale }],
              left: -(sceneWidth - stageWidth) / 2,
              top: -(sceneHeight - stageHeight) / 2,
            },
          ]}
        >
          {visibleItems
            .slice()
            .sort((a, b) => Number(a.z || 0) - Number(b.z || 0))
            .map((item) => (
              <HomeCanvasItemView key={item.id} item={item} geometry={geometryFor(item)} />
            ))}
        </View>
      </View>
      {page.showStatusBar !== false ? (
        <View style={styles.canvasStatusBar}>
          <Text style={styles.canvasStatusText}>Scene: {scene.name || scene.id}</Text>
          <Text style={styles.canvasStatusText}>{visibleItems.length} items · schema v7</Text>
        </View>
      ) : null}
    </View>
  );
}

function safeCanvasColor(value: unknown, fallback: string) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (/^#[0-9a-f]{3,8}$/i.test(text) || /^rgba?\(/i.test(text) || text === 'transparent') return text;
  return fallback;
}

function HomeCanvasItemView({
  item,
  geometry,
}: {
  item: CanvasItem;
  geometry: { x: number; y: number; width: number; height: number };
}) {
  const itemStyle = item.style ?? {};
  const borderWidth = Math.max(0, Number(itemStyle.borderWidth ?? 0) || 0);
  const commonStyle = {
    position: 'absolute' as const,
    left: geometry.x,
    top: geometry.y,
    width: geometry.width,
    height: geometry.height,
    zIndex: Math.round(Number(item.z || 0)),
    opacity: Math.max(0, Math.min(1, Number(itemStyle.opacity ?? 1) || 0)),
    borderWidth,
    borderColor: safeCanvasColor(itemStyle.borderColor, borderWidth ? ui.stroke : 'transparent'),
    borderRadius: Math.max(0, Number(itemStyle.radius ?? 0) || 0),
    backgroundColor: safeCanvasColor(
      itemStyle.background,
      item.type === 'text' ? 'transparent' : withAlpha(ui.raised.slice(0, 7), 0.88),
    ),
    transform: [{ rotate: (Number(item.rotation || 0) || 0) + 'deg' }],
    overflow: 'hidden' as const,
  };

  if (item.type === 'text') {
    const fontSize = Math.max(8, Number(itemStyle.fontSize ?? item.textStyle?.fontSize ?? 30) || 30);
    const fontWeight = String(itemStyle.fontWeight ?? item.textStyle?.fontWeight ?? 700);
    const textAlign = ['center', 'right', 'justify'].includes(String(itemStyle.textAlign))
      ? String(itemStyle.textAlign)
      : 'left';
    return (
      <View style={[commonStyle, styles.canvasTextItem]}>
        <Text
          numberOfLines={4}
          style={{
            color: safeCanvasColor(itemStyle.color ?? item.textStyle?.color, ui.text),
            fontSize,
            fontWeight: (/^[1-9]00$/.test(fontWeight) ? fontWeight : '700') as '700',
            textAlign: textAlign as 'left' | 'center' | 'right' | 'justify',
          }}
        >
          {item.content || item.name || 'Text'}
        </Text>
      </View>
    );
  }

  if (item.type === 'widget') {
    return (
      <View style={commonStyle}>
        <HomeMediaWidget item={item} />
      </View>
    );
  }

  if (item.type === 'shortcut') {
    return (
      <View style={[commonStyle, styles.canvasCenteredItem]}>
        <Text style={styles.canvasShortcutTitle}>{item.title || item.name || 'Shortcut'}</Text>
        <Text style={styles.canvasShortcutMeta}>OPEN</Text>
      </View>
    );
  }

  if (item.type === 'shape' || item.type === 'container') {
    return (
      <View style={[commonStyle, styles.canvasCenteredItem]}>
        {item.name ? <Text style={styles.canvasShapeLabel}>{item.name}</Text> : null}
      </View>
    );
  }

  return (
    <View style={[commonStyle, styles.canvasCenteredItem]}>
      <Text style={styles.canvasShapeLabel}>{item.name || item.type}</Text>
    </View>
  );
}

function HomeMediaWidget({ item }: { item: CanvasItem }) {
  const ids = Array.isArray(item.source?.mediaIds) ? item.source.mediaIds : [];
  const presentation = item.presentation ?? {};
  const displayMode = String(presentation.displayMode || 'single');
  const limit = displayMode === 'grid'
    ? Math.max(1, Math.min(12, Number(presentation.gridLimit || 12)))
    : displayMode === 'mosaic'
      ? Math.max(1, Math.min(12, Number(presentation.mosaicLimit || 12)))
      : 1;
  const selectedIds = ids.slice(0, limit);
  const [uris, setUris] = useState<Array<string | null>>([]);
  const [slideIndex, setSlideIndex] = useState(0);

  useEffect(() => {
    let active = true;
    if (!selectedIds.length) {
      setUris([]);
      return () => {
        active = false;
      };
    }
    Promise.all(selectedIds.map((id) => getDesktopMediaThumbnailUri(id, 640)))
      .then((next) => {
        if (active) setUris(next);
      })
      .catch(() => {
        if (active) setUris([]);
      });
    return () => {
      active = false;
    };
  }, [selectedIds.map(String).join('|')]);

  useEffect(() => {
    if (displayMode !== 'slideshow' || ids.length <= 1 || presentation.autoPlay === false) return undefined;
    const interval = Math.max(1000, Number(presentation.intervalMs || presentation.timing && (presentation.timing as Record<string, unknown>).fixedMs || 5000));
    const timer = setInterval(() => setSlideIndex((value) => (value + 1) % Math.min(ids.length, 50)), interval);
    return () => clearInterval(timer);
  }, [displayMode, ids.length, presentation]);

  const [slideUri, setSlideUri] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    if (displayMode !== 'slideshow' || !ids.length) {
      setSlideUri(null);
      return () => {
        active = false;
      };
    }
    getDesktopMediaThumbnailUri(ids[slideIndex % ids.length], 800).then((uri) => {
      if (active) setSlideUri(uri);
    }).catch(() => undefined);
    return () => {
      active = false;
    };
  }, [displayMode, ids, slideIndex]);

  if (!ids.length) {
    return (
      <View style={styles.widgetEmpty}>
        <Text style={styles.widgetEmptyTitle}>{item.title || 'Media Widget'}</Text>
        <Text style={styles.widgetEmptyMeta}>No media assigned</Text>
      </View>
    );
  }

  if (displayMode === 'grid' || displayMode === 'mosaic' || displayMode === 'entity-list') {
    if (displayMode === 'entity-list') {
      return (
        <View style={styles.widgetEmpty}>
          <Text style={styles.widgetEmptyTitle}>{item.title || 'Entity List'}</Text>
          <Text style={styles.widgetEmptyMeta}>ENTITY LIST · {String(presentation.entityType || 'tag').toUpperCase()}</Text>
        </View>
      );
    }
    const columns = displayMode === 'mosaic' ? 3 : Math.max(2, Math.ceil(Math.sqrt(Math.max(1, selectedIds.length))));
    return (
      <View style={styles.widgetGrid}>
        {selectedIds.map((id, index) => (
          <View
            key={String(id)}
            style={{
              width: `${100 / columns}%` as `${number}%`,
              height: `${100 / Math.ceil(selectedIds.length / columns)}%` as `${number}%`,
              padding: 1,
            }}
          >
            {uris[index] ? <Image source={{ uri: uris[index] as string }} resizeMode="cover" style={styles.widgetImage} /> : <View style={styles.widgetImagePlaceholder} />}
          </View>
        ))}
      </View>
    );
  }

  const primaryUri = displayMode === 'slideshow' ? slideUri : uris[0];
  return (
    <View style={styles.widgetSingle}>
      {primaryUri ? <Image source={{ uri: primaryUri }} resizeMode="cover" style={styles.widgetImage} /> : <View style={styles.widgetImagePlaceholder} />}
      {item.title ? (
        <View style={styles.widgetTitleBar}>
          <Text numberOfLines={1} style={styles.widgetTitleText}>{item.title}</Text>
          <Text style={styles.widgetModeText}>{displayMode.toUpperCase()}</Text>
        </View>
      ) : null}
    </View>
  );
}

function HomeCanvasBackground({ background }: { background: Record<string, unknown> }) {
  const mediaId = background.mediaId;
  const [uri, setUri] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    if (mediaId === undefined || mediaId === null) {
      setUri(null);
      return () => {
        active = false;
      };
    }
    getDesktopMediaThumbnailUri(String(mediaId), 960).then((value) => {
      if (active) setUri(value);
    }).catch(() => undefined);
    return () => {
      active = false;
    };
  }, [mediaId]);

  if (uri) {
    return (
      <View pointerEvents="none" style={styles.canvasBackgroundImage}>
        <Image source={{ uri }} resizeMode="cover" style={styles.widgetImage} />
      </View>
    );
  }
  if (background.type === 'none') return null;
  return (
    <View pointerEvents="none" style={styles.canvasBackgroundFallback}>
      <View style={styles.canvasBackgroundGlowA} />
      <View style={styles.canvasBackgroundGlowB} />
    </View>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  const theme = useRuntimeTheme();
  return (
    <View style={[styles.field, { borderTopColor: theme.ui.hairline }]}>
      <Text style={[styles.fieldLabel, { color: theme.ui.textSecondary }]}>{label}</Text>
      {children}
    </View>
  );
}

function ToggleRow({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: boolean;
  disabled: boolean;
  onChange: (value: boolean) => void;
}) {
  const theme = useRuntimeTheme();
  return (
    <View style={[styles.toggleRow, { borderTopColor: theme.ui.hairline }]}>
      <Text style={[styles.toggleLabel, { color: theme.ui.textSecondary }]}>{label}</Text>
      <Switch
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        trackColor={{ false: theme.ui.stroke, true: withAlpha(theme.section.home, 0.5) }}
        thumbColor={value ? theme.section.home : theme.ui.textSecondary}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: ui.background, overflow: 'hidden' },
  background: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: ui.backgroundDeep, opacity: 0.95 },
  glowA: { position: 'absolute', width: 420, height: 420, left: -120, top: -150, borderRadius: 210, backgroundColor: withAlpha(section.home, 0.11) },
  glowB: { position: 'absolute', width: 520, height: 520, right: -180, bottom: -220, borderRadius: 260, backgroundColor: withAlpha(ui.accent, 0.08) },
  content: { minHeight: '100%', paddingHorizontal: 28, paddingTop: 24, paddingBottom: 76 },
  contentCompact: { paddingHorizontal: 14, paddingTop: 16 },
  topRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 18 },
  heading: { flex: 1, minWidth: 260 },
  eyebrow: { color: section.home, fontSize: 9, fontWeight: '900', letterSpacing: 1.6 },
  title: { color: ui.text, fontSize: 28, fontWeight: '800', marginTop: 7 },
  subtitle: { color: ui.textSecondary, fontSize: 12, marginTop: 6 },
  modeBox: { minWidth: 220, padding: 12, borderWidth: 1, borderColor: ui.hairline, backgroundColor: ui.panel },
  modeLabel: { color: ui.textMuted, fontSize: 8, fontWeight: '900', letterSpacing: 1.2 },
  modeRow: { marginTop: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 14 },
  modeValue: { color: ui.textSecondary, fontSize: 12, fontWeight: '800' },
  refreshButton: { marginTop: 7, minHeight: 30, justifyContent: 'center', borderTopWidth: 1, borderTopColor: ui.hairline },
  refreshText: { color: section.home, fontSize: 9, fontWeight: '800' },
  notice: { marginTop: 16, paddingHorizontal: 12, paddingVertical: 9, borderWidth: 1, borderColor: ui.hairline, backgroundColor: ui.soft, gap: 4 },
  noticeText: { color: ui.textSecondary, fontSize: 10 },
  errorText: { color: ui.error, fontSize: 9 },
  workspace: { marginTop: 18, flexDirection: 'row', flexWrap: 'wrap', gap: 16 },
  preview: { flex: 2, minWidth: 300, minHeight: 330, padding: 24, justifyContent: 'center', borderWidth: 1, borderColor: withAlpha(section.home, 0.28), backgroundColor: 'rgba(11,18,32,0.72)' },
  previewEyebrow: { color: section.home, fontSize: 9, fontWeight: '900', letterSpacing: 1.4 },
  previewTitle: { color: ui.text, fontSize: 34, fontWeight: '900', marginTop: 10, maxWidth: 620 },
  previewSubtitle: { color: ui.textSecondary, fontSize: 13, marginTop: 8, maxWidth: 620 },
  previewStats: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 28 },
  statChip: { minWidth: 94, paddingHorizontal: 10, paddingVertical: 8, borderWidth: 1, borderColor: ui.hairline, backgroundColor: ui.soft },
  statValue: { color: ui.text, fontSize: 12, fontWeight: '800' },
  statLabel: { color: ui.textMuted, fontSize: 8, fontWeight: '700', marginTop: 2 },
  canvasFrame: { flexGrow: 2, minWidth: 300, alignSelf: 'flex-start', borderWidth: 1, borderColor: withAlpha(section.home, 0.28), backgroundColor: ui.backgroundDeep, overflow: 'hidden' },
  canvasToolbar: { height: 34, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: ui.hairline, backgroundColor: ui.panel },
  canvasToolbarLabel: { color: section.home, fontSize: 9, fontWeight: '900', letterSpacing: 1.2 },
  canvasToolbarMeta: { color: ui.textMuted, fontSize: 8, fontWeight: '800' },
  canvasViewport: { overflow: 'hidden', backgroundColor: ui.backgroundDeep },
  canvasScene: { position: 'absolute', transformOrigin: 'center' },
  canvasStatusBar: { height: 30, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: ui.hairline, backgroundColor: ui.panel },
  canvasStatusText: { color: ui.textMuted, fontSize: 8, fontWeight: '700' },
  canvasBackgroundImage: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, width: '100%', height: '100%', opacity: 0.68 },
  canvasBackgroundFallback: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: ui.backgroundDeep, overflow: 'hidden' },
  canvasBackgroundGlowA: { position: 'absolute', left: -130, top: -130, width: 440, height: 440, borderRadius: 220, backgroundColor: withAlpha(section.home, 0.12) },
  canvasBackgroundGlowB: { position: 'absolute', right: -160, bottom: -170, width: 520, height: 520, borderRadius: 260, backgroundColor: withAlpha(ui.accent, 0.10) },
  canvasTextItem: { justifyContent: 'center', paddingHorizontal: 4 },
  canvasCenteredItem: { alignItems: 'center', justifyContent: 'center' },
  canvasShortcutTitle: { color: ui.text, fontSize: 13, fontWeight: '800' },
  canvasShortcutMeta: { color: section.home, fontSize: 8, fontWeight: '900', marginTop: 4, letterSpacing: 1 },
  canvasShapeLabel: { color: ui.textSecondary, fontSize: 9, fontWeight: '700' },
  widgetSingle: { flex: 1, overflow: 'hidden', backgroundColor: ui.backgroundDeep },
  widgetGrid: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', overflow: 'hidden', backgroundColor: ui.backgroundDeep },
  widgetImage: { width: '100%', height: '100%' },
  widgetImagePlaceholder: { flex: 1, backgroundColor: ui.soft },
  widgetTitleBar: { position: 'absolute', left: 0, right: 0, bottom: 0, minHeight: 30, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: 'rgba(0,0,0,0.62)' },
  widgetTitleText: { flex: 1, color: ui.text, fontSize: 10, fontWeight: '800' },
  widgetModeText: { color: ui.textSecondary, fontSize: 7, fontWeight: '900', letterSpacing: 0.8, marginLeft: 8 },
  widgetEmpty: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: ui.soft },
  widgetEmptyTitle: { color: ui.textSecondary, fontSize: 11, fontWeight: '800' },
  widgetEmptyMeta: { color: ui.textMuted, fontSize: 8, marginTop: 4 },
  editor: { flex: 1, minWidth: 280, padding: 16, borderWidth: 1, borderColor: ui.hairline, backgroundColor: ui.panel },
  panelTitle: { color: ui.text, fontSize: 16, fontWeight: '800' },
  panelHint: { color: ui.textMuted, fontSize: 9, lineHeight: 14, marginTop: 4, marginBottom: 10 },
  field: { gap: 5, paddingVertical: 8, borderTopWidth: 1, borderTopColor: ui.hairline },
  fieldLabel: { color: ui.textSecondary, fontSize: 9, fontWeight: '800' },
  input: { minHeight: 36, borderWidth: 1, borderColor: ui.stroke, backgroundColor: ui.input, color: ui.text, paddingHorizontal: 10, fontSize: 11 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { minHeight: 30, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: ui.hairline, backgroundColor: ui.soft },
  chipActive: { borderColor: withAlpha(section.home, 0.62), backgroundColor: withAlpha(section.home, 0.10) },
  chipText: { color: ui.textSecondary, fontSize: 9, fontWeight: '700', textTransform: 'capitalize' },
  chipTextActive: { color: section.home },
  toggleRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: ui.hairline },
  toggleLabel: { color: ui.textSecondary, fontSize: 10, fontWeight: '700' },
  disabled: { opacity: 0.48 },
});
