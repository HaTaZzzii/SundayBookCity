package cn.aisunna.weekend;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.xml.sax.Attributes;
import org.xml.sax.InputSource;
import org.xml.sax.SAXException;
import org.xml.sax.helpers.DefaultHandler;

import javax.xml.parsers.SAXParserFactory;
import java.io.*;
import java.net.URI;
import java.nio.ByteBuffer;
import java.nio.charset.*;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/** Imports local books as indexed UTF-8 text with an optional JPEG cover. */
public final class BookImporter {
    private static final int MB = 1024 * 1024;
    private static final int TXT_LIMIT = 16 * MB, EPUB_LIMIT = 48 * MB;
    private static final int XML_LIMIT = 6 * MB, MAX_ENTRIES = 4096, MAX_CHAPTERS = 6000;
    private static final int MAX_PAGE_CHARS = 640;
    private static final Charset UTF8 = StandardCharsets.UTF_8;
    private static final Pattern HEADING = Pattern.compile(
        "^.{0,6}第[〇零一二两三四五六七八九十百千万0-9０-９壹贰叁肆伍陆柒捌玖拾廿卅]+[章卷回节部篇](?:.{0,60})$|^(?:序章|楔子|尾声|后记|序言|前言|附录)(?:[：: \\t　].{0,50})?$|^chapter\\s+(?:[0-9]+|[ivxlcdm]+)\\b.{0,55}$",Pattern.CASE_INSENSITIVE);
    private static final Pattern XML_ENCODING = Pattern.compile("^\\s*<\\?xml[^?]*?encoding\\s*=\\s*['\"]([^'\"]+)['\"]",Pattern.CASE_INSENSITIVE);
    public interface CoverEncoder {
        /** Decode untrusted image bytes and write a bounded JPEG thumbnail, or throw IOException. */
        void writeJpeg(byte[] image, boolean svg, File output) throws IOException;
    }

    private static final String COVER = "cover.jpg";
    private final File shelf, staging;
    private final CoverEncoder coverEncoder;
    private String activeId;
    private boolean erased;

    public BookImporter(File filesDir) {
        this(filesDir, null);
    }

    public BookImporter(File filesDir, CoverEncoder coverEncoder) {
        this.coverEncoder = coverEncoder;
        File library = new File(filesDir,"reader-v1");
        shelf = new File(library,"books");
        staging = new File(library,"pending");
    }

    /** The caller owns the input stream. A second prepare replaces an uncommitted selection. */
    public synchronized JSONObject prepare(InputStream source, String filename) throws IOException {
        return prepare(source,filename,null,null);
    }

    /** A cloud download must not replace an unfinished document picker selection. */
    public synchronized JSONObject restore(InputStream source,String filename,String encoding,String digest) throws IOException {
        if (activeId != null) throw error("请先完成正在进行的图书导入。");
        if (digest == null || !digest.matches("[a-f0-9]{64}")) throw error("云端文件校验信息无效。");
        JSONObject book=prepare(source,filename,encoding==null || encoding.isEmpty()?null:checkedEncoding(encoding),digest);
        String id=book.optString("id");
        try { commit(id); return book; }
        finally { discard(id); }
    }

    private JSONObject prepare(InputStream source,String filename,String encoding,String expectedDigest) throws IOException {
        if (erased) throw error("此账号的书库已移除。");
        String name = safeName(filename), ext = name.toLowerCase(Locale.ROOT);
        boolean txt = ext.endsWith(".txt");
        if (!txt && !ext.endsWith(".epub")) throw error("请选择 TXT 或 EPUB 图书。");
        mkdir(staging); mkdir(shelf);
        if (activeId != null) discard(activeId);
        cleanExpired();
        File incoming = File.createTempFile("pick-", ".tmp", staging);
        File work = null;
        try {
            MessageDigest digest = sha256();
            long size = 0;
            byte[] buffer = new byte[16384];
            try (OutputStream out = new BufferedOutputStream(new FileOutputStream(incoming))) {
                int n;
                while ((n = source.read(buffer)) != -1) {
                    if (n == 0) continue;
                    size += n;
                    if (size > (txt ? TXT_LIMIT : EPUB_LIMIT)) throw error(txt ? "TXT 超过 16 MB 导入上限。" : "EPUB 超过 48 MB 导入上限。");
                    digest.update(buffer,0,n); out.write(buffer,0,n);
                }
            }
            if (size == 0) throw error("这个文件是空的。");
            String id = hex(digest.digest());
            if (expectedDigest != null && !expectedDigest.equals(id)) throw error("云端文件校验失败，请重新下载。");
            File existing = new File(shelf,id);
            if (existing.isDirectory()) {
                if (!txt && coverEncoder != null && !new File(existing, COVER).isFile()) {
                    // Older imports retained only the chapter index. An exact source hash
                    // lets the user add the artwork without touching text or reading positions.
                    try (ZipFile zip = new ZipFile(incoming)) {
                        Archive archive = new Archive(zip);
                        saveCover(archive, readPackage(archive), existing);
                    } catch (IOException ignored) { /* The existing book remains readable. */ }
                }
                File original = new File(existing,"original");
                if (!original.isFile()) move(incoming,original);
                activeId = id;
                return metadata(existing, false);
            }
            work = new File(staging,id);
            clear(work); mkdir(work);
            File original = new File(work,"source");
            move(incoming, original);
            File index = new File(work,"index");
            JSONObject meta = build(index, original, id, name, txt, encoding);
            activeId = id;
            return meta;
        } catch (IOException | RuntimeException ex) {
            if (work != null) clear(work);
            throw ex;
        } finally { if (incoming.exists()) incoming.delete(); }
    }

    public synchronized JSONObject recode(String id, String encoding) throws IOException {
        validateId(id);
        if (!id.equals(activeId)) throw error("请重新选择 TXT 文件。");
        File dir = new File(staging,id);
        if (!dir.isDirectory()) throw error("这本书已入库。");
        JSONObject previous = metadata(new File(dir,"index"), true);
        if (!"TXT".equals(previous.optString("kind"))) throw error("只有 TXT 支持切换编码。");
        String charset = checkedEncoding(encoding);
        File next = new File(dir,"next"), index = new File(dir,"index"), backup = new File(dir,"old");
        clear(next); clear(backup);
        try {
            JSONObject result = build(next,new File(dir,"source"),id,previous.optString("filename"),true,charset);
            move(index,backup);
            try { move(next,index); }
            catch (IOException ex) { move(backup,index); throw ex; }
            clear(backup);
            return result;
        } finally { clear(next); }
    }

