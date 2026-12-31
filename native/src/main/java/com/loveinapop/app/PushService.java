package com.loveinapop.app;

import android.app.NotificationManager;
import android.content.Context;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.messaging.FirebaseMessaging;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import org.json.JSONObject;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/** High-priority data messages contain only a random binding and a timestamp. */
public final class PushService extends FirebaseMessagingService {
    private static final AtomicBoolean linking = new AtomicBoolean();

    static void activate(Context context, AccountVault vault) {
        try {
            JSONObject profile = vault.account();
            if (!profile.has("login")) return;
            InboxJob.schedule(context);
            if (context.getSystemService(NotificationManager.class).areNotificationsEnabled()
                    && (!profile.has("pushToken") || System.currentTimeMillis()-profile.optLong("registeredAt") > 3600000L)
                    && linking.compareAndSet(false,true)) {
                Context app = context.getApplicationContext();
                new Thread(() -> {
                    try { register(app,vault,profile); }
                    catch (Exception unavailable) { InboxJob.checkSoon(app,false); }
                    finally { linking.set(false); }
                },"LoveDeviceRegistration").start();
            }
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
                System.currentTimeMillis() - profile.optLong("registeredAt") < 3600000L) return;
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
            AccountVault vault = new AccountVault(this);
            JSONObject account = vault.account();
            if (account.has("login") && !token.equals(account.optString("pushToken"))) {
                vault.registered(account.getString("binding"),null);
                InboxJob.checkSoon(this,false);
            }
        } catch (Exception ignored) { /* Periodic job renews rotated tokens as well. */ }
    }

    @Override public void onDeletedMessages() {
        InboxJob.checkSoon(this,true);
    }

    @Override public void onMessageReceived(RemoteMessage message) {
        if (!"chat".equals(message.getData().get("event"))) return;
        try {
            AccountVault vault = new AccountVault(this);
            String binding = message.getData().get("binding");
            long timestamp = Long.parseLong(message.getData().get("at"));
            JSONObject account;
            synchronized (AccountVault.class) {
                if (!vault.acceptAlert(binding,timestamp)) return;
                account = vault.account();
                InboxJob.show(this);
            }
            // Keep a retry scheduled before the short FCM callback can be
            // suspended. Acknowledge the signal directly, even in battery saver.
            try { InboxJob.checkSoon(this,true); }
            catch (RuntimeException unavailable) { /* Still attempt the direct receipt. */ }
            InboxJob.post(account,"inbox",new JSONObject().put("offset",0).put("receivedAt",timestamp),3000);
        } catch (Exception ignored) { /* Never log device or chat information. */ }
    }
}
