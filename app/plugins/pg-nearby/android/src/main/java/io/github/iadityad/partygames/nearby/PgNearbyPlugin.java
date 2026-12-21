package io.github.iadityad.partygames.nearby;

import android.Manifest;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import androidx.annotation.NonNull;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.nearby.Nearby;
import com.google.android.gms.nearby.connection.AdvertisingOptions;
import com.google.android.gms.nearby.connection.ConnectionInfo;
import com.google.android.gms.nearby.connection.ConnectionLifecycleCallback;
import com.google.android.gms.nearby.connection.ConnectionResolution;
import com.google.android.gms.nearby.connection.ConnectionsClient;
import com.google.android.gms.nearby.connection.ConnectionsStatusCodes;
import com.google.android.gms.nearby.connection.DiscoveredEndpointInfo;
import com.google.android.gms.nearby.connection.DiscoveryOptions;
import com.google.android.gms.nearby.connection.EndpointDiscoveryCallback;
import com.google.android.gms.nearby.connection.Payload;
import com.google.android.gms.nearby.connection.PayloadCallback;
import com.google.android.gms.nearby.connection.PayloadTransferUpdate;
import com.google.android.gms.nearby.connection.Strategy;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.json.JSONArray;

/**
 * Offline play for Party Games over Google Nearby Connections.
 *
 * The page (a web view) reloads every time the player moves between the party
 * room and a game, but the radio links must stay up. So this plugin keeps the
 * links and an event queue on the native side. Pages read the queue with
 * pull({after}), which also drops what they already handled: an event is only
 * forgotten once a page has said it processed it, so nothing is lost while a
 * page is loading. A "wake" event tells the page there is something to pull.
 */
@CapacitorPlugin(
    name = "PgNearby",
    permissions = {
        @Permission(alias = "nearby33", strings = {
            Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_ADVERTISE,
            Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.NEARBY_WIFI_DEVICES }),
        @Permission(alias = "nearby31", strings = {
            Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_ADVERTISE,
            Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.ACCESS_FINE_LOCATION }),
        @Permission(alias = "nearbyOld", strings = {
            Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION })
    }
)
public class PgNearbyPlugin extends Plugin {
    // Must match the iOS app: same service and the star layout (one host, many players).
    private static final String SERVICE_ID = "io.github.iadityad.partygames.nearby";
    private static final Strategy STRATEGY = Strategy.P2P_STAR;
    private static final int MAX_QUEUE = 4000;

    private ConnectionsClient client;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ArrayDeque<JSObject> queue = new ArrayDeque<>();
    private long seq = 0;
    private String advertisingInfo = null;
    private boolean discovering = false;
    private final Map<String, String> connected = new ConcurrentHashMap<>(); // endpoint -> info
    private final Map<String, String> pendingInfo = new ConcurrentHashMap<>();

    @Override
    public void load() {
        client = Nearby.getConnectionsClient(getContext());
    }

    // ---------- events ----------

    private synchronized void push(String type, String id, String info, String data) {
        JSObject e = new JSObject();
        e.put("seq", ++seq);
        e.put("type", type);
        if (id != null) e.put("id", id);
        if (info != null) e.put("info", info);
        if (data != null) e.put("data", data);
        queue.addLast(e);
        // A page that stopped pulling must not use up the memory: keep the newest events.
        while (queue.size() > MAX_QUEUE) queue.removeFirst();
        main.post(() -> notifyListeners("wake", new JSObject()));
    }

    @PluginMethod
    public void pull(PluginCall call) {
        long after = call.getLong("after", 0L);
        JSArray out = new JSArray();
        synchronized (this) {
            Iterator<JSObject> it = queue.iterator();
            while (it.hasNext()) {
                JSObject e = it.next();
                long s = e.optLong("seq");
                if (s <= after) it.remove(); else out.put(e);
            }
        }
        JSObject r = new JSObject();
        r.put("events", out);
        r.put("seq", seq);
        call.resolve(r);
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("advertising", advertisingInfo);
        r.put("discovering", discovering);
        JSArray ids = new JSArray();
        for (String id : connected.keySet()) ids.put(id);
        r.put("connected", ids);
        r.put("seq", seq);
        call.resolve(r);
    }

    private static int code(Exception e) {
        return e instanceof ApiException ? ((ApiException) e).getStatusCode() : -1;
    }

    // ---------- permissions ----------

    private String alias() {
        if (Build.VERSION.SDK_INT >= 33) return "nearby33";
        if (Build.VERSION.SDK_INT >= 31) return "nearby31";
        return "nearbyOld";
    }

    @PluginMethod
    public void ensurePermissions(PluginCall call) {
        if (getPermissionState(alias()) == PermissionState.GRANTED) {
            JSObject r = new JSObject();
            r.put("granted", true);
            call.resolve(r);
            return;
        }
        requestPermissionForAlias(alias(), call, "permsDone");
    }

    @PermissionCallback
    private void permsDone(PluginCall call) {
        JSObject r = new JSObject();
        r.put("granted", getPermissionState(alias()) == PermissionState.GRANTED);
        call.resolve(r);
    }

    // ---------- connections ----------

    private final PayloadCallback payloads = new PayloadCallback() {
        @Override
        public void onPayloadReceived(@NonNull String id, @NonNull Payload p) {
            if (p.getType() != Payload.Type.BYTES || p.asBytes() == null) return;
            push("msg", id, null, new String(p.asBytes(), StandardCharsets.UTF_8));
        }

        @Override
        public void onPayloadTransferUpdate(@NonNull String id, @NonNull PayloadTransferUpdate u) {}
    };

