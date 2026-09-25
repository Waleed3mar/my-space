import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  AppState,
  Easing,
  PanResponder,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StatusBar as NativeStatusBar,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';

import { GalleryScreen } from './src/components/GalleryScreen';
import { HomeScreen } from './src/components/HomeScreen';
import { MetadataScreen } from './src/components/MetadataScreen';
import { SettingsScreen } from './src/components/SettingsScreen';
import type { DeviceDescriptor, SyncOverview } from './src/domain/sync';
import { ensureLocalDevice } from './src/services/deviceService';
import {
  DEFAULT_HOME_CONFIG,
  DEFAULT_PRESENTATION,
  loadResolvedPreferences,
  patchLocalGallerySettings,
  patchLocalGlobalSettings,
  patchLocalSectionViewSettings,
  refreshDesktopHome,
  refreshDesktopPresentation,
  saveLocalHome,
  setAppearancePreferenceMode,
  setHomePreferenceMode,
  setSectionSwipeNavigationEnabled,
  type PreferenceMode,
  type ResolvedPreferences,
} from './src/services/devicePreferencesService';
import {
  ensureAutomaticDesktopConnection,
  getSyncOverview,
  listSyncPeers,
  syncAllPeers,
} from './src/services/syncService';
import {
  buildLocalPresenceState,
  startLanPresence,
  stopLanPresence,
  updateLanPresence,
} from './src/services/lanPresenceService';
import { initializeDatabase } from './src/storage/database';
import { RuntimeThemeProvider, useRuntimeTheme } from './src/ui/RuntimeThemeProvider';
import { resolveRuntimeTheme } from './src/ui/runtimeTheme';
import { motion, section, ui, withAlpha } from './src/ui/theme';

type BootState = 'booting' | 'ready' | 'error';
type AppSurface = 'home' | 'gallery' | 'characters' | 'tags' | 'albums' | 'studios' | 'settings';

const NAV_ITEMS: Array<{ id: AppSurface; label: string; color: string }> = [
  { id: 'home', label: 'Home', color: section.home },
  { id: 'gallery', label: 'Gallery', color: section.gallery },
  { id: 'characters', label: 'Characters', color: section.characters },
  { id: 'tags', label: 'Tags', color: section.tags },
  { id: 'albums', label: 'Albums', color: section.albums },
  { id: 'studios', label: 'Studios', color: section.studios },
  { id: 'settings', label: 'Settings', color: section.settings },
];

type GalleryStats = {
  displayed: number;
  total: number;
  columns: number;
};

