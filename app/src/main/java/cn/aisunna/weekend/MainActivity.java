package cn.aisunna.weekend;

import android.app.Activity;
import android.webkit.MimeTypeMap;
import android.content.Intent;
import android.content.ActivityNotFoundException;
import android.database.Cursor;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.drawable.ColorDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.provider.MediaStore;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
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
    private static final int BOOK = 11, BACKUP = 12, EXPORT = 13, COVER = 14, SHARED_PICK = 15, SHARED_SAVE = 16, AVATAR = 17;
    private static final int READING_OPEN = 18, READING_SAVE = 19;
    private static final int BACKUP_LIMIT = 32 * 1024 * 1024;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final ExecutorService transfers = Executors.newSingleThreadExecutor();
    private ArchiveTransfer archive;
    private WebView web;
    private OfflineSpeech speech;
    private boolean resumed;
    private FrameLayout frame;
    private volatile BookImporter books;
    private String libraryKey, libraryTag;
    private static final int SPLASH_COLOR = Color.rgb(20,38,91);
    private int paperColor, topColor, bottomColor;
    private boolean readingImmersive;
    private String pickerContext;
    private String exportOwner;
    private File readingBuffer;
    private boolean restorePicker;
    private LocalData records;
    private boolean ready;
    private int activeRequest;
    private String deferredCallback;
    private File exportBuffer;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (android.os.Build.VERSION.SDK_INT >= 31) {
            getSplashScreen().setOnExitAnimationListener(view -> view.remove());
        }
        activeRequest = saved == null ? 0 : saved.getInt("request");
        exportBuffer = new File(getCacheDir(), "pending-document");
        if (activeRequest != EXPORT) exportBuffer.delete();
        pickerContext = saved == null ? null : saved.getString("picker");
        exportOwner = saved == null ? null : saved.getString("exportOwner");
        if (activeRequest == READING_SAVE) readingBuffer = readingBufferFor(exportOwner);
        restorePicker = pickerContext != null && activeRequest != 0;
        records = new LocalData(getFilesDir());
        archive = new ArchiveTransfer(records,getCacheDir());
        // The WebView stays inside the cutout and IME insets. Paint the space
        // outside it even when Android hides or makes the system bars transparent.
        frame = new FrameLayout(this) {
            private final Paint edge = new Paint();
            @Override protected void onDraw(Canvas canvas) {
                super.onDraw(canvas);
                if (topColor != paperColor && getPaddingTop() > 0) {
                    edge.setColor(topColor);
                    canvas.drawRect(0,0,getWidth(),getPaddingTop(),edge);
                }
                if (bottomColor != paperColor && getPaddingBottom() > 0) {
                    edge.setColor(bottomColor);
                    canvas.drawRect(0,getHeight() - getPaddingBottom(),getWidth(),getHeight(),edge);
                }
            }
        };
        frame.setWillNotDraw(false);
        web = new WebView(this);
        speech = new OfflineSpeech(getApplicationContext(), this::speechEvent, this::pauseReadingAloud);
        frame.addView(web);
        setContentView(frame);
        if (android.os.Build.VERSION.SDK_INT >= 29) {
            // We choose the icon contrast on each edge ourselves.
            getWindow().setStatusBarContrastEnforced(false);
            getWindow().setNavigationBarContrastEnforced(false);
        }
        setSurface(SPLASH_COLOR, SPLASH_COLOR, SPLASH_COLOR, false);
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
        // Audio is fetched after the reader taps play. Navigation and media sources are restricted below.
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebChromeClient(new WebChromeClient());
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        web.setWebViewClient(new WebViewClient() {
            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                ready = false;
                setSurface(SPLASH_COLOR, SPLASH_COLOR, SPLASH_COLOR, false);
                speech.stop();
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) { return true; }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                WebResourceResponse response = packagedAsset(request.getUrl());
                if (response != null) {
                    if (START.equals(request.getUrl().toString())) {
                        String connect = BuildConfig.API_BASE.isEmpty() ? "'none'" : BuildConfig.API_BASE + "/";
                        java.util.Map<String,String> headers = new java.util.HashMap<>();
                        headers.put("Content-Security-Policy","default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; media-src blob:; connect-src " + connect + "; frame-src 'none'; base-uri 'none'; form-action 'none'");
                        response.setResponseHeaders(headers);
                    }
                    return response;
                }
                String url = request.getUrl().toString();
                if (ASSET_ORIGIN.getScheme().equals(request.getUrl().getScheme()) &&
                        ASSET_ORIGIN.getAuthority().equals(request.getUrl().getAuthority()) &&
                        request.getUrl().getPath() != null && request.getUrl().getPath().startsWith("/book-covers/"))
                    return bookCover(request.getUrl());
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

    /** Serve flat app resources and the packaged illustration directory only. */
    private WebResourceResponse packagedAsset(Uri uri) {
        if (!ASSET_ORIGIN.getScheme().equals(uri.getScheme()) ||
                !ASSET_ORIGIN.getAuthority().equals(uri.getAuthority())) return null;
        String path = uri.getPath();
        if (path == null || !path.matches("/assets/(?:[A-Za-z0-9_-]+\\.(?:js|html|css|png|jpg)|paper/[A-Za-z0-9_-]+\\.(?:woff2|jpg))")) return null;
        String name = path.substring("/assets/".length());
        String ext = name.substring(name.lastIndexOf('.')+1);
        String mime = "woff2".equals(ext) ? "font/woff2" : "js".equals(ext) ? "application/javascript" : MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        try {
            return new WebResourceResponse(mime, mime != null && (mime.startsWith("image/") || mime.startsWith("font/")) ? null : "UTF-8", getAssets().open(name));
        } catch (IOException absent) { return null; }
    }

    private void setSurface(int paper, int top, int bottom, boolean immersive) {
        if (isDestroyed() || web == null) return;
        // Only opaque RGB values cross the bridge. Update all three edges and
        // the visibility together so a toolbar toggle cannot show stale bars.
        paper |= Color.BLACK;
        top |= Color.BLACK;
        bottom |= Color.BLACK;
        if (paper == paperColor && top == topColor && bottom == bottomColor && immersive == readingImmersive) return;
        if (paper != paperColor) {
            paperColor = paper;
            getWindow().setBackgroundDrawable(new ColorDrawable(paper));
            frame.setBackgroundColor(paper);
            web.setBackgroundColor(paper);
        }
        topColor = top;
        bottomColor = bottom;
        readingImmersive = immersive;
        frame.invalidate();
        applySystemBars();
    }

    private void applySystemBars() {
        boolean lightTop = Color.luminance(topColor) > .18f;
        boolean lightBottom = Color.luminance(bottomColor) > .18f;
        // Older releases draw opaque system bars. Newer ones reveal the frame.
        getWindow().setStatusBarColor(topColor);
        getWindow().setNavigationBarColor(bottomColor);
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController controller = getWindow().getInsetsController();
            if (controller == null) return;
            int status = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS;
            int navigation = WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            controller.setSystemBarsAppearance((lightTop ? status : 0) | (lightBottom ? navigation : 0), status | navigation);
            if (readingImmersive) {
                controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                controller.hide(WindowInsets.Type.systemBars());
            } else {
                if (android.os.Build.VERSION.SDK_INT >= 31) {
                    controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_DEFAULT);
                }
                controller.show(WindowInsets.Type.systemBars());
            }
        } else {
            View decor = getWindow().getDecorView();
            int status = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            int navigation = View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            int hide = View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY;
            int flags = decor.getSystemUiVisibility() & ~(status | navigation | hide);
            decor.setSystemUiVisibility(flags | (lightTop ? status : 0) | (lightBottom ? navigation : 0) | (readingImmersive ? hide : 0));
        }
    }

    @Override public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && frame != null) applySystemBars();
    }

    private WebResourceResponse bookCover(Uri uri) {
        java.util.List<String> parts = uri.getPathSegments();
        if (parts.size() == 3 && parts.get(2).matches("[0-9a-f]{64}\\.jpg")) {
            BookImporter library;
            synchronized (this) { library = parts.get(1).equals(libraryTag) ? books : null; }
            if (library != null) {
                try {
                    InputStream image = library.openCover(parts.get(2).substring(0,64));
                    if (image != null) return new WebResourceResponse("image/jpeg", null, 200, "OK",
                            java.util.Collections.singletonMap("Cache-Control", "no-store"), image);
                } catch (IOException ignored) { /* The book may have been removed. */ }
            }
        }
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", null, null);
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
        out.putString("exportOwner",exportOwner);
    }
    private void speechEvent(String event, String id, boolean available) {
        if (!ready || !resumed || web == null) return;
        String args = JSONObject.quote(event) + "," + JSONObject.quote(id);
        if ("ready".equals(event)) args += "," + available;
        web.evaluateJavascript("window.wkSpeechNative?.(" + args + ")", null);
    }

    private void pauseReadingAloud() {
        speech.stop();
        if (ready && web != null) web.evaluateJavascript("window.wkListenPause?.()", null);
    }

    @Override protected void onResume() {
        super.onResume();
        resumed = true;
        if (hasWindowFocus()) applySystemBars();
    }

    @Override protected void onPause() {
        resumed = false;
        pauseReadingAloud();
        super.onPause();
    }

    @Override protected void onDestroy() {
        ready = false;
        speech.close();
        io.shutdown();
        transfers.shutdownNow();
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
            int request = activeRequest;
            boolean restore = restorePicker;
            String requestOwner = exportOwner;
            restorePicker = false;
            pickerContext = null;
            exportOwner = null;
            activeRequest = 0;
            if (restore && context != null) {
                deliver("if (resumePicker(" + context + ")) {" + js + "}");
            } else if (readingRequest(request) && requestOwner != null) {
                // A session can change while the provider downloads the selected document.
                deliver("if (acSessionActive() && acLocalKey('reader-notes-v1')===" +
                        JSONObject.quote(requestOwner) + ") {" + js + "}");
            } else if (imageRequest(request) && context != null) {
                // Account switching can finish while a cloud-backed image is being decoded.
                String owner = imageOwner(context,request);
                String key = request == AVATAR ? "reader-profile-v1" : "manuscripts-v1";
                if (owner != null) deliver("if (acSessionActive() && acLocalKey('" + key + "')===" +
                        JSONObject.quote(owner) + ") {" + js + "}");
            } else {
                deliver(js);
            }
        });
    }
    private String failureCall(int request, String message) {
        String quoted = JSONObject.quote(message == null ? "" : message);
        if (request == SHARED_PICK || request == SHARED_SAVE) {
            try {
                String job = new JSONObject(pickerContext).getJSONObject("archive").getString("job");
                return archiveResult(job,null,message);
            } catch(Exception ignored){return "void 0";}
        }
        if (readingRequest(request)) return readingResult(request, null, message);
        if (request == COVER) return "coverPicked(''," + quoted + ")";
        if (request == AVATAR) return "avatarPicked(''," + quoted + ")";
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
    // Never reuse a manuscript export or a different reader's pending file.
    private File readingBufferFor(String owner) {
        return new File(getCacheDir(), "pending-reading-" + LocalData.digest(owner == null ? "" : owner));
    }
    private File documentBuffer(int request) {
        return request == READING_SAVE ? readingBuffer : exportBuffer;
    }
    private static boolean readingRequest(int request) {
        return request == READING_OPEN || request == READING_SAVE;
    }
    private static boolean savingDocument(int request) {
        return request == EXPORT || request == READING_SAVE;
    }
    private static String readingKind(int request) {
        return request == READING_SAVE ? "save" : "open";
    }
    private static String readingResult(int request, String value, String error) {
        return "window.wkReadingBackupResult?.('" + readingKind(request) + "'," +
                (value == null ? "null" : JSONObject.quote(value)) + "," +
                JSONObject.quote(error == null ? "" : error) + ")";
    }
    private boolean readingOwnerActive(String owner) {
        try {
            boolean online = !BuildConfig.API_BASE.isEmpty();
            JSONObject session = new JSONObject(records.load("auth.session." + (online ? "remote" : "device")));
            String scope = online ? "remote." + session.getString("id") : "device." + session.getString("name");
            return BuildConfig.API_BASE.equals(session.getString("base")) &&
                    (!online || session.getLong("expires") > System.currentTimeMillis()) &&
                    ("reader-notes-v1:" + scope).equals(owner);
        } catch (Exception invalid) { return false; }
    }
    private boolean readingPickerValid(int request) {
        try {
            JSONObject data = new JSONObject(pickerContext).getJSONObject("readingBackup");
            return readingKind(request).equals(data.getString("kind")) &&
                    data.getString("owner").equals(exportOwner) && readingOwnerActive(exportOwner);
        } catch (Exception invalid) { return false; }
    }
    private static boolean imageRequest(int request) { return request == COVER || request == AVATAR; }
    private static String imageOwner(String context,int request) {
        try {
            JSONObject data = new JSONObject(context).getJSONObject(request == AVATAR ? "profile" : "write");
            if (request == COVER && !"cover".equals(data.optString("kind"))) return null;
            return data.getString("owner");
        } catch (Exception invalid) { return null; }
    }
    private void launchGallery(int request) {
        // ACTION_PICK_IMAGES also exists on devices with a modular or backported picker.
        // Trying it directly avoids package visibility queries and grants access to just the chosen URI.
        try {
            startActivityForResult(new Intent(MediaStore.ACTION_PICK_IMAGES).setType("image/*"),request);
        } catch (ActivityNotFoundException | SecurityException unavailable) {
            try {
                startActivityForResult(new Intent(Intent.ACTION_GET_CONTENT).setType("image/*")
                        .addCategory(Intent.CATEGORY_OPENABLE),request);
            } catch (ActivityNotFoundException | SecurityException noGallery) {
                startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("image/*")
                        .addCategory(Intent.CATEGORY_OPENABLE),request);
            }
        }
    }
    private void launchPicker(int request, String mime, String title) {
        String kind = readingRequest(request) ? "readingBackup" : request == AVATAR ? "avatar" : request == COVER ? "cover" : "document";
        web.evaluateJavascript("capturePicker('" + kind + "')", context -> {
            pickerContext = context != null && context.startsWith("{") ? context : null;
            try {
                if (imageRequest(request)) {
                    if (pickerContext == null || imageOwner(pickerContext,request) == null) {
                        pickerContext = null;
                        failed(request,"请重新选择图片。");
                        return;
                    }
                    launchGallery(request);
                } else {
                    if (readingRequest(request) && !readingPickerValid(request)) {
                        if (request == READING_SAVE) readingBuffer.delete();
                        failed(request, "请重新登录原账号并选择文件。");
                        return;
                    }
                    boolean save = savingDocument(request) || request == SHARED_SAVE;
                    Intent intent = new Intent(save ? Intent.ACTION_CREATE_DOCUMENT : Intent.ACTION_OPEN_DOCUMENT)
                            .addCategory(Intent.CATEGORY_OPENABLE).setType(mime);
                    if (save) intent.putExtra(Intent.EXTRA_TITLE,title);
                    startActivityForResult(intent,request);
                }
            } catch (RuntimeException failure) {
                if (savingDocument(request)) documentBuffer(request).delete();
                failed(request,imageRequest(request) ? "无法打开手机相册。" : "无法打开系统文件选择器。");
            }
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
        if (request != activeRequest) return;
        if(request==SHARED_PICK || request==SHARED_SAVE){
            handleSharedResult(request,result,data);return;
        }
        if (request != BOOK && request != BACKUP && request != EXPORT && !imageRequest(request) && !readingRequest(request)) return;
        Uri uri = data == null ? null : data.getData();
        if (result != RESULT_OK || uri == null) {
            if (savingDocument(request)) documentBuffer(request).delete();
            failed(request,""); return;
        }
        if (!"content".equals(uri.getScheme())) {
            if (savingDocument(request)) documentBuffer(request).delete();
            failed(request,"所选位置无法访问。");
            return;
        }
        // On recreation the account module has not yet selected its library. Use
        // the same scoped directory that initiated the document picker.
        BookImporter target = books;
        if (request == BOOK && restorePicker && pickerContext != null) {
            try { String scope = new JSONObject(pickerContext).getString("library"); target = importerFor(scope); }
            catch (Exception invalid) { failed(request,"请重新选择图书。"); return; }
        }
        final BookImporter bookTarget = target;
        final File buffer = documentBuffer(request);
        io.execute(() -> {
            try {
                if (readingRequest(request) && !readingPickerValid(request))
                    throw new IOException("账号已切换或登录已过期，请重新选择文件。");
                if (savingDocument(request)) {
                    if (request == EXPORT && !exportBelongsToSession())
                        throw new IOException("账号已切换或登录已过期，请重新导出。");
                    if (request == READING_SAVE && (buffer.length() == 0 || buffer.length() > ReadingBackup.LIMIT))
                        throw new IOException("临时备份已失效，请重新导出。");
                    try (InputStream input = new FileInputStream(buffer);
                         OutputStream output = getContentResolver().openOutputStream(uri,"wt")) {
                        if (output == null) throw new IOException("无法写入所选文件夹。");
                        copy(input,output,Long.MAX_VALUE);
                    }
                    if (request == READING_SAVE) result(readingResult(request, documentName(uri), ""));
                    else result("documentSaved(true," + JSONObject.quote(documentName(uri)) + ")");
                } else try (InputStream input = getContentResolver().openInputStream(uri)) {
                    if (input == null) throw new IOException("所选文件无法打开。");
                    if (imageRequest(request)) {
                        String image = CoverImage.read(input,getCacheDir(),request == AVATAR ?
                                CoverImage.Target.AVATAR : CoverImage.Target.MANUSCRIPT);
                        result((request == AVATAR ? "avatarPicked(" : "coverPicked(") + JSONObject.quote(image) + ",'')");
                        return;
                    }
                    if (request == READING_OPEN) {
                        String text = ReadingBackup.read(input);
                        if (!readingPickerValid(request)) throw new IOException("请重新登录原账号并选择文件。");
                        result(readingResult(request, text, ""));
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
            } finally { if (savingDocument(request)) buffer.delete(); }
        });
    }

    private static String archiveResult(String job,JSONObject value,String error) {
        return "window.arResult?.("+JSONObject.quote(job)+","+(value==null?"null":value.toString())+","
                +JSONObject.quote(error==null?"":error)+")";
    }
    private boolean exportBelongsToSession() {
        try {
            String base=BuildConfig.API_BASE;
            boolean online=!base.isEmpty();
            JSONObject session=new JSONObject(records.load("auth.session."+(online?"remote":"device")));
            String scope=online?"remote."+session.getString("id"):"device."+session.getString("name");
            JSONObject picker=new JSONObject(pickerContext);
            String owner="manuscripts-v1:"+scope;
            return base.equals(session.getString("base")) && (!online || session.getLong("expires")>System.currentTimeMillis())
                    && owner.equals(exportOwner) && owner.equals(picker.getJSONObject("write").getString("owner"));
        } catch (Exception invalid) { return false; }
    }
    private static String transferError(Exception failure){
        if(failure instanceof java.net.SocketTimeoutException) return "文件传输超时，请重试。";
        if(failure instanceof java.net.SocketException || failure instanceof java.net.UnknownHostException)
            return "网络连接中断，请检查网络后重试。";
        String message=failure.getMessage();
        return failure instanceof IOException && message!=null && message.codePoints().anyMatch(c -> c >= 0x3400 && c <= 0x9fff)
                ? message : "文件传输未完成，请检查网络和本机空间后重试。";
    }
    private void handleSharedResult(int request,int status,Intent data){
        final String owner,job;
        try {
            JSONObject context=new JSONObject(pickerContext).getJSONObject("archive");
            job=context.getString("job");owner=context.getString("owner");
            archive.session(owner);
        } catch(Exception expired){failed(request,"请重新登录原账号并选择文件。");return;}
        final Uri uri=data==null?null:data.getData();
        io.execute(()->{
            File cache=null;boolean keep=false;
            try{
                cache=archive.buffer(owner,job);
                if(status!=RESULT_OK || uri==null){result(archiveResult(job,null,""));return;}
                if(!"content".equals(uri.getScheme())) throw new IOException("文件位置无效。");
                if(request==SHARED_PICK){
                    try(InputStream in=getContentResolver().openInputStream(uri);OutputStream out=new FileOutputStream(cache)){
                        ArchiveTransfer.copy(in,out,32*ArchiveTransfer.MIB);
                    }
                }else {
                    try(InputStream in=new FileInputStream(cache);OutputStream out=getContentResolver().openOutputStream(uri,"wt")){
                        ArchiveTransfer.copy(in,out,48*ArchiveTransfer.MIB);
                    }
                }
                archive.session(owner);
                JSONObject meta=new JSONObject().put("filename",ArchiveTransfer.filename(documentName(uri)));
                keep=request==SHARED_PICK;
                result(archiveResult(job,meta,""));
            }catch(Exception e){
                String error=request==SHARED_PICK && e instanceof ArchiveTransfer.SizeLimitException
                        ? "SHARED_FILE_TOO_LARGE" : transferError(e);
                result(archiveResult(job,null,error));
            }
            finally{if(!keep && cache!=null) cache.delete();}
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
            libraryTag = LocalData.digest(scope);
            File directory = new File(new File(getFilesDir(),"libraries"), libraryTag);
            books = new BookImporter(directory, CoverImage::writeEpubCover);
            libraryKey = scope;
        }
        return books;
    }
    private final class Bridge {
        @JavascriptInterface public boolean eraseAccountData(String scope) {
            if (scope==null || !scope.matches("(?:device\\.[a-z0-9_]{4,24}|remote\\.[a-f0-9-]{36})")) return false;
            synchronized (MainActivity.this) {
                try {
                    String key="reader-library:"+scope;
                    File dir=new File(new File(getFilesDir(),"libraries"),LocalData.digest(key));
                    BookImporter target=key.equals(libraryKey)?books:new BookImporter(dir);
                    if (target!=null) target.eraseAccount();
                    records.eraseAccount(scope);
                    java.nio.file.Files.deleteIfExists(readingBufferFor("reader-notes-v1:" + scope).toPath());
                    SpeechCache.clear(MainActivity.this);
                    if (scope.startsWith("remote.")) archive.eraseCache(scope.substring(7));
                    return true;
                } catch (IOException e) { return false; }
            }
        }
        @JavascriptInterface public String useLibrary(String scope) {
            synchronized (MainActivity.this) { importerFor(scope); return libraryTag; }
        }
        @JavascriptInterface public String loadData(String key) { return records.load(key); }
        @JavascriptInterface public boolean saveData(String key,String value) { return records.save(key,value); }
        @JavascriptInterface public int versionCode() { return BuildConfig.VERSION_CODE; }
        @JavascriptInterface public String versionName() { return BuildConfig.VERSION_NAME; }
        // Only the editorial references bundled with the application may open outside the WebView.
        @JavascriptInterface public void openReadingSource(String ref) {
            if (ref == null) return;
            final String url;
            switch (ref) {
                case "court": url = "https://www.chinawriter.com.cn/n1/2026/1118/c403988-40836321.html"; break;
                case "awards": url = "https://wyb.chinawriter.com.cn/Pad/content/202607/17/content84610.html"; break;
                case "platform": url = "https://fanqienovel.com/writer/zone/article/7587262439981318169"; break;
                default: return;
            }
            runOnUiThread(() -> {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE));
                } catch (android.content.ActivityNotFoundException e) {
                    android.widget.Toast.makeText(MainActivity.this, "本机没有可用的浏览器", android.widget.Toast.LENGTH_LONG).show();
                }
            });
        }
        @JavascriptInterface public void downloadUpdate() {
            runOnUiThread(() -> {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://api.aisunna.cn/api/app/download")));
                } catch (android.content.ActivityNotFoundException e) {
                    android.widget.Toast.makeText(MainActivity.this,"请使用浏览器打开周末读书下载页",android.widget.Toast.LENGTH_LONG).show();
                }
            });
        }
        @JavascriptInterface public String apiBase() { return BuildConfig.API_BASE; }
        @JavascriptInterface public void speechInit() {
            runOnUiThread(() -> { if (ready && resumed) speech.init(); });
        }
        @JavascriptInterface public void speechSay(String text, double rate, String id) {
            runOnUiThread(() -> { if (ready && resumed) speech.say(text, rate, id); });
        }
        @JavascriptInterface public void speechStop() { runOnUiThread(speech::stop); }
        @JavascriptInterface public String speechCacheGet(String hash) {
            return SpeechCache.get(MainActivity.this, hash);
        }
        @JavascriptInterface public void speechCachePut(String hash, String base64) {
            SpeechCache.put(MainActivity.this, hash, base64);
        }
        @JavascriptInterface public void ready() {
            runOnUiThread(() -> {ready = true; if (deferredCallback != null) { deliver(deferredCallback); deferredCallback = null; }});
        }
        @JavascriptInterface public void setReadingSurface(int paper, int top, int bottom, boolean immersive) {
            runOnUiThread(() -> setSurface(paper, top, bottom, immersive));
        }
        @JavascriptInterface public void archiveChoose(String job,String owner,boolean save,String name){
            runOnUiThread(()->{
                try{
                    archive.session(owner);archive.buffer(owner,job);
                    if(activeRequest!=0) throw new IOException("请先完成当前文件操作。");
                    startPicker(save?SHARED_SAVE:SHARED_PICK,"*/*",ArchiveTransfer.filename(name));
                }catch(Exception e){deliver(archiveResult(job,null,transferError(e)));}
            });
        }
        @JavascriptInterface public void archiveRun(String job,String owner,String action,String parameters){
            final BookImporter library;
            synchronized(MainActivity.this){
                if(!("reader-library:remote."+owner).equals(libraryKey)){
                    deliver(archiveResult(job,null,"书库账号已切换。"));return;
                }
                library=books;
            }
            transfers.execute(()->{
                try{
                    archive.session(owner);
                    JSONObject info=new JSONObject(parameters),result;
                    if(action.equals("upload")) result=archive.upload(owner,job,info,library);
                    else if(action.equals("download")) result=archive.download(owner,job,info,library);
                    else throw new IOException("未知的文件操作。");
                    deliver(archiveResult(job,result,""));
                }catch(Exception e){deliver(archiveResult(job,null,transferError(e)));}
            });
        }
        @JavascriptInterface public void pickBook() { runOnUiThread(() -> startPicker(BOOK,"*/*","")); }
        @JavascriptInterface public void pickBackup() { runOnUiThread(() -> startPicker(BACKUP,"*/*","")); }
        @JavascriptInterface public void pickReadingBackup(String owner) {
            runOnUiThread(() -> {
                if (!reserve(READING_OPEN)) return;
                exportOwner = owner;
                // Some document providers label JSON as text/plain or application/octet-stream.
                launchPicker(READING_OPEN, "*/*", "");
            });
        }
        @JavascriptInterface public void saveReadingBackup(String name, String text, String owner) {
            runOnUiThread(() -> {
                if (!reserve(READING_SAVE)) return;
                exportOwner = owner;
                readingBuffer = readingBufferFor(owner);
                io.execute(() -> {
                    try {
                        if (!readingOwnerActive(owner)) throw new IOException("请重新登录原账号并导出。");
                        try (FileOutputStream out = new FileOutputStream(readingBuffer)) {
                            ReadingBackup.write(text, out);
                            out.getFD().sync();
                        }
                    } catch (Exception failure) {
                        readingBuffer.delete();
                        failed(READING_SAVE, failure instanceof IOException && failure.getMessage() != null ?
                                failure.getMessage() : "无法准备读书资料备份。");
                        return;
                    }
                    String title = ArchiveTransfer.filename(name == null ? "周末读书-读书资料.json" : name);
                    runOnUiThread(() -> {
                        if (!isDestroyed()) launchPicker(READING_SAVE, "application/json", title);
                    });
                });
            });
        }
        @JavascriptInterface public void pickCover() { runOnUiThread(() -> startPicker(COVER,"image/*","")); }
        @JavascriptInterface public void pickAvatar() { runOnUiThread(() -> startPicker(AVATAR,"image/*","")); }
        @JavascriptInterface public void createDocument(String name,String mime,String text,String owner) {
            if (text == null || name == null || !("application/json".equals(mime) || "text/plain".equals(mime)
                    || "application/epub+zip".equals(mime) || "image/jpeg".equals(mime))) {
                failed(EXPORT,"导出格式无效。"); return;
            }
            runOnUiThread(() -> {
                if (!reserve(EXPORT)) return;
                exportOwner=owner;
                io.execute(() -> {
                    try (FileOutputStream out = new FileOutputStream(exportBuffer)) {
                        if ("application/epub+zip".equals(mime)) {
                            ManuscriptEpub.write(new JSONObject(text),out);
                        } else if ("image/jpeg".equals(mime)) {
                            out.write(CoverImage.decodeIllustration(text));
                            out.getFD().sync();
                        } else {
                            out.write(text.getBytes(StandardCharsets.UTF_8));
                            out.getFD().sync();
                        }
                    } catch (Exception e) {
                        exportBuffer.delete();
                        failed(EXPORT,e instanceof IOException && e.getMessage()!=null ? e.getMessage() : "无法准备导出文件。");
                        return;
                    }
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
