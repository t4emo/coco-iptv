package io.github.t4emo.novaiptv;

import android.app.Activity;
import android.app.Application;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.KeyEvent;

import androidx.activity.ComponentActivity;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Collections;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * Télécommande sur le téléphone (box TV seulement). La box sert elle-même une petite page sur le Wi-Fi de la maison :
 * on scanne le QR code affiché dans les Réglages, la page s'ouvre dans le navigateur du téléphone (rien à installer),
 * et chaque bouton envoie la touche correspondante à la box, comme sa télécommande. Le texte tapé sur le téléphone
 * (recherche, identifiants) arrive directement dans le champ choisi.
 *
 * Rien ne passe par Internet. Chaque demande doit porter le code secret du QR code et venir du réseau local.
 * Le serveur ne tourne que pendant que Coco IPTV est à l'écran (menu ou lecteur) et s'arrête quand on la quitte.
 */
@CapacitorPlugin(name = "NovaRemote")
public class NovaRemotePlugin extends Plugin {
    private static final int PORT = 8765;
    private static final String PREFS = "nova_remote";

    private SharedPreferences prefs;
    private volatile ServerSocket server;
    private volatile String token;
    private volatile int port = PORT;
    // activité de Coco IPTV au premier plan (menu ou lecteur vidéo) : c'est elle qui reçoit les touches
    private volatile Activity front;
    private int started;
    private Application.ActivityLifecycleCallbacks lifecycle;
    // au plus 4 demandes traitées à la fois : des connexions lentes ou très nombreuses ne peuvent pas épuiser la box
    private final java.util.concurrent.ExecutorService clients = java.util.concurrent.Executors.newFixedThreadPool(4);

    @Override
    public void load() {
        prefs = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        front = getActivity();
        // load() arrive pendant le onCreate du menu, avant son onStart : le compteur part de zéro (sinon le serveur
        // restait ouvert après avoir quitté Coco IPTV)
        started = 0;
        lifecycle = new Application.ActivityLifecycleCallbacks() {
            @Override public void onActivityStarted(Activity a) {
                // Coco IPTV revient à l'écran : la télécommande se rallume si elle a été activée
                if (started++ == 0 && prefs.getBoolean("enabled", false)) startServer();
            }
            @Override public void onActivityStopped(Activity a) {
                // Coco IPTV quitte l'écran (touche Accueil…) : plus de serveur
                if (--started <= 0) { started = 0; stopServer(); }
            }
            @Override public void onActivityResumed(Activity a) { front = a; }
            @Override public void onActivityPaused(Activity a) {}
            @Override public void onActivityCreated(Activity a, Bundle b) {}
            @Override public void onActivitySaveInstanceState(Activity a, Bundle b) {}
            @Override public void onActivityDestroyed(Activity a) { if (front == a) front = null; }
        };
        getActivity().getApplication().registerActivityLifecycleCallbacks(lifecycle);
        if (prefs.getBoolean("enabled", false)) startServer();
    }

