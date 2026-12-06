// ESLint for the URPIO Android app. Kept separate from the web app's root
// eslint.config.mjs (which ignores mobile/**).
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', '.expo/*', 'android/*', 'ios/*'],
  },
]);
