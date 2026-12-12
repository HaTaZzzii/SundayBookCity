package cn.aisunna.weekend;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

/** Host-side tests for the same bounded UTF-8 file codec used by the Android picker. */
public final class ReadingBackupCompatibility {
    private interface Attempt { void run() throws IOException; }

    private static void rejects(Attempt attempt) throws IOException {
        try { attempt.run(); }
        catch (IOException expected) { return; }
        throw new AssertionError("Expected a rejected backup");
    }

    private static String read(byte[] bytes) throws IOException {
        return ReadingBackup.read(new ByteArrayInputStream(bytes));
    }

    public static void main(String[] args) throws Exception {
        String sample = "{\"quote\":\"中文\\n🍀 & \\\"标点\\\"\"}";
        ByteArrayOutputStream file = new ByteArrayOutputStream();
        ReadingBackup.write(sample, file);
        if (!sample.equals(read(file.toByteArray()))) throw new AssertionError("Round trip");
        if (!sample.equals(read(("\ufeff"+sample).getBytes(StandardCharsets.UTF_8)))) throw new AssertionError("BOM");
        rejects(() -> read(new byte[]{(byte)0xc1,(byte)0x80}));
        rejects(() -> read(new byte[]{(byte)0xf0,(byte)0x9f}));
        rejects(() -> read(new byte[]{}));
        rejects(() -> read("\ufeff".getBytes(StandardCharsets.UTF_8)));
        rejects(() -> ReadingBackup.write("\ud800", file));
        rejects(() -> ReadingBackup.write("", file));

        // Include multibyte text right at the limit. UTF-16 code-unit counts alone are insufficient.
        int limit = 8 * 1024 * 1024;
        String exact = "\"" + "海".repeat((limit-2)/3) + "\"";
        file.reset();
        ReadingBackup.write(exact, file);
        if (file.size()!=limit || !read(file.toByteArray()).equals(exact)) throw new AssertionError("Exact byte limit");
        file.reset();
        rejects(() -> ReadingBackup.write(exact+" ", file));
        if (file.size()!=0) throw new AssertionError("Partial output on size error");
        // Simulate a provider streaming an unbounded document with no reported file size.
        InputStream endless = new InputStream() {
            int consumed;
            @Override public int read() { throw new AssertionError("Use bounded chunks"); }
            @Override public int read(byte[] data, int off, int length) {
                consumed += length;
                if (consumed > limit + 32768) throw new AssertionError("Read past size bound");
                Arrays.fill(data, off, off+length, (byte)' ');
                return length;
            }
        };
        rejects(() -> ReadingBackup.read(endless));
        System.out.println("Reading backup verified: UTF-8, BOM, invalid input, 8 MiB boundary and unbounded provider.");
    }
}
