import {
  createContext,
  type PropsWithChildren,
  useContext,
  useMemo,
} from 'react';
import { StyleSheet, type ImageStyle, type TextStyle, type ViewStyle } from 'react-native';
import {
  DEFAULT_PRESENTATION,
  type PresentationSnapshot,
} from '../services/devicePreferencesService';
import { resolveRuntimeTheme, type RuntimeTheme } from './runtimeTheme';

export type RuntimeThemeContextValue = RuntimeTheme & {
  presentation: PresentationSnapshot;
};

const DEFAULT_RUNTIME_THEME: RuntimeThemeContextValue = {
  ...resolveRuntimeTheme(DEFAULT_PRESENTATION),
  presentation: DEFAULT_PRESENTATION,
};

const RuntimeThemeContext = createContext<RuntimeThemeContextValue>(DEFAULT_RUNTIME_THEME);

export function RuntimeThemeProvider({
  presentation,
  children,
}: PropsWithChildren<{ presentation?: PresentationSnapshot }>) {
  const resolvedPresentation = presentation ?? DEFAULT_PRESENTATION;
  const value = useMemo<RuntimeThemeContextValue>(() => ({
    ...resolveRuntimeTheme(resolvedPresentation),
    presentation: resolvedPresentation,
  }), [resolvedPresentation]);

  return (
    <RuntimeThemeContext.Provider value={value}>
      {children}
    </RuntimeThemeContext.Provider>
  );
}

export function useRuntimeTheme() {
  return useContext(RuntimeThemeContext);
}

type NamedRuntimeStyles<T> = { [Key in keyof T]: ViewStyle | TextStyle | ImageStyle };

/**
 * Helper for screens that need StyleSheet values to change immediately with the
 * resolved tablet/desktop presentation. Keep the factory stable (declare it at
 * module scope) so only theme changes rebuild the StyleSheet.
 */
export function useRuntimeStyles<T extends NamedRuntimeStyles<T>>(
  factory: (theme: RuntimeThemeContextValue) => T,
) {
  const theme = useRuntimeTheme();
  return useMemo(() => StyleSheet.create(factory(theme)), [factory, theme]);
}