export default function App() {
  const { width } = useWindowDimensions();
  const [bootState, setBootState] = useState<BootState>('booting');
  const [surface, setSurface] = useState<AppSurface>('gallery');
  const [previousSurface, setPreviousSurface] = useState<AppSurface | null>(null);
  const [pageDirection, setPageDirection] = useState(1);
  const pageProgress = useRef(new Animated.Value(1)).current;
  const [device, setDevice] = useState<DeviceDescriptor | null>(null);
  const [overview, setOverview] = useState<SyncOverview>({
    peerCount: 0,
    pendingChangeCount: 0,
    blockedChangeCount: 0,
  });
  const [galleryStats, setGalleryStats] = useState<GalleryStats>({ displayed: 0, total: 0, columns: 0 });
  const [preferences, setPreferences] = useState<ResolvedPreferences>({
    appearanceMode: 'local',
    homeMode: 'local',
    sectionSwipeNavigationEnabled: true,
    presentation: DEFAULT_PRESENTATION,
    home: DEFAULT_HOME_CONFIG,
    desktopPresentationAvailable: false,
    desktopHomeAvailable: false,
  });
  const [error, setError] = useState('');
  const [desktopConnected, setDesktopConnected] = useState(false);
  const syncInFlightRef = useRef(false);
  const runtimeTheme = useMemo(
    () => resolveRuntimeTheme(preferences.presentation),
    [preferences.presentation],
  );

  async function refreshOverview() {
    setOverview(await getSyncOverview());
  }

  async function probePairedDesktop() {
    const connection = await ensureAutomaticDesktopConnection();
    const connected = connection.status === 'connected';
    setDesktopConnected(connected);
    return connected;
  }

  async function runAutomaticSync() {
    if (syncInFlightRef.current) return;
    syncInFlightRef.current = true;
    try {
      const connection = await ensureAutomaticDesktopConnection();
      if (connection.status !== 'connected') {
        setDesktopConnected(false);
        return;
      }
      const peers = await listSyncPeers();
      if (!peers.length) {
        setDesktopConnected(false);
        return;
      }
      await syncAllPeers();
      setDesktopConnected(true);
      await Promise.all([
        refreshOverview(),
        loadResolvedPreferences({ refreshDesktop: true }).then(setPreferences),
      ]);
    } catch {
      setDesktopConnected(false);
      // My Space remains local-first when the paired desktop is temporarily unavailable.
    } finally {
      syncInFlightRef.current = false;
    }
  }

  async function publishLanPresence(syncState?: 'idle' | 'syncing' | 'offline' | 'pending_approval' | 'unknown') {
    if (!device) return;
    const state = await buildLocalPresenceState({
      desktopSynced: desktopConnected,
      syncState: syncState || (syncInFlightRef.current ? 'syncing' : desktopConnected ? 'idle' : 'offline'),
    });
    updateLanPresence(state);
  }

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        await initializeDatabase();
        const localDevice = await ensureLocalDevice();
        const syncOverview = await getSyncOverview();
        const resolvedPreferences = await loadResolvedPreferences({ refreshDesktop: true });
        if (!alive) return;
        setDevice(localDevice);
        setOverview(syncOverview);
        setPreferences(resolvedPreferences);
        setSurface(resolvedPreferences.presentation.globalSettings.showWelcomeScreen === false ? 'gallery' : 'home');
        setBootState('ready');
      } catch (bootError) {
        if (!alive) return;
        setError(bootError instanceof Error ? bootError.message : String(bootError));
        setBootState('error');
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (bootState !== 'ready' || !device) return undefined;

    let stopped = false;
    buildLocalPresenceState({ desktopSynced: desktopConnected })
      .then((state) => {
        if (!stopped) return startLanPresence(device, state);
        return false;
      })
      .catch(() => false);
    return () => {
      stopped = true;
      stopLanPresence();
    };
  }, [bootState, device]);

  useEffect(() => {
    if (bootState !== 'ready' || !device) return;
    publishLanPresence().catch(() => undefined);
  }, [bootState, device, desktopConnected, overview]);

  useEffect(() => {
    if (bootState !== 'ready' || !device) return undefined;

    let alive = true;
    const heartbeat = () => {
      if (!alive) return;
      probePairedDesktop()
        .then(() => publishLanPresence())
        .catch(() => undefined);
    };
    const syncNow = () => {
      if (!alive) return;
      publishLanPresence('syncing').catch(() => undefined);
      runAutomaticSync()
        .then(() => publishLanPresence())
        .catch(() => undefined);
    };

    heartbeat();
    syncNow();
    const heartbeatTimer = setInterval(heartbeat, 10000);
    const syncTimer = setInterval(syncNow, 120000);
    const appStateSubscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        heartbeat();
        syncNow();
      } else {
        publishLanPresence().catch(() => undefined);
      }
    });

    return () => {
      alive = false;
      clearInterval(heartbeatTimer);
      clearInterval(syncTimer);
      appStateSubscription.remove();
    };
  }, [bootState, device, desktopConnected]);

  async function reloadPreferences(refreshDesktop = false) {
    const next = await loadResolvedPreferences({ refreshDesktop });
    setPreferences(next);
    return next;
  }

  async function changeAppearanceMode(mode: PreferenceMode) {
    await setAppearancePreferenceMode(mode);
    if (mode === 'desktop') {
      try {
        await refreshDesktopPresentation();
      } catch {
        // Keep the chosen mode; the automatic sync loop refreshes the desktop cache when it reconnects.
      }
    }
    await reloadPreferences(false);
  }

  async function changeHomeMode(mode: PreferenceMode) {
    await setHomePreferenceMode(mode);
    if (mode === 'desktop') {
      try {
        await refreshDesktopHome();
      } catch {
        // The mode itself is local state and must remain selectable while the desktop is offline.
      }
    }
    await reloadPreferences(false);
  }

  async function changeSectionSwipeNavigation(enabled: boolean) {
    await setSectionSwipeNavigationEnabled(enabled);
    await reloadPreferences(false);
  }

  async function saveTabletHome(nextHome: typeof preferences.home) {
    await saveLocalHome(nextHome);
    await reloadPreferences(false);
  }

  async function updateTabletGallery(patch: Partial<typeof preferences.presentation.gallerySettings>) {
    await patchLocalGallerySettings(patch);
    await reloadPreferences(false);
  }

  async function updateTabletGlobalSettings(patch: Record<string, unknown>) {
    await patchLocalGlobalSettings(patch);
    await reloadPreferences(false);
  }

  async function updateTabletSectionViewSettings(sectionId: string, patch: Record<string, unknown>) {
    await patchLocalSectionViewSettings(sectionId, patch);
    await reloadPreferences(false);
  }

  function activateSurface(next: AppSurface) {
    if (next === surface) return;
    const currentIndex = NAV_ITEMS.findIndex((item) => item.id === surface);
    const nextIndex = NAV_ITEMS.findIndex((item) => item.id === next);
    const direction = nextIndex >= currentIndex ? 1 : -1;
    const animationsEnabled = preferences.presentation.globalSettings.enableAnimations !== false;
    const pageMode = String(preferences.presentation.globalSettings.pageTransitionAnimation || 'slide');
    if (!animationsEnabled || pageMode === 'none') {
      setPreviousSurface(null);
      setPageDirection(direction);
      setSurface(next);
      pageProgress.stopAnimation();
      pageProgress.setValue(1);
      return;
    }
    setPreviousSurface(surface);
    setPageDirection(direction);
    setSurface(next);
    pageProgress.stopAnimation();
    pageProgress.setValue(0);
    requestAnimationFrame(() => {
      Animated.timing(pageProgress, {
        toValue: 1,
        duration: pageMode === 'fade' ? motion.pageFade : motion.pageSlide,
        easing: Easing.bezier(...motion.pageEasing),
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished) setPreviousSurface(null);
      });
    });
  }

  const sectionSwipeResponder = PanResponder.create({
    onMoveShouldSetPanResponder: (_event, gesture) => {
      if (!preferences.sectionSwipeNavigationEnabled || previousSurface) return false;
      const horizontal = Math.abs(gesture.dx);
      const vertical = Math.abs(gesture.dy);
      return horizontal >= 32 && horizontal > vertical * 1.35;
    },
    onPanResponderRelease: (_event, gesture) => {
      if (!preferences.sectionSwipeNavigationEnabled || previousSurface) return;
      const horizontal = Math.abs(gesture.dx);
      if (horizontal < 72 || (Math.abs(gesture.vx) < 0.15 && horizontal < 110)) return;
      const currentIndex = NAV_ITEMS.findIndex((item) => item.id === surface);
      const targetIndex = gesture.dx < 0 ? currentIndex + 1 : currentIndex - 1;
      const target = NAV_ITEMS[targetIndex];
      if (target) activateSurface(target.id);
    },
    onPanResponderTerminationRequest: () => true,
  });

  const renderSurface = (target: AppSurface) => {
    if (!device) return null;
    if (target === 'home') {
      return (
        <HomeScreen
          config={preferences.home}
          mode={preferences.homeMode}
          desktopAvailable={preferences.desktopHomeAvailable}
          onModeChange={changeHomeMode}
          onSaveLocal={saveTabletHome}
          onRefreshDesktop={async () => {
            await refreshDesktopHome();
            await reloadPreferences(false);
          }}
        />
      );
    }
    if (target === 'gallery') {
      return (
        <GalleryScreen
          device={device}
          onStatsChange={setGalleryStats}
          presentation={preferences.presentation.gallerySettings}
          presentationMode={preferences.appearanceMode}
          onPresentationChange={updateTabletGallery}
          globalSettings={preferences.presentation.globalSettings}
          onGlobalSettingsChange={updateTabletGlobalSettings}
        />
      );
    }
    if (target === 'characters') {
      return <MetadataScreen key="characters" device={device} onChanged={refreshOverview} initialKind="character" lockedKind viewSettings={preferences.presentation.sectionViewSettings.characters} />;
    }
    if (target === 'tags') {
      return <MetadataScreen key="tags" device={device} onChanged={refreshOverview} initialKind="tag" lockedKind viewSettings={preferences.presentation.sectionViewSettings.tags} />;
    }
    if (target === 'albums') {
      return <MetadataScreen key="albums" device={device} onChanged={refreshOverview} initialKind="album" lockedKind viewSettings={preferences.presentation.sectionViewSettings.albums} />;
    }
    if (target === 'studios') {
      return <MetadataScreen key="studios" device={device} onChanged={refreshOverview} initialKind="studio" lockedKind viewSettings={preferences.presentation.sectionViewSettings.studios} />;
    }
    return (
      <SettingsScreen
        device={device}
        overview={overview}
        onRefresh={refreshOverview}
        preferences={preferences}
        onAppearanceModeChange={changeAppearanceMode}
        onHomeModeChange={changeHomeMode}
        onRefreshAppearance={async () => {
          await refreshDesktopPresentation();
          await reloadPreferences(false);
        }}
        onRefreshHome={async () => {
          await refreshDesktopHome();
          await reloadPreferences(false);
        }}
        onLocalGlobalSettingsChange={updateTabletGlobalSettings}
        onLocalSectionViewSettingsChange={updateTabletSectionViewSettings}
        onSectionSwipeNavigationChange={changeSectionSwipeNavigation}
      />
    );
  };

  const currentTranslate = pageProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [
      String(preferences.presentation.globalSettings.pageTransitionAnimation || 'slide') === 'slide'
        ? pageDirection * width * 0.09
        : 0,
      0,
    ],
  });
  const previousTranslate = pageProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [
      0,
      String(preferences.presentation.globalSettings.pageTransitionAnimation || 'slide') === 'slide'
        ? -pageDirection * width * 0.09
        : 0,
    ],
  });

  return (
    <RuntimeThemeProvider presentation={preferences.presentation}>
    <SafeAreaView style={[styles.safeArea, { backgroundColor: runtimeTheme.ui.background }]}>
      <NativeStatusBar
        barStyle={runtimeTheme.effects.statusBarStyle}
        backgroundColor={runtimeTheme.ui.background}
      />
      <View
        style={[
          styles.appHeader,
          {
            backgroundColor: runtimeTheme.ui.bar,
            borderBottomColor: runtimeTheme.ui.stroke,
            borderBottomLeftRadius: runtimeTheme.rounded.componentRadius.sectionToolbar,
            borderBottomRightRadius: runtimeTheme.rounded.componentRadius.sectionToolbar,
          },
        ]}
      >
        {width >= 640 ? (
          <AnimatedBrand settings={preferences.presentation.globalSettings} />
        ) : null}
        <DesktopNav
          surface={surface}
          width={width}
          onActivate={activateSurface}
          animationsEnabled={preferences.presentation.globalSettings.enableAnimations !== false}
          animationMode={String(preferences.presentation.globalSettings.navCardAnimation || 'slide')}
        />
      </View>

      {bootState === 'booting' ? (
        <View style={styles.centerState}>
          <ActivityIndicator size="large" color={section.gallery} />
          <Text style={styles.centerTitle}>Preparing My Space</Text>
          <Text style={styles.centerText}>Opening the local database and Android media layer…</Text>
        </View>
      ) : null}

      {bootState === 'error' ? (
        <View style={styles.centerState}>
          <Text style={styles.errorTitle}>Startup failed</Text>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      {bootState === 'ready' && device ? (
        <View style={styles.content} {...sectionSwipeResponder.panHandlers}>
          {previousSurface ? (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.pageLayer,
                {
                  opacity: pageProgress.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }),
                  transform: [{ translateX: previousTranslate }],
                },
              ]}
            >
              {renderSurface(previousSurface)}
            </Animated.View>
          ) : null}
          <Animated.View
            style={[
              styles.pageLayer,
              previousSurface
                ? {
                    opacity: pageProgress,
                    transform: [{ translateX: currentTranslate }],
                  }
                : undefined,
            ]}
          >
            {renderSurface(surface)}
          </Animated.View>
        </View>
      ) : null}

      {bootState === 'ready' && preferences.presentation.gallerySettings.showBottomBar !== false ? (
        <DesktopActivityBar
          surface={surface}
          galleryStats={galleryStats}
          overview={overview}
          galleryPresentation={preferences.presentation.gallerySettings}
          appReady={bootState === 'ready'}
          desktopConnected={desktopConnected}
          onOpenNotifications={() => activateSurface('settings')}
        />
      ) : null}
    </SafeAreaView>
    </RuntimeThemeProvider>
  );
}

