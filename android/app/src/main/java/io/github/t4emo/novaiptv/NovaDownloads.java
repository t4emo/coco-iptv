package io.github.t4emo.novaiptv;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Téléchargements d'Android : films et épisodes gardés dans le stockage de l'application, pour les regarder
 * sans Internet. Mêmes règles que le PC (electron/downloads.cjs) et l'interface (src/lib/downloads.ts) :
 * - seulement des formats vidéo, nom de fichier choisi ici (type, identifiant vérifié, format) ;
 * - jamais de requête vers le réseau local, sauf le serveur IPTV du profil (adresse vérifiée à chaque redirection) ;
 * - seulement de la vidéo : type annoncé par le serveur, puis signature du début du fichier, vérifiée AVANT
 *   d'écrire quoi que ce soit ; le fichier n'est jamais ouvert autrement que par le lecteur vidéo (VLC) ;
 * - taille limitée, place libre vérifiée ; un seul téléchargement à la fois, en pause pendant une lecture.
 * Le lien (avec le mot de passe IPTV) reste en mémoire seulement : après un redémarrage, l'application le redonne.
 */
final class NovaDownloads {
    static final List<String> FORMATS = Arrays.asList("mp4", "mkv", "avi", "m4v", "mov", "ts", "webm", "mpg", "mpeg", "wmv", "flv");
    static final long MAX_BYTES = 20L * 1024 * 1024 * 1024;
    static final long MARGIN_BYTES = 500L * 1024 * 1024;
    static final int SIGNATURE_BYTES = 380;
    private static final int RETRIES = 5;
    private static final long RETRY_MS = 15000;
    private static final Pattern SAFE = Pattern.compile("^[A-Za-z0-9_-]{1,64}$");

    interface Listener { void changed(JSONArray items); }

    static final class Item {
        String id, accountId, kind, streamId, ext, title, subtitle, image, episodeTitle, state = "queued", error;
        Long seriesId; Integer season, episodeNum;
        long done, size, addedAt;
        /** nom du fichier, avec le profil (null : ancien nom, jusqu'à la version 1.3.8) */
        String file;
        /** lien du serveur : en mémoire seulement */
        transient String url;

        JSONObject toJson(boolean withState) {
            JSONObject o = new JSONObject();
            try {
                o.put("id", id); o.put("accountId", accountId); o.put("kind", kind); o.put("streamId", streamId); o.put("ext", ext);
                o.put("title", title);
                if (subtitle != null) o.put("subtitle", subtitle);
                if (image != null) o.put("image", image);
                if (seriesId != null) o.put("seriesId", seriesId);
                if (season != null) o.put("season", season);
                if (episodeNum != null) o.put("episodeNum", episodeNum);
                if (episodeTitle != null) o.put("episodeTitle", episodeTitle);
                o.put("state", state); o.put("done", done); o.put("size", size); o.put("addedAt", addedAt);
                if (file != null) o.put("file", file);
                if (error != null && "error".equals(state)) o.put("error", error);
            } catch (Exception ignored) { }
            return o;
        }
    }

    private static NovaDownloads instance;
    static synchronized NovaDownloads get(Context ctx) {
        if (instance == null) instance = new NovaDownloads(ctx.getApplicationContext());
        return instance;
    }

    private final Context ctx;
    private final File dir;
    private final File index;
    private final List<Item> items = new ArrayList<>();
    private final Map<String, Integer> tries = new HashMap<>();
    private final Handler main = new Handler(Looper.getMainLooper());
    private boolean held;
    private Item active;
    private volatile String stopReason;
    private volatile HttpURLConnection conn;
    private long lastEmit;
    Listener listener;

    private NovaDownloads(Context ctx) {
        this.ctx = ctx;
        File base = ctx.getExternalFilesDir(android.os.Environment.DIRECTORY_MOVIES);
        dir = new File(base != null ? base : new File(ctx.getFilesDir(), "Movies"), "Coco IPTV");
        index = new File(ctx.getFilesDir(), "downloads.json");
        load();
    }

    // ---------- règles (les mêmes que src/lib/downloads.ts) ----------

    private static String text(Object v, int max) {
        if (!(v instanceof String)) return null;
        String s = ((String) v).replaceAll("[\\u0000-\\u001f\\u007f]", " ").trim();
        if (s.isEmpty()) return null;
        return s.length() > max ? s.substring(0, max) : s;
    }

