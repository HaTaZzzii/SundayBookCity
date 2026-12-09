package cn.aisunna.weekend;

import android.net.Uri;
import android.util.Base64;
import org.json.JSONObject;
import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Streams account-scoped files to the configured service. No URL comes from a message. */
final class ArchiveTransfer {
    static final long MIB = 1024L * 1024;
    private final LocalData records;
    private final File cache;
    ArchiveTransfer(LocalData records, File directory) {
        this.records = records;
        cache = new File(directory,"shared-transfers");
        File[] old=cache.listFiles();
        if(old!=null) for(File file:old) if(file.lastModified()<System.currentTimeMillis()-86400000L) file.delete();
    }
    JSONObject session(String owner) throws IOException {
        try {
            JSONObject s = new JSONObject(records.load("auth.session.remote"));
            if (!BuildConfig.API_BASE.isEmpty() && BuildConfig.API_BASE.equals(s.getString("base"))
                    && owner.equals(s.getString("id")) && s.getLong("expires") > System.currentTimeMillis()
                    && !s.getString("token").isEmpty()) return s;
        } catch (Exception ignored) {}
        throw new IOException("请登录原账号后重试。");
    }
    File buffer(String owner,String job) throws IOException {
        if(!job.matches("[0-9a-f]{32}")) throw new IOException("无效的传输编号。");
        if(!cache.isDirectory() && !cache.mkdirs() && !cache.isDirectory()) throw new IOException("无法使用本机文件缓存。");
        return new File(cache,LocalData.digest(owner)+"-"+job);
    }
    void eraseCache(String owner) throws IOException {
        String prefix=LocalData.digest(owner)+"-";
        if (!cache.exists()) return;
        File[] buffers=cache.listFiles((dir,name)->name.startsWith(prefix));
        if (buffers==null) throw new IOException("无法访问传输缓存。");
        for (File file:buffers) java.nio.file.Files.deleteIfExists(file.toPath());
    }
    static final class SizeLimitException extends IOException {
        SizeLimitException(long max){super("文件超过 "+(max/MIB)+" MiB 上限。");}
    }
    static void copy(InputStream in, OutputStream out, long max) throws IOException {
        if(in==null || out==null) throw new IOException("文件无法打开。");
        byte[] block=new byte[32768];long total=0;
        for(int n;(n=in.read(block))!=-1;) {
            total+=n;
            if(total>max) throw new SizeLimitException(max);
            out.write(block,0,n);
        }
    }
    static String clean(String input, int limit) {
        String value=input.replaceAll("[\\p{Cntrl}]"," ").trim();
        if(value.length()>limit) value=value.substring(0,limit);
        if(!value.isEmpty() && Character.isHighSurrogate(value.charAt(value.length()-1))) value=value.substring(0,value.length()-1);
        return value;
    }
    static String filename(String input) {
        String name=input.replace('/','_').replace('\\','_').trim();
        int dot=name.lastIndexOf('.');
        if(name.length()>160 && dot>0 && name.length()-dot<=12) return clean(name,148)+clean(name.substring(dot),12);
        return name.isEmpty() ? "附件" : clean(name,160);
    }
    private HttpURLConnection connect(Uri address,String owner) throws Exception {
        JSONObject auth=session(owner);
        HttpURLConnection conn=(HttpURLConnection)new URL(address.toString()).openConnection();
        conn.setInstanceFollowRedirects(false);conn.setUseCaches(false);
        conn.setConnectTimeout(12000);conn.setReadTimeout(60000);
        conn.setRequestProperty("Authorization","Bearer "+auth.getString("token"));
        return conn;
    }
    private void requireSuccess(HttpURLConnection conn) throws IOException {
        int status=conn.getResponseCode();
        if(status>=200 && status<300) return;
        String message="传输失败（"+status+"），请稍后重试。";
        try(InputStream in=conn.getErrorStream()){
            if(in!=null){
                ByteArrayOutputStream body=new ByteArrayOutputStream(); copy(in,body,65536);
                String detail=new JSONObject(body.toString("UTF-8")).optString("error");
                if(!detail.isEmpty()) message=detail;
            }
        } catch(Exception ignored){}
        throw new IOException(message);
    }
    JSONObject upload(String owner,String job,JSONObject info,BookImporter library) throws Exception {
        File tmp=buffer(owner,job), source;
        String kind=info.getString("kind");
        try {
            if(kind.equals("import")) {
                source=library.shareFile(info.optString("localId",info.getString("key")),tmp,info);
                if (info.optBoolean("textCopy")) info.put("original","0");
            }
            else if(kind.equals("work")){
                try(OutputStream out=new BufferedOutputStream(new FileOutputStream(tmp))){
                    ManuscriptEpub.write(info.getJSONObject("book"),out);
                }
                source=tmp;
            } else if(kind.equals("file")) source=tmp;
            else throw new IOException("无法识别文件类型。");
            long maximum=(kind.equals("import")?48:32)*MIB;
            if(!source.isFile()) throw new IOException("文件已失效，请重新选择。");
            if(source.length()>maximum) throw new IOException("文件超过 "+(maximum/MIB)+" MiB 上限。");
            JSONObject metadata=new JSONObject();
            for(String key:new String[]{"kind","key","revision","format","original","pin","encoding"})
                if(info.has(key))metadata.put(key,info.optString(key));
            for(String key:new String[]{"title","author","preview"})
                metadata.put(key,clean(info.optString(key),key.equals("preview")?160:180));
            metadata.put("filename",filename(info.getString("filename")));
            HttpURLConnection conn=connect(Uri.parse(BuildConfig.API_BASE+"/api/resources"),owner);
            try {
                conn.setRequestMethod("POST");conn.setDoOutput(true);conn.setFixedLengthStreamingMode(source.length());
                conn.setRequestProperty("Content-Type","application/octet-stream");
                conn.setRequestProperty("X-Book-Metadata",Base64.encodeToString(metadata.toString().getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP));
                try(InputStream in=new FileInputStream(source);OutputStream out=conn.getOutputStream()){copy(in,out,maximum);}
                requireSuccess(conn);
                try(InputStream in=conn.getInputStream()) {
                    ByteArrayOutputStream result=new ByteArrayOutputStream();
                    copy(in,result,65536);return new JSONObject(result.toString("UTF-8")).getJSONObject("resource");
                }
            } finally { conn.disconnect(); }
        } finally {tmp.delete();}
    }
    JSONObject download(String owner,String job,JSONObject info,BookImporter library) throws Exception {
        String id=info.getString("id");
        if(!id.matches("[a-zA-Z0-9_-]{1,128}")) throw new IOException("附件编号无效。");
        String mode=info.getString("mode");
        File tmp=buffer(owner,job);
        HttpURLConnection conn=connect(Uri.parse(BuildConfig.API_BASE+"/api/resources/"+id+"/download"),owner);
        boolean retain=false;
        try{
            requireSuccess(conn);
            try(InputStream in=conn.getInputStream();OutputStream out=new FileOutputStream(tmp)){copy(in,out,48*MIB);}
            if(info.has("size") && tmp.length()!=info.getLong("size")) throw new IOException("文件下载不完整，请重试。");
            session(owner);
            if(mode.equals("shelf") || mode.equals("cloud")){
                String format=info.getString("format"), name=filename(info.getString("filename"));
                if(!(format.equals("epub")||format.equals("txt"))) throw new IOException("此格式可另存到手机。");
                if(!name.toLowerCase(java.util.Locale.ROOT).endsWith("."+format)) name+="."+format;
                try(InputStream in=new FileInputStream(tmp)){
                    if(mode.equals("cloud")) return library.restore(in,name,info.optString("encoding",""),info.getString("digest"));
                    return library.prepare(in,name);
                }
            }
            if(!mode.equals("save"))throw new IOException("请选择文件的保存方式。");
            retain=true;return new JSONObject();
        } finally {conn.disconnect();if(!retain)tmp.delete();}
    }
}
