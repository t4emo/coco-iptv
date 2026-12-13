package io.github.t4emo.novaiptv;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

/**
 * Pendant un téléchargement (NovaDownloads), ce service au premier plan, avec sa notification, permet de
 * continuer quand l'application est rangée ou l'écran éteint. Il s'arrête dès qu'il n'y a plus rien à faire.
 */
public class DownloadService extends Service {
    private static final String CHANNEL = "nova-downloads";
    private static final int ID = 2;
    private static boolean running;

    /** Démarre, met à jour ou arrête le service selon l'état des téléchargements. */
    static void update(Context ctx, NovaDownloads d) {
        boolean busy = d.busy();
        try {
            if (busy && !running) ContextCompat.startForegroundService(ctx, new Intent(ctx, DownloadService.class));
            else if (busy) {
                NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) nm.notify(ID, build(ctx, d));
            } else if (running) ctx.stopService(new Intent(ctx, DownloadService.class));
        } catch (Exception ignored) {
            // service refusé par le système (application en arrière-plan) : le téléchargement continue tant qu'il peut
        }
    }

    private static Notification build(Context ctx, NovaDownloads d) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && nm != null) {
            nm.createNotificationChannel(new NotificationChannel(CHANNEL, ctx.getString(R.string.download_channel), NotificationManager.IMPORTANCE_LOW));
        }
        NovaDownloads.Item x = d.running();
        int pct = x != null && x.size > 0 ? (int) Math.min(100, x.done * 100 / x.size) : 0;
        Intent open = new Intent(ctx, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(ctx, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL)
                .setSmallIcon(android.R.drawable.stat_sys_download)
                .setContentTitle(ctx.getString(R.string.download_title))
                .setContentText(x != null ? (x.subtitle != null ? x.title + " · " + x.subtitle : x.title) : "Coco IPTV")
                .setContentIntent(tap)
                .setOnlyAlertOnce(true)
                .setOngoing(true);
        if (x != null) b.setProgress(100, pct, x.size <= 0);
        return b.build();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        running = true;
        NovaDownloads d = NovaDownloads.get(this);
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(ID, build(this, d), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            else startForeground(ID, build(this, d));
        } catch (Exception e) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!d.busy()) stopSelf();
        return START_NOT_STICKY;
    }

    /** Android 15 : temps maximal atteint pour ce type de service ; le téléchargement attend la prochaine ouverture. */
    @Override
    public void onTimeout(int startId, int fgsType) {
        NovaDownloads d = NovaDownloads.get(this);
        NovaDownloads.Item x = d.running();
        if (x != null) d.pause(x.id);
        stopSelf();
    }

    @Override
    public void onDestroy() {
        running = false;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