    public synchronized void commit(String id) throws IOException {
        validateId(id);
        File dest = new File(shelf,id);
        if (!dest.isDirectory()) {
            if (!id.equals(activeId)) throw error("请重新选择文件。");
            File pending = new File(staging,id), index = new File(pending,"index");
            File source = new File(pending,"source"), original = new File(index,"original");
            if (!original.isFile()) move(source,original);
            try { move(index,dest); }
            catch (IOException failure) { move(original,source); throw failure; }
        }
        discard(id);
    }

    /** Original bytes for new imports; older indexes can reconstruct a readable UTF-8 copy. */
    synchronized File shareFile(String id, File fallback, JSONObject info) throws Exception {
        validateId(id);
        File dir = new File(shelf,id);
        JSONObject meta = metadata(dir,false);
        File original = new File(dir,"original");
        boolean available = original.isFile();
        String format = available ? meta.getString("kind").toLowerCase(Locale.ROOT) : "txt";
        info.put("format",format).put("original", available ? "1" : "0")
                .put("filename",available ? meta.getString("filename") : meta.getString("title") + ".txt")
                .put("preview",meta.optString("preview"));
        if (format.equals("txt")) info.put("encoding",available ? meta.optString("encoding","UTF-8") : "UTF-8");
        if (available) return original;
        // The text index stores consecutive pages without separators; add missing chapter headings.
        JSONArray chapters = meta.getJSONArray("chapters");
        try (DataInputStream offsets = new DataInputStream(new BufferedInputStream(new FileInputStream(new File(dir,"offsets"))));
             DataInputStream text = new DataInputStream(new BufferedInputStream(new FileInputStream(new File(dir,"text"))));
             BufferedOutputStream out = new BufferedOutputStream(new FileOutputStream(fallback))) {
            long at = offsets.readLong();
            int chapter = 0;
            for (int page = 0; page < meta.getInt("pageCount"); page++) {
                long end = offsets.readLong(), length = end-at;
                if (length < 0 || length > MAX_PAGE_CHARS*4+16) throw error("书页已损坏。");
                byte[] bytes = new byte[(int)length];
                text.readFully(bytes);
                while (chapter < chapters.length() && chapters.getJSONObject(chapter).getInt("start") == page) {
                    String title = chapters.getJSONObject(chapter++).getString("title");
                    if (!new String(bytes, UTF8).startsWith(title)) out.write((title + "\n").getBytes(UTF8));
                }
                out.write(bytes); out.write('\n'); at=end;
            }
        }
        return fallback;
    }

    /** The caller owns the stream. Pending covers are visible only for the current selection. */
    public synchronized InputStream openCover(String id) throws IOException {
        validateId(id);
        File file = new File(new File(shelf, id), COVER);
        if (!file.isFile() && id.equals(activeId)) file = new File(new File(new File(staging,id),"index"), COVER);
        return file.isFile() ? new FileInputStream(file) : null;
    }

    public synchronized String readPage(String id, int page) throws IOException {
        validateId(id);
        if (page < 0) throw error("页码无效。");
        File dir = new File(shelf,id);
        try (RandomAccessFile offsets = new RandomAccessFile(new File(dir,"offsets"),"r");
             RandomAccessFile text = new RandomAccessFile(new File(dir,"text"),"r")) {
            long at = 8L*page;
            if (at+16 > offsets.length()) throw error("页码无效。");
            offsets.seek(at); long begin = offsets.readLong(), length = offsets.readLong()-begin;
            if (length < 0 || length > MAX_PAGE_CHARS*4L+16 || begin < 0 || begin+length > text.length()) throw error("书页已损坏。");
            byte[] bytes = new byte[(int)length];
            text.seek(begin); text.readFully(bytes);
            return new String(bytes,UTF8);
        }
    }

    public synchronized void discard(String id) {
        if (id == null || !id.matches("[0-9a-f]{64}")) return;
        clear(new File(staging,id));
        if (id.equals(activeId)) activeId = null;
    }

    /** Called only once the account indices have no remaining references. */
    public synchronized void delete(String id) throws IOException {
        validateId(id);
        if (id.equals(activeId) || new File(staging,id).exists()) return;
        File dir = new File(shelf,id);
        clear(dir);
        if (dir.exists()) throw error("暂时无法移除本机图书。");
    }

    synchronized void eraseAccount() throws IOException {
        erased=true;
        activeId=null;
        File directory=shelf.getParentFile().getParentFile();
        clear(directory);
        if (directory.exists()) throw error("本机书库清理未完成。");
    }

    private void cleanExpired() {
        File[] files = staging.listFiles();
        long cutoff = System.currentTimeMillis()-86400000L;
        if (files != null) for (File f : files) if (f.lastModified() < cutoff) clear(f);
    }

    private JSONObject build(File dir, File source, String id, String name, boolean txt, String encoding) throws IOException {
        mkdir(dir);
        JSONObject meta = new JSONObject();
        try (Pages pages = new Pages(dir)) {
            meta.put("id",id).put("filename",name).put("title",name.substring(0,name.lastIndexOf('.')))
                .put("author","佚名").put("kind",txt?"TXT":"EPUB").put("size",source.length());
            if (txt) parseTxt(source,encoding,meta,pages);
            else parseEpub(source,meta,pages,dir);
            pages.finish();
            if (pages.count == 0) throw error("没有可阅读的文字内容。");
            meta.put("preview",pages.preview).put("pageCount",pages.count).put("chapters",pages.chapters)
                .put("chapterCount",pages.chapters.length()).put("noChapters",pages.chapters.length()==0)
                .put("canRecode",txt).put("hasCover",new File(dir,COVER).isFile());
            try (OutputStream os = new FileOutputStream(new File(dir,"metadata"))) {
                os.write(meta.toString().getBytes(UTF8));
            }
        } catch (JSONException ex) { throw new IOException("图书信息有误。",ex); }
        return meta;
    }

    private static JSONObject metadata(File dir, boolean recode) throws IOException {
        try (InputStream is = new FileInputStream(new File(dir,"metadata"))) {
            JSONObject m = new JSONObject(new String(slurp(is,4*MB),UTF8));
            m.put("hasCover",new File(dir,COVER).isFile());
            m.put("hasOriginal",new File(dir,"original").isFile());
            m.put("canRecode",recode && "TXT".equals(m.optString("kind"))); return m;
        } catch (JSONException ex) { throw error("图书索引损坏。"); }
    }

