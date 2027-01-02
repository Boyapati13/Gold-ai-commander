package com.aurumgold.desk;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import java.util.concurrent.TimeUnit;

@CapacitorPlugin(name = "DeskSocket")
public class DeskSocketPlugin extends Plugin {
    private final OkHttpClient client = new OkHttpClient.Builder()
        .pingInterval(15, TimeUnit.SECONDS)
        .build();
    private WebSocket socket;

    @PluginMethod
    public void connect(PluginCall call) {
        String url = call.getString("url", "");
        if (!url.startsWith("wss://md.tradovateapi.com/") && !url.startsWith("wss://md-demo.tradovateapi.com/")) {
            call.reject("Unexpected market-data address.");
            return;
        }
        if (socket != null) socket.close(1000, "");
        Request request = new Request.Builder().url(url).build();
        socket = client.newWebSocket(request, new WebSocketListener() {
            @Override
            public void onOpen(WebSocket webSocket, Response response) {
                notifyListeners("open", new JSObject());
            }

            @Override
            public void onMessage(WebSocket webSocket, String text) {
                JSObject data = new JSObject();
                data.put("data", text);
                notifyListeners("message", data);
            }

            @Override
            public void onFailure(WebSocket webSocket, Throwable error, Response response) {
                JSObject data = new JSObject();
                data.put("message", error == null ? "The live book connection failed." : error.getMessage());
                notifyListeners("failure", data);
            }

            @Override
            public void onClosed(WebSocket webSocket, int code, String reason) {
                notifyListeners("close", new JSObject());
            }
        });
        call.resolve();
    }

    @PluginMethod
    public void send(PluginCall call) {
        String data = call.getString("data", "");
        if (socket == null || !socket.send(data)) {
            call.reject("The live book is not open.");
            return;
        }
        call.resolve();
    }

    @PluginMethod
    public void close(PluginCall call) {
        if (socket != null) socket.close(1000, "");
        socket = null;
        call.resolve();
    }
}
