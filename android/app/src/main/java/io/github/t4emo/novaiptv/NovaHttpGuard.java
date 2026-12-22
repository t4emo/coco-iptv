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
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Demandes de l'interface qui passent par le relais de Capacitor : serveur IPTV (catalogue, fiches, programme TV),
 * affiches et TMDB. Capacitor suivrait les redirections tout seul, même vers
 * la box Internet ou un autre appareil de la maison : ici, chacune est vérifiée avant d'être suivie, comme sur PC
 * (netguard.cjs). Le serveur IPTV du profil reste joignable, même installé à la maison. La réponse est transmise au
 * fur et à mesure, sans tout garder en mémoire (gros catalogues sur une box).
 */
final class NovaHttpGuard {
    private static final int MAX_HOPS = 5;
    /** serveurs IPTV des profils utilisés depuis l'ouverture : leurs affiches peuvent être à la maison, comme eux */
    private static final Set<String> SERVERS = ConcurrentHashMap.newKeySet();

    private NovaHttpGuard() { }

    /** Une demande de l'interface (jamais une page), passée par le relais de Capacitor ? */
    static boolean handles(WebResourceRequest request) {
        Uri u = request.getUrl();
        if (u == null || u.getPath() == null || !u.getPath().startsWith(Bridge.CAPACITOR_HTTP_INTERCEPTOR_START)) return false;
        if (request.isForMainFrame() || !"GET".equalsIgnoreCase(request.getMethod()) || request.getRequestHeaders() == null) return false;
        for (String h : request.getRequestHeaders().keySet()) if ("Upgrade-Insecure-Requests".equalsIgnoreCase(h)) return false;
        String target = u.getQueryParameter(Bridge.CAPACITOR_HTTP_INTERCEPTOR_URL_PARAM);
        return target != null && target.toLowerCase(Locale.ROOT).matches("^https?://.*");
    }

    /**
     * La première adresse est-elle déjà permise ? Oui pour le serveur IPTV (adresse du profil, que seule l'interface
     * construit), et pour une adresse IP ou un nom local écrits tels quels : l'interface les a déjà vérifiés
     * (img() dans api.ts). Un nom ordinaire, lui, peut cacher une adresse de la maison : à vérifier.
     */
    static boolean trusted(URL u) {
        String host = u.getHost().toLowerCase(Locale.ROOT);
        if ("/player_api.php".equals(u.getPath())) { SERVERS.add(host); return true; }
        return SERVERS.contains(host) || host.matches("^[0-9.]+$") || host.contains(":") || NovaDownloads.localName(host);
    }

    private static boolean resolvesLocal(String host) throws IOException {
        if (NovaDownloads.localName(host)) return true;
        for (InetAddress a : InetAddress.getAllByName(host)) if (NovaDownloads.isLocal(a)) return true;
        return false;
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
            String target = request.getUrl().getQueryParameter(Bridge.CAPACITOR_HTTP_INTERCEPTOR_URL_PARAM);
            HttpURLConnection c = open(target, headers, trusted(new URL(target)));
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
            String type = c.getContentType();
            String mime = type == null || type.trim().isEmpty() ? "application/octet-stream" : type.split(";")[0].trim();
            return new WebResourceResponse(mime, mime.startsWith("image/") ? null : "UTF-8", status, reason(c), out, body);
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
    static HttpURLConnection open(String start, Map<String, String> headers, boolean trusted) throws IOException {
        URL u = new URL(start);
        String home = u.getHost();
        if (!trusted && resolvesLocal(home)) return null;
        for (int hop = 0; hop < MAX_HOPS; hop++) {
            String scheme = u.getProtocol().toLowerCase(Locale.ROOT);
            if (!scheme.equals("http") && !scheme.equals("https")) return null;
            if (!u.getHost().equalsIgnoreCase(home) && resolvesLocal(u.getHost())) return null;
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