    private static final class Pages implements Closeable {
        final DataOutputStream offsets;
        final OutputStream text;
        final JSONArray chapters = new JSONArray();
        final StringBuilder buf = new StringBuilder();
        String preview = "";
        int count;
        long offset;
        Pages(File dir) throws IOException {
            offsets = new DataOutputStream(new BufferedOutputStream(new FileOutputStream(new File(dir,"offsets"))));
            try { text = new BufferedOutputStream(new FileOutputStream(new File(dir,"text"))); }
            catch (IOException e) { offsets.close(); throw e; }
        }
        void heading(String name) throws IOException, JSONException {
            flushPage();
            if (chapters.length() >= MAX_CHAPTERS) throw error("章节数量超过导入上限。");
            String title = shortText(name,110);
            chapters.put(new JSONObject().put("title",title).put("start",count));
        }
        void paragraph(String line) throws IOException { appendText(line,true); }
        void appendText(String line, boolean startParagraph) throws IOException {
            if (line.isEmpty()) return;
            if (startParagraph && buf.length() > 0) buf.append('\n');
            int i = 0;
            while (i < line.length()) {
                int room = MAX_PAGE_CHARS-buf.length();
                if (room < 2) { flushPage(); continue; }
                int end = Math.min(i+room,line.length());
                if (end < line.length() && Character.isHighSurrogate(line.charAt(end-1))) end--;
                if (end < line.length()) {
                    int lo = Math.max(i+1,end-64);
                    for (int j=end-1;j>=lo;j--) if ("，。！？；、,.!?; ".indexOf(line.charAt(j))>=0) { end=j+1; break; }
                }
                buf.append(line,i,end); i=end;
                if (i < line.length()) flushPage();
            }
        }
        void flushPage() throws IOException {
            if (buf.length()==0) return;
            if (preview.isEmpty()) preview=shortText(buf.toString(),180);
            byte[] bytes=buf.toString().getBytes(UTF8);
            offsets.writeLong(offset); text.write(bytes); offset += bytes.length; count++; buf.setLength(0);
        }
        void finish() throws IOException { flushPage(); offsets.writeLong(offset); }
        public void close() throws IOException { try { text.close(); } finally { offsets.close(); } }
    }

    private static void parseTxt(File source, String chosen, JSONObject meta, Pages pages) throws IOException,JSONException {
        int sampleLength = (int) Math.min(source.length(), 4096);
        byte[] prefix = new byte[sampleLength];
        try (DataInputStream in = new DataInputStream(new FileInputStream(source))) {
            in.readFully(prefix);
        }
        String bom = bomEncoding(prefix);
        String charset = chosen != null ? chosen : bom;
        if (charset == null && (source.length() & 1) == 0) charset = guessUtf16(prefix);
        if (charset == null) {
            // NUL-padded ASCII is valid UTF-8, so try the UTF-16 byte pattern before this pass.
            charset = "UTF-8";
            try (Reader check = txtReader(source, charset, 0)) {
                char[] chunk = new char[8192];
                while (check.read(chunk) >= 0) { }
            } catch (CharacterCodingException e) { charset = "GB18030"; }
        }
        int skip = bom!=null && bom.equals(charset) ? (bom.equals("UTF-8")?3:2) : 0;
        meta.put("encoding",charset);
        TxtLines lines = new TxtLines(pages);
        try (Reader input = txtReader(source,charset,skip)) {
            char[] chunk = new char[8192];
            int n;
            while ((n=input.read(chunk)) >= 0) for(int i=0;i<n;i++) lines.accept(chunk[i]);
            lines.finish();
        } catch (CharacterCodingException e) { throw error("无法按 "+charset+" 解码，请将文件另存为 UTF-8 或 GB18030。"); }
    }
    private static Reader txtReader(File source,String encoding,int skip) throws IOException {
        InputStream in = new BufferedInputStream(new FileInputStream(source));
        try {
            for (int i=0;i<skip;i++) if(in.read()<0) throw error("文件不完整。");
            return new InputStreamReader(in,Charset.forName(encoding).newDecoder());
        } catch(IOException|RuntimeException e) { in.close(); throw e; }
    }
    private static final class TxtLines {
        final Pages pages;
        final StringBuilder line = new StringBuilder();
        String pendingHeading;
        boolean anyBody, hadHeading, continuation;
        int bad;
        TxtLines(Pages pages){this.pages=pages;}
        void accept(char c) throws IOException,JSONException {
            if(c=='\0')throw error("文件包含二进制数据，无法作为 TXT 阅读。");
            if(c=='\r'||c=='\n'){emit(true);return;}
            if(c<32 && c!='\t' && c!='\f' && ++bad>12)throw error("文本编码或格式无法识别。");
            line.append(c);
            if(line.length()>=8192 && !Character.isHighSurrogate(c))emit(false);
        }
        void emit(boolean newline)throws IOException,JSONException{
            String value=line.toString(),trimmed=trimSpace(value);line.setLength(0);
            if (!trimmed.isEmpty()) {
                if (!continuation && newline && trimmed.length()<=80 && HEADING.matcher(trimmed).matches()){
                    if(pendingHeading!=null){pages.heading(pendingHeading);pages.paragraph(pendingHeading);}
                    if(!hadHeading && anyBody)pages.chapters.put(new JSONObject().put("title","开篇").put("start",0));
                    pendingHeading=trimmed;hadHeading=true;
                } else {
                    if(pendingHeading!=null){pages.heading(pendingHeading);pendingHeading=null;}
                    pages.appendText(value,!continuation);anyBody=true;
                }
            }
            continuation=!newline;
        }
        void finish()throws IOException,JSONException{
            emit(true);
            if(pendingHeading!=null){pages.heading(pendingHeading);pages.paragraph(pendingHeading);}
        }
    }
    private static String decode(byte[] bytes,String charset,int offset) throws CharacterCodingException {
        CharsetDecoder decoder=Charset.forName(charset).newDecoder();
        return decoder.decode(ByteBuffer.wrap(bytes,offset,bytes.length-offset)).toString();
    }
    private static String checkedEncoding(String value) throws IOException {
        if (value!=null) for(String encoding:new String[]{"UTF-8","GB18030","UTF-16LE","UTF-16BE"}) if (encoding.equalsIgnoreCase(value))return encoding;
        throw error("不支持这种文字编码。");
    }
    private static String guessUtf16(byte[] sample) {
        int pairs = sample.length / 2;
        if (pairs == 0) return null;
        int leText = 0, beText = 0;
        for (int i = 0; i < pairs * 2; i += 2) {
            int even = sample[i] & 0xff, odd = sample[i + 1] & 0xff;
            if (even == 0 && odd == 0) return null;
            if (odd == 0 && asciiText(even)) leText++;
            if (even == 0 && asciiText(odd)) beText++;
        }
        // Consistent aligned ASCII code units provide evidence of both text and byte order.
        if (leText * 3 >= pairs * 2 && beText == 0) return "UTF-16LE";
        if (beText * 3 >= pairs * 2 && leText == 0) return "UTF-16BE";
        return null;
    }
    private static boolean asciiText(int value) {
        return (value >= 32 && value <= 126) || value == 9 || value == 10 || value == 12 || value == 13;
    }
    private static String bomEncoding(byte[] b) {
        if (b.length>=3 && b[0]==(byte)0xEF && b[1]==(byte)0xBB && b[2]==(byte)0xBF) return "UTF-8";
        if (b.length>=2 && b[0]==(byte)0xFF && b[1]==(byte)0xFE)return "UTF-16LE";
        if (b.length>=2 && b[0]==(byte)0xFE && b[1]==(byte)0xFF)return "UTF-16BE";
        return null;
    }

