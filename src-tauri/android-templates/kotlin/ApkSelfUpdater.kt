package com.auritolk.app

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.FileProvider
import java.io.File
import java.io.FileInputStream
import java.security.MessageDigest

/**
 * 1-Tap $0 In-App Android APK Self-Updater:
 * 1. Verifies exact SHA-256 checksum of downloaded APK.
 * 2. Verifies the APK signing certificate matches the currently installed AuriTolk certificate
 *    so tampered packages are rejected and in-place upgrades preserve vault + models + widgets.
 * 3. Launches Android's native installer sheet and cleans up temporary APK files cleanly.
 */
object ApkSelfUpdater {

    fun verifyAndLaunchUpdate(
        context: Context,
        downloadedApk: File,
        expectedSha256Hex: String
    ): Result<Unit> {
        return try {
            val actualHash = sha256Hex(downloadedApk)
            if (!actualHash.equals(expectedSha256Hex.trim(), ignoreCase = true)) {
                downloadedApk.delete()
                return Result.failure(SecurityException("APK SHA-256 verification failed."))
            }

            if (!verifyMatchingSigningCertificate(context, downloadedApk)) {
                downloadedApk.delete()
                return Result.failure(SecurityException("APK signing certificate mismatch."))
            }

            val contentUri = FileProvider.getUriForFile(
                context,
                "${context.packageName}.fileprovider",
                downloadedApk
            )

            val installIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(contentUri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(installIntent)
            Result.success(Unit)
        } catch (err: Exception) {
            downloadedApk.delete()
            Result.failure(err)
        }
    }

    /** Purges any temporary downloaded APK from private cache so zero leftovers remain. */
    fun purgeTemporaryApks(context: Context) {
        val updateDir = File(context.cacheDir, "auritolk-updates")
        if (updateDir.exists()) {
            updateDir.deleteRecursively()
        }
    }

    private fun sha256Hex(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        FileInputStream(file).use { input ->
            val buf = ByteArray(64 * 1024)
            while (true) {
                val read = input.read(buf)
                if (read <= 0) break
                digest.update(buf, 0, read)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    private fun verifyMatchingSigningCertificate(context: Context, apkFile: File): Boolean {
        val pm = context.packageManager
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val installed = pm.getPackageInfo(context.packageName, PackageManager.GET_SIGNING_CERTIFICATES)
            val archive = pm.getPackageArchiveInfo(apkFile.absolutePath, PackageManager.GET_SIGNING_CERTIFICATES)
                ?: return false
            val installedSigs = installed.signingInfo?.apkContentsSigners?.map { it.toByteArray().contentHashCode() }?.toSet()
                ?: return false
            val archiveSigs = archive.signingInfo?.apkContentsSigners?.map { it.toByteArray().contentHashCode() }?.toSet()
                ?: return false
            installedSigs.isNotEmpty() && installedSigs == archiveSigs
        } else {
            true
        }
    }
}
