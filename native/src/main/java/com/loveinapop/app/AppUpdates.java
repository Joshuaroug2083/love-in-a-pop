package com.loveinapop.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.provider.Settings;
import android.widget.ProgressBar;
import android.widget.Toast;
import androidx.core.content.FileProvider;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.net.ssl.HttpsURLConnection;

/** The website can open the checker, but it cannot supply a URL or start an install. */
final class AppUpdates {
    private static final String SITE = "https://joshuaroug2083.github.io/love-in-a-pop/";
    static final String LINK = SITE + "android/?from=app";
    private static final String RELEASE = SITE + "downloads/";
    private static final int SETTINGS = 61, INSTALL = 62;
    private static final int MAX_APK = 48 * 1024 * 1024;
    private static final long LATER = 24 * 60 * 60 * 1000L;
    private final Activity activity;
    private final SharedPreferences prefs;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final PackageInfo installed;
    private AlertDialog dialog;
    private Release permissionRequest, ready;
    private volatile int generation;
    private boolean foreground, checking, manual, downloading, installing;
    private long lastCheck;

    AppUpdates(Activity host) {
        activity = host;
        prefs = host.getSharedPreferences("app-updates", Context.MODE_PRIVATE);
        try {
            installed = host.getPackageManager().getPackageInfo(host.getPackageName(),signatureFlags());
        } catch (PackageManager.NameNotFoundException impossible) {
            throw new IllegalStateException(impossible);
        }
        io.execute(() -> {
            File file = target();
            if (file.isFile() && (prefs.getLong("download",0) <= version(installed) ||
                    System.currentTimeMillis() - file.lastModified() > 7 * LATER)) file.delete();
        });
    }

    private static int signatureFlags() {
        return Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
    }

    private static Signature[] signers(PackageInfo pkg) {
        if (Build.VERSION.SDK_INT < 28) return pkg.signatures;
        return pkg.signingInfo == null ? null : pkg.signingInfo.getApkContentsSigners();
    }

    private static long version(PackageInfo pkg) {
        return Build.VERSION.SDK_INT >= 28 ? pkg.getLongVersionCode() : pkg.versionCode;
    }

    static final class Release {
        final int code, bytes;
        final String name, sha;
        Release(JSONObject doc, String packageName) throws Exception {
            code = doc.getInt("versionCode");
            bytes = doc.getInt("bytes");
            name = doc.getString("versionName");
            sha = doc.getString("sha256");
            if (!packageName.equals(doc.getString("package")) || code <= 0 || bytes <= 0 ||
                    bytes > MAX_APK || !name.matches("[0-9]{1,6}(\\.[0-9]{1,6}){2}") ||
                    !sha.matches("[0-9a-f]{64}")) throw new IOException("Invalid release");
        }
    }

    private static HttpsURLConnection connect(String path) throws IOException {
        HttpsURLConnection connection = (HttpsURLConnection) new URL(RELEASE + path).openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setUseCaches(false);
        connection.setConnectTimeout(10000);
        connection.setReadTimeout(15000);
        connection.setRequestProperty("Accept-Encoding","identity");
        connection.setRequestProperty("Cache-Control","no-cache");
        return connection;
    }

    private Release latest() throws Exception {
        HttpsURLConnection conn = connect("latest.json?check=" + System.currentTimeMillis()/300000);
        try {
            if (conn.getResponseCode() != 200) throw new IOException();
            try (InputStream input = conn.getInputStream()) {
                ByteArrayOutputStream body = new ByteArrayOutputStream();
                byte[] buf = new byte[1024];
                int n;
                while ((n = input.read(buf)) != -1) {
                    if (body.size()+n > 4096) throw new IOException();
                    body.write(buf,0,n);
                }
                return new Release(new JSONObject(body.toString("UTF-8")),activity.getPackageName());
            }
        } finally { conn.disconnect(); }
    }

    void resume() {
        foreground = true;
        if (ready != null && !installing) {
            Release item = ready;
            ready = null;
            install(item);
        } else if (!installing && permissionRequest == null && dialog == null &&
                (lastCheck == 0 || SystemClock.elapsedRealtime()-lastCheck >= 3600000)) {
            check(false);
        }
    }

    void pause() { foreground = false; }