    private static Long num(JSONObject o, String key, long min, long max) {
        if (!o.has(key)) return null;
        double d = o.optDouble(key, Double.NaN);
        if (Double.isNaN(d) || Double.isInfinite(d)) return null;
        long n = (long) d;
        return n >= min && n <= max ? n : null;
    }

    /** Demande vérifiée et nettoyée, ou null si refusée (comme checkDownload). */
    static Item check(JSONObject r) {
        if (r == null) return null;
        String kind = r.optString("kind", "");
        if (!kind.equals("movie") && !kind.equals("episode")) return null;
        String accountId = r.optString("accountId", "");
        String streamId = r.optString("streamId", "");
        String ext = r.optString("ext", "").toLowerCase(Locale.ROOT);
        if (!SAFE.matcher(accountId).matches() || !SAFE.matcher(streamId).matches() || !FORMATS.contains(ext)) return null;
        Item x = new Item();
        x.kind = kind; x.accountId = accountId; x.streamId = streamId; x.ext = ext;
        x.id = accountId + ":" + kind + ":" + streamId;
        String title = text(r.opt("title"), 200);
        x.title = title != null ? title : streamId;
        x.subtitle = text(r.opt("subtitle"), 200);
        Object img = r.opt("image");
        if (img instanceof String && ((String) img).length() <= 2000 && ((String) img).toLowerCase(Locale.ROOT).matches("^https?://.*")) x.image = (String) img;
        if (kind.equals("episode")) {
            x.seriesId = num(r, "seriesId", 0, 1_000_000_000_000L);
            Long s = num(r, "season", 0, 9999); x.season = s == null ? null : s.intValue();
            Long e = num(r, "episodeNum", 0, 99999); x.episodeNum = e == null ? null : e.intValue();
            x.episodeTitle = text(r.opt("episodeTitle"), 200);
        }
        return x;
    }

    /** Le profil fait partie du nom : deux fournisseurs peuvent donner le même numéro à deux films différents. */
    static String newName(Item x) {
        return x.kind + "-" + x.streamId + "-" + x.accountId.substring(0, Math.min(8, x.accountId.length())) + "." + x.ext;
    }
    /** Les films téléchargés jusqu'à la version 1.3.8 gardent leur ancien nom. */
    static String fileName(Item x) { return x.file != null ? x.file : x.kind + "-" + x.streamId + "." + x.ext; }

    /** Le lien est-il bien celui de ce film ou de cet épisode, en http(s) ? */
    static boolean urlMatches(String url, Item x) {
        try {
            URI u = new URI(url);
            String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase(Locale.ROOT);
            String path = u.getRawPath() == null ? "" : u.getRawPath();
            String folder = x.kind.equals("movie") ? "/movie/" : "/series/";
            return (scheme.equals("http") || scheme.equals("https")) && u.getHost() != null
                    && path.startsWith(folder) && path.endsWith("/" + x.streamId + "." + x.ext) && u.getRawUserInfo() == null;
        } catch (Exception e) { return false; }
    }

    static boolean videoContentType(String type) {
        String t = type == null ? "" : type.toLowerCase(Locale.ROOT).split(";")[0].trim();
        if (t.isEmpty()) return true;
        return !(t.startsWith("text/") || t.contains("json") || t.contains("xml") || t.contains("html") || t.startsWith("image/"));
    }

    private static boolean at(byte[] b, int n, int i, int... v) {
        if (i + v.length > n) return false;
        for (int k = 0; k < v.length; k++) if ((b[i + k] & 0xff) != v[k]) return false;
        return true;
    }
    private static boolean ascii(byte[] b, int n, int i, String s) {
        byte[] v = s.getBytes(StandardCharsets.US_ASCII);
        if (i + v.length > n) return false;
        for (int k = 0; k < v.length; k++) if (b[i + k] != v[k]) return false;
        return true;
    }

    /** Bloc MP4 ou MOV : 4 octets de taille puis son nom. Un programme ou une page web y donne une taille impossible. */
    static boolean box(byte[] b, int n, String name, long min, long max) {
        long size = ((b[0] & 0xffL) << 24) | ((b[1] & 0xffL) << 16) | ((b[2] & 0xffL) << 8) | (b[3] & 0xffL);
        return ascii(b, n, 4, name) && size >= min && size <= max;
    }