    private void parseEpub(File source, JSONObject meta, Pages pages, File dir) throws IOException,JSONException {
        try (ZipFile zip=new ZipFile(source)) {
            Archive archive=new Archive(zip);
            if (archive.entries.containsKey("META-INF/encryption.xml")) {
                parseXml(archive.xml("META-INF/encryption.xml",MB),new Elements() {
                    @Override void start(String name,Attributes a) throws SAXException {
                        if (name.equals("encryptionmethod")) {
                            String algorithm=attr(a,"Algorithm");
                            if (!algorithm.equals("http://www.idpf.org/2008/embedding") && !algorithm.equals("http://ns.adobe.com/pdf/enc#RC"))
                                throw new SAXException("这本 EPUB 受 DRM 保护，无法导入。");
                        }
                    }
                });
            }
            PackageDoc pkg = readPackage(archive);
            String opf = pkg.path;
            if (!pkg.title.isEmpty())meta.put("title",pkg.title);
            if (!pkg.author.isEmpty())meta.put("author",pkg.author);
            if (pkg.spine.isEmpty()) throw error("EPUB 没有可用的阅读顺序。");
            Map<String,Map<String,String>> contents = readContents(archive, opf, pkg);
            int number=0;
            for(String id:pkg.spine) {
                Item item=pkg.manifest.get(id);
                if(item==null)throw error("EPUB 阅读顺序引用了不存在的文件。");
                if (!item.type.equals("application/xhtml+xml")&&!item.type.equals("text/html")&&!item.type.equals("application/xml"))continue;
                String path=resolve(opf,item.path);
                Body body=new Body(contents.getOrDefault(path, Collections.emptyMap()));
                try { parseXml(archive.xml(path,XML_LIMIT),body); }
                catch (IOException ex) {
                    if (isCoverPage(pkg, id, item)) continue;
                    throw ex;
                }
                if (trimSpace(body.text.toString()).isEmpty()) continue;
                number++;
                body.writeChapters(pages, number);
            }
            saveCover(archive, pkg, dir);
        } catch (java.util.zip.ZipException e) { throw new IOException("EPUB 压缩文件损坏或已加密。",e); }
    }

    private static PackageDoc readPackage(Archive archive) throws IOException {
        final String[] root = {null};
        parseXml(archive.xml("META-INF/container.xml",MB),new Elements(){
            @Override void start(String name,Attributes a) {
                if (name.equals("rootfile") && root[0]==null) {
                    String path=attr(a,"full-path"); if (!path.isEmpty()) root[0]=path;
                }
            }
        });
        if (root[0]==null) throw error("EPUB 缺少内容清单。");
        PackageDoc pkg = new PackageDoc(resolve("",root[0]));
        parseXml(archive.xml(pkg.path,MB),pkg);
        return pkg;
    }

    private static final Pattern COVER_NAME = Pattern.compile(
        "(?i)(?:cover(?:[-_ ]?(?:image|page))?|front[-_ ]?cover|titlepage|封面)(?:\\.[^./]+)?");

    private static boolean isCoverPage(PackageDoc pkg, String id, Item item) {
        if (id.equals(pkg.coverId) || id.equals(pkg.legacyCoverId) || namedCover(id, item)) return true;
        if (pkg.guideCover.isEmpty()) return false;
        try { return resolve(pkg.path,pkg.guideCover).equals(resolve(pkg.path,item.path)); }
        catch (IOException ex) { return false; }
    }

    private static boolean namedCover(String id, Item item) {
        return COVER_NAME.matcher(id).matches() ||
            COVER_NAME.matcher(item.path.substring(item.path.lastIndexOf('/') + 1)).matches();
    }

    private void saveCover(Archive archive, PackageDoc pkg, File dir) {
        if (coverEncoder == null) return;
        Item namedImage = null, namedPage = null;
        for (Map.Entry<String, Item> entry : pkg.manifest.entrySet()) {
            Item item = entry.getValue();
            if (!namedCover(entry.getKey(), item)) continue;
            if (item.type.startsWith("image/") && !item.type.equals("image/svg+xml")) {
                if (namedImage == null) namedImage = item;
            } else if (namedPage == null && (item.type.contains("xml") || item.type.equals("text/html"))) {
                namedPage = item;
            }
        }
        Item first = pkg.spine.isEmpty() ? null : pkg.manifest.get(pkg.spine.get(0));
        Item[] candidates = {pkg.manifest.get(pkg.coverId), pkg.manifest.get(pkg.legacyCoverId),
            new Item(pkg.guideCover, ""), namedImage, namedPage, first};
        Set<String> tried = new HashSet<>();
        for (int i = 0; i < candidates.length; i++) {
            Item item = candidates[i];
            if (item == null || item.path.isEmpty()) continue;
            File temp = null;
            try {
                String path = resolve(pkg.path, item.path);
                if (!tried.add(path)) continue;
                CoverData image = coverBytes(archive, path, item.type, i == candidates.length - 1, 0);
                if (image == null) continue;
                temp = File.createTempFile("cover-", ".tmp", dir);
                coverEncoder.writeJpeg(image.bytes, image.svg, temp);
                if (temp.length() > 0) {
                    move(temp, new File(dir, COVER));
                    return;
                }
            } catch (IOException | IllegalArgumentException ignored) {
                // A broken optional image must not prevent reading or replace an existing index.
            } catch (OutOfMemoryError insufficientImageMemory) {
                return; // Keep the text on memory-constrained devices.
            } finally {
                if (temp != null && temp.exists()) temp.delete();
            }
        }
    }

    private static final class CoverData {
        final byte[] bytes;
        final boolean svg;
        CoverData(byte[] bytes, boolean svg) { this.bytes = bytes; this.svg = svg; }
    }

