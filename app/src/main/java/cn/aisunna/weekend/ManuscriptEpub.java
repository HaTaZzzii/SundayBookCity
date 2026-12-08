package cn.aisunna.weekend;

import org.json.JSONArray;
import org.json.JSONObject;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.zip.CRC32;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/** A portable reading copy of one manuscript, in its saved chapter order. */
public final class ManuscriptEpub {
    private static final String XHTML = "http://www.w3.org/1999/xhtml";
    private static final String JPEG = "data:image/jpeg;base64,";
    private static final long ZIP_DATE = LocalDate.of(2000,1,1).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli();
    // A constant local entry timestamp makes retries of a saved version byte-identical.
    private static ZipEntry entry(String name) {
        ZipEntry result = new ZipEntry(name);
        result.setTime(ZIP_DATE);
        return result;
    }
    private static String xml(String text) {
        StringBuilder result = new StringBuilder();
        text.codePoints().forEach(c -> {
            if (c == '&') result.append("&amp;");
            else if (c == '<') result.append("&lt;");
            else if (c == '>') result.append("&gt;");
            else if (c == 9 || c == 10 || c == 13 || (c >= 32 && c <= 0xd7ff)
                    || (c >= 0xe000 && c <= 0xfffd) || c >= 0x10000) result.appendCodePoint(c);
        });
        return result.toString();
    }
    private static void put(ZipOutputStream zip, String name, String text) throws IOException {
        zip.putNextEntry(entry(name));
        zip.write(text.getBytes(StandardCharsets.UTF_8));
        zip.closeEntry();
    }
    private static String jacket(JSONObject book) {
        String background;
        switch (book.optString("color")) {
            case "sand": background="#ba9c65"; break;
            case "clay": background="#a16a59"; break;
            default: background="#77908a";
        }
        StringBuilder svg=new StringBuilder("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 360 510\">")
            .append("<rect width=\"360\" height=\"510\" fill=\"").append(background).append("\"/>");
        for(int i=0;i<5;i++) svg.append("<path d=\"M-80 ").append(480+i*19)
            .append(" Q80 ").append(240+i*19).append(" 420 ").append(252+i*19)
            .append("\" fill=\"none\" stroke=\"#e1d7b7\" stroke-width=\"2\"/>");
        int[] title=book.optString("title").codePoints().limit(15).toArray();
        for(int i=0;i<Math.min(14,title.length);i++) {
            String ch=(i==13 && title.length>14)?"…":new String(Character.toChars(title[i]));
            svg.append("<text x=\"").append(271-i/7*58).append("\" y=\"").append(72+i%7*45)
                .append("\" fill=\"#fff7e4\" font-family=\"serif\" font-size=\"39\">").append(xml(ch)).append("</text>");
        }
        return svg.append("<text x=\"33\" y=\"471\" fill=\"#fff7e4\" font-size=\"21\">")
            .append(xml(book.optString("author"))).append("</text></svg>").toString();
    }
    public static void write(JSONObject book, OutputStream output) throws IOException {
        JSONArray chapters = book.optJSONArray("chapters");
        if (chapters == null || chapters.length() > 4000) throw new IOException("章节目录无效或超过导出上限。");
        String title=xml(book.optString("title")), author=xml(book.optString("author"));
        String identifier=xml(book.optString("id"));
        String modified=Instant.ofEpochMilli(book.optLong("edited",0)).truncatedTo(ChronoUnit.SECONDS).toString();
        String prefix="<html xmlns=\""+XHTML+"\" xml:lang=\"zh-CN\"><head><title>";
        String coverData=book.optString("coverImage","");
        boolean photo=coverData.startsWith(JPEG);
        try (ZipOutputStream zip=new ZipOutputStream(output)) {
            byte[] mime="application/epub+zip".getBytes(StandardCharsets.US_ASCII);
            ZipEntry mimeEntry=entry("mimetype");
            CRC32 crc=new CRC32(); crc.update(mime);
            mimeEntry.setMethod(ZipEntry.STORED); mimeEntry.setSize(mime.length); mimeEntry.setCompressedSize(mime.length); mimeEntry.setCrc(crc.getValue());
            zip.putNextEntry(mimeEntry); zip.write(mime); zip.closeEntry();
            put(zip,"META-INF/container.xml","<container version=\"1.0\" xmlns=\"urn:oasis:names:tc:opendocument:xmlns:container\"><rootfiles><rootfile full-path=\"book.opf\" media-type=\"application/oebps-package+xml\"/></rootfiles></container>");
            String manifest="<item id=\"nav\" href=\"nav.xhtml\" properties=\"nav\" media-type=\"application/xhtml+xml\"/>";
            if (photo) {
                byte[] image;
                try { image=Base64.getDecoder().decode(coverData.substring(JPEG.length())); }
                catch (IllegalArgumentException e) { throw new IOException("作品封面数据有误。",e); }
                zip.putNextEntry(entry("cover.jpg")); zip.write(image); zip.closeEntry();
                manifest+="<item id=\"cover\" href=\"cover.jpg\" media-type=\"image/jpeg\" properties=\"cover-image\"/>";
            } else {
                put(zip,"cover.svg",jacket(book));
                manifest+="<item id=\"cover\" href=\"cover.svg\" media-type=\"image/svg+xml\" properties=\"cover-image\"/>";
            }
            StringBuilder items=new StringBuilder(manifest), spine=new StringBuilder(), toc=new StringBuilder();
            for(int i=0;i<Math.max(chapters.length(),1);i++) {
                JSONObject chapter=chapters.optJSONObject(i);
                if(chapter==null && chapters.length()>0) throw new IOException("无法读取作品章节。");
                String heading=chapter==null?title:xml(chapter.optString("title")).trim();
                if(heading.isEmpty()) heading="第"+(i+1)+"章";
                String name="chapter-"+(i+1), href=name+".xhtml";
                items.append("<item id=\"").append(name).append("\" href=\"").append(href).append("\" media-type=\"application/xhtml+xml\"/>");
                spine.append("<itemref idref=\"").append(name).append("\"/>");
                toc.append("<li><a href=\"").append(href).append("\">").append(heading).append("</a></li>");
                String body=chapter==null?author:xml(chapter.optString("body"));
                put(zip,href,prefix+heading+"</title></head><body><h1>"+heading+"</h1><p>"+
                    body.replace("\r\n","\n").replace('\r','\n').replace("\n","</p><p>")+"</p></body></html>");
            }
            put(zip,"nav.xhtml","<html xmlns=\""+XHTML+"\" xmlns:epub=\"http://www.idpf.org/2007/ops\" xml:lang=\"zh-CN\"><head><title>目录</title></head><body><nav epub:type=\"toc\"><h1>目录</h1><ol>"+toc+"</ol></nav></body></html>");
            put(zip,"book.opf","<package xmlns=\"http://www.idpf.org/2007/opf\" version=\"3.0\" unique-identifier=\"work\"><metadata xmlns:dc=\"http://purl.org/dc/elements/1.1/\"><dc:identifier id=\"work\">"+identifier+"</dc:identifier><dc:title>"+title+"</dc:title><dc:creator>"+author+"</dc:creator><dc:language>zh-CN</dc:language><meta property=\"dcterms:modified\">"+modified+"</meta></metadata><manifest>"+items+"</manifest><spine>"+spine+"</spine></package>");
        }
    }
}
