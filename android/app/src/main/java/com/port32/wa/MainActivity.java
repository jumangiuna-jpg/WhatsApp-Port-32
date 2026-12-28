package com.port32.wa;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.*;

public class MainActivity extends Activity {
    private static final String URL = "https://throbbing-frog-6189.brenesomar2.workers.dev/";
    private WebView web;
    private ValueCallback<Uri[]> files;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        web = new WebView(this);
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setUserAgentString(s.getUserAgentString() + " Port32:" + BuildConfig.APP_KEY);
        web.setWebViewClient(new WebViewClient() {
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) v.postDelayed(() -> v.loadUrl(URL), 15000);
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (files != null) files.onReceiveValue(null);
                files = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT).setType("*/*")
                    .putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"image/*", "video/*"});
                startActivityForResult(i, 1);
                return true;
            }
            @Override public void onPermissionRequest(PermissionRequest r) { r.grant(r.getResources()); }
        });
        requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, 2);
        web.loadUrl(URL);
    }

    @Override protected void onActivityResult(int req, int res, Intent data) {
        if (req == 1 && files != null) {
            files.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res, data));
            files = null;
        }
    }
}
