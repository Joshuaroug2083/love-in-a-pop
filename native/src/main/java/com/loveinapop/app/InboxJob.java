package com.loveinapop.app;

import android.app.*;
import android.app.job.*;
import android.content.*;
import org.json.*;
import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.*;
import javax.net.ssl.HttpsURLConnection;

// Runs without a WebView or an unlocked chat. Never downloads or displays
// message bodies, attachments, shared codes, names or invitation links.
public final class InboxJob extends JobService {
    static final int ID = 241;
    static final String OPEN = "com.loveinapop.app.OPEN_INBOX";
    private static final String CHANNEL = "private-chat";
    private static final String ORIGIN = "https://love-in-a-pop.joshuaredeem.workers.dev";
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private static final int IMMEDIATE = 242;
    private final ConcurrentMap<Integer,Future<?>> tasks = new ConcurrentHashMap<>();

    static void checkSoon(Context context, boolean priority) {
        JobInfo.Builder job = new JobInfo.Builder(IMMEDIATE,new ComponentName(context,InboxJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY);
        if (priority && android.os.Build.VERSION.SDK_INT >= 31) job.setExpedited(true);
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        if (scheduler.schedule(job.build()) == JobScheduler.RESULT_FAILURE && priority) checkSoon(context,false);
    }

    static void schedule(Context context) {
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        if (scheduler.getPendingJob(ID) == null) {
            scheduler.schedule(new JobInfo.Builder(ID, new ComponentName(context, InboxJob.class))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPeriodic(15 * 60 * 1000L).setPersisted(true).build());
        }
    }

    static void cancel(Context context) {
        context.getSystemService(JobScheduler.class).cancel(ID);
        context.getSystemService(JobScheduler.class).cancel(IMMEDIATE);
        context.getSystemService(NotificationManager.class).cancel(ID);
    }

    @Override public boolean onStartJob(JobParameters params) {
        tasks.put(params.getJobId(),io.submit(() -> {
            boolean retry = false;
            try { check(); }
            catch (Exception offline) { retry = true; }
            if (!Thread.currentThread().isInterrupted()) jobFinished(params, retry);
        }));
        return true;
    }

    @Override public boolean onStopJob(JobParameters params) {
        Future<?> task = tasks.remove(params.getJobId());
        if (task != null) task.cancel(true);
        return true;
    }

    @Override public void onDestroy() { io.shutdownNow(); super.onDestroy(); }

    private JSONObject request(JSONObject account, int offset, JSONObject delivered) throws Exception {
        return post(account,"inbox",new JSONObject().put("offset",offset).put("delivered",delivered));
    }

    static JSONObject post(JSONObject account, String action, JSONObject data) throws Exception {
        return post(account,action,data,15000);
    }

    static JSONObject post(JSONObject account, String action, JSONObject data, int timeout) throws Exception {
        HttpsURLConnection conn = (HttpsURLConnection) new URL(ORIGIN + "/api/" + action).openConnection();
        try {
            conn.setConnectTimeout(timeout);
            conn.setReadTimeout(timeout);
            conn.setInstanceFollowRedirects(false);
            conn.setUseCaches(false);
            conn.setRequestMethod("POST");
            conn.setRequestProperty("Origin", ORIGIN);
            conn.setRequestProperty("Content-Type", "application/json");
            conn.setRequestProperty("X-User", account.getString("id"));
            conn.setRequestProperty("X-Login", account.getString("login"));
            byte[] body = data.toString().getBytes(StandardCharsets.UTF_8);
            conn.setDoOutput(true);
            conn.setFixedLengthStreamingMode(body.length);
            try (OutputStream out = conn.getOutputStream()) { out.write(body); }
            if (conn.getResponseCode() != 200) throw new IOException("No inbox");
            try (BufferedReader input = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                return new JSONObject(input.readLine());
            }
        } finally { conn.disconnect(); }
    }

    private void check() throws Exception {
        AccountVault vault = new AccountVault(this);
        JSONObject account = vault.account();
        if (!account.has("login")) return;
        // Confirm deliveries first, even if Google services are offline.
        try { refreshInbox(vault,account); }
        finally { PushService.register(this,vault,account); }
    }

    private void refreshInbox(AccountVault vault, JSONObject account) throws Exception {
        int count = 0;
        long newest = 0;
        String room = "";
        for (int offset = 0; ; offset += 12) {
            if (Thread.currentThread().isInterrupted()) return;
            JSONObject result = request(account,offset,null);
            JSONArray items = result.getJSONArray("items");
            JSONObject delivered = new JSONObject();
            for (int i = 0; i < items.length(); ++i) {
                JSONObject item = items.getJSONObject(i);
                count += item.getInt("count");
                if (item.getLong("at") > newest) {
                    newest = item.getLong("at");
                    room = item.getString("room");
                }
                delivered.put(item.getString("room"),item.getLong("latest"));
            }
            if (delivered.length() > 0) request(account,offset,delivered);
            if (!result.getBoolean("more")) break;
        }
        if (Thread.currentThread().isInterrupted()) return;
        NotificationManager manager = getSystemService(NotificationManager.class);
        synchronized (AccountVault.class) {
            JSONObject current = vault.account();
            if (!account.getString("binding").equals(current.optString("binding"))) return;
            boolean changed = vault.updateInbox(account.getString("id"),room,newest,count);
            if (count == 0 && current.optLong("notifiedAt") <= account.optLong("notifiedAt")) manager.cancel(ID);
            if (changed) show(this);
        }
    }

    static void show(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (!manager.areNotificationsEnabled()) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Private messages", NotificationManager.IMPORTANCE_HIGH);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        manager.createNotificationChannel(channel);
        PendingIntent open = PendingIntent.getActivity(context,0,
                new Intent(context, MainActivity.class).setAction(OPEN), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification alert = new Notification.Builder(context,CHANNEL)
                .setSmallIcon(R.drawable.notice).setColor(0xffdc1654)
                .setContentTitle("Love in a Pop").setContentText("You have a new message. Tap to unlock.")
                .setCategory(Notification.CATEGORY_MESSAGE).setVisibility(Notification.VISIBILITY_PRIVATE)
                .setAutoCancel(true).setContentIntent(open).build();
        manager.notify(ID,alert);
    }
}
