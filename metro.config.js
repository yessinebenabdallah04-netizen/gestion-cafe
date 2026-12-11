// Metro configuration. expo-sqlite on web (offline mode, Phase 10) needs the
// wasm asset type and the COOP/COEP headers that allow SharedArrayBuffer
// (https://docs.expo.dev/versions/v58.0.0/sdk/sqlite/#web-setup).
const { getDefaultConfig } = require('expo/metro-config');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

config.resolver.assetExts.push('wasm');

config.server.enhanceMiddleware = (middleware) => {
  return (req, res, next) => {
    res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    middleware(req, res, next);
  };
};

module.exports = config;