    /** Active la télécommande (gardée pour les prochains lancements) et donne l'adresse à mettre dans le QR code. */
    @PluginMethod
    public void start(PluginCall call) {
        // seulement sur une box TV : sur un téléphone ou une tablette, on a l'écran tactile
        if (!getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_LEANBACK)) { call.reject("tv-only"); return; }
        prefs.edit().putBoolean("enabled", true).apply();
        new Thread(() -> {
            startServer();
            String ip = localIp();
            if (server == null || ip == null) { call.reject(ip == null ? "no-network" : "no-server"); return; }
            JSObject r = new JSObject();
            r.put("url", "http://" + ip + ":" + port + "/?k=" + token);
            call.resolve(r);
        }).start();
    }

    /** Télécommande activée ? (et son adresse, si le serveur tourne) : pour choisir le clavier à afficher. */
    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        boolean on = prefs.getBoolean("enabled", false);
        r.put("enabled", on);
        if (on && server != null) {
            new Thread(() -> {
                String ip = localIp();
                if (ip != null && token != null) r.put("url", "http://" + ip + ":" + port + "/?k=" + token);
                call.resolve(r);
            }).start();
            return;
        }
        call.resolve(r);
    }

    /** Désactive la télécommande ; le code secret change (l'ancien QR code ne marche plus). */
    @PluginMethod
    public void stop(PluginCall call) {
        prefs.edit().putBoolean("enabled", false).remove("token").apply();
        token = null;
        stopServer();
        call.resolve();
    }

    /** Interface recréée (moteur web redémarré) : l'ancien plugin s'efface, son port est libéré pour le nouveau. */
    @Override
    protected void handleOnDestroy() {
        if (lifecycle != null) getActivity().getApplication().unregisterActivityLifecycleCallbacks(lifecycle);
        lifecycle = null;
        stopServer();
        clients.shutdownNow();
        super.handleOnDestroy();
    }

    private synchronized void startServer() {
        if (server != null) return;
        token = prefs.getString("token", null);
        if (token == null) {
            byte[] b = new byte[12];
            new SecureRandom().nextBytes(b);
            StringBuilder s = new StringBuilder();
            for (byte x : b) s.append(String.format(Locale.ROOT, "%02x", x));
            token = s.toString();
            prefs.edit().putString("token", token).apply();
        }
        // même port que la dernière fois si possible : la page restée ouverte sur le téléphone remarche aussitôt
        for (int p = PORT; p < PORT + 10 && server == null; p++) {
            try {
                ServerSocket s = new ServerSocket();
                s.setReuseAddress(true);
                s.bind(new InetSocketAddress(p));
                server = s;
                port = p;
            } catch (Exception ignored) { }
        }
        final ServerSocket s = server;
        if (s == null) return;
        Thread t = new Thread(() -> {
            while (!s.isClosed()) {
                try {
                    Socket c = s.accept();
                    // jamais depuis Internet : refusé avant de lire quoi que ce soit
                    InetAddress from = c.getInetAddress();
                    if (!(from.isSiteLocalAddress() || from.isLinkLocalAddress() || from.isLoopbackAddress())) { c.close(); continue; }
                    clients.execute(() -> serve(c));
                } catch (Throwable e) {
                    break;
                }
            }
            // arrêt imprévu : la télécommande pourra être relancée (Réglages, ou retour sur Coco IPTV)
            synchronized (NovaRemotePlugin.this) { if (server == s) server = null; }
            try { s.close(); } catch (Exception ignored) { }
        }, "nova-remote");
        t.setDaemon(true);
        t.start();
    }

    private synchronized void stopServer() {
        try { if (server != null) server.close(); } catch (Exception ignored) { }
        server = null;
    }

    /** Adresse de la box sur le réseau de la maison (Wi-Fi ou câble), celle que le téléphone doit appeler. */
    private String localIp() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            LinkProperties lp = cm.getLinkProperties(cm.getActiveNetwork());
            if (lp != null) {
                for (LinkAddress a : lp.getLinkAddresses()) {
                    InetAddress ip = a.getAddress();
                    if (ip instanceof Inet4Address && ip.isSiteLocalAddress()) return ip.getHostAddress();
                }
            }
        } catch (Exception ignored) { }
        try {
            for (NetworkInterface n : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!n.isUp() || n.isLoopback()) continue;
                for (InetAddress ip : Collections.list(n.getInetAddresses())) {
                    if (ip instanceof Inet4Address && ip.isSiteLocalAddress()) return ip.getHostAddress();
                }
            }
        } catch (Exception ignored) { }
        return null;
    }

    // ------------------------------------------------------------------ petit serveur web

    private void serve(Socket c) {
        try (Socket sock = c) {
            sock.setSoTimeout(3000);
            InetAddress from = sock.getInetAddress();
            // seulement depuis la maison : jamais depuis Internet
            boolean local = from.isSiteLocalAddress() || from.isLinkLocalAddress() || from.isLoopbackAddress();
            InputStream in = new java.io.BufferedInputStream(sock.getInputStream());
            String head = readHead(in);
            if (head == null) return;
            String[] first = head.split("\r\n", 2)[0].split(" ");
            if (first.length < 2) return;
            String method = first[0];
            String target = first[1];
            int q = target.indexOf('?');
            String path = q < 0 ? target : target.substring(0, q);
            Map<String, String> query = parseQuery(q < 0 ? "" : target.substring(q + 1));
            String expected = token;
            String given = query.get("k");
            if (!local || expected == null || given == null
                    || !java.security.MessageDigest.isEqual(expected.getBytes(StandardCharsets.UTF_8), given.getBytes(StandardCharsets.UTF_8))) {
                reply(sock, 403, "text/plain", "Code invalide, scanne à nouveau le QR code / Invalid code, scan the QR code again".getBytes(StandardCharsets.UTF_8));
                return;
            }
            switch (path) {
                case "/":
                    reply(sock, 200, "text/html; charset=utf-8", page());
                    break;
                case "/key":
                    reply(sock, key(query.get("c")) ? 204 : 400, "text/plain", new byte[0]);
                    break;
                case "/nav": {
                    // onglets de la page du téléphone : Accueil, Films, Séries, TV, Recherche
                    String to = query.get("to");
                    boolean ok = to != null && java.util.Arrays.asList("home", "movies", "series", "live", "search").contains(to);
                    // pendant une vidéo, l'écran derrière le lecteur ne change pas (rien ne se verrait)
                    if (ok && !(front instanceof PlayerActivity)) {
                        JSObject d = new JSObject();
                        d.put("to", to);
                        notifyListeners("nav", d);
                    }
                    reply(sock, ok ? 204 : 400, "text/plain", new byte[0]);
                    break;
                }
                case "/text":
                    int len = 0;
                    for (String line : head.split("\r\n")) {
                        if (line.toLowerCase(Locale.ROOT).startsWith("content-length:")) len = Integer.parseInt(line.substring(15).trim());
                    }
                    if (!"POST".equals(method) || len > 2000) { reply(sock, 400, "text/plain", new byte[0]); break; }
                    byte[] body = new byte[len];
                    int off = 0;
                    while (off < len) { int n = in.read(body, off, len - off); if (n < 0) break; off += n; }
                    JSObject data = new JSObject();
                    data.put("text", new String(body, 0, off, StandardCharsets.UTF_8));
                    notifyListeners("text", data);
                    reply(sock, 204, "text/plain", new byte[0]);
                    break;
                default:
                    reply(sock, 404, "text/plain", new byte[0]);
            }
        } catch (Exception ignored) { }
    }

    /** Touche de la télécommande envoyée à l'écran de Coco IPTV au premier plan (menu ou lecteur). */
    private boolean key(String name) {
        Integer code = KEYS.get(name);
        Activity a = front;
        if (code == null || a == null) return false;
        if (code == KeyEvent.KEYCODE_BACK && a instanceof ComponentActivity && !(a instanceof PlayerActivity)) {
            // menu de Coco IPTV : Retour comme sur la télécommande (écran précédent, ou fermeture du clavier à l'écran)
            a.runOnUiThread(() -> ((ComponentActivity) a).getOnBackPressedDispatcher().onBackPressed());
            return true;
        }
        a.runOnUiThread(() -> {
            // lecteur : sa fenêtre audio / sous-titres est une fenêtre à part, que les touches simulées n'atteignent pas
            if (a instanceof PlayerActivity && ((PlayerActivity) a).remoteKey(code)) return;
            long now = SystemClock.uptimeMillis();
            boolean used = a.dispatchKeyEvent(new KeyEvent(now, now, KeyEvent.ACTION_DOWN, code, 0));
            a.dispatchKeyEvent(new KeyEvent(now, now, KeyEvent.ACTION_UP, code, 0));
            // Android ne déplace la sélection que pour les vraies touches : le lecteur le fait lui-même ici
            if (!used && a instanceof PlayerActivity) ((PlayerActivity) a).remoteMoveFocus(code);
        });
        return true;
    }

    private static final Map<String, Integer> KEYS = new HashMap<>();
    static {
        KEYS.put("up", KeyEvent.KEYCODE_DPAD_UP);
        KEYS.put("down", KeyEvent.KEYCODE_DPAD_DOWN);
        KEYS.put("left", KeyEvent.KEYCODE_DPAD_LEFT);
        KEYS.put("right", KeyEvent.KEYCODE_DPAD_RIGHT);
        KEYS.put("ok", KeyEvent.KEYCODE_DPAD_CENTER);
        KEYS.put("back", KeyEvent.KEYCODE_BACK);
        KEYS.put("play", KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE);
        KEYS.put("rew", KeyEvent.KEYCODE_MEDIA_REWIND);
        KEYS.put("ff", KeyEvent.KEYCODE_MEDIA_FAST_FORWARD);
        KEYS.put("pageup", KeyEvent.KEYCODE_PAGE_UP);
        KEYS.put("pagedown", KeyEvent.KEYCODE_PAGE_DOWN);
        KEYS.put("del", KeyEvent.KEYCODE_DEL);
        // bouton « Audio et sous-titres » du téléphone (touche « sous-titres » des télécommandes)
        KEYS.put("subs", KeyEvent.KEYCODE_CAPTIONS);
    }

    private byte[] cachedPage;

    private byte[] page() throws Exception {
        if (cachedPage == null) {
            try (InputStream r = getContext().getResources().openRawResource(R.raw.nova_remote)) {
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] b = new byte[8192];
                int n;
                while ((n = r.read(b)) > 0) buf.write(b, 0, n);
                cachedPage = buf.toByteArray();
            }
        }
        return cachedPage;
    }

    private static String readHead(InputStream in) throws Exception {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        int prev3 = 0, prev2 = 0, prev1 = 0, b;
        // une demande qui arrive octet par octet n'occupe pas la box plus de 5 s
        long deadline = SystemClock.uptimeMillis() + 5000;
        while ((b = in.read()) >= 0) {
            if (SystemClock.uptimeMillis() > deadline) return null;
            buf.write(b);
            if (prev3 == '\r' && prev2 == '\n' && prev1 == '\r' && b == '\n') return buf.toString("ISO-8859-1");
            if (buf.size() > 8192) return null;
            prev3 = prev2; prev2 = prev1; prev1 = b;
        }
        return null;
    }

    private static Map<String, String> parseQuery(String q) {
        Map<String, String> m = new HashMap<>();
        for (String part : q.split("&")) {
            int i = part.indexOf('=');
            if (i <= 0) continue;
            try { m.put(part.substring(0, i), URLDecoder.decode(part.substring(i + 1), "UTF-8")); } catch (Exception ignored) { }
        }
        return m;
    }

    private static void reply(Socket s, int status, String type, byte[] body) throws Exception {
        String reason = status == 200 ? "OK" : status == 204 ? "No Content" : status == 403 ? "Forbidden" : status == 404 ? "Not Found" : "Bad Request";
        String head = "HTTP/1.1 " + status + " " + reason + "\r\n"
            + "Content-Type: " + type + "\r\n"
            + "Content-Length: " + body.length + "\r\n"
            + "Cache-Control: no-store\r\n"
            + "X-Content-Type-Options: nosniff\r\n"
            + "Referrer-Policy: no-referrer\r\n"
            + "Content-Security-Policy: default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'\r\n"
            + "Connection: close\r\n\r\n";
        OutputStream out = s.getOutputStream();
        out.write(head.getBytes(StandardCharsets.ISO_8859_1));
        out.write(body);
        out.flush();
    }
}