    /** Le début du fichier est-il celui d'une vidéo ? (même liste que videoSignature) */
    static boolean videoSignature(byte[] b, int n) {
        if (n < 12) return false;
        return box(b, n, "ftyp", 8, 0xffffL)
                || at(b, n, 0, 0x1a, 0x45, 0xdf, 0xa3)
                || (ascii(b, n, 0, "RIFF") && ascii(b, n, 8, "AVI "))
                || (n >= 377 && (b[0] & 0xff) == 0x47 && (b[188] & 0xff) == 0x47 && (b[376] & 0xff) == 0x47)
                || at(b, n, 0, 0x00, 0x00, 0x01, 0xba)
                || at(b, n, 0, 0x46, 0x4c, 0x56, 0x01)
                || at(b, n, 0, 0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11)
                || box(b, n, "moov", 8, 0x1fffffffL) || box(b, n, "free", 8, 0x1fffffffL) || box(b, n, "wide", 8, 0xffffL)
                || box(b, n, "mdat", 8, 0x1fffffffL) || box(b, n, "mdat", 0, 1); // 0 : jusqu'à la fin ; 1 : taille écrite plus loin
    }

    static String spaceCheck(long size, long done, long free) {
        if (size > MAX_BYTES) return "size";
        if (size > 0 && free - (size - done) < MARGIN_BYTES) return "space";
        if (free < MARGIN_BYTES) return "space";
        return null;
    }

    /** Adresse du réseau local (box Internet, imprimante…) : jamais contactée. */
    static boolean isLocal(InetAddress a) {
        if (a.isAnyLocalAddress() || a.isLoopbackAddress() || a.isLinkLocalAddress() || a.isSiteLocalAddress() || a.isMulticastAddress()) return true;
        byte[] b = a.getAddress();
        if (a instanceof Inet4Address) {
            int x = b[0] & 0xff, y = b[1] & 0xff;
            return x == 0 || x >= 224 || (x == 100 && y >= 64 && y <= 127) || (x == 198 && (y == 18 || y == 19));
        }
        if (a instanceof Inet6Address) {
            int x = b[0] & 0xff;
            if ((x & 0xfe) == 0xfc) return true; // fc00::/7
            // adresse IPv4 cachée dans l'IPv6 (NAT64 64:ff9b::/96, 6to4 2002::/16)
            boolean nat64 = x == 0x00 && (b[1] & 0xff) == 0x64 && (b[2] & 0xff) == 0xff && (b[3] & 0xff) == 0x9b;
            if (nat64) return isLocalV4(b[12], b[13], b[14], b[15]);
            if (x == 0x20 && (b[1] & 0xff) == 0x02) return isLocalV4(b[2], b[3], b[4], b[5]);
        }
        return false;
    }
    private static boolean isLocalV4(byte a, byte b, byte c, byte d) {
        try { return isLocal(InetAddress.getByAddress(new byte[] { a, b, c, d })); } catch (Exception e) { return true; }
    }

    static boolean localName(String host) {
        String h = host.toLowerCase(Locale.ROOT).replaceAll("\\.$", "");
        return h.equals("localhost") || h.endsWith(".localhost") || h.endsWith(".local");
    }

    // ---------- liste ----------

