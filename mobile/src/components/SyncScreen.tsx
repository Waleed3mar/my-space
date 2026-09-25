import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';

import * as FileSystem from 'expo-file-system/legacy';

import type { DeviceDescriptor, DevicePresenceState, NearbyDevice, RelayedDevice, SyncOverview, SyncPeer, SyncTransport, SyncTransportPreference } from '../domain/sync';
import {
  type AutomaticConnectionResult,
  type DownloadLocation,
  type LastSyncReceipt,
  type PeerConnectionProbe,
  type TransferJob,
  cancelTransferJob,
  disconnectSyncPeer,
  ensureAutomaticDesktopConnection,
  getDownloadLocation,
  getLastSyncReceipt,
  getSyncTransportPreference,
  listBlockedChanges,
  listRelayedDevices,
  listTransferJobs,
  listSyncPeers,
  pairWithDesktop,
  probePeerConnection,
  setDownloadLocationInternal,
  setDownloadLocationSaf,
  setPeerTransport,
  setSyncTransportPreference,
  resolveBlockedChange,
  retryTransferJob,
  syncAllPeers,
} from '../services/syncService';
import { subscribeNearbyDevices } from '../services/lanPresenceService';
import {
  type RuntimeThemeContextValue,
  useRuntimeTheme,
} from '../ui/RuntimeThemeProvider';
import { getResponsiveLayout, withAlpha } from '../ui/theme';

