package io.github.t4emo.novaiptv;

import android.content.Intent;
import android.net.Uri;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Lecteur vidéo d'Android : VLC (PlayerActivity). Même interface JavaScript que sur l'iPad (« NovaPlayer ») :
 * play / stop, et les événements progress / exit / error. Le lien « appleUrl » de l'iPad est ignoré ici.
 */
@CapacitorPlugin(name = "NovaPlayer")
public class NovaPlayerPlugin extends Plugin implements PlayerActivity.Events {

    @Override
    public void load() {
        PlayerActivity.events = this;
    }

    @PluginMethod
    public void play(PluginCall call) {
        String raw = call.getString("vlcUrl");
        Uri uri = raw == null ? null : Uri.parse(raw);
        String scheme = uri == null || uri.getScheme() == null ? "" : uri.getScheme().toLowerCase();
        if (!scheme.equals("http") && !scheme.equals("https")) {
            call.reject(PlayerActivity.localized(getContext(), call.getString("uiLang", "")).getString(R.string.player_play_refused));
            return;
        }
        PlayerActivity.Options o = new PlayerActivity.Options();
        o.url = raw;
        // film ou épisode téléchargé : VLC lit le fichier gardé sur l'appareil (trouvé ici par son identifiant)
        java.io.File local = NovaDownloads.get(getContext()).localFile(call.getString("localId"));
        if (local != null) o.url = Uri.fromFile(local).toString();
        o.sid = call.getString("sid", "");
        o.title = call.getString("title", "Coco IPTV");
        o.subtitle = call.getString("subtitle", "");
        o.startAt = call.getDouble("startAt", 0.0);
        o.live = call.getBoolean("live", false);
        o.audioLanguages = call.getString("audioLanguages", "");
        o.subtitleLanguages = call.getString("subtitleLanguages", "none");
        o.hasNext = call.getBoolean("hasNext", false);
        o.episode = call.getBoolean("episode", false);
        o.autoNext = call.getBoolean("autoNext", true);
        // épisodes de la série : bouton « Épisodes » (choix de la saison et de l'épisode)
        JSArray eps = call.getArray("episodes");
        int n = eps == null ? 0 : eps.length();
        o.epIds = new String[n]; o.epLabels = new String[n]; o.epSeasons = new int[n];
        for (int i = 0; i < n; i++) {
            org.json.JSONObject e = eps.optJSONObject(i);
            o.epIds[i] = e == null ? "" : e.optString("id", "");
            o.epLabels[i] = e == null ? "" : e.optString("label", "");
            o.epSeasons[i] = e == null ? 1 : e.optInt("season", 1);
        }
        o.currentEpisode = call.getString("currentEpisode", "");
        // langue de l'application (« fr » ou « en ») ; absente : celle de l'appareil
        o.uiLang = PlayerActivity.uiLang(call.getString("uiLang", ""));

        getActivity().runOnUiThread(() -> {
            PlayerActivity open = PlayerActivity.current;
            // épisode suivant : le lecteur est resté ouvert et le lit directement, sans revenir à la fiche
            if (open != null && open.isWaitingForNext() && !o.live) {
                open.load(o);
            } else {
                if (open != null) open.closeForGood(); // une seule lecture à la fois
                Intent intent = new Intent(getContext(), PlayerActivity.class);
                intent.putExtras(o.toBundle());
                getActivity().startActivity(intent);
            }
            JSObject res = new JSObject();
            res.put("engine", "VLC");
            call.resolve(res);
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (PlayerActivity.current != null) PlayerActivity.current.closeForGood();
            call.resolve();
        });
    }

    /** Dernière position gardée par le lecteur (PlayerActivity.save), puis oubliée. Avec « sid » : oubliée
     *  seulement si c'est celle de cette lecture (l'application l'a reçue), et rien n'est renvoyé. */
    @PluginMethod
    public void takeSaved(PluginCall call) {
        android.content.SharedPreferences p = getContext().getSharedPreferences(PlayerActivity.SAVED, android.content.Context.MODE_PRIVATE);
        String only = call.getString("sid");
        String sid = p.getString("sid", null);
        JSObject r = new JSObject();
        if (sid != null && only == null) {
            r.put("sid", sid);
            r.put("position", p.getLong("position", 0) / 1000.0);
            r.put("duration", p.getLong("duration", 0) / 1000.0);
            r.put("at", p.getLong("at", 0));
        }
        if (sid != null && (only == null || only.equals(sid))) p.edit().clear().commit();
        call.resolve(r);
    }

    // ---------- événements du lecteur → interface ----------

    @Override
    public void onProgress(String sid, double position, double duration, boolean now) {
        JSObject e = new JSObject();
        e.put("sid", sid);
        e.put("position", position);
        e.put("duration", duration);
        if (now) e.put("now", true);
        notifyListeners("progress", e);
    }

    @Override
    public void onError(String sid, String message) {
        JSObject e = new JSObject();
        e.put("sid", sid);
        e.put("message", message);
        notifyListeners("error", e);
    }

    @Override
    public void onExit(String sid, double position, double duration, boolean eof, boolean next, String goTo) {
        JSObject e = new JSObject();
        e.put("sid", sid);
        e.put("position", position);
        e.put("duration", duration);
        e.put("eof", eof);
        e.put("next", next);
        if (goTo != null) e.put("goto", goTo);
        notifyListeners("exit", e);
    }
}
