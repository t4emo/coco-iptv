package io.github.t4emo.novaiptv;

import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;

import com.getcapacitor.Bridge;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URL;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Demandes au serveur IPTV (catalogue, fiches, programme TV). Capacitor suivrait les redirections tout seul, même vers
 * la box Internet ou un autre appareil de la maison : ici, chacune est vérifiée avant d'être suivie, comme sur PC
 * (netguard.cjs). Le serveur IPTV du profil reste joignable, même installé à la maison. La réponse est transmise au
 * fur et à mesure, sans tout garder en mémoire (gros catalogues sur une box).
 */
final class NovaHttpGuard {
    private static final int MAX_HOPS = 5;

    private NovaHttpGuard() { }

    /** Une demande de l'interface (jamais une page) au serveur IPTV, passée par le relais de Capacitor ? */
    static boolean handles(WebResourceRequest request) {
        Uri u = request.getUrl();
        if (u == null || u.getPath() == null || !u.getPath().startsWith(Bridge.CAPACITOR_HTTP_INTERCEPTOR_START)) return false;
        if (request.isForMainFrame() || !"GET".equalsIgnoreCase(request.getMethod()) || request.getRequestHeaders() == null) return false;
        for (String h : request.getRequestHeaders().keySet()) if ("Upgrade-Insecure-Requests".equalsIgnoreCase(h)) return false;
        String target = u.getQueryParameter(Bridge.CAPACITOR_HTTP_INTERCEPTOR_URL_PARAM);
        return target != null && "/player_api.php".equals(Uri.parse(target).getPath());
    }

    static WebResourceResponse respond(WebResourceRequest request) {
        try {
            Map<String, String> headers = new LinkedHashMap<>();
            String agent = null;
            for (Map.Entry<String, String> h : request.getRequestHeaders().entrySet()) {
                // Android retire le « User-Agent » choisi par l'interface : Capacitor le passe sous cet autre nom
                if ("x-cap-user-agent".equalsIgnoreCase(h.getKey())) agent = h.getValue();
                else headers.put(h.getKey(), h.getValue());
            }
            if (agent != null) headers.put("User-Agent", agent);
            HttpURLConnection c = open(request.getUrl().getQueryParameter(Bridge.CAPACITOR_HTTP_INTERCEPTOR_URL_PARAM), headers);
            if (c == null) return refused();
            int status = c.getResponseCode();
            InputStream body = c.getErrorStream();
            if (body == null) body = status >= 400 ? new ByteArrayInputStream(new byte[0]) : c.getInputStream();
            Map<String, String> out = new LinkedHashMap<>();
            for (Map.Entry<String, List<String>> h : c.getHeaderFields().entrySet()) {
                if (h.getKey() != null && !"Content-Type".equalsIgnoreCase(h.getKey())) out.put(h.getKey(), android.text.TextUtils.join(", ", h.getValue()));
            }
            // seulement une donnée pour l'interface, jamais une page
            out.put("Content-Security-Policy", "sandbox; frame-ancestors 'none'");
            return new WebResourceResponse("application/json", "UTF-8", status, reason(c), out, body);
        } catch (Exception e) {
            return null; // serveur injoignable : l'interface le voit comme une panne du réseau, comme avant
        }
    }

    private static String reason(HttpURLConnection c) throws IOException {
        String s = c.getResponseMessage();
        return s == null || s.trim().isEmpty() ? "Unknown" : s;
    }

    private static WebResourceResponse refused() {
        return new WebResourceResponse("application/json", "UTF-8", 502, "Bad Gateway", Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    /** Ouvre l'adresse en suivant les redirections une à une ; null si l'une mène au réseau local, ou s'il y en a trop. */
    static HttpURLConnection open(String start, Map<String, String> headers) throws IOException {
        URL u = new URL(start);
        String home = u.getHost();
        for (int hop = 0; hop < MAX_HOPS; hop++) {
            String scheme = u.getProtocol().toLowerCase(Locale.ROOT);
            if (!scheme.equals("http") && !scheme.equals("https")) return null;
            if (!u.getHost().equalsIgnoreCase(home)) {
                if (NovaDownloads.localName(u.getHost())) return null;
                for (InetAddress a : InetAddress.getAllByName(u.getHost())) if (NovaDownloads.isLocal(a)) return null;
            }
            HttpURLConnection c = (HttpURLConnection) u.openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(20000);
            c.setReadTimeout(60000);
            for (Map.Entry<String, String> h : headers.entrySet()) c.setRequestProperty(h.getKey(), h.getValue());
            int status = c.getResponseCode();
            String to = status >= 300 && status < 400 ? c.getHeaderField("Location") : null;
            if (status < 300 || status >= 400) return c;
            c.disconnect();
            if (to == null) return null;
            u = new URL(u, to);
        }
        return null;
    }
}
