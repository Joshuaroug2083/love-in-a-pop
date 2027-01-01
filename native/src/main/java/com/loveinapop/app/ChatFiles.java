package com.loveinapop.app;

import android.app.Activity;
import android.content.*;
import android.database.Cursor;
import android.net.Uri;
import android.os.SystemClock;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.view.inputmethod.*;
import android.webkit.WebView;
import org.json.JSONObject;
import java.io.*;
import java.util.UUID;
import java.util.concurrent.Executor;
import java.util.function.Consumer;

// One short-lived stream per direction. The web page never supplies a path
// or URI. Sources come from the OS clipboard or a keyboard grant, and the
// destination comes from the system's Save As dialog.
final class ChatFiles {
    private static final int LIMIT = 30_000_000, PART = 196608, SAVE = 19;
    private static final int FLAGS = Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING;
    private final Activity activity;
    private final Executor io;
    private final ContentResolver resolver;
    private InputContentInfo keyboard;
    private InputStream input;
    private volatile OutputStream output;
    private String readToken, writeToken;
    private int count, remaining;
    private Consumer<Uri> selected;
    private volatile boolean closed;
    private long tapped;

    ChatFiles(Activity activity,Executor io) {
        this.activity = activity;
        this.io = io;
        resolver = activity.getContentResolver();
    }

    void touched() { tapped = SystemClock.elapsedRealtime(); }
    boolean picking() { return selected != null; }
    private void expire(String token, long delay) {
        activity.runOnUiThread(() -> {
            if (closed) return;
            activity.getWindow().getDecorView().postDelayed(() -> {
                if (closed) return;
                io.execute(() -> {
                    if (token.equals(readToken)) endRead();
                    if (token.equals(writeToken)) endWrite();
                });
            }, delay);
        });
    }

    InputConnection wrap(WebView view, InputConnection base, EditorInfo info) {
        if (base == null) return null;
        info.contentMimeTypes = new String[]{"image/*","video/*"};
        return new InputConnectionWrapper(base,false) {
            @Override public boolean commitContent(InputContentInfo item,int flags,android.os.Bundle opts) {
                if (closed || item == null || !content(item.getContentUri())) return false;
                try {
                    if ((flags & INPUT_CONTENT_GRANT_READ_URI_PERMISSION) != 0) item.requestPermission();
                } catch (Exception denied) { return false; }
                String id = UUID.randomUUID().toString();
                io.execute(() -> {
                    if (closed) { item.releasePermission(); return; }
                    endRead();
                    keyboard = item;
                    readToken = id;
                    view.post(() -> {
                        if (closed) return;
                        view.evaluateJavascript("typeof Rooms !== 'undefined' && Rooms.androidPaste('" + id + "')",null);
                        expire(id,60000);
                    });
                });
                return true;
            }
        };
    }

    private boolean content(Uri uri) {
        return uri != null && "content".equals(uri.getScheme()) && uri.getAuthority()!=null &&
                !uri.getAuthority().startsWith(activity.getPackageName()+".");
    }

    private void endRead() {
        try { if (input != null) input.close(); } catch (IOException ignored) {}
        try { if (keyboard != null) keyboard.releasePermission(); } catch (Exception ignored) {}
        input = null;
        keyboard = null;
        readToken = null;
        count = 0;
    }

    private void endWrite() {
        try { if (output != null) output.close(); } catch (IOException ignored) {}
        output = null;
        writeToken = null;
        remaining = 0;
    }

