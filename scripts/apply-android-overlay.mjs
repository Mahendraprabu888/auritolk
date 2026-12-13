#!/usr/bin/env node
/**
 * Idempotently overlays AuriTolk's custom Android Kotlin security/STT/ML Kit bridge,
 * Foreground Audio Service, Home Screen Widget, custom AuriTolk app icons,
 * Android 11+ Speech/TTS <queries>, and ML Kit Gradle dependencies onto
 * Tauri v2's generated Android project (`src-tauri/gen/android/`).
 */
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export function applyAndroidOverlay(projectRoot = process.cwd()) {
  const templatesDir = resolve(projectRoot, 'src-tauri/android-templates');
  const androidAppDir = resolve(projectRoot, 'src-tauri/gen/android/app');
  const androidMainDir = join(androidAppDir, 'src/main');

  if (!existsSync(androidMainDir)) {
    throw new Error(
      `Generated Android directory not found at ${androidMainDir}. Run "npx tauri android init" first.`,
    );
  }

  const javaTarget = join(androidMainDir, 'java/com/auritolk/app');
  const altKotlinTarget = join(androidMainDir, 'kotlin/com/auritolk/app');
  const kotlinTarget = existsSync(join(altKotlinTarget, 'MainActivity.kt'))
    ? altKotlinTarget
    : javaTarget;
  mkdirSync(kotlinTarget, { recursive: true });
  cpSync(join(templatesDir, 'kotlin'), kotlinTarget, { recursive: true, force: true });

  const resTarget = join(androidMainDir, 'res');
  mkdirSync(resTarget, { recursive: true });
  cpSync(join(templatesDir, 'res'), resTarget, { recursive: true, force: true });

  // Overlay custom AuriTolk launcher icons (replacing Tauri's default swirl icon)
  const androidIconsDir = resolve(projectRoot, 'src-tauri/icons/android');
  let iconsOverlaid = false;
  if (existsSync(androidIconsDir)) {
    cpSync(androidIconsDir, resTarget, { recursive: true, force: true });
    // Ensure round adaptive launchers also point to AuriTolk's custom adaptive icon
    const adaptiveLauncher = join(resTarget, 'mipmap-anydpi-v26/ic_launcher.xml');
    const adaptiveRound = join(resTarget, 'mipmap-anydpi-v26/ic_launcher_round.xml');
    if (existsSync(adaptiveLauncher)) {
      copyFileSync(adaptiveLauncher, adaptiveRound);
    }
    // Remove any default Tauri vector swirl drawables so Android strictly renders AuriTolk's PNG mipmap icon
    for (const staleDrawable of [
      'drawable/ic_launcher_foreground.xml',
      'drawable-v24/ic_launcher_foreground.xml',
      'drawable/ic_launcher_background.xml',
      'drawable-v24/ic_launcher_background.xml',
    ]) {
      const stalePath = join(resTarget, staleDrawable);
      if (existsSync(stalePath)) {
        rmSync(stalePath, { force: true });
      }
    }
    // Avoid duplicate ic_launcher_background color resource if Tauri already placed one in values/colors.xml
    const colorsXmlPath = join(resTarget, 'values/colors.xml');
    if (existsSync(colorsXmlPath)) {
      const colorsXml = readFileSync(colorsXmlPath, 'utf8');
      if (colorsXml.includes('name="ic_launcher_background"')) {
        const cleaned = colorsXml.replace(
          /^\s*<color name="ic_launcher_background">[^<]*<\/color>\s*\r?\n?/gm,
          '',
        );
        writeFileSync(colorsXmlPath, cleaned, 'utf8');
      }
    }
    iconsOverlaid = true;
  }

  // Inject standalone on-device Google ML Kit dependencies (zero Firebase required)
  const gradlePath = join(androidAppDir, 'build.gradle.kts');
  let gradleUpdated = false;
  if (existsSync(gradlePath)) {
    let gradle = readFileSync(gradlePath, 'utf8');
    const mlKitDeps = [
      'implementation("com.google.mlkit:language-id:17.0.6")',
      'implementation("com.google.mlkit:translate:17.0.3")',
      'implementation("com.google.mlkit:text-recognition:16.0.1")',
      'implementation("com.google.mlkit:text-recognition-chinese:16.0.1")',
      'implementation("com.google.mlkit:text-recognition-japanese:16.0.1")',
      'implementation("com.google.mlkit:text-recognition-korean:16.0.1")',
      'implementation("com.google.mlkit:text-recognition-devanagari:16.0.1")',
    ];
    for (const dep of mlKitDeps) {
      if (!gradle.includes(dep)) {
        gradle = gradle.replace(
          /dependencies\s*\{/,
          `dependencies {\n    ${dep}`,
        );
        gradleUpdated = true;
      }
    }
    // Keep bundled Whisper GGML model (.bin) uncompressed so AAssetManager streams it with zero CPU overhead
    if (gradle.includes('android {') && !gradle.includes('noCompress += "bin"')) {
      gradle = gradle.replace(
        /android\s*\{/,
        'android {\n    androidResources {\n        noCompress += "bin"\n    }',
      );
      gradleUpdated = true;
    }
    if (gradleUpdated) {
      writeFileSync(gradlePath, gradle, 'utf8');
    }
  }

  // Merge AuriTolk R8/ProGuard keep rules so AGP 8+ R8 Full Mode never strips ML Kit ComponentRegistrars
  const templateProguardPath = join(templatesDir, 'proguard-rules.pro');
  const appProguardPath = join(androidAppDir, 'proguard-rules.pro');
  let proguardUpdated = false;
  if (existsSync(templateProguardPath)) {
    const customRules = readFileSync(templateProguardPath, 'utf8').trim();
    const existingRules = existsSync(appProguardPath)
      ? readFileSync(appProguardPath, 'utf8')
      : '';
    if (!existingRules.includes('com.google.firebase.components.ComponentRegistrar')) {
      const merged = existingRules.trim()
        ? `${existingRules.trimEnd()}\n\n${customRules}\n`
        : `${customRules}\n`;
      writeFileSync(appProguardPath, merged, 'utf8');
      proguardUpdated = true;
    }
  }

  const manifestPath = join(androidMainDir, 'AndroidManifest.xml');
  if (existsSync(manifestPath)) {
    let manifest = readFileSync(manifestPath, 'utf8');

    // Enforce android:allowBackup="false" so private vault files never upload to cloud backups
    if (manifest.includes('android:allowBackup="true"')) {
      manifest = manifest.replace('android:allowBackup="true"', 'android:allowBackup="false"');
    } else if (!manifest.includes('android:allowBackup=')) {
      manifest = manifest.replace('<application', '<application android:allowBackup="false"');
    }

    const permissions = [
      'android.permission.RECORD_AUDIO',
      'android.permission.MODIFY_AUDIO_SETTINGS',
      'android.permission.CAMERA',
      'android.permission.WAKE_LOCK',
      'android.permission.FOREGROUND_SERVICE',
      'android.permission.FOREGROUND_SERVICE_MICROPHONE',
      'android.permission.POST_NOTIFICATIONS',
      'android.permission.REQUEST_INSTALL_PACKAGES',
    ];
    for (const perm of permissions) {
      if (!manifest.includes(perm)) {
        manifest = manifest.replace(
          '<application',
          `    <uses-permission android:name="${perm}" />\n\n    <application`,
        );
      }
    }

    if (!manifest.includes('android.hardware.microphone')) {
      manifest = manifest.replace(
        '<application',
        '    <uses-feature android:name="android.hardware.microphone" android:required="false" />\n\n    <application',
      );
    }
    if (!manifest.includes('android.hardware.camera.any')) {
      manifest = manifest.replace(
        '<application',
        '    <uses-feature android:name="android.hardware.camera.any" android:required="false" />\n\n    <application',
      );
    }

    // Android 11+ package visibility for SpeechRecognizer & offline TextToSpeech
    if (!manifest.includes('android.speech.RecognitionService')) {
      const queriesBlock = `    <queries>
        <intent>
            <action android:name="android.speech.RecognitionService" />
        </intent>
        <intent>
            <action android:name="android.intent.action.TTS_SERVICE" />
        </intent>
    </queries>

    <application`;
      manifest = manifest.replace('<application', queriesBlock);
    }

    if (!manifest.includes('AuriTolkWidgetProvider')) {
      const providerBlock = manifest.includes('androidx.core.content.FileProvider')
        ? ''
        : `
        <provider
            android:name="androidx.core.content.FileProvider"
            android:authorities="\${applicationId}.fileprovider"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data
                android:name="android.support.FILE_PROVIDER_PATHS"
                android:resource="@xml/file_paths" />
        </provider>`;
      const componentsBlock = `
        <service
            android:name=".AuriTolkAudioService"
            android:exported="false"
            android:foregroundServiceType="microphone" />

        <receiver
            android:name=".AuriTolkWidgetProvider"
            android:exported="true"
            android:label="AuriTolk Quick Launch">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
            </intent-filter>
            <meta-data
                android:name="android.appwidget.provider"
                android:resource="@xml/auritolk_widget_info" />
        </receiver>${providerBlock}
    </application>`;
      manifest = manifest.replace('</application>', componentsBlock);
    }

    writeFileSync(manifestPath, manifest, 'utf8');
  }

  return {
    kotlinTarget,
    resTarget,
    iconsOverlaid,
    gradleUpdated,
    proguardUpdated,
    manifestUpdated: existsSync(manifestPath),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const result = applyAndroidOverlay(process.cwd());
  console.log('Applied AuriTolk Android overlay cleanly:', result);
}