    void check(boolean requested) {
        if (installing || downloading || dialog != null || permissionRequest != null) return;
        if (requested) {
            manual = true;
            toast("Checking for updates…");
        }
        if (checking) return;
        checking = true;
        lastCheck = SystemClock.elapsedRealtime();
        io.execute(() -> {
            try {
                Release release = latest();
                activity.runOnUiThread(() -> finishCheck(release));
            } catch (Exception error) {
                activity.runOnUiThread(() -> finishCheck(null));
            }
        });
    }

    private void finishCheck(Release release) {
        checking = false;
        boolean requested = manual;
        manual = false;
        if (!foreground || activity.isFinishing() || activity.isDestroyed()) {
            lastCheck = 0;
            return;
        }
        if (release == null) {
            lastCheck = 0;
            if (requested) error("Couldn’t check for updates. Check your internet connection and try again.");
            return;
        }
        if (release.code <= version(installed)) {
            if (requested) {
                dialog = builder("You’re up to date")
                        .setMessage("Love in a Pop " + installed.versionName + " is installed.")
                        .setPositiveButton("Done",null).show();
            }
            return;
        }
        if (!requested && prefs.getInt("laterCode",0) == release.code &&
                prefs.getLong("laterUntil",0) > System.currentTimeMillis()) return;
        int kb = (release.bytes + 1023)/1024;
        dialog = builder("Update Love in a Pop?")
                .setMessage("Version " + release.name + " is ready (" + kb + " KB). Your chats and sign-in will stay on this phone. Android will ask you to confirm the update.")
                .setNegativeButton("Later",(d,which) -> later(release))
                .setOnCancelListener(d -> later(release))
                .setPositiveButton("Update",(d,which) -> begin(release)).show();
    }

    private void later(Release release) {
        prefs.edit().putInt("laterCode",release.code)
                .putLong("laterUntil",System.currentTimeMillis()+LATER).apply();
    }

    private AlertDialog.Builder builder(String title) {
        return new AlertDialog.Builder(activity).setTitle(title).setIcon(R.drawable.heart)
                .setOnDismissListener(d -> { if (d == dialog) dialog = null; });
    }

