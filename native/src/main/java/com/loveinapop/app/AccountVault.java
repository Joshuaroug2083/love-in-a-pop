package com.loveinapop.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONObject;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

// Only account sign-in and the last room identifier can cross the bridge.
// Nothing from a chat form or a shared-code field is accepted.
final class AccountVault {
    private static final String ALIAS = "love.account.v1";
    private final SharedPreferences prefs;

    AccountVault(Context context) {
        prefs = context.getSharedPreferences("account", Context.MODE_PRIVATE);
    }

    private SecretKey key(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        SecretKey current = (SecretKey) store.getKey(ALIAS, null);
        if (current != null || !create) return current;
        KeyGenerator generator = KeyGenerator.getInstance("AES", "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build());
        return generator.generateKey();
    }

    private JSONObject read() throws Exception {
        String box = prefs.getString("profile", null);
        if (box == null) return new JSONObject();
        byte[] bytes = Base64.decode(box, Base64.NO_WRAP);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, bytes, 0, 12));
        return new JSONObject(new String(cipher.doFinal(bytes, 12, bytes.length - 12), StandardCharsets.UTF_8));
    }

    private boolean save(JSONObject profile) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key(true));
        byte[] body = cipher.doFinal(profile.toString().getBytes(StandardCharsets.UTF_8));
        byte[] bytes = Arrays.copyOf(cipher.getIV(), 12 + body.length);
        System.arraycopy(body, 0, bytes, 12, body.length);
        return prefs.edit().putString("profile", Base64.encodeToString(bytes, Base64.NO_WRAP)).commit();
    }

    private static String field(JSONObject input, String name, String pattern) throws Exception {
        String value = input.getString(name);
        if (!value.matches(pattern)) throw new IllegalArgumentException();
        return value;
    }

    JSONObject account() throws Exception {
        synchronized (AccountVault.class) {
            JSONObject data = read();
            // Upgrade remembered accounts without asking for their password.
            if (data.has("login") && !data.has("binding")) {
                data.put("binding",newBinding());
                if (!save(data)) throw new IllegalStateException("Could not save device binding");
            }
            return data;
        }
    }

    private static String newBinding() {
        return (java.util.UUID.randomUUID().toString()+java.util.UUID.randomUUID()).replace("-","");
    }

    boolean registered(String binding, String token) throws Exception {
        synchronized (AccountVault.class) {
            JSONObject data = read();
            if (!binding.equals(data.optString("binding"))) return false;
            if (token == null) { data.remove("pushToken"); data.remove("registeredAt"); }
            else data.put("pushToken",token).put("registeredAt",System.currentTimeMillis());
            return save(data);
        }
    }

    boolean acceptAlert(String binding, long timestamp) throws Exception {
        synchronized (AccountVault.class) {
            JSONObject data = read();
            if (!data.has("login") || binding == null || !binding.equals(data.optString("binding")) ||
                    timestamp <= data.optLong("notifiedAt")) return false;
            data.put("notifiedAt",timestamp);
            data.remove("inboxRoom");
            return save(data);
        }
    }

    boolean updateInbox(String id, String latest, long timestamp, int count) throws Exception {
        synchronized (AccountVault.class) {
            JSONObject data = read();
            if (!data.optString("id").equals(id)) return false;
            boolean fresh = timestamp > data.optLong("notifiedAt");
            data.put("inboxRoom",latest).put("unread",count);
            if (fresh) data.put("notifiedAt",timestamp);
            return save(data) && fresh;
        }
    }

    String handle(String message) {
        synchronized (AccountVault.class) { return process(message); }
    }

    private String process(String message) {
        try {
            if (message == null || message.length() > 1024) return "{}";
            JSONObject input = new JSONObject(message);
            JSONObject result = new JSONObject().put("seq", input.getInt("seq"));
            boolean ok;
            switch (input.getString("op")) {
                case "read":
                    // The bundled updater takes over on version-aware clients, even before sign-in.
                    result.put("versionCode", BuildConfig.VERSION_CODE);
                    JSONObject visible = account();
                    visible.remove("binding");
                    visible.remove("pushToken");
                    visible.remove("registeredAt");
                    result.put("profile", visible);
                    ok = true;
                    break;
                case "save":
                    JSONObject clean = new JSONObject().put("binding",newBinding())
                            .put("nickname", field(input, "nickname", "[a-z0-9_.-]{3,24}"))
                            .put("id", field(input, "id", "[a-f0-9]{64}"))
                            .put("login", field(input, "login", "[a-f0-9]{64}"))
                            .put("bookmarkKey", field(input, "bookmarkKey", "[A-Za-z0-9_-]{43}"));
                    ok = save(clean);
                    break;
                case "last":
                    JSONObject profile = read();
                    ok = profile.getString("id").equals(input.getString("id")) &&
                            save(profile.put("last", field(input, "room", "[a-f0-9]{64}")));
                    break;
                case "clear":
                    ok = prefs.edit().clear().commit();
                    break;
                default:
                    return "{}";
            }
            return result.put("ok", ok).toString();
        } catch (Exception ignored) {
            // A missing or invalidated key falls back to signing in again.
            return "{}";
        }
    }
}
