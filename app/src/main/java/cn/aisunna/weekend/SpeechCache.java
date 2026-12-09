package cn.aisunna.weekend;

import android.content.Context;
import android.util.AtomicFile;
import android.util.Base64;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.Arrays;
import java.util.Comparator;

/** Disposable, app-private audio only. Keys hash the account, voice and exact sentence. */
final class SpeechCache {
    private static final long LIMIT = 48L * 1024 * 1024;
    private static final int CLIP_LIMIT = 2 * 1024 * 1024;
    private SpeechCache() {}

    private static File directory(Context context) {
        return new File(context.getCacheDir(), "listening");
    }

    static synchronized String get(Context context, String hash) {
        if (hash == null || !hash.matches("[a-f0-9]{64}")) return "";
        File file = new File(directory(context), hash);
        if (!file.isFile() || file.length() > CLIP_LIMIT) return "";
        try {
            byte[] data = new AtomicFile(file).readFully();
            file.setLastModified(System.currentTimeMillis());
            return Base64.encodeToString(data, Base64.NO_WRAP);
        } catch (IOException ignored) { return ""; }
    }

    static synchronized void put(Context context, String hash, String base64) {
        if (hash == null || !hash.matches("[a-f0-9]{64}") || base64 == null ||
                base64.length() > 4 * ((CLIP_LIMIT + 2) / 3)) return;
        File dir = directory(context);
        AtomicFile file = new AtomicFile(new File(dir, hash));
        if (base64.isEmpty()) { file.delete(); return; }
        try {
            byte[] data = Base64.decode(base64, Base64.NO_WRAP);
            if (data.length == 0 || data.length > CLIP_LIMIT) return;
            if (!dir.isDirectory() && !dir.mkdirs()) return;
            FileOutputStream stream = file.startWrite();
            try {
                stream.write(data);
                file.finishWrite(stream);
            } catch (IOException failure) { file.failWrite(stream); return; }
            File[] clips = dir.listFiles();
            if (clips == null) return;
            long bytes = 0;
            for (File clip : clips) bytes += clip.length();
            if (bytes <= LIMIT && clips.length <= 800) return;
            Arrays.sort(clips, Comparator.comparingLong(File::lastModified));
            // Leave room to avoid sorting on every sentence in a long session.
            for (int i = 0; i < clips.length && (bytes > LIMIT * 9 / 10 || clips.length - i > 720); i++) {
                long size = clips[i].length();
                if (clips[i].delete()) bytes -= size;
            }
        } catch (IOException | IllegalArgumentException ignored) { /* Cache misses are harmless. */ }
    }

    static synchronized void clear(Context context) {
        File[] clips = directory(context).listFiles();
        if (clips != null) for (File clip : clips) clip.delete();
    }
}
