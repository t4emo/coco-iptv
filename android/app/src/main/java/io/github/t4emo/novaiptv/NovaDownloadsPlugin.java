package io.github.t4emo.novaiptv;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;

/**
 * Téléchargements, vus depuis l'interface (« NovaDownloads », la même que sur l'iPad) : list, add, pause, resume,
 * remove, hold, space, servers, et l'événement « change ». Tout le travail est dans NovaDownloads.
 */
@CapacitorPlugin(name = "NovaDownloads")
public class NovaDownloadsPlugin extends Plugin {

    private NovaDownloads d() { return NovaDownloads.get(getContext()); }

    @Override
    public void load() {
        d().listener = (items) -> {
            JSObject e = new JSObject();
            e.put("items", items);
            notifyListeners("change", e);
        };
    }

    /** Serveurs IPTV des profils, donnés par l'interface : voir NovaHttpGuard. */
    @PluginMethod
    public void servers(PluginCall call) {
        JSONArray urls = call.getArray("urls");
        for (int i = 0; urls != null && i < urls.length(); i++) NovaHttpGuard.allow(urls.optString(i));
        call.resolve();
    }

    @PluginMethod
    public void list(PluginCall call) {
        JSObject r = new JSObject();
        r.put("items", d().list());
        call.resolve(r);
    }

    @PluginMethod
    public void add(PluginCall call) {
        JSONArray items = call.getArray("items");
        d().add(items);
        call.resolve();
    }

    @PluginMethod
    public void pause(PluginCall call) {
        d().pause(call.getString("id", ""));
        call.resolve();
    }

    @PluginMethod
    public void resume(PluginCall call) {
        d().resume(call.getString("id", ""), call.getString("url"));
        call.resolve();
    }

    @PluginMethod
    public void remove(PluginCall call) {
        d().remove(call.getString("id", ""));
        call.resolve();
    }

    @PluginMethod
    public void hold(PluginCall call) {
        d().hold(Boolean.TRUE.equals(call.getBoolean("on", false)));
        call.resolve();
    }

    @PluginMethod
    public void space(PluginCall call) {
        new Thread(() -> {
            JSObject r = new JSObject();
            r.put("free", d().free());
            r.put("used", d().used());
            call.resolve(r);
        }).start();
    }
}
