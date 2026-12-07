import cn.aisunna.weekend.BookImporter;
import org.json.JSONObject;
import org.json.JSONArray;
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

    private static void epubContents(BookImporter store, boolean epub3) throws Exception {
        ByteArrayOutputStream raw = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(raw)) {
            entry(zip, "mimetype", "application/epub+zip");
            entry(zip, "META-INF/container.xml", "<container><rootfiles><rootfile full-path='EPUB/book.opf'/></rootfiles></container>");
            String tocItem = epub3 ? "<item id='toc' href='Nav/toc.xhtml' media-type='application/xhtml+xml' properties='nav'/>"
                : "<item id='toc' href='Nav/book.ncx' media-type='application/x-dtbncx+xml'/>";
            entry(zip, "EPUB/book.opf", "<package version='" + (epub3 ? "3.0" : "2.0") + "'>"
                + "<metadata xmlns:dc='http://purl.org/dc/elements/1.1/'><dc:title>周末选集</dc:title><dc:creator>秋林</dc:creator></metadata>"
                + "<manifest>" + tocItem + "<item id='last' href='end.xhtml' media-type='application/xhtml+xml'/>"
                + "<item id='first' href='Book%201.xhtml' media-type='application/xhtml+xml'/></manifest>"
                + "<spine" + (epub3 ? "" : " toc='toc'") + "><itemref idref='first'/><itemref idref='last'/></spine></package>");
            String prefix = "../Book%201.xhtml";
            if (epub3) {
                entry(zip, "EPUB/Nav/toc.xhtml", "<html xmlns:epub='http://www.idpf.org/2007/ops'><body>"
                    + "<nav epub:type='page-list'><a href='" + prefix + "#a'>12</a></nav>"
                    + "<nav epub:type='toc'><ol><li><a href='" + prefix + "#a'>湖<span>畔</span></a>"
                    + "<ol><li><a href='" + prefix + "#%E6%A1%A5'>小桥</a></li></ol></li><li><a href='../end.xhtml'>后记</a></li></ol></nav></body></html>");
            } else {
                entry(zip, "EPUB/Nav/book.ncx", "<ncx><navMap><navPoint><navLabel><text>湖畔</text></navLabel><content src='" + prefix + "#a'/>"
                    + "<navPoint><navLabel><text>小桥</text></navLabel><content src='" + prefix + "#%E6%A1%A5'/></navPoint></navPoint>"
                    + "<navPoint><navLabel><text>后记</text></navLabel><content src='../end.xhtml'/></navPoint></navMap></ncx>");
            }
            entry(zip, "EPUB/end.xhtml", "<html><body><p>写完了。</p></body></html>");
            entry(zip, "EPUB/Book 1.xhtml", "<html><body><p id='a'>第一段。</p><script>hidden text</script>"
                + "<p id='桥'>第二段。</p></body></html>");
        }
        JSONObject b = store.prepare(new ByteArrayInputStream(raw.toByteArray()), "book.EPUB");
        equal(b.getString("kind"), "EPUB");
        equal(b.getString("title"), "周末选集");
        equal(b.getString("author"), "秋林");
        equal(b.getInt("chapterCount"), 3);
        equal(b.getInt("pageCount"), 3);
        String id = b.getString("id");
        store.commit(id);
        JSONArray chapters = b.getJSONArray("chapters");
        String[] labels = {"湖畔", "小桥", "后记"}, texts = {"第一段。", "第二段。", "写完了。"};
        for (int i = 0; i < labels.length; i++) {
            equal(chapters.getJSONObject(i).getString("title"), labels[i]);
            equal(chapters.getJSONObject(i).getInt("start"), i);
            equal(store.readPage(id, i), texts[i]);
        }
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
            epubContents(store, false);
            epubContents(store, true);
            System.out.println("TXT encoding, EPUB entities, EPUB 2/3 navigation and spine ordering tests passed.");
        } finally {
            try (var paths = Files.walk(temp)) {
                paths.sorted(Comparator.reverseOrder()).forEach(path -> {
                    try { Files.delete(path); } catch (IOException e) { throw new UncheckedIOException(e); }
                });
            }
        }
    }
}