    private static CoverData coverBytes(Archive archive, String path, String type,
                                     boolean requireImagePage, int depth) throws IOException {
        String lower = path.toLowerCase(Locale.ROOT);
        boolean wrapper = type.contains("xml") || type.equals("text/html") || lower.endsWith(".svg") ||
            lower.endsWith(".html") || lower.endsWith(".xhtml") || lower.endsWith(".htm") || lower.endsWith(".xml");
        if (!wrapper) return new CoverData(archive.bytes(path, 16 * MB), false);
        if (depth >= 2) return null;
        CoverPage page = new CoverPage();
        // The optional, unlabelled first spine item is often an ordinary chapter.
        // Only consider it when its body is a single illustration without prose.
        byte[] bytes = archive.bytes(path, requireImagePage ? 256 * 1024 : 2 * MB);
        String xml = Archive.decodeXml(bytes);
        parseXml(xml, page);
        if (page.rootSvg && page.images == 0) return new CoverData(StaticSvgCover.validate(xml), true);
        if (page.href.isEmpty() || (requireImagePage && (page.images != 1 || page.prose))) return null;
        if (page.href.startsWith("data:image/")) {
            int comma = page.href.indexOf(',');
            if (comma < 0 || comma > 48 || !page.href.substring(0, comma).endsWith(";base64")) return null;
            try { return new CoverData(Base64.getMimeDecoder().decode(page.href.substring(comma+1)), false); }
            catch (IllegalArgumentException e) { return null; }
        }
        return coverBytes(archive, resolve(path,page.href), "", false, depth+1);
    }

    /** Inspect wrapper markup as local XML. Only the chosen image bytes leave the archive. */
    private static final class CoverPage extends Elements {
        String href = "";
        int images, bodyDepth, ignoredDepth;
        boolean prose, rootSvg;
        @Override void start(String tag, Attributes a) {
            if (depth == 1) rootSvg = tag.equals("svg");
            if (ignoredDepth > 0) return;
            if (tag.equals("head") || tag.equals("script") || tag.equals("style")) { ignoredDepth = depth; return; }
            if (tag.equals("body") || (depth == 1 && tag.equals("svg"))) bodyDepth = depth;
            if (bodyDepth == 0) return;
            String source;
            if (tag.equals("img")) source = attr(a, "src");
            else if (tag.equals("image")) {
                source = attr(a,"href");
                if (source.isEmpty()) source = a.getValue("http://www.w3.org/1999/xlink","href");
            } else return;
            if (source != null && !source.isEmpty()) {
                if (++images == 1) href = source;
            }
        }
        @Override public void characters(char[] chars, int start, int n) {
            if (bodyDepth == 0 || ignoredDepth > 0 || prose) return;
            for (int i = start; i < start + n; i++) {
                if (!Character.isWhitespace(chars[i]) && !Character.isSpaceChar(chars[i])) { prose = true; break; }
            }
        }
        @Override void end(String tag) {
            if (depth == bodyDepth) bodyDepth = 0;
            if (depth == ignoredDepth) ignoredDepth = 0;
        }
    }

    private static final class Archive {
        final ZipFile zip;
        final Map<String,ZipEntry> entries=new HashMap<>();
        long consumed;
        Archive(ZipFile zip) throws IOException {
            this.zip=zip;
            if (zip.size()>MAX_ENTRIES)throw error("EPUB 中的文件数量超过上限。");
            Enumeration<? extends ZipEntry> all=zip.entries();
            long total=0;
            while(all.hasMoreElements()){
                ZipEntry z=all.nextElement();
                if(z.isDirectory())continue;
                if(z.getSize()<0 || z.getSize()>128L*MB || (total+=z.getSize())>128L*MB)throw error("EPUB 解压后的大小超过上限。");
                if(entries.put(z.getName(),z)!=null)throw error("EPUB 内部存在重名文件。");
            }
        }
        byte[] bytes(String name, int limit) throws IOException {
            ZipEntry entry=entries.get(name);
            if(entry==null)throw error("EPUB 缺少必要文件。");
            if(entry.getSize()>limit)throw error("EPUB 文件超过读取上限。");
            byte[] bytes = new byte[(int)entry.getSize()];
            try (DataInputStream in = new DataInputStream(zip.getInputStream(entry))) {
                in.readFully(bytes);
                if (in.read() != -1) throw error("EPUB 文件长度有误。");
            }
            java.util.zip.CRC32 crc=new java.util.zip.CRC32();crc.update(bytes);
            if(crc.getValue()!=entry.getCrc())throw error("EPUB 文件校验失败。");
            return bytes;
        }
        String xml(String name,int limit)throws IOException {
            byte[] bytes = bytes(name,(int)Math.min(limit,48L*MB-consumed));
            consumed+=bytes.length;
            return decodeXml(bytes);
        }
        static String decodeXml(byte[] bytes)throws IOException {
            String encoding=bomEncoding(bytes);
            int skip=encoding==null?0:encoding.equals("UTF-8")?3:2;
            if(encoding==null){
                String beginning=new String(bytes,0,Math.min(256,bytes.length),StandardCharsets.ISO_8859_1);
                Matcher decl=XML_ENCODING.matcher(beginning);
                encoding=decl.find()?decl.group(1):"UTF-8";
            }
            try{return decode(bytes,encoding,skip);}
            catch(IllegalArgumentException | CharacterCodingException e){throw error("EPUB 正文的文字编码无效。");}
        }
    }
    private static String resolve(String document,String href)throws IOException {
        if(href.isEmpty() || href.startsWith("/") || href.contains("\\"))throw error("EPUB 文档路径无效。");
        try {
            URI ref=new URI(href.replace(" ","%20"));
            String path=ref.getPath();
            if(ref.isAbsolute()||ref.getAuthority()!=null||path==null||path.startsWith("/")||path.contains("\\")||path.indexOf('\0')>=0)throw error("EPUB 引用了外部文件。");
            ArrayList<String> parts=new ArrayList<>();
            String joined=document.substring(0,document.lastIndexOf('/')+1)+path;
            for(String part:joined.split("/")) {
                if(part.isEmpty()||part.equals("."))continue;
                if(part.equals("..")){
                    if(parts.isEmpty())throw error("EPUB 文档路径无效。");
                    parts.remove(parts.size()-1);
                } else parts.add(part);
            }
            StringBuilder out=new StringBuilder();
            for(String part:parts){if(out.length()>0)out.append('/');out.append(part);}
            return out.toString();
        } catch(java.net.URISyntaxException ex){throw error("EPUB 文档路径无效。");}
    }

