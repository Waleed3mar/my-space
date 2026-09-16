# My Space Android

React Native + Expo client for the local-first Android edition of My Space.

## Development model

- Tablet-first UI, then phone layouts.
- The Android app owns its own SQLite state and local media replicas.
- Desktop and Android synchronize metadata, availability, and file transfer as separate layers.
- Native Android capabilities can be added through Expo prebuild / local Kotlin modules when needed.
- Android Studio is not required for the normal workflow. A physical device can run the development build, while EAS can create APK/AAB builds in the cloud.

## Commands

```powershell
npm install
npm run typecheck
npm start
```

For a cloud installable APK later:

```powershell
npx eas build --platform android --profile preview
```

The preview profile emits an APK. The production profile emits an Android App Bundle.
