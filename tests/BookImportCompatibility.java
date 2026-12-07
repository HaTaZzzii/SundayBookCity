import cn.aisunna.weekend.BookImporter;
import org.json.JSONObject;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Comparator;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/** Run without an emulator. See run-book-import-compatibility.sh. */
public final class BookImportCompatibility {
    private static void equal(Object actual, Object expected) {
        if (!expected.equals(actual)) throw new AssertionError("Expected " + expected + ", got " + actual);
    }
    private static void chapterText(BookImporter store, String encoding, String text) throws Exception {
        byte[] raw = text.getBytes(Charset.forName(encoding));
        JSONObject book = store.prepare(new ByteArrayInputStream(raw), "story.txt");
        equal(book.getString("encoding"), encoding);
        String id = book.getString("id");
        store.commit(id);
        equal(store.readPage(id,0), text);
    }
    private static void entry(ZipOutputStream zip, String path, String text) throws IOException {
        zip.putNextEntry(new ZipEntry(path));
        zip.write(text.getBytes(StandardCharsets.UTF_8));
        zip.closeEntry();
    }
    private static void epub(BookImporter store) throws Exception {
        ByteArrayOutputStream raw = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(raw)) {
            entry(zip,"mimetype","application/epub+zip");
            entry(zip,"META-INF/container.xml","<container><rootfiles><rootfile full-path='O/content.opf'/></rootfiles></container>");
            entry(zip,"O/content.opf","<package><manifest><item id='a&amp;b' href='Part&amp;A&mdash;B.xhtml' media-type='application/xhtml+xml'/></manifest><spine><itemref idref='a&amp;b'/></spine></package>");
            entry(zip,"O/Part&A—B.xhtml","<!DOCTYPE html PUBLIC '-//W3C//DTD XHTML 1.1//EN' 'https://example.invalid/local-only.dtd'><html><body><p>&ldquo;Here&rdquo;&mdash;&copy; &eacute; &alpha; &thetasym; &rarr; &hearts; &nbsp;X</p><p>&lt; &gt; &amp; &apos; &quot; &amp;mdash; &#x2014;</p><p><![CDATA[&mdash; &nbsp;]]></p><p aria-hidden='tr&#117;e'>hidden</p><!-- &mdash; --><?literal data='&mdash;'?></body></html>");
        }
        JSONObject b = store.prepare(new ByteArrayInputStream(raw.toByteArray()),"Poems.epub");
        String id=b.getString("id"); store.commit(id);
        equal(store.readPage(id,0), "“Here”—© é α ϑ → ♥ \u00a0X\n< > & ' \" &mdash; —\n&mdash; &nbsp;");
    }
    public static void main(String[] args) throws Exception {
        Path temp = Files.createTempDirectory("book-import-compat");
        try {
            BookImporter store = new BookImporter(temp.toFile());
            for (String encoding : new String[]{"UTF-16LE","UTF-16BE","UTF-8"}) {
                chapterText(store,encoding,"A walk on Sunday.");
                chapterText(store,encoding,"I");
            }
            chapterText(store,"GB18030","桥边的杏树又开花了。");
            try {
                store.prepare(new ByteArrayInputStream(new byte[]{1,0,2,0,0,0,8,4}),"binary.txt");
                throw new AssertionError("Binary controls accepted");
            } catch (IOException expected) { /* Binary content has no printable text lane. */ }
            epub(store);
            System.out.println("TXT byte order, encoding regressions and EPUB character-reference tests passed.");
        } finally {
            try (var paths = Files.walk(temp)) {
                paths.sorted(Comparator.reverseOrder()).forEach(path -> {
                    try { Files.delete(path); } catch (IOException e) { throw new UncheckedIOException(e); }
                });
            }
        }
    }
}
