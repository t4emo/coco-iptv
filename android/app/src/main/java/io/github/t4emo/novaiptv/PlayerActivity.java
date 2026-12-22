package io.github.t4emo.novaiptv;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ClipDrawable;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.LayerDrawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.content.pm.PackageManager;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.net.wifi.WifiManager;
import android.content.res.ColorStateList;
import android.view.GestureDetector;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.PopupWindow;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.SeekBar;
import android.widget.TextView;

import androidx.appcompat.app.AppCompatActivity;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import org.videolan.libvlc.LibVLC;
import org.videolan.libvlc.Media;
import org.videolan.libvlc.MediaPlayer;
import org.videolan.libvlc.RendererDiscoverer;
import org.videolan.libvlc.RendererItem;
import org.videolan.libvlc.util.VLCVideoLayout;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Coco IPTV — lecteur VLC d'Android (téléphone, tablette, box TV). Même interface que sur l'iPad et le PC :
 * titre en haut à gauche ; audio / sous-titres, son puis fermer en haut à droite ; ±10 s et lecture au centre ;
 * « Épisode suivant » en bas à droite (il se remplit pendant les 20 dernières secondes, puis l'épisode suivant
 * démarre) ; barre de progression dessous. La fenêtre audio / sous-titres imite le menu de l'iPad. Se pilote au toucher ou à la télécommande
 * (flèches, OK, retour, touches multimédia). Les épisodes s'enchaînent sans quitter le lecteur (load) et une
 * connexion coupée (longue pause) est reprise toute seule.
 */
public class PlayerActivity extends AppCompatActivity {

    /** Ce que le lecteur signale à l'interface (NovaPlayerPlugin). */
    interface Events {
        /** now : pause, app en arrière-plan ou lecteur fermé — position à garder tout de suite */
        void onProgress(String sid, double position, double duration, boolean now);
        void onError(String sid, String message);
        /** goTo : épisode choisi avec le bouton « Épisodes » (null sinon) ; le lecteur reste ouvert et l'attend */
        void onExit(String sid, double position, double duration, boolean eof, boolean next, String goTo);
    }

    static Events events;
    /** lecteur ouvert (un seul à la fois) */
    static PlayerActivity current;

    static class Options {
        String url, sid, title, subtitle, audioLanguages, subtitleLanguages;
        /** langue des textes du lecteur : « fr » ou « en » */
        String uiLang;
        double startAt;
        boolean live, hasNext, episode, autoNext;
        /** épisodes de la série (bouton « Épisodes ») : identifiant, « 3. Titre », saison ; épisode en cours */
        String[] epIds = new String[0], epLabels = new String[0];
        int[] epSeasons = new int[0];
        String currentEpisode = "";

        /** au moins deux épisodes : le bouton « Épisodes » a un sens */
        boolean hasEpisodes() { return episode && !live && epIds.length > 1 && epIds.length == epLabels.length && epIds.length == epSeasons.length; }

        Bundle toBundle() {
            Bundle b = new Bundle();
            b.putString("url", url); b.putString("sid", sid); b.putString("title", title); b.putString("subtitle", subtitle);
            b.putString("audioLanguages", audioLanguages); b.putString("subtitleLanguages", subtitleLanguages);
            b.putDouble("startAt", startAt);
            b.putBoolean("live", live); b.putBoolean("hasNext", hasNext); b.putBoolean("episode", episode); b.putBoolean("autoNext", autoNext);
            b.putString("uiLang", uiLang);
            b.putStringArray("epIds", epIds); b.putStringArray("epLabels", epLabels); b.putIntArray("epSeasons", epSeasons);
            b.putString("currentEpisode", currentEpisode);
            return b;
        }

        static Options from(Bundle b) {
            Options o = new Options();
            o.url = b.getString("url", ""); o.sid = b.getString("sid", ""); o.title = b.getString("title", "");
            o.subtitle = b.getString("subtitle", ""); o.audioLanguages = b.getString("audioLanguages", "");
            o.subtitleLanguages = b.getString("subtitleLanguages", "none"); o.startAt = b.getDouble("startAt", 0);
            o.live = b.getBoolean("live"); o.hasNext = b.getBoolean("hasNext"); o.episode = b.getBoolean("episode");
            o.autoNext = b.getBoolean("autoNext", true);
            o.uiLang = uiLang(b.getString("uiLang", ""));
            String[] ids = b.getStringArray("epIds"), labels = b.getStringArray("epLabels");
            int[] seasons = b.getIntArray("epSeasons");
            if (ids != null && labels != null && seasons != null) { o.epIds = ids; o.epLabels = labels; o.epSeasons = seasons; }
            o.currentEpisode = b.getString("currentEpisode", "");
            return o;
        }
    }

    /** Langue des textes du lecteur : celle de l'application (« fr » ou « en »), sinon celle de l'appareil. */
    static String uiLang(String v) {
        if ("fr".equals(v) || "en".equals(v)) return v;
        return "fr".equals(Locale.getDefault().getLanguage()) ? "fr" : "en";
    }

    /** Contexte dont les textes (res/values, res/values-fr) sont dans la langue choisie. */
    static Context localized(Context base, String lang) {
        android.content.res.Configuration c = new android.content.res.Configuration(base.getResources().getConfiguration());
        c.setLocale(Locale.forLanguageTag(uiLang(lang)));
        return base.createConfigurationContext(c);
    }

    // textes dans la langue de l'application (messages d'erreur : les mêmes que sur PC et iPad)
    private android.content.res.Resources res;

    private String s(int id, Object... args) { return args.length == 0 ? res.getString(id) : res.getString(id, args); }

    private Options options;
    private LibVLC libVLC;
    private MediaPlayer player;
    private AudioManager audio;
    private final Handler ui = new Handler(Looper.getMainLooper());

    private FrameLayout controls;
    private TextView titleView, subtitleView, elapsedView, remainingView, livePill, waitingView;
    /** zone où VLC dessine l'image (un lecteur neuf s'y attache à chaque épisode) */
    private VLCVideoLayout videoLayout;
    private ImageButton playButton, muteButton, tracksButton, closeButton, castButton, episodesButton;
    /** épisode choisi dans la fenêtre « Épisodes », transmis à l'interface à la fermeture (close) */
    private String pendingGoTo;
    // diffusion (Chromecast…) : appareils trouvés sur le Wi-Fi, appareil choisi (null = cet écran)
    private final List<RendererDiscoverer> discoverers = new ArrayList<>();
    private final List<RendererItem> renderers = new ArrayList<>();
    private RendererItem castTarget;
    private TextView castView;
    private WifiManager.MulticastLock multicastLock;
    private View backButton, forwardButton, volumePill, centreRow;
    private TextView stopCastButton;
    /** box Android TV (télécommande) */
    private boolean isTv;
    // luminosité (téléphone, tablette) : glisser verticalement sur la gauche de l'écran, ou toucher le soleil
    // curseur vertical à gauche, avec les commandes (comme le volume) : on le touche ou on le fait glisser
    private View brightnessFill, brightnessTrack;
    // au repos, seulement le soleil : la barre apparaît quand on le touche ou qu'on glisse, puis se range
    private final Runnable collapseBrightness = () -> revealBrightness(false);
    // ±10 s répétés : compteur « +10, +20, +30… » affiché au-dessus du bouton, remis à zéro après une pause
    private TextView backCount, forwardCount;
    private int seekCount;
    private final Runnable endSeekCount = () -> {
        seekCount = 0;
        if (backCount != null) { backCount.setVisibility(View.GONE); forwardCount.setVisibility(View.GONE); }
    };
    private TextView nextButton;
    /** copie de « Épisode suivant » qui reste seule à l'écran à la fin de l'épisode, commandes masquées */
    private TextView nextFloat;
    private ClipDrawable nextFill, nextFloatFill;
    private boolean nextCounting;
    /** « Épisode suivant » se remplit pendant ces dernières secondes de l'épisode */
    private static final double NEXT_COUNTDOWN = 20;
    private SeekBar progress, volumeBar;
    private ProgressBar spinner;

    private boolean controlsVisible = true;
    private boolean finished, closedForGood, waitingForNext, hasPlayed, scrubbing;
    // app en arrière-plan (bouton Accueil, écran éteint) : une vidéo qui démarre à ce moment est mise en pause
    private boolean inBackground;
    // déplacement à la télécommande : les appuis s'additionnent, un seul saut envoyé au serveur
    private long pendingSeek = -1;
    private final Runnable applySeek = () -> {
        if (player != null && pendingSeek >= 0) player.setTime(pendingSeek);
        pendingSeek = -1;
    };
    // les commandes de VLC qui peuvent attendre le réseau (arrêt, changement de vidéo) passent par ce fil :
    // l'écran et la télécommande ne restent jamais bloqués (sinon Android ferme l'app au bout de 5 s)
    private final ExecutorService vlcThread = Executors.newSingleThreadExecutor();
    private double lastPosition, lastDuration;
    private long lastReport, lastUserSeek;
    private boolean nearEnd;
    // pistes choisies dans le menu : remises après une reconnexion
    private Integer chosenAudio, chosenSub;
    private boolean tracksApplied;
    private PopupWindow tracksPopup; // fenêtre audio / sous-titres ouverte (télécommande du téléphone)
    /** minuterie de veille : heure d'arrêt de la lecture (0 = désactivée), gardée d'une lecture à l'autre */
    static long sleepAt;
    /** choix proposés, en minutes (0 = désactivée) */
    private static final int[] SLEEP_STEPS = {0, 15, 30, 60, 90, 120};
    private final Runnable sleepTimer = () -> {
        if (sleepAt == 0) return;
        if (System.currentTimeMillis() < sleepAt - 1000) { scheduleSleep(); return; }
        sleepAt = 0;
        if (!finished) closeForGood();
    };
    /** décalage du son (microsecondes, + = son plus tard), remis à chaque démarrage de la vidéo */
    private long audioDelayUs;
    /** pas et limite du décalage du son : 0,1 s, jusqu'à ±5 s */
    private static final long DELAY_STEP = 100_000, DELAY_MAX = 5_000_000;
    // reconnexion automatique (le serveur coupe la connexion après une longue pause)
    private int reconnects;
    private long lastReconnect;
    private boolean reconnecting, userPaused, needsReconnect;
    /** Pause plus longue : la vidéo est rouverte à la reprise. Le serveur a souvent coupé la connexion sans que VLC
     *  le voie encore ; il lirait sa réserve puis se reconnecterait en route (image figée, saut, son décalé). */
    static final long LONG_PAUSE_MS = 30_000;
    /** début de la pause en cours (SystemClock.elapsedRealtime), 0 pendant la lecture */
    private long pausedSince;

    private final Runnable hideControls = () -> {
        // diffusion : le téléphone sert de télécommande, les commandes restent affichées
        if (player != null && player.isPlaying() && !scrubbing && castTarget == null) setControls(false);
    };
    private final Runnable waitTimeout = this::dismissForGood;