    private void load() {
        try {
            if (!index.exists()) return;
            byte[] raw = new byte[(int) Math.min(index.length(), 8 * 1024 * 1024)];
            try (FileInputStream in = new FileInputStream(index)) { int n = in.read(raw); if (n < 0) return; }
            JSONArray a = new JSONArray(new String(raw, StandardCharsets.UTF_8).trim());
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.optJSONObject(i);
                Item x = check(o);
                if (x == null) continue;
                String st = o.optString("state", "");
                // le nom enregistré n'est repris que si c'est bien celui que Coco aurait choisi
                x.file = newName(x).equals(o.optString("file", "")) ? newName(x) : null;
                // au démarrage, rien ne repart tout seul : le lien n'est plus connu
                x.state = st.equals("done") || st.equals("error") ? st : "paused";
                x.error = x.state.equals("error") ? o.optString("error", "network") : null;
                x.done = Math.max(0, o.optLong("done", 0)); x.size = Math.max(0, o.optLong("size", 0)); x.addedAt = o.optLong("addedAt", 0);
                if (x.state.equals("done") && !new File(dir, fileName(x)).exists()) continue;
                items.add(x);
            }
        } catch (Exception ignored) { /* liste abîmée : on repart de zéro, les fichiers restent */ }
    }

    private void save() {
        JSONArray a = new JSONArray();
        for (Item x : items) a.put(x.toJson(true));
        try {
            File tmp = new File(index.getPath() + ".tmp");
            try (FileOutputStream out = new FileOutputStream(tmp)) { out.write(a.toString().getBytes(StandardCharsets.UTF_8)); }
            if (!tmp.renameTo(index)) { index.delete(); tmp.renameTo(index); }
        } catch (Exception ignored) { }
    }

    synchronized JSONArray list() {
        JSONArray a = new JSONArray();
        for (Item x : items) a.put(x.toJson(true));
        return a;
    }

    private void changed(boolean persist) {
        if (persist) save();
        lastEmit = System.currentTimeMillis();
        Listener l = listener;
        JSONArray a = list();
        if (l != null) main.post(() -> l.changed(a));
        DownloadService.update(ctx, this);
    }

    private Item find(String id) {
        for (Item x : items) if (x.id.equals(id)) return x;
        return null;
    }

    synchronized Item running() { return active; }
    synchronized boolean busy() {
        if (held) return false;
        for (Item x : items) if (x.state.equals("running") || (x.state.equals("queued") && x.url != null)) return true;
        return !tries.isEmpty();
    }

    // ---------- commandes de l'interface ----------

    synchronized void add(JSONArray reqs) {
        long now = System.currentTimeMillis();
        int n = reqs == null ? 0 : Math.min(500, reqs.length());
        for (int i = 0; i < n; i++) {
            JSONObject r = reqs.optJSONObject(i);
            Item x = check(r);
            if (x == null || find(x.id) != null) continue;
            String url = r.optString("url", "");
            if (!urlMatches(url, x)) continue;
            x.url = url; x.addedAt = now + i; x.file = newName(x);
            items.add(x);
        }
        changed(true);
        pump();
    }

    synchronized void pause(String id) {
        Item x = find(id);
        if (x == null) return;
        tries.remove(x.id);
        if (!x.state.equals("running") && !x.state.equals("queued")) return;
        // affiché tout de suite, même si la connexion met du temps à se couper
        boolean running = x.state.equals("running");
        x.state = "paused";
        changed(true);
        if (running) stop("pause");
    }

    synchronized void resume(String id, String url) {
        Item x = find(id);
        if (x == null || !(x.state.equals("paused") || x.state.equals("error"))) return;
        if (url != null && urlMatches(url, x)) x.url = url;
        if (x.url == null) return;
        tries.remove(x.id);
        x.state = "queued"; x.error = null;
        changed(true);
        pump();
    }

    synchronized void remove(String id) {
        Item x = find(id);
        if (x == null) return;
        tries.remove(x.id);
        items.remove(x);
        if (active == x) stop("remove");
        else deleteFiles(x);
        changed(true);
    }

    synchronized void hold(boolean on) {
        held = on;
        if (held && active != null) stop("hold");
        else if (!held) pump();
        DownloadService.update(ctx, this);
    }

    synchronized long used() {
        long n = 0;
        for (Item x : items) n += x.done;
        return n;
    }

    long free() {
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        return dir.getUsableSpace();
    }

    /** Fichier d'un film ou d'un épisode entièrement téléchargé, sinon null (lecteur : NovaPlayerPlugin). */
    synchronized File localFile(String id) {
        Item x = id == null ? null : find(id);
        if (x == null || !x.state.equals("done")) return null;
        File f = new File(dir, fileName(x));
        return f.isFile() ? f : null;
    }

    private void deleteFiles(Item x) {
        //noinspection ResultOfMethodCallIgnored
        new File(dir, fileName(x) + ".part").delete();
        //noinspection ResultOfMethodCallIgnored
        new File(dir, fileName(x)).delete();
    }

    private void stop(String reason) {
        stopReason = reason;
        HttpURLConnection c = conn;
        if (c != null) new Thread(c::disconnect).start(); // pas sur le fil principal (réseau)
    }

    private void pump() {
        if (held || active != null) return;
        Item next = null;
        for (Item x : items) if (x.state.equals("queued") && x.url != null && (next == null || x.addedAt < next.addedAt)) next = x;
        if (next == null) { DownloadService.update(ctx, this); return; }
        active = next;
        stopReason = null;
        next.state = "running"; next.error = null;
        changed(true);
        final Item job = next;
        Thread t = new Thread(() -> run(job), "nova-download");
        t.setPriority(Thread.MIN_PRIORITY);
        t.start();
    }

    // ---------- téléchargement (fil à part) ----------

    /** discard : ce qui est déjà sur le disque est à jeter (pas une vidéo, trop gros) ; sinon c'est gardé pour reprendre */
    private static final class Stop extends Exception {
        final String code; final boolean discard;
        Stop(String c) { this(c, false); }
        Stop(String c, boolean d) { super(c); code = c; discard = d; }
    }

    /** Erreur du stockage (plein ou inaccessible), à ne pas confondre avec une connexion perdue. */
    private Stop diskStop() { return new Stop(free() < 16L * 1024 * 1024 ? "space" : "disk"); }
    private OutputStream openPart(File part, boolean append) throws Stop {
        try { return new FileOutputStream(part, append); } catch (IOException e) { throw diskStop(); }
    }
    private void write(OutputStream out, byte[] b, int n) throws Stop {
        try { out.write(b, 0, n); } catch (IOException e) { throw diskStop(); }
    }

    /** Début du morceau envoyé (« bytes 400-999/1000 » : 400), ou -1 si le serveur ne le dit pas. */
    static long rangeStart(String v) {
        java.util.regex.Matcher m = Pattern.compile("^bytes (\\d{1,18})-.*", Pattern.CASE_INSENSITIVE).matcher(v == null ? "" : v.trim());
        return m.matches() ? Long.parseLong(m.group(1)) : -1;
    }

    private void run(Item x) {
        File part = new File(dir, fileName(x) + ".part");
        String code = null;
        boolean discard = false;
        try {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
            long done = part.isFile() ? part.length() : 0;
            byte[] head = new byte[SIGNATURE_BYTES];
            int headLen = 0;
            boolean checked = false;
            // reprise : le début déjà reçu doit lui aussi être celui d'une vidéo
            if (done > 0) {
                try (FileInputStream in = new FileInputStream(part)) { headLen = Math.max(0, in.read(head)); }
                if (done >= SIGNATURE_BYTES) {
                    if (!videoSignature(head, headLen)) throw new Stop("server", true);
                    checked = true;
                }
            }
            HttpURLConnection c = open(x.url, done);
            int status = c.getResponseCode();
            if (status == 416) { part.delete(); throw new Stop("network"); }
            // refus souvent passager (compte déjà utilisé sur la télé…) : ce qui est déjà reçu est gardé
            if (status != 200 && status != 206) throw new Stop(status >= 500 || status == 429 ? "network" : "refused");
            if (!videoContentType(c.getContentType())) throw new Stop("server");
            long from = status == 206 ? rangeStart(c.getHeaderField("Content-Range")) : 0;
            // le serveur ne sait pas reprendre : il recommence au début, nous aussi
            if (from == 0 && done > 0) { done = 0; headLen = 0; checked = false; }
            long len = c.getContentLengthLong();
            long size = len > 0 ? done + len : 0;
            // autre endroit que demandé, ou film remplacé depuis (autre taille) : coller les deux morceaux donnerait un film abîmé
            if (done > 0 && ((from >= 0 && from != done) || (x.size > 0 && size > 0 && size != x.size))) { part.delete(); throw new Stop("network"); }
            String err = spaceCheck(size, done, free());
            if (err != null) throw new Stop(err);
            synchronized (this) { x.done = done; x.size = size; }
            changed(false);
            List<byte[]> pending = new ArrayList<>();
            // fichier ouvert seulement une fois la vidéo reconnue : sinon, rien n'est créé sur le disque
            final boolean append = done > 0;
            OutputStream out = null;
            try (InputStream in = c.getInputStream()) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) {
                    if (stopReason != null) throw new IOException("stop");
                    done += n;
                    if (done > MAX_BYTES || (size > 0 && done > size)) throw new Stop("size", true);
                    // vérifié avant d'écrire : ce qui n'est pas une vidéo n'arrive jamais dans le dossier
                    if (!checked) {
                        int take = Math.min(n, SIGNATURE_BYTES - headLen);
                        if (take > 0) { System.arraycopy(buf, 0, head, headLen, take); headLen += take; }
                        pending.add(Arrays.copyOf(buf, n));
                        if (headLen < SIGNATURE_BYTES) continue;
                        if (!videoSignature(head, headLen)) throw new Stop("server");
                        checked = true;
                        out = openPart(part, append);
                        for (byte[] p : pending) write(out, p, p.length);
                        pending.clear();
                    } else {
                        if (out == null) out = openPart(part, append);
                        write(out, buf, n);
                    }
                    synchronized (this) { x.done = done; }
                    if (System.currentTimeMillis() - lastEmit >= 1000) changed(false);
                }
                if (stopReason != null) throw new IOException("stop");
                if (!checked) {
                    if (!videoSignature(head, headLen)) throw new Stop("server");
                    out = openPart(part, append);
                    for (byte[] p : pending) write(out, p, p.length);
                }
                if (out == null) out = openPart(part, append); // fichier vide déjà vérifié
            } finally {
                if (out != null) try { out.close(); } catch (IOException ignored) { }
            }
            if (size > 0 && done < size) throw new Stop("network");
            File dest = new File(dir, fileName(x));
            if (!part.renameTo(dest)) throw new Stop("disk");
            synchronized (this) { x.done = done; x.size = done; x.state = "done"; tries.remove(x.id); }
        } catch (Stop s) {
            code = s.code;
            discard = s.discard;
        } catch (Exception e) {
            code = "network";
        } finally {
            HttpURLConnection c = conn;
            conn = null;
            if (c != null) try { c.disconnect(); } catch (Exception ignored) { }
            finish(x, code, part, discard);
        }
    }

    private synchronized void finish(Item x, String code, File part, boolean discard) {
        String reason = stopReason;
        stopReason = null;
        if (active == x) active = null;
        boolean kept = items.contains(x);
        if (!kept) deleteFiles(x); // supprimé pendant le téléchargement
        else if (code == null) { /* terminé */ }
        else if ("pause".equals(reason)) { if (x.state.equals("running")) x.state = "paused"; } // reprise demandée entre-temps : gardée
        else if ("hold".equals(reason)) { if (x.state.equals("running")) x.state = "queued"; } // en pause juste avant la lecture : la pause est gardée
        else if (code.equals("network") && (tries.containsKey(x.id) ? tries.get(x.id) : 0) < RETRIES) {
            int n = tries.containsKey(x.id) ? tries.get(x.id) : 0;
            tries.put(x.id, n + 1);
            x.state = "paused";
            main.postDelayed(() -> {
                synchronized (NovaDownloads.this) {
                    if (x.state.equals("paused") && tries.containsKey(x.id) && items.contains(x)) { x.state = "queued"; changed(true); pump(); }
                }
            }, RETRY_MS);
        } else {
            tries.remove(x.id);
            // ce n'est pas une vidéo, ou elle est trop grosse : rien n'est gardé
            if (discard) { part.delete(); x.done = 0; }
            x.state = "error"; x.error = code;
        }
        if (kept) changed(true);
        pump();
    }

    /** Ouvre le lien en suivant les redirections une à une : jamais vers le réseau local (sauf le serveur IPTV, nom et port). */
    private HttpURLConnection open(String start, long from) throws Exception {
        String home = NovaHttpGuard.key(new URL(start));
        String url = start;
        for (int hop = 0; hop < 5; hop++) {
            URL u = new URL(url);
            String scheme = u.getProtocol().toLowerCase(Locale.ROOT);
            if (!scheme.equals("http") && !scheme.equals("https")) throw new Stop("server");
            String host = u.getHost();
            if (!NovaHttpGuard.key(u).equals(home)) {
                if (localName(host)) throw new Stop("server");
                for (InetAddress a : InetAddress.getAllByName(host)) if (isLocal(a)) throw new Stop("server");
            }
            HttpURLConnection c = (HttpURLConnection) u.openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(20000);
            c.setReadTimeout(60000); // plus rien reçu pendant une minute : connexion perdue
            c.setRequestProperty("User-Agent", "Coco IPTV");
            if (from > 0) c.setRequestProperty("Range", "bytes=" + from + "-");
            conn = c;
            if (stopReason != null) throw new IOException("stop");
            int status = c.getResponseCode();
            if (status < 300 || status >= 400) return c;
            String loc = c.getHeaderField("Location");
            c.disconnect();
            if (loc == null) throw new Stop("server");
            url = new URL(u, loc).toString();
        }
        throw new Stop("server"); // trop de redirections
    }
}
