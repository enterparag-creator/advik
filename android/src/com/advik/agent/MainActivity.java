package com.advik.agent;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.OpenableColumns;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

public class MainActivity extends Activity {
    private static final int FILE_CHOOSER_REQ = 1001;
    private static final int AUDIO_PERM_REQ = 1002;
    private static final int GGUF_PICK_REQ = 1003;

    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;
    private PermissionRequest pendingWebPermission;
    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final ExecutorService llmExecutor = Executors.newSingleThreadExecutor();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final AtomicBoolean downloadCancel = new AtomicBoolean(false);
    private volatile String activeModelName = "";

    private File getModelsDir() {
        File dir = new File(getFilesDir(), "models");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private String sanitizeFileName(String name) {
        if (name == null || name.isEmpty()) return "model.gguf";
        String clean = name.replaceAll("[^a-zA-Z0-9._-]", "_");
        if (!clean.toLowerCase().endsWith(".gguf")) clean += ".gguf";
        return clean;
    }

    private void emitModelEvent(JSONObject ev) {
        final String json = ev.toString();
        mainHandler.post(() -> {
            if (webView != null) {
                webView.evaluateJavascript("window.__advikModelEvent && window.__advikModelEvent(" + json + ");", null);
            }
        });
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#131210"));
        applySystemBars();

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        webView.addJavascriptInterface(new AdvikBridge(), "AdvikNative");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme();
                if ("http".equals(scheme) || "https".equals(scheme)) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    } catch (Exception ignored) {}
                    return true;
                }
                return false;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage consoleMessage) {
                return true;
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) filePathCallback.onReceiveValue(null);
                filePathCallback = callback;
                try {
                    startActivityForResult(params.createIntent(), FILE_CHOOSER_REQ);
                } catch (Exception e) {
                    filePathCallback = null;
                    Toast.makeText(MainActivity.this, "Cannot open file picker", Toast.LENGTH_SHORT).show();
                    return false;
                }
                return true;
            }

            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> {
                    boolean needsAudio = false;
                    for (String res : request.getResources()) {
                        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) needsAudio = true;
                    }
                    if (needsAudio && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
                            checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                        pendingWebPermission = request;
                        requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, AUDIO_PERM_REQ);
                    } else {
                        request.grant(request.getResources());
                    }
                });
            }
        });

        setContentView(webView);
        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl("file:///android_asset/index.html");
        }
    }

    private void applySystemBars() {
        int night = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        int navColor = (night == Configuration.UI_MODE_NIGHT_YES)
                ? Color.parseColor("#1B1917")
                : Color.parseColor("#FFFFFF");
        getWindow().setStatusBarColor(Color.parseColor("#0F6B5E"));
        getWindow().setNavigationBarColor(navColor);
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) webView.saveState(outState);
    }

    private String queryDisplayName(Uri uri) {
        String name = "model.gguf";
        try (Cursor c = getContentResolver().query(uri, null, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) name = c.getString(idx);
            }
        } catch (Exception ignored) {}
        return sanitizeFileName(name);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == FILE_CHOOSER_REQ && filePathCallback != null) {
            filePathCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
            filePathCallback = null;
        } else if (requestCode == GGUF_PICK_REQ && resultCode == RESULT_OK && data != null && data.getData() != null) {
            final Uri uri = data.getData();
            final String fileName = queryDisplayName(uri);
            executor.execute(() -> {
                File out = new File(getModelsDir(), fileName);
                try (InputStream is = getContentResolver().openInputStream(uri);
                     OutputStream os = new FileOutputStream(out)) {
                    byte[] buf = new byte[65536];
                    long copied = 0;
                    int n;
                    while ((n = is.read(buf)) != -1) {
                        os.write(buf, 0, n);
                        copied += n;
                    }
                    JSONObject ev = new JSONObject();
                    ev.put("type", "done");
                    ev.put("name", fileName);
                    ev.put("sizeBytes", copied);
                    emitModelEvent(ev);
                } catch (Exception e) {
                    if (out.exists()) out.delete();
                    try {
                        JSONObject ev = new JSONObject();
                        ev.put("type", "error");
                        ev.put("error", e.getMessage() != null ? e.getMessage() : "Failed to import GGUF");
                        emitModelEvent(ev);
                    } catch (Exception ignored) {}
                }
            });
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == AUDIO_PERM_REQ && pendingWebPermission != null) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                pendingWebPermission.grant(pendingWebPermission.getResources());
            } else {
                pendingWebPermission.deny();
            }
            pendingWebPermission = null;
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null) {
            webView.evaluateJavascript("(window.__advikBack ? window.__advikBack() : false)", value -> {
                if (!"true".equals(value)) MainActivity.super.onBackPressed();
            });
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        downloadCancel.set(true);
        if (AdvikLlama.isAvailable()) AdvikLlama.nativeUnloadModel();
        executor.shutdownNow();
        llmExecutor.shutdownNow();
        if (webView != null) webView.destroy();
        super.onDestroy();
    }

    private final class AdvikBridge {
        @JavascriptInterface
        public String getPlatform() {
            return "android-apk";
        }

        @JavascriptInterface
        public boolean hasOnDeviceEngine() {
            return AdvikLlama.isAvailable();
        }

        @JavascriptInterface
        public String getActiveLocalModel() {
            return (AdvikLlama.isAvailable() && AdvikLlama.nativeIsLoaded()) ? activeModelName : "";
        }

        @JavascriptInterface
        public String listLocalModels() {
            JSONArray arr = new JSONArray();
            File[] files = getModelsDir().listFiles();
            if (files != null) {
                for (File f : files) {
                    if (f.isFile() && f.getName().toLowerCase().endsWith(".gguf")) {
                        try {
                            JSONObject o = new JSONObject();
                            o.put("name", f.getName());
                            o.put("sizeBytes", f.length());
                            o.put("loaded", f.getName().equals(activeModelName) && AdvikLlama.isAvailable() && AdvikLlama.nativeIsLoaded());
                            arr.put(o);
                        } catch (Exception ignored) {}
                    }
                }
            }
            return arr.toString();
        }

        @JavascriptInterface
        public void downloadModel(final String urlStr, final String rawFileName) {
            downloadCancel.set(false);
            final String fileName = sanitizeFileName(rawFileName);
            executor.execute(() -> {
                HttpURLConnection conn = null;
                File partFile = new File(getModelsDir(), fileName + ".part");
                File finalFile = new File(getModelsDir(), fileName);
                try {
                    String currentUrl = urlStr;
                    int redirects = 0;
                    while (true) {
                        URL url = new URL(currentUrl);
                        String proto = url.getProtocol();
                        if (!"https".equalsIgnoreCase(proto) && !"http".equalsIgnoreCase(proto)) {
                            throw new IllegalArgumentException("Only http/https downloads allowed");
                        }
                        conn = (HttpURLConnection) url.openConnection();
                        conn.setInstanceFollowRedirects(false);
                        conn.setConnectTimeout(15000);
                        conn.setReadTimeout(60000);
                        conn.setRequestProperty("User-Agent", "Advik-Android/2.0");
                        int code = conn.getResponseCode();
                        if (code >= 300 && code < 400 && redirects < 6) {
                            String loc = conn.getHeaderField("Location");
                            conn.disconnect();
                            if (loc == null) throw new Exception("Redirect without Location");
                            currentUrl = new URL(url, loc).toString();
                            redirects++;
                            continue;
                        }
                        if (code < 200 || code >= 300) {
                            throw new Exception("HTTP " + code + " downloading model");
                        }
                        break;
                    }

                    long total = conn.getContentLengthLong();
                    long done = 0;
                    long lastEmit = 0;
                    try (InputStream is = conn.getInputStream();
                         OutputStream os = new FileOutputStream(partFile)) {
                        byte[] buf = new byte[65536];
                        int n;
                        while ((n = is.read(buf)) != -1) {
                            if (downloadCancel.get()) {
                                partFile.delete();
                                JSONObject ev = new JSONObject();
                                ev.put("type", "cancelled");
                                ev.put("name", fileName);
                                emitModelEvent(ev);
                                return;
                            }
                            os.write(buf, 0, n);
                            done += n;
                            long now = System.currentTimeMillis();
                            if (now - lastEmit > 350) {
                                lastEmit = now;
                                JSONObject ev = new JSONObject();
                                ev.put("type", "progress");
                                ev.put("name", fileName);
                                ev.put("downloaded", done);
                                ev.put("total", total);
                                ev.put("percent", total > 0 ? (int) ((done * 100L) / total) : -1);
                                emitModelEvent(ev);
                            }
                        }
                    }

                    if (finalFile.exists()) finalFile.delete();
                    if (!partFile.renameTo(finalFile)) {
                        throw new Exception("Failed to finalize model file");
                    }

                    JSONObject ev = new JSONObject();
                    ev.put("type", "done");
                    ev.put("name", fileName);
                    ev.put("sizeBytes", finalFile.length());
                    emitModelEvent(ev);
                } catch (Exception e) {
                    if (partFile.exists()) partFile.delete();
                    try {
                        JSONObject ev = new JSONObject();
                        ev.put("type", "error");
                        ev.put("name", fileName);
                        ev.put("error", e.getMessage() != null ? e.getMessage() : "Download failed");
                        emitModelEvent(ev);
                    } catch (Exception ignored) {}
                } finally {
                    if (conn != null) conn.disconnect();
                }
            });
        }

        @JavascriptInterface
        public void cancelDownload() {
            downloadCancel.set(true);
        }

        @JavascriptInterface
        public void importLocalModel() {
            mainHandler.post(() -> {
                try {
                    Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("*/*");
                    startActivityForResult(intent, GGUF_PICK_REQ);
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "Cannot open file picker", Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public boolean deleteModel(String rawFileName) {
            String fileName = sanitizeFileName(rawFileName);
            if (fileName.equals(activeModelName) && AdvikLlama.isAvailable()) {
                AdvikLlama.nativeUnloadModel();
                activeModelName = "";
            }
            File f = new File(getModelsDir(), fileName);
            return !f.exists() || f.delete();
        }

        @JavascriptInterface
        public void loadLocalModel(final String reqId, final String rawFileName, final int nCtx) {
            final String fileName = sanitizeFileName(rawFileName);
            llmExecutor.execute(() -> {
                JSONObject res = new JSONObject();
                try {
                    if (!AdvikLlama.isAvailable()) {
                        throw new Exception("Native llama.cpp engine unavailable on this CPU architecture");
                    }
                    File f = new File(getModelsDir(), fileName);
                    if (!f.exists()) throw new Exception("Model file not found: " + fileName);
                    int cores = Runtime.getRuntime().availableProcessors();
                    int threads = Math.max(2, Math.min(6, cores - 2));
                    boolean ok = AdvikLlama.nativeLoadModel(f.getAbsolutePath(), nCtx > 256 ? nCtx : 2048, threads);
                    if (!ok) throw new Exception("Failed to load model (may exceed available RAM)");
                    activeModelName = fileName;
                    res.put("ok", true);
                    res.put("status", 200);
                    res.put("body", new JSONObject().put("model", fileName).put("threads", threads).toString());
                } catch (Exception e) {
                    try {
                        res.put("ok", false);
                        res.put("status", 0);
                        res.put("error", e.getMessage() != null ? e.getMessage() : "Load error");
                    } catch (Exception ignored) {}
                }
                final String safeId = JSONObject.quote(reqId);
                final String payload = res.toString();
                mainHandler.post(() -> webView.evaluateJavascript(
                        "window.__advikNativeCallback && window.__advikNativeCallback(" + safeId + "," + payload + ");", null));
            });
        }

        @JavascriptInterface
        public void unloadLocalModel() {
            llmExecutor.execute(() -> {
                if (AdvikLlama.isAvailable()) AdvikLlama.nativeUnloadModel();
                activeModelName = "";
            });
        }

        @JavascriptInterface
        public void stopLocalGenerate() {
            if (AdvikLlama.isAvailable()) AdvikLlama.nativeStop();
        }

        @JavascriptInterface
        public void localGenerate(final String reqId, final String systemPrompt, final String messagesJson,
                                  final int maxTokens, final float temperature) {
            llmExecutor.execute(() -> {
                JSONObject res = new JSONObject();
                try {
                    if (!AdvikLlama.isAvailable() || !AdvikLlama.nativeIsLoaded()) {
                        throw new Exception("No on-device model loaded");
                    }
                    JSONArray arr = new JSONArray(messagesJson != null ? messagesJson : "[]");
                    String[] roles = new String[arr.length()];
                    String[] contents = new String[arr.length()];
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject m = arr.getJSONObject(i);
                        roles[i] = m.optString("role", "user");
                        contents[i] = m.optString("content", "");
                    }
                    String text = AdvikLlama.nativeGenerate(
                            systemPrompt != null ? systemPrompt : "",
                            roles, contents,
                            maxTokens > 16 ? maxTokens : 420,
                            temperature
                    );
                    if (text != null && text.startsWith("ERROR:")) {
                        throw new Exception(text.substring(6).trim());
                    }
                    res.put("ok", true);
                    res.put("status", 200);
                    res.put("body", new JSONObject().put("text", text != null ? text : "").put("model", activeModelName).toString());
                } catch (Exception e) {
                    try {
                        res.put("ok", false);
                        res.put("status", 0);
                        res.put("error", e.getMessage() != null ? e.getMessage() : "Inference failed");
                    } catch (Exception ignored) {}
                }
                final String safeId = JSONObject.quote(reqId);
                final String payload = res.toString();
                mainHandler.post(() -> webView.evaluateJavascript(
                        "window.__advikNativeCallback && window.__advikNativeCallback(" + safeId + "," + payload + ");", null));
            });
        }

        @JavascriptInterface
        public void httpRequest(final String reqId, final String urlStr, final String method,
                                final String headersJson, final String bodyStr, final int timeoutMs) {
            executor.execute(() -> {
                JSONObject res = new JSONObject();
                HttpURLConnection conn = null;
                try {
                    URL url = new URL(urlStr);
                    String protocol = url.getProtocol();
                    if (!"http".equalsIgnoreCase(protocol) && !"https".equalsIgnoreCase(protocol)) {
                        throw new IllegalArgumentException("Only http/https URLs are supported");
                    }
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setRequestMethod(method != null && !method.isEmpty() ? method : "GET");
                    int t = timeoutMs > 0 ? Math.min(timeoutMs, 180000) : 30000;
                    conn.setConnectTimeout(Math.min(t, 10000));
                    conn.setReadTimeout(t);
                    conn.setDoInput(true);

                    if (headersJson != null && !headersJson.isEmpty()) {
                        JSONObject hdrs = new JSONObject(headersJson);
                        Iterator<String> keys = hdrs.keys();
                        while (keys.hasNext()) {
                            String k = keys.next();
                            conn.setRequestProperty(k, hdrs.optString(k, ""));
                        }
                    }

                    if (bodyStr != null && ("POST".equalsIgnoreCase(method) || "PUT".equalsIgnoreCase(method))) {
                        conn.setDoOutput(true);
                        byte[] bytes = bodyStr.getBytes(StandardCharsets.UTF_8);
                        conn.setFixedLengthStreamingMode(bytes.length);
                        try (OutputStream os = conn.getOutputStream()) {
                            os.write(bytes);
                        }
                    }

                    int code = conn.getResponseCode();
                    InputStream is = (code >= 200 && code < 400) ? conn.getInputStream() : conn.getErrorStream();
                    String respText = "";
                    if (is != null) {
                        try (ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
                            byte[] buf = new byte[4096];
                            int n;
                            while ((n = is.read(buf)) != -1) bos.write(buf, 0, n);
                            respText = bos.toString("UTF-8");
                        } finally {
                            is.close();
                        }
                    }
                    res.put("ok", code >= 200 && code < 300);
                    res.put("status", code);
                    res.put("body", respText);
                } catch (Exception e) {
                    try {
                        res.put("ok", false);
                        res.put("status", 0);
                        res.put("error", e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName());
                    } catch (Exception ignored) {}
                } finally {
                    if (conn != null) conn.disconnect();
                }

                final String payloadJson = res.toString();
                final String safeReqId = JSONObject.quote(reqId);
                mainHandler.post(() -> {
                    if (webView != null) {
                        webView.evaluateJavascript(
                                "window.__advikNativeCallback && window.__advikNativeCallback(" + safeReqId + "," + payloadJson + ");", null);
                    }
                });
            });
        }

        @JavascriptInterface
        public void shareText(final String title, final String text) {
            mainHandler.post(() -> {
                try {
                    Intent sendIntent = new Intent(Intent.ACTION_SEND);
                    sendIntent.setType("text/plain");
                    sendIntent.putExtra(Intent.EXTRA_SUBJECT, title != null ? title : "Advik Export");
                    sendIntent.putExtra(Intent.EXTRA_TEXT, text != null ? text : "");
                    startActivity(Intent.createChooser(sendIntent, title != null ? title : "Share Advik Data"));
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "Could not open share sheet", Toast.LENGTH_SHORT).show();
                }
            });
        }
    }
}
