import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';

import type { DeviceDescriptor, SyncOverview } from './src/domain/sync';
import { ensureLocalDevice } from './src/services/deviceService';
import { getSyncOverview, pairWithDesktop } from './src/services/syncService';
import { initializeDatabase } from './src/storage/database';

type BootState = 'booting' | 'ready' | 'error';

export default function App() {
  const { width } = useWindowDimensions();
  const isTablet = width >= 720;
  const [bootState, setBootState] = useState<BootState>('booting');
  const [device, setDevice] = useState<DeviceDescriptor | null>(null);
  const [overview, setOverview] = useState<SyncOverview | null>(null);
  const [error, setError] = useState('');
  const [endpoint, setEndpoint] = useState('http://192.168.1.2:8000');
  const [pairingCode, setPairingCode] = useState('');
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairingMessage, setPairingMessage] = useState('');

  const compactDeviceId = useMemo(() => {
    if (!device?.deviceId) return '—';
    return `${device.deviceId.slice(0, 8)}…${device.deviceId.slice(-4)}`;
  }, [device]);

  async function refreshOverview() {
    setOverview(await getSyncOverview());
  }

  useEffect(() => {
    let alive = true;

    (async () => {
      try {
        await initializeDatabase();
        const localDevice = await ensureLocalDevice();
        const nextOverview = await getSyncOverview();
        if (!alive) return;
        setDevice(localDevice);
        setOverview(nextOverview);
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

  async function handlePair() {
    if (!endpoint.trim() || !pairingCode.trim()) return;
    setPairingBusy(true);
    setPairingMessage('');
    try {
      const result = await pairWithDesktop(endpoint, pairingCode);
      setPairingMessage(`Paired with ${result.localDevice.name}`);
      setPairingCode('');
      await refreshOverview();
    } catch (pairError) {
      setPairingMessage(pairError instanceof Error ? pairError.message : String(pairError));
    } finally {
      setPairingBusy(false);
    }
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={[styles.page, isTablet && styles.pageTablet]}>
        <View style={styles.brandRow}>
          <View>
            <Text style={styles.eyebrow}>MY SPACE</Text>
            <Text style={styles.title}>Android foundation</Text>
            <Text style={styles.subtitle}>Local-first • tablet-first • offline capable</Text>
          </View>
          <View style={[styles.statusPill, bootState === 'ready' && styles.statusPillReady]}>
            <View style={[styles.statusDot, bootState === 'ready' && styles.statusDotReady]} />
            <Text style={styles.statusText}>{bootState}</Text>
          </View>
        </View>

        {bootState === 'booting' && (
          <View style={styles.centerState}>
            <ActivityIndicator size="large" color="#ffb000" />
            <Text style={styles.muted}>Preparing the local database and device identity…</Text>
          </View>
        )}

        {bootState === 'error' && (
          <View style={[styles.panel, styles.errorPanel]}>
            <Text style={styles.panelTitle}>Foundation startup failed</Text>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        {bootState === 'ready' && device && overview && (
          <>
            <View style={[styles.grid, isTablet && styles.gridTablet]}>
              <InfoCard label="Device" value={device.name} detail={`${device.deviceType} • ${compactDeviceId}`} />
              <InfoCard label="Local database" value="Ready" detail="SQLite • WAL • offline state" />
              <InfoCard label="Paired PCs" value={String(overview.peerCount)} detail="Trusted desktop peers" />
              <InfoCard label="Pending changes" value={String(overview.pendingChangeCount)} detail="Queued for sync" />
            </View>

            <View style={styles.panel}>
              <Text style={styles.panelKicker}>DEVICE CAPABILITIES</Text>
              <View style={styles.chipRow}>
                {device.capabilities.map((capability) => (
                  <View key={capability} style={styles.chip}>
                    <Text style={styles.chipText}>{capability.replaceAll('_', ' ')}</Text>
                  </View>
                ))}
              </View>
            </View>

            <View style={styles.panel}>
              <Text style={styles.panelKicker}>PAIR A DESKTOP</Text>
              <Text style={styles.panelTitle}>Connect to My Space on Windows</Text>
              <Text style={styles.muted}>
                Enter the desktop LAN endpoint and the short pairing code shown by the desktop backend.
              </Text>
              <View style={[styles.formRow, isTablet && styles.formRowTablet]}>
                <TextInput
                  value={endpoint}
                  onChangeText={setEndpoint}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="http://192.168.1.2:8000"
                  placeholderTextColor="#777"
                  style={[styles.input, styles.endpointInput]}
                />
                <TextInput
                  value={pairingCode}
                  onChangeText={setPairingCode}
                  keyboardType="number-pad"
                  maxLength={6}
                  placeholder="000000"
                  placeholderTextColor="#777"
                  style={[styles.input, styles.codeInput]}
                />
                <Pressable
                  accessibilityRole="button"
                  disabled={pairingBusy || pairingCode.length !== 6}
                  onPress={handlePair}
                  style={({ pressed }) => [
                    styles.button,
                    pressed && styles.buttonPressed,
                    (pairingBusy || pairingCode.length !== 6) && styles.buttonDisabled,
                  ]}
                >
                  <Text style={styles.buttonText}>{pairingBusy ? 'Pairing…' : 'Pair PC'}</Text>
                </Pressable>
              </View>
              {!!pairingMessage && <Text style={styles.pairingMessage}>{pairingMessage}</Text>}
            </View>

            <View style={styles.panel}>
              <Text style={styles.panelKicker}>FOUNDATION CONTRACTS</Text>
              <Text style={styles.panelTitle}>Media is logical; files are replicas</Text>
              <Text style={styles.muted}>
                MediaAsset owns shared identity and metadata. MediaReplica records where a physical copy exists on each device.
              </Text>
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function InfoCard({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <View style={styles.infoCard}>
      <Text style={styles.cardLabel}>{label}</Text>
      <Text style={styles.cardValue}>{value}</Text>
      <Text style={styles.cardDetail}>{detail}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#080808' },
  page: { padding: 18, gap: 16, minHeight: '100%' },
  pageTablet: { paddingHorizontal: 34, paddingVertical: 24, maxWidth: 1180, width: '100%', alignSelf: 'center' },
  brandRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 },
  eyebrow: { color: '#ff4c9a', fontWeight: '800', letterSpacing: 3.2, fontSize: 12 },
  title: { color: '#fff', fontWeight: '800', fontSize: 30, marginTop: 4 },
  subtitle: { color: '#8d8d8d', marginTop: 5, fontSize: 14 },
  statusPill: { flexDirection: 'row', alignItems: 'center', gap: 7, borderWidth: 1, borderColor: '#3b3b3b', borderRadius: 999, paddingHorizontal: 11, paddingVertical: 7, backgroundColor: '#111' },
  statusPillReady: { borderColor: '#245c43' },
  statusDot: { width: 7, height: 7, borderRadius: 99, backgroundColor: '#777' },
  statusDotReady: { backgroundColor: '#45d483' },
  statusText: { color: '#c9c9c9', textTransform: 'uppercase', fontSize: 10, fontWeight: '800', letterSpacing: 0.8 },
  centerState: { minHeight: 280, alignItems: 'center', justifyContent: 'center', gap: 14 },
  grid: { gap: 12 },
  gridTablet: { flexDirection: 'row', flexWrap: 'wrap' },
  infoCard: { flexGrow: 1, flexBasis: 220, minWidth: 210, backgroundColor: '#111', borderWidth: 1, borderColor: '#242424', borderRadius: 18, padding: 16 },
  cardLabel: { color: '#8e8e8e', fontSize: 11, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 1.2 },
  cardValue: { color: '#f5f5f5', fontWeight: '800', fontSize: 22, marginTop: 8 },
  cardDetail: { color: '#777', fontSize: 12, marginTop: 5 },
  panel: { backgroundColor: '#0f0f0f', borderWidth: 1, borderColor: '#242424', borderRadius: 20, padding: 18, gap: 10 },
  errorPanel: { borderColor: '#7a2834' },
  errorText: { color: '#ff8897' },
  panelKicker: { color: '#ffb000', fontSize: 10, fontWeight: '800', letterSpacing: 1.6 },
  panelTitle: { color: '#f5f5f5', fontSize: 18, fontWeight: '800' },
  muted: { color: '#8a8a8a', lineHeight: 20 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { backgroundColor: '#181818', borderWidth: 1, borderColor: '#303030', borderRadius: 999, paddingHorizontal: 11, paddingVertical: 7 },
  chipText: { color: '#c7c7c7', fontSize: 12 },
  formRow: { gap: 10 },
  formRowTablet: { flexDirection: 'row', alignItems: 'center' },
  input: { color: '#fff', backgroundColor: '#171717', borderWidth: 1, borderColor: '#303030', borderRadius: 12, paddingHorizontal: 13, height: 48 },
  endpointInput: { flexGrow: 1, flexBasis: 320 },
  codeInput: { width: 118, letterSpacing: 3, textAlign: 'center' },
  button: { height: 48, paddingHorizontal: 20, borderRadius: 12, backgroundColor: '#ffb000', alignItems: 'center', justifyContent: 'center' },
  buttonPressed: { opacity: 0.82 },
  buttonDisabled: { opacity: 0.35 },
  buttonText: { color: '#090909', fontWeight: '900' },
  pairingMessage: { color: '#80d6ff', fontSize: 12 },
});