    private static abstract class Elements extends DefaultHandler {
        int depth;
        void start(String name,Attributes a)throws SAXException{}
        void end(String name)throws SAXException{}
        @Override public final void startElement(String uri,String local,String q,Attributes a)throws SAXException {
            if(++depth>128 || a.getLength()>512)throw new SAXException("EPUB 标签嵌套或属性数量超过上限。");
            start(tag(local,q),a);
        }
        @Override public final void endElement(String uri,String local,String q)throws SAXException{end(tag(local,q));depth--;}
        @Override public InputSource resolveEntity(String publicId,String systemId)throws SAXException {throw new SAXException("EPUB 包含外部实体。");}
        @Override public void fatalError(org.xml.sax.SAXParseException e)throws SAXException{throw e;}
        @Override public void error(org.xml.sax.SAXParseException e)throws SAXException{throw e;}
    }
    private static String tag(String local,String q){
        String s=local.isEmpty()?q:local;
        int split=s.indexOf(':');
        return s.substring(split+1).toLowerCase(Locale.ROOT);
    }
    private static String attr(Attributes a,String name){String value=a.getValue(name);return value==null?"":value;}
    // HTML 4 named character references, excluding XML's predefined references.
    private static final Map<String, String> HTML_REFERENCES = htmlReferences();
    private static Map<String, String> htmlReferences() {
        String declarations = "AElig=198 Aacute=193 Acirc=194 Agrave=192 Alpha=913 Aring=197 Atilde=195 Auml=196 "
            + "Beta=914 Ccedil=199 Chi=935 Dagger=8225 Delta=916 ETH=208 Eacute=201 Ecirc=202 "
            + "Egrave=200 Epsilon=917 Eta=919 Euml=203 Gamma=915 Iacute=205 Icirc=206 Igrave=204 "
            + "Iota=921 Iuml=207 Kappa=922 Lambda=923 Mu=924 Ntilde=209 Nu=925 OElig=338 "
            + "Oacute=211 Ocirc=212 Ograve=210 Omega=937 Omicron=927 Oslash=216 Otilde=213 Ouml=214 "
            + "Phi=934 Pi=928 Prime=8243 Psi=936 Rho=929 Scaron=352 Sigma=931 THORN=222 "
            + "Tau=932 Theta=920 Uacute=218 Ucirc=219 Ugrave=217 Upsilon=933 Uuml=220 Xi=926 "
            + "Yacute=221 Yuml=376 Zeta=918 aacute=225 acirc=226 acute=180 aelig=230 agrave=224 "
            + "alefsym=8501 alpha=945 and=8743 ang=8736 aring=229 asymp=8776 atilde=227 auml=228 "
            + "bdquo=8222 beta=946 brvbar=166 bull=8226 cap=8745 ccedil=231 cedil=184 cent=162 "
            + "chi=967 circ=710 clubs=9827 cong=8773 copy=169 crarr=8629 cup=8746 curren=164 "
            + "dArr=8659 dagger=8224 darr=8595 deg=176 delta=948 diams=9830 divide=247 eacute=233 "
            + "ecirc=234 egrave=232 empty=8709 emsp=8195 ensp=8194 epsilon=949 equiv=8801 eta=951 "
            + "eth=240 euml=235 euro=8364 exist=8707 fnof=402 forall=8704 frac12=189 frac14=188 "
            + "frac34=190 frasl=8260 gamma=947 ge=8805 hArr=8660 harr=8596 hearts=9829 hellip=8230 "
            + "iacute=237 icirc=238 iexcl=161 igrave=236 image=8465 infin=8734 int=8747 iota=953 "
            + "iquest=191 isin=8712 iuml=239 kappa=954 lArr=8656 lambda=955 lang=9001 laquo=171 "
            + "larr=8592 lceil=8968 ldquo=8220 le=8804 lfloor=8970 lowast=8727 loz=9674 lrm=8206 "
            + "lsaquo=8249 lsquo=8216 macr=175 mdash=8212 micro=181 middot=183 minus=8722 mu=956 "
            + "nabla=8711 nbsp=160 ndash=8211 ne=8800 ni=8715 not=172 notin=8713 nsub=8836 "
            + "ntilde=241 nu=957 oacute=243 ocirc=244 oelig=339 ograve=242 oline=8254 omega=969 "
            + "omicron=959 oplus=8853 or=8744 ordf=170 ordm=186 oslash=248 otilde=245 otimes=8855 "
            + "ouml=246 para=182 part=8706 permil=8240 perp=8869 phi=966 pi=960 piv=982 "
            + "plusmn=177 pound=163 prime=8242 prod=8719 prop=8733 psi=968 rArr=8658 radic=8730 "
            + "rang=9002 raquo=187 rarr=8594 rceil=8969 rdquo=8221 real=8476 reg=174 rfloor=8971 "
            + "rho=961 rlm=8207 rsaquo=8250 rsquo=8217 sbquo=8218 scaron=353 sdot=8901 sect=167 "
            + "shy=173 sigma=963 sigmaf=962 sim=8764 spades=9824 sub=8834 sube=8838 sum=8721 "
            + "sup=8835 sup1=185 sup2=178 sup3=179 supe=8839 szlig=223 tau=964 there4=8756 "
            + "theta=952 thetasym=977 thinsp=8201 thorn=254 tilde=732 times=215 trade=8482 uArr=8657 "
            + "uacute=250 uarr=8593 ucirc=251 ugrave=249 uml=168 upsih=978 upsilon=965 uuml=252 "
            + "weierp=8472 xi=958 yacute=253 yen=165 yuml=255 zeta=950 zwj=8205 zwnj=8204";
        Map<String, String> result = new HashMap<>();
        for (String declaration : declarations.split(" ")) {
            int split = declaration.indexOf('=');
            result.put(declaration.substring(0,split), "&#" + declaration.substring(split + 1) + ";");
        }
        return result;
    }
    private static String expandNamedReferences(String xml) {
        if (xml.indexOf('&') < 0) return xml;
        int copied = 0;
        StringBuilder rewritten = null;
        for (int i = 0; i < xml.length(); i++) {
            char ch = xml.charAt(i);
            if (ch == '<') {
                String close = xml.startsWith("<![CDATA[",i) ? "]]>" :
                               xml.startsWith("<!--",i) ? "-->" : xml.startsWith("<?",i) ? "?>" : null;
                if (close != null) {
                    int end = xml.indexOf(close, i + 2);
                    if (end < 0) break;  // Let the XML parser report the malformed section.
                    i = end + close.length() - 1;
                }
                continue;
            }
            if (ch != '&') continue;
            int end = i + 1;
            // HTML 4 entity names are ASCII alphanumerics of at most eight characters.
            while (end < xml.length() && end - i <= 8 && isEntityNameChar(xml.charAt(end))) end++;
            if (end >= xml.length() || xml.charAt(end) != ';' || end == i + 1) continue;
            String ref = HTML_REFERENCES.get(xml.substring(i + 1,end));
            if (ref != null) {
                if (rewritten == null) rewritten = new StringBuilder(xml.length());
                rewritten.append(xml,copied,i).append(ref);
                copied = end + 1;
            }
            i = end;
        }
        // Numeric references preserve quoted attribute values and are resolved once by SAX.
        return rewritten == null ? xml : rewritten.append(xml,copied,xml.length()).toString();
    }
    private static boolean isEntityNameChar(char c) {
        return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9');
    }
    static String normalizedXml(String xml)throws IOException {
        // Strictly remove only a declaration without an internal subset. No DTD reaches any parser.
        int start=xml.indexOf("<!DOCTYPE");
        if(start>=0){
            int end=xml.indexOf('>',start);
            if(end<0 || end-start>1024 || xml.substring(start,end).indexOf('[')>=0)throw error("EPUB 包含不支持的文档类型定义。");
            xml=xml.substring(0,start)+xml.substring(end+1);
        }
        if(xml.contains("<!DOCTYPE") || xml.contains("<!ENTITY"))throw error("EPUB 包含不支持的实体定义。");
        return expandNamedReferences(xml);
    }

