import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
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

import type { DeviceDescriptor, SyncOverview } from '../domain/sync';
import type { PreferenceMode, ResolvedPreferences } from '../services/devicePreferencesService';
import { type RuntimeThemeContextValue, useRuntimeTheme } from '../ui/RuntimeThemeProvider';
import { withAlpha } from '../ui/theme';
import { SyncScreen } from './SyncScreen';

type IconVariant = 'transparent' | 'black';
type AlternateIconsModule = typeof import('expo-alternate-app-icons');

const ICONS: Array<{
  id: IconVariant;
  label: string;
  source: number;
}> = [
  {
    id: 'transparent',
    label: 'Transparent',
    source: require('../../assets/app-icons/transparent.png'),
  },
  {
    id: 'black',
    label: 'Black plate',
    source: require('../../assets/app-icons/black-plate.png'),
  },
];

const SIDEBAR_GROUPS = [
  { label: 'APPEARANCE', items: ['General', 'Layout & Cards', 'Motion & Brand'] },
  { label: 'LIBRARY', items: ['Gallery', 'Character Details', 'Home', 'Sources & Metadata'] },
  { label: 'SYSTEM', items: ['Desktop Sync', 'Plugins'] },
  { label: 'ADVANCED', items: ['Custom CSS', 'Data Integrity'] },
];

function useSettingsStyles() {
  const theme = useRuntimeTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  return { theme, styles };
}

type SettingsScreenProps = {
  device: DeviceDescriptor;
  overview: SyncOverview;
  onRefresh: () => Promise<void>;
  preferences: ResolvedPreferences;
  onAppearanceModeChange: (mode: PreferenceMode) => Promise<void>;
  onHomeModeChange: (mode: PreferenceMode) => Promise<void>;
  onRefreshAppearance: () => Promise<void>;
  onRefreshHome: () => Promise<void>;
  onLocalGlobalSettingsChange: (patch: Record<string, unknown>) => Promise<void>;
  onLocalSectionViewSettingsChange: (sectionId: string, patch: Record<string, unknown>) => Promise<void>;
  onSectionSwipeNavigationChange: (enabled: boolean) => Promise<void>;
};

