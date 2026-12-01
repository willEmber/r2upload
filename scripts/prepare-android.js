/**
 * Prepares the generated Tauri 2 Android project (`src-tauri/gen/android`) for APK builds:
 * 1. Copies custom Android adaptive/mipmap icons from `src-tauri/icons/android`
 * 2. Ensures required permissions exist in `AndroidManifest.xml`
 * 3. Configures release APK signing in `app/build.gradle.kts` (uses `keystore.properties`
 *    when available, otherwise falls back to debug keystore so the built APK is always installable)
 * 4. Patches `MainActivity.kt` to apply systemBars/displayCutout/IME window insets cleanly so
 *    edge-to-edge WebView content never overlaps the status bar, camera notch, or gesture bar
 */

const fs = require('fs');
const path = require('path');

const SIGNING_START = '// [r2upload-signing-start]';
const SIGNING_END = '// [r2upload-signing-end]';
const INSETS_START = '// [r2upload-insets-start]';
const INSETS_END = '// [r2upload-insets-end]';

function copyDirRecursive(src, dest) {
  if (!fs.existsSync(src)) return 0;
  fs.mkdirSync(dest, { recursive: true });
  let count = 0;
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      count += copyDirRecursive(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
      count++;
    }
  }
  return count;
}

function patchAndroidManifest(manifestPath) {
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`AndroidManifest.xml not found at ${manifestPath}`);
  }
  let xml = fs.readFileSync(manifestPath, 'utf8');
  const neededPermissions = [
    {
      name: 'android.permission.INTERNET',
      tag: '    <uses-permission android:name="android.permission.INTERNET" />',
    },
    {
      name: 'android.permission.READ_EXTERNAL_STORAGE',
      tag: '    <uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />',
    },
    {
      name: 'android.permission.WRITE_EXTERNAL_STORAGE',
      tag: '    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="29" />',
    },
  ];

  const insertions = neededPermissions
    .filter((p) => !xml.includes(p.name))
    .map((p) => p.tag);

  if (insertions.length > 0) {
    const appIdx = xml.indexOf('<application');
    if (appIdx === -1) {
      throw new Error('Unexpected AndroidManifest.xml structure: missing <application> tag');
    }
    xml = `${xml.slice(0, appIdx)}${insertions.join('\n')}\n\n${xml.slice(appIdx)}`;
    fs.writeFileSync(manifestPath, xml, 'utf8');
    return insertions.length;
  }
  return 0;
}

