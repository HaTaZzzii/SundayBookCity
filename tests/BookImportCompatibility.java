import cn.aisunna.weekend.BookImporter;
import cn.aisunna.weekend.ManuscriptEpub;
import org.json.JSONObject;
import org.json.JSONArray;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.awt.Color;
import java.awt.image.BufferedImage;
import javax.imageio.ImageIO;
import java.io.InputStream;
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
        entry(zip, path, text.getBytes(StandardCharsets.UTF_8));
    }
    private static void entry(ZipOutputStream zip, String path, byte[] contents) throws IOException {
        zip.putNextEntry(new ZipEntry(path));
        zip.write(contents);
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
    private static byte[] picture(Color color) throws IOException {
        BufferedImage image = new BufferedImage(24,36,BufferedImage.TYPE_INT_RGB);
        for (int x=0;x<24;x++) for (int y=0;y<36;y++) image.setRGB(x,y,color.getRGB());
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(image,"png",out);
        return out.toByteArray();
    }

    private static byte[] illustratedBook(String metadata, String manifest, String guide, boolean firstInSpine,
                                           String frontPage, byte[] art) throws IOException {
        return illustratedBook(metadata, manifest, guide, firstInSpine, frontPage, art,
            "<svg xmlns:xlink='http://www.w3.org/1999/xlink'><image xlink:href='../images/Red%20leaf.png'/></svg>");
    }

    private static byte[] illustratedBook(String metadata, String manifest, String guide, boolean firstInSpine,
                                           String frontPage, byte[] art, String svg) throws IOException {
        ByteArrayOutputStream raw = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(raw)) {
            entry(zip,"META-INF/container.xml","<container><rootfile full-path='OPS/book.opf'/></container>");
            entry(zip,"OPS/book.opf","<package><metadata>" + metadata + "</metadata><manifest>" + manifest +
                "<item id='front' href='Text/front.xhtml' media-type='application/xhtml+xml'/>" +
                "<item id='s' href='Text/story.xhtml' media-type='application/xhtml+xml'/></manifest><spine>" +
                (firstInSpine ? "<itemref idref='front'/>" : "") + "<itemref idref='s'/></spine>" + guide + "</package>");
            entry(zip,"OPS/Text/front.xhtml",frontPage);
            entry(zip,"OPS/Text/story.xhtml","<html><body><p>保留这一段。</p><img src='../images/blue.png'/></body></html>");
            entry(zip,"OPS/Text/art.svg",svg);
            entry(zip,"OPS/images/Red leaf.png",art);
            entry(zip,"OPS/images/blue.png",picture(Color.BLUE));
        }
        return raw.toByteArray();
    }

    private static void checkPicture(BookImporter store, String id, boolean expected) throws IOException {
        try (InputStream stream = store.openCover(id)) {
            equal(stream != null,expected);
            if (expected) {
                BufferedImage image = ImageIO.read(stream);
                equal(image.getWidth(),24); equal(image.getHeight(),36);
                Color center = new Color(image.getRGB(12,18));
                if (center.getRed() < 245 || center.getBlue() > 10) throw new AssertionError("Wrong cover selected");
            }
        }
    }

    private static void covers(Path root) throws Exception {
        BookImporter store = new BookImporter(root.toFile(), (bytes,svg,file) -> {
            if (svg) throw new AssertionError("Unexpected vector input");
            BufferedImage image = ImageIO.read(new ByteArrayInputStream(bytes));
            if (image == null || !ImageIO.write(image,"jpeg",file)) throw new IOException("Unreadable image");
        });
        String image = "<item id='art' href='images/Red%20leaf.png' media-type='image/png'";
        String meta = "<meta name='cover' content='art'/>";
        String guide = "<guide><reference type='cover' href='Text/front.xhtml#front'/></guide>";
        String wrapper = "<html><head><title>书封</title></head><body><img src='art.svg'/></body></html>";
        byte[] art = picture(Color.RED);
        byte[][] withCover = {
            // Explicit EPUB 3 marking wins even if EPUB 2 points to a different real image.
            illustratedBook("<meta name='cover' content='other'/>",image+" properties='cover-image'/>"+
                "<item id='other' href='images/blue.png' media-type='image/png'/>","",false,wrapper,art),
            illustratedBook(meta,image+"/>","",false,wrapper,art),
            illustratedBook("",image+"/>",guide,false,wrapper,art),
            illustratedBook("",image+"/>","",true,wrapper,art)
        };
        for (byte[] raw : withCover) {
            JSONObject book = store.prepare(new ByteArrayInputStream(raw),"novel.epub");
            equal(book.getBoolean("hasCover"),true);
            String id = book.getString("id");
            checkPicture(store,id,true); store.commit(id); checkPicture(store,id,true);
            equal(store.readPage(id,0),"保留这一段。");
        }

        byte[][] withoutCover = {
            // A random illustration in a chapter is not a cover.
            illustratedBook("",image+"/>","",false,wrapper,art),
            illustratedBook(meta,image+"/>","",false,wrapper,new byte[]{1,2,3}),
            illustratedBook("",image+"/>",guide,false,"<html><body><img src='https://remote.invalid/image.png'/></body></html>",art),
            // A damaged guide cover page in the spine does not hide the next readable chapter.
            illustratedBook("",image+"/>",guide,true,"<html><body><invalid/>",art)
        };
        for (byte[] raw : withoutCover) {
            JSONObject book = store.prepare(new ByteArrayInputStream(raw),"novel.epub");
            equal(book.getBoolean("hasCover"),false);
            String id = book.getString("id");
            store.commit(id); checkPicture(store,id,false); equal(store.readPage(id,0),"保留这一段。");
        }

        // Simulate an import predating cover support. Preserve every byte of the original index.
        BookImporter old = new BookImporter(root.toFile());
        byte[] raw = illustratedBook(meta,image+"/>","",false,"<html/>",art);
        String id = old.prepare(new ByteArrayInputStream(raw),"original.epub").getString("id");
        old.commit(id);
        Path dir = root.resolve("reader-v1/books").resolve(id);
        byte[] oldOffsets = Files.readAllBytes(dir.resolve("offsets")), oldMeta = Files.readAllBytes(dir.resolve("metadata"));
        checkPicture(store,id,false);
        JSONObject restored = store.prepare(new ByteArrayInputStream(raw),"renamed.epub");
        equal(restored.getBoolean("hasCover"),true); equal(restored.getString("filename"),"original.epub");
        store.discard(id); checkPicture(store,id,true); equal(store.readPage(id,0),"保留这一段。");
        equal(java.util.Arrays.equals(oldOffsets,Files.readAllBytes(dir.resolve("offsets"))),true);
        equal(java.util.Arrays.equals(oldMeta,Files.readAllBytes(dir.resolve("metadata"))),true);
    }

    private static void vectors(Path root) throws Exception {
        final int[] approved = {0};
        BookImporter store = new BookImporter(root.toFile(), (bytes,isSvg,file) -> {
            if (!isSvg) throw new IOException("Invalid raster");
            String xml = new String(bytes, StandardCharsets.UTF_8);
            if (xml.contains("<!DOCTYPE") || xml.contains("<?xml ")) throw new AssertionError("Unnormalized vector");
            approved[0]++;
            // Android does the graphical rendering. Verify the protocol boundary on the host.
            BufferedImage picture = ImageIO.read(new ByteArrayInputStream(picture(Color.RED)));
            ImageIO.write(picture,"jpeg",file);
        });
        String artwork = "<?xml version='1.0' encoding='UTF-8'?><!DOCTYPE svg SYSTEM 'unused'><svg xmlns='http://www.w3.org/2000/svg'"
            + " width='24' height='36'><defs><linearGradient id='warm'><stop offset='0' stop-color='red'/></linearGradient>"
            + "<path id='shape' d='M0 0h24v36H0z'/></defs><style>.ink { fill: url(#warm); }</style>"
            + "<use href='#shape' class='ink'/><text x='2' y='12'>封面</text></svg>";
        String declared = "<item id='v' href='Text/art.svg' media-type='image/svg+xml' properties='cover-image'/>";
        String wrapper = "<html><body><img src='art.svg'/></body></html>";
        String guide = "<guide><reference type='cover' href='Text/front.xhtml'/></guide>";
        for (boolean direct : new boolean[]{true,false}) {
            byte[] raw = illustratedBook("",direct ? declared : "",direct ? "" : guide,false,wrapper,picture(Color.RED),artwork);
            JSONObject result = store.prepare(new ByteArrayInputStream(raw),"art.epub");
            equal(result.getBoolean("hasCover"),true);
            checkPicture(store,result.getString("id"),true);
        }
        equal(approved[0],2);
        for (String xml : new String[]{
                "<svg><script>ignored</script></svg>",
                "<svg><image href='https://example.invalid/cover.jpg'/></svg>",
                "<svg><style>@import url(https://example.invalid/style);</style></svg>",
                "<svg><g id='loop'><use href='#loop'/></g></svg>",
                "<svg><rect onclick='anything()'/></svg>",
                "<svg><rect fill='url(https://example.invalid/p)'/></svg>",
                "<svg>" + "<rect/>".repeat(769) + "</svg>"}) {
            byte[] raw = illustratedBook("",declared,"",false,wrapper,picture(Color.RED),xml);
            JSONObject result = store.prepare(new ByteArrayInputStream(raw),"bad.epub");
            equal(result.getBoolean("hasCover"),false);
            String id = result.getString("id");
            store.commit(id);
            equal(store.readPage(id,0),"保留这一段。");
        }
        equal(approved[0],2);
    }

    private static void cloudRestore(Path root) throws Exception {
        BookImporter store=new BookImporter(root.toFile());
        byte[] bytes="雾散之后，一切如初。".getBytes(java.nio.charset.Charset.forName("GB18030"));
        String digest=java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(bytes));
        String staged=store.prepare(new ByteArrayInputStream(bytes),"原书.txt").getString("id");
        try { store.restore(new ByteArrayInputStream(bytes),"原书.txt","GB18030",digest); throw new AssertionError("Lost pending selection"); }
        catch (IOException expected) { equal(expected.getMessage().contains("正在进行"),true); }
        store.discard(staged);
        try { store.restore(new ByteArrayInputStream(bytes),"原书.txt","GB18030","0".repeat(64)); throw new AssertionError("Accepted invalid digest"); }
        catch (IOException expected) { equal(expected.getMessage().contains("校验失败"),true); }
        JSONObject book=store.restore(new ByteArrayInputStream(bytes),"原书.txt","GB18030",digest);
        equal(book.getString("encoding"),"GB18030");equal(store.readPage(digest,0),"雾散之后，一切如初。");
        equal(store.restore(new ByteArrayInputStream(bytes),"原书.txt","",digest).getString("id"),digest);
    }

    private static void sharedManuscript(Path root) throws Exception {
        JSONArray chapters=new JSONArray().put(new JSONObject().put("title","卷一").put("body","清晨 & <河流>\n下午。"))
            .put(new JSONObject().put("title","卷二").put("body","月色🌙"));
        byte[] photo=Files.readAllBytes(Path.of(System.getProperty("test.assets"),"cover.jpg"));
        JSONObject work=new JSONObject().put("id","wr-test").put("title","雾与风").put("author","秋水")
            .put("edited",1735689601000L).put("chapters",chapters)
            .put("coverImage","data:image/jpeg;base64,"+java.util.Base64.getEncoder().encodeToString(photo));
        ByteArrayOutputStream first=new ByteArrayOutputStream(), retry=new ByteArrayOutputStream();
        ManuscriptEpub.write(work,first);
        ManuscriptEpub.write(work,retry);
        equal(java.util.Arrays.equals(first.toByteArray(),retry.toByteArray()),true);
        BookImporter library=new BookImporter(root.toFile(),(bytes,svg,file)->Files.write(file.toPath(),bytes));
        JSONObject imported=library.prepare(new ByteArrayInputStream(first.toByteArray()),"收到的书.epub");
        equal(imported.getString("title"),"雾与风"); equal(imported.getString("author"),"秋水");
        equal(imported.getBoolean("hasCover"),true); equal(imported.getJSONArray("chapters").length(),2);
        String id=imported.getString("id"); library.commit(id);
        try(InputStream cover=library.openCover(id)) { equal(java.util.Arrays.equals(cover.readAllBytes(),photo),true); }
        equal(library.readPage(id,0).contains("清晨 & <河流>\n下午。"),true);
        equal(library.readPage(id,imported.getJSONArray("chapters").getJSONObject(1).getInt("start")).contains("月色🌙"),true);
        work.remove("coverImage"); work.put("color","clay");
        ByteArrayOutputStream jacket=new ByteArrayOutputStream();
        ManuscriptEpub.write(work,jacket);
        BookImporter withVector=new BookImporter(root.toFile(),(bytes,svg,file)->{
            equal(svg,true);
            equal(new String(bytes,StandardCharsets.UTF_8).contains("#a16a59"),true);
            Files.write(file.toPath(),bytes);
        });
        equal(withVector.prepare(new ByteArrayInputStream(jacket.toByteArray()),"书衣.epub").getBoolean("hasCover"),true);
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
            covers(temp);
            vectors(temp);
            cloudRestore(temp.resolve("cloud"));
            sharedManuscript(temp);
            System.out.println("TXT, EPUB navigation, covers, legacy refresh and shared manuscript round-trip passed.");
        } finally {
            try (var paths = Files.walk(temp)) {
                paths.sorted(Comparator.reverseOrder()).forEach(path -> {
                    try { Files.delete(path); } catch (IOException e) { throw new UncheckedIOException(e); }
                });
            }
        }
    }
}
