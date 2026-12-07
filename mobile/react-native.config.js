// Native (Android) autolinking overrides for the URPIO development build.
//
// These three packages are in node_modules only as peer dependencies of
// expo-router's drawer layout and expo-modules-core, which this app does not
// use. They are NOT in the JavaScript bundle, and their installed versions are
// newer than Expo SDK 58 supports (reanimated 4.8.1 vs 4.7.1, gesture-handler
// 3.5.1 vs ~3.3.0, worklets 0.14.1 vs 0.13.0). Keeping them out of the Android
// build avoids compiling unused native code at unsupported versions.
//
// Remove an entry here if the app ever starts using that package (and install
// the SDK-matched version with `npx expo install` at that time).
module.exports = {
  dependencies: {
    'react-native-reanimated': { platforms: { android: null } },
    'react-native-gesture-handler': { platforms: { android: null } },
    'react-native-worklets': { platforms: { android: null } },
  },
};
