package io.github.t4emo.novaiptv;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Arrays;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Coffre d'Android (même rôle que le trousseau de l'iPad) : mot de passe IPTV et clé TMDB, chiffrés
 * avec une clé gardée par le système (Android Keystore), qui ne quitte jamais l'appareil.
 */
@CapacitorPlugin(name = "NovaKeychain")
public class NovaKeychainPlugin extends Plugin {
    private static final String ALIAS = "nova-secrets";
    private static final int IV = 12;

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences("nova_secure", Context.MODE_PRIVATE);
    }

    private SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(ALIAS)) {
            return ((KeyStore.SecretKeyEntry) store.getEntry(ALIAS, null)).getSecretKey();
        }
        KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return gen.generateKey();
    }

    private String name(PluginCall call) {
        String key = call.getString("key");
        if (key == null || key.isEmpty() || key.length() > 200) {
            call.reject(getContext().getString(R.string.vault_bad_key));
            return null;
        }
        return key;
    }

    @PluginMethod
    public void get(PluginCall call) {
        String key = name(call);
        if (key == null) return;
        JSObject out = new JSObject();
        String stored = prefs().getString(key, null);
        if (stored == null) {
            out.put("value", JSObject.NULL);
            call.resolve(out);
            return;
        }
        try {
            byte[] all = Base64.decode(stored, Base64.NO_WRAP);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Arrays.copyOfRange(all, 0, IV)));
            byte[] plain = cipher.doFinal(all, IV, all.length - IV);
            out.put("value", new String(plain, StandardCharsets.UTF_8));
            call.resolve(out);
        } catch (Exception e) {
            call.reject(getContext().getString(R.string.vault_unreadable));
        }
    }

    private String encrypt(String value) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        byte[] iv = cipher.getIV();
        byte[] secret = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
        byte[] all = new byte[iv.length + secret.length];
        System.arraycopy(iv, 0, all, 0, iv.length);
        System.arraycopy(secret, 0, all, iv.length, secret.length);
        return Base64.encodeToString(all, Base64.NO_WRAP);
    }

    @PluginMethod
    public void set(PluginCall call) {
        String key = name(call);
        if (key == null) return;
        String value = call.getString("value");
        if (value == null) {
            call.reject(getContext().getString(R.string.vault_missing_value));
            return;
        }
        try {
            prefs().edit().putString(key, encrypt(value)).apply();
            call.resolve();
        } catch (Exception e) {
            // clé du coffre perdue pour de bon (mise à jour du système, transfert d'appareil) : une nouvelle clé est
            // créée, puis on réessaie une fois. Une erreur passagère, elle, ne touche à rien.
            boolean keyLost = e instanceof java.security.UnrecoverableKeyException
                    || e instanceof java.security.InvalidKeyException
                    || e instanceof ClassCastException
                    || e instanceof NullPointerException;
            if (!keyLost) { call.reject(getContext().getString(R.string.vault_unavailable)); return; }
            try {
                KeyStore store = KeyStore.getInstance("AndroidKeyStore");
                store.load(null);
                store.deleteEntry(ALIAS);
                prefs().edit().putString(key, encrypt(value)).apply();
                call.resolve();
            } catch (Exception again) {
                call.reject(getContext().getString(R.string.vault_unavailable));
            }
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String key = name(call);
        if (key == null) return;
        prefs().edit().remove(key).apply();
        call.resolve();
    }
}
