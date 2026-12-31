package com.loveinapop.app;

import android.app.NotificationManager;
import android.content.Context;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.messaging.FirebaseMessaging;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import org.json.JSONObject;
import java.util.concurrent.TimeUnit;

/** High-priority data messages contain only a random binding and a timestamp. */
public final class PushService extends FirebaseMessagingService {
    static void activate(Context context, AccountVault vault) {
        try {
            JSONObject profile = vault.account();
            if (!profile.has("login")) return;
            InboxJob.schedule(context);
            if (context.getSystemService(NotificationManager.class).areNotificationsEnabled()
                    && !profile.has("pushToken")) InboxJob.checkSoon(context,false);
        } catch (Exception ignored) { /* Scheduled checks can retry. */ }
    }

    static void register(Context context, AccountVault vault, JSONObject profile) throws Exception {
        if (!context.getSystemService(NotificationManager.class).areNotificationsEnabled()) {
            if (profile.has("pushToken")) {
                remove(profile);
                vault.registered(profile.getString("binding"),null);
            }
            return;
        }
        String token = Tasks.await(FirebaseMessaging.getInstance().getToken(),8,TimeUnit.SECONDS);
        if (token.equals(profile.optString("pushToken")) &&
                System.currentTimeMillis() - profile.optLong("registeredAt") < 86400000L) return;
        String binding = profile.getString("binding");
        JSONObject result = InboxJob.post(profile,"push-device",
                new JSONObject().put("binding",binding).put("token",token));
        // Signing out while registration is in flight must not relink that account.
        if (result.optBoolean("ok") && !vault.registered(binding,token)) remove(profile);
    }

    static void remove(JSONObject profile) {
        try {
            if (profile.has("binding")) InboxJob.post(profile,"push-device",
                    new JSONObject().put("binding",profile.getString("binding")).put("remove",true));
        } catch (Exception ignored) { /* The deleted local binding rejects late notifications. */ }
    }

    @Override public void onNewToken(String token) {
        try {
            if (new AccountVault(this).account().has("login")) InboxJob.checkSoon(this,false);
        } catch (Exception ignored) { /* Periodic job renews rotated tokens as well. */ }
    }

    @Override public void onMessageReceived(RemoteMessage message) {
        if (!"chat".equals(message.getData().get("event"))) return;
        try {
            AccountVault vault = new AccountVault(this);
            String binding = message.getData().get("binding");
            long timestamp = Long.parseLong(message.getData().get("at"));
            synchronized (AccountVault.class) {
                if (!vault.acceptAlert(binding,timestamp)) return;
                InboxJob.show(this);
            }
            // Display immediately. Fetch unread counts and send delivery receipts separately.
            InboxJob.checkSoon(this,true);
        } catch (Exception ignored) { /* Never log device or chat information. */ }
    }
}
