package cn.aisunna.weekend;

import android.util.AtomicFile;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/** Small account records, shelf indexes and manuscript snapshots in app-private storage. */
final class LocalData {
    private final File directory;
    LocalData(File root) { directory = new File(root, "records"); }

    private AtomicFile record(String key) throws IOException {
        if (key == null || key.isEmpty() || key.length() > 512) throw new IOException("无效的资料名称");
        if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("无法创建资料目录");
        return new AtomicFile(new File(directory, digest(key)));
    }

    static String digest(String key) {
        try {
            byte[] bytes = MessageDigest.getInstance("SHA-256").digest(key.getBytes(StandardCharsets.UTF_8));
            StringBuilder name = new StringBuilder(64);
            for (byte b : bytes) name.append(Character.forDigit((b & 255) >>> 4,16)).append(Character.forDigit(b & 15,16));
            return name.toString();
        } catch (NoSuchAlgorithmException impossible) { throw new AssertionError(impossible); }
    }

    synchronized String load(String key) {
        try { return new String(record(key).readFully(), StandardCharsets.UTF_8); }
        catch (FileNotFoundException absent) { return ""; }
        catch (IOException failure) { throw new IllegalStateException("本机资料读取失败", failure); }
    }

    synchronized boolean save(String key, String value) {
        if (value == null) return false;
        try {
            AtomicFile file = record(key);
            FileOutputStream stream = file.startWrite();
            try {
                stream.write(value.getBytes(StandardCharsets.UTF_8));
                file.finishWrite(stream);
                return true;
            } catch (IOException failure) { file.failWrite(stream); return false; }
        } catch (IOException failure) { return false; }
    }

    synchronized void eraseAccount(String scope) throws IOException {
        for (String key : new String[]{"manuscripts-v1","manuscripts-edit-v1","weekend.read.library.v2","writer-layout-v1",
                "archives-v1","reader-profile-v1","auth.outbox","auth.feedback","reader-notes-v1","reading-days-v1",
                "engagement.version","diag.sync","diag.error","writer-target-v1","paper-library-v1"}) {
            File file=record(key+":"+scope).getBaseFile();
            for (String suffix : new String[]{"",".bak",".new"})
                java.nio.file.Files.deleteIfExists(new File(file.getPath()+suffix).toPath());
        }
    }
}
