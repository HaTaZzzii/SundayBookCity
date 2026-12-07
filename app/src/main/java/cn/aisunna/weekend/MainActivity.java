package cn.aisunna.weekend;

import android.app.Activity;
import android.webkit.MimeTypeMap;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import org.json.JSONObject;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    // The USB build uses a loopback origin for the bundled UI and its API.
    // This keeps fetch same-origin even when the phone has no internet connection.
    private static final Uri ASSET_ORIGIN = Uri.parse(BuildConfig.LOCAL_OPERATIONS ?
            BuildConfig.API_BASE : "https://appassets.androidplatform.net");
    private static final String START = ASSET_ORIGIN + "/assets/index.html";
    private static final int BOOK = 11, BACKUP = 12, EXPORT = 13, COVER = 14;
    private static final int BACKUP_LIMIT = 32 * 1024 * 1024;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private WebView web;
    private FrameLayout frame;
    private volatile BookImporter books;
    private String libraryKey;
    private String pickerContext;
    private boolean restorePicker;
    private LocalData records;
    private boolean ready;
    private int activeRequest;
    private String deferredCallback;
    private File exportBuffer;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        activeRequest = saved == null ? 0 : saved.getInt("request");
        exportBuffer = new File(getCacheDir(), "pending-document");
        if (activeRequest != EXPORT) exportBuffer.delete();
        pickerContext = saved == null ? null : saved.getString("picker");
        restorePicker = pickerContext != null && activeRequest != 0;
        records = new LocalData(getFilesDir());
        frame = new FrameLayout(this);
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(250,248,242));
        frame.addView(web);
        setContentView(frame);
        setBars(false);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            frame.setOnApplyWindowInsetsListener((v,insets) -> {
                android.graphics.Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(i.left,i.top,i.right,i.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebChromeClient(new WebChromeClient());
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) { return true; }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                WebResourceResponse response = packagedAsset(request.getUrl());
                if (response != null) {
                    if (START.equals(request.getUrl().toString())) {
                        String connect = BuildConfig.API_BASE.isEmpty() ? "'none'" : BuildConfig.API_BASE + "/";
                        java.util.Map<String,String> headers = new java.util.HashMap<>();
                        headers.put("Content-Security-Policy","default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src " + connect + "; frame-src 'none'; base-uri 'none'; form-action 'none'");
                        response.setResponseHeaders(headers);
                    }
                    return response;
                }
                String url = request.getUrl().toString();
                if (!request.isForMainFrame() && !BuildConfig.API_BASE.isEmpty() && url.startsWith(BuildConfig.API_BASE + "/api/")) return null;
                return new WebResourceResponse("text/plain","UTF-8",403,"Forbidden",null,new ByteArrayInputStream(new byte[0]));
            }
        });
        web.addJavascriptInterface(new Bridge(), "Android");
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::navigateBack);
        }
        web.loadUrl(START);
    }

    /** Serve only the bundled, flat asset directory at a secure origin. */
    private WebResourceResponse packagedAsset(Uri uri) {
        if (!ASSET_ORIGIN.getScheme().equals(uri.getScheme()) ||
                !ASSET_ORIGIN.getAuthority().equals(uri.getAuthority())) return null;
        String path = uri.getPath();
        if (path == null || !path.matches("/assets/[A-Za-z0-9_-]+\\.(js|html|css|png|jpg)")) return null;
        String name = path.substring("/assets/".length());
        String ext = name.substring(name.lastIndexOf('.')+1);
        String mime = "js".equals(ext) ? "application/javascript" : MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        try {
            return new WebResourceResponse(mime, mime != null && mime.startsWith("image/") ? null : "UTF-8", getAssets().open(name));
        } catch (IOException absent) { return null; }
    }

    private void setBars(boolean dark) {
        int color = dark ? Color.rgb(31,46,48) : Color.rgb(250,248,242);
        frame.setBackgroundColor(color);
        getWindow().setStatusBarColor(color);
        getWindow().setNavigationBarColor(color);
        View decor = getWindow().getDecorView();
        int flags = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        decor.setSystemUiVisibility(dark ? decor.getSystemUiVisibility() & ~flags : decor.getSystemUiVisibility() | flags);
    }

    // Android 13+ uses the platform dispatcher registered in onCreate.
    @android.annotation.SuppressLint("GestureBackNavigation")
    @Override public void onBackPressed() { navigateBack(); }
    private void navigateBack() {
        if (!ready || web == null) { super.onBackPressed(); return; }
        web.evaluateJavascript("handleBack()", handled -> { if (!"true".equals(handled)) moveTaskToBack(true); });
    }
    @Override protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        out.putInt("request", activeRequest);
        out.putString("picker",pickerContext);
    }
    @Override protected void onDestroy() {
        ready = false;
        io.shutdown();
        if (web != null) { frame.removeView(web); web.removeJavascriptInterface("Android"); web.destroy(); web = null; }
        super.onDestroy();
    }

    private void deliver(String js) {
        runOnUiThread(() -> {
            if (isDestroyed() || web == null) return;
            if (ready) web.evaluateJavascript(js,null); else deferredCallback = js;
        });
    }
    private void result(String js) {
        runOnUiThread(() -> {
            String context = pickerContext;
            boolean restore = restorePicker;
            restorePicker = false;
            pickerContext = null;
            activeRequest = 0;
            if (restore && context != null) {
                deliver("if (resumePicker(" + context + ")) {" + js + "}");
            } else {
                deliver(js);
            }
        });
    }
    private String failureCall(int request, String message) {
        String quoted = JSONObject.quote(message == null ? "" : message);
        if (request == COVER) return "coverPicked(''," + quoted + ")";
        String call = request == EXPORT ? "documentSaved(false," + quoted + ")" :
                (request == BOOK ? "bookPickFailed(" : "backupPickFailed(") + quoted + ")";
        return call;
    }
    private void failed(int request, String message) { result(failureCall(request,message)); }

    private boolean reserve(int request) {
        if (activeRequest != 0) {
            deliver(failureCall(request,"文件操作进行中，请稍后再试。"));
            return false;
        }
        activeRequest = request;
        return true;
    }
    private void startPicker(int request, String mime, String title) {
        if (reserve(request)) launchPicker(request,mime,title);
    }
    private void launchPicker(int request, String mime, String title) {
        Intent intent = new Intent(request == EXPORT ? Intent.ACTION_CREATE_DOCUMENT : Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(mime);
        if (request == EXPORT) intent.putExtra(Intent.EXTRA_TITLE,title);
        web.evaluateJavascript("capturePicker()", context -> {
            pickerContext = context != null && context.startsWith("{") ? context : null;
            try { startActivityForResult(intent,request); }
            catch (RuntimeException failure) { failed(request,"无法打开系统文件选择器。"); }
        });
    }

    private String documentName(Uri uri) {
        try (Cursor c = getContentResolver().query(uri,new String[]{OpenableColumns.DISPLAY_NAME},null,null,null)) {
            if (c != null && c.moveToFirst() && c.getString(0) != null) return c.getString(0);
        } catch (RuntimeException ignored) { /* Some cloud providers omit the display name. */ }
        return uri.getLastPathSegment() == null ? "" : uri.getLastPathSegment();
    }

    private String bookName(Uri uri) {
        String name = documentName(uri);
        // Some document providers expose a title or an opaque ID without the extension.
        String lower = name.toLowerCase(java.util.Locale.ROOT);
        if (!lower.endsWith(".epub") && !lower.endsWith(".txt")) {
            try {
                String mime = getContentResolver().getType(uri);
                if ("application/epub+zip".equalsIgnoreCase(mime)) {
                    return (name.trim().isEmpty() ? "未命名图书" : name) + ".epub";
                }
            } catch (RuntimeException ignored) { /* Use the supplied filename. */ }
        }
        return name;
    }

    @Override protected void onActivityResult(int request,int result,Intent data) {
        super.onActivityResult(request,result,data);
        if (request != BOOK && request != BACKUP && request != EXPORT && request != COVER) return;
        Uri uri = data == null ? null : data.getData();
        if (result != RESULT_OK || uri == null) {
            if (request == EXPORT) exportBuffer.delete();
            failed(request,""); return;
        }
        if (!"content".equals(uri.getScheme())) { failed(request,"所选位置无法访问。"); return; }
        // On recreation the account module has not yet selected its library. Use
        // the same scoped directory that initiated the document picker.
        BookImporter target = books;
        if (request == BOOK && restorePicker && pickerContext != null) {
            try { String scope = new JSONObject(pickerContext).getString("library"); target = importerFor(scope); }
            catch (Exception invalid) { failed(request,"请重新选择图书。"); return; }
        }
        final BookImporter bookTarget = target;
        io.execute(() -> {
            try {
                if (request == EXPORT) {
                    try (InputStream input = new FileInputStream(exportBuffer);
                         OutputStream output = getContentResolver().openOutputStream(uri,"wt")) {
                        if (output == null) throw new IOException("无法写入所选文件夹。");
                        copy(input,output,Long.MAX_VALUE);
                    }
                    result("documentSaved(true," + JSONObject.quote(documentName(uri)) + ")");
                } else try (InputStream input = getContentResolver().openInputStream(uri)) {
                    if (input == null) throw new IOException("所选文件无法打开。");
                    if (request == COVER) {
                        result("coverPicked(" + JSONObject.quote(CoverImage.read(input, getCacheDir())) + ",'')");
                        return;
                    }
                    if (request == BOOK) result("bookPicked(" + bookTarget.prepare(input,bookName(uri)).toString() + ")");
                    else {
                        ByteArrayOutputStream content = new ByteArrayOutputStream();
                        copy(input,content,BACKUP_LIMIT);
                        result("backupPicked(" + JSONObject.quote(content.toString("UTF-8")) + ")");
                    }
                }
            } catch (Exception failure) {
                failed(request, failure instanceof IOException && failure.getMessage() != null ?
                    failure.getMessage() : "文件处理失败，请重新选择。");
            } finally { if (request == EXPORT) exportBuffer.delete(); }
        });
    }

    private static void copy(InputStream input,OutputStream output,long limit) throws IOException {
        byte[] bytes = new byte[32768]; long total = 0;
        for (int n; (n=input.read(bytes)) != -1;) {
            total += n;
            if (total > limit) throw new IOException("备份文件超过 32 MB。");
            output.write(bytes,0,n);
        }
    }

    private synchronized BookImporter importerFor(String scope) {
        if (scope == null || scope.length() > 512 || !scope.startsWith("reader-library:")) {
            throw new IllegalArgumentException("无效的书库");
        }
        if (!scope.equals(libraryKey)) {
            File directory = new File(new File(getFilesDir(),"libraries"), LocalData.digest(scope));
            books = new BookImporter(directory);
            libraryKey = scope;
        }
        return books;
    }
    private final class Bridge {
        @JavascriptInterface public void useLibrary(String scope) { importerFor(scope); }
        @JavascriptInterface public String loadData(String key) { return records.load(key); }
        @JavascriptInterface public boolean saveData(String key,String value) { return records.save(key,value); }
        @JavascriptInterface public String apiBase() { return BuildConfig.API_BASE; }
        @JavascriptInterface public void ready() {
            runOnUiThread(() -> {ready = true; if (deferredCallback != null) { deliver(deferredCallback); deferredCallback = null; }});
        }
        @JavascriptInterface public void setBarsDark(boolean dark) {runOnUiThread(() -> setBars(dark));}
        @JavascriptInterface public void pickBook() { runOnUiThread(() -> startPicker(BOOK,"*/*","")); }
        @JavascriptInterface public void pickBackup() { runOnUiThread(() -> startPicker(BACKUP,"*/*","")); }
        @JavascriptInterface public void pickCover() { runOnUiThread(() -> startPicker(COVER,"image/*","")); }
        @JavascriptInterface public void createDocument(String name,String mime,String text) {
            if (text == null || name == null || !("application/json".equals(mime) || "text/plain".equals(mime))) {
                failed(EXPORT,"导出格式无效。"); return;
            }
            runOnUiThread(() -> {
                if (!reserve(EXPORT)) return;
                io.execute(() -> {
                    try (FileOutputStream out = new FileOutputStream(exportBuffer)) {
                        out.write(text.getBytes(StandardCharsets.UTF_8));
                        out.getFD().sync();
                    } catch (IOException e) { failed(EXPORT,"无法准备导出文件。"); return; }
                    runOnUiThread(() -> { if (!isDestroyed()) launchPicker(EXPORT,mime,name); });
                });
            });
        }
        @JavascriptInterface public String recodeBook(String id, String encoding) {
            try { return books.recode(id,encoding).toString(); }
            catch (Exception failure) { JSONObject error=new JSONObject(); try { error.put("error","无法按此编码读取文件"); } catch(Exception ignored) {} return error.toString(); }
        }
        @JavascriptInterface public String commitBook(String id) {
            try { books.commit(id); return ""; } catch (Exception failure) { return "无法保存图书，请检查可用空间。"; }
        }
        @JavascriptInterface public String readPage(String id,int page) {
            try { return books.readPage(id,page); } catch (Exception failure) { return ""; }
        }
        @JavascriptInterface public void discardBook(String id) { try { books.discard(id); } catch (Exception ignored) {} }
        @JavascriptInterface public void deleteBook(String id) { try { books.delete(id); } catch (Exception ignored) {} }
    }
}