    private void begin(Release release) {
        if (activity.getPackageManager().canRequestPackageInstalls()) {
            download(release);
            return;
        }
        dialog = builder("Allow app updates")
                .setMessage("In Android settings, turn on “Allow from this source” for Love in a Pop, then come back. You can turn it off again after updating.")
                .setNegativeButton("Cancel",null)
                .setPositiveButton("Open settings",(d,which) -> {
                    permissionRequest = release;
                    try {
                        activity.startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                Uri.parse("package:" + activity.getPackageName())),SETTINGS);
                    } catch (ActivityNotFoundException | SecurityException unavailable) {
                        permissionRequest = null;
                        error("Open Android settings and allow Love in a Pop to install updates.");
                    }
                }).show();
    }

    boolean onResult(int request, int result) {
        if (request == SETTINGS) {
            Release release = permissionRequest;
            permissionRequest = null;
            if (release != null && activity.getPackageManager().canRequestPackageInstalls()) download(release);
            else toast("Update paused. Tap App updates to try again.");
            return true;
        }
        if (request == INSTALL) {
            installing = false;
            if (result == Activity.RESULT_CANCELED) toast("Update canceled. You can try again in App updates.");
            return true;
        }
        return false;
    }

    private File target() {
        return new File(new File(activity.getCacheDir(),"updates"),"Love-in-a-Pop.apk");
    }

    private void download(Release release) {
        if (downloading) return;
        downloading = true;
        int task = ++generation;
        ProgressBar progress = new ProgressBar(activity,null,android.R.attr.progressBarStyleHorizontal);
        int margin = (int) (24 * activity.getResources().getDisplayMetrics().density);
        progress.setPadding(margin,margin/2,margin,margin);
        progress.setMax(100);
        dialog = builder("Updating Love in a Pop")
                .setMessage("Downloading and checking version " + release.name + "…")
                .setView(progress).setCancelable(false)
                .setNegativeButton("Cancel",(d,which) -> { generation++; downloading = false; }).show();
        AlertDialog downloadDialog = dialog;
        io.execute(() -> {
            boolean valid = false;
            try {
                File file = target();
                if (!verify(file,release)) {
                    file.delete();
                    fetch(release,file,progress,task);
                }
                valid = verify(file,release);
                if (!valid) file.delete();
            } catch (Exception ignored) { /* Never open an unverified file. */ }
            boolean success = valid;
            activity.runOnUiThread(() -> {
                if (generation != task || activity.isDestroyed()) return;
                downloadDialog.dismiss();
                downloading = false;
                if (!success) {
                    if (foreground) error("Couldn’t download and verify this update. Your current app is unchanged.");
                    return;
                }
                if (foreground) install(release);
                else ready = release;
            });
        });
    }

    private void fetch(Release release, File file, ProgressBar progress, int task) throws Exception {
        File folder = file.getParentFile();
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException();
        File part = File.createTempFile("download-",".part",folder);
        HttpsURLConnection conn = connect("Love-in-a-Pop.apk?v=" + release.name);
        try {
            if (conn.getResponseCode() != 200) throw new IOException();
            int count = 0, previous = -1;
            try (InputStream in = conn.getInputStream(); FileOutputStream out = new FileOutputStream(part)) {
                byte[] buf = new byte[32768];
                int n;
                while ((n = in.read(buf)) != -1) {
                    if (task != generation || Thread.currentThread().isInterrupted()) throw new InterruptedIOException();
                    count += n;
                    if (count > release.bytes) throw new IOException();
                    out.write(buf,0,n);
                    int percent = (int) (count * 100L / release.bytes);
                    if (percent != previous) {
                        previous = percent;
                        progress.post(() -> progress.setProgress(percent));
                    }
                }
            }
            if (count != release.bytes || generation != task || !part.renameTo(file)) throw new IOException();
            prefs.edit().putLong("download",release.code).apply();
        } finally {
            conn.disconnect();
            part.delete();
        }
    }

    private boolean verify(File file, Release release) throws Exception {
        if (!file.isFile() || file.length() != release.bytes || release.code <= version(installed)) return false;
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (FileInputStream in = new FileInputStream(file)) {
            byte[] buf = new byte[32768];
            int n;
            while ((n = in.read(buf)) != -1) digest.update(buf,0,n);
        }
        StringBuilder hex = new StringBuilder(64);
        for (byte b : digest.digest()) hex.append(Character.forDigit((b >> 4) & 15,16)).append(Character.forDigit(b & 15,16));
        if (!release.sha.contentEquals(hex)) return false;
        PackageInfo pkg = activity.getPackageManager().getPackageArchiveInfo(file.getAbsolutePath(),signatureFlags());
        if (pkg == null || !installed.packageName.equals(pkg.packageName) ||
                version(pkg) != release.code || !release.name.equals(pkg.versionName)) return false;
        Signature[] expected = signers(installed);
        return expected != null && expected.length > 0 && Arrays.equals(expected,signers(pkg));
    }

    private void install(Release release) {
        if (!activity.getPackageManager().canRequestPackageInstalls()) { begin(release); return; }
        try {
            Uri uri = FileProvider.getUriForFile(activity,activity.getPackageName()+".updates",target());
            Intent view = new Intent(Intent.ACTION_VIEW)
                    .setDataAndType(uri,"application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    .putExtra(Intent.EXTRA_RETURN_RESULT,true);
            view.setClipData(ClipData.newRawUri("Love in a Pop " + release.name,uri));
            installing = true;
            activity.startActivityForResult(view,INSTALL);
        } catch (ActivityNotFoundException | SecurityException | IllegalArgumentException unavailable) {
            installing = false;
            error("Android couldn’t start the installer. Check that app updates are allowed on this phone.");
        }
    }

    private void toast(String message) {
        Toast.makeText(activity,message,Toast.LENGTH_SHORT).show();
    }

    private void error(String message) {
        if (!activity.isFinishing() && !activity.isDestroyed())
            dialog = builder("Update paused").setMessage(message).setNegativeButton("Close",null)
                    .setPositiveButton("Retry",(d,which) -> activity.getWindow().getDecorView().post(() -> check(true))).show();
    }

    void close() {
        foreground = false;
        generation++;
        if (dialog != null) dialog.dismiss();
        io.shutdownNow();
    }
}
