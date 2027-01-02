package com.aurumgold.desk;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicBoolean;

/** Catches the NinjaTrader login return on this phone. No desk address is involved. */
public final class LoopbackAuthServer {
    private static final AtomicBoolean STARTED = new AtomicBoolean(false);

    private LoopbackAuthServer() {}

    public static void start() {
        if (STARTED.get()) return;
        Thread thread = new Thread(LoopbackAuthServer::serve, "nt-loopback");
        thread.setDaemon(true);
        thread.start();
    }

    private static void serve() {
        try (ServerSocket server = new ServerSocket(3000, 8, InetAddress.getByName("127.0.0.1"))) {
            STARTED.set(true);
            while (true) {
                try (Socket socket = server.accept()) {
                    socket.setSoTimeout(4000);
                    handle(socket);
                } catch (IOException ignored) {
                    // A bad browser request must not stop the next sign-in.
                }
            }
        } catch (IOException ignored) {
            STARTED.set(false);
        }
    }

    private static void handle(Socket socket) throws IOException {
        InputStream input = socket.getInputStream();
        byte[] buffer = new byte[4096];
        int read = input.read(buffer);
        String request = read > 0 ? new String(buffer, 0, read, StandardCharsets.US_ASCII) : "";
        String line = request.startsWith("GET ") ? request.split(" ", 3)[1] : "";
        String path = line.split("\\?", 2)[0];
        String query = line.contains("?") ? line.split("\\?", 2)[1] : "";
        String code = decode(value(query, "code"));
        String state = decode(value(query, "state"));
        boolean callback = "/auth/ninjatrader/callback".equals(path) && safe(code) && safe(state);
        String target = callback
            ? "com.aurumgold.desk://ninjatrader?code=" + code + "&state=" + state
            : "";
        String html = callback
            ? "<!doctype html><html><head><meta charset=\"utf-8\"><title>Parallel Desk</title></head><body><p>Returning to Parallel Desk.</p><script>location.replace(\"" + target + "\");</script></body></html>"
            : "<!doctype html><title>Parallel Desk</title><p>Sign-in did not return a code.</p>";
        byte[] body = html.getBytes(StandardCharsets.UTF_8);
        String response = "HTTP/1.1 " + (callback ? "200 OK" : "404 Not Found") + "\r\n"
            + "Content-Type: text/html; charset=utf-8\r\n"
            + "Cache-Control: no-store\r\n"
            + "Content-Length: " + body.length + "\r\n"
            + "Connection: close\r\n\r\n";
        OutputStream output = socket.getOutputStream();
        output.write(response.getBytes(StandardCharsets.US_ASCII));
        output.write(body);
        output.flush();
    }

    private static String value(String query, String key) {
        for (String part : query.split("&")) {
            int mark = part.indexOf('=');
            if (mark <= 0) continue;
            if (key.equals(part.substring(0, mark))) return part.substring(mark + 1);
        }
        return "";
    }

    private static String decode(String value) {
        try { return URLDecoder.decode(value, StandardCharsets.UTF_8); }
        catch (IllegalArgumentException ignored) { return ""; }
    }

    private static boolean safe(String value) {
        return value != null && value.length() >= 8 && value.length() <= 512 && value.matches("[A-Za-z0-9._~-]+");
    }
}