    private final BroadcastReceiver volumeReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) { updateVolume(); }
    };

    // ------------------------------------------------------------------ cycle de vie

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        isTv = getPackageManager().hasSystemFeature(PackageManager.FEATURE_LEANBACK);
        // lecteur recréé par le système (app tuée en arrière-plan, changement d'affichage) : l'application ne
        // l'attend plus ; on ne relance pas une vidéo en douce depuis le début
        if (savedInstanceState != null) { finished = true; closedForGood = true; finish(); return; }
        if (current != null && current != this) current.closeForGood();
        current = this;
        options = Options.from(getIntent().getExtras() != null ? getIntent().getExtras() : new Bundle());
        audio = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        res = localized(this, options.uiLang).getResources();

        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        bars.hide(WindowInsetsCompat.Type.systemBars());
        bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);

        VLCVideoLayout video = new VLCVideoLayout(this);
        videoLayout = video;
        video.setFocusable(false);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        root.addView(video, new FrameLayout.LayoutParams(-1, -1));
        buildControls(root);
        setContentView(root);
        // téléphone : commandes à l'écart de l'encoche de l'appareil photo (la box a déjà ses marges de sécurité)
        if (!getPackageManager().hasSystemFeature(PackageManager.FEATURE_LEANBACK)) {
            androidx.core.view.ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
                androidx.core.graphics.Insets c = insets.getInsets(WindowInsetsCompat.Type.displayCutout());
                controls.setPadding(c.left, c.top, c.right, c.bottom);
                return insets;
            });
        }
        // un toucher sur la vidéo affiche / masque les commandes ; un double toucher à gauche / à droite
        // recule / avance de 10 s (comme sur l'iPad)
        GestureDetector taps = new GestureDetector(this, new GestureDetector.SimpleOnGestureListener() {
            @Override public boolean onDown(MotionEvent e) { return true; }
            @Override public boolean onSingleTapConfirmed(MotionEvent e) {
                // juste après un double toucher (compteur affiché) : chaque toucher de plus ajoute 10 s
                if (seekCount != 0 && !options.live) {
                    float w = root.getWidth();
                    if (e.getX() < w / 3f) { seekBy(-10); return true; }
                    if (e.getX() > w * 2f / 3f) { seekBy(10); return true; }
                }
                if (!waitingForNext) setControls(castTarget != null || !controlsVisible);
                return true;
            }
            @Override public boolean onDoubleTap(MotionEvent e) {
                if (options.live || waitingForNext) return false;
                float w = root.getWidth();
                if (e.getX() < w / 3f) seekBy(-10);
                else if (e.getX() > w * 2f / 3f) seekBy(10);
                return true;
            }
        });
        final int slop = android.view.ViewConfiguration.get(this).getScaledTouchSlop();
        final float[] drag = new float[3]; // x, y, luminosité au départ
        final boolean[] state = new boolean[2]; // glissement possible (gauche de l'écran), glissement en cours
        root.setOnTouchListener((v, e) -> {
            if (!isTv) {
                switch (e.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        state[0] = e.getX() < root.getWidth() * 0.35f && !waitingForNext;
                        state[1] = false;
                        drag[0] = e.getX();
                        drag[1] = e.getY();
                        break;
                    case MotionEvent.ACTION_MOVE:
                        float dy = e.getY() - drag[1], dx = e.getX() - drag[0];
                        if (state[0] && !state[1] && Math.abs(dy) > slop * 2 && Math.abs(dy) > Math.abs(dx) * 1.5f) {
                            state[1] = true;
                            drag[1] = e.getY();
                            drag[2] = brightness();
                            MotionEvent cancel = MotionEvent.obtain(e);
                            cancel.setAction(MotionEvent.ACTION_CANCEL);
                            taps.onTouchEvent(cancel);
                            cancel.recycle();
                            // les commandes (et le curseur de luminosité) s'affichent et restent pendant le réglage
                            setControls(true);
                            revealBrightness(true);
                            ui.removeCallbacks(hideControls);
                        }
                        if (state[1]) {
                            // comme le curseur : sa hauteur (180 dp) de glissement va de tout sombre à tout clair
                            setBrightness(drag[2] - (e.getY() - drag[1]) / dp(180));
                            return true;
                        }
                        break;
                    case MotionEvent.ACTION_UP:
                    case MotionEvent.ACTION_CANCEL:
                        if (state[1]) {
                            state[1] = false;
                            ui.postDelayed(collapseBrightness, 1500);
                            scheduleHide();
                            return true;
                        }
                        break;
                    default:
                        break;
                }
            }
            return taps.onTouchEvent(e);
        });

        scheduleSleep();
        useBundledFonts(this);
        ArrayList<String> args = new ArrayList<>();
        args.add("--http-reconnect");
        // sous-titres : blancs, gras, contour fin et ombre douce, sans fond (comme les applis de streaming)
        args.add("--freetype-bold");
        args.add("--freetype-outline-thickness=2");
        args.add("--freetype-shadow-opacity=160");
        args.add("--freetype-shadow-distance=0.04");
        // téléphone, tablette (regardés de près) : texte plus petit, 1/21 de la hauteur de l'image ; la box garde
        // la taille de VLC (1/16), lisible depuis le canapé
        if (!isTv) args.add("--freetype-rel-fontsize=21");
        // son par OpenSL ES : toujours ramené en stéréo. Avec AudioTrack, un film en 5.1 (6 canaux) part tel quel et
        // certains appareils au haut-parleur stéréo restent muets (projecteur XGIMI Elfin Flip : chaînes OK, films sans son)
        args.add("--aout=opensles");
        libVLC = new LibVLC(this, args);
        player = newPlayer();
        registerReceiver(volumeReceiver, new IntentFilter("android.media.VOLUME_CHANGED_ACTION"));
        startMedia(options.startAt);
        spinner.setVisibility(View.VISIBLE);
        setControls(true);
    }

    /** Lecteur VLC neuf, attaché à l'écran. */
    private MediaPlayer newPlayer() {
        MediaPlayer p = new MediaPlayer(libVLC);
        // TextureView : la vidéo est dessinée comme un élément normal de l'écran, sous les commandes
        // (avec une surface séparée, certaines box l'affichent par-dessus et cachent les boutons)
        p.attachViews(videoLayout, null, true, true);
        p.setEventListener(this::onVlcEvent);
        return p;
    }

    private static boolean fontsReady;

    /**
     * Polices des sous-titres : VLC passe sinon en revue toutes celles du système, ce qui prend plus de
     * 30 secondes sur une box peu puissante (et recommence à chaque fois si le cache ne peut pas être écrit).
     * On lui donne seulement Inter, la police de l'application (comme sur PC).
     */
    private static void useBundledFonts(Context ctx) {
        if (fontsReady) return;
        try {
            File dir = new File(ctx.getFilesDir(), "fonts");
            if (!dir.isDirectory() && !dir.mkdirs()) return;
            int[] ids = { R.raw.nova_inter_regular, R.raw.nova_inter_bold };
            String[] names = { "Inter-Regular.ttf", "Inter-Bold.ttf" };
            for (int i = 0; i < ids.length; i++) {
                File f = new File(dir, names[i]);
                if (f.length() > 0) continue;
                try (InputStream in = ctx.getResources().openRawResource(ids[i]); OutputStream out = new FileOutputStream(f)) {
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                }
            }
            // sous-titres en arabe, hébreu, hindi ou thaï : quelques polices du système en plus (liens, pas de copie ;
            // pas les énormes polices chinoises / japonaises, trop longues à analyser sur une box)
            for (String sys : new String[]{"NotoNaskhArabic-Regular.ttf", "NotoNaskhArabicUI-Regular.ttf", "NotoSansHebrew-Regular.ttf",
                    "NotoSansDevanagari-Regular.otf", "NotoSansDevanagari-Regular.ttf", "NotoSansThai-Regular.ttf"}) {
                File src = new File("/system/fonts", sys), link = new File(dir, sys);
                if (src.isFile() && !link.exists()) {
                    try { android.system.Os.symlink(src.getAbsolutePath(), link.getAbsolutePath()); } catch (Exception ignored) { }
                }
            }
            File cache = new File(ctx.getCacheDir(), "fontconfig");
            if (!cache.isDirectory()) cache.mkdirs();
            File conf = new File(ctx.getFilesDir(), "fonts.conf");
            String xml = "<?xml version=\"1.0\"?>\n<!DOCTYPE fontconfig SYSTEM \"fonts.dtd\">\n<fontconfig>\n"
                + "  <dir>" + dir.getAbsolutePath() + "</dir>\n"
                + "  <cachedir>" + cache.getAbsolutePath() + "</cachedir>\n</fontconfig>\n";
            try (OutputStream out = new FileOutputStream(conf)) { out.write(xml.getBytes("UTF-8")); }
            android.system.Os.setenv("FONTCONFIG_FILE", conf.getAbsolutePath(), true);
            fontsReady = true;
        } catch (Exception ignored) {
            // sans cela, la lecture marche quand même (simplement plus lente à démarrer la première fois)
        }
    }

    @Override
    protected void onStart() {
        super.onStart();
        inBackground = false;
        if (libVLC != null && discoverers.isEmpty()) startCastDiscovery();
    }

    @Override
    protected void onStop() {
        super.onStop();
        inBackground = true;
        // app quittée (bouton Accueil) : on met en pause plutôt que de continuer en arrière-plan,
        // sauf pendant une diffusion sur un autre écran (on peut alors ranger le téléphone)
        if (player != null && castTarget == null && player.isPlaying()) { player.pause(); userPaused = true; }
        // la pause arrive un peu plus tard : la position est gardée dès maintenant (l'app peut être fermée)
        reportNow();
        // recherche des Chromecast arrêtée (batterie), sauf pendant une diffusion
        if (castTarget == null) stopCastDiscovery();
    }

    @Override
    protected void onDestroy() {
        if (!finished) close(false, null, false);
        ui.removeCallbacksAndMessages(null);
        try { unregisterReceiver(volumeReceiver); } catch (Exception ignored) { }
        final MediaPlayer p = player;
        final LibVLC lib = libVLC;
        player = null;
        libVLC = null;
        stopCastDiscovery();
        if (castTarget != null) CastService.stop(this);
        if (p != null) {
            p.setEventListener(null);
            p.detachViews();
        }
        // arrêt et libération hors de l'écran : un flux qui ne répond plus ne bloque pas la fermeture
        vlcThread.execute(() -> {
            if (p != null) { p.stop(); p.release(); }
            if (lib != null) lib.release();
        });
        vlcThread.shutdown();
        if (current == this) current = null;
        super.onDestroy();
    }

    // ------------------------------------------------------------------ interface

    private int dp(float v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    /** Fond qui s'éclaire quand l'élément a le focus (télécommande) ou est appuyé. */
    private Drawable focusBackground(int normal, float radius) {
        StateListDrawable s = new StateListDrawable();
        s.addState(new int[]{android.R.attr.state_focused}, round(Color.argb(110, 255, 255, 255), radius));
        s.addState(new int[]{android.R.attr.state_pressed}, round(Color.argb(80, 255, 255, 255), radius));
        s.addState(new int[]{}, round(normal, radius));
        return s;
    }

    private GradientDrawable round(int color, float radius) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(color);
        g.setCornerRadius(dp(radius));
        return g;
    }

    private ImageButton iconButton(int icon, float size, String label) {
        ImageButton b = new ImageButton(this);
        b.setImageResource(icon);
        b.setScaleType(ImageView.ScaleType.FIT_CENTER);
        int pad = dp(size * 0.22f);
        b.setPadding(pad, pad, pad, pad);
        b.setBackground(focusBackground(Color.TRANSPARENT, size / 2));
        b.setContentDescription(label);
        b.setFocusable(true);
        return b;
    }

    /** ±10 s : flèche ronde avec « 10 » au milieu. */
    private View jumpButton(int icon, String label, View.OnClickListener click) {
        FrameLayout f = new FrameLayout(this);
        ImageView i = new ImageView(this);
        i.setImageResource(icon);
        f.addView(i, new FrameLayout.LayoutParams(-1, -1));
        TextView t = new TextView(this);
        t.setText("10");
        t.setTextColor(Color.WHITE);
        t.setTextSize(11);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setGravity(Gravity.CENTER);
        FrameLayout.LayoutParams tl = new FrameLayout.LayoutParams(-1, -1);
        tl.topMargin = dp(4);
        f.addView(t, tl);
        int pad = dp(10);
        f.setPadding(pad, pad, pad, pad);
        f.setBackground(focusBackground(Color.TRANSPARENT, 30));
        f.setFocusable(true);
        f.setClickable(true);
        f.setContentDescription(label);
        f.setOnClickListener(click);
        return f;
    }

    private TextView text(float size, boolean bold, int color) {
        TextView t = new TextView(this);
        t.setTextSize(size);
        t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setSingleLine(true);
        t.setEllipsize(android.text.TextUtils.TruncateAt.END);
        return t;
    }

    private void buildControls(FrameLayout root) {
        controls = new FrameLayout(this);
        root.addView(controls, new FrameLayout.LayoutParams(-1, -1));
        // box TV : marges de sécurité (beaucoup de télés rognent les bords de l'image), comme l'interface
        int sx = 0, sy = 0;
        if (getPackageManager().hasSystemFeature(PackageManager.FEATURE_LEANBACK)) {
            sx = dp(48);
            sy = dp(27);
            controls.setPadding(sx, sy, sx, sy);
            controls.setClipToPadding(false);
        }

        // dégradés sombres en haut et en bas, pour lire les commandes sur n'importe quelle image (jusqu'aux bords)
        View top = new View(this);
        top.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[]{Color.argb(190, 0, 0, 0), Color.TRANSPARENT}));
        FrameLayout.LayoutParams gt = new FrameLayout.LayoutParams(-1, dp(150) + sy, Gravity.TOP);
        gt.setMargins(-sx, -sy, -sx, 0);
        controls.addView(top, gt);
        View bottom = new View(this);
        bottom.setBackground(new GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP, new int[]{Color.argb(200, 0, 0, 0), Color.TRANSPARENT}));
        FrameLayout.LayoutParams gb = new FrameLayout.LayoutParams(-1, dp(220) + sy, Gravity.BOTTOM);
        gb.setMargins(-sx, 0, -sx, -sy);
        controls.addView(bottom, gb);

        // haut à gauche : titre
        LinearLayout titles = new LinearLayout(this);
        titles.setOrientation(LinearLayout.VERTICAL);
        titleView = text(22, true, Color.WHITE);
        subtitleView = text(15, false, Color.argb(180, 255, 255, 255));
        titles.addView(titleView);
        titles.addView(subtitleView);
        FrameLayout.LayoutParams tp = new FrameLayout.LayoutParams(-1, -2, Gravity.TOP | Gravity.START);
        tp.setMargins(dp(28), dp(20), dp(300), 0);
        controls.addView(titles, tp);

        // haut à droite : audio / sous-titres, son (barre de volume puis haut-parleur), fermer
        LinearLayout topRight = new LinearLayout(this);
        topRight.setOrientation(LinearLayout.HORIZONTAL);
        topRight.setGravity(Gravity.CENTER_VERTICAL);
        // séries : choisir une autre saison ou un autre épisode sans quitter le lecteur
        episodesButton = iconButton(R.drawable.nova_ic_episodes, 44, s(R.string.player_episodes));
        episodesButton.setBackground(focusBackground(Color.argb(40, 255, 255, 255), 22));
        episodesButton.setOnClickListener(v -> showEpisodes(-1));
        episodesButton.setVisibility(View.GONE);
        LinearLayout.LayoutParams ebl = new LinearLayout.LayoutParams(dp(44), dp(44));
        ebl.rightMargin = dp(12);
        topRight.addView(episodesButton, ebl);
        // diffusion sur un autre écran (Chromecast, Google TV…) : visible seulement si un appareil est trouvé
        castButton = iconButton(R.drawable.nova_ic_cast, 44, s(R.string.player_cast));
        castButton.setBackground(focusBackground(Color.argb(40, 255, 255, 255), 22));
        castButton.setOnClickListener(v -> showCast());
        castButton.setVisibility(View.GONE);
        LinearLayout.LayoutParams cbl = new LinearLayout.LayoutParams(dp(44), dp(44));
        cbl.rightMargin = dp(12);
        topRight.addView(castButton, cbl);
        tracksButton = iconButton(R.drawable.nova_ic_subtitles, 44, s(R.string.player_tracks));
        tracksButton.setBackground(focusBackground(Color.argb(40, 255, 255, 255), 22));
        tracksButton.setOnClickListener(v -> showTracks());
        LinearLayout.LayoutParams tbl = new LinearLayout.LayoutParams(dp(44), dp(44));
        tbl.rightMargin = dp(12);
        topRight.addView(tracksButton, tbl);
        LinearLayout pill = new LinearLayout(this);
        pill.setOrientation(LinearLayout.HORIZONTAL);
        pill.setGravity(Gravity.CENTER_VERTICAL);
        pill.setBackground(round(Color.argb(40, 255, 255, 255), 22));
        pill.setPadding(dp(10), 0, dp(4), 0);
        volumeBar = new SeekBar(this);
        volumeBar.setMax(Math.max(1, audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)));
        volumeBar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar s, int value, boolean fromUser) {
                if (fromUser) { audio.setStreamVolume(AudioManager.STREAM_MUSIC, value, 0); updateMuteIcon(); scheduleHide(); }
            }
            @Override public void onStartTrackingTouch(SeekBar s) { }
            @Override public void onStopTrackingTouch(SeekBar s) { }
        });
        pill.addView(volumeBar, new LinearLayout.LayoutParams(dp(140), -2));
        muteButton = iconButton(R.drawable.nova_ic_volume_up, 40, s(R.string.player_mute));
        muteButton.setOnClickListener(v -> toggleMute());
        pill.addView(muteButton, new LinearLayout.LayoutParams(dp(40), dp(40)));
        volumePill = pill;
        // volume réglé par la TV (box en HDMI) : pas de barre de volume
        if (audio.isVolumeFixed()) pill.setVisibility(View.GONE);
        topRight.addView(pill, new LinearLayout.LayoutParams(-2, dp(44)));
        closeButton = iconButton(R.drawable.nova_ic_close, 44, s(R.string.player_close));
        closeButton.setBackground(focusBackground(Color.argb(40, 255, 255, 255), 22));
        closeButton.setOnClickListener(v -> closeForGood());
        LinearLayout.LayoutParams cl = new LinearLayout.LayoutParams(dp(44), dp(44));
        cl.leftMargin = dp(12);
        topRight.addView(closeButton, cl);
        FrameLayout.LayoutParams trp = new FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.END);
        trp.setMargins(0, dp(18), dp(24), 0);
        controls.addView(topRight, trp);

        // centre : -10 s, lecture / pause, +10 s
        LinearLayout centre = new LinearLayout(this);
        centre.setOrientation(LinearLayout.HORIZONTAL);
        centre.setGravity(Gravity.CENTER);
        backButton = jumpButton(R.drawable.nova_ic_replay, s(R.string.player_back10), v -> seekBy(-10));
        playButton = iconButton(R.drawable.nova_ic_pause, 80, s(R.string.player_play_pause));
        playButton.setOnClickListener(v -> togglePlay());
        forwardButton = jumpButton(R.drawable.nova_ic_forward, s(R.string.player_forward10), v -> seekBy(10));
        LinearLayout.LayoutParams jl = new LinearLayout.LayoutParams(dp(64), dp(64));
        LinearLayout.LayoutParams pl = new LinearLayout.LayoutParams(dp(80), dp(80));
        pl.setMargins(dp(48), 0, dp(48), 0);
        centre.addView(backButton, jl);
        centre.addView(playButton, pl);
        centre.addView(forwardButton, new LinearLayout.LayoutParams(dp(64), dp(64)));
        controls.addView(centre, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));
        centreRow = centre;

        // luminosité (téléphone, tablette) : soleil puis curseur vertical à gauche, comme le volume ; un toucher
        // n'importe où sur le curseur règle la luminosité à cette hauteur, puis elle suit le doigt
        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setGravity(Gravity.CENTER_HORIZONTAL);
        ImageButton sun = iconButton(R.drawable.nova_ic_brightness, 44, s(R.string.player_brightness));
        sun.setOnClickListener(v -> { revealBrightness(true); ui.postDelayed(collapseBrightness, 2500); scheduleHide(); });
        column.addView(sun, new LinearLayout.LayoutParams(dp(44), dp(44)));
        FrameLayout track = new FrameLayout(this);
        track.setBackground(round(Color.argb(80, 255, 255, 255), 22));
        track.setClipToOutline(true);
        track.setContentDescription(s(R.string.player_brightness));
        brightnessFill = new View(this);
        brightnessFill.setBackgroundColor(Color.WHITE);
        track.addView(brightnessFill, new FrameLayout.LayoutParams(-1, 0, Gravity.BOTTOM));
        track.setAlpha(0f);
        final boolean[] onTrack = new boolean[1];
        track.setOnTouchListener((v, ev) -> {
            int act = ev.getActionMasked();
            // décidé au premier toucher : barre rangée, le toucher passe à l'écran (glissement, commandes) ;
            // barre visible (même en train de se ranger), elle remonte et suit le doigt jusqu'au bout
            if (act == MotionEvent.ACTION_DOWN) {
                onTrack[0] = v.getAlpha() >= 0.5f;
                if (onTrack[0]) revealBrightness(true);
            }
            if (!onTrack[0]) return false;
            if (act == MotionEvent.ACTION_UP || act == MotionEvent.ACTION_CANCEL) { ui.postDelayed(collapseBrightness, 1500); scheduleHide(); return true; }
            ui.removeCallbacks(collapseBrightness);
            ui.removeCallbacks(hideControls);
            setBrightness(1f - ev.getY() / Math.max(1, v.getHeight()));
            return true;
        });
        LinearLayout.LayoutParams tl2 = new LinearLayout.LayoutParams(dp(44), dp(180));
        tl2.topMargin = dp(8);
        column.addView(track, tl2);
        brightnessTrack = track;
        FrameLayout.LayoutParams sl = new FrameLayout.LayoutParams(-2, -2, Gravity.START | Gravity.CENTER_VERTICAL);
        sl.leftMargin = dp(30);
        controls.addView(column, sl);
        if (isTv) column.setVisibility(View.GONE);

        // diffusion : sous les commandes, retour de la vidéo sur ce téléphone
        stopCastButton = text(16, true, Color.WHITE);
        stopCastButton.setText(s(R.string.player_cast_stop));
        stopCastButton.setGravity(Gravity.CENTER);
        stopCastButton.setBackground(focusBackground(Color.argb(40, 255, 255, 255), 24));
        stopCastButton.setPadding(dp(22), dp(12), dp(22), dp(12));
        stopCastButton.setFocusable(true);
        stopCastButton.setClickable(true);
        stopCastButton.setOnClickListener(v -> castTo(null));
        stopCastButton.setVisibility(View.GONE);
        stopCastButton.setTranslationY(dp(130));
        controls.addView(stopCastButton, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));

        // bas : boutons à droite, barre de progression et temps dessous
        LinearLayout bottomBar = new LinearLayout(this);
        bottomBar.setOrientation(LinearLayout.VERTICAL);
        LinearLayout buttons = new LinearLayout(this);
        buttons.setOrientation(LinearLayout.HORIZONTAL);
        buttons.setGravity(Gravity.CENTER_VERTICAL | Gravity.END);
        livePill = text(13, true, Color.WHITE);
        livePill.setText(s(R.string.player_live));
        livePill.setBackground(round(Color.rgb(230, 51, 64), 6));
        livePill.setPadding(dp(10), dp(4), dp(10), dp(4));
        buttons.addView(livePill);
        View spacer = new View(this);
        buttons.addView(spacer, new LinearLayout.LayoutParams(0, 1, 1));
        // « Épisode suivant » tout au bord droit : pastille blanche ; à la fin de l'épisode, sombre et qui se
        // remplit de blanc (compte à rebours), comme sur l'iPad et le PC
        nextFill = fillLayer();
        nextButton = nextPill(nextFill);
        nextButton.setFocusable(true);
        nextButton.setOnClickListener(v -> close(false, null, true));
        // sélectionné à la télécommande : il grossit un peu (le contour seul se voyait mal sur la pastille blanche)
        nextButton.setOnFocusChangeListener((v, has) -> v.animate().scaleX(has ? 1.12f : 1f).scaleY(has ? 1.12f : 1f).setDuration(120).start());
        LinearLayout.LayoutParams nl = new LinearLayout.LayoutParams(-2, -2);
        nl.leftMargin = dp(12);
        buttons.addView(nextButton, nl);
        bottomBar.addView(buttons, new LinearLayout.LayoutParams(-1, -2));

        progress = new SeekBar(this);
        progress.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar s, int value, boolean fromUser) {
                if (!fromUser) return;
                lastUserSeek = System.currentTimeMillis();
                elapsedView.setText(format(value));
                remainingView.setText("−" + format(Math.max(0, s.getMax() - value)));
                // télécommande : chaque appui sur gauche / droite déplace la lecture tout de suite
                if (!scrubbing && player != null && player.isSeekable()) player.setTime(value * 1000L);
                scheduleHide();
            }
            @Override public void onStartTrackingTouch(SeekBar s) { scrubbing = true; ui.removeCallbacks(hideControls); }
            @Override public void onStopTrackingTouch(SeekBar s) {
                scrubbing = false;
                if (player != null && player.isSeekable()) player.setTime(s.getProgress() * 1000L);
                scheduleHide();
            }
        });
        progress.setKeyProgressIncrement(10);
        // sélectionnée à la télécommande : rond blanc et fond éclairé (sinon on ne voyait pas où l'on était)
        progress.setOnFocusChangeListener((v, has) -> {
            progress.setThumbTintList(android.content.res.ColorStateList.valueOf(has ? Color.WHITE : Color.rgb(139, 92, 246)));
            progress.setBackground(has ? round(Color.argb(50, 255, 255, 255), 14) : null);
        });
        LinearLayout.LayoutParams pg = new LinearLayout.LayoutParams(-1, -2);
        pg.topMargin = dp(8);
        bottomBar.addView(progress, pg);
        LinearLayout times = new LinearLayout(this);
        times.setOrientation(LinearLayout.HORIZONTAL);
        elapsedView = text(14, true, Color.argb(220, 255, 255, 255));
        remainingView = text(14, true, Color.argb(220, 255, 255, 255));
        remainingView.setGravity(Gravity.END);
        times.addView(elapsedView, new LinearLayout.LayoutParams(0, -2, 1));
        times.addView(remainingView, new LinearLayout.LayoutParams(0, -2, 1));
        times.setPadding(dp(16), 0, dp(16), 0);
        bottomBar.addView(times, new LinearLayout.LayoutParams(-1, -2));
        FrameLayout.LayoutParams bp = new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM);
        bp.setMargins(dp(12), 0, dp(12), dp(14));
        controls.addView(bottomBar, bp);

        // la même, seule à l'écran pendant le compte à rebours (commandes masquées) ; OK ou un toucher la lance
        nextFloatFill = fillLayer();
        nextFloat = nextPill(nextFloatFill);
        nextFloat.setFocusable(false);
        nextFloat.setOnClickListener(v -> close(false, null, true));
        nextFloat.setVisibility(View.GONE);
        root.addView(nextFloat, new FrameLayout.LayoutParams(-2, -2));
        setNextFill(0);

        spinner = new ProgressBar(this);
        spinner.setIndeterminate(true);
        root.addView(spinner, new FrameLayout.LayoutParams(dp(56), dp(56), Gravity.CENTER));
        waitingView = text(17, true, Color.WHITE);
        waitingView.setText(s(R.string.player_next_waiting));
        waitingView.setVisibility(View.GONE);
        FrameLayout.LayoutParams wp = new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER);
        wp.topMargin = dp(70);
        root.addView(waitingView, wp);
        // compteurs « +10, +20… » au-dessus des boutons ±10 s (visibles aussi pour un double toucher)
        backCount = seekCountLabel(-1);
        forwardCount = seekCountLabel(1);
        root.addView(backCount, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));
        root.addView(forwardCount, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));

        // pendant une diffusion, l'image est sur l'autre écran : on dit lequel
        castView = text(19, true, Color.WHITE);
        castView.setGravity(Gravity.CENTER);
        castView.setVisibility(View.GONE);
        castView.setTranslationY(-dp(120)); // au-dessus des commandes (lecture, ±10 s)
        root.addView(castView, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));

        linkFocus();
        applyOptionsToUi();
        updateVolume();
    }

    /** Chemin de la télécommande entre les boutons (celui d'Android par défaut sautait des boutons). */
    private void linkFocus() {
        View[] all = {episodesButton, castButton, tracksButton, volumeBar, muteButton, closeButton, backButton, playButton, forwardButton, nextButton, progress};
        for (View v : all) v.setId(View.generateViewId());
        episodesButton.setNextFocusDownId(playButton.getId());
        episodesButton.setNextFocusUpId(episodesButton.getId());
        // haut : audio / sous-titres, son, fermer ; centre : -10, lecture, +10 ; bas : épisode suivant, puis la barre
        for (View v : new View[]{tracksButton, volumeBar, muteButton, closeButton}) v.setNextFocusDownId(playButton.getId());
        // haut depuis le centre : audio / sous-titres (pas « fermer » : un OK de trop quittait le film)
        for (View v : new View[]{backButton, playButton, forwardButton}) v.setNextFocusUpId(tracksButton.getId());
        // aux bords, la sélection reste en place (sinon elle partait sur un élément invisible)
        closeButton.setNextFocusRightId(closeButton.getId());
        closeButton.setNextFocusUpId(closeButton.getId());
        tracksButton.setNextFocusUpId(tracksButton.getId());
        backButton.setNextFocusLeftId(backButton.getId());
        forwardButton.setNextFocusRightId(forwardButton.getId());
        progress.setNextFocusDownId(progress.getId());
        castButton.setNextFocusRightId(tracksButton.getId());
        castButton.setNextFocusDownId(playButton.getId());
        updateFocusLinks();
        nextButton.setNextFocusUpId(playButton.getId());
        nextButton.setNextFocusDownId(progress.getId());
        backButton.setNextFocusRightId(playButton.getId());
        playButton.setNextFocusLeftId(backButton.getId());
        playButton.setNextFocusRightId(forwardButton.getId());
        forwardButton.setNextFocusLeftId(playButton.getId());
        tracksButton.setNextFocusRightId(volumeBar.getId());
        volumeBar.setNextFocusLeftId(tracksButton.getId());
        closeButton.setNextFocusLeftId(muteButton.getId());
        muteButton.setNextFocusLeftId(volumeBar.getId());
        muteButton.setNextFocusRightId(closeButton.getId());
        // box TV : le volume se règle avec la télécommande ; la barre ne prend pas le focus (sinon gauche / droite
        // y changeraient le volume au lieu de passer d'un bouton à l'autre)
        PackageManager pm = getPackageManager();
        if (pm.hasSystemFeature(PackageManager.FEATURE_LEANBACK) || !pm.hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN)) {
            volumeBar.setFocusable(false);
            tracksButton.setNextFocusRightId(muteButton.getId());
            muteButton.setNextFocusLeftId(tracksButton.getId());
        }
        // volume réglé par la télé (HDMI) : pas de bouton son affiché, la télécommande passe directement à « fermer »
        if (audio.isVolumeFixed()) {
            muteButton.setFocusable(false);
            volumeBar.setFocusable(false);
            tracksButton.setNextFocusRightId(closeButton.getId());
            closeButton.setNextFocusLeftId(tracksButton.getId());
        }
    }

    /**
     * Liens qui dépendent de ce qui est affiché : « Épisode suivant » (séries) s'atteint en descendant depuis le
     * centre, la barre de progression est juste en dessous ; diffusion disponible : gauche depuis audio / sous-titres.
     */
    private void updateFocusLinks() {
        boolean next = nextButton.getVisibility() == View.VISIBLE;
        int below = next ? nextButton.getId() : progress.getId();
        for (View v : new View[]{backButton, playButton, forwardButton}) v.setNextFocusDownId(below);
        progress.setNextFocusUpId(next ? nextButton.getId() : playButton.getId());
        nextButton.setNextFocusLeftId(nextButton.getId());
        nextButton.setNextFocusRightId(nextButton.getId());
        // haut, de gauche à droite : épisodes (séries), diffusion (si un appareil est trouvé), audio / sous-titres
        boolean cast = castButton.getVisibility() == View.VISIBLE, eps = episodesButton.getVisibility() == View.VISIBLE;
        tracksButton.setNextFocusLeftId(cast ? castButton.getId() : eps ? episodesButton.getId() : tracksButton.getId());
        castButton.setNextFocusLeftId(eps ? episodesButton.getId() : castButton.getId());
        episodesButton.setNextFocusLeftId(episodesButton.getId());
        episodesButton.setNextFocusRightId(cast ? castButton.getId() : tracksButton.getId());
    }

    /** Textes fixes du lecteur, dans la langue de l'application (remis à chaque épisode). */
    private void applyTexts() {
        stopCastButton.setText(s(R.string.player_cast_stop));
        castButton.setContentDescription(s(R.string.player_cast));
        tracksButton.setContentDescription(s(R.string.player_tracks));
        episodesButton.setContentDescription(s(R.string.player_episodes));
        closeButton.setContentDescription(s(R.string.player_close));
        backButton.setContentDescription(s(R.string.player_back10));
        playButton.setContentDescription(s(R.string.player_play_pause));
        forwardButton.setContentDescription(s(R.string.player_forward10));
        livePill.setText(s(R.string.player_live));
        // direct : la même pastille sert de « Chaîne précédente » (dernière autre chaîne regardée)
        boolean prev = options.live;
        int icon = prev ? R.drawable.nova_ic_replay : R.drawable.nova_ic_skip_next;
        for (TextView t : new TextView[]{nextButton, nextFloat}) {
            t.setText(s(prev ? R.string.player_prev_channel : R.string.player_next));
            t.setCompoundDrawablesRelativeWithIntrinsicBounds(0, 0, icon, 0);
        }
        waitingView.setText(s(R.string.player_next_waiting));
        updateMuteIcon();
    }

    private void applyOptionsToUi() {
        applyTexts();
        titleView.setText(options.title);
        subtitleView.setText(options.subtitle);
        subtitleView.setVisibility(options.subtitle == null || options.subtitle.isEmpty() ? View.GONE : View.VISIBLE);
        int vod = options.live ? View.GONE : View.VISIBLE;
        backButton.setVisibility(vod);
        forwardButton.setVisibility(vod);
        progress.setVisibility(vod);
        elapsedView.setVisibility(vod);
        remainingView.setVisibility(vod);
        livePill.setVisibility(options.live ? View.VISIBLE : View.INVISIBLE);
        nextButton.setVisibility(options.hasNext ? View.VISIBLE : View.GONE);
        episodesButton.setVisibility(options.hasEpisodes() ? View.VISIBLE : View.GONE);
        updateFocusLinks();
        setNextFill(0);
        // bas : vers « Épisode suivant » s'il existe, sinon directement la barre de progression
        int below = options.hasNext ? nextButton.getId() : progress.getId();
        for (View v : new View[]{backButton, playButton, forwardButton}) v.setNextFocusDownId(below);
        progress.setNextFocusUpId(options.hasNext ? nextButton.getId() : playButton.getId());
        progress.setProgress(0);
        elapsedView.setText("--:--");
        remainingView.setText("--:--");
    }

    private void setControls(boolean visible) {
        controlsVisible = visible;
        updateNextFloat();
        controls.animate().alpha(visible ? 1f : 0f).setDuration(200).start();
        controls.setVisibility(View.VISIBLE);
        if (!visible) {
            ui.postDelayed(() -> { if (!controlsVisible) controls.setVisibility(View.INVISIBLE); }, 220);
            ui.removeCallbacks(hideControls);
        } else {
            updateVolume();
            if (!isTv) updateBrightnessBar(brightness());
            View focus = getCurrentFocus();
            if (focus == null || focus.getVisibility() != View.VISIBLE) playButton.requestFocus();
            scheduleHide();
        }
    }

    private void scheduleHide() {
        ui.removeCallbacks(hideControls);
        if (castTarget != null) return; // diffusion : commandes toujours affichées
        // 4 s comme sur PC et iPad ; 6 s sur une box TV, où chaque déplacement à la télécommande prend du temps
        ui.postDelayed(hideControls, isTv ? 6000 : 4000);
    }

    // ------------------------------------------------------------------ télécommande

    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        if (e.getAction() != KeyEvent.ACTION_DOWN) return super.dispatchKeyEvent(e);
        int k = e.getKeyCode();
        // Retour maintenu : un seul appui compte (sinon le 2e fermerait le lecteur)
        if (k == KeyEvent.KEYCODE_BACK && e.getRepeatCount() > 0) return true;
        // barre de progression sélectionnée : gauche / droite = 10 s (la barre d'Android sauterait 1/20e du film)
        if (controlsVisible && getCurrentFocus() == progress && (k == KeyEvent.KEYCODE_DPAD_LEFT || k == KeyEvent.KEYCODE_DPAD_RIGHT)) {
            seekBy(k == KeyEvent.KEYCODE_DPAD_LEFT ? -10 : 10);
            return true;
        }
        if (waitingForNext) {
            if (k == KeyEvent.KEYCODE_BACK) closeForGood();
            return true;
        }
        switch (k) {
            case KeyEvent.KEYCODE_BACK:
                if (controlsVisible && hasPlayed && castTarget == null) setControls(false); else closeForGood();
                return true;
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
            case KeyEvent.KEYCODE_SPACE:
                togglePlay(); setControls(true); return true;
            case KeyEvent.KEYCODE_MEDIA_PLAY:
                if (!player.isPlaying()) togglePlay(); setControls(true); return true;
            case KeyEvent.KEYCODE_MEDIA_PAUSE:
                if (player.isPlaying()) togglePlay(); setControls(true); return true;
            case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD:
                seekBy(10); setControls(true); return true;
            case KeyEvent.KEYCODE_MEDIA_REWIND:
                seekBy(-10); setControls(true); return true;
            case KeyEvent.KEYCODE_MEDIA_NEXT:
                if (options.hasNext) close(false, null, true); return true;
            case KeyEvent.KEYCODE_LAST_CHANNEL:
                // touche « chaîne précédente » de certaines télécommandes
                if (options.live && options.hasNext) close(false, null, true); return true;
            case KeyEvent.KEYCODE_CAPTIONS:
                // touche « sous-titres » (télécommande, ou bouton « Audio et sous-titres » du téléphone)
                setControls(true); showTracks(); return true;
            default:
                break;
        }
        if (!controlsVisible) {
            switch (k) {
                case KeyEvent.KEYCODE_DPAD_LEFT:
                case KeyEvent.KEYCODE_DPAD_RIGHT:
                    // commandes masquées : gauche / droite reculent / avancent de 10 s, et la barre prend le focus
                    if (!options.live) {
                        seekBy(k == KeyEvent.KEYCODE_DPAD_LEFT ? -10 : 10);
                        setControls(true);
                        progress.requestFocus();
                    } else setControls(true);
                    return true;
                case KeyEvent.KEYCODE_DPAD_CENTER:
                case KeyEvent.KEYCODE_ENTER:
                    // compte à rebours de fin d'épisode : OK lance l'épisode suivant tout de suite
                    if (nearEnd && options.hasNext) { close(false, null, true); return true; }
                    setControls(true);
                    playButton.requestFocus();
                    return true;
                case KeyEvent.KEYCODE_DPAD_UP:
                case KeyEvent.KEYCODE_DPAD_DOWN:
                    setControls(true);
                    playButton.requestFocus();
                    return true;
                default:
                    break;
            }
        } else {
            scheduleHide();
        }
        return super.dispatchKeyEvent(e);
    }

    // ------------------------------------------------------------------ commandes

    private void togglePlay() {
        if (player == null) return;
        if (player.isPlaying()) {
            player.pause();
            userPaused = true;
        } else {
            userPaused = false;
            // la connexion a été coupée pendant la pause, ou la pause a été longue : rouverte au même endroit
            if (needsReconnect) reconnect();
            else if (pausedTooLong()) reopen(pausedPosition());
            else player.play();
        }
        scheduleHide();
    }

    private TextView seekCountLabel(int side) {
        TextView t = text(20, true, Color.WHITE);
        t.setShadowLayer(dp(6), 0, dp(1), Color.argb(200, 0, 0, 0));
        // au-dessus du bouton -10 s / +10 s (au centre ± 120 dp)
        t.setTranslationX(side * dp(120));
        t.setTranslationY(-dp(64));
        t.setVisibility(View.GONE);
        return t;
    }

    /** Compteur des sauts rapprochés : « +10 », puis « +20 », « +30 »… ; repart de zéro une seconde après. */
    private void showSeekCount(int seconds) {
        if (backCount == null) return;
        if (seekCount != 0 && Integer.signum(seekCount) != Integer.signum(seconds)) seekCount = 0;
        seekCount += seconds;
        TextView show = seekCount > 0 ? forwardCount : backCount, hide = seekCount > 0 ? backCount : forwardCount;
        show.setText((seekCount > 0 ? "+" : "−") + Math.abs(seekCount));
        show.setVisibility(View.VISIBLE);
        hide.setVisibility(View.GONE);
        ui.removeCallbacks(endSeekCount);
        ui.postDelayed(endSeekCount, 1000);
    }

    /** Luminosité de l'écran pour ce lecteur (0 à 1) ; celle du système tant qu'on n'y a pas touché. */
    private float brightness() {
        float b = getWindow().getAttributes().screenBrightness;
        if (b >= 0) return b;
        try {
            // certains appareils comptent au-delà de 255 : jamais plus que le maximum
            return Math.min(1f, android.provider.Settings.System.getInt(getContentResolver(), android.provider.Settings.System.SCREEN_BRIGHTNESS) / 255f);
        } catch (Exception e) {
            return 0.5f;
        }
    }

    /** Change la luminosité (seulement pendant la vidéo : Android remet celle du système en quittant le lecteur). */
    private void setBrightness(float value) {
        float v = Math.max(0.02f, Math.min(1f, value));
        android.view.WindowManager.LayoutParams lp = getWindow().getAttributes();
        lp.screenBrightness = v;
        getWindow().setAttributes(lp);
        updateBrightnessBar(v);
    }

    /** Barre de luminosité affichée (réglage en cours) ou rangée (seul le soleil reste). */
    private void revealBrightness(boolean show) {
        if (brightnessTrack == null || isTv) return;
        ui.removeCallbacks(collapseBrightness);
        if (show) updateBrightnessBar(brightness());
        brightnessTrack.animate().alpha(show ? 1f : 0f).setDuration(200).start();
    }

    private void updateBrightnessBar(float v) {
        if (brightnessFill == null || brightnessTrack == null) return;
        ViewGroup.LayoutParams lp = brightnessFill.getLayoutParams();
        lp.height = Math.round(brightnessTrack.getLayoutParams().height * v);
        brightnessFill.setLayoutParams(lp);
    }

    private void seekBy(int seconds) {
        if (player == null || options.live || !player.isSeekable()) return;
        long base = pendingSeek >= 0 ? pendingSeek : player.getTime();
        long t = Math.max(0, base + seconds * 1000L);
        long len = player.getLength();
        if (len > 0) t = Math.min(t, len - 1000);
        // plusieurs appuis rapprochés (ou touche maintenue) : un seul saut, 250 ms après le dernier
        // le compteur ne compte que les sauts possibles (pas « −30 » à 3 s du début, ni au-delà de la fin)
        boolean moved = Math.abs(t - base) >= 1000;
        pendingSeek = t;
        // la barre reste à la position choisie (la vidéo qui charge ne la ramène pas en arrière entre deux appuis)
        lastUserSeek = System.currentTimeMillis();
        if (moved) showSeekCount(seconds);
        progress.setProgress((int) (t / 1000));
        ui.removeCallbacks(applySeek);
        ui.postDelayed(applySeek, 250);
        scheduleHide();
    }

    private void toggleMute() {
        if (Build.VERSION.SDK_INT >= 23) audio.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_TOGGLE_MUTE, 0);
        updateVolume();
        scheduleHide();
    }

    private void updateVolume() {
        if (volumeBar == null) return;
        volumeBar.setProgress(audio.getStreamVolume(AudioManager.STREAM_MUSIC));
        updateMuteIcon();
    }

    private void updateMuteIcon() {
        boolean silent = audio.getStreamVolume(AudioManager.STREAM_MUSIC) == 0
                || (Build.VERSION.SDK_INT >= 23 && audio.isStreamMute(AudioManager.STREAM_MUSIC));
        muteButton.setImageResource(silent ? R.drawable.nova_ic_volume_off : R.drawable.nova_ic_volume_up);
        muteButton.setContentDescription(s(silent ? R.string.player_unmute : R.string.player_mute));
    }

    private ClipDrawable fillLayer() {
        return new ClipDrawable(round(Color.argb(97, 255, 255, 255), 24), Gravity.START, ClipDrawable.HORIZONTAL);
    }

    /** « Épisode suivant ⏭ » : même texte et même icône que sur l'iPad et le PC. */
    private TextView nextPill(ClipDrawable fill) {
        TextView t = text(16, true, Color.BLACK);
        t.setText(s(R.string.player_next));
        t.setGravity(Gravity.CENTER);
        t.setPadding(dp(18), dp(10), dp(18), dp(10));
        t.setCompoundDrawablesRelativeWithIntrinsicBounds(0, 0, R.drawable.nova_ic_skip_next, 0);
        t.setCompoundDrawablePadding(dp(8));
        GradientDrawable ring = round(Color.TRANSPARENT, 24);
        ring.setStroke(dp(4), Color.rgb(139, 92, 246));
        StateListDrawable focusRing = new StateListDrawable();
        focusRing.addState(new int[]{android.R.attr.state_focused}, ring);
        focusRing.addState(new int[]{}, round(Color.TRANSPARENT, 24));
        if (Build.VERSION.SDK_INT >= 23) t.setForeground(focusRing);
        t.setClickable(true);
        t.setTag(fill);
        return t;
    }

    /** Remplissage de « Épisode suivant » : 0 = bouton blanc normal ; de 0 à 1 = compte à rebours. */
    private void setNextFill(double fill) {
        boolean counting = fill > 0;
        for (TextView t : new TextView[]{nextButton, nextFloat}) {
            if (t == null) continue;
            ClipDrawable layer = (ClipDrawable) t.getTag();
            if (counting != nextCounting || t.getBackground() == null) {
                t.setBackground(counting
                        ? new LayerDrawable(new Drawable[]{round(Color.argb(217, 28, 28, 30), 24), layer})
                        : round(Color.WHITE, 24));
                int c = counting ? Color.WHITE : Color.BLACK;
                t.setTextColor(c);
                if (Build.VERSION.SDK_INT >= 23) t.setCompoundDrawableTintList(ColorStateList.valueOf(c));
            }
            if (counting) layer.setLevel((int) Math.round(Math.min(1, fill) * 10000));
        }
        nextCounting = counting;
    }

    /** Fin d'épisode, commandes masquées : seule la pastille « Épisode suivant » reste, au même endroit. */
    private void updateNextFloat() {
        if (nextFloat == null) return;
        boolean show = options.hasNext && nearEnd && !controlsVisible && !waitingForNext;
        if (show) {
            int[] at = new int[2], base = new int[2];
            nextButton.getLocationInWindow(at);
            ((View) nextFloat.getParent()).getLocationInWindow(base);
            nextFloat.setX(at[0] - base[0] + nextButton.getWidth() - Math.max(nextFloat.getWidth(), nextButton.getWidth()));
            nextFloat.setY(at[1] - base[1]);
        }
        nextFloat.setVisibility(show ? View.VISIBLE : View.GONE);
    }

    /**
     * Touche venue de la télécommande du téléphone (NovaRemotePlugin) : quand la fenêtre audio / sous-titres
     * est ouverte, elle a sa propre fenêtre Android, que les touches simulées n'atteignent pas. On s'y déplace ici.
     */
    boolean remoteKey(int code) {
        PopupWindow popup = tracksPopup;
        if (popup == null || !popup.isShowing()) return false;
        View root = popup.getContentView();
        View cur = root.findFocus();
        switch (code) {
            case KeyEvent.KEYCODE_DPAD_UP:
            case KeyEvent.KEYCODE_DPAD_DOWN: {
                View next = cur == null ? null : cur.focusSearch(code == KeyEvent.KEYCODE_DPAD_UP ? View.FOCUS_UP : View.FOCUS_DOWN);
                if (next != null && isInside(root, next)) {
                    next.requestFocus();
                    next.requestRectangleOnScreen(new android.graphics.Rect(0, 0, next.getWidth(), next.getHeight()));
                }
                return true;
            }
            case KeyEvent.KEYCODE_DPAD_CENTER:
            case KeyEvent.KEYCODE_ENTER:
                if (cur != null) cur.performClick();
                return true;
            case KeyEvent.KEYCODE_BACK:
            case KeyEvent.KEYCODE_CAPTIONS:
                popup.dismiss();
                return true;
            default:
                return true; // gauche / droite, lecture… : rien derrière la fenêtre
        }
    }

    /** Flèche venue du téléphone, que le lecteur n'a pas utilisée : passe au bouton voisin, comme une vraie touche. */
    void remoteMoveFocus(int code) {
        int dir;
        switch (code) {
            case KeyEvent.KEYCODE_DPAD_UP: dir = View.FOCUS_UP; break;
            case KeyEvent.KEYCODE_DPAD_DOWN: dir = View.FOCUS_DOWN; break;
            case KeyEvent.KEYCODE_DPAD_LEFT: dir = View.FOCUS_LEFT; break;
            case KeyEvent.KEYCODE_DPAD_RIGHT: dir = View.FOCUS_RIGHT; break;
            default: return;
        }
        View cur = getCurrentFocus();
        if (cur == null) { playButton.requestFocus(); return; }
        View next = cur.focusSearch(dir);
        if (next != null) next.requestFocus(dir);
    }

    private static boolean isInside(View root, View v) {
        for (android.view.ViewParent p = v.getParent(); p != null; p = p.getParent()) if (p == root) return true;
        return v == root;
    }

    // ------------------------------------------------------------------ choix de la saison et de l'épisode

    /**
     * Fenêtre « Épisodes », sous son bouton : les épisodes d'une saison (par défaut celle en cours), avec en tête
     * « Saisons » pour changer de saison. season = 0 : la liste des saisons ; -1 : la saison de l'épisode en cours.
     * Un épisode choisi ferme cette vidéo ; le lecteur reste ouvert et l'application lui envoie l'épisode.
     */
    private void showEpisodes(int season) {
        if (!options.hasEpisodes() || finished) return;
        if (tracksPopup != null && tracksPopup.isShowing()) return;
        PopupWindow popup = new PopupWindow(this);
        tracksPopup = popup; // la télécommande du téléphone s'y déplace comme dans la fenêtre audio / sous-titres
        ScrollView scroll = new ScrollView(this);
        scroll.setBackground(round(Color.argb(242, 28, 28, 30), 20));
        popup.setContentView(scroll);
        popup.setWidth(dp(360));
        popup.setHeight(ViewGroup.LayoutParams.WRAP_CONTENT);
        popup.setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(Color.TRANSPARENT));
        popup.setFocusable(true);
        popup.setOutsideTouchable(true);
        popup.setOnDismissListener(this::scheduleHide);
        ui.removeCallbacks(hideControls);
        View first = fillEpisodes(popup, scroll, season < 0 ? currentSeason() : season);
        popup.setHeight(episodesHeight(scroll));
        popup.showAsDropDown(episodesButton, 0, dp(10));
        if (first != null) first.requestFocus();
    }

    /** Saison de l'épisode en cours (la première s'il est introuvable). */
    private int currentSeason() {
        for (int i = 0; i < options.epIds.length; i++) if (options.epIds[i].equals(options.currentEpisode)) return options.epSeasons[i];
        return options.epSeasons[0];
    }

    /** Saisons de la série, dans l'ordre de la liste. */
    private List<Integer> seasons() {
        List<Integer> list = new ArrayList<>();
        for (int s : options.epSeasons) if (!list.contains(s)) list.add(s);
        return list;
    }

    /** Remplit la fenêtre : saisons (season = 0) ou épisodes d'une saison. Renvoie la ligne à sélectionner. */
    private View fillEpisodes(PopupWindow popup, ScrollView scroll, int season) {
        LinearLayout list = new LinearLayout(this);
        list.setOrientation(LinearLayout.VERTICAL);
        list.setPadding(0, dp(8), 0, dp(8));
        List<Integer> seasons = seasons();
        View selected = null;
        if (season == 0) {
            TextView head = text(14, true, Color.argb(130, 255, 255, 255));
            head.setText(s(R.string.player_seasons));
            head.setPadding(dp(20), dp(10), dp(20), dp(6));
            list.addView(head);
            int cur = currentSeason();
            for (int sn : seasons) {
                View row = popupRow(list, s(R.string.player_season, sn), sn == cur, v -> switchEpisodes(popup, scroll, sn));
                if (sn == cur) selected = row;
            }
        } else {
            // plusieurs saisons : « ‹ Saisons » en tête, pour en choisir une autre
            View back = null;
            if (seasons.size() > 1) back = popupRow(list, "‹  " + s(R.string.player_seasons), false, v -> switchEpisodes(popup, scroll, 0));
            TextView head = text(14, true, Color.argb(130, 255, 255, 255));
            head.setText(s(R.string.player_season, season));
            head.setPadding(dp(20), dp(10), dp(20), dp(6));
            list.addView(head);
            for (int i = 0; i < options.epIds.length; i++) {
                if (options.epSeasons[i] != season) continue;
                final String id = options.epIds[i];
                boolean on = id.equals(options.currentEpisode);
                View row = popupRow(list, options.epLabels[i], on, v -> {
                    popup.dismiss();
                    if (on || finished) return;
                    pendingGoTo = id;
                    close(false, null, false);
                });
                if (on || selected == null) selected = row;
            }
            if (selected == null) selected = back;
        }
        scroll.removeAllViews();
        scroll.addView(list);
        return selected;
    }

    /** Passe des saisons aux épisodes (ou l'inverse) dans la même fenêtre. */
    private void switchEpisodes(PopupWindow popup, ScrollView scroll, int season) {
        View first = fillEpisodes(popup, scroll, season);
        popup.update(dp(360), episodesHeight(scroll));
        scroll.scrollTo(0, 0);
        if (first != null) {
            first.requestFocus();
            // épisode en cours plus bas dans la liste : on y descend
            scroll.post(() -> first.requestRectangleOnScreen(new android.graphics.Rect(0, 0, first.getWidth(), first.getHeight())));
        }
    }

    /** Hauteur de la fenêtre : celle de la liste, au plus 70 % de l'écran (elle défile au-delà). */
    private int episodesHeight(ScrollView scroll) {
        View list = scroll.getChildAt(0);
        list.measure(View.MeasureSpec.makeMeasureSpec(dp(360), View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));
        int max = (int) (getResources().getDisplayMetrics().heightPixels * 0.7f);
        return Math.min(list.getMeasuredHeight(), max);
    }

    /** Ligne de fenêtre (même allure que les pistes audio / sous-titres) ; on = cochée. */
    private View popupRow(LinearLayout list, String label, boolean on, View.OnClickListener click) {
        TextView row = text(17, on, on ? Color.WHITE : Color.argb(210, 255, 255, 255));
        row.setText((on ? "✓   " : "     ") + label);
        row.setSingleLine(true);
        row.setEllipsize(android.text.TextUtils.TruncateAt.END);
        row.setPadding(dp(16), dp(11), dp(16), dp(11));
        row.setBackground(focusBackground(Color.TRANSPARENT, 12));
        row.setFocusable(true);
        row.setClickable(true);
        row.setOnClickListener(click);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.setMargins(dp(8), 0, dp(8), 0);
        list.addView(row, lp);
        return row;
    }

    /** Fenêtre audio / sous-titres : comme le menu de l'iPad, sous son bouton (« Audio », puis « Sous-titres »). */
    private void showTracks() {
        if (player == null) return;
        LinearLayout list = new LinearLayout(this);
        list.setOrientation(LinearLayout.VERTICAL);
        list.setPadding(0, dp(8), 0, dp(8));
        if (tracksPopup != null && tracksPopup.isShowing()) return;
        PopupWindow popup = new PopupWindow(this);
        tracksPopup = popup;
        View first = addTrackSection(list, popup, s(R.string.player_audio), player.getAudioTracks(), player.getAudioTrack(), true);
        View firstSub = addTrackSection(list, popup, s(R.string.player_subtitles), player.getSpuTracks(), player.getSpuTrack(), false);
        if (first == null) first = firstSub;
        View delay = addAudioDelay(list);
        View sleep = addSleepTimer(list);
        if (first == null) first = delay != null ? delay : sleep;
        ScrollView scroll = new ScrollView(this);
        scroll.addView(list);
        scroll.setBackground(round(Color.argb(242, 28, 28, 30), 20));
        popup.setContentView(scroll);
        popup.setWidth(dp(320));
        popup.setHeight(ViewGroup.LayoutParams.WRAP_CONTENT);
        popup.setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(Color.TRANSPARENT));
        popup.setFocusable(true); // télécommande : les flèches se déplacent dans la fenêtre
        popup.setOutsideTouchable(true);
        popup.setOnDismissListener(this::scheduleHide);
        ui.removeCallbacks(hideControls);
        popup.showAsDropDown(tracksButton, dp(44) - dp(320), dp(10));
        if (first != null) first.requestFocus();
    }

    private TextView sectionTitle(LinearLayout list, int title) {
        TextView head = text(14, true, Color.argb(130, 255, 255, 255));
        head.setText(s(title));
        head.setPadding(dp(20), dp(10), dp(20), dp(6));
        list.addView(head);
        return head;
    }

    private TextView menuRow(String label) {
        TextView row = text(17, false, Color.argb(230, 255, 255, 255));
        row.setText(label);
        row.setPadding(dp(16), dp(11), dp(16), dp(11));
        row.setBackground(focusBackground(Color.TRANSPARENT, 12));
        row.setFocusable(true);
        row.setClickable(true);
        return row;
    }

    /** « −0,1 s · 0,0 s · +0,1 s » : son en avance ou en retard sur l'image (pas pendant une diffusion). */
    private View addAudioDelay(LinearLayout list) {
        if (castTarget != null) return null;
        sectionTitle(list, R.string.player_audio_delay);
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        TextView minus = menuRow(delayLabel(-DELAY_STEP).replace("-", "−")), plus = menuRow(delayLabel(DELAY_STEP)), value = text(17, true, Color.WHITE);
        value.setGravity(Gravity.CENTER);
        Runnable show = () -> value.setText(delayLabel(audioDelayUs));
        show.run();
        View.OnClickListener change = v -> {
            long d = audioDelayUs + (v == plus ? DELAY_STEP : -DELAY_STEP);
            audioDelayUs = Math.max(-DELAY_MAX, Math.min(DELAY_MAX, d));
            final MediaPlayer p = player;
            final long us = audioDelayUs;
            if (p != null) vlc(() -> p.setAudioDelay(us));
            show.run();
        };
        minus.setOnClickListener(change);
        plus.setOnClickListener(change);
        row.addView(minus, new LinearLayout.LayoutParams(-2, -2));
        row.addView(value, new LinearLayout.LayoutParams(0, -2, 1));
        row.addView(plus, new LinearLayout.LayoutParams(-2, -2));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.setMargins(dp(8), 0, dp(8), 0);
        list.addView(row, lp);
        return minus;
    }

    /** « +0,3 s » en français, « +0.3 s » en anglais */
    private String delayLabel(long us) {
        double sec = us / 1_000_000.0;
        return (sec > 0 ? "+" : "") + String.format("fr".equals(options.uiLang) ? Locale.FRANCE : Locale.US, "%.1f s", sec);
    }

    /** « Minuterie de veille » : chaque appui passe au choix suivant (désactivée, 15 min… 2 h). */
    private View addSleepTimer(LinearLayout list) {
        sectionTitle(list, R.string.player_sleep);
        TextView row = menuRow(sleepLabel());
        row.setOnClickListener(v -> {
            long left = sleepAt == 0 ? 0 : sleepAt - System.currentTimeMillis();
            // le choix suivant celui en cours (une minuterie entamée compte pour son palier)
            int next = 0;
            for (int i = 0; i < SLEEP_STEPS.length; i++) {
                if (left <= 0 ? SLEEP_STEPS[i] == 0 : left <= SLEEP_STEPS[i] * 60_000L) { next = (i + 1) % SLEEP_STEPS.length; break; }
            }
            int minutes = SLEEP_STEPS[next];
            sleepAt = minutes == 0 ? 0 : System.currentTimeMillis() + minutes * 60_000L;
            scheduleSleep();
            row.setText(sleepLabel());
        });
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.setMargins(dp(8), 0, dp(8), 0);
        list.addView(row, lp);
        return row;
    }

    private String sleepLabel() {
        long left = sleepAt == 0 ? 0 : sleepAt - System.currentTimeMillis();
        if (left <= 0) return s(R.string.player_sleep_off);
        return s(R.string.player_sleep_in, (int) Math.ceil(left / 60_000.0));
    }

    private void scheduleSleep() {
        ui.removeCallbacks(sleepTimer);
        if (sleepAt == 0) return;
        // vérifiée chaque minute (une heure système changée entre-temps ne la décale pas de beaucoup)
        ui.postDelayed(sleepTimer, Math.max(1000, Math.min(60_000, sleepAt - System.currentTimeMillis())));
    }

    /** Un titre de section puis ses pistes ; renvoie la piste choisie (pour la télécommande). */
    private View addTrackSection(LinearLayout list, PopupWindow popup, String title, MediaPlayer.TrackDescription[] tracks, int current, boolean audioSection) {
        if (tracks == null || tracks.length == 0) return null;
        TextView head = text(14, true, Color.argb(130, 255, 255, 255));
        head.setText(title);
        head.setPadding(dp(20), dp(10), dp(20), dp(6));
        list.addView(head);
        if (!audioSection && castTarget != null) {
            // diffusion : VLC n'envoie à la télé que l'image et le son, jamais les sous-titres (limite de VLC 3)
            TextView note = text(14, false, Color.argb(220, 252, 211, 77));
            note.setText(s(R.string.player_subs_no_cast));
            note.setPadding(dp(20), 0, dp(20), dp(8));
            list.addView(note);
        }
        View selected = null;
        for (MediaPlayer.TrackDescription t : tracks) {
            boolean on = t.id == current;
            if (audioSection && t.id < 0) continue; // comme sur PC et iPad : pas de « son désactivé » ici
            TextView row = text(17, on, on ? Color.WHITE : Color.argb(210, 255, 255, 255));
            row.setText((on ? "✓   " : "     ") + (t.id < 0 ? s(R.string.player_subs_off) : trackLabel(t.name, t.id)));
            row.setPadding(dp(16), dp(11), dp(16), dp(11));
            row.setBackground(focusBackground(Color.TRANSPARENT, 12));
            row.setFocusable(true);
            row.setClickable(true);
            row.setOnClickListener(v -> {
                if (audioSection) { chosenAudio = t.id; player.setAudioTrack(t.id); }
                else { chosenSub = t.id; player.setSpuTrack(t.id); }
                popup.dismiss();
                // diffusion : le son envoyé à la télé est fixé au démarrage ; on relance la vidéo au même endroit avec la
                // piste choisie (startMedia). Inutile pour les sous-titres : VLC ne les envoie jamais à la télé
                if (audioSection && castTarget != null && !finished) startMedia(options.live ? 0 : lastPosition);
            });
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
            lp.setMargins(dp(8), 0, dp(8), 0);
            list.addView(row, lp);
            if (on) selected = row;
        }
        return selected;
    }

    // ------------------------------------------------------------------ diffusion (Chromecast…)

    /** Cherche les écrans de diffusion sur le Wi-Fi (téléphones et tablettes seulement, pas les box TV). */
    private void startCastDiscovery() {
        if (getPackageManager().hasSystemFeature(PackageManager.FEATURE_LEANBACK)) return;
        try {
            WifiManager wifi = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wifi != null) {
                multicastLock = wifi.createMulticastLock("nova-cast");
                multicastLock.setReferenceCounted(false);
                multicastLock.acquire();
            }
            RendererDiscoverer.Description[] list = RendererDiscoverer.list(libVLC);
            if (list == null) return;
            for (RendererDiscoverer.Description d : list) {
                RendererDiscoverer rd = new RendererDiscoverer(libVLC, d.name);
                rd.setEventListener(this::onRendererEvent);
                if (rd.start()) discoverers.add(rd); else rd.release();
            }
        } catch (Exception ignored) {
            // sans recherche, la lecture marche normalement sur cet écran
        }
    }

    private void onRendererEvent(RendererDiscoverer.Event e) {
        RendererItem item = e.getItem();
        if (item == null || castButton == null) return;
        if (e.type == RendererDiscoverer.Event.ItemAdded) {
            if (!renderers.contains(item) && item.retain()) renderers.add(item);
        } else if (e.type == RendererDiscoverer.Event.ItemDeleted) {
            // l'appareil de la diffusion en cours a disparu (télé éteinte) : retour sur cet écran
            if (item.equals(castTarget)) castFailed();
            int i = renderers.indexOf(item);
            if (i >= 0) renderers.remove(i).release();
        }
        castButton.setVisibility(renderers.isEmpty() && castTarget == null ? View.GONE : View.VISIBLE);
        updateFocusLinks();
    }

    private void stopCastDiscovery() {
        for (RendererDiscoverer rd : discoverers) {
            try { rd.setEventListener(null); rd.stop(); rd.release(); } catch (Exception ignored) { }
        }
        discoverers.clear();
        for (RendererItem r : renderers) r.release();
        renderers.clear();
        if (multicastLock != null && multicastLock.isHeld()) multicastLock.release();
        multicastLock = null;
    }

    /** Fenêtre « Diffuser sur » : cet écran, puis les appareils trouvés (comme la fenêtre audio / sous-titres). */
    private void showCast() {
        if (player == null) return;
        LinearLayout list = new LinearLayout(this);
        list.setOrientation(LinearLayout.VERTICAL);
        list.setPadding(0, dp(8), 0, dp(8));
        PopupWindow popup = new PopupWindow(this);
        TextView head = text(14, true, Color.argb(130, 255, 255, 255));
        head.setText(s(R.string.player_cast_to));
        head.setPadding(dp(20), dp(10), dp(20), dp(6));
        list.addView(head);
        View selected = castRow(list, popup, null, s(R.string.player_this_device));
        for (RendererItem r : renderers) {
            View row = castRow(list, popup, r, r.displayName);
            if (r.equals(castTarget)) selected = row;
        }
        ScrollView scroll = new ScrollView(this);
        scroll.addView(list);
        scroll.setBackground(round(Color.argb(242, 28, 28, 30), 20));
        popup.setContentView(scroll);
        popup.setWidth(dp(320));
        popup.setHeight(ViewGroup.LayoutParams.WRAP_CONTENT);
        popup.setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(Color.TRANSPARENT));
        popup.setFocusable(true);
        popup.setOutsideTouchable(true);
        popup.setOnDismissListener(this::scheduleHide);
        ui.removeCallbacks(hideControls);
        popup.showAsDropDown(castButton, dp(44) - dp(320), dp(10));
        if (selected != null) selected.requestFocus();
    }

    private View castRow(LinearLayout list, PopupWindow popup, RendererItem item, String label) {
        boolean on = item == null ? castTarget == null : item.equals(castTarget);
        TextView row = text(17, on, on ? Color.WHITE : Color.argb(210, 255, 255, 255));
        row.setText((on ? "✓   " : "     ") + label);
        row.setPadding(dp(16), dp(11), dp(16), dp(11));
        row.setBackground(focusBackground(Color.TRANSPARENT, 12));
        row.setFocusable(true);
        row.setClickable(true);
        row.setOnClickListener(v -> { popup.dismiss(); castTo(item); });
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.setMargins(dp(8), 0, dp(8), 0);
        list.addView(row, lp);
        return row;
    }

    /** Envoie la vidéo sur l'appareil choisi (null : retour sur cet écran), au même endroit de la vidéo. */
    private void castTo(RendererItem item) {
        if (player == null || finished) return;
        if (item == null ? castTarget == null : item.equals(castTarget)) return;
        castTarget = item;
        // diffusion : le téléphone envoie la vidéo à la télé ; un service au premier plan l'empêche de s'endormir
        if (item != null) CastService.start(this, item.displayName, options.uiLang); else CastService.stop(this);
        if (item != null) castView.setText(s(R.string.player_playing_on, item.displayName));
        castView.setVisibility(item != null ? View.VISIBLE : View.GONE);
        castButton.setColorFilter(item != null ? Color.rgb(192, 132, 252) : Color.WHITE);
        castButton.setVisibility(renderers.isEmpty() && castTarget == null ? View.GONE : View.VISIBLE);
        updateFocusLinks();
        applyCastRemote();
        // VLC applique le changement d'écran au prochain démarrage : on relance la vidéo là où elle en est
        final MediaPlayer p = player;
        vlc(() -> p.setRenderer(item));
        startMedia(options.live ? 0 : lastPosition);
    }

    /**
     * Diffusion : le téléphone devient la télécommande de la télé. Commandes toujours affichées, boutons plus
     * grands, « Arrêter la diffusion » ; pas de barre de volume (c'est celui de la télé qui compte).
     */
    private void applyCastRemote() {
        boolean on = castTarget != null;
        float scale = on ? 1.3f : 1f;
        centreRow.setScaleX(scale);
        centreRow.setScaleY(scale);
        stopCastButton.setVisibility(on ? View.VISIBLE : View.GONE);
        volumePill.setVisibility(on || audio.isVolumeFixed() ? View.GONE : View.VISIBLE);
        setControls(true);
    }

    /** Diffusion impossible ou interrompue : la vidéo revient sur cet écran, avec un message. */
    private void castFailed() {
        castTo(null);
        castView.setText(s(R.string.player_cast_stopped));
        castView.setVisibility(View.VISIBLE);
        ui.postDelayed(() -> { if (castTarget == null) castView.setVisibility(View.GONE); }, 4000);
    }

    // ------------------------------------------------------------------ VLC

    private void vlc(Runnable r) {
        if (!vlcThread.isShutdown()) vlcThread.execute(r);
    }

    private void startMedia(double startAt) {
        tracksApplied = false;
        Media media = new Media(libVLC, Uri.parse(options.url));
        media.setHWDecoderEnabled(true, false);
        media.addOption(":network-caching=" + (options.live ? 2000 : 3000));
        if (options.audioLanguages != null && !options.audioLanguages.isEmpty()) media.addOption(":audio-language=" + options.audioLanguages);
        if (options.subtitleLanguages != null && !options.subtitleLanguages.isEmpty()) media.addOption(":sub-language=" + options.subtitleLanguages);
        // pistes choisies dans le menu (reconnexion, diffusion) : prises dès l'ouverture, avant les langues préférées
        if (chosenAudio != null && chosenAudio >= 0) media.addOption(":audio-track-id=" + chosenAudio);
        if (chosenSub != null) media.addOption(chosenSub >= 0 ? ":sub-track-id=" + chosenSub : ":sub-language=none");
        if (!options.live && startAt > 1) media.addOption(":start-time=" + String.format(Locale.US, "%.1f", startAt));
        final MediaPlayer p = player;
        if (p == null) return;
        vlc(() -> {
            p.setMedia(media);
            media.release();
            p.play();
        });
    }

    private void onVlcEvent(MediaPlayer.Event e) {
        if (finished || player == null) return;
        switch (e.type) {
            case MediaPlayer.Event.Opening:
                spinner.setVisibility(View.VISIBLE);
                break;
            case MediaPlayer.Event.Buffering:
                spinner.setVisibility(e.getBuffering() < 100f ? View.VISIBLE : View.GONE);
                break;
            case MediaPlayer.Event.Playing:
                // démarrée pendant que l'app est en arrière-plan (chargement, épisode suivant, reprise) : en pause
                if (inBackground && castTarget == null) { player.pause(); userPaused = true; }
                spinner.setVisibility(View.GONE);
                reconnecting = false;
                pausedSince = 0;
                playButton.setImageResource(R.drawable.nova_ic_pause);
                if (!tracksApplied) applyTracks();
                if (audioDelayUs != 0) player.setAudioDelay(audioDelayUs);
                if (!hasPlayed) { hasPlayed = true; scheduleHide(); }
                break;
            case MediaPlayer.Event.Paused:
                if (pausedSince == 0) pausedSince = SystemClock.elapsedRealtime();
                playButton.setImageResource(R.drawable.nova_ic_play);
                setControls(true);
                // pause (à la télécommande, app quittée, projecteur éteint) : la position est enregistrée tout de suite
                reportNow();
                break;
            case MediaPlayer.Event.TimeChanged:
                timeChanged();
                break;
            case MediaPlayer.Event.EndReached:
                // vraie fin seulement après une vraie lecture : un flux refusé d'emblée n'est pas « vu »
                // et n'enchaîne pas l'épisode suivant (il est signalé comme indisponible). Seulement dans les 30 dernières
                // secondes, comme sur PC et iPad : une coupure à 1 h 50 d'un film de 2 h donne aussi « fini »
                if (!options.live && hasPlayed && (lastDuration <= 0 || lastPosition >= lastDuration - Math.max(30, lastDuration * 0.02))) close(true, null, false);
                else connectionLost(false); // le direct ne finit pas tout seul : la connexion a lâché
                break;
            case MediaPlayer.Event.EncounteredError:
                // diffusion : à la fin de la vidéo, le Chromecast ferme sa session et VLC le signale souvent comme une
                // erreur. Tout près de la fin, c'est une vraie fin : l'épisode suivant part, toujours sur la télé
                if (castTarget != null && !options.live && hasPlayed && nearEndOfVideo()) { close(true, null, false); break; }
                // diffusion refusée ou appareil éteint : retour sur cet écran, au même endroit
                if (castTarget != null) { castFailed(); break; }
                connectionLost(true);
                break;
            default:
                break;
        }
    }

    /** Dernière position connue dans les 30 dernières secondes (ou 95 %) de la vidéo. */
    private boolean nearEndOfVideo() {
        return lastDuration > 0 && (lastDuration - lastPosition <= 30 || lastPosition >= lastDuration * 0.95);
    }

    /** Pistes de départ : celles choisies dans le menu (après une reconnexion), sinon aucun sous-titre si demandé. */
    private void applyTracks() {
        tracksApplied = true;
        if (chosenAudio != null) player.setAudioTrack(chosenAudio);
        if (chosenSub != null) player.setSpuTrack(chosenSub);
        else if ("none".equals(options.subtitleLanguages) && player.getSpuTrack() != -1) player.setSpuTrack(-1);
    }

    private void timeChanged() {
        spinner.setVisibility(View.GONE);
        double position = player.getTime() / 1000.0, duration = player.getLength() / 1000.0;
        if (duration > 0) { lastPosition = position; lastDuration = duration; }
        // pas de saut de la barre juste après un déplacement à la télécommande
        if (!scrubbing && duration > 0 && System.currentTimeMillis() - lastUserSeek > 1500) {
            progress.setMax((int) duration);
            progress.setProgress((int) position);
        }
        if (duration > 0) {
            elapsedView.setText(format(position));
            remainingView.setText("−" + format(Math.max(0, duration - position)));
            if (progress.getMax() != (int) duration) progress.setMax((int) duration);
        }
        // fin d'épisode : sans afficher les commandes, seule la pastille « Épisode suivant » apparaît et se remplit
        // (OK la lance tout de suite) ; pleine = fin de l'épisode, le suivant démarre
        double left = duration - position;
        boolean near = options.hasNext && duration > 0 && left <= NEXT_COUNTDOWN;
        if (near != nearEnd) { nearEnd = near; updateNextFloat(); }
        setNextFill(near && options.autoNext ? 1 - left / NEXT_COUNTDOWN : 0);
        if (System.currentTimeMillis() - lastReport >= 5000 && duration > 0) report(position, duration, false);
    }

    // ------------------------------------------------------------------ position enregistrée

    /** Position gardée par le lecteur lui-même : si Android ferme l'application pendant la lecture ou la pause
     *  (bouton Accueil, appareil éteint, mémoire pleine sur une box), elle la récupère au démarrage suivant
     *  (NovaPlayerPlugin.takeSaved). */
    static final String SAVED = "nova_player_position";

    /** Envoie la position à l'application et la garde ; « now » : écrite sur le disque tout de suite. */
    private void report(double position, double duration, boolean now) {
        lastReport = System.currentTimeMillis();
        save(options.sid, position, duration, now);
        if (events != null) events.onProgress(options.sid, position, duration, now);
    }

    /** Position exacte du moment (pause, app quittée). */
    private void reportNow() {
        // rien encore lu (vidéo qui démarre, mise en pause d'office en arrière-plan) : pas de position à garder,
        // sinon la reprise repartirait de zéro
        if (player == null || finished || options.live || !hasPlayed || lastDuration <= 0) return;
        double position = player.getTime() / 1000.0;
        if (position > 0) lastPosition = position;
        report(lastPosition, lastDuration, true);
    }

    private void save(String sid, double position, double duration, boolean now) {
        if (options.live || duration <= 0) return;
        android.content.SharedPreferences.Editor e = getSharedPreferences(SAVED, Context.MODE_PRIVATE).edit()
                .putString("sid", sid)
                .putLong("position", Math.round(position * 1000))
                .putLong("duration", Math.round(duration * 1000))
                .putLong("at", System.currentTimeMillis());
        if (now) e.commit(); else e.apply();
    }

    private void connectionLost(boolean error) {
        // rien n'a encore été lu : le flux est indisponible, inutile d'insister
        if (!hasPlayed) { close(false, s(R.string.player_error_play), false); return; }
        long now = System.currentTimeMillis();
        if (now - lastReconnect > 60000) reconnects = 0;
        if (reconnects >= 3) { close(false, s(R.string.player_error_lost), false); return; }
        if (userPaused) { needsReconnect = true; spinner.setVisibility(View.GONE); return; } // reprise à la lecture
        reconnect();
    }

    /** Connexion coupée : la vidéo est rouverte (3 essais par minute au plus, voir connectionLost). */
    private void reconnect() {
        reconnects++;
        lastReconnect = System.currentTimeMillis();
        reopen(lastPosition);
    }

    /** En pause depuis plus de LONG_PAUSE_MS (pas pendant une diffusion : la télé garde sa propre connexion). */
    private boolean pausedTooLong() {
        return castTarget == null && pausedSince > 0 && SystemClock.elapsedRealtime() - pausedSince >= LONG_PAUSE_MS;
    }

    /** Endroit où l'image est arrêtée : un saut ±10 s pas encore envoyé compris. */
    private double pausedPosition() {
        if (pendingSeek >= 0) { ui.removeCallbacks(applySeek); double at = pendingSeek / 1000.0; pendingSeek = -1; return at; }
        return player != null && player.getTime() > 1000 ? player.getTime() / 1000.0 : lastPosition;
    }

    /** Rouvre la vidéo à « at » (le direct reprend en direct), avec un lecteur VLC neuf. */
    private void reopen(double at) {
        reconnecting = true;
        needsReconnect = false;
        pausedSince = 0;
        spinner.setVisibility(View.VISIBLE);
        // lecteur neuf, comme pour un nouvel épisode (load) : relancé, l'ancien pouvait rester muet avec OpenSL ES.
        // Pendant une diffusion, le même lecteur garde la télé choisie.
        final MediaPlayer old = player;
        if (old != null && libVLC != null && castTarget == null) {
            old.setEventListener(null);
            old.detachViews();
            player = newPlayer();
            vlc(() -> { old.stop(); old.release(); });
        }
        startMedia(options.live ? 0 : at);
    }

    // ------------------------------------------------------------------ fin et enchaînement

    boolean isWaitingForNext() { return waitingForNext && !closedForGood; }

    /** Fin d'une vidéo. Pour un épisode suivi d'un autre, le lecteur reste ouvert : load() lance le suivant. */
    void close(boolean eof, String error, boolean next) {
        if (finished) return;
        finished = true;
        ui.removeCallbacks(hideControls);
        // un saut ±10 s encore en attente ne doit pas s'appliquer à l'épisode suivant
        ui.removeCallbacks(applySeek);
        pendingSeek = -1;
        endSeekCount.run();
        double duration = lastDuration, position = eof ? lastDuration : lastPosition;
        String goTo = error == null ? pendingGoTo : null;
        pendingGoTo = null;
        final MediaPlayer p = player;
        if (p != null) vlc(p::stop);
        boolean keepOpen = error == null && !closedForGood && !isFinishing()
                && (goTo != null || (options.hasNext && !options.live && (next || (eof && options.autoNext))));
        if (keepOpen) beginWaitingForNext();
        // gardée aussi par le lecteur : si l'application est fermée à ce moment, elle la retrouve au démarrage
        save(options.sid, position, duration, true);
        // signalé tout de suite (avec la vraie position), même si une autre lecture remplace celle-ci
        if (events != null) {
            if (error != null) events.onError(options.sid, error);
            events.onExit(options.sid, position, duration, eof, next, goTo);
        }
        if (!keepOpen) dismissForGood();
    }

    /** Ferme pour de bon, y compris pendant l'attente de l'épisode suivant. */
    void closeForGood() {
        if (!finished) close(false, null, false); else dismissForGood();
    }

    private void beginWaitingForNext() {
        waitingForNext = true;
        setControls(false);
        spinner.setVisibility(View.VISIBLE);
        waitingView.setVisibility(View.VISIBLE);
        // si l'épisode suivant n'arrive pas, on rend la main ; pendant une diffusion, le téléphone est souvent
        // en veille et l'application répond plus lentement : on attend plus longtemps avant d'arrêter la diffusion
        ui.postDelayed(waitTimeout, castTarget != null ? 30000 : 10000);
    }

    /** Épisode suivant, dans le même lecteur. */
    void load(Options next) {
        ui.removeCallbacks(waitTimeout);
        waitingForNext = false;
        waitingView.setVisibility(View.GONE);
        options = next;
        res = localized(this, next.uiLang).getResources();
        finished = false;
        hasPlayed = false;
        lastPosition = 0;
        lastDuration = 0;
        lastReport = 0;
        nearEnd = false;
        chosenAudio = null;
        chosenSub = null;
        reconnects = 0;
        reconnecting = false;
        userPaused = false;
        needsReconnect = false;
        pausedSince = 0;
        applyOptionsToUi();
        updateNextFloat();
        spinner.setVisibility(View.VISIBLE);
        // lecteur neuf pour chaque épisode : avec la sortie son OpenSL ES, un lecteur arrêté puis relancé restait
        // muet (épisode suivant, épisode choisi dans la liste). L'ancien est libéré après son arrêt (close).
        final MediaPlayer old = player;
        if (old != null && libVLC != null) {
            old.setEventListener(null);
            old.detachViews();
            player = newPlayer();
            vlc(old::release);
        }
        // diffusion en cours : l'épisode suivant part sur le même appareil (télé), pas sur le téléphone
        final MediaPlayer p = player;
        final RendererItem target = castTarget;
        if (p != null && target != null) vlc(() -> p.setRenderer(target));
        startMedia(options.startAt);
        setControls(true); // le titre du nouvel épisode, quelques secondes
    }

    private void dismissForGood() {
        if (closedForGood) return;
        closedForGood = true;
        waitingForNext = false;
        ui.removeCallbacks(waitTimeout);
        if (current == this) current = null;
        finish();
    }

    // langue d'une piste (nom anglais donné par VLC, ou code) → son nom dans la langue de l'application
    private static final java.util.Map<String, Integer> LANGS = new java.util.HashMap<>();
    static {
        Object[][] names = {
            {"english", R.string.lang_en}, {"french", R.string.lang_fr}, {"german", R.string.lang_de}, {"spanish", R.string.lang_es},
            {"italian", R.string.lang_it}, {"portuguese", R.string.lang_pt}, {"dutch", R.string.lang_nl}, {"arabic", R.string.lang_ar},
            {"turkish", R.string.lang_tr}, {"japanese", R.string.lang_ja}, {"russian", R.string.lang_ru}, {"polish", R.string.lang_pl},
            {"chinese", R.string.lang_zh}, {"korean", R.string.lang_ko}, {"swedish", R.string.lang_sv}, {"danish", R.string.lang_da},
            {"norwegian", R.string.lang_no}, {"finnish", R.string.lang_fi}, {"greek", R.string.lang_el}, {"hebrew", R.string.lang_he},
            {"hindi", R.string.lang_hi}, {"romanian", R.string.lang_ro}, {"hungarian", R.string.lang_hu}, {"czech", R.string.lang_cs},
            {"fr", R.string.lang_fr}, {"fre", R.string.lang_fr}, {"fra", R.string.lang_fr}, {"en", R.string.lang_en}, {"eng", R.string.lang_en},
            {"de", R.string.lang_de}, {"ger", R.string.lang_de}, {"deu", R.string.lang_de}, {"es", R.string.lang_es}, {"spa", R.string.lang_es},
            {"it", R.string.lang_it}, {"ita", R.string.lang_it}, {"pt", R.string.lang_pt}, {"por", R.string.lang_pt}, {"ar", R.string.lang_ar}, {"ara", R.string.lang_ar},
        };
        for (Object[] n : names) LANGS.put((String) n[0], (Integer) n[1]);
    }

    /** Nom de piste lisible, comme sur PC : « Français », « Anglais · Commentaires », « Sous-titres codés 1 »… */
    private String trackLabel(String raw, int id) {
        if (raw == null || raw.trim().isEmpty()) return s(R.string.player_track, id);
        String title = raw.trim(), lang = null;
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("^(.*?)\\s*-\\s*\\[([^\\]]+)\\]\\s*$").matcher(title);
        if (m.matches()) { title = m.group(1).trim(); lang = m.group(2).trim(); }
        String lower = title.toLowerCase(Locale.ROOT);
        if (lower.startsWith("closed captions")) return s(R.string.player_cc) + title.substring("closed captions".length());
        if (lower.matches("(track|piste)\\s*\\d+")) title = "";
        Integer known = lang == null ? null : LANGS.get(lang.toLowerCase(Locale.ROOT));
        String name = lang == null ? null : known != null ? s(known) : lang;
        if (name == null) return title.isEmpty() ? s(R.string.player_track, id) : title;
        if (title.isEmpty() || lower.contains(lang.toLowerCase(Locale.ROOT)) || lower.contains(name.toLowerCase(Locale.ROOT))) return name;
        return name + " · " + title;
    }

    private static String format(double seconds) {
        int s = (int) Math.max(0, seconds);
        return s >= 3600
                ? String.format(Locale.US, "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60)
                : String.format(Locale.US, "%d:%02d", s / 60, s % 60);
    }
}