function AnimatedBrand({ settings }: { settings: Record<string, unknown> }) {
  const theme = useRuntimeTheme();
  const progress = useRef(new Animated.Value(0)).current;
  const text = String(settings.brandText || 'MY SPACE');
  const enabled = settings.enableAnimations !== false && settings.brandNeonAnimation !== false;
  const mode = String(settings.brandAnimationMode || 'sweep');
  const duration = Math.max(3, Math.min(40, Number(settings.brandAnimationDuration || 14))) * 1000;
  const colors = [
    theme.section.home,
    theme.section.gallery,
    theme.section.mods,
    theme.section.tools,
    theme.section.automation,
    theme.section.characters,
    theme.section.settings,
    theme.section.home,
  ];
  const inputRange = [0, 0.14285, 0.2857, 0.42855, 0.5714, 0.71425, 0.8571, 1];

  useEffect(() => {
    if (!enabled) {
      progress.stopAnimation();
      progress.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(progress, {
        toValue: 1,
        duration,
        easing: Easing.linear,
        useNativeDriver: false,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [duration, enabled, progress]);

  return (
    <View style={styles.brandWrap}>
      <View style={styles.brandLetters}>
        {Array.from(text).map((letter, index) => {
          const shift = mode === 'glow' ? 0 : index % (colors.length - 1);
          const shifted = colors.slice(shift, -1).concat(colors.slice(0, shift), colors[shift]);
          while (shifted.length < inputRange.length) shifted.push(shifted[0]);
          const animatedColor = enabled ? progress.interpolate({
            inputRange,
            outputRange: shifted.slice(0, inputRange.length),
          }) : theme.ui.text;
          return (
            <Animated.Text key={letter + '-' + index} style={[styles.brandLetter, { color: animatedColor }]}>
              {letter}
            </Animated.Text>
          );
        })}
      </View>
    </View>
  );
}

function DesktopNav({
  surface,
  width,
  onActivate,
  animationsEnabled,
  animationMode,
}: {
  surface: AppSurface;
  width: number;
  onActivate: (surface: AppSurface) => void;
  animationsEnabled: boolean;
  animationMode: string;
}) {
  const theme = useRuntimeTheme();
  const layouts = useRef<Record<string, { x: number; width: number }>>({});
  const indicatorX = useRef(new Animated.Value(0)).current;
  const indicatorWidth = useRef(new Animated.Value(0)).current;
  const indicatorReady = useRef(false);
  const activeItem = NAV_ITEMS.find((item) => item.id === surface) ?? NAV_ITEMS[0];
  const navColor = (id: AppSurface) => (
    id === 'home' ? theme.section.home
      : id === 'gallery' ? theme.section.gallery
        : id === 'characters' ? theme.section.characters
          : id === 'tags' ? theme.section.tags
            : id === 'albums' ? theme.section.albums
              : id === 'studios' ? theme.section.studios
                : theme.section.settings
  );
  const activeColor = navColor(activeItem.id);
  const tabHeight = width <= 560 ? 38 : width <= 1024 ? 36 : 30;
  const horizontalPadding = width <= 560 ? 10 : width <= 1024 ? 11 : 12;

  function moveIndicator(id: AppSurface, immediate = false) {
    const layout = layouts.current[id];
    if (!layout) return;
    if (immediate) {
      indicatorX.setValue(layout.x);
      indicatorWidth.setValue(layout.width);
      indicatorReady.current = true;
      return;
    }
    Animated.parallel([
      Animated.spring(indicatorX, {
        toValue: layout.x,
        ...motion.navSpring,
        useNativeDriver: false,
      }),
      Animated.spring(indicatorWidth, {
        toValue: layout.width,
        ...motion.navSpring,
        useNativeDriver: false,
      }),
    ]).start();
  }

  useEffect(() => {
    moveIndicator(surface, !indicatorReady.current || !animationsEnabled || animationMode !== 'slide');
  }, [animationMode, animationsEnabled, surface]);

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.navScroll}
      contentContainerStyle={[styles.navContent, width <= 1024 && styles.navContentCompact, { gap: width <= 1024 ? 4 : 7 }]}
    >
      <Animated.View
        pointerEvents="none"
        style={[
          styles.navIndicator,
          {
            height: tabHeight,
            width: indicatorWidth,
            transform: [{ translateX: indicatorX }],
            borderColor: withAlpha(activeColor, 0.72),
            backgroundColor: withAlpha(activeColor, 0.05),
            shadowColor: activeColor,
            borderRadius: theme.radius.global,
          },
        ]}
      />
      {NAV_ITEMS.map((item) => {
        const active = item.id === surface;
        return (
          <Pressable
            key={item.id}
            onLayout={(event) => {
              const measured = event.nativeEvent.layout;
              layouts.current[item.id] = { x: measured.x, width: measured.width };
              if (item.id === surface) moveIndicator(item.id, !indicatorReady.current);
            }}
            hitSlop={6}
            onPress={() => onActivate(item.id)}
            style={({ pressed }) => [
              styles.navButton,
              {
                minHeight: tabHeight,
                paddingHorizontal: horizontalPadding,
                borderRadius: theme.radius.global,
              },
              active && styles.navButtonActive,
              pressed && styles.navButtonPressed,
            ]}
          >
            <Text
              style={[
                styles.navText,
                width > 1024 && styles.navTextWide,
                active && {
                  color: navColor(item.id),
                  textShadowColor: withAlpha(navColor(item.id), 0.78),
                  textShadowOffset: { width: 0, height: 0 },
                  textShadowRadius: 8,
                },
              ]}
            >
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

function DesktopActivityBar({
  surface,
  galleryStats,
  overview,
  galleryPresentation,
  appReady,
  desktopConnected,
  onOpenNotifications,
}: {
  surface: AppSurface;
  galleryStats: GalleryStats;
  overview: SyncOverview;
  galleryPresentation: typeof DEFAULT_PRESENTATION.gallerySettings;
  appReady: boolean;
  desktopConnected: boolean;
  onOpenNotifications: () => void;
}) {
  const theme = useRuntimeTheme();
  const notificationCount = overview.pendingChangeCount + overview.blockedChangeCount;
  return (
    <View
      style={[
        styles.activityBar,
        {
          backgroundColor: theme.ui.bar,
          borderTopColor: theme.ui.stroke,
          borderRadius: theme.rounded.componentRadius.activityBar,
          height: galleryPresentation.bottomBarHeight,
          minHeight: galleryPresentation.bottomBarHeight,
        },
      ]}
    >
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.activityContent}
      >
        {surface === 'gallery' ? (
          <>
            <ActivityMetric label="DISPLAYED:" value={galleryStats.displayed + ' / ' + galleryStats.total} accent={theme.section.gallery} />
            <View style={styles.activityDivider} />
            <ActivityMetric label="MODE:" value={galleryPresentation.layoutMode.toUpperCase()} accent={theme.ui.accent} />
          </>
        ) : (
          <ActivityMetric
            label="SECTION:"
            value={surface.toUpperCase()}
            accent={NAV_ITEMS.find((item) => item.id === surface)?.color}
          />
        )}
        <View style={styles.activityGrow} />
        {surface === 'gallery' ? (
          <>
            <ActivityMetric label="SCALE:" value={galleryPresentation.zoom + '%'} />
            <ActivityMetric label="PAD:" value={galleryPresentation.itemPadding + 'PX'} />
            <ActivityMetric label="GAP:" value={galleryPresentation.gap + 'PX'} />
            <ActivityMetric label="COLS:" value={galleryPresentation.layoutMode === 'list' ? '—' : String(galleryStats.columns)} />
            <View style={styles.activityDivider} />
          </>
        ) : null}
        <ActivityMetric label="PENDING:" value={String(overview.pendingChangeCount)} />
        <ActivityMetric label="BLOCKED:" value={String(overview.blockedChangeCount)} />
        <Pressable
          onPress={onOpenNotifications}
          accessibilityRole="button"
          accessibilityLabel={`${notificationCount} sync notifications`}
          style={({ pressed }) => [styles.activityNotificationButton, pressed && styles.activityNotificationButtonPressed]}
        >
          <Text style={styles.activityNotificationText}>N</Text>
          {notificationCount > 0 ? (
            <View style={styles.activityNotificationBadge}>
              <Text style={styles.activityNotificationBadgeText}>{notificationCount > 9 ? '9+' : notificationCount}</Text>
            </View>
          ) : null}
        </Pressable>
        <View
          accessible
          accessibilityRole="text"
          accessibilityLabel={`App runtime ${appReady ? 'connected' : 'disconnected'}; PC to tablet ${desktopConnected ? 'connected' : 'disconnected'}`}
          style={styles.activityConnectionIndicator}
        >
          <View style={[styles.activityConnectionOuter, appReady && styles.activityConnectionOuterOnline]}>
            <View style={[styles.activityConnectionInner, desktopConnected && styles.activityConnectionInnerOnline]} />
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

function ActivityMetric({ label, value, accent }: { label: string; value: string; accent?: string }) {
  return (
    <View style={styles.activityMetric}>
      <Text style={styles.activityLabel}>{label}</Text>
      <Text style={[styles.activityValue, accent ? { color: accent } : null]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: ui.background,
    paddingTop: Platform.OS === 'android' ? (NativeStatusBar.currentHeight ?? 0) : 0,
  },
  appHeader: {
    height: 54,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: ui.stroke,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: ui.bar,
    elevation: 8,
  },
  brandWrap: {
    height: 24,
    paddingLeft: 2,
    paddingRight: 8,
    borderRightWidth: 1,
    borderRightColor: ui.hairline,
    justifyContent: 'center',
  },
  brandLetters: { flexDirection: 'row', alignItems: 'center' },
  brandLetter: {
    fontWeight: '700',
    fontSize: 16,
    lineHeight: 24,
    letterSpacing: 2.56,
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 4,
  },
  navScroll: { flex: 1, alignSelf: 'stretch' },
  navContent: {
    minWidth: '100%',
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 2,
  },
  navContentCompact: { justifyContent: 'flex-start' },
  navIndicator: {
    position: 'absolute',
    left: 0,
    borderWidth: 1,
    shadowOpacity: 0.38,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 0 },
    elevation: 4,
  },
  navButton: {
    zIndex: 2,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: ui.hairline,
    backgroundColor: ui.soft,
    opacity: 0.78,
  },
  navButtonActive: {
    opacity: 1,
    backgroundColor: ui.raised,
    borderColor: 'transparent',
  },
  navButtonPressed: { opacity: 1, transform: [{ translateY: -1 }] },
  navText: { color: ui.textSecondary, fontSize: 11, fontWeight: '600' },
  navTextWide: { fontSize: 12 },
  content: { flex: 1, overflow: 'hidden' },
  pageLayer: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  activityBar: {
    height: 48,
    borderTopWidth: 1,
    borderTopColor: ui.stroke,
    backgroundColor: ui.bar,
    elevation: 12,
  },
  activityContent: {
    minWidth: '100%',
    height: 48,
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
  },
  activityMetric: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  activityLabel: { color: ui.textMuted, fontSize: 8, fontWeight: '800', letterSpacing: 0.75 },
  activityValue: { color: ui.textSecondary, fontSize: 8, fontWeight: '900', letterSpacing: 0.75 },
  activityDivider: { width: 1, height: 20, backgroundColor: ui.hairline },
  activityGrow: { flex: 1, minWidth: 8 },
  activityNotificationButton: {
    width: 32,
    height: 32,
    borderWidth: 1,
    borderColor: ui.hairline,
    backgroundColor: ui.soft,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  activityNotificationButtonPressed: { opacity: 0.72 },
  activityNotificationText: { color: ui.textSecondary, fontSize: 10, fontWeight: '900' },
  activityNotificationBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 14,
    height: 14,
    borderRadius: 7,
    paddingHorizontal: 3,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ui.error,
    borderWidth: 1,
    borderColor: ui.bar,
  },
  activityNotificationBadgeText: { color: '#ffffff', fontSize: 7, fontWeight: '900' },
  activityConnectionIndicator: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activityConnectionOuter: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: ui.textMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activityConnectionInner: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: ui.textMuted,
  },
  activityConnectionOuterOnline: { borderColor: ui.success },
  activityConnectionInnerOnline: { backgroundColor: ui.success },
  centerState: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 10 },
  centerTitle: { color: ui.text, fontSize: 18, fontWeight: '900' },
  centerText: { color: ui.textSecondary, textAlign: 'center', fontSize: 11 },
  errorTitle: { color: ui.error, fontSize: 18, fontWeight: '900' },
  errorText: { color: ui.textSecondary, textAlign: 'center', maxWidth: 620 },
});
