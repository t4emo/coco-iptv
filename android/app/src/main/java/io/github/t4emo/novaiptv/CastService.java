package io.github.t4emo.novaiptv;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

/**
 * Pendant une diffusion sur un Chromecast, c'est le téléphone qui envoie la vidéo à la télé : ce service
 * au premier plan (avec une notification) l'empêche de s'endormir quand l'écran est éteint ou l'app rangée.
 */
public class CastService extends Service {
    private static final String CHANNEL = "nova-cast";
    private PowerManager.WakeLock wake;
    private WifiManager.WifiLock wifi;

    static void start(Context ctx, String device, String lang) {
        try {
            Intent i = new Intent(ctx, CastService.class).putExtra("device", device).putExtra("lang", lang);
            ContextCompat.startForegroundService(ctx, i);
        } catch (Exception ignored) {
            // service refusé par le système : la diffusion marche tant que l'écran reste allumé
        }
    }

    static void stop(Context ctx) {
        try { ctx.stopService(new Intent(ctx, CastService.class)); } catch (Exception ignored) { }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String device = intent != null ? intent.getStringExtra("device") : null;
        // notification dans la langue de l'application ; nom du canal (réglages d'Android) dans celle de l'appareil
        Context text = PlayerActivity.localized(this, intent != null ? intent.getStringExtra("lang") : null);
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && nm != null) {
            nm.createNotificationChannel(new NotificationChannel(CHANNEL, getString(R.string.cast_channel), NotificationManager.IMPORTANCE_LOW));
        }
        Notification n = new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.nova_ic_cast)
                .setContentTitle(text.getString(R.string.cast_title))
                .setContentText(device != null ? text.getString(R.string.cast_text, device) : "Coco IPTV")
                .setOngoing(true)
                .build();
        if (Build.VERSION.SDK_INT >= 29) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        else startForeground(1, n);
        if (wake == null) {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) { wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "nova:cast"); wake.setReferenceCounted(false); wake.acquire(4 * 3600 * 1000L); }
        }
        if (wifi == null) {
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null) { wifi = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "nova:cast"); wifi.setReferenceCounted(false); wifi.acquire(); }
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        if (wake != null && wake.isHeld()) wake.release();
        if (wifi != null && wifi.isHeld()) wifi.release();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
