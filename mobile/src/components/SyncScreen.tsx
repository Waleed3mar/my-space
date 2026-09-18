import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import type { DeviceDescriptor, SyncOverview, SyncPeer, SyncTransport } from '../domain/sync';
import { listSyncPeers, pairWithDesktop, setPeerTransport, syncAllPeers } from '../services/syncService';

export function SyncScreen({
  device,
  overview,
  onRefresh,
}: {
  device: DeviceDescriptor;
  overview: SyncOverview;
  onRefresh: () => Promise<void>;
}) {
  const [endpoint, setEndpoint] = useState('http://192.168.1.2:18472');
  const [pairingCode, setPairingCode] = useState('');
  const [transport, setTransport] = useState<SyncTransport>('usb');
  const [busy, setBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [syncMessage, setSyncMessage] = useState('');
  const [peers, setPeers] = useState<SyncPeer[]>([]);
  const [wifiEditFor, setWifiEditFor] = useState<string | null>(null);
  const [wifiValue, setWifiValue] = useState('');
  const [transportBusy, setTransportBusy] = useState('');
  const [transportMessage, setTransportMessage] = useState('');
  const compactDeviceId = useMemo(
    () => `${device.deviceId.slice(0, 8)}…${device.deviceId.slice(-4)}`,
    [device.deviceId],
  );

  const refreshPeers = useCallback(async () => {
    setPeers(await listSyncPeers());
  }, []);

  useEffect(() => {
    refreshPeers().catch(() => undefined);
  }, [refreshPeers]);

  async function handlePair() {
    if (pairingCode.length !== 6 || (transport === 'wifi' && !endpoint.trim())) return;
    setBusy(true);
    setMessage('');
    try {
      const result = await pairWithDesktop(endpoint, pairingCode, transport);
      setPairingCode('');
      setMessage(`Paired with ${result.localDevice.name}`);
      await onRefresh();
      await refreshPeers();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function handleTransport(peer: SyncPeer, next: SyncTransport) {
    if (transportBusy) return;
    if (next === 'wifi' && !peer.wifiEndpoint) {
      setWifiEditFor(peer.deviceId);
      setWifiValue('');
      return;
    }
    setTransportBusy(peer.deviceId);
    setTransportMessage('');
    try {
      await setPeerTransport(peer.deviceId, next);
      await refreshPeers();
    } catch (error) {
      setTransportMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setTransportBusy('');
    }
  }

  async function handleWifiSave(peer: SyncPeer) {
    if (transportBusy || !wifiValue.trim()) return;
    setTransportBusy(peer.deviceId);
    setTransportMessage('');
    try {
      await setPeerTransport(peer.deviceId, 'wifi', wifiValue);
      setWifiEditFor(null);
      await refreshPeers();
    } catch (error) {
      setTransportMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setTransportBusy('');
    }
  }

  async function handleSync() {
    if (!peers.length) return;
    setSyncBusy(true);
    setSyncMessage('Syncing metadata and library availability…');
    try {
      const results = await syncAllPeers();
      const libraryItems = results.reduce((sum, result) => sum + result.libraryItems, 0);
      const pushed = results.reduce((sum, result) => sum + result.pushed, 0);
      const pulled = results.reduce((sum, result) => sum + result.pulled, 0);
      setSyncMessage(`${libraryItems} library items · ${pushed} pushed · ${pulled} pulled`);
      await Promise.all([onRefresh(), refreshPeers()]);
    } catch (error) {
      setSyncMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setSyncBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <View>
        <Text style={styles.kicker}>DEVICE & SYNC</Text>
        <Text style={styles.title}>Connect your library</Text>
        <Text style={styles.subtitle}>This tablet stays fully local-first. Pairing adds trusted PC sync without making the PC a required server.</Text>
      </View>

      <View style={styles.grid}>
        <InfoCard label="Device" value={device.name} detail={`${device.deviceType} · ${compactDeviceId}`} />
        <InfoCard label="Paired PCs" value={String(overview.peerCount)} detail="Trusted desktop peers" />
        <InfoCard label="Pending changes" value={String(overview.pendingChangeCount)} detail="Offline queue" />
      </View>

      <View style={styles.panel}>
        <View style={styles.syncHeaderRow}>
          <View style={styles.syncHeaderText}>
            <Text style={styles.panelKicker}>SYNC NOW</Text>
            <Text style={styles.panelTitle}>Refresh metadata and PC media</Text>
            <Text style={styles.body}>Remote files appear in Gallery immediately. Download only the files you want stored offline on this tablet.</Text>
          </View>
          <Pressable disabled={syncBusy || !peers.length} onPress={handleSync} style={[styles.button, (syncBusy || !peers.length) && styles.disabled]}>
            {syncBusy ? <ActivityIndicator color="#080808" /> : <Text style={styles.buttonText}>Sync now</Text>}
          </Pressable>
        </View>
        {peers.length ? (
          <View style={styles.peerList}>
            {peers.map((peer) => (
              <View key={peer.deviceId} style={styles.peerRow}>
                <View style={styles.peerDot} />
                <View style={styles.peerText}>
                  <Text style={styles.peerName}>{peer.name}</Text>
                  <Text style={styles.peerEndpoint} numberOfLines={1}>{peer.endpoint}</Text>
                  <View style={styles.peerTransportRow}>
                    <Pressable disabled={transportBusy === peer.deviceId} onPress={() => handleTransport(peer, 'usb')} style={[styles.miniTransport, peer.transport === 'usb' && styles.miniTransportActive]}>
                      <Text style={[styles.miniTransportText, peer.transport === 'usb' && styles.miniTransportTextActive]}>USB</Text>
                    </Pressable>
                    <Pressable disabled={transportBusy === peer.deviceId} onPress={() => handleTransport(peer, 'wifi')} style={[styles.miniTransport, peer.transport === 'wifi' && styles.miniTransportActive]}>
                      <Text style={[styles.miniTransportText, peer.transport === 'wifi' && styles.miniTransportTextActive]}>Wi-Fi</Text>
                    </Pressable>
                    {transportBusy === peer.deviceId ? <ActivityIndicator size="small" color="#ffb000" /> : null}
                  </View>
                  {wifiEditFor === peer.deviceId ? (
                    <View style={styles.wifiEditRow}>
                      <TextInput value={wifiValue} onChangeText={setWifiValue} autoCapitalize="none" autoCorrect={false} placeholder="http://192.168.1.12:18472" placeholderTextColor="#666" style={[styles.input, styles.wifiInput]} />
                      <Pressable disabled={!wifiValue.trim()} onPress={() => handleWifiSave(peer)} style={[styles.miniTransport, styles.miniTransportActive]}>
                        <Text style={[styles.miniTransportText, styles.miniTransportTextActive]}>Save</Text>
                      </Pressable>
                      <Pressable onPress={() => setWifiEditFor(null)} style={styles.miniTransport}>
                        <Text style={styles.miniTransportText}>Cancel</Text>
                      </Pressable>
                    </View>
                  ) : null}
                </View>
                <Text style={styles.peerPlatform}>{peer.platform}</Text>
              </View>
            ))}
            {transportMessage ? <Text style={styles.message}>{transportMessage}</Text> : null}
          </View>
        ) : (
          <Text style={styles.body}>Pair a Windows PC first.</Text>
        )}
        {syncMessage ? <Text style={styles.message}>{syncMessage}</Text> : null}
      </View>

      <View style={styles.panel}>
        <Text style={styles.panelKicker}>PAIR WINDOWS PC</Text>
        <Text style={styles.panelTitle}>Enter the LAN endpoint and six-digit code</Text>
        <Text style={styles.body}>The code is generated by the My Space backend on the desktop and expires automatically.</Text>
        <View style={styles.transportRow}>
          <Pressable onPress={() => setTransport('usb')} style={[styles.transportButton, transport === 'usb' && styles.transportActive]}><Text style={styles.buttonText}>USB cable</Text></Pressable>
          <Pressable onPress={() => setTransport('wifi')} style={[styles.transportButton, transport === 'wifi' && styles.transportActive]}><Text style={styles.buttonText}>Wi-Fi LAN</Text></Pressable>
        </View>
        {transport === 'usb' ? (
          <View style={styles.usbEndpointHint}>
            <Text style={styles.usbEndpointText}>USB cable uses the local USB tunnel endpoint automatically.</Text>
          </View>
        ) : (
          <TextInput
          value={endpoint}
          onChangeText={setEndpoint}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder='http://192.168.1.2:18472'
          placeholderTextColor="#666"
          style={styles.input}
          />
        )}
        <View style={styles.pairRow}>
          <TextInput
            value={pairingCode}
            onChangeText={setPairingCode}
            keyboardType="number-pad"
            maxLength={6}
            placeholder="000000"
            placeholderTextColor="#666"
            style={[styles.input, styles.codeInput]}
          />
          <Pressable disabled={busy || pairingCode.length !== 6} onPress={handlePair} style={[styles.button, (busy || pairingCode.length !== 6) && styles.disabled]}>
            {busy ? <ActivityIndicator color="#080808" /> : <Text style={styles.buttonText}>Pair PC</Text>}
          </Pressable>
        </View>
        {message ? <Text style={styles.message}>{message}</Text> : null}
      </View>

      <View style={styles.panel}>
        <Text style={styles.panelKicker}>CAPABILITIES</Text>
        <View style={styles.chips}>
          {device.capabilities.map((capability) => (
            <View key={capability} style={styles.chip}><Text style={styles.chipText}>{capability.replaceAll('_', ' ')}</Text></View>
          ))}
        </View>
      </View>
    </ScrollView>
  );
}

function InfoCard({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <View style={styles.infoCard}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue}>{value}</Text>
      <Text style={styles.infoDetail}>{detail}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { padding: 22, gap: 16, alignSelf: 'center', width: '100%', maxWidth: 1080 },
  kicker: { color: '#ff4c9a', fontWeight: '900', letterSpacing: 2.4, fontSize: 10 },
  title: { color: '#f5f5f5', fontSize: 30, fontWeight: '900', marginTop: 5 },
  subtitle: { color: '#777', marginTop: 6, maxWidth: 650, lineHeight: 19, fontSize: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  infoCard: { flexGrow: 1, flexBasis: 220, minWidth: 200, backgroundColor: '#111', borderWidth: 1, borderColor: '#252525', borderRadius: 16, padding: 15 },
  infoLabel: { color: '#777', fontSize: 9, fontWeight: '900', letterSpacing: 1.1, textTransform: 'uppercase' },
  infoValue: { color: '#eee', fontSize: 20, fontWeight: '900', marginTop: 7 },
  infoDetail: { color: '#666', fontSize: 10, marginTop: 4 },
  panel: { backgroundColor: '#101010', borderWidth: 1, borderColor: '#252525', borderRadius: 18, padding: 17, gap: 10 },
  panelKicker: { color: '#ffb000', fontWeight: '900', fontSize: 9, letterSpacing: 1.5 },
  panelTitle: { color: '#ededed', fontSize: 17, fontWeight: '900' },
  body: { color: '#777', lineHeight: 18, fontSize: 11 },
  input: { height: 46, backgroundColor: '#171717', color: '#eee', borderWidth: 1, borderColor: '#303030', borderRadius: 12, paddingHorizontal: 12 },
  usbEndpointHint: { height: 46, backgroundColor: '#171717', borderWidth: 1, borderColor: '#303030', borderRadius: 12, justifyContent: 'center', paddingHorizontal: 12 },
  usbEndpointText: { color: '#777', fontSize: 11 },
  pairRow: { flexDirection: 'row', gap: 9, alignItems: 'center' },
  transportRow: { flexDirection: 'row', gap: 8 },
  transportButton: { minWidth: 90, height: 36, backgroundColor: '#222', borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  transportActive: { backgroundColor: '#ffb000' },
  codeInput: { width: 126, textAlign: 'center', letterSpacing: 3 },
  button: { minWidth: 112, height: 46, backgroundColor: '#ffb000', borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 15 },
  buttonText: { color: '#080808', fontWeight: '900' },
  disabled: { opacity: 0.35 },
  message: { color: '#80d6ff', fontSize: 11 },
  syncHeaderRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' },
  syncHeaderText: { flexGrow: 1, flexBasis: 260 },
  peerList: { gap: 7 },
  peerRow: { minHeight: 46, paddingHorizontal: 11, paddingVertical: 8, borderRadius: 12, backgroundColor: '#151515', borderWidth: 1, borderColor: '#292929', flexDirection: 'row', alignItems: 'center', gap: 9 },
  peerDot: { width: 7, height: 7, borderRadius: 99, backgroundColor: '#45d483' },
  peerText: { flex: 1 },
  peerName: { color: '#dcdcdc', fontSize: 11, fontWeight: '900' },
  peerEndpoint: { color: '#666', fontSize: 9, marginTop: 2 },
  peerPlatform: { color: '#8c8c8c', fontSize: 9, fontWeight: '800', textTransform: 'uppercase' },
  peerTransportRow: { flexDirection: 'row', gap: 6, marginTop: 7, alignItems: 'center' },
  miniTransport: { minWidth: 64, height: 30, paddingHorizontal: 10, backgroundColor: '#222', borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  miniTransportActive: { backgroundColor: '#ffb000' },
  miniTransportText: { color: '#eee', fontWeight: '900', fontSize: 10 },
  miniTransportTextActive: { color: '#080808' },
  wifiEditRow: { flexDirection: 'row', gap: 6, marginTop: 7, alignItems: 'center' },
  wifiInput: { flex: 1, height: 38 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  chip: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 999, backgroundColor: '#181818', borderWidth: 1, borderColor: '#2d2d2d' },
  chipText: { color: '#aaa', fontSize: 10 },
});
