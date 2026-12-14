/**
 * Builds an installable Android APK locally and copies it into builds/.
 *
 *   npm run build:apk            release APK (standalone, JS bundled in)
 *   npm run build:apk -- --debug debug APK (dev client, needs `npm start`)
 *   npm run build:release        for publishing: an APK and an app bundle (.aab)
 *                                signed with your own key, plus their checksums
 *
 * Steps:
 *   1. `expo prebuild --platform android --clean` regenerates android/ so
 *      changes to app.json, icons and config plugins are always applied.
 *   2. Gradle `assembleRelease` / `assembleDebug`.
 *   3. Copies the APK to builds/holewatch-<version>-<commit>[-dirty]-<variant>.apk
 *
 * Release builds are signed with Expo's debug key unless you set up your own
 * (plugins/withReleaseSigning.js). The debug key is fine for your own devices,
 * not for publishing, so `build:release` refuses to use it.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const isWindows = process.platform === 'win32';
const variant = process.argv.includes('--debug') ? 'debug' : 'release';
const publishing = process.argv.includes('--release-key');

function run(command, args, cwd = root) {
  console.log(`\n> ${command} ${args.join(' ')}`);
  // Windows needs a shell to run npx.cmd / gradlew.bat; pass one command string
  // (all arguments here are fixed, so there is nothing to escape).
  const result = isWindows
    ? spawnSync([command, ...args].join(' '), { cwd, stdio: 'inherit', shell: true })
    : spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.status !== 0) {
    console.error(`\n✖ "${command} ${args.join(' ')}" failed (exit code ${result.status ?? result.signal}).`);
    process.exit(result.status ?? 1);
  }
}

function git(args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : '';
}

const { expo } = JSON.parse(readFileSync(join(root, 'app.json'), 'utf8'));
const commit = git(['rev-parse', '--short', 'HEAD']) || 'nogit';
const dirty = git(['status', '--porcelain']) ? '-dirty' : '';
if (publishing && (dirty || variant !== 'release')) {
  console.error('\n✖ A published build must be a release build of committed code.');
  process.exit(1);
}

run('npx', ['expo', 'prebuild', '--platform', 'android', '--clean']);

const tasks = publishing ? ['assembleRelease', 'bundleRelease', '-PholewatchRequireReleaseKey=true'] : [
  variant === 'release' ? 'assembleRelease' : 'assembleDebug',
];
// Full path: Windows may not search the working directory for executables.
const androidDir = join(root, 'android');
const gradlew = isWindows ? `"${join(androidDir, 'gradlew.bat')}"` : join(androidDir, 'gradlew');
run(gradlew, tasks, androidDir);

const buildsDir = join(root, 'builds');
mkdirSync(buildsDir, { recursive: true });
const outputs = join(androidDir, 'app', 'build', 'outputs');

/** Copies one build output into builds/ and returns its new name. */
function collect(source, name) {
  if (!existsSync(source)) {
    console.error(`\n✖ Build finished but ${relative(root, source)} was not found.`);
    process.exit(1);
  }
  const target = join(buildsDir, name);
  copyFileSync(source, target);
  const sizeMb = (statSync(target).size / 1024 / 1024).toFixed(1);
  console.log(`\n✔ ${relative(root, target)} (${sizeMb} MB)`);
  return name;
}

const base = `holewatch-${expo.version}-${commit}${dirty}`;
const apk = join(outputs, 'apk', variant, `app-${variant}.apk`);

if (!publishing) {
  collect(apk, `${base}-${variant}.apk`);
  if (dirty) console.log('  Built with uncommitted changes (marked "-dirty" in the file name).');
} else {
  const names = [
    collect(apk, `${base}.apk`),
    collect(join(outputs, 'bundle', 'release', 'app-release.aab'), `${base}.aab`),
  ];
  // The format `sha256sum -c` reads.
  const sums = names
    .map((name) => `${createHash('sha256').update(readFileSync(join(buildsDir, name))).digest('hex')}  ${name}\n`)
    .join('');
  writeFileSync(join(buildsDir, `${base}-SHA256SUMS.txt`), sums);
  console.log(`\n✔ builds/${base}-SHA256SUMS.txt\n${sums}`);
}
