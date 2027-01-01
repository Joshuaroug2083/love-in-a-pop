package com.loveinapop.app;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.*;
import android.widget.*;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.util.Arrays;
import java.util.Collections;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final String ORIGIN = "https://love-in-a-pop.joshuaredeem.workers.dev";
    private static final String HOME = ORIGIN + "/#app";
    private static final int FILE = 10, AUDIO = 11;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private AccountVault vault;
    private AppUpdates updates;
    private FrameLayout root;
    private WebView web;
    private ChatFiles files;
    private String launch;
    private ValueCallback<Uri[]> picker;
    private PermissionRequest microphone;
    private boolean askingForAlerts;

    private static boolean trusted(Uri u) {
        return u != null && "https".equals(u.getScheme()) && ORIGIN.equals("https://" + u.getEncodedAuthority());
    }

    private static String destination(Uri uri) {
        if (!trusted(uri) || !"/".equals(uri.getPath())) return HOME;
        String part = uri.getEncodedFragment();
        if (part != null && part.matches("chats|create-chat|app|(?:chat|mine|once)=[0-9a-f]{64}(?:\\.[A-Za-z0-9_-]{43}){2}"))
            return ORIGIN + "/#" + part;
        return HOME;
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(null);
        vault = new AccountVault(getApplicationContext());
        updates = new AppUpdates(this);
        root = new FrameLayout(this);
        if (Build.VERSION.SDK_INT >= 35) root.setOnApplyWindowInsetsListener((v, insets) -> {
            android.graphics.Insets edge = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            v.setPadding(edge.left, edge.top, edge.right, edge.bottom);
            return WindowInsets.CONSUMED;
        });
        setContentView(root);
        launch = entry(getIntent());
    }

    private String entry(Intent intent) {
        return InboxJob.OPEN.equals(intent.getAction()) ? ORIGIN + "/#app-alert" : destination(intent.getData());
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        launch = entry(intent);
        closeView();
        start();
    }

    @Override protected void onStart() {
        super.onStart();
        if (web == null) start();
    }

    @Override protected void onResume() {
        super.onResume();
        updates.resume();
        io.execute(() -> PushService.activate(this,vault));
    }

    @Override protected void onPause() {
        updates.pause();
        super.onPause();
    }

    private void start() {
        root.removeAllViews();
        final ChatFiles transfers = files = new ChatFiles(this,io);
        web = new WebView(this) {
            @Override public android.view.inputmethod.InputConnection onCreateInputConnection(android.view.inputmethod.EditorInfo info) {
                android.view.inputmethod.InputConnection base = super.onCreateInputConnection(info);
                if (this!=web || !trusted(Uri.parse(String.valueOf(getUrl()))) ||
                        (info.inputType & android.text.InputType.TYPE_TEXT_FLAG_MULTI_LINE)==0) return base;
                return transfers.wrap(this,base,info);
            }
            @Override public boolean onTouchEvent(android.view.MotionEvent event) {
                if (event.getActionMasked()==android.view.MotionEvent.ACTION_UP) transfers.touched();
                return super.onTouchEvent(event);
            }
        };
        web.setBackgroundColor(0xffffdfeb);
        web.setSaveEnabled(false);
        web.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        WebSettings settings = web.getSettings();
        // The launch page can detect the built-in updater before the vault replies.
        settings.setUserAgentString(settings.getUserAgentString() + " LoveInAPop/" + BuildConfig.VERSION_CODE);
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setSaveFormData(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setMediaPlaybackRequiresUserGesture(false);
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web, "LoveDevice", Collections.singleton(ORIGIN),
                (view, message, source, mainFrame, reply) -> {
                    if (!mainFrame || view != web || !trusted(source)) return;
                    String data = message.getData();
                    if (data == null || data.length() > 680000) return;
                    io.execute(() -> {
                        try {
                            org.json.JSONObject in = new org.json.JSONObject(data);
                            String action = in.optString("op");
                            if (action.startsWith("paste") || action.startsWith("save-")) {
                                runOnUiThread(() -> {
                                    if (web == view && trusted(Uri.parse(String.valueOf(view.getUrl()))))
                                        transfers.handle(in,answer -> {
                                            if (web == view && trusted(Uri.parse(String.valueOf(view.getUrl())))) reply.postMessage(answer);
                                        });
                                });
                                return;
                            }
                            if (action.equals("pack-item") || action.equals("pack-open")) {
                                StickerProvider.handle(this,in,answer -> {
                                    if (web == view && trusted(Uri.parse(String.valueOf(view.getUrl())))) reply.postMessage(answer);
                                });
                                return;
                            }
                        } catch (Exception ignored) { return; }
                        org.json.JSONObject previous = null;
                        try {
                            if ("clear".equals(new org.json.JSONObject(data).optString("op"))) previous = vault.account();
                        } catch (Exception ignored) { }
                        String result = vault.handle(data);
                        try {
                            org.json.JSONObject info = new org.json.JSONObject(result);
                            org.json.JSONObject input = new org.json.JSONObject(data);
                            if ("sound".equals(input.optString("op"))) {
                                boolean saved = InboxJob.choose(this,input.getString("choice"));
                                result = info.put("seq",input.getInt("seq")).put("ok",saved).toString();
                            } else if ("alerts".equals(input.optString("op"))) {
                                org.json.JSONObject profile = vault.account();
                                boolean enabled = InboxJob.enabled(this);
                                if (profile.has("login") && enabled) {
                                    vault.registered(profile.getString("binding"),null);
                                    InboxJob.checkSoon(this,true);
                                }
                                info.put("seq",new org.json.JSONObject(data).getInt("seq")).put("ok",true)
                                        .put("enabled",enabled).put("remembered",profile.has("login"));
                                result = info.toString();
                            }
                        } catch (Exception ignored) { }
                        final String response = result;
                        String op = "";
                        try {
                            if (new org.json.JSONObject(response).optBoolean("ok"))
                                op = new org.json.JSONObject(data).optString("op");
                        } catch (Exception ignored) { }
                        boolean requestAlerts = "save".equals(op);
                        boolean manageAlerts = "alerts".equals(op);
                        if ("clear".equals(op)) InboxJob.cancel(this);
                        if (requestAlerts || "last".equals(op)) InboxJob.schedule(this);
                        if (requestAlerts || manageAlerts || "read".equals(op)) PushService.activate(this,vault);
                        if ("last".equals(op)) getSystemService(android.app.NotificationManager.class).cancel(InboxJob.ID);
                        runOnUiThread(() -> {
                            if (web == view && trusted(Uri.parse(String.valueOf(view.getUrl())))) {
                                reply.postMessage(response);
                                if (manageAlerts) {
                                    Intent options = new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                                        .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE,getPackageName());
                                    try { startActivity(options); } catch (android.content.ActivityNotFoundException ignored) { }
                                }
                                if (requestAlerts && Build.VERSION.SDK_INT >= 33 &&
                                        checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                                    askingForAlerts = true;
                                    requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 12);
                                }
                            }
                        });
                        if (previous != null) PushService.remove(previous);
                    });
                });
        }
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (trusted(uri) && "/".equals(uri.getPath())) return false;
                // Older APKs open this same link on the public download page.
                if (AppUpdates.LINK.equals(uri.toString())) {
                    if (request.isForMainFrame() && request.hasGesture() && view == web) updates.check(true);
                    return true;
                }
                if (request.isForMainFrame() && request.hasGesture() && uri.getHost() != null && uri.getUserInfo() == null &&
                        ("https".equals(uri.getScheme()) || "http".equals(uri.getScheme()))) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
                    catch (android.content.ActivityNotFoundException ignored) { }
                }
                return true;
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame() && v == web) retry();
            }
            @Override public void onReceivedHttpError(WebView v, WebResourceRequest request, WebResourceResponse error) {
                if (request.isForMainFrame() && v == web) retry();
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> result, FileChooserParams params) {
                if (web != v || picker != null) return false;
                picker = result;
                Intent choose = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("*/*").putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"image/*", "video/*"});
                try { startActivityForResult(choose, FILE); }
                catch (android.content.ActivityNotFoundException e) { picker = null; result.onReceiveValue(null); }
                return true;
            }
            @Override public void onPermissionRequest(PermissionRequest request) {
                if (!trusted(request.getOrigin()) || microphone != null ||
                        !Arrays.asList(request.getResources()).contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
                    request.deny();
                    return;
                }
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
                    request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                else {
                    microphone = request;
                    requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, AUDIO);
                }
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest request) {
                if (microphone == request) microphone = null;
            }
        });
        root.addView(web);
        web.loadUrl(launch);
    }

    private void retry() {
        root.removeAllViews();
        Button button = new Button(this);
        button.setAllCaps(false);
        button.setText("Love in a Pop needs internet.\nTap to try again");
        button.setTextColor(0xffa11648);
        button.setOnClickListener(v -> { closeView(); start(); });
        root.addView(button, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        if (updates.onResult(code,result)) return;
        if (files != null && files.result(code,result == RESULT_OK && data != null ? data.getData() : null)) return;
        if (code != FILE || picker == null) return;
        Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
        ValueCallback<Uri[]> callback = picker;
        picker = null;
        callback.onReceiveValue(uri != null && "content".equals(uri.getScheme()) ? new Uri[]{uri} : null);
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        if (code == 12) {
            askingForAlerts = false;
            io.execute(() -> PushService.activate(this,vault));
            return;
        }
        if (code != AUDIO || microphone == null) return;
        PermissionRequest request = microphone;
        microphone = null;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED)
            request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
        else request.deny();
    }

    @Override public void onBackPressed() {
        if (web == null) { finish(); return; }
        web.evaluateJavascript("typeof Rooms !== 'undefined' && Rooms.back()", result -> {
            if (!"true".equals(result)) finish();
        });
    }

    private void closeView() {
        if (files != null) { files.close(); files = null; }
        if (picker != null) { picker.onReceiveValue(null); picker = null; }
        if (microphone != null) { microphone.deny(); microphone = null; }
        if (web != null) {
            root.removeAllViews();
            web.stopLoading();
            web.destroy();
            web = null;
        }
    }

    @Override protected void onStop() {
        // Discard the entire unlocked document, except while handing off to Android.
        if (picker == null && microphone == null && !askingForAlerts && (files == null || !files.picking())) {
            if (web != null && web.getUrl() != null) {
                String current = destination(Uri.parse(web.getUrl()));
                launch = current.contains("/#chat=") || current.contains("/#mine=") ? current : HOME;
            }
            closeView();
        }
        super.onStop();
    }
    @Override protected void onDestroy() {
        updates.close();
        closeView();
        io.shutdown();
        super.onDestroy();
    }
}
