/**
 * Lets release builds be signed with your own key instead of Expo's debug key.
 *
 * The key and its passwords stay outside the repository, in Gradle properties
 * (for example in ~/.gradle/gradle.properties): HOLEWATCH_KEYSTORE (a full
 * path), HOLEWATCH_KEYSTORE_PASSWORD, HOLEWATCH_KEY_ALIAS and
 * HOLEWATCH_KEY_PASSWORD. Without them, builds are signed as before, unless
 * holewatchRequireReleaseKey is set, as `npm run build:release` does.
 */
const { withAppBuildGradle } = require('expo/config-plugins');

const MARKER = '// holewatch: release signing';

const SIGNING = `
${MARKER}
if (findProperty('HOLEWATCH_KEYSTORE')) {
    android {
        signingConfigs {
            holewatch {
                storeFile file(findProperty('HOLEWATCH_KEYSTORE'))
                storePassword findProperty('HOLEWATCH_KEYSTORE_PASSWORD')
                keyAlias findProperty('HOLEWATCH_KEY_ALIAS')
                keyPassword findProperty('HOLEWATCH_KEY_PASSWORD')
            }
        }
        buildTypes { release { signingConfig signingConfigs.holewatch } }
    }
} else if (findProperty('holewatchRequireReleaseKey')) {
    throw new GradleException('No release key: set HOLEWATCH_KEYSTORE and its passwords. See docs/PUBLISHING.md.')
}
`;

module.exports = (config) =>
  withAppBuildGradle(config, (mod) => {
    if (!mod.modResults.contents.includes(MARKER)) mod.modResults.contents += SIGNING;
    return mod;
  });