    private void source(JSONObject request, JSONObject result) throws Exception {
        Uri uri;
        if (request.has("token")) {
            if (keyboard == null || !request.getString("token").equals(readToken) || input != null) return;
            uri = keyboard.getContentUri();
        } else {
            endRead();
            ClipData clip = activity.getSystemService(ClipboardManager.class).getPrimaryClip();
            if (clip == null || clip.getItemCount() == 0) return;
            ClipData.Item item = clip.getItemAt(0);
            uri = item.getUri();
            if (!content(uri)) {
                CharSequence text = item.getText();
                if (text == null && uri != null && ("https".equals(uri.getScheme()) || "http".equals(uri.getScheme()))) text = uri.toString();
                if (text != null && text.length() <= 100000) result.put("text",text.toString());
                return;
            }
        }
        if (!content(uri)) return;
        String name = "Attachment";
        try (Cursor c = resolver.query(uri,new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE},null,null,null)) {
            if (c != null && c.moveToFirst()) {
                int n = c.getColumnIndex(OpenableColumns.DISPLAY_NAME), len = c.getColumnIndex(OpenableColumns.SIZE);
                if (n>=0 && !c.isNull(n)) name = c.getString(n);
                if (len>=0 && c.getLong(len)>LIMIT) { result.put("large",true); endRead(); return; }
            }
        } catch (RuntimeException ignored) { /* Size and display name are optional. */ }
        String type = resolver.getType(uri);
        input = resolver.openInputStream(uri);
        if (input == null) { endRead(); return; }
        readToken = UUID.randomUUID().toString();
        expire(readToken,120000);
        result.put("name",name).put("type",type).put("token",readToken);
    }

    private void next(JSONObject request,JSONObject result) throws Exception {
        if (input == null || !request.getString("token").equals(readToken)) return;
        byte[] part = new byte[PART];
        int used = 0;
        while (used < PART) {
            int n = input.read(part,used,PART-used);
            if (n<0) break;
            if (n==0) throw new IOException();
            used += n;
        }
        count += used;
        if (count > LIMIT) { endRead(); result.put("large",true); return; }
        if (used==0) endRead();
        else result.put("data",Base64.encodeToString(part,0,used,FLAGS));
        result.put("ok",true);
    }

    private void save(JSONObject request,JSONObject result,Consumer<String> reply) throws Exception {
        int size = request.getInt("size");
        String name = request.getString("name");
        if (size<1 || size>LIMIT || name.isEmpty() || name.length()>200 ||
                name.indexOf('/')>=0 || name.indexOf('\\')>=0 || name.indexOf(':')>=0 ||
                name.chars().anyMatch(Character::isISOControl) || selected!=null || output!=null) {
            reply.accept(result.toString());
            return;
        }
        selected = uri -> io.execute(() -> {
            try {
                if (uri == null) result.put("cancelled",true);
                else if (!closed && content(uri)) {
                    output = resolver.openOutputStream(uri,"wt");
                    if (output == null) throw new IOException();
                    remaining = size;
                    writeToken = UUID.randomUUID().toString();
                    result.put("token",writeToken).put("ok",true);
                    expire(writeToken,180000);
                }
            } catch (Exception failed) { endWrite(); }
            activity.runOnUiThread(() -> { if (!closed) reply.accept(result.toString()); });
        });
        try {
            activity.startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE).setType("application/octet-stream")
                .putExtra(Intent.EXTRA_TITLE,name),SAVE);
        } catch (ActivityNotFoundException failed) { result(SAVE,null); }
    }

    boolean result(int code,Uri uri) {
        if (code!=SAVE) return false;
        Consumer<Uri> callback = selected;
        selected = null;
        if (callback!=null) callback.accept(uri);
        return true;
    }

    // Entered on the foreground UI thread, with the calling frame verified.
    void handle(JSONObject request,Consumer<String> reply) {
        String op = request.optString("op");
        JSONObject result = new JSONObject();
        try {
            result.put("seq",request.getInt("seq")).put("ok",false);
            if (closed) return;
            if (op.equals("save-file")) { save(request,result,reply); return; }
            if (op.equals("paste") && !request.has("token")) {
                if (!activity.hasWindowFocus() || tapped==0 || SystemClock.elapsedRealtime()-tapped>1200) {
                    reply.accept(result.toString());
                    return;
                }
                tapped = 0;
            }
        } catch (Exception badRequest) { reply.accept(result.toString()); return; }
        io.execute(() -> {
            if (closed) return;
            try {
                if (op.equals("paste")) source(request,result);
                else if (op.equals("paste-part")) next(request,result);
                else if (op.equals("paste-close") && request.getString("token").equals(readToken)) endRead();
                else if (op.equals("save-part") && request.getString("token").equals(writeToken)) {
                    byte[] data = Base64.decode(request.getString("data"),FLAGS);
                    if (data.length<1 || data.length>PART || data.length>remaining) throw new IOException();
                    output.write(data);
                    remaining -= data.length;
                    if (remaining==0) { output.close(); output=null; writeToken=null; }
                    result.put("ok",true);
                } else if (op.equals("save-close") && request.getString("token").equals(writeToken)) endWrite();
            } catch (Exception failed) {
                if (op.startsWith("paste")) endRead(); else endWrite();
            }
            activity.runOnUiThread(() -> { if (!closed) reply.accept(result.toString()); });
        });
    }

    void close() {
        closed = true;
        selected = null;
        io.execute(() -> { endRead(); endWrite(); });
    }
}
