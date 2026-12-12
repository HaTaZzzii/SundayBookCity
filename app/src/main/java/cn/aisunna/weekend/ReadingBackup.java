package cn.aisunna.weekend;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;

/** The web layer owns the JSON schema. Enforce byte limits before handing it text. */
final class ReadingBackup {
    static final int LIMIT = 8 * 1024 * 1024;
    private static final String TOO_LARGE = "阅读资料备份超过 8 MiB。";
    private ReadingBackup() {}

    static void write(String text, OutputStream output) throws IOException {
        if (text == null || text.isEmpty()) throw new IOException("没有可导出的阅读资料。");
        if (text.length() > LIMIT) throw new IOException(TOO_LARGE);
        try {
            ByteBuffer bytes = StandardCharsets.UTF_8.newEncoder().encode(CharBuffer.wrap(text));
            if (bytes.remaining() > LIMIT) throw new IOException(TOO_LARGE);
            output.write(bytes.array(), bytes.arrayOffset() + bytes.position(), bytes.remaining());
        } catch (CharacterCodingException invalid) {
            throw new IOException("备份包含无效字符，请检查后重试。", invalid);
        }
    }

    static String read(InputStream input) throws IOException {
        ByteArrayOutputStream content = new ByteArrayOutputStream();
        byte[] chunk = new byte[32768];
        for (int n; (n = input.read(chunk)) != -1;) {
            if (n > LIMIT - content.size()) throw new IOException(TOO_LARGE);
            content.write(chunk, 0, n);
        }
        try {
            ByteBuffer bytes = ByteBuffer.wrap(content.toByteArray());
            if (bytes.remaining() >= 3 && bytes.get(0) == (byte)0xef && bytes.get(1) == (byte)0xbb
                    && bytes.get(2) == (byte)0xbf) bytes.position(3);
            if (!bytes.hasRemaining()) throw new IOException("阅读资料备份为空。");
            return StandardCharsets.UTF_8.newDecoder().decode(bytes).toString();
        } catch (CharacterCodingException invalid) {
            throw new IOException("请选择 UTF-8 编码的阅读资料备份。", invalid);
        }
    }
}
