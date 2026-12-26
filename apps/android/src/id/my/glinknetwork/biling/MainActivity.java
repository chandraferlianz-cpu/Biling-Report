package id.my.glinknetwork.biling;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

public class MainActivity extends Activity {

    private static final String PREFS_NAME = "biling_isp_prefs";
    private static final String KEY_SERVER_URL = "server_url";
    private static final String PUBLIC_URL = "https://biling.glinknetwork.my.id";
    private static final String LAN_URL = "http://192.168.3.97:3100";

    private WebView webView;
    private ProgressBar progressBar;
    private LinearLayout errorOverlay;
    private TextView errorDetailText;
    private long lastBackPressedMs = 0L;
    private String currentBaseUrl = PUBLIC_URL;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        Window window = getWindow();
        if (window != null) {
            window.setStatusBarColor(Color.parseColor("#0e3b43"));
            window.setNavigationBarColor(Color.parseColor("#ffffff"));
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                View decor = window.getDecorView();
                decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
            }
        }

        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        currentBaseUrl = prefs.getString(KEY_SERVER_URL, PUBLIC_URL);

        FrameLayout root = new FrameLayout(this);
        root.setFitsSystemWindows(true);
        root.setBackgroundColor(Color.parseColor("#f1f5f9"));

        // 1. WebView Utama
        webView = new WebView(this);
        FrameLayout.LayoutParams webParams = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
        );
        root.addView(webView, webParams);

        // 2. Progress Bar tipis di bagian atas
        progressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progressBar.setMax(100);
        progressBar.setIndeterminate(false);
        progressBar.setVisibility(View.GONE);
        FrameLayout.LayoutParams barParams = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                dp(3)
        );
        barParams.gravity = Gravity.TOP;
        root.addView(progressBar, barParams);

        // 3. Layar Error / Offline dengan tombol ganti Server Publik <-> LAN
        errorOverlay = buildErrorOverlay();
        errorOverlay.setVisibility(View.GONE);
        root.addView(errorOverlay, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
        ));

        setContentView(root);
        configureWebView();

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl(currentBaseUrl);
        }
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private void configureWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        settings.setUserAgentString(settings.getUserAgentString() + " BilingISPAndroid/1.0");

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(webView, true);

        webView.addJavascriptInterface(new AndroidBridge(), "AndroidBridge");

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if (newProgress < 100) {
                    progressBar.setVisibility(View.VISIBLE);
                    progressBar.setProgress(newProgress);
                } else {
                    progressBar.setVisibility(View.GONE);
                }
            }
        });

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                errorOverlay.setVisibility(View.GONE);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                progressBar.setVisibility(View.GONE);
                CookieManager.getInstance().flush();
                // Hubungkan window.print() ke PrintManager bawaan Android
                view.evaluateJavascript(
                        "window.print = function() { if (window.AndroidBridge && window.AndroidBridge.printPage) { window.AndroidBridge.printPage(); } };",
                        null
                );
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return false;
                String url = uri.toString();
                String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase() : "";

                // Buka WhatsApp, Telepon, Email dengan aplikasi bawaan Android
                if (scheme.equals("tel") || scheme.equals("mailto") || scheme.equals("whatsapp")
                        || url.startsWith("https://wa.me/") || url.startsWith("https://api.whatsapp.com/")) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    } catch (Exception e) {
                        Toast.makeText(MainActivity.this, "Aplikasi tidak ditemukan di perangkat", Toast.LENGTH_SHORT).show();
                    }
                    return true;
                }

                // Export laporan Excel / PDF langsung lewat DownloadManager
                if (url.contains("/api/reports/export/")) {
                    enqueueDownload(url, null, null);
                    return true;
                }

                return false;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    String desc = error != null && error.getDescription() != null
                            ? error.getDescription().toString()
                            : "Koneksi gagal";
                    showErrorScreen("Tidak dapat terhubung ke " + currentBaseUrl + "\n(" + desc + ")");
                }
            }
        });

        webView.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(String url, String userAgent, String contentDisposition, String mimeType, long contentLength) {
                enqueueDownload(url, contentDisposition, mimeType);
            }
        });
    }

    private void enqueueDownload(String url, String contentDisposition, String mimeType) {
        try {
            DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
            String cookies = CookieManager.getInstance().getCookie(url);
            if (cookies != null) {
                req.addRequestHeader("Cookie", cookies);
            }
            String fileName = URLUtil.guessFileName(url, contentDisposition, mimeType);
            if (url.contains("/export/excel") && !fileName.endsWith(".xlsx")) {
                fileName = "Laporan-Biling-ISP.xlsx";
            } else if (url.contains("/export/pdf") && !fileName.endsWith(".pdf")) {
                fileName = "Laporan-Biling-ISP.pdf";
            }
            req.setTitle(fileName);
            req.setDescription("Mengunduh laporan Biling ISP...");
            req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName);

            DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm != null) {
                dm.enqueue(req);
                Toast.makeText(this, "Mengunduh " + fileName + " ke folder Downloads...", Toast.LENGTH_LONG).show();
            }
        } catch (Exception e) {
            // Fallback buka di browser bawaan jika DownloadManager dibatasi
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
            } catch (Exception ignored) {
                Toast.makeText(this, "Gagal mengunduh file", Toast.LENGTH_SHORT).show();
            }
        }
    }

    private LinearLayout buildErrorOverlay() {
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setGravity(Gravity.CENTER);
        layout.setBackgroundColor(Color.parseColor("#f1f5f9"));
        int pad = dp(28);
        layout.setPadding(pad, pad, pad, pad);

        TextView title = new TextView(this);
        title.setText("Gagal Terhubung ke Server Biling");
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 19);
        title.setTextColor(Color.parseColor("#0f172a"));
        title.setGravity(Gravity.CENTER);
        layout.addView(title);

        errorDetailText = new TextView(this);
        errorDetailText.setText("Periksa koneksi internet / WiFi Anda lalu coba lagi.");
        errorDetailText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f);
        errorDetailText.setTextColor(Color.parseColor("#475569"));
        errorDetailText.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams detailParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        detailParams.topMargin = dp(10);
        detailParams.bottomMargin = dp(22);
        layout.addView(errorDetailText, detailParams);

        Button retryBtn = createStyledButton("Coba Muat Ulang", "#0e7490", "#ffffff");
        retryBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                errorOverlay.setVisibility(View.GONE);
                webView.loadUrl(currentBaseUrl);
            }
        });
        layout.addView(retryBtn, buttonParams());

        Button pubBtn = createStyledButton("Server Publik (biling.glinknetwork.my.id)", "#ffffff", "#0f172a");
        pubBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                switchServerUrl(PUBLIC_URL);
            }
        });
        layout.addView(pubBtn, buttonParams());

        Button lanBtn = createStyledButton("Server WiFi Lokal (192.168.3.97:3100)", "#ffffff", "#0f172a");
        lanBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                switchServerUrl(LAN_URL);
            }
        });
        layout.addView(lanBtn, buttonParams());

        return layout;
    }

    private Button createStyledButton(String text, String bgHex, String textHex) {
        Button btn = new Button(this);
        btn.setText(text);
        btn.setAllCaps(false);
        btn.setTextColor(Color.parseColor(textHex));
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.parseColor(bgHex));
        bg.setCornerRadius(dp(10));
        if ("#ffffff".equals(bgHex)) {
            bg.setStroke(dp(1), Color.parseColor("#cbd5e1"));
        }
        btn.setBackground(bg);
        btn.setPadding(dp(16), dp(12), dp(16), dp(12));
        return btn;
    }

    private LinearLayout.LayoutParams buttonParams() {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        lp.bottomMargin = dp(10);
        return lp;
    }

    private void switchServerUrl(String url) {
        currentBaseUrl = url;
        getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                .edit()
                .putString(KEY_SERVER_URL, url)
                .apply();
        errorOverlay.setVisibility(View.GONE);
        Toast.makeText(this, "Menghubungkan ke " + url, Toast.LENGTH_SHORT).show();
        webView.loadUrl(url);
    }

    private void showErrorScreen(String message) {
        errorDetailText.setText(message);
        errorOverlay.setVisibility(View.VISIBLE);
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()
        ));
    }

    private class AndroidBridge {
        @JavascriptInterface
        public void printPage() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        PrintManager printManager = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                        if (printManager != null) {
                            String jobName = "Struk-Biling-ISP-" + System.currentTimeMillis();
                            PrintDocumentAdapter adapter = webView.createPrintDocumentAdapter(jobName);
                            printManager.print(jobName, adapter, new PrintAttributes.Builder().build());
                        }
                    } catch (Exception e) {
                        Toast.makeText(MainActivity.this, "Gagal membuka dialog cetak Android", Toast.LENGTH_SHORT).show();
                    }
                }
            });
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) {
            webView.saveState(outState);
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        long now = System.currentTimeMillis();
        if (now - lastBackPressedMs < 2000L) {
            super.onBackPressed();
        } else {
            lastBackPressedMs = now;
            Toast.makeText(this, "Tekan sekali lagi untuk keluar dari Biling ISP", Toast.LENGTH_SHORT).show();
        }
    }
}