export function SyncScreen({
  device,
  overview,
  onRefresh,
}: {
  device: DeviceDescriptor;
  overview: SyncOverview;
  onRefresh: () => Promise<void>;
}) {
  const theme = useRuntimeTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const { section, ui } = theme;
  const { width, height } = useWindowDimensions();
  const layout = getResponsiveLayout(width, height);
  const compact = width < 560;
  const [endpoint, setEndpoint] = useState('');
  const [pairingCode, setPairingCode] = useState('');
  const [transport, setTransport] = useState<SyncTransport>('usb');
  const [transportPreference, setTransportPreferenceState] = useState<SyncTransportPreference>('auto');
  const [transportPreferenceBusy, setTransportPreferenceBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [manualOpen, setManualOpen] = useState(false);
  const [autoBusy, setAutoBusy] = useState(false);
  const [autoConnection, setAutoConnection] = useState<AutomaticConnectionResult | null>(null);
  const [syncMessage, setSyncMessage] = useState('');
  const [peers, setPeers] = useState<SyncPeer[]>([]);
  const [nearbyDevices, setNearbyDevices] = useState<NearbyDevice[]>([]);
  const [relayedDevices, setRelayedDevices] = useState<RelayedDevice[]>([]);
  const [wifiEditFor, setWifiEditFor] = useState<string | null>(null);
  const [wifiValue, setWifiValue] = useState('');
  const [transportBusy, setTransportBusy] = useState('');
  const [transportMessage, setTransportMessage] = useState('');
  const [downloadLocation, setDownloadLocation] = useState<DownloadLocation>({ type: 'internal' });
  const [downloadBusy, setDownloadBusy] = useState(false);
  const [downloadMessage, setDownloadMessage] = useState('');
  const [connectionStatus, setConnectionStatus] = useState<Record<string, PeerConnectionProbe & { checking?: boolean }>>({});
  const [lastSyncReceipt, setLastSyncReceipt] = useState<LastSyncReceipt | null>(null);
  const [blockedChanges, setBlockedChanges] = useState<Awaited<ReturnType<typeof listBlockedChanges>>>([]);
  const [transferJobs, setTransferJobs] = useState<TransferJob[]>([]);
  const [transferBusy, setTransferBusy] = useState('');
  const [resolutionBusy, setResolutionBusy] = useState('');
  const compactDeviceId = useMemo(
    () => `${device.deviceId.slice(0, 8)}…${device.deviceId.slice(-4)}`,
    [device.deviceId],
  );

  const refreshPeers = useCallback(async () => {
    const nextPeers = await listSyncPeers();
    setPeers(nextPeers);
    return nextPeers;
  }, []);

  const refreshDownloadLocation = useCallback(async () => {
    setDownloadLocation(await getDownloadLocation());
  }, []);

  const refreshLastSyncReceipt = useCallback(async () => {
    setLastSyncReceipt(await getLastSyncReceipt());
  }, []);

  const refreshBlockedChanges = useCallback(async () => {
    setBlockedChanges(await listBlockedChanges());
  }, []);

  const refreshTransferJobs = useCallback(async () => {
    setTransferJobs(await listTransferJobs());
  }, []);

  const refreshRelayedDevices = useCallback(async () => {
    setRelayedDevices(await listRelayedDevices());
  }, []);

  const checkConnections = useCallback(async (items: SyncPeer[]) => {
    if (!items.length) {
      setConnectionStatus({});
      return;
    }
    setConnectionStatus((current) => {
      const next = { ...current };
      for (const peer of items) {
        next[peer.deviceId] = {
          ...(current[peer.deviceId] ?? { online: false, checkedAt: '' }),
          checking: true,
        };
      }
      return next;
    });
    const checks = await Promise.all(items.map(async (peer) => [peer.deviceId, await probePeerConnection(peer)] as const));
    setConnectionStatus((current) => {
      const next = { ...current };
      for (const [deviceId, status] of checks) next[deviceId] = { ...status, checking: false };
      return next;
    });
  }, []);

  useEffect(() => {
    refreshPeers()
      .then((nextPeers) => checkConnections(nextPeers))
      .catch(() => undefined);
    refreshDownloadLocation().catch(() => undefined);
    refreshLastSyncReceipt().catch(() => undefined);
    refreshBlockedChanges().catch(() => undefined);
    refreshTransferJobs().catch(() => undefined);
    refreshRelayedDevices().catch(() => undefined);
    const unsubscribeNearby = subscribeNearbyDevices(setNearbyDevices);
    return unsubscribeNearby;
  }, [refreshPeers, refreshDownloadLocation, refreshLastSyncReceipt, refreshBlockedChanges, refreshTransferJobs, refreshRelayedDevices, checkConnections]);

  useEffect(() => {
    getSyncTransportPreference()
      .then(setTransportPreferenceState)
      .catch(() => undefined);
  }, []);

  const runAutoConnect = useCallback(async (forceDiscovery = false) => {
    setAutoBusy(true);
    try {
      const result = await ensureAutomaticDesktopConnection({ forceDiscovery });
      setAutoConnection(result);
      const nextPeers = await refreshPeers();
      await Promise.all([
        onRefresh(),
        checkConnections(nextPeers),
        refreshRelayedDevices(),
      ]);
    } catch (error) {
      setAutoConnection({
        status: 'offline',
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setAutoBusy(false);
    }
  }, [checkConnections, onRefresh, refreshPeers, refreshRelayedDevices]);

  const handleTransportPreference = useCallback(async (next: SyncTransportPreference) => {
    if (transportPreferenceBusy || next === transportPreference) return;
    setTransportPreferenceBusy(true);
    setTransportPreferenceState(next);
    try {
      await setSyncTransportPreference(next);
      await runAutoConnect(true);
    } catch (error) {
      setTransportMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setTransportPreferenceBusy(false);
    }
  }, [runAutoConnect, transportPreference, transportPreferenceBusy]);

  useEffect(() => {
    runAutoConnect(false).catch(() => undefined);
    const timer = setInterval(() => runAutoConnect(false).catch(() => undefined), 8000);
    return () => clearInterval(timer);
  }, [runAutoConnect]);

  useEffect(() => {
    if (!syncBusy) return undefined;
    const timer = setInterval(() => refreshTransferJobs().catch(() => undefined), 500);
    return () => clearInterval(timer);
  }, [syncBusy, refreshTransferJobs]);

  useEffect(() => {
    if (!peers.length) return undefined;
    const timer = setInterval(() => {
      checkConnections(peers).catch(() => undefined);
    }, 10000);
    return () => clearInterval(timer);
  }, [peers, checkConnections]);

  async function handleDownloadInternal() {
    if (downloadBusy) return;
    setDownloadBusy(true);
    setDownloadMessage('');
    try {
      await setDownloadLocationInternal();
      await refreshDownloadLocation();
      setDownloadMessage('Internal storage selected for new downloads.');
    } catch (error) {
      setDownloadMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setDownloadBusy(false);
    }
  }

  async function handleDownloadPickFolder() {
    if (downloadBusy) return;
    setDownloadBusy(true);
    setDownloadMessage('');
    try {
      const picked = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
      if (!picked.granted) return;
      const selection = describeSafDirectory(picked.directoryUri);
      const label = selection.label;
      await setDownloadLocationSaf(picked.directoryUri, label);
      await refreshDownloadLocation();
      setDownloadMessage(`Selected: ${selection.path}`);
    } catch (error) {
      setDownloadMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setDownloadBusy(false);
    }
  }

  async function handlePair() {
    if (pairingCode.length !== 6 || (transport === 'wifi' && !endpoint.trim())) return;
    setBusy(true);
    setMessage('');
    try {
      const result = await pairWithDesktop(endpoint, pairingCode, transport);
      setPairingCode('');
      setMessage(`Paired with ${result.localDevice.name}`);
      await onRefresh();
      const nextPeers = await refreshPeers();
      await checkConnections(nextPeers);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function handleDisconnect(peer: SyncPeer) {
    setTransportBusy(peer.deviceId);
    setTransportMessage('');
    try {
      await disconnectSyncPeer(peer.deviceId);
      setAutoConnection({ status: 'not_found', message: `${peer.name} was disconnected from this device.` });
      const nextPeers = await refreshPeers();
      await Promise.all([onRefresh(), checkConnections(nextPeers)]);
    } catch (error) {
      setTransportMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setTransportBusy('');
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
      const nextPeers = await refreshPeers();
      await checkConnections(nextPeers);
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
      const nextPeers = await refreshPeers();
      await checkConnections(nextPeers);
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
      const blocked = results.reduce((sum, result) => sum + result.blocked.length, 0);
      const pulled = results.reduce((sum, result) => sum + result.pulled, 0);
      const uploaded = results.reduce((sum, result) => sum + result.transfers.uploaded, 0);
      const failedTransfers = results.reduce((sum, result) => sum + result.transfers.failed, 0);
      const firstBlocked = results.flatMap((result) => result.blocked)[0];
      setSyncMessage(
        blocked
          ? `${libraryItems} library items · ${pushed} pushed · ${pulled} pulled · ${uploaded} files uploaded · ${blocked} blocked · ${firstBlocked?.reason || 'review the blocked local change'}`
          : `${libraryItems} library items · ${pushed} pushed · ${pulled} pulled · ${uploaded} files uploaded${failedTransfers ? ` · ${failedTransfers} file transfers failed` : ''}`,
      );
      const [, nextPeers] = await Promise.all([onRefresh(), refreshPeers(), refreshLastSyncReceipt(), refreshBlockedChanges(), refreshTransferJobs()]);
      await checkConnections(nextPeers);
    } catch (error) {
      setSyncMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleTransferCancel(job: TransferJob) {
    if (transferBusy) return;
    setTransferBusy(job.jobId);
    try {
      await cancelTransferJob(job.jobId);
      await refreshTransferJobs();
    } finally {
      setTransferBusy('');
    }
  }

  async function handleTransferRetry(job: TransferJob) {
    if (transferBusy || syncBusy) return;
    setTransferBusy(job.jobId);
    try {
      await retryTransferJob(job.jobId);
      await refreshTransferJobs();
      await handleSync();
    } finally {
      setTransferBusy('');
    }
  }

  async function handleBlockedResolution(
    change: Awaited<ReturnType<typeof listBlockedChanges>>[number],
    resolution: 'keep_local' | 'use_desktop',
  ) {
    if (resolutionBusy) return;
    setResolutionBusy(change.changeId);
    setSyncMessage(resolution === 'keep_local' ? 'Rebasing the tablet change onto the desktop revision…' : 'Accepting the desktop version…');
    try {
      await resolveBlockedChange(change, resolution);
      await syncAllPeers();
      const [, nextPeers] = await Promise.all([onRefresh(), refreshPeers(), refreshLastSyncReceipt(), refreshBlockedChanges()]);
      await checkConnections(nextPeers);
      setSyncMessage(resolution === 'keep_local' ? 'Tablet change rebased and synced.' : 'Desktop version accepted.');
    } catch (error) {
      setSyncMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setResolutionBusy('');
    }
  }

  const onlinePeers = peers.filter((peer) => connectionStatus[peer.deviceId]?.online);
  const anyChecking = peers.some((peer) => connectionStatus[peer.deviceId]?.checking);
  const recentTransferJobs = transferJobs.slice(0, 6);
  const liveState: 'online' | 'checking' | 'offline' | 'unpaired' = !peers.length
    ? 'unpaired'
    : onlinePeers.length
      ? 'online'
      : anyChecking
        ? 'checking'
        : 'offline';
  const livePeer = onlinePeers[0] ?? peers[0];
  const nearbyIds = new Set(nearbyDevices.map((item) => item.device.deviceId));
  const otherDevices = [
    ...nearbyDevices.map((item) => ({
      key: item.device.deviceId,
      device: item.device,
      state: item.state,
      lastSeenAt: item.lastSeenAt,
      source: 'LAN nearby' as const,
    })),
    ...relayedDevices
      .filter((item) => item.deviceId !== device.deviceId && !nearbyIds.has(item.deviceId))
      .map((item) => ({
        key: item.deviceId,
        device: item as DeviceDescriptor,
        state: normalizePresenceState(item.presence?.state),
        lastSeenAt: item.presence?.updatedAt || item.lastSeenAt || '',
        source: 'Via desktop' as const,
      })),
  ];

  return (
    <ScrollView contentContainerStyle={[styles.page, { paddingHorizontal: layout.contentPadding }]}>
      <View>
        <Text style={styles.kicker}>DEVICE & SYNC</Text>
        <Text style={styles.title}>Devices & sync</Text>
        <Text style={styles.subtitle}>USB and Wi-Fi are discovered automatically. New devices only need one approval on the desktop.</Text>
      </View>

      <View style={styles.grid}>
        <InfoCard label="Device" value={device.name} detail={`${device.deviceType} · ${compactDeviceId}`} />
        <InfoCard label="Paired PCs" value={String(overview.peerCount)} detail="Trusted desktop peers" />
        <InfoCard label="Pending changes" value={String(overview.pendingChangeCount)} detail="Offline queue" />
        <InfoCard label="Blocked changes" value={String(overview.blockedChangeCount)} detail="Conflict or rejected" />
      </View>

      <View style={[
        styles.connectionBanner,
        compact && styles.wrapRow,
        liveState === 'online' && styles.connectionBannerOnline,
        liveState === 'offline' && styles.connectionBannerOffline,
      ]}>
        <View style={[styles.connectionDot, liveState === 'online' ? styles.connectionDotOnline : liveState === 'checking' ? styles.connectionDotChecking : styles.connectionDotOffline]} />
        <View style={styles.connectionText}>
          <Text style={styles.connectionKicker}>LIVE CONNECTION</Text>
          <Text style={styles.connectionTitle}>
            {autoConnection?.status === 'awaiting_approval'
              ? 'Waiting for desktop approval'
              : liveState === 'online'
              ? 'Connected to computer'
              : liveState === 'checking'
                ? 'Checking computer connection…'
                : liveState === 'offline'
                  ? 'Computer is not reachable'
                  : 'No computer paired yet'}
          </Text>
          <Text style={styles.connectionDetail}>
            {autoConnection?.message
              ? autoConnection.message
              : liveState === 'online' && livePeer
              ? `${livePeer.name} · ${transportLabel(livePeer.transport)} · verified ${formatClock(connectionStatus[livePeer.deviceId]?.checkedAt)}`
              : liveState === 'offline' && livePeer
                ? `${livePeer.name} · ${transportLabel(livePeer.transport)} · last check ${formatClock(connectionStatus[livePeer.deviceId]?.checkedAt)}`
                : liveState === 'checking'
                  ? 'Testing the authenticated sync route now.'
                  : 'Pair the Windows app below to enable live sync.'}
          </Text>
        </View>
        <Pressable disabled={autoBusy} onPress={() => runAutoConnect(true)} style={[styles.checkButton, autoBusy && styles.disabled]}>
          {autoBusy ? <ActivityIndicator size="small" color={ui.backgroundDeep} /> : <Text style={styles.checkButtonText}>Scan now</Text>}
        </Pressable>
      </View>

      <View style={styles.panel}>
        <View style={styles.syncHeaderRow}>
          <View style={styles.syncHeaderText}>
            <Text style={styles.panelKicker}>SYNC</Text>
            <Text style={styles.panelTitle}>Library status</Text>
            <Text style={styles.body}>Metadata sync runs automatically; use Sync now when you want an immediate refresh.</Text>
          </View>
          <Pressable disabled={syncBusy || !peers.length} onPress={handleSync} style={[styles.button, (syncBusy || !peers.length) && styles.disabled]}>
            {syncBusy ? <ActivityIndicator color={ui.backgroundDeep} /> : <Text style={styles.buttonText}>Sync now</Text>}
          </Pressable>
        </View>
        {peers.length ? (
          <View style={styles.peerList}>
            {peers.map((peer) => (
              <View key={peer.deviceId} style={styles.peerRow}>
                <View style={[
                  styles.peerDot,
                  connectionStatus[peer.deviceId]?.online
                    ? styles.connectionDotOnline
                    : connectionStatus[peer.deviceId]?.checking
                      ? styles.connectionDotChecking
                      : styles.connectionDotOffline,
                ]} />
                <View style={styles.peerText}>
                  <Text style={styles.peerName}>{peer.name}</Text>
                  <Text style={styles.peerEndpoint} numberOfLines={1}>
                    {connectionStatus[peer.deviceId]?.checking
                      ? 'Checking connection…'
                      : connectionStatus[peer.deviceId]?.online
                        ? `Connected now · ${transportLabel(peer.transport)}`
                        : `Not reachable · ${transportLabel(peer.transport)}`}
                  </Text>
                  {manualOpen ? <View style={[styles.peerTransportRow, compact && styles.wrapRow]}>
                    <Pressable disabled={transportBusy === peer.deviceId} onPress={() => handleTransport(peer, 'usb')} style={[styles.miniTransport, peer.transport === 'usb' && styles.miniTransportActive]}>
                      <Text style={[styles.miniTransportText, peer.transport === 'usb' && styles.miniTransportTextActive]}>USB</Text>
                    </Pressable>
                    <Pressable disabled={transportBusy === peer.deviceId} onPress={() => handleTransport(peer, 'wifi')} style={[styles.miniTransport, peer.transport === 'wifi' && styles.miniTransportActive]}>
                      <Text style={[styles.miniTransportText, peer.transport === 'wifi' && styles.miniTransportTextActive]}>Wi-Fi</Text>
                    </Pressable>
                    <Pressable disabled={transportBusy === peer.deviceId} onPress={() => handleDisconnect(peer)} style={styles.miniTransport}>
                      <Text style={styles.miniTransportText}>Disconnect</Text>
                    </Pressable>
                    {transportBusy === peer.deviceId ? <ActivityIndicator size="small" color={section.sync} /> : null}
                  </View> : null}
                  {manualOpen && wifiEditFor === peer.deviceId ? (
                    <View style={[styles.wifiEditRow, compact && styles.wrapRow]}>
                      <TextInput value={wifiValue} onChangeText={setWifiValue} autoCapitalize="none" autoCorrect={false} placeholder="http://192.168.1.12:18472" placeholderTextColor={ui.textMuted} style={[styles.input, styles.wifiInput]} />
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
          <Text style={styles.body}>No trusted desktop yet. Discovery runs automatically and will request approval when it finds one.</Text>
        )}
        {otherDevices.length ? (
          <View style={styles.transferList}>
            <Text style={styles.panelKicker}>NEARBY DEVICES</Text>
            {otherDevices.map((item) => (
              <DeviceStateRow key={item.key} device={item.device} state={item.state} source={item.source} lastSeenAt={item.lastSeenAt} />
            ))}
          </View>
        ) : null}
        {syncMessage ? <Text style={styles.message}>{syncMessage}</Text> : null}
        <View style={styles.syncReceipt}>
          <View style={[styles.receiptDot, lastSyncReceipt ? styles.connectionDotOnline : styles.receiptDotMuted]} />
          <View style={styles.receiptText}>
            <Text style={styles.receiptTitle}>{lastSyncReceipt ? 'Last successful sync' : 'No completed sync yet'}</Text>
            <Text style={styles.receiptDetail}>
              {lastSyncReceipt
                ? `${formatDateTime(lastSyncReceipt.completedAt)} · ${lastSyncReceipt.libraryItems} library items · ${lastSyncReceipt.pushed} pushed · ${lastSyncReceipt.pulled} pulled · ${lastSyncReceipt.blocked} blocked`
                : 'Run Sync now after the computer is connected.'}
            </Text>
          </View>
        </View>
        {recentTransferJobs.length ? (
          <View style={styles.transferList}>
            <Text style={styles.panelKicker}>FILE TRANSFERS</Text>
            {recentTransferJobs.map((job) => {
              const total = job.bytesTotal || 0;
              const progress = total > 0 ? Math.min(100, Math.round((job.bytesDone / total) * 100)) : (job.state === 'done' ? 100 : 0);
              return (
                <View key={job.jobId} style={styles.transferRow}>
                  <View style={styles.transferText}>
                    <Text style={styles.transferTitle}>{job.state.toUpperCase()} · {progress}%</Text>
                    <Text style={styles.transferDetail}>{formatBytes(job.bytesDone)} / {total ? formatBytes(total) : 'unknown size'} · {job.assetId.slice(0, 12)}</Text>
                    <View style={styles.transferTrack}><View style={[styles.transferFill, { width: `${progress}%` }]} /></View>
                  </View>
                  {job.state === 'running' ? (
                    <Pressable disabled={transferBusy === job.jobId} onPress={() => handleTransferCancel(job)} style={styles.miniTransport}>
                      <Text style={styles.miniTransportText}>Cancel</Text>
                    </Pressable>
                  ) : job.state === 'failed' || job.state === 'canceled' ? (
                    <Pressable disabled={Boolean(transferBusy) || syncBusy} onPress={() => handleTransferRetry(job)} style={[styles.miniTransport, styles.miniTransportActive]}>
                      <Text style={[styles.miniTransportText, styles.miniTransportTextActive]}>Retry</Text>
                    </Pressable>
                  ) : null}
                </View>
              );
            })}
          </View>
        ) : null}
        {blockedChanges.length ? (
          <View style={styles.blockedList}>
            <Text style={styles.panelKicker}>NEEDS REVIEW</Text>
            {blockedChanges.map((change) => (
              <View key={change.changeId + ':' + change.deviceId} style={styles.blockedRow}>
                <View style={styles.blockedText}>
                  <Text style={styles.blockedTitle}>{change.entityType} · {change.status}</Text>
                  <Text style={styles.blockedReason}>{change.reason || 'Desktop and tablet revisions differ.'}</Text>
                  <Text style={styles.blockedPeer}>{change.peerName}</Text>
                </View>
                <View style={[styles.transportRow, compact && styles.wrapRow]}>
                  <Pressable
                    disabled={Boolean(resolutionBusy)}
                    onPress={() => handleBlockedResolution(change, 'keep_local')}
                    style={[styles.miniTransport, styles.miniTransportActive]}
                  >
                    <Text style={[styles.miniTransportText, styles.miniTransportTextActive]}>Keep tablet</Text>
                  </Pressable>
                  <Pressable
                    disabled={Boolean(resolutionBusy)}
                    onPress={() => handleBlockedResolution(change, 'use_desktop')}
                    style={styles.miniTransport}
                  >
                    <Text style={styles.miniTransportText}>Use desktop</Text>
                  </Pressable>
                </View>
              </View>
            ))}
          </View>
        ) : null}
      </View>

      <View style={[styles.secondaryGrid, layout.isWide && styles.secondaryGridWide]}>
        <View style={[styles.panel, layout.isWide && styles.secondaryPanel]}>
          <Text style={styles.panelKicker}>DOWNLOADS</Text>
          <Text style={styles.panelTitle}>Where downloaded files are kept</Text>
          <Text style={styles.body}>Choose where new offline copies from the PC are stored.</Text>
          <View style={[
            styles.downloadSelection,
            compact && styles.wrapRow,
            downloadLocation.type === 'saf' && !downloadLocation.available && styles.downloadSelectionUnavailable,
          ]}>
            <View style={[
              styles.connectionDot,
              downloadLocation.type === 'saf' && !downloadLocation.available
                ? styles.connectionDotOffline
                : styles.connectionDotOnline,
            ]} />
            <View style={styles.downloadSelectionText}>
              <Text style={styles.downloadSelectionTitle}>
                {downloadLocation.type === 'saf'
                  ? (downloadLocation.available ? 'SD card folder selected' : 'SD card folder unavailable')
                  : 'Internal storage selected'}
              </Text>
              <Text style={styles.downloadPath} selectable numberOfLines={2}>
                {downloadLocation.type === 'saf' ? describeSafDirectory(downloadLocation.uri).path : 'App internal storage'}
              </Text>
            </View>
            <View style={[
              styles.selectedBadge,
              downloadLocation.type === 'saf' && !downloadLocation.available && styles.selectedBadgeUnavailable,
            ]}>
              <Text style={[
                styles.selectedBadgeText,
                downloadLocation.type === 'saf' && !downloadLocation.available && styles.selectedBadgeTextUnavailable,
              ]}>
                {downloadLocation.type === 'saf' && !downloadLocation.available ? 'RESELECT' : 'SELECTED'}
              </Text>
            </View>
          </View>
          <View style={[styles.transportRow, compact && styles.wrapRow]}>
            <Pressable disabled={downloadBusy} onPress={handleDownloadInternal} style={[styles.miniTransport, styles.miniTransportTall, downloadLocation.type === 'internal' && styles.miniTransportActive]}>
              <Text style={[styles.miniTransportText, downloadLocation.type === 'internal' && styles.miniTransportTextActive]}>Internal</Text>
            </Pressable>
            <Pressable disabled={downloadBusy} onPress={handleDownloadPickFolder} style={[styles.miniTransport, styles.miniTransportTall, downloadLocation.type === 'saf' && downloadLocation.available && styles.miniTransportActive]}>
              {downloadBusy ? <ActivityIndicator size="small" color={ui.backgroundDeep} /> : <Text style={[styles.miniTransportText, downloadLocation.type === 'saf' && downloadLocation.available && styles.miniTransportTextActive]}>{downloadLocation.type === 'saf' ? (downloadLocation.available ? 'Change SD folder…' : 'Choose SD folder…') : 'SD card folder…'}</Text>}
            </Pressable>
          </View>
          {downloadLocation.type === 'saf' && !downloadLocation.available ? (
            <Text style={styles.downloadWarning}>The saved folder was moved, renamed, deleted, or its Android permission expired. Choose an existing folder before downloading.</Text>
          ) : null}
          {downloadMessage ? <Text style={styles.message}>{downloadMessage}</Text> : null}
        </View>

        <View style={[styles.panel, layout.isWide && styles.secondaryPanel]}>
          <Text style={styles.panelKicker}>CONNECTION</Text>
          <Text style={styles.panelTitle}>Plug & play by default</Text>
          <View style={styles.transportPreferenceRow}>
            {([
              ['auto', 'Auto'],
              ['wifi', 'Wi-Fi'],
              ['usb', 'USB'],
            ] as const).map(([value, label]) => (
              <Pressable
                key={value}
                disabled={transportPreferenceBusy}
                onPress={() => handleTransportPreference(value)}
                style={[
                  styles.transportPreferenceButton,
                  transportPreference === value && styles.transportPreferenceActive,
                  transportPreferenceBusy && styles.disabled,
                ]}
              >
                <Text style={[
                  styles.transportPreferenceText,
                  transportPreference === value && styles.transportPreferenceTextActive,
                ]}>{label}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.body}>
            {transportPreference === 'auto'
              ? 'Auto prefers USB whenever it is available and falls back to Wi-Fi automatically.'
              : transportPreference === 'usb'
                ? 'USB only. The desktop prepares the ADB tunnel automatically when this device is connected.'
                : 'Wi-Fi only. The app discovers the trusted desktop on the current LAN automatically.'}
          </Text>
          <Pressable onPress={() => setManualOpen((value) => !value)} style={[styles.miniTransport, styles.miniTransportTall]}>
            <Text style={styles.miniTransportText}>{manualOpen ? 'Hide manual controls' : 'Manual controls / advanced'}</Text>
          </Pressable>
          {manualOpen ? (
            <View style={styles.manualSection}>
              <Text style={styles.panelKicker}>MANUAL PAIRING FALLBACK</Text>
              <View style={[styles.transportRow, compact && styles.wrapRow]}>
                <Pressable onPress={() => setTransport('usb')} style={[styles.transportButton, transport === 'usb' && styles.transportActive]}><Text style={styles.buttonText}>USB cable</Text></Pressable>
                <Pressable onPress={() => setTransport('wifi')} style={[styles.transportButton, transport === 'wifi' && styles.transportActive]}><Text style={styles.buttonText}>Wi-Fi LAN</Text></Pressable>
              </View>
              {transport === 'usb' ? (
                <View style={styles.usbEndpointHint}>
                  <Text style={styles.usbEndpointText}>USB uses the local ADB tunnel automatically.</Text>
                </View>
              ) : (
                <TextInput
                  value={endpoint}
                  onChangeText={setEndpoint}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder='http://192.168.1.2:18472'
                  placeholderTextColor={ui.textMuted}
                  style={styles.input}
                />
              )}
              <View style={[styles.pairRow, compact && styles.wrapRow]}>
                <TextInput
                  value={pairingCode}
                  onChangeText={setPairingCode}
                  keyboardType="number-pad"
                  maxLength={6}
                  placeholder="000000"
                  placeholderTextColor={ui.textMuted}
                  style={[styles.input, styles.codeInput]}
                />
                <Pressable disabled={busy || pairingCode.length !== 6} onPress={handlePair} style={[styles.button, (busy || pairingCode.length !== 6) && styles.disabled]}>
                  {busy ? <ActivityIndicator color={ui.backgroundDeep} /> : <Text style={styles.buttonText}>Pair manually</Text>}
                </Pressable>
              </View>
              {message ? <Text style={styles.message}>{message}</Text> : null}
            </View>
          ) : null}
        </View>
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
  const theme = useRuntimeTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  return (
    <View style={styles.infoCard}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue}>{value}</Text>
      <Text style={styles.infoDetail}>{detail}</Text>
    </View>
  );
}

function normalizePresenceState(value?: Partial<DevicePresenceState> | null): DevicePresenceState {
  const media: Partial<DevicePresenceState['media']> = value?.media ?? {};
  return {
    appState: value?.appState === 'active' || value?.appState === 'background' ? value.appState : 'unknown',
    desktopSynced: Boolean(value?.desktopSynced),
    syncState: ['idle', 'syncing', 'offline', 'pending_approval'].includes(String(value?.syncState))
      ? value!.syncState as DevicePresenceState['syncState']
      : 'unknown',
    pairedDesktopCount: Number(value?.pairedDesktopCount || 0),
    pendingChanges: Number(value?.pendingChanges || 0),
    blockedChanges: Number(value?.blockedChanges || 0),
    lastSyncAt: value?.lastSyncAt || null,
    media: {
      local: Number(media.local || 0),
      remote: Number(media.remote || 0),
      missing: Number(media.missing || 0),
      transfers: Number(media.transfers || 0),
    },
  };
}

function DeviceStateRow({
  device,
  state,
  source,
  lastSeenAt,
}: {
  device: DeviceDescriptor;
  state: DevicePresenceState;
  source: 'LAN nearby' | 'Via desktop';
  lastSeenAt: string;
}) {
  const theme = useRuntimeTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const live = Boolean(lastSeenAt) && Date.now() - Date.parse(lastSeenAt) < 20_000;
  const syncLabel = state.desktopSynced ? 'Desktop synced' : state.pairedDesktopCount ? 'Desktop offline' : 'No desktop link';
  return (
    <View style={styles.peerRow}>
      <View style={[styles.peerDot, live ? styles.connectionDotOnline : styles.connectionDotOffline]} />
      <View style={styles.peerText}>
        <Text style={styles.peerName}>{device.name}</Text>
        <Text style={styles.peerEndpoint}>{device.deviceType} · {source} · {syncLabel} · {state.syncState}</Text>
        <Text style={styles.peerEndpoint}>
          Media {state.media.local} local · {state.media.remote} remote · {state.media.missing} missing · {state.pendingChanges} pending
        </Text>
      </View>
      <Text style={styles.peerPlatform}>{state.appState}</Text>
    </View>
  );
}

function transportLabel(transport: SyncTransport) {
  return transport === 'usb' ? 'USB cable' : 'Wi-Fi LAN';
}

function formatClock(value?: string | null) {
  if (!value) return 'just now';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatDateTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function formatBytes(value: number) {
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  if (value < 1024) return `${Math.round(value)} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function describeSafDirectory(uri: string) {
  let decoded = uri;
  try {
    decoded = decodeURIComponent(uri);
  } catch {
    // Keep the provider URI readable even if it contains malformed escaping.
  }
  const treePart = decoded.includes('/tree/') ? decoded.split('/tree/')[1]?.split('/')[0] ?? '' : '';
  const [volumeId, ...relativeParts] = treePart.split(':');
  const relativePath = relativeParts.join(':').replace(/^\/+/, '');
  const root = volumeId === 'primary'
    ? '/storage/emulated/0'
    : volumeId
      ? `/storage/${volumeId}`
      : 'Selected storage';
  const path = relativePath ? `${root}/${relativePath}` : root;
  const segments = relativePath.split('/').filter(Boolean);
  return {
    path,
    label: segments.at(-1) || (volumeId && volumeId !== 'primary' ? volumeId : 'Selected folder'),
  };
}

function createStyles(theme: RuntimeThemeContextValue) {
  const { radius, section, ui } = theme;
  return StyleSheet.create({
  page: { paddingTop: 18, paddingBottom: 38, gap: 14, alignSelf: 'center', width: '100%', maxWidth: 1180, backgroundColor: ui.background },
  kicker: { color: section.sync, fontWeight: '900', letterSpacing: 2.1, fontSize: 9 },
  title: { color: ui.text, fontSize: 27, fontWeight: '900', marginTop: 4 },
  subtitle: { color: ui.textSecondary, marginTop: 5, maxWidth: 680, lineHeight: 18, fontSize: 11 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  infoCard: { flexGrow: 1, flexBasis: 220, minWidth: 180, backgroundColor: ui.raised, borderWidth: 1, borderColor: ui.hairline, borderRadius: radius.md, padding: 14 },
  infoLabel: { color: ui.textMuted, fontSize: 8, fontWeight: '900', letterSpacing: 1.1, textTransform: 'uppercase' },
  infoValue: { color: ui.text, fontSize: 19, fontWeight: '900', marginTop: 6 },
  infoDetail: { color: ui.textSecondary, fontSize: 9, marginTop: 4 },
  connectionBanner: { minHeight: 78, paddingHorizontal: 15, paddingVertical: 12, borderRadius: radius.md, backgroundColor: ui.raised, borderWidth: 1, borderColor: ui.stroke, flexDirection: 'row', alignItems: 'center', gap: 12 },
  connectionBannerOnline: { backgroundColor: withAlpha(ui.success, 0.08), borderColor: withAlpha(ui.success, 0.42) },
  connectionBannerOffline: { backgroundColor: withAlpha(ui.error, 0.07), borderColor: withAlpha(ui.error, 0.42) },
  connectionDot: { width: 9, height: 9, borderRadius: 99, flexShrink: 0 },
  connectionDotOnline: { backgroundColor: ui.success },
  connectionDotChecking: { backgroundColor: ui.warning },
  connectionDotOffline: { backgroundColor: ui.error },
  connectionText: { flex: 1, minWidth: 0 },
  connectionKicker: { color: ui.textMuted, fontSize: 8, fontWeight: '900', letterSpacing: 1.4 },
  connectionTitle: { color: ui.text, fontSize: 14, fontWeight: '900', marginTop: 3 },
  connectionDetail: { color: ui.textSecondary, fontSize: 10, marginTop: 3 },
  checkButton: { minWidth: 88, height: 36, paddingHorizontal: 12, borderRadius: radius.sm, backgroundColor: section.sync, alignItems: 'center', justifyContent: 'center' },
  checkButtonText: { color: ui.backgroundDeep, fontSize: 10, fontWeight: '900' },
  panel: { backgroundColor: ui.bar, borderWidth: 1, borderColor: ui.hairline, borderRadius: radius.md, padding: 16, gap: 10 },
  secondaryGrid: { gap: 14 },
  secondaryGridWide: { flexDirection: 'row', alignItems: 'stretch' },
  secondaryPanel: { flex: 1, minWidth: 0 },
  panelKicker: { color: section.sync, fontWeight: '900', fontSize: 9, letterSpacing: 1.5 },
  panelTitle: { color: ui.text, fontSize: 16, fontWeight: '900' },
  manualSection: { gap: 10, marginTop: 4, paddingTop: 10, borderTopWidth: 1, borderTopColor: ui.hairline },
  body: { color: ui.textSecondary, lineHeight: 17, fontSize: 10 },
  input: { height: 44, backgroundColor: ui.input, color: ui.text, borderWidth: 1, borderColor: ui.stroke, borderRadius: radius.md, paddingHorizontal: 12 },
  usbEndpointHint: { minHeight: 44, backgroundColor: ui.soft, borderWidth: 1, borderColor: ui.stroke, borderRadius: radius.md, justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 8 },
  usbEndpointText: { color: ui.textSecondary, fontSize: 10 },
  pairRow: { flexDirection: 'row', gap: 9, alignItems: 'center' },
  transportRow: { flexDirection: 'row', gap: 8 },
  transportPreferenceRow: { flexDirection: 'row', gap: 6, width: '100%' },
  transportPreferenceButton: { flex: 1, minWidth: 0, height: 38, backgroundColor: ui.soft, borderWidth: 1, borderColor: ui.hairline, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  transportPreferenceActive: { backgroundColor: section.sync, borderColor: section.sync },
  transportPreferenceText: { color: ui.textSecondary, fontSize: 10, fontWeight: '900' },
  transportPreferenceTextActive: { color: ui.backgroundDeep },
  wrapRow: { flexWrap: 'wrap' },
  transportButton: { minWidth: 90, height: 36, backgroundColor: ui.soft, borderWidth: 1, borderColor: ui.hairline, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  transportActive: { backgroundColor: section.sync, borderColor: section.sync },
  codeInput: { width: 126, minWidth: 126, flex: 0, textAlign: 'center', letterSpacing: 3 },
  button: { minWidth: 112, height: 44, backgroundColor: section.sync, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 15 },
  buttonText: { color: ui.backgroundDeep, fontWeight: '900' },
  disabled: { opacity: 0.35 },
  message: { color: ui.info, fontSize: 10 },
  syncHeaderRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' },
  syncHeaderText: { flexGrow: 1, flexBasis: 260 },
  peerList: { gap: 7 },
  peerRow: { minHeight: 46, paddingHorizontal: 11, paddingVertical: 8, borderRadius: radius.md, backgroundColor: ui.soft, borderWidth: 1, borderColor: ui.hairline, flexDirection: 'row', alignItems: 'center', gap: 9 },
  peerDot: { width: 7, height: 7, borderRadius: 99 },
  peerText: { flex: 1 },
  peerName: { color: ui.text, fontSize: 11, fontWeight: '900' },
  peerEndpoint: { color: ui.textMuted, fontSize: 9, marginTop: 2 },
  peerPlatform: { color: ui.textSecondary, fontSize: 9, fontWeight: '800', textTransform: 'uppercase' },
  peerTransportRow: { flexDirection: 'row', gap: 6, marginTop: 7, alignItems: 'center' },
  miniTransport: { minWidth: 64, height: 30, paddingHorizontal: 10, backgroundColor: ui.soft, borderWidth: 1, borderColor: ui.hairline, borderRadius: radius.xs, alignItems: 'center', justifyContent: 'center' },
  miniTransportTall: { minHeight: 38, paddingVertical: 8 },
  miniTransportActive: { backgroundColor: section.sync, borderColor: section.sync },
  miniTransportText: { color: ui.textSecondary, fontWeight: '900', fontSize: 10 },
  miniTransportTextActive: { color: ui.backgroundDeep },
  wifiEditRow: { flexDirection: 'row', gap: 6, marginTop: 7, alignItems: 'center' },
  wifiInput: { flex: 1, height: 38 },
  syncReceipt: { minHeight: 54, paddingHorizontal: 11, paddingVertical: 9, borderRadius: radius.md, backgroundColor: ui.backgroundDeep, borderWidth: 1, borderColor: ui.hairline, flexDirection: 'row', alignItems: 'center', gap: 9 },
  transferList: { gap: 7, marginTop: 4 },
  transferRow: { minHeight: 58, paddingHorizontal: 10, paddingVertical: 8, borderRadius: radius.md, backgroundColor: ui.soft, borderWidth: 1, borderColor: ui.hairline, flexDirection: 'row', alignItems: 'center', gap: 10 },
  transferText: { flex: 1, minWidth: 0 },
  transferTitle: { color: ui.text, fontSize: 9, fontWeight: '900' },
  transferDetail: { color: ui.textMuted, fontSize: 8, marginTop: 3 },
  transferTrack: { height: 4, borderRadius: 99, overflow: 'hidden', backgroundColor: ui.backgroundDeep, marginTop: 6 },
  transferFill: { height: '100%', borderRadius: 99, backgroundColor: section.sync },
  blockedList: { gap: 8, marginTop: 4 },
  blockedRow: { padding: 11, borderRadius: radius.md, borderWidth: 1, borderColor: withAlpha(ui.warning, 0.42), backgroundColor: withAlpha(ui.warning, 0.07), gap: 9 },
  blockedText: { minWidth: 0 },
  blockedTitle: { color: ui.text, fontSize: 10, fontWeight: '900', textTransform: 'uppercase' },
  blockedReason: { color: ui.textSecondary, fontSize: 9, lineHeight: 14, marginTop: 3 },
  blockedPeer: { color: ui.textMuted, fontSize: 8, marginTop: 3 },
  receiptDot: { width: 7, height: 7, borderRadius: 99 },
  receiptDotMuted: { backgroundColor: ui.textMuted },
  receiptText: { flex: 1 },
  receiptTitle: { color: ui.text, fontSize: 10, fontWeight: '900' },
  receiptDetail: { color: ui.textMuted, fontSize: 9, marginTop: 3 },
  downloadSelection: { minHeight: 66, paddingHorizontal: 12, paddingVertical: 10, borderRadius: radius.md, backgroundColor: withAlpha(ui.success, 0.08), borderWidth: 1, borderColor: withAlpha(ui.success, 0.38), flexDirection: 'row', alignItems: 'center', gap: 10 },
  downloadSelectionUnavailable: { backgroundColor: withAlpha(ui.error, 0.08), borderColor: withAlpha(ui.error, 0.42) },
  downloadSelectionText: { flex: 1, minWidth: 0 },
  downloadSelectionTitle: { color: ui.text, fontSize: 11, fontWeight: '900' },
  downloadPath: { color: ui.success, fontSize: 9, marginTop: 4 },
  selectedBadge: { paddingHorizontal: 8, paddingVertical: 5, borderRadius: radius.md, backgroundColor: withAlpha(ui.success, 0.16) },
  selectedBadgeText: { color: ui.success, fontSize: 8, fontWeight: '900', letterSpacing: 0.8 },
  selectedBadgeUnavailable: { backgroundColor: withAlpha(ui.error, 0.16) },
  selectedBadgeTextUnavailable: { color: ui.error },
  downloadWarning: { color: ui.error, fontSize: 10, lineHeight: 16 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  chip: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: radius.md, backgroundColor: ui.soft, borderWidth: 1, borderColor: ui.hairline },
  chipText: { color: ui.textSecondary, fontSize: 10 },
  });
}