    private final ConnectionLifecycleCallback lifecycle = new ConnectionLifecycleCallback() {
        @Override
        public void onConnectionInitiated(@NonNull String id, @NonNull ConnectionInfo info) {
            // Anyone may connect: the party's admin still lets each player in by hand.
            pendingInfo.put(id, new String(info.getEndpointInfo(), StandardCharsets.UTF_8));
            client.acceptConnection(id, payloads);
        }

        @Override
        public void onConnectionResult(@NonNull String id, @NonNull ConnectionResolution res) {
            String info = pendingInfo.remove(id);
            if (res.getStatus().getStatusCode() == ConnectionsStatusCodes.STATUS_OK) {
                connected.put(id, info == null ? "" : info);
                push("connected", id, info, null);
            } else {
                push("failed", id, info, res.getStatus().getStatusMessage());
            }
        }

        @Override
        public void onDisconnected(@NonNull String id) {
            connected.remove(id);
            push("disconnected", id, null, null);
        }
    };

    private final EndpointDiscoveryCallback discovery = new EndpointDiscoveryCallback() {
        @Override
        public void onEndpointFound(@NonNull String id, @NonNull DiscoveredEndpointInfo info) {
            push("found", id, new String(info.getEndpointInfo(), StandardCharsets.UTF_8), null);
        }

        @Override
        public void onEndpointLost(@NonNull String id) {
            push("lost", id, null, null);
        }
    };

    @PluginMethod
    public void advertise(PluginCall call) {
        String info = call.getString("info", "");
        if (info.equals(advertisingInfo)) { call.resolve(); return; }
        client.stopAdvertising();
        AdvertisingOptions opts = new AdvertisingOptions.Builder().setStrategy(STRATEGY).build();
        client.startAdvertising(info.getBytes(StandardCharsets.UTF_8), SERVICE_ID, lifecycle, opts)
            .addOnSuccessListener((v) -> { advertisingInfo = info; call.resolve(); })
            .addOnFailureListener((e) -> {
                // Already advertising (for example after the page reloaded) counts as success.
                if (code(e) == ConnectionsStatusCodes.STATUS_ALREADY_ADVERTISING) {
                    advertisingInfo = info; call.resolve();
                } else call.reject(e.getMessage() == null ? "advertise failed" : e.getMessage());
            });
    }

    @PluginMethod
    public void stopAdvertising(PluginCall call) {
        client.stopAdvertising();
        advertisingInfo = null;
        call.resolve();
    }

    @PluginMethod
    public void discover(PluginCall call) {
        if (discovering) { call.resolve(); return; }
        DiscoveryOptions opts = new DiscoveryOptions.Builder().setStrategy(STRATEGY).build();
        client.startDiscovery(SERVICE_ID, discovery, opts)
            .addOnSuccessListener((v) -> { discovering = true; call.resolve(); })
            .addOnFailureListener((e) -> {
                if (code(e) == ConnectionsStatusCodes.STATUS_ALREADY_DISCOVERING) {
                    discovering = true; call.resolve();
                } else call.reject(e.getMessage() == null ? "discovery failed" : e.getMessage());
            });
    }

    @PluginMethod
    public void stopDiscovery(PluginCall call) {
        client.stopDiscovery();
        discovering = false;
        call.resolve();
    }

    @PluginMethod
    public void connect(PluginCall call) {
        String id = call.getString("id");
        String info = call.getString("info", "");
        if (id == null) { call.reject("id is required"); return; }
        if (connected.containsKey(id)) { call.resolve(); return; }
        client.requestConnection(info.getBytes(StandardCharsets.UTF_8), id, lifecycle)
            .addOnSuccessListener((v) -> call.resolve())
            .addOnFailureListener((e) -> {
                if (code(e) == ConnectionsStatusCodes.STATUS_ALREADY_CONNECTED_TO_ENDPOINT) call.resolve();
                else call.reject(e.getMessage() == null ? "connect failed" : e.getMessage());
            });
    }

    @PluginMethod
    public void send(PluginCall call) {
        String data = call.getString("data", "");
        JSArray to = call.getArray("to");
        List<String> ids = new ArrayList<>();
        try {
            JSONArray a = to == null ? new JSONArray() : to;
            for (int i = 0; i < a.length(); i++) {
                String id = a.getString(i);
                if (connected.containsKey(id)) ids.add(id);
            }
        } catch (Exception e) { call.reject("bad 'to' list"); return; }
        if (ids.isEmpty()) { call.resolve(); return; }
        client.sendPayload(ids, Payload.fromBytes(data.getBytes(StandardCharsets.UTF_8)));
        call.resolve();
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        String id = call.getString("id");
        if (id != null) {
            client.disconnectFromEndpoint(id);
            if (connected.remove(id) != null) push("disconnected", id, null, null);
        }
        call.resolve();
    }

    /** Stop everything: no advertising, no discovery, no links. */
    @PluginMethod
    public void reset(PluginCall call) {
        client.stopAllEndpoints();
        advertisingInfo = null;
        discovering = false;
        connected.clear();
        pendingInfo.clear();
        synchronized (this) { queue.clear(); }
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        try { client.stopAllEndpoints(); } catch (Exception ignored) {}
    }
}