    static void parseXml(String xml, DefaultHandler handler)throws IOException {
        xml = normalizedXml(xml);
        try {
            SAXParserFactory factory=SAXParserFactory.newInstance();factory.setNamespaceAware(true);factory.setValidating(false);
            factory.newSAXParser().parse(new InputSource(new StringReader(xml)),handler);
        } catch(SAXException e){
            String msg=e.getMessage();
            if(msg!=null && (msg.contains("DRM")||msg.startsWith("EPUB ")))throw new IOException(msg,e);
            throw new IOException("EPUB 内部文档不完整或格式有误。",e);
        } catch(javax.xml.parsers.ParserConfigurationException e){throw new IOException("设备无法解析 EPUB。",e);}
    }
    private static final class Item {
        final String path,type;
        Item(String path,String type){this.path=path;this.type=type;}
    }

    private static Map<String,Map<String,String>> readContents(Archive archive, String opf, PackageDoc pkg) {
        // The navigation file supplies labels and anchors. The spine remains the reading order.
        for (String id : new String[]{pkg.navId, pkg.ncxId}) {
            Item item = pkg.manifest.get(id);
            if (item == null) continue;
            try {
                String path = resolve(opf, item.path);
                Navigation toc = new Navigation(path, id.equals(pkg.ncxId));
                parseXml(archive.xml(path, XML_LIMIT), toc);
                if (!toc.entries.isEmpty()) return toc.entries;
            } catch (IOException ignored) {
                // A missing or malformed optional navigation file should not hide readable chapters.
            }
        }
        return Collections.emptyMap();
    }

    private static final class Navigation extends Elements {
        final Map<String,Map<String,String>> entries = new HashMap<>();
        final String document;
        final boolean ncx;
        final StringBuilder label = new StringBuilder();
        int navDepth, labelDepth, numLinks;
        String href;

        Navigation(String document, boolean ncx) {
            this.document = document;
            this.ncx = ncx;
        }

        @Override void start(String tag, Attributes a) throws SAXException {
            if (ncx ? tag.equals("navmap") : tag.equals("nav") && hasTocType(a)) navDepth = depth;
            if (navDepth == 0) return;
            if (ncx ? tag.equals("navlabel") : tag.equals("a")) {
                labelDepth = depth;
                label.setLength(0);
                href = attr(a, "href");
            } else if (ncx && tag.equals("content")) {
                add(attr(a, "src"));
            }
        }

        private boolean hasTocType(Attributes a) {
            String type = a.getValue("http://www.idpf.org/2007/ops", "type");
            return type != null && Arrays.asList(type.split("\\s+")).contains("toc")
                || "doc-toc".equals(attr(a, "role"));
        }

        @Override public void characters(char[] c, int s, int n) {
            if (labelDepth > 0 && label.length() < 256) label.append(c, s, Math.min(n, 256-label.length()));
        }

        @Override void end(String tag) throws SAXException {
            if (depth == labelDepth) {
                if (!ncx) add(href);
                labelDepth = 0;
            }
            if (depth == navDepth) navDepth = 0;
        }

        private void add(String link) throws SAXException {
            String caption = shortText(label.toString().replaceAll("\\s+", " "), 110);
            if (link.isEmpty() || caption.isEmpty()) return;
            if (++numLinks > MAX_CHAPTERS) throw new SAXException("EPUB 目录超过上限。");
            try {
                URI uri = new URI(link.replace(" ", "%20"));
                String path = link.startsWith("#") ? document : resolve(document, link);
                String anchor = uri.getFragment() == null ? "" : uri.getFragment();
                entries.computeIfAbsent(path, key -> new HashMap<>()).putIfAbsent(anchor, caption);
            } catch (IOException | java.net.URISyntaxException ignored) { /* Ignore non-local navigation links. */ }
        }
    }

    private static final class PackageDoc extends Elements {
        final Map<String,Item> manifest=new LinkedHashMap<>();
        final String path;
        String coverId = "", legacyCoverId = "", guideCover = "";
        PackageDoc(String path) { this.path = path; }
        final List<String> spine=new ArrayList<>();
        int metadataDepth, manifestDepth, spineDepth, captureDepth, guideDepth;
        String title="",author="",field="";
        String navId="", ncxId="";
        final StringBuilder captured=new StringBuilder();
        @Override void start(String tag,Attributes a)throws SAXException{
            if(tag.equals("metadata"))metadataDepth=depth;
            if(tag.equals("manifest"))manifestDepth=depth;
            if(tag.equals("guide"))guideDepth=depth;
            if(guideDepth>0 && tag.equals("reference") && "cover".equalsIgnoreCase(attr(a,"type"))) guideCover=attr(a,"href");
            if(metadataDepth>0 && tag.equals("meta") && "cover".equalsIgnoreCase(attr(a,"name"))) legacyCoverId=attr(a,"content");
            if(tag.equals("spine")){spineDepth=depth;ncxId=attr(a,"toc");}
            if(metadataDepth>0 && captureDepth==0 && ((tag.equals("title")&&title.isEmpty())||(tag.equals("creator")&&author.isEmpty()))){
                captureDepth=depth;field=tag;captured.setLength(0);
            }
            if(manifestDepth>0 && tag.equals("item")){
                if(manifest.size()>=MAX_ENTRIES)throw new SAXException("EPUB 清单超过上限。");
                String id=attr(a,"id");
                if(id.isEmpty()||manifest.put(id,new Item(attr(a,"href"),attr(a,"media-type")))!=null)throw new SAXException("EPUB 清单标识无效。");
                List<String> properties = Arrays.asList(attr(a,"properties").split("\\s+"));
                if(properties.contains("nav"))navId=id;
                if(properties.contains("cover-image"))coverId=id;
            }
            if(spineDepth>0 && tag.equals("itemref")){
                if(spine.size()>=MAX_CHAPTERS)throw new SAXException("EPUB 阅读顺序超过上限。");
                spine.add(attr(a,"idref"));
            }
        }
        @Override public void characters(char[] c,int s,int n){if(captureDepth>0 && captured.length()<256)captured.append(c,s,Math.min(n,256-captured.length()));}
        @Override void end(String tag){
            if(depth==captureDepth){if(field.equals("title"))title=shortText(captured.toString(),100);else author=shortText(captured.toString(),80);captureDepth=0;}
            if(depth==metadataDepth)metadataDepth=0;
            if(depth==manifestDepth)manifestDepth=0;
            if(depth==guideDepth)guideDepth=0;
            if(depth==spineDepth)spineDepth=0;
        }
    }
    private static final class Body extends Elements {
        static final Set<String> SKIP=new HashSet<>(Arrays.asList("script","style","noscript","iframe","object","svg","math","canvas","form","template","audio","video"));
        static final Set<String> BLOCK=new HashSet<>(Arrays.asList("p","br","div","section","article","li","tr","td","th","blockquote","h1","h2","h3","h4","h5","h6","hr","pre","dt","dd"));
        final StringBuilder text=new StringBuilder(),title=new StringBuilder(),heading=new StringBuilder();
        final Map<String,String> anchors;
        final SortedMap<Integer,String> sections = new TreeMap<>();
        int bodyDepth,skipDepth,titleDepth,headingDepth;
        boolean space;
        Body(Map<String,String> anchors) { this.anchors = new HashMap<>(anchors); }

