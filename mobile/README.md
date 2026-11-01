# VidGrab Mobile

Native Android and iPhone client for the existing VidGrab backend. It uses one Expo / React Native codebase and includes URL validation, platform detection, video metadata and thumbnails, video/audio format selection, optional clean-stream selection, download progress, and the native save/share sheet.

## Run locally

1. Start the existing backend from `../server`:

   ```bash
   npm install
   npm run dev
   ```

2. Create the mobile environment file:

   ```bash
   cp .env.example .env
   ```

3. Set `EXPO_PUBLIC_API_BASE` in `.env`:

   - Physical Android/iPhone: use the computer's LAN IP, such as `http://192.168.1.20:5050/api`.
   - Android Emulator: use `http://10.0.2.2:5050/api`.
   - iOS Simulator: use `http://localhost:5050/api`.
   - Production: use the HTTPS backend URL.

4. Install and start:

   ```bash
   npm install
   npm start
   ```

Scan the QR code with Expo Go, or press `a` for Android / `i` for the iOS Simulator. Android Studio is required for an Android emulator; macOS and Xcode are required for the iOS Simulator.

## Production builds

After signing in to Expo Application Services (EAS), create native store builds with:

```bash
npx eas-cli build --platform android
npx eas-cli build --platform ios
```

Before store submission, replace the default bundle/package identifiers in `app.json`, provide production icons and screenshots, set an HTTPS API URL, and review Apple/Google policies plus the terms of every supported video platform.

## Download behavior

Downloads are written to the app cache and then opened in the native share sheet. On iPhone choose **Save to Files**; on Android choose the available Files/download destination or another app. The server still performs metadata extraction, conversion, merging, and watermark-free stream selection.
