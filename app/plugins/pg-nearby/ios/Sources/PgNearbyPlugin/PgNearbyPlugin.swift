import Foundation
import Capacitor
import NearbyConnections

/// Offline play for Party Games over Google Nearby Connections (talks to the Android app too).
///
/// The page reloads every time the player moves between the party room and a
/// game, but the radio links must stay up. So the links and an event queue live
/// here. Pages read the queue with pull({after}), which also drops what they
/// already handled: an event is only forgotten once a page has said it processed
/// it, so nothing is lost while a page is loading. A "wake" event tells the page
/// there is something to pull. See the Android plugin for the same design.
@objc(PgNearbyPlugin)
public class PgNearbyPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PgNearbyPlugin"
    public let jsName = "PgNearby"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "pull", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "ensurePermissions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "advertise", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopAdvertising", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "discover", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopDiscovery", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "connect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "send", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disconnect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "reset", returnType: CAPPluginReturnPromise)
    ]

    // Must match the Android app: same service and the star layout (one host, many players).
    private static let serviceID = "io.github.iadityad.partygames.nearby"
    private static let maxQueue = 4000

    private var manager: ConnectionManager!
    private var advertiser: Advertiser?
    private var discoverer: Discoverer?
    private var advertisingInfo: String?
    private var connected: [String: String] = [:] // endpoint -> info
    private var pendingInfo: [String: String] = [:]

    private let lock = NSLock()
    private var queue: [[String: Any]] = []
    private var seq: Int64 = 0

    override public func load() {
        manager = ConnectionManager(serviceID: PgNearbyPlugin.serviceID, strategy: .star)
        manager.delegate = self
    }

    // MARK: events

    private func push(_ type: String, _ id: String?, info: String? = nil, data: String? = nil) {
        lock.lock()
        seq += 1
        var e: [String: Any] = ["seq": seq, "type": type]
        if let id = id { e["id"] = id }
        if let info = info { e["info"] = info }
        if let data = data { e["data"] = data }
        queue.append(e)
        // A page that stopped pulling must not use up the memory: keep the newest events.
        if queue.count > PgNearbyPlugin.maxQueue { queue.removeFirst(queue.count - PgNearbyPlugin.maxQueue) }
        lock.unlock()
        notifyListeners("wake", data: [:])
    }

    @objc func pull(_ call: CAPPluginCall) {
        let after = Int64(call.getDouble("after") ?? 0)
        lock.lock()
        queue.removeAll { (($0["seq"] as? Int64) ?? 0) <= after }
        let out = queue
        let current = seq
        lock.unlock()
        call.resolve(["events": out, "seq": current])
    }

    @objc func status(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.lock.lock()
            let current = self.seq
            self.lock.unlock()
            var r: [String: Any] = [
                "discovering": self.discoverer != nil,
                "connected": Array(self.connected.keys),
                "seq": current
            ]
            r["advertising"] = self.advertisingInfo ?? NSNull()
            call.resolve(r)
        }
    }

    /// iOS asks for Bluetooth and local network access the first time they are used.
    @objc func ensurePermissions(_ call: CAPPluginCall) {
        call.resolve(["granted": true])
    }

    // MARK: advertising and discovery

    @objc func advertise(_ call: CAPPluginCall) {
        let info = call.getString("info") ?? ""
        DispatchQueue.main.async {
            if self.advertisingInfo == info, self.advertiser != nil { call.resolve(); return }
            self.advertiser?.stopAdvertising()
            let adv = Advertiser(connectionManager: self.manager)
            adv.delegate = self
            self.advertiser = adv
            adv.startAdvertising(using: Data(info.utf8)) { error in
                if let error = error {
                    self.advertiser = nil
                    self.advertisingInfo = nil
                    call.reject(error.localizedDescription)
                } else {
                    self.advertisingInfo = info
                    call.resolve()
                }
            }
        }
    }

    @objc func stopAdvertising(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.advertiser?.stopAdvertising()
            self.advertiser = nil
            self.advertisingInfo = nil
            call.resolve()
        }
    }

    @objc func discover(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if self.discoverer != nil { call.resolve(); return }
            let d = Discoverer(connectionManager: self.manager)
            d.delegate = self
            self.discoverer = d
            d.startDiscovery { error in
                if let error = error {
                    self.discoverer = nil
                    call.reject(error.localizedDescription)
                } else {
                    call.resolve()
                }
            }
        }
    }

    @objc func stopDiscovery(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.discoverer?.stopDiscovery()
            self.discoverer = nil
            call.resolve()
        }
    }

    // MARK: links

    @objc func connect(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else { call.reject("id is required"); return }
        let info = call.getString("info") ?? ""
        DispatchQueue.main.async {
            if self.connected[id] != nil { call.resolve(); return }
            guard let d = self.discoverer else { call.reject("Not looking for parties"); return }
            d.requestConnection(to: id, using: Data(info.utf8)) { error in
                if let error = error { call.reject(error.localizedDescription) } else { call.resolve() }
            }
        }
    }

    @objc func send(_ call: CAPPluginCall) {
        let data = call.getString("data") ?? ""
        let to = (call.getArray("to") as? [String]) ?? []
        DispatchQueue.main.async {
            let ids = to.filter { self.connected[$0] != nil }
            if ids.isEmpty { call.resolve(); return }
            _ = self.manager.send(Data(data.utf8), to: ids)
            call.resolve()
        }
    }

    @objc func disconnect(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else { call.resolve(); return }
        DispatchQueue.main.async {
            self.manager.disconnect(from: id)
            if self.connected.removeValue(forKey: id) != nil { self.push("disconnected", id) }
            call.resolve()
        }
    }

    /// Stop everything: no advertising, no discovery, no links.
    @objc func reset(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.advertiser?.stopAdvertising()
            self.advertiser = nil
            self.advertisingInfo = nil
            self.discoverer?.stopDiscovery()
            self.discoverer = nil
            for id in self.connected.keys { self.manager.disconnect(from: id) }
            self.connected.removeAll()
            self.pendingInfo.removeAll()
            self.lock.lock()
            self.queue.removeAll()
            self.lock.unlock()
            call.resolve()
        }
    }
}