        void writeChapters(Pages pages, int number) throws IOException, JSONException {
            String first = firstNonEmpty(anchors.getOrDefault("", ""), heading.toString(), title.toString(), "第 "+number+" 节");
            sections.putIfAbsent(0, first);
            int start = 0;
            String name = sections.get(0);
            for (Map.Entry<Integer,String> next : sections.entrySet()) {
                writeSection(pages, name, start, next.getKey());
                start = next.getKey();
                name = next.getValue();
            }
            writeSection(pages, name, start, text.length());
        }

        private void writeSection(Pages pages, String name, int start, int end) throws IOException, JSONException {
            boolean started = false;
            for (int i = start; i <= end; i++) {
                if (i < end && text.charAt(i) != '\n') continue;
                String line = trimSpace(text.substring(start, i));
                if (!line.isEmpty()) {
                    if (!started) pages.heading(name);
                    started = true;
                    pages.paragraph(line);
                }
                start = i+1;
            }
        }

        @Override void start(String tag,Attributes a){
            if(skipDepth>0)return;
            if(SKIP.contains(tag)||a.getValue("hidden")!=null||"true".equalsIgnoreCase(attr(a,"aria-hidden"))){skipDepth=depth;return;}
            if(tag.equals("title")&&bodyDepth==0&&title.length()==0)titleDepth=depth;
            if(tag.equals("body"))bodyDepth=depth;
            if(bodyDepth>0){
                if(BLOCK.contains(tag))newline();
                String id = attr(a, "id");
                if (id.isEmpty() && tag.equals("a")) id = attr(a, "name");
                if (!id.isEmpty()) {
                    String label = anchors.remove(id);
                    if (label != null) sections.putIfAbsent(text.length(), label);
                }
                if((tag.equals("h1")||tag.equals("h2"))&&headingDepth==0&&heading.length()==0)headingDepth=depth;
            }
        }
        @Override void end(String tag){
            if(skipDepth>0){if(depth==skipDepth)skipDepth=0;return;}
            if(bodyDepth>0 && BLOCK.contains(tag))newline();
            if(depth==titleDepth)titleDepth=0;
            if(depth==headingDepth)headingDepth=0;
            if(depth==bodyDepth)bodyDepth=0;
        }
        @Override public void characters(char[] c,int start,int n){
            if(skipDepth>0)return;
            if(titleDepth>0 && title.length()<110)title.append(c,start,Math.min(n,110-title.length()));
            if(headingDepth>0 && heading.length()<110)heading.append(c,start,Math.min(n,110-heading.length()));
            if(bodyDepth<=0)return;
            for(int i=start;i<start+n;i++){
                char ch=c[i];
                if(ch==' '||ch=='\n'||ch=='\r'||ch=='\t'){space=true;continue;}
                if(space&&text.length()>0&&text.charAt(text.length()-1)!='\n')text.append(' ');
                text.append(ch);space=false;
            }
        }
        private void newline(){space=false;if(text.length()>0&&text.charAt(text.length()-1)!='\n')text.append('\n');}
    }

    private static String firstNonEmpty(String... options){for(String s:options)if(!trimSpace(s).isEmpty())return shortText(s,110);return "";}
    private static String trimSpace(String value){
        int start=0,end=value.length();
        while(start<end && (Character.isWhitespace(value.charAt(start))||value.charAt(start)=='\u00a0'))start++;
        while(end>start && (Character.isWhitespace(value.charAt(end-1))||value.charAt(end-1)=='\u00a0'))end--;
        return value.substring(start,end);
    }
    private static String shortText(String s,int n){
        String str=trimSpace(s);
        if(str.length()<=n)return str;
        int cut=Character.isHighSurrogate(str.charAt(n-1))?n-1:n;
        return str.substring(0,cut);
    }
    private static String safeName(String filename)throws IOException {
        if(filename==null)throw error("无法识别文件名。");
        String path=filename.replace('\\','/');
        String name=path.substring(path.lastIndexOf('/')+1).trim();
        if(name.length()<5||name.length()>240)throw error("文件名长度无效。");
        return name;
    }
    private static MessageDigest sha256(){try{return MessageDigest.getInstance("SHA-256");}catch(NoSuchAlgorithmException ex){throw new AssertionError(ex);}}
    private static String hex(byte[] bytes){char[] digits="0123456789abcdef".toCharArray();StringBuilder out=new StringBuilder();for(byte b:bytes)out.append(digits[(b&255)>>>4]).append(digits[b&15]);return out.toString();}
    private static byte[] slurp(InputStream is,int limit)throws IOException{
        ByteArrayOutputStream out=new ByteArrayOutputStream();byte[] buf=new byte[8192];int n;
        while((n=is.read(buf))!=-1){if(n==0)continue;if(n>limit-out.size())throw error("图书数据超过读取上限。");out.write(buf,0,n);}
        return out.toByteArray();
    }
    private static void validateId(String id)throws IOException{if(id==null||!id.matches("[0-9a-f]{64}"))throw error("图书标识无效。");}
    private static void mkdir(File dir)throws IOException{if(!dir.isDirectory()&&!dir.mkdirs()&&!dir.isDirectory())throw error("无法创建本机书库。");}
    private static void move(File from,File to)throws IOException{if(!from.renameTo(to))throw error("无法保存到本机书库，请检查剩余空间。");}
    private static void clear(File f){if(f.isDirectory()){File[] children=f.listFiles();if(children!=null)for(File c:children)clear(c);}if(f.exists())f.delete();}
    private static IOException error(String message){return new IOException(message);}
}
