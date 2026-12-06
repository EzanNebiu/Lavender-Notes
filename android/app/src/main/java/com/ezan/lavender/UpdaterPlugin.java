package com.ezan.lavender;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

/**
 * In-app updates from GitHub Releases, only after the user taps Update.
 * - Downloads only over HTTPS from github.com (GitHub redirects to its own CDN).
 * - Checks the file's SHA-256 against the digest GitHub publishes for the asset.
 * - Installs through Android's PackageInstaller, which asks for confirmation and
 *   refuses any APK not signed with the same key as the installed app.
 */
@CapacitorPlugin(name = "Updater")
public class UpdaterPlugin extends Plugin {
    static final String PREFS = "lavender_updater";

    @PluginMethod
    public void canInstall(PluginCall call) {
        JSObject r = new JSObject();
        r.put("value", Build.VERSION.SDK_INT < 26 || getContext().getPackageManager().canRequestPackageInstalls());
        call.resolve(r);
    }

    /** Opens the "Install unknown apps" switch for Lavender. */
    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        Context ctx = getContext();
        Intent intent = Build.VERSION.SDK_INT >= 26
            ? new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + ctx.getPackageName()))
            : new Intent(Settings.ACTION_SECURITY_SETTINGS);
        ctx.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        call.resolve();
    }

    @PluginMethod
    public void lastStatus(PluginCall call) {
        JSObject r = new JSObject();
        r.put("value", getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("status", null));
        call.resolve(r);
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        String url = call.getString("url", "");
        String sha256 = call.getString("sha256", null);
        long size = call.getLong("size", 0L);
        new Thread(() -> {
            JSObject r = new JSObject();
            r.put("value", run(url, sha256, size));
            call.resolve(r);
        }).start();
    }

    private String run(String url, String sha256, long expectedSize) {
        Context ctx = getContext();
        Uri uri = Uri.parse(url);
        if (!"https".equals(uri.getScheme()) || !"github.com".equals(uri.getHost())) {
            return "Update link isn't from GitHub, so it wasn't downloaded.";
        }
        File dir = new File(ctx.getCacheDir(), "updates");
        dir.mkdirs();
        File[] old = dir.listFiles();
        if (old != null) for (File f : old) f.delete();
        File file = new File(dir, "lavender-update.apk");

        long total = 0;
        MessageDigest digest;
        HttpURLConnection conn = null;
        try {
            digest = MessageDigest.getInstance("SHA-256");
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setInstanceFollowRedirects(true);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setRequestProperty("Accept", "application/octet-stream");
            int code = conn.getResponseCode();
            if (code < 200 || code > 299) return "Download failed (HTTP " + code + ").";
            if (!"https".equals(conn.getURL().getProtocol())) return "Download was redirected to an insecure address.";
            try (InputStream in = conn.getInputStream(); OutputStream out = new FileOutputStream(file)) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) >= 0) {
                    out.write(buf, 0, n);
                    digest.update(buf, 0, n);
                    total += n;
                }
            }
        } catch (Exception e) {
            file.delete();
            return "Download failed: " + (e.getMessage() != null ? e.getMessage() : "network error") + ".";
        } finally {
            if (conn != null) conn.disconnect();
        }

        if (expectedSize > 0 && total != expectedSize) {
            file.delete();
            return "Download was incomplete. Try again.";
        }
        if (sha256 != null && !sha256.isEmpty()) {
            StringBuilder hex = new StringBuilder();
            for (byte b : digest.digest()) hex.append(String.format("%02x", b));
            if (!hex.toString().equalsIgnoreCase(sha256.replaceFirst("^sha256:", ""))) {
                file.delete();
                return "The download didn't match GitHub's checksum, so it wasn't installed.";
            }
        }

        try {
            install(ctx, file);
            return "started";
        } catch (Exception e) {
            return "Couldn't start the installer: " + (e.getMessage() != null ? e.getMessage() : "unknown error") + ".";
        }
    }

    private void install(Context ctx, File apk) throws Exception {
        PackageInstaller installer = ctx.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(ctx.getPackageName());
        if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED);
        int sessionId = installer.createSession(params);
        try (PackageInstaller.Session session = installer.openSession(sessionId)) {
            try (InputStream in = new FileInputStream(apk); OutputStream out = session.openWrite("base.apk", 0, apk.length())) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) >= 0) out.write(buf, 0, n);
                session.fsync(out);
            }
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            Intent cb = new Intent(ctx, InstallResultReceiver.class);
            PendingIntent pi = PendingIntent.getBroadcast(ctx, sessionId, cb, flags);
            session.commit(pi.getIntentSender());
        }
        setStatus(ctx, "pending");
    }

    static void setStatus(Context ctx, String status) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("status", status).apply();
    }
}