extension PgNearbyPlugin: ConnectionManagerDelegate {
    public func connectionManager(
        _ connectionManager: ConnectionManager, didReceive verificationCode: String,
        from endpointID: EndpointID, verificationHandler: @escaping (Bool) -> Void) {
        // Anyone may connect: the party's admin still lets each player in by hand.
        verificationHandler(true)
    }

    public func connectionManager(
        _ connectionManager: ConnectionManager, didReceive data: Data,
        withID payloadID: PayloadID, from endpointID: EndpointID) {
        push("msg", endpointID, data: String(decoding: data, as: UTF8.self))
    }

    public func connectionManager(
        _ connectionManager: ConnectionManager, didReceive stream: InputStream,
        withID payloadID: PayloadID, from endpointID: EndpointID,
        cancellationToken token: CancellationToken) {}

    public func connectionManager(
        _ connectionManager: ConnectionManager, didStartReceivingResourceWithID payloadID: PayloadID,
        from endpointID: EndpointID, at localURL: URL, withName name: String,
        cancellationToken token: CancellationToken) {}

    public func connectionManager(
        _ connectionManager: ConnectionManager, didReceiveTransferUpdate update: TransferUpdate,
        from endpointID: EndpointID, forPayload payloadID: PayloadID) {}

    public func connectionManager(
        _ connectionManager: ConnectionManager, didChangeTo state: ConnectionState,
        for endpointID: EndpointID) {
        switch state {
        case .connected:
            let info = pendingInfo.removeValue(forKey: endpointID) ?? ""
            connected[endpointID] = info
            push("connected", endpointID, info: info)
        case .disconnected:
            pendingInfo.removeValue(forKey: endpointID)
            if connected.removeValue(forKey: endpointID) != nil { push("disconnected", endpointID) }
        case .rejected:
            let info = pendingInfo.removeValue(forKey: endpointID)
            push("failed", endpointID, info: info, data: "rejected")
        default:
            break
        }
    }
}

extension PgNearbyPlugin: AdvertiserDelegate {
    public func advertiser(
        _ advertiser: Advertiser, didReceiveConnectionRequestFrom endpointID: EndpointID,
        with context: Data, connectionRequestHandler: @escaping (Bool) -> Void) {
        pendingInfo[endpointID] = String(decoding: context, as: UTF8.self)
        connectionRequestHandler(true)
    }
}

extension PgNearbyPlugin: DiscovererDelegate {
    public func discoverer(_ discoverer: Discoverer, didFind endpointID: EndpointID, with context: Data) {
        push("found", endpointID, info: String(decoding: context, as: UTF8.self))
    }

    public func discoverer(_ discoverer: Discoverer, didLose endpointID: EndpointID) {
        push("lost", endpointID)
    }
}