export function SettingsScreen({
  device,
  overview,
  onRefresh,
  preferences,
  onAppearanceModeChange,
  onHomeModeChange,
  onRefreshAppearance,
  onRefreshHome,
  onLocalGlobalSettingsChange,
  onLocalSectionViewSettingsChange,
  onSectionSwipeNavigationChange,
}: SettingsScreenProps) {
  const { width } = useWindowDimensions();
  const { theme, styles } = useSettingsStyles();
  const { section, ui } = theme;
  const compact = width <= 900;
  const alternateIconsRef = useRef<AlternateIconsModule | null>(null);
  const [activeIcon, setActiveIcon] = useState<IconVariant>('transparent');
  const [supportState, setSupportState] = useState<'loading' | 'ready' | 'unsupported'>('loading');
  const [busyIcon, setBusyIcon] = useState<IconVariant | null>(null);
  const [message, setMessage] = useState('');
  const [activeSection, setActiveSection] = useState('General');
  const [busyPreference, setBusyPreference] = useState(false);
  const globalSettings = preferences.presentation.globalSettings;
  const appearanceSynced = preferences.appearanceMode === 'desktop';
  const homeSynced = preferences.homeMode === 'desktop';
  const characterView = (preferences.presentation.sectionViewSettings.characters
    && typeof preferences.presentation.sectionViewSettings.characters === 'object'
    ? preferences.presentation.sectionViewSettings.characters
    : {}) as Record<string, unknown>;
  const roundedUI = (globalSettings.roundedUI && typeof globalSettings.roundedUI === 'object'
    ? globalSettings.roundedUI
    : { enabled: false, radius: 16, overrides: {} }) as {
      enabled?: boolean;
      radius?: number;
      overrides?: Record<string, unknown>;
    };
  const entityContainers = (globalSettings.entityContainers && typeof globalSettings.entityContainers === 'object'
    ? globalSettings.entityContainers
    : { padded: false, padding: 12 }) as { padded?: boolean; padding?: number };
  const cardPresentation = (globalSettings.cardPresentation && typeof globalSettings.cardPresentation === 'object'
    ? globalSettings.cardPresentation
    : { style: 'bordered', hover: 'zoom', radius: 16, sections: {} }) as {
      style?: string;
      hover?: string;
      radius?: number;
      sections?: Record<string, { style?: string; hover?: string; radius?: number | string }>;
    };

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const alternateIcons = await import('expo-alternate-app-icons');
        if (!alive) return;
        alternateIconsRef.current = alternateIcons;
        if (!alternateIcons.supportsAlternateIcons) {
          setSupportState('unsupported');
          return;
        }
        setActiveIcon(alternateIcons.getAppIconName() === 'BlackPlate' ? 'black' : 'transparent');
        setSupportState('ready');
      } catch {
        if (alive) setSupportState('unsupported');
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  async function chooseIcon(icon: IconVariant) {
    const alternateIcons = alternateIconsRef.current;
    if (!alternateIcons || supportState !== 'ready' || busyIcon || icon === activeIcon) return;
    setBusyIcon(icon);
    setMessage('');
    try {
      await alternateIcons.setAlternateAppIcon(icon === 'black' ? 'BlackPlate' : null);
      setActiveIcon(icon);
      setMessage('Launcher icon updated.');
    } catch (iconError) {
      setMessage(iconError instanceof Error ? iconError.message : 'Could not change the app icon.');
    } finally {
      setBusyIcon(null);
    }
  }

  async function runPreference(action: () => Promise<void>) {
    setBusyPreference(true);
    setMessage('');
    try {
      await action();
    } catch (preferenceError) {
      setMessage(preferenceError instanceof Error ? preferenceError.message : String(preferenceError));
    } finally {
      setBusyPreference(false);
    }
  }

  const settingsHeader = activeSection === 'Motion & Brand'
    ? ['APPEARANCE', 'Motion & Brand', 'Navigation, page, brand, and detail-surface motion.']
    : activeSection === 'Home'
      ? ['LIBRARY', 'Home', 'Choose whether Home follows the desktop canvas or keeps an independent tablet layout.']
      : activeSection === 'Gallery'
        ? ['LIBRARY', 'Gallery', 'Gallery presentation follows the desktop snapshot or remains tablet-specific.']
        : ['APPEARANCE', activeSection, 'Theme, language, typography, and application identity.'];

  return (
    <View style={[styles.shell, { backgroundColor: theme.ui.background }, compact && styles.shellCompact]}>
      <SettingsSidebar compact={compact} active={activeSection} onSelect={setActiveSection} />
      {activeSection === 'Desktop Sync' ? (
        <View style={[styles.syncPane, { backgroundColor: theme.ui.background }]}>
          <SyncScreen device={device} overview={overview} onRefresh={onRefresh} />
        </View>
      ) : (
      <ScrollView
        style={styles.contentScroll}
        contentContainerStyle={[styles.content, compact && styles.contentCompact]}
      >
        <View style={styles.contentInner}>
          <View style={styles.heading}>
            <Text style={[styles.eyebrow, { color: theme.ui.textMuted }]}>{settingsHeader[0]}</Text>
            <Text style={[styles.title, { color: theme.ui.text }]}>{settingsHeader[1]}</Text>
            <Text style={[styles.subtitle, { color: theme.ui.textSecondary }]}>{settingsHeader[2]}</Text>
          </View>

          {activeSection === 'General' ? (
          <>
          <SettingsRow
            compact={compact}
            title="Sync style & theme with desktop"
            description="When enabled, the tablet reads the desktop presentation snapshot. Your tablet-specific style stays saved and returns when sync is disabled."
            control={(
              <View style={styles.inlineControl}>
                <Text style={styles.controlValue}>{appearanceSynced ? 'Desktop' : 'Tablet'}</Text>
                <Switch
                  value={appearanceSynced}
                  disabled={busyPreference}
                  onValueChange={(value) => runPreference(() => onAppearanceModeChange(value ? 'desktop' : 'local'))}
                  trackColor={{ false: ui.stroke, true: withAlpha(ui.accent, 0.55) }}
                  thumbColor={appearanceSynced ? ui.accent : ui.textSecondary}
                />
                {appearanceSynced ? (
                  <Pressable disabled={busyPreference} onPress={() => runPreference(onRefreshAppearance)} style={styles.smallAction}>
                    <Text style={styles.smallActionText}>Refresh</Text>
                  </Pressable>
                ) : null}
              </View>
            )}
          />

          <SettingsRow
            compact={compact}
            title="Language"
            description="Select application interface language."
            control={<StaticControl value={String(globalSettings.language || 'en') === 'ar' ? 'Arabic (العربية)' : 'English (Default)'} />}
          />

          <SettingsRow
            compact={compact}
            title="Application Theme"
            description="Choose your primary aesthetic."
            control={(
              <ChoiceControl
                value={String(globalSettings.theme || 'dark_default')}
                values={[
                  ['dark_default', 'Dark Default'],
                  ['white_default', 'Light Default'],
                  ['apple_glass', 'Apple Glass'],
                ]}
                disabled={appearanceSynced || busyPreference}
                onChange={(theme) => runPreference(() => onLocalGlobalSettingsChange({ theme }))}
              />
            )}
          />

          <SettingsRow
            compact={compact}
            title="Application Icon"
            description="Choose the icon used by the Android launcher."
            control={(
              <View style={styles.iconChoices}>
                {ICONS.map((icon) => {
                  const active = activeIcon === icon.id;
                  const busy = busyIcon === icon.id;
                  const disabled = supportState !== 'ready' || Boolean(busyIcon);
                  return (
                    <Pressable
                      key={icon.id}
                      disabled={disabled}
                      onPress={() => chooseIcon(icon.id)}
                      style={({ pressed }) => [
                        styles.iconChoice,
                        active && styles.iconChoiceActive,
                        pressed && !disabled && styles.iconChoicePressed,
                        disabled && supportState !== 'loading' && styles.disabled,
                      ]}
                    >
                      <View style={styles.iconPreview}>
                        <Image source={icon.source} resizeMode="contain" style={{ width: 54, height: 54 }} />
                        {busy ? (
                          <View style={styles.busyOverlay}>
                            <ActivityIndicator color={section.settings} />
                          </View>
                        ) : null}
                      </View>
                      <Text style={[styles.iconLabel, active && styles.iconLabelActive]}>{icon.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
          />

          <SettingsRow
            compact={compact}
            title="UI Typography (Font)"
            description="Change the main font family."
            control={<StaticControl value="System Default (Inter)" />}
          />
          </>
          ) : null}

          {activeSection === 'Motion & Brand' ? (
            <>
              <SettingsRow
                compact={compact}
                title="Animations"
                description="Control navigation, page transitions, brand motion, and media-viewer animation from one place."
                control={(
                  <Switch
                    value={globalSettings.enableAnimations !== false}
                    disabled={appearanceSynced || busyPreference}
                    onValueChange={(enableAnimations) => runPreference(() => onLocalGlobalSettingsChange({ enableAnimations }))}
                    trackColor={{ false: ui.stroke, true: withAlpha(ui.accent, 0.55) }}
                    thumbColor={globalSettings.enableAnimations !== false ? ui.accent : ui.textSecondary}
                  />
                )}
              />
              <SettingsRow
                compact={compact}
                title="Section cards"
                description="How the active neon moves between section bookmarks."
                control={<ChoiceControl value={String(globalSettings.navCardAnimation || 'slide')} values={[['none', 'None'], ['fade', 'Fade'], ['slide', 'Neon slide']]} disabled={appearanceSynced || busyPreference} onChange={(navCardAnimation) => runPreference(() => onLocalGlobalSettingsChange({ navCardAnimation }))} />}
              />
              <SettingsRow
                compact={compact}
                title="Page transition"
                description="Animate the full section view according to its position in navigation."
                control={<ChoiceControl value={String(globalSettings.pageTransitionAnimation || 'slide')} values={[['none', 'None'], ['fade', 'Fade'], ['slide', 'Directional slide']]} disabled={appearanceSynced || busyPreference} onChange={(pageTransitionAnimation) => runPreference(() => onLocalGlobalSettingsChange({ pageTransitionAnimation }))} />}
              />
              <SettingsRow
                compact={compact}
                title="Swipe between sections"
                description="Swipe left or right across the current section to move through the main My Space sections. This tablet/phone preference stays independent from desktop appearance sync."
                control={(
                  <Switch
                    value={preferences.sectionSwipeNavigationEnabled}
                    disabled={busyPreference}
                    onValueChange={(enabled) => runPreference(() => onSectionSwipeNavigationChange(enabled))}
                    trackColor={{ false: ui.stroke, true: withAlpha(ui.accent, 0.55) }}
                    thumbColor={preferences.sectionSwipeNavigationEnabled ? ui.accent : ui.textSecondary}
                  />
                )}
              />
              <SettingsRow
                compact={compact}
                title="Open windows"
                description="Use the desktop opening motion for media and detail pages."
                control={<ChoiceControl value={String(globalSettings.openSurfaceAnimation || 'morph')} values={[['morph', 'Card becomes window'], ['fade', 'Fade']]} disabled={appearanceSynced || busyPreference} onChange={(openSurfaceAnimation) => runPreference(() => onLocalGlobalSettingsChange({ openSurfaceAnimation }))} />}
              />
              <SettingsRow
                compact={compact}
                title="Viewer zoom mode"
                description="Default media-viewer framing, matching the desktop Fit / Expand / 1:1 control."
                control={<ChoiceControl value={String(globalSettings.viewerZoomMode || 'fit')} values={[['fit', 'Fit'], ['expand', 'Expand'], ['actual', '1:1']]} disabled={appearanceSynced || busyPreference} onChange={(viewerZoomMode) => runPreference(() => onLocalGlobalSettingsChange({ viewerZoomMode }))} />}
              />
              <SettingsRow
                compact={compact}
                title="Brand animation"
                description="Mirror the desktop brand sweep/glow behavior."
                control={(
                  <View style={styles.inlineControl}>
                    <Switch
                      value={globalSettings.brandNeonAnimation !== false}
                      disabled={appearanceSynced || busyPreference}
                      onValueChange={(brandNeonAnimation) => runPreference(() => onLocalGlobalSettingsChange({ brandNeonAnimation }))}
                      trackColor={{ false: ui.stroke, true: withAlpha(ui.accent, 0.55) }}
                      thumbColor={globalSettings.brandNeonAnimation !== false ? ui.accent : ui.textSecondary}
                    />
                    <ChoiceControl value={String(globalSettings.brandAnimationMode || 'sweep')} values={[['sweep', 'Sweep'], ['glow', 'Glow']]} disabled={appearanceSynced || busyPreference} onChange={(brandAnimationMode) => runPreference(() => onLocalGlobalSettingsChange({ brandAnimationMode }))} />
                  </View>
                )}
              />
              <SettingsRow
                compact={compact}
                title="Brand text"
                description="The wordmark shown at the top-left."
                control={(
                  <TextInput
                    editable={!appearanceSynced && !busyPreference}
                    value={String(globalSettings.brandText || 'MY SPACE')}
                    onChangeText={(brandText) => runPreference(() => onLocalGlobalSettingsChange({ brandText }))}
                    style={[styles.textControl, appearanceSynced && styles.disabled]}
                  />
                )}
              />
              <SettingsRow
                compact={compact}
                title="Brand cycle"
                description="Desktop range is 3–40 seconds."
                control={(
                  <NumberStepper
                    value={Number(globalSettings.brandAnimationDuration || 14)}
                    min={3}
                    max={40}
                    disabled={appearanceSynced || busyPreference}
                    suffix="s"
                    onChange={(brandAnimationDuration) => runPreference(() => onLocalGlobalSettingsChange({ brandAnimationDuration }))}
                  />
                )}
              />
            </>
          ) : null}

          {activeSection === 'Layout & Cards' ? (
            <>
              <SettingsRow
                compact={compact}
                title="Rounded UI"
                description="Use the same shared corner language as desktop across supported surfaces."
                control={(
                  <Switch
                    value={Boolean(roundedUI.enabled)}
                    disabled={appearanceSynced || busyPreference}
                    onValueChange={(enabled) => runPreference(() => onLocalGlobalSettingsChange({
                      roundedUI: { ...roundedUI, enabled },
                    }))}
                    trackColor={{ false: ui.stroke, true: withAlpha(ui.accent, 0.55) }}
                    thumbColor={roundedUI.enabled ? ui.accent : ui.textSecondary}
                  />
                )}
              />
              <SettingsRow
                compact={compact}
                title="Shared corner radius"
                description="Desktop range: 0–32px. When Rounded UI is off, supported shared surfaces stay square."
                control={(
                  <NumberStepper
                    value={Number(roundedUI.radius ?? 16)}
                    min={0}
                    max={32}
                    disabled={appearanceSynced || busyPreference}
                    suffix="px"
                    onChange={(radius) => runPreference(() => onLocalGlobalSettingsChange({
                      roundedUI: { ...roundedUI, radius },
                    }))}
                  />
                )}
              />
              <SettingsRow
                compact={compact}
                title="Activity Center bar"
                description="Override the global rounded policy for the bottom Activity Center."
                control={(
                  <ChoiceControl
                    value={String(roundedUI.overrides?.activityBar || 'inherit')}
                    values={[['inherit', 'Inherit global'], ['on', 'Always rounded'], ['off', 'Always square']]}
                    disabled={appearanceSynced || busyPreference}
                    onChange={(activityBar) => runPreference(() => onLocalGlobalSettingsChange({
                      roundedUI: {
                        ...roundedUI,
                        overrides: { ...(roundedUI.overrides || {}), activityBar },
                      },
                    }))}
                  />
                )}
              />
              <SettingsRow
                compact={compact}
                title="Section command bars"
                description="Apply the same rounded override to Gallery, Characters, and shared section toolbars."
                control={(
                  <ChoiceControl
                    value={String(roundedUI.overrides?.sectionToolbar || roundedUI.overrides?.galleryToolbar || 'inherit')}
                    values={[['inherit', 'Inherit global'], ['on', 'Always rounded'], ['off', 'Always square']]}
                    disabled={appearanceSynced || busyPreference}
                    onChange={(sectionToolbar) => runPreference(() => onLocalGlobalSettingsChange({
                      roundedUI: {
                        ...roundedUI,
                        overrides: {
                          ...(roundedUI.overrides || {}),
                          galleryToolbar: sectionToolbar,
                          sectionToolbar,
                        },
                      },
                    }))}
                  />
                )}
              />
              <SettingsRow
                compact={compact}
                title="Entity containers"
                description="Use inset/padded entity tables and lists instead of flush full-width surfaces."
                control={(
                  <Switch
                    value={Boolean(entityContainers.padded)}
                    disabled={appearanceSynced || busyPreference}
                    onValueChange={(padded) => runPreference(() => onLocalGlobalSettingsChange({
                      entityContainers: { ...entityContainers, padded },
                    }))}
                    trackColor={{ false: ui.stroke, true: withAlpha(ui.accent, 0.55) }}
                    thumbColor={entityContainers.padded ? ui.accent : ui.textSecondary}
                  />
                )}
              />
              <SettingsRow
                compact={compact}
                title="Container padding"
                description="Desktop range: 0–32px."
                control={(
                  <NumberStepper
                    value={Number(entityContainers.padding ?? 12)}
                    min={0}
                    max={32}
                    disabled={appearanceSynced || busyPreference}
                    suffix="px"
                    onChange={(padding) => runPreference(() => onLocalGlobalSettingsChange({
                      entityContainers: { ...entityContainers, padding },
                    }))}
                  />
                )}
              />
              <SettingsRow
                compact={compact}
                title="Global card style"
                description="Used everywhere unless a section override is set."
                control={(
                  <ChoiceControl
                    value={String(cardPresentation.style || 'bordered')}
                    values={[['bordered', 'Bordered'], ['floating', 'Floating shadow']]}
                    disabled={appearanceSynced || busyPreference}
                    onChange={(style) => runPreference(() => onLocalGlobalSettingsChange({
                      cardPresentation: { ...cardPresentation, style },
                    }))}
                  />
                )}
              />
              <SettingsRow
                compact={compact}
                title="Global card hover"
                description="Shared card interaction style; touch translates hover to press/focus feedback."
                control={(
                  <ChoiceControl
                    value={String(cardPresentation.hover || 'zoom')}
                    values={[['none', 'None'], ['zoom', 'Subtle zoom'], ['lift', 'Lift'], ['glow', 'Glow']]}
                    disabled={appearanceSynced || busyPreference}
                    onChange={(hover) => runPreference(() => onLocalGlobalSettingsChange({
                      cardPresentation: { ...cardPresentation, hover },
                    }))}
                  />
                )}
              />
              <SettingsRow
                compact={compact}
                title="Global card radius"
                description="Desktop range: 0–64px, before section overrides."
                control={(
                  <NumberStepper
                    value={Number(cardPresentation.radius ?? 16)}
                    min={0}
                    max={64}
                    disabled={appearanceSynced || busyPreference}
                    suffix="px"
                    onChange={(radius) => runPreference(() => onLocalGlobalSettingsChange({
                      cardPresentation: { ...cardPresentation, radius },
                    }))}
                  />
                )}
              />
              {(['gallery', 'characters'] as const).map((sectionId) => {
                const local = cardPresentation.sections?.[sectionId] || {};
                return (
                  <View key={sectionId} style={styles.cardOverridePanel}>
                    <Text style={styles.cardOverrideTitle}>{sectionId === 'gallery' ? 'Gallery' : 'Characters'} override</Text>
                    <Text style={styles.cardOverrideDescription}>Local values take priority over the global card defaults.</Text>
                    <View style={styles.cardOverrideControls}>
                      <ChoiceControl
                        value={String(local.style || 'inherit')}
                        values={[['inherit', 'Style: global'], ['bordered', 'Bordered'], ['floating', 'Floating']]}
                        disabled={appearanceSynced || busyPreference}
                        onChange={(style) => runPreference(() => onLocalGlobalSettingsChange({
                          cardPresentation: {
                            ...cardPresentation,
                            sections: {
                              ...(cardPresentation.sections || {}),
                              [sectionId]: { ...local, style },
                            },
                          },
                        }))}
                      />
                      <ChoiceControl
                        value={String(local.hover || 'inherit')}
                        values={[['inherit', 'Hover: global'], ['none', 'None'], ['zoom', 'Zoom'], ['lift', 'Lift'], ['glow', 'Glow']]}
                        disabled={appearanceSynced || busyPreference}
                        onChange={(hover) => runPreference(() => onLocalGlobalSettingsChange({
                          cardPresentation: {
                            ...cardPresentation,
                            sections: {
                              ...(cardPresentation.sections || {}),
                              [sectionId]: { ...local, hover },
                            },
                          },
                        }))}
                      />
                      <ChoiceControl
                        value={local.radius === undefined || local.radius === null || local.radius === 'inherit' ? 'inherit' : 'local'}
                        values={[['inherit', 'Radius: global'], ['local', 'Local radius']]}
                        disabled={appearanceSynced || busyPreference}
                        onChange={(mode) => runPreference(() => onLocalGlobalSettingsChange({
                          cardPresentation: {
                            ...cardPresentation,
                            sections: {
                              ...(cardPresentation.sections || {}),
                              [sectionId]: {
                                ...local,
                                radius: mode === 'inherit' ? 'inherit' : Number(cardPresentation.radius ?? 16),
                              },
                            },
                          },
                        }))}
                      />
                      {local.radius !== undefined && local.radius !== null && local.radius !== 'inherit' ? (
                        <NumberStepper
                          value={Number(local.radius)}
                          min={0}
                          max={64}
                          disabled={appearanceSynced || busyPreference}
                          suffix="px"
                          onChange={(radius) => runPreference(() => onLocalGlobalSettingsChange({
                            cardPresentation: {
                              ...cardPresentation,
                              sections: {
                                ...(cardPresentation.sections || {}),
                                [sectionId]: { ...local, radius },
                              },
                            },
                          }))}
                        />
                      ) : null}
                    </View>
                  </View>
                );
              })}
            </>
          ) : null}

          {activeSection === 'Gallery' ? (
            <>
              <SettingsRow
                compact={compact}
                title="Gallery presentation source"
                description="Desktop mode mirrors layout, cards, spacing, and display settings. Tablet mode restores the saved local Gallery settings."
                control={<StaticControl value={appearanceSynced ? 'Desktop synced' : 'Tablet specific'} />}
              />
              <SettingsRow
                compact={compact}
                title="Current layout"
                description="The live Gallery command bar contains List, Grid, Masonry, columns, gap, scale, and padding controls."
                control={<StaticControl value={`${preferences.presentation.gallerySettings.layoutMode} · ${preferences.presentation.gallerySettings.cols} cols · ${preferences.presentation.gallerySettings.gap}px gap`} />}
              />
              <SettingsRow
                compact={compact}
                title="Video preview clips"
                description="Number of source points used by desktop hover previews."
                control={(
                  <NumberStepper
                    value={Number(globalSettings.videoPreviewClips ?? 5)}
                    min={2}
                    max={20}
                    disabled={appearanceSynced || busyPreference}
                    suffix=""
                    onChange={(videoPreviewClips) => runPreference(() => onLocalGlobalSettingsChange({ videoPreviewClips }))}
                  />
                )}
              />
              <SettingsRow
                compact={compact}
                title="Preview clip duration"
                description="Seconds per desktop hover-preview clip."
                control={(
                  <DecimalStepper
                    value={Number(globalSettings.videoPreviewDuration ?? 2)}
                    min={1}
                    max={8}
                    step={0.5}
                    disabled={appearanceSynced || busyPreference}
                    suffix="s"
                    onChange={(videoPreviewDuration) => runPreference(() => onLocalGlobalSettingsChange({ videoPreviewDuration }))}
                  />
                )}
              />
              <SettingsRow
                compact={compact}
                title="Automatic covers"
                description="Use automatic entity/media covers where the desktop feature supports them."
                control={(
                  <Switch
                    value={globalSettings.enableAutoCover !== false}
                    disabled={appearanceSynced || busyPreference}
                    onValueChange={(enableAutoCover) => runPreference(() => onLocalGlobalSettingsChange({ enableAutoCover }))}
                    trackColor={{ false: ui.stroke, true: withAlpha(ui.accent, 0.55) }}
                    thumbColor={globalSettings.enableAutoCover !== false ? ui.accent : ui.textSecondary}
                  />
                )}
              />
            </>
          ) : null}

          {activeSection === 'Home' ? (
            <>
              <SettingsRow
                compact={compact}
                title="Sync Home with desktop"
                description="Desktop mode uses the shared Home canvas. Turning it off restores the saved tablet Home exactly as you left it."
                control={(
                  <View style={styles.inlineControl}>
                    <Text style={styles.controlValue}>{homeSynced ? 'Desktop' : 'Tablet'}</Text>
                    <Switch
                      value={homeSynced}
                      disabled={busyPreference}
                      onValueChange={(value) => runPreference(() => onHomeModeChange(value ? 'desktop' : 'local'))}
                      trackColor={{ false: ui.stroke, true: withAlpha(section.home, 0.55) }}
                      thumbColor={homeSynced ? section.home : ui.textSecondary}
                    />
                    {homeSynced ? (
                      <Pressable disabled={busyPreference} onPress={() => runPreference(onRefreshHome)} style={styles.smallAction}>
                        <Text style={styles.smallActionText}>Refresh</Text>
                      </Pressable>
                    ) : null}
                  </View>
                )}
              />
              <SettingsRow
                compact={compact}
                title="Active Home layout"
                description="Home keeps separate responsive tablet/mobile geometry while content and styling can follow the desktop document."
                control={<StaticControl value={preferences.home.canvasDocument ? 'Canvas v7' : 'Classic Home'} />}
              />
              <SettingsRow
                compact={compact}
                title="Show Welcome Screen"
                description="If disabled, My Space opens directly in Gallery on the next launch, matching desktop behavior."
                control={(
                  <Switch
                    value={globalSettings.showWelcomeScreen !== false}
                    disabled={appearanceSynced || busyPreference}
                    onValueChange={(showWelcomeScreen) => runPreference(() => onLocalGlobalSettingsChange({ showWelcomeScreen }))}
                    trackColor={{ false: ui.stroke, true: withAlpha(section.home, 0.55) }}
                    thumbColor={globalSettings.showWelcomeScreen !== false ? section.home : ui.textSecondary}
                  />
                )}
              />
            </>
          ) : null}

          {activeSection === 'Character Details' ? (
            <>
              <SettingsRow compact={compact} title="Columns" description="Character grid column target. Responsive tablet/phone limits still apply." control={<NumberStepper value={Number(characterView.cols ?? 4)} min={1} max={12} disabled={appearanceSynced || busyPreference} suffix="" onChange={(cols) => runPreference(() => onLocalSectionViewSettingsChange('characters', { cols }))} />} />
              <SettingsRow compact={compact} title="Card gap" description="Spacing between character cards." control={<NumberStepper value={Number(characterView.gap ?? 12)} min={0} max={48} disabled={appearanceSynced || busyPreference} suffix="px" onChange={(gap) => runPreference(() => onLocalSectionViewSettingsChange('characters', { gap }))} />} />
              <SettingsRow compact={compact} title="Card scale" description="Scale the character card width while preserving responsive layout." control={<NumberStepper value={Number(characterView.zoom ?? 100)} min={50} max={180} disabled={appearanceSynced || busyPreference} suffix="%" onChange={(zoom) => runPreference(() => onLocalSectionViewSettingsChange('characters', { zoom }))} />} />
              <SettingsRow compact={compact} title="Page padding" description="Horizontal padding around character cards." control={<NumberStepper value={Number(characterView.padding ?? 14)} min={0} max={48} disabled={appearanceSynced || busyPreference} suffix="px" onChange={(padding) => runPreference(() => onLocalSectionViewSettingsChange('characters', { padding }))} />} />
            </>
          ) : null}

          {activeSection === 'Sources & Metadata' ? (
            <>
              <SettingsRow compact={compact} title="Android media sources" description="Folder selection, SD-card access and rescans are available from the Gallery command bar so they stay next to the library they affect." control={<StaticControl value="Gallery managed" />} />
              <SettingsRow compact={compact} title="Metadata catalog" description="Characters, Tags, Albums and Studios are stored locally and exchanged through Desktop Sync." control={<StaticControl value="Local + sync" />} />
            </>
          ) : null}

          {activeSection === 'Plugins' ? (
            <SettingsRow compact={compact} title="Desktop plugins" description="Desktop plugins run in the Electron/backend environment. The Android app consumes their synced library results without loading desktop plugin code." control={<StaticControl value="Desktop managed" />} />
          ) : null}

          {activeSection === 'Custom CSS' ? (
            <SettingsRow compact={compact} title="Native renderer" description="Custom CSS belongs to the desktop web renderer. Android uses the synced theme, rounded UI and card-presentation settings as native React Native styles." control={<StaticControl value="Native styles" />} />
          ) : null}

          {activeSection === 'Data Integrity' ? (
            <>
              <SettingsRow compact={compact} title="Sync queue state" description="Refresh pending and blocked change counts from the local database." control={<Pressable disabled={busyPreference} onPress={() => runPreference(onRefresh)} style={styles.smallAction}><Text style={styles.smallActionText}>Refresh state</Text></Pressable>} />
              <SettingsRow compact={compact} title="Current queue" description="Blocked items can be resolved from Desktop Sync with Keep tablet or Use desktop." control={<StaticControl value={String(overview.pendingChangeCount) + ' pending · ' + String(overview.blockedChangeCount) + ' blocked'} />} />
            </>
          ) : null}

          {supportState === 'loading' ? (
            <View style={styles.notice}>
              <ActivityIndicator size="small" color={section.settings} />
              <Text style={styles.noticeText}>Checking launcher icon support…</Text>
            </View>
          ) : null}

          {supportState === 'unsupported' ? (
            <View style={styles.notice}>
              <Text style={styles.noticeText}>Launcher icon switching is unavailable in this runtime.</Text>
            </View>
          ) : null}

          {message ? (
            <View style={styles.notice}>
              <Text style={styles.noticeText}>{message}</Text>
            </View>
          ) : null}
        </View>
      </ScrollView>
      )}
    </View>
  );
}

function SettingsSidebar({
  compact,
  active,
  onSelect,
}: {
  compact: boolean;
  active: string;
  onSelect: (value: string) => void;
}) {
  const { theme, styles } = useSettingsStyles();
  if (compact) {
    return (
      <View style={[styles.sidebarCompact, { backgroundColor: theme.ui.bar, borderBottomColor: theme.ui.hairline }]}>
        <View style={styles.compactHeader}>
          <Text style={[styles.sidebarEyebrow, { color: theme.ui.textMuted }]}>WORKSPACE</Text>
          <Text style={[styles.sidebarTitle, { color: theme.ui.text }]}>SETTINGS</Text>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.compactNav}>
          {SIDEBAR_GROUPS.flatMap((group) => group.items).map((item) => (
            <SidebarItem key={item} label={item} active={item === active} compact onPress={() => onSelect(item)} />
          ))}
        </ScrollView>
      </View>
    );
  }

  return (
    <View style={[styles.sidebar, { backgroundColor: theme.ui.bar, borderRightColor: theme.ui.hairline }]}>
      <View style={styles.sidebarHeader}>
        <Text style={[styles.sidebarEyebrow, { color: theme.ui.textMuted }]}>WORKSPACE</Text>
        <Text style={[styles.sidebarTitle, { color: theme.ui.text }]}>SETTINGS</Text>
        <Text style={[styles.sidebarDescription, { color: theme.ui.textMuted }]}>Customize the interface, library behavior, processing, and advanced tools.</Text>
      </View>
      <ScrollView contentContainerStyle={styles.sidebarGroups}>
        {SIDEBAR_GROUPS.map((group) => (
          <View key={group.label} style={styles.sidebarGroup}>
            <Text style={[styles.sidebarGroupLabel, { color: theme.ui.textMuted }]}>{group.label}</Text>
            {group.items.map((item) => (
              <SidebarItem key={item} label={item} active={item === active} onPress={() => onSelect(item)} />
            ))}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

function SidebarItem({
  label,
  active,
  compact = false,
  onPress,
}: {
  label: string;
  active: boolean;
  compact?: boolean;
  onPress: () => void;
}) {
  const { theme, styles } = useSettingsStyles();
  return (
    <Pressable
      onPress={onPress}
      style={[
        styles.sidebarItem,
        compact && styles.sidebarItemCompact,
        active && { backgroundColor: withAlpha(theme.ui.accent, 0.10) },
      ]}
    >
      {active ? <View style={[styles.sidebarMarker, { backgroundColor: theme.ui.accent, shadowColor: theme.ui.accent }]} /> : <View style={styles.sidebarMarkerPlaceholder} />}
      <Text style={[styles.sidebarItemText, { color: active ? theme.ui.text : theme.ui.textSecondary }, active && styles.sidebarItemTextActive]}>{label}</Text>
    </Pressable>
  );
}

function SettingsRow({
  compact,
  title,
  description,
  control,
}: {
  compact: boolean;
  title: string;
  description: string;
  control: React.ReactNode;
}) {
  const { theme, styles } = useSettingsStyles();
  return (
    <View style={[styles.settingsRow, { borderBottomColor: theme.ui.hairline }, compact && styles.settingsRowCompact]}>
      <View style={styles.settingsCopy}>
        <Text style={[styles.settingsTitle, { color: theme.ui.text }]}>{title}</Text>
        <Text style={[styles.settingsDescription, { color: theme.ui.textSecondary }]}>{description}</Text>
      </View>
      <View style={[styles.settingsControl, compact && styles.settingsControlCompact]}>{control}</View>
    </View>
  );
}

function StaticControl({ value }: { value: string }) {
  const { theme, styles } = useSettingsStyles();
  return (
    <View style={[styles.staticControl, { borderColor: theme.ui.hairline, backgroundColor: theme.ui.soft, borderRadius: theme.radius.global }]}>
      <Text style={[styles.staticControlText, { color: theme.ui.textSecondary }]}>{value}</Text>
    </View>
  );
}

function ChoiceControl({
  value,
  values,
  disabled,
  onChange,
}: {
  value: string;
  values: Array<[string, string]>;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const { theme, styles } = useSettingsStyles();
  return (
    <View style={[styles.choiceControl, disabled && styles.disabled]}>
      {values.map(([id, label]) => (
        <Pressable
          key={id}
          disabled={disabled}
          onPress={() => onChange(id)}
          style={[
            styles.choiceButton,
            { borderColor: theme.ui.hairline, backgroundColor: theme.ui.soft, borderRadius: theme.radius.global },
            value === id && { borderColor: withAlpha(theme.ui.accent, 0.64), backgroundColor: withAlpha(theme.ui.accent, 0.12) },
          ]}
        >
          <Text style={[styles.choiceButtonText, { color: value === id ? theme.ui.text : theme.ui.textSecondary }]}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function NumberStepper({
  value,
  min,
  max,
  disabled,
  suffix,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  disabled: boolean;
  suffix: string;
  onChange: (value: number) => void;
}) {
  const { theme, styles } = useSettingsStyles();
  return (
    <View style={[styles.numberStepper, { borderColor: theme.ui.hairline, borderRadius: theme.radius.global }, disabled && styles.disabled]}>
      <Pressable disabled={disabled} onPress={() => onChange(Math.max(min, value - 1))} style={[styles.numberButton, { backgroundColor: theme.ui.soft }]}><Text style={[styles.numberButtonText, { color: theme.ui.text }]}>−</Text></Pressable>
      <Text style={[styles.numberValue, { color: theme.ui.textSecondary }]}>{value}{suffix}</Text>
      <Pressable disabled={disabled} onPress={() => onChange(Math.min(max, value + 1))} style={[styles.numberButton, { backgroundColor: theme.ui.soft }]}><Text style={[styles.numberButtonText, { color: theme.ui.text }]}>+</Text></Pressable>
    </View>
  );
}

function DecimalStepper({
  value,
  min,
  max,
  step,
  disabled,
  suffix,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  disabled: boolean;
  suffix: string;
  onChange: (value: number) => void;
}) {
  const { theme, styles } = useSettingsStyles();
  const clamp = (next: number) => Math.max(min, Math.min(max, Math.round(next * 100) / 100));
  return (
    <View style={[styles.numberStepper, { borderColor: theme.ui.hairline, borderRadius: theme.radius.global }, disabled && styles.disabled]}>
      <Pressable disabled={disabled} onPress={() => onChange(clamp(value - step))} style={[styles.numberButton, { backgroundColor: theme.ui.soft }]}><Text style={[styles.numberButtonText, { color: theme.ui.text }]}>−</Text></Pressable>
      <Text style={[styles.numberValue, { color: theme.ui.textSecondary }]}>{value}{suffix}</Text>
      <Pressable disabled={disabled} onPress={() => onChange(clamp(value + step))} style={[styles.numberButton, { backgroundColor: theme.ui.soft }]}><Text style={[styles.numberButtonText, { color: theme.ui.text }]}>+</Text></Pressable>
    </View>
  );
}

function createStyles(theme: RuntimeThemeContextValue) {
  const { ui } = theme;
  return StyleSheet.create({
  shell: { flex: 1, flexDirection: 'row', backgroundColor: ui.background },
  shellCompact: { flexDirection: 'column' },
  syncPane: { flex: 1, minWidth: 0, backgroundColor: ui.background },
  sidebar: {
    width: 250,
    minWidth: 250,
    borderRightWidth: 1,
    borderRightColor: ui.hairline,
    backgroundColor: ui.bar,
  },
  sidebarHeader: {
    paddingHorizontal: 22,
    paddingTop: 22,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: ui.hairline,
    gap: 5,
  },
  sidebarEyebrow: { color: ui.textMuted, fontSize: 9, fontWeight: '800', letterSpacing: 1.44 },
  sidebarTitle: { color: ui.text, fontSize: 19, fontWeight: '800', letterSpacing: 1.52 },
  sidebarDescription: { color: ui.textMuted, fontSize: 9, lineHeight: 14, maxWidth: 200 },
  sidebarGroups: { paddingHorizontal: 12, paddingBottom: 24 },
  sidebarGroup: { paddingTop: 16, paddingBottom: 14, borderBottomWidth: 1, borderBottomColor: ui.hairline },
  sidebarGroupLabel: { paddingHorizontal: 8, paddingBottom: 8, color: ui.textMuted, fontSize: 9, fontWeight: '800', letterSpacing: 1.44 },
  sidebarItem: {
    minHeight: 34,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingLeft: 7,
    paddingRight: 10,
  },
  sidebarItemCompact: { minHeight: 34, paddingHorizontal: 8 },
  sidebarItemActive: { backgroundColor: withAlpha(ui.accent, 0.10) },
  sidebarMarker: { width: 3, height: 15, backgroundColor: ui.accent, shadowColor: ui.accent, shadowOpacity: 0.6, shadowRadius: 11 },
  sidebarMarkerPlaceholder: { width: 3, height: 15 },
  sidebarItemText: { color: ui.textSecondary, fontSize: 12, fontWeight: '700' },
  sidebarItemTextActive: { color: ui.text, fontWeight: '800' },
  sidebarCompact: {
    minHeight: 102,
    borderBottomWidth: 1,
    borderBottomColor: ui.hairline,
    backgroundColor: ui.bar,
    paddingTop: 12,
  },
  compactHeader: { paddingHorizontal: 18, paddingBottom: 9 },
  compactNav: { gap: 3, paddingHorizontal: 12, paddingBottom: 10, alignItems: 'center' },
  contentScroll: { flex: 1 },
  content: { paddingHorizontal: 52, paddingTop: 34, paddingBottom: 84 },
  contentCompact: { paddingHorizontal: 18, paddingTop: 24, paddingBottom: 64 },
  contentInner: { width: '100%', maxWidth: 1080, alignSelf: 'center' },
  heading: { paddingBottom: 22, borderBottomWidth: 1, borderBottomColor: ui.hairline },
  eyebrow: { color: ui.textMuted, fontSize: 9, fontWeight: '800', letterSpacing: 1.44 },
  title: { color: ui.text, fontSize: 25, fontWeight: '800', marginTop: 8 },
  subtitle: { color: ui.textSecondary, fontSize: 11, marginTop: 6 },
  settingsRow: {
    minHeight: 108,
    paddingHorizontal: 4,
    paddingVertical: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 28,
    borderBottomWidth: 1,
    borderBottomColor: ui.hairline,
  },
  settingsRowCompact: {
    minHeight: 0,
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: 14,
  },
  settingsCopy: { flex: 1, minWidth: 180 },
  settingsTitle: { color: ui.text, fontSize: 16, fontWeight: '700' },
  settingsDescription: { color: ui.textSecondary, fontSize: 11, marginTop: 7 },
  settingsControl: { minWidth: 190, alignItems: 'flex-end' },
  settingsControlCompact: { minWidth: 0, alignItems: 'flex-start' },
  staticControl: {
    minWidth: 164,
    height: 36,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: ui.hairline,
    backgroundColor: ui.soft,
  },
  staticControlText: { color: ui.textSecondary, fontSize: 10, fontWeight: '600' },
  inlineControl: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 8 },
  controlValue: { color: ui.textSecondary, fontSize: 10, fontWeight: '800' },
  smallAction: {
    minHeight: 30,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: ui.hairline,
    backgroundColor: ui.soft,
  },
  smallActionText: { color: ui.accent, fontSize: 9, fontWeight: '800' },
  choiceControl: { maxWidth: 420, flexDirection: 'row', flexWrap: 'wrap', gap: 5, justifyContent: 'flex-end' },
  choiceButton: {
    minHeight: 32,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: ui.hairline,
    backgroundColor: ui.soft,
  },
  choiceButtonActive: { borderColor: withAlpha(ui.accent, 0.64), backgroundColor: withAlpha(ui.accent, 0.12) },
  choiceButtonText: { color: ui.textSecondary, fontSize: 9, fontWeight: '700' },
  choiceButtonTextActive: { color: ui.text },
  textControl: {
    width: 220,
    minHeight: 36,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: ui.stroke,
    backgroundColor: ui.input,
    color: ui.text,
    fontSize: 10,
  },
  numberStepper: { height: 34, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: ui.hairline },
  numberButton: { width: 34, height: 32, alignItems: 'center', justifyContent: 'center', backgroundColor: ui.soft },
  numberButtonText: { color: ui.text, fontSize: 16, fontWeight: '700' },
  numberValue: { minWidth: 52, textAlign: 'center', color: ui.textSecondary, fontSize: 10, fontWeight: '800' },
  cardOverridePanel: {
    marginTop: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: ui.hairline,
    backgroundColor: ui.soft,
    gap: 8,
  },
  cardOverrideTitle: { color: ui.text, fontSize: 14, fontWeight: '800', textTransform: 'capitalize' },
  cardOverrideDescription: { color: ui.textMuted, fontSize: 9 },
  cardOverrideControls: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  placeholderPanel: { marginTop: 18, padding: 18, borderWidth: 1, borderColor: ui.hairline, backgroundColor: ui.soft },
  placeholderTitle: { color: ui.text, fontSize: 16, fontWeight: '800' },
  placeholderText: { color: ui.textSecondary, fontSize: 10, lineHeight: 16, marginTop: 7 },
  iconChoices: { flexDirection: 'row', gap: 10 },
  iconChoice: {
    width: 110,
    height: 96,
    padding: 8,
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: ui.hairline,
    backgroundColor: ui.soft,
  },
  iconChoiceActive: {
    borderColor: withAlpha(ui.accent, 0.78),
    backgroundColor: withAlpha(ui.accent, 0.08),
    shadowColor: ui.accent,
    shadowOpacity: 0.28,
    shadowRadius: 8,
    elevation: 4,
  },
  iconChoicePressed: { transform: [{ translateY: -1 }] },
  iconPreview: { width: 58, height: 58, alignItems: 'center', justifyContent: 'center' },
  busyOverlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.base.overlay },
  iconLabel: { color: ui.textSecondary, fontSize: 9, fontWeight: '700' },
  iconLabelActive: { color: ui.text },
  disabled: { opacity: 0.45 },
  notice: {
    minHeight: 38,
    marginTop: 14,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: ui.hairline,
    backgroundColor: ui.soft,
  },
  noticeText: { color: ui.textSecondary, fontSize: 9 },
  });
}
