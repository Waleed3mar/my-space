import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, SafeAreaView, StyleSheet, Text, View } from 'react-native';

import { GalleryScreen } from './src/components/GalleryScreen';
import { SyncScreen } from './src/components/SyncScreen';
import type { DeviceDescriptor, SyncOverview } from './src/domain/sync';
import { ensureLocalDevice } from './src/services/deviceService';
import { getSyncOverview } from './src/services/syncService';
import { initializeDatabase } from './src/storage/database';

type BootState = 'booting' | 'ready' | 'error';
type AppSurface = 'gallery' | 'sync';

export default function App() {
  const [bootState, setBootState] = useState<BootState>('booting');
  const [surface, setSurface] = useState<AppSurface>('gallery');
  const [device, setDevice] = useState<DeviceDescriptor | null>(null);
  const [overview, setOverview] = useState<SyncOverview>({ peerCount: 0, pendingChangeCount: 0 });
  const [error, setError] = useState('');

  async function refreshOverview() {
    setOverview(await getSyncOverview());
  }

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        await initializeDatabase();
        const localDevice = await ensureLocalDevice();
        const syncOverview = await getSyncOverview();
        if (!alive) return;
        setDevice(localDevice);
        setOverview(syncOverview);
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

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="light" />
      <View style={styles.appHeader}>
        <View style={styles.brandBlock}>
          <Text style={styles.brand}>MY <Text style={styles.brandAccent}>SPACE</Text></Text>
          <Text style={styles.deviceLabel} numberOfLines={1}>{device?.name || 'Android'}</Text>
        </View>
        <View style={styles.nav}>
          <NavButton label="Gallery" active={surface === 'gallery'} onPress={() => setSurface('gallery')} />
          <NavButton label={overview.peerCount ? `Sync · ${overview.peerCount}` : 'Sync'} active={surface === 'sync'} onPress={() => setSurface('sync')} />
        </View>
      </View>

      {bootState === 'booting' ? (
        <View style={styles.centerState}>
          <ActivityIndicator size="large" color="#ffb000" />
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
        <View style={styles.content}>
          {surface === 'gallery' ? (
            <GalleryScreen device={device} />
          ) : (
            <SyncScreen device={device} overview={overview} onRefresh={refreshOverview} />
          )}
        </View>
      ) : null}
    </SafeAreaView>
  );
}

function NavButton({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.navButton, active && styles.navButtonActive]}>
      <Text style={[styles.navText, active && styles.navTextActive]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#080808' },
  appHeader: {
    minHeight: 58,
    paddingHorizontal: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#252525',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    backgroundColor: '#0a0a0a',
  },
  brandBlock: { minWidth: 110, flexShrink: 1 },
  brand: { color: '#ff4c9a', fontWeight: '900', fontSize: 14, letterSpacing: 2.5 },
  brandAccent: { color: '#65e6c4' },
  deviceLabel: { color: '#555', fontSize: 9, marginTop: 2, maxWidth: 190 },
  nav: { flexDirection: 'row', gap: 7 },
  navButton: { minHeight: 34, paddingHorizontal: 13, borderRadius: 999, borderWidth: 1, borderColor: '#242424', backgroundColor: '#111', alignItems: 'center', justifyContent: 'center' },
  navButtonActive: { borderColor: '#8c6720', backgroundColor: '#211a0c' },
  navText: { color: '#777', fontSize: 10, fontWeight: '800' },
  navTextActive: { color: '#ffc33e' },
  content: { flex: 1 },
  centerState: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 10 },
  centerTitle: { color: '#eee', fontSize: 18, fontWeight: '900' },
  centerText: { color: '#777', textAlign: 'center', fontSize: 11 },
  errorTitle: { color: '#ff6d83', fontSize: 18, fontWeight: '900' },
  errorText: { color: '#999', textAlign: 'center', maxWidth: 620 },
});
