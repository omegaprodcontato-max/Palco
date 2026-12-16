import UIKit
import WebKit
import Capacitor

/// Plugin Capacitor: mostra a tela de apresentação (WKWebView) em uma tela externa (HDMI / USB-C / AirPlay estendido).
@objc(PalcoDisplayPlugin)
public class PalcoDisplayPlugin: CAPPlugin, CAPBridgedPlugin, WKScriptMessageHandler {
    public let identifier = "PalcoDisplayPlugin"
    public let jsName = "PalcoDisplay"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "list", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "close", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "send", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "identify", returnType: CAPPluginReturnPromise),
    ]

    private var window: UIWindow?
    private var web: WKWebView?
    private var openId: String?
    private var idWindows: [UIWindow] = []

    public override func load() {
        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(screensChanged), name: UIScreen.didConnectNotification, object: nil)
        nc.addObserver(self, selector: #selector(screensChanged), name: UIScreen.didDisconnectNotification, object: nil)
    }

    private func externalScreens() -> [UIScreen] {
        return UIScreen.screens.filter { $0 != UIScreen.main }
    }

    @objc private func screensChanged() {
        DispatchQueue.main.async {
            if self.externalScreens().isEmpty { self.teardown() }
            self.notifyListeners("displaysChanged", data: ["count": self.externalScreens().count])
        }
    }

    @objc func list(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let items: [[String: Any]] = self.externalScreens().enumerated().map { (i, s) in
                ["id": String(i), "name": "Tela externa \(i + 1)", "width": Int(s.bounds.width * s.scale), "height": Int(s.bounds.height * s.scale)]
            }
            call.resolve(["displays": items])
        }
    }

    @objc func open(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let screens = self.externalScreens()
            guard !screens.isEmpty else { call.reject("Nenhuma tela externa conectada"); return }
            let idx = Int(call.getString("id") ?? "0") ?? 0
            let screen = screens[min(max(idx, 0), screens.count - 1)]
            self.teardown()

            let conf = WKWebViewConfiguration()
            conf.userContentController.add(self, name: "palco")
            conf.allowsInlineMediaPlayback = true
            let web = WKWebView(frame: screen.bounds, configuration: conf)
            web.isOpaque = false
            web.backgroundColor = .black
            web.scrollView.backgroundColor = .black
            web.scrollView.isScrollEnabled = false
            web.scrollView.contentInsetAdjustmentBehavior = .never

            let vc = UIViewController()
            vc.view = web
            vc.view.backgroundColor = .black
            let win = UIWindow(frame: screen.bounds)
            win.screen = screen
            win.rootViewController = vc
            win.backgroundColor = .black
            win.isHidden = false

            if let dir = Bundle.main.url(forResource: "public", withExtension: nil) {
                var c = URLComponents(url: dir.appendingPathComponent("index.html"), resolvingAgainstBaseURL: false)!
                c.queryItems = [URLQueryItem(name: "view", value: "audience"), URLQueryItem(name: "via", value: "native")]
                if let url = c.url { web.loadFileURL(url, allowingReadAccessTo: dir) }
            }
            self.window = win
            self.web = web
            self.openId = String(idx)
            call.resolve()
        }
    }

    private func teardown() {
        web?.configuration.userContentController.removeScriptMessageHandler(forName: "palco")
        web?.stopLoading()
        window?.isHidden = true
        window = nil
        web = nil
    }

    @objc func close(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.teardown(); call.resolve() }
    }

    @objc func send(_ call: CAPPluginCall) {
        guard let json = call.getString("json") else { call.reject("json ausente"); return }
        DispatchQueue.main.async {
            guard let web = self.web else { call.resolve(); return }
            if let data = try? JSONSerialization.data(withJSONObject: json, options: [.fragmentsAllowed]),
               let lit = String(data: data, encoding: .utf8) {
                web.evaluateJavaScript("window.__palcoRecv && window.__palcoRecv(\(lit))", completionHandler: nil)
            }
            call.resolve()
        }
    }

    @objc func identify(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.idWindows.forEach { $0.isHidden = true }
            self.idWindows = []
            for (i, s) in self.externalScreens().enumerated() {
                let w = UIWindow(frame: s.bounds)
                w.screen = s
                let l = UILabel(frame: s.bounds)
                l.text = "\(i + 1)"
                l.font = .systemFont(ofSize: 220, weight: .bold)
                l.textColor = .white
                l.textAlignment = .center
                l.backgroundColor = UIColor(white: 0, alpha: 0.8)
                let vc = UIViewController(); vc.view = l
                w.rootViewController = vc
                w.isHidden = false
                self.idWindows.append(w)
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { self.idWindows.forEach { $0.isHidden = true }; self.idWindows = [] }
            call.resolve()
        }
    }

    public func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage) {
        if let s = message.body as? String { notifyListeners("display", data: ["json": s]) }
    }
}
