package com.aurumgold.desk;

import android.content.Intent;
import android.net.Uri;
import androidx.core.content.FileProvider;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;
import java.util.Set;

@CapacitorPlugin(name = "DeskUpdate")
public class DeskUpdatePlugin extends Plugin {
    private static final Set<String> PATHS = Set.of(
        "/Boyapati13/Gold-ai-commander/releases/download/latest-apk/AurumGoldDesk.apk",
        "/Boyapati13/Gold-ai-commander/releases/latest/download/AurumGoldDesk.apk"
    );

    @PluginMethod
    public void install(PluginCall call) {
        String raw = call.getString("url", "");
        new Thread(() -> {
            try {
                File apk = download(raw);
                Uri uri = FileProvider.getUriForFile(getContext(), "com.aurumgold.desk.updater", apk);
                Intent intent = new Intent(Intent.ACTION_VIEW);
                intent.setDataAndType(uri, "application/vnd.android.package-archive");
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                getActivity().startActivity(intent);
                call.resolve();
            } catch (Exception error) {
                call.reject(error.getMessage() == null ? "Update failed." : error.getMessage());
            }
        }).start();
    }

    private File download(String raw) throws Exception {
        URL url = new URL(raw);
        boolean first = true;
        for (int hop = 0; hop < 5; hop++) {
            if (first) {
                if (!releasePage(url)) throw new Exception("Update address was rejected.");
                first = false;
            } else if (!cdn(url)) {
                throw new Exception("Update download left GitHub.");
            }
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(60000);
            conn.setRequestProperty("User-Agent", "ParallelDesk");
            int code = conn.getResponseCode();
            if (code >= 300 && code < 400) {
                String next = conn.getHeaderField("Location");
                conn.disconnect();
                if (next == null) throw new Exception("Update download was redirected nowhere.");
                url = new URL(url, next);
                continue;
            }
            if (code != 200) {
                conn.disconnect();
                throw new Exception("Update download failed.");
            }
            File apk = new File(getContext().getCacheDir(), "parallel-desk-update.apk");
            try (InputStream in = conn.getInputStream(); FileOutputStream out = new FileOutputStream(apk)) {
                byte[] buffer = new byte[8192];
                int read;
                long total = 0;
                while ((read = in.read(buffer)) >= 0) {
                    total += read;
                    if (total > 80_000_000L) throw new Exception("Update file is too large.");
                    out.write(buffer, 0, read);
                }
            } finally {
                conn.disconnect();
            }
            if (apk.length() < 100_000L) throw new Exception("Update file was incomplete.");
            return apk;
        }
        throw new Exception("Update download was redirected too many times.");
    }

    private static boolean releasePage(URL url) {
        return "https".equals(url.getProtocol()) && "github.com".equals(url.getHost().toLowerCase(Locale.US)) && PATHS.contains(url.getPath());
    }

    private static boolean cdn(URL url) {
        if (!"https".equals(url.getProtocol())) return false;
        String host = url.getHost().toLowerCase(Locale.US);
        return host.equals("release-assets.githubusercontent.com")
            || host.equals("objects.githubusercontent.com")
            || host.equals("github-releases.githubusercontent.com")
            || host.equals("github.com");
    }
}
