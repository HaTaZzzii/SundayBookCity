package cn.aisunna.weekend;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;

import java.util.Comparator;
import java.util.Set;

/** Foreground playback with the user's Android TTS engine. All state is owned by the main thread. */
final class OfflineSpeech {
    interface Listener { void event(String event, String id, boolean available); }

    private final Context context;
    private final Listener listener;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final AudioManager audio;
    private final AudioAttributes attributes = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build();
    private final AudioFocusRequest focus;
    private final Runnable releaseFocus = this::abandonFocus;
    private final Runnable initTimeout = () -> finishInit(false);
    private boolean focused, initializing;
    private TextToSpeech engine;
    private long generation, sequence;
    private String activeToken, activeId;

    OfflineSpeech(Context context, Listener listener, Runnable interrupt) {
        this.context = context;
        this.listener = listener;
        audio = context.getSystemService(AudioManager.class);
        focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(attributes)
                .setWillPauseWhenDucked(true)
                .setOnAudioFocusChangeListener(change -> {
                    if (focused && change < 0) interrupt.run();
                }, main).build();
    }

    void init() {
        if (initializing) return;
        if (engine != null) {
            listener.event("ready", "", true);
            return;
        }
        initializing = true;
        long attempt = ++generation;
        main.postDelayed(initTimeout, 8000);
        try {
            // Some engines invoke onInit synchronously inside their constructor.
            engine = new TextToSpeech(context, status -> main.post(() -> {
                if (attempt != generation || !initializing) return;
                boolean available;
                try {
                    available = status == TextToSpeech.SUCCESS && configureVoice();
                } catch (RuntimeException unavailable) {
                    available = false;
                }
                finishInit(available);
            }));
        } catch (RuntimeException unavailable) {
            finishInit(false);
        }
    }

    private void finishInit(boolean available) {
        if (!initializing) return;
        main.removeCallbacks(initTimeout);
        initializing = false;
        if (!available) close();
        listener.event("ready", "", available);
    }

    private static boolean offlineChinese(Voice voice) {
        if (voice == null || voice.getLocale() == null || voice.isNetworkConnectionRequired()) return false;
        String language = voice.getLocale().getLanguage();
        Set<String> features = voice.getFeatures();
        return ("zh".equals(language) || "cmn".equals(language))
                && features != null && !features.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED);
    }

    private boolean configureVoice() {
        Set<Voice> voices = engine.getVoices();
        if (voices == null) return false;
        // setLanguage alone can select a network voice or start a voice pack download.
        Comparator<Voice> preferred = Comparator
                .comparing((Voice v) -> !"CN".equals(v.getLocale().getCountry()))
                .thenComparing(Comparator.comparingInt(Voice::getQuality).reversed())
                .thenComparingInt(Voice::getLatency).thenComparing(Voice::getName);
        boolean selected = voices.stream().filter(OfflineSpeech::offlineChinese).sorted(preferred)
                .anyMatch(v -> engine.setVoice(v) == TextToSpeech.SUCCESS && offlineChinese(engine.getVoice()));
        if (!selected || engine.setAudioAttributes(attributes) != TextToSpeech.SUCCESS) return false;
        return engine.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override public void onStart(String token) { progress(token, "start"); }
            @Override public void onDone(String token) { progress(token, "done"); }
            @Override public void onError(String token) { progress(token, "error"); }
            @Override public void onStop(String token, boolean interrupted) { progress(token, "error"); }
        }) == TextToSpeech.SUCCESS;
    }

    void say(String text, double rate, String id) {
        if (activeToken != null) stop();
        if (engine == null || initializing || text == null || text.trim().isEmpty()
                || text.length() > TextToSpeech.getMaxSpeechInputLength()
                || !Double.isFinite(rate) || id == null || id.isEmpty()) {
            listener.event("error", id == null ? "" : id, false);
            return;
        }
        main.removeCallbacks(releaseFocus);
        try {
            if (!focused) focused = audio != null &&
                    audio.requestAudioFocus(focus) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
            if (!focused) {
                listener.event("error", id, false);
                return;
            }
            // Internal tokens keep delayed callbacks from a cancelled utterance out of a retry.
            activeToken = Long.toString(++sequence);
            activeId = id;
            float speed = (float) Math.max(0.7, Math.min(2.0, rate));
            if (offlineChinese(engine.getVoice()) && engine.setSpeechRate(speed) == TextToSpeech.SUCCESS
                    && engine.speak(text, TextToSpeech.QUEUE_FLUSH, null, activeToken) == TextToSpeech.SUCCESS) return;
        } catch (RuntimeException unavailable) {
            // The selected service may have been disabled since it was initialized.
        }
        close();
        listener.event("error", id, false);
    }

    private void progress(String token, String event) {
        main.post(() -> {
            if (activeToken == null || !activeToken.equals(token)) return;
            String id = activeId;
            if ("done".equals(event)) {
                activeToken = activeId = null;
                // Keep focus across the short WebView round trip between sentences.
                main.postDelayed(releaseFocus, 800);
            } else if ("error".equals(event)) {
                close();
            }
            listener.event(event, id, false);
        });
    }

    private void abandonFocus() {
        main.removeCallbacks(releaseFocus);
        if (!focused) return;
        focused = false;
        try { audio.abandonAudioFocusRequest(focus); } catch (RuntimeException ignored) {}
    }

    void stop() {
        if (activeToken != null) {
            activeToken = activeId = null;
            try { engine.stop(); } catch (RuntimeException ignored) {}
        }
        abandonFocus();
        if (initializing) releaseEngine();
    }

    private void releaseEngine() {
        generation++;
        main.removeCallbacks(initTimeout);
        initializing = false;
        if (engine != null) {
            try { engine.shutdown(); } catch (RuntimeException ignored) {}
            engine = null;
        }
    }

    void close() {
        stop();
        if (engine != null) releaseEngine();
    }
}
