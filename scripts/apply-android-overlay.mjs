#!/usr/bin/env node
/**
 * Idempotently overlays AuriTolk's custom Android Kotlin security helpers,
 * Foreground Audio Service, Home Screen Widget, and APK Self-Updater onto
 * Tauri v2's generated Android project (`src-tauri/gen/android/`).
 */
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export function applyAndroidOverlay(projectRoot = process.cwd()) {
  const templatesDir = resolve(projectRoot, 'src-tauri/android-templates');
  const androidMainDir = resolve(projectRoot, 'src-tauri/gen/android/app/src/main');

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

  return { kotlinTarget, resTarget, manifestUpdated: existsSync(manifestPath) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const result = applyAndroidOverlay(process.cwd());
  console.log('Applied AuriTolk Android overlay cleanly:', result);
}