function findMatchingBrace(text, openIdx) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = openIdx; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function patchBuildGradle(gradlePath) {
  if (!fs.existsSync(gradlePath)) {
    throw new Error(`app/build.gradle.kts not found at ${gradlePath}`);
  }
  let content = fs.readFileSync(gradlePath, 'utf8');
  let changed = false;

  // Ensure required imports exist
  const importsToEnsure = [
    'import java.io.FileInputStream',
    'import java.util.Properties',
  ];
  const missingImports = importsToEnsure.filter((imp) => !content.includes(imp));
  if (missingImports.length > 0) {
    content = `${missingImports.join('\n')}\n${content}`;
    changed = true;
  }

  // Inject signingConfigs block before `buildTypes {` if not already present
  if (!content.includes(SIGNING_START)) {
    const buildTypesMatch = content.match(/^(\s*)buildTypes\s*\{/m);
    if (!buildTypesMatch) {
      throw new Error('Unexpected app/build.gradle.kts structure: missing buildTypes block');
    }
    const indent = buildTypesMatch[1] || '    ';
    const signingBlock = [
      `${indent}${SIGNING_START}`,
      `${indent}val keystorePropertiesFile = rootProject.file("keystore.properties")`,
      `${indent}val hasReleaseKeystore = keystorePropertiesFile.exists()`,
      `${indent}if (hasReleaseKeystore) {`,
      `${indent}    signingConfigs {`,
      `${indent}        create("release") {`,
      `${indent}            val keystoreProperties = Properties()`,
      `${indent}            keystoreProperties.load(FileInputStream(keystorePropertiesFile))`,
      `${indent}            keyAlias = keystoreProperties.getProperty("keyAlias")`,
      `${indent}            keyPassword = keystoreProperties.getProperty("keyPassword")`,
      `${indent}                ?: keystoreProperties.getProperty("password")`,
      `${indent}            storeFile = file(keystoreProperties.getProperty("storeFile"))`,
      `${indent}            storePassword = keystoreProperties.getProperty("storePassword")`,
      `${indent}                ?: keystoreProperties.getProperty("password")`,
      `${indent}        }`,
      `${indent}    }`,
      `${indent}}`,
      `${indent}${SIGNING_END}`,
      '',
    ].join('\n');

    content = content.replace(/^(\s*)buildTypes\s*\{/m, `${signingBlock}$1buildTypes {`);
    changed = true;
  }

  // Attach signingConfig to release buildType if not already set
  const releaseStartMatch = content.match(/getByName\("release"\)\s*\{/);
  if (releaseStartMatch && releaseStartMatch.index !== undefined) {
    const openBraceIdx = releaseStartMatch.index + releaseStartMatch[0].length - 1;
    const closeBraceIdx = findMatchingBrace(content, openBraceIdx);
    if (closeBraceIdx > openBraceIdx) {
      const blockBody = content.slice(openBraceIdx + 1, closeBraceIdx);
      if (!blockBody.includes('signingConfig')) {
        const innerIndentMatch = blockBody.match(/\n(\s+)\S/);
        const innerIndent = innerIndentMatch ? innerIndentMatch[1] : '            ';
        const signingAssign = `\n${innerIndent}signingConfig = if (hasReleaseKeystore) {\n${innerIndent}    signingConfigs.getByName("release")\n${innerIndent}} else {\n${innerIndent}    signingConfigs.getByName("debug")\n${innerIndent}}`;
        content = `${content.slice(0, openBraceIdx + 1)}${signingAssign}${content.slice(openBraceIdx + 1)}`;
        changed = true;
      }
    }
  }

  if (changed) {
    fs.writeFileSync(gradlePath, content, 'utf8');
  }
  return changed;
}

function findFileRecursive(dir, targetFilename) {
  if (!fs.existsSync(dir)) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFileRecursive(fullPath, targetFilename);
      if (found) return found;
    } else if (entry.isFile() && entry.name === targetFilename) {
      return fullPath;
    }
  }
  return null;
}

function patchMainActivity(mainActivityPath) {
  if (!mainActivityPath || !fs.existsSync(mainActivityPath)) {
    return false;
  }
  let content = fs.readFileSync(mainActivityPath, 'utf8');
  if (content.includes(INSETS_START)) {
    return false;
  }

  const importsToEnsure = [
    'import android.os.Bundle',
    'import android.view.View',
    'import androidx.core.view.ViewCompat',
    'import androidx.core.view.WindowInsetsCompat',
  ];
  const missingImports = importsToEnsure.filter((imp) => !content.includes(imp));
  if (missingImports.length > 0) {
    const pkgMatch = content.match(/^package\s+[^\r\n]+[\r\n]+/m);
    if (pkgMatch && pkgMatch.index !== undefined) {
      const insertAt = pkgMatch.index + pkgMatch[0].length;
      content = `${content.slice(0, insertAt)}${missingImports.join('\n')}\n${content.slice(insertAt)}`;
    } else {
      content = `${missingImports.join('\n')}\n${content}`;
    }
  }

  const superCallRegex = /^([ \t]*)super\.onCreate\(savedInstanceState\)/m;
  const superMatch = content.match(superCallRegex);
  if (superMatch) {
    const indent = superMatch[1] || '    ';
    const insetsBlock = [
      `${indent}${INSETS_START}`,
      `${indent}findViewById<View>(android.R.id.content)?.let { contentView ->`,
      `${indent}  ViewCompat.setOnApplyWindowInsetsListener(contentView) { view, windowInsets ->`,
      `${indent}    val insets = windowInsets.getInsets(`,
      `${indent}      WindowInsetsCompat.Type.systemBars()`,
      `${indent}        or WindowInsetsCompat.Type.displayCutout()`,
      `${indent}        or WindowInsetsCompat.Type.ime()`,
      `${indent}    )`,
      `${indent}    view.setPadding(insets.left, insets.top, insets.right, insets.bottom)`,
      `${indent}    WindowInsetsCompat.CONSUMED`,
      `${indent}  }`,
      `${indent}  ViewCompat.requestApplyInsets(contentView)`,
      `${indent}}`,
      `${indent}${INSETS_END}`,
    ].join('\n');

    content = content.replace(superCallRegex, `${superMatch[0]}\n${insetsBlock}`);
    fs.writeFileSync(mainActivityPath, content, 'utf8');
    return true;
  }

  const emptyClassRegex = /class\s+MainActivity\s*:\s*TauriActivity\(\)\s*(\{\s*\})?/;
  if (emptyClassRegex.test(content)) {
    const replacement = [
      'class MainActivity : TauriActivity() {',
      '  override fun onCreate(savedInstanceState: Bundle?) {',
      '    super.onCreate(savedInstanceState)',
      `    ${INSETS_START}`,
      '    findViewById<View>(android.R.id.content)?.let { contentView ->',
      '      ViewCompat.setOnApplyWindowInsetsListener(contentView) { view, windowInsets ->',
      '        val insets = windowInsets.getInsets(',
      '          WindowInsetsCompat.Type.systemBars()',
      '            or WindowInsetsCompat.Type.displayCutout()',
      '            or WindowInsetsCompat.Type.ime()',
      '        )',
      '        view.setPadding(insets.left, insets.top, insets.right, insets.bottom)',
      '        WindowInsetsCompat.CONSUMED',
      '      }',
      '      ViewCompat.requestApplyInsets(contentView)',
      '    }',
      `    ${INSETS_END}`,
      '  }',
      '}',
    ].join('\n');
    content = content.replace(emptyClassRegex, replacement);
    fs.writeFileSync(mainActivityPath, content, 'utf8');
    return true;
  }

  return false;
}

function prepareAndroid(options = {}) {
  const rootDir = options.rootDir || path.join(__dirname, '..');
  const androidGenDir = options.androidGenDir || path.join(rootDir, 'src-tauri', 'gen', 'android');
  const androidIconsDir = options.androidIconsDir || path.join(rootDir, 'src-tauri', 'icons', 'android');

  if (!fs.existsSync(androidGenDir)) {
    throw new Error(
      `Android project not initialized (${androidGenDir} does not exist). Run "npm run tauri:android:init" first.`
    );
  }

  const resDir = path.join(androidGenDir, 'app', 'src', 'main', 'res');
  const manifestPath = path.join(androidGenDir, 'app', 'src', 'main', 'AndroidManifest.xml');
  const gradlePath = path.join(androidGenDir, 'app', 'build.gradle.kts');
  const javaDir = path.join(androidGenDir, 'app', 'src', 'main', 'java');
  const kotlinDir = path.join(androidGenDir, 'app', 'src', 'main', 'kotlin');
  const mainActivityPath =
    findFileRecursive(javaDir, 'MainActivity.kt') ||
    findFileRecursive(kotlinDir, 'MainActivity.kt');

  const copiedIcons = copyDirRecursive(androidIconsDir, resDir);
  const addedPerms = patchAndroidManifest(manifestPath);
  const gradlePatched = patchBuildGradle(gradlePath);
  const insetsPatched = patchMainActivity(mainActivityPath);

  const hasKeystore = fs.existsSync(path.join(androidGenDir, 'keystore.properties'));

  return {
    copiedIcons,
    addedPerms,
    gradlePatched,
    insetsPatched,
    signingMode: hasKeystore ? 'release-keystore' : 'debug-fallback',
  };
}

if (require.main === module) {
  try {
    const dirArgIdx = process.argv.indexOf('--dir');
    const customDir = dirArgIdx >= 0 ? process.argv[dirArgIdx + 1] : undefined;
    const result = prepareAndroid({ androidGenDir: customDir });
    console.log(
      `✅ Android project prepared: ${result.copiedIcons} icon assets synced, ` +
      `${result.addedPerms} manifest permissions added, ` +
      `gradle signing ${result.gradlePatched ? 'configured' : 'already configured'} (${result.signingMode}), ` +
      `edge-to-edge insets ${result.insetsPatched ? 'configured' : 'already configured'}.`
    );
  } catch (err) {
    console.error(`❌ Android preparation failed: ${err.message}`);
    process.exit(1);
  }
}

module.exports = {
  prepareAndroid,
  patchAndroidManifest,
  patchBuildGradle,
  patchMainActivity,
};
