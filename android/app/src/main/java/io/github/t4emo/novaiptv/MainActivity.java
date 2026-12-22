package io.github.t4emo.novaiptv;

import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.ViewGroup;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import com.getcapacitor.CapConfig;
import com.getcapacitor.WebViewListener;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import org.json.JSONObject;

/** Activité principale : celle de Capacitor, avec les plugins de Coco IPTV (lecteur VLC, coffre chiffré). */
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NovaPlayerPlugin.class);
        registerPlugin(NovaKeychainPlugin.class);
        registerPlugin(NovaRemotePlugin.class);
        registerPlugin(NovaDownloadsPlugin.class);
        // box Android TV : l'interface le sait dès son démarrage (« NovaTV » ajouté à l'identité du navigateur),
        // même quand la télécommande a aussi une fonction souris (comme celle des box Formuler)
        if (getPackageManager().hasSystemFeature(PackageManager.FEATURE_LEANBACK)) config = tvConfig();
        super.onCreate(savedInstanceState);
        // box TV : l'interface choisit elle-même sa largeur (balise viewport, voir main.tsx), plus compacte
        // qu'à la taille de l'écran : plus d'affiches visibles, moins d'appuis sur la télécommande
        if (getPackageManager().hasSystemFeature(PackageManager.FEATURE_LEANBACK) && bridge != null && bridge.getWebView() != null) {
            bridge.getWebView().getSettings().setUseWideViewPort(true);
            bridge.getWebView().getSettings().setLoadWithOverviewMode(true);
        }
        // moteur web arrêté par le système (mémoire de la box saturée…) : l'application redémarre toute seule
        // au lieu de se fermer d'un coup (le catalogue est gardé, le redémarrage est rapide)
        // demandes au serveur IPTV et affiches : redirections contrôlées, jamais vers le réseau local (voir NovaHttpGuard)
        bridge.setWebViewClient(new BridgeWebViewClient(bridge) {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return NovaHttpGuard.handles(request) ? NovaHttpGuard.respond(request) : super.shouldInterceptRequest(view, request);
            }
        });
        bridge.addWebViewListener(new WebViewListener() {
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (view.getParent() instanceof ViewGroup) ((ViewGroup) view.getParent()).removeView(view);
                view.destroy();
                // un film est à l'écran : il continue, l'application redémarre quand on le ferme
                if (PlayerActivity.current != null) { restartPending = true; return true; }
                restart();
                return true;
            }
        });
    }

    private boolean restartPending;

    private void restart() {
        Intent restart = new Intent(MainActivity.this, MainActivity.class);
        restart.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        startActivity(restart);
        finish();
    }

    /**
     * Touche OK de la télécommande (DPAD_CENTER) : envoyée à l'interface comme Entrée. Sur un champ de texte, la
     * WebView la garde sinon pour elle (ouverture du clavier d'Android) et le clavier de Coco IPTV ne s'ouvrait pas.
     */
    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        // bouton loupe de la télécommande : l'interface ouvre « Filtrer » (TV en direct) ou Rechercher (lib/state.tsx)
        if (e.getKeyCode() == KeyEvent.KEYCODE_SEARCH && bridge != null && bridge.getWebView() != null) {
            if (e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0)
                bridge.getWebView().evaluateJavascript("window.dispatchEvent(new Event('nova-search-key'))", null);
            return true;
        }
        if (e.getKeyCode() == KeyEvent.KEYCODE_DPAD_CENTER && bridge != null && bridge.getWebView() != null && bridge.getWebView().hasFocus()) {
            return super.dispatchKeyEvent(new KeyEvent(e.getDownTime(), e.getEventTime(), e.getAction(), KeyEvent.KEYCODE_ENTER,
                e.getRepeatCount(), e.getMetaState(), e.getDeviceId(), e.getScanCode(), e.getFlags(), e.getSource()));
        }
        return super.dispatchKeyEvent(e);
    }

    @Override
    public void onResume() {
        super.onResume();
        if (restartPending) { restartPending = false; restart(); }
    }

        /** La configuration de Capacitor, avec la marque « NovaTV ». null (configuration normale) en cas d'échec. */
    private CapConfig tvConfig() {
        try (InputStream in = getAssets().open("capacitor.config.json")) {
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] b = new byte[8192];
            int n;
            while ((n = in.read(b)) > 0) buf.write(b, 0, n);
            JSONObject json = new JSONObject(buf.toString("UTF-8"));
            JSONObject android = json.optJSONObject("android");
            if (android == null) { android = new JSONObject(); json.put("android", android); }
            android.put("appendUserAgent", "NovaTV");
            File dir = new File(getFilesDir(), "tv-config");
            if (!dir.isDirectory() && !dir.mkdirs()) return null;
            try (OutputStream out = new FileOutputStream(new File(dir, "capacitor.config.json"))) {
                out.write(json.toString().getBytes("UTF-8"));
            }
            return CapConfig.loadFromFile(this, dir.getAbsolutePath());
        } catch (Exception e) {
            return null;
        }
    }
}
