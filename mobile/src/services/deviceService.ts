import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import * as SecureStore from 'expo-secure-store';

import { SYNC_PROTOCOL_VERSION, type DeviceDescriptor, type DeviceKind } from '../domain/sync';
import { getMeta, setMeta, withDatabase } from '../storage/database';

const DEVICE_ID_KEY = 'local_device_id';
const LOCAL_SECRET_KEY = 'myspace.local-device-secret';

function getDeviceKind(): DeviceKind {
  if (Device.deviceType === Device.DeviceType.TABLET) return 'tablet';
  if (Device.deviceType === Device.DeviceType.PHONE) return 'phone';
  return 'unknown';
}

export async function ensureLocalDevice(): Promise<DeviceDescriptor> {
  let deviceId = await getMeta(DEVICE_ID_KEY);
  if (!deviceId) {
    deviceId = Crypto.randomUUID();
    await setMeta(DEVICE_ID_KEY, deviceId);
  }

  let localSecret = await SecureStore.getItemAsync(LOCAL_SECRET_KEY);
  if (!localSecret) {
    localSecret = `${Crypto.randomUUID()}-${Crypto.randomUUID()}`;
    await SecureStore.setItemAsync(LOCAL_SECRET_KEY, localSecret);
  }

  const descriptor: DeviceDescriptor = {
    deviceId,
    name: Device.deviceName || Device.modelName || 'My Space Android',
    deviceType: getDeviceKind(),
    platform: 'android',
    capabilities: [
      'local_media',
      'removable_storage',
      'android_share',
      'file_transfer',
      'remote_jobs',
      'touch_ui',
      'background_sync',
    ],
    protocolVersion: SYNC_PROTOCOL_VERSION,
  };

  const now = new Date().toISOString();
  await withDatabase(async (db) => {
    await db.runAsync(
      `INSERT INTO local_device
        (device_id, name, device_type, platform, capabilities_json, protocol_version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(device_id) DO UPDATE SET
         name = excluded.name,
         device_type = excluded.device_type,
         capabilities_json = excluded.capabilities_json,
         protocol_version = excluded.protocol_version,
         updated_at = excluded.updated_at`,
      descriptor.deviceId,
      descriptor.name,
      descriptor.deviceType,
      descriptor.platform,
      JSON.stringify(descriptor.capabilities),
      descriptor.protocolVersion,
      now,
      now,
    );
  });

  return descriptor;
}
