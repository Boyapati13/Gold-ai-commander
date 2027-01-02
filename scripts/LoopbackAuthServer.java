package com.aurumgold.desk;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicBoolean;

/** Catches the NinjaTrader login return on this phone. The page reads the code itself. */
public final class LoopbackAuthServer {
    private static final AtomicBoolean STARTED = new AtomicBoolean(false);
    private static final String PAGE = "<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Parallel Desk</title></head><body style=\"font-family:sans-serif;padding:24px;background:#101310;color:#f4f7f4\"><p id=\"m\">Returning to Parallel Desk.</p><p><a id=\"back\" href=\"com.aurumgold.desk://ninjatrader\">Return to Parallel Desk</a></p><script>"
        + "var q=new URLSearchParams(location.search);"
        + "var h=new URLSearchParams((location.hash||'').replace(/^#/,''));"
        + "function pick(k){return q.get(k)||h.get(k)||'';}"
        + "var code=pick('code'),state=pick('state'),error=pick('error');"
        + "var query=code&&state?('code='+encodeURIComponent(code)+'&state='+encodeURIComponent(state)):('error='+encodeURIComponent(error||'missing_code')+(state?'&state='+encodeURIComponent(state):''));"
        + "var back='intent://ninjatrader?'+query+'#Intent;scheme=com.aurumgold.desk;package=com.aurumgold.desk;end';"
        + "if(code&&state){document.getElementById('m').textContent='Returning to Parallel Desk.';}"
        + "else{document.getElementById('m').textContent=error==='access_denied'?'NinjaTrader refused the connection before the login page. Their approval screen is switched off. Returning to Parallel Desk.':'NinjaTrader did not finish sign-in. Returning to Parallel Desk.';}"
        + "document.getElementById('back').href=back;location.href=back;"
        + "</script></body></html>";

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
        input.read(buffer);
        byte[] body = PAGE.getBytes(StandardCharsets.UTF_8);
        String response = "HTTP/1.1 200 OK\r\n"
            + "Content-Type: text/html; charset=utf-8\r\n"
            + "Cache-Control: no-store\r\n"
            + "Content-Length: " + body.length + "\r\n"
            + "Connection: close\r\n\r\n";
        OutputStream output = socket.getOutputStream();
        output.write(response.getBytes(StandardCharsets.US_ASCII));
        output.write(body);
        output.flush();
    }
}
