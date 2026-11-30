import Cocoa
import WebKit

// ── Config ──────────────────────────────────────────────────────
let PORT: UInt16 = 19999
let HOST = "127.0.0.1"
let DASHBOARD_URL = "http://\(HOST):\(PORT)/"
let STATUS_URL = "http://\(HOST):\(PORT)/api/status"
let PYTHON = "/opt/homebrew/bin/python3.12"
let SERVER = NSString(string: "~/.claude/biomed_bus/dashboard_server.py").expandingTildeInPath
let MAX_RESTART_ATTEMPTS = 3
let STARTUP_TIMEOUT: TimeInterval = 90

// ── App Delegate ─────────────────────────────────────────────────
class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
    var window: NSWindow!
    var webView: WKWebView!
    var overlay: NSView!
    var label: NSTextField!
    var spinner: NSProgressIndicator!
    var serverProc: Process?
    var timer: Timer?
    var restartCount = 0
    var serverWatchdog: Timer?

    func applicationDidFinishLaunching(_ n: Notification) {
        // Build window — adapt to screen size
        let screen = NSScreen.main?.frame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        let maxW: CGFloat = min(screen.width * 0.85, 1400)
        let maxH: CGFloat = min(screen.height * 0.82, 920)
        let w: CGFloat = screen.width <= 1366 ? min(screen.width - 40, 1100) : maxW
        let h: CGFloat = screen.height <= 768 ? min(screen.height - 30, 720) : maxH
        let r = NSRect(x: 0, y: 0, width: w, height: h)

        window = NSWindow(contentRect: r, styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = "叮咚鸡"
        window.center()
        window.minSize = NSSize(width: 680, height: 480)

        // WebView
        webView = WKWebView(frame: NSRect(x: 0, y: 0, width: w, height: h),
                            configuration: WKWebViewConfiguration())
        webView.navigationDelegate = self
        webView.uiDelegate = self
        window.contentView = webView

        // Loading overlay
        overlay = NSView(frame: NSRect(x: 0, y: 0, width: w, height: h))
        overlay.wantsLayer = true
        overlay.layer?.backgroundColor = NSColor(red: 0.05, green: 0.067, blue: 0.09, alpha: 1).cgColor

        spinner = NSProgressIndicator()
        spinner.style = .spinning; spinner.isIndeterminate = true; spinner.controlSize = .regular
        spinner.frame = NSRect(x: r.midX - 20, y: r.midY + 20, width: 40, height: 40)
        overlay.addSubview(spinner)
        spinner.startAnimation(nil)

        label = NSTextField(wrappingLabelWithString:
            "正在启动叮咚鸡V1.0…\n"
            + "Starting DingDongJi V1.0…\n\n"
            + "生物医学研究整合助手 · 模块自检中…")
        label.alignment = .center
        label.textColor = NSColor(red: 0.345, green: 0.651, blue: 1.0, alpha: 1)
        label.font = NSFont.systemFont(ofSize: 15, weight: .medium)
        label.drawsBackground = false; label.isBordered = false
        label.frame = NSRect(x: r.minX + 100, y: r.midY - 70, width: r.width - 200, height: 90)
        overlay.addSubview(label)

        webView.addSubview(overlay)
        window.makeKeyAndOrderFront(nil)

        // Build Dock menu via delegate method
        // dockMenu setup moved to applicationDockMenu:

        // Start server via shell (guarantees proper env)
        startServer()
    }

    // ── Dock Menu (via delegate) ───────────────────────────────
    func applicationDockMenu(_ sender: NSApplication) -> NSMenu? {
        let dockMenu = NSMenu()
        dockMenu.autoenablesItems = false

        let recheckItem = NSMenuItem(title: "⚙️ 快速自检", action: #selector(dockRecheck), keyEquivalent: "")
        recheckItem.isEnabled = true
        recheckItem.target = self
        dockMenu.addItem(recheckItem)

        let openTermItem = NSMenuItem(title: "💻 打开终端", action: #selector(dockOpenTerminal), keyEquivalent: "")
        openTermItem.isEnabled = true
        openTermItem.target = self
        dockMenu.addItem(openTermItem)

        let logItem = NSMenuItem(title: "📋 查看日志", action: #selector(dockViewLog), keyEquivalent: "")
        logItem.isEnabled = true
        logItem.target = self
        dockMenu.addItem(logItem)

        dockMenu.addItem(NSMenuItem.separator())

        let stopItem = NSMenuItem(title: "⏹ 停止服务器", action: #selector(dockStopServer), keyEquivalent: "")
        stopItem.isEnabled = true
        stopItem.target = self
        dockMenu.addItem(stopItem)

        return dockMenu
    }

    @objc func dockRecheck() {
        var req = URLRequest(url: URL(string: "http://\(HOST):\(PORT)/api/rerun-check")!)
        req.httpMethod = "POST"
        URLSession.shared.dataTask(with: req) { _, _, _ in }.resume()
        // Refresh WebView after short delay
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
            self?.webView.reload()
        }
    }

    @objc func dockOpenTerminal() {
        NSWorkspace.shared.open(URL(fileURLWithPath: "/System/Applications/Utilities/Terminal.app"))
    }

    @objc func dockViewLog() {
        let logPath = "/tmp/biomedbus_app.log"
        if FileManager.default.fileExists(atPath: logPath) {
            NSWorkspace.shared.open(URL(fileURLWithPath: logPath))
        } else {
            // Create empty log if missing
            FileManager.default.createFile(atPath: logPath, contents: "No log entries yet.".data(using: .utf8))
            NSWorkspace.shared.open(URL(fileURLWithPath: logPath))
        }
    }

    @objc func dockStopServer() {
        serverProc?.terminate()
        serverProc = nil
        serverWatchdog?.invalidate()
        restartCount = MAX_RESTART_ATTEMPTS  // prevent auto-restart
        window.title = "叮咚鸡 (已停止)"
    }

    // ── Server Management ────────────────────────────────────────
    func startServer() {
        NSLog("[叮咚鸡] Starting Python server...")
        label.stringValue = "正在启动叮咚鸡V1.0…\nStarting DingDongJi V1.0…\n\n生物医学研究整合助手 · 模块自检中…"

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/bin/bash")
        proc.arguments = ["-c", "export PATH='/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/bin:/bin'; export HOME='\(NSHomeDirectory())'; exec '\(PYTHON)' '\(SERVER)' --no-browser"]

        proc.standardOutput = FileHandle.nullDevice
        let logPath = "/tmp/biomedbus_app.log"
        FileManager.default.createFile(atPath: logPath, contents: nil)
        proc.standardError = FileHandle(forWritingAtPath: logPath)

        do {
            try proc.run()
            serverProc = proc
            restartCount = 0
            NSLog("[叮咚鸡] Server started — PID \(proc.processIdentifier)")
        } catch {
            NSLog("[叮咚鸡] Process failed: \(error.localizedDescription)")
            label.stringValue = "启动失败 Failed: \(error.localizedDescription)\n\n请检查 Python 环境: \(PYTHON)"
            attemptRestart()
            return
        }

        // Poll with Timer — far more reliable than URLSession recursion
        let start = Date()
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 1.5, repeats: true) { [weak self] t in
            guard let self = self else { t.invalidate(); return }

            let elapsed = Date().timeIntervalSince(start)
            DispatchQueue.main.async {
                self.label.stringValue = "叮咚鸡V1.0 启动中… DingDongJi…\n\n自检 6 个模块… Elapsed: \(Int(elapsed))s"
            }

            var req = URLRequest(url: URL(string: STATUS_URL)!)
            req.cachePolicy = .reloadIgnoringLocalCacheData
            req.timeoutInterval = 2

            URLSession.shared.dataTask(with: req) { [weak self] _, resp, _ in
                guard let self = self else { return }
                if let hr = resp as? HTTPURLResponse, hr.statusCode == 200 {
                    t.invalidate()
                    self.timer = nil
                    NSLog("[叮咚鸡] Dashboard ready after \(Int(elapsed))s")
                    DispatchQueue.main.async {
                        self.webView.load(URLRequest(url: URL(string: DASHBOARD_URL)!))
                    }
                    // Start server watchdog
                    self.startWatchdog()
                    return
                }
                if elapsed > STARTUP_TIMEOUT {
                    t.invalidate()
                    self.timer = nil
                    DispatchQueue.main.async {
                        self.label.stringValue = "启动超时… Trying anyway…\n\n部分模块可能离线，点击下方查看日志"
                        self.webView.load(URLRequest(url: URL(string: DASHBOARD_URL)!))
                    }
                    self.startWatchdog()
                }
            }.resume()
        }
    }

    // ── Crash Recovery — Watchdog ────────────────────────────────
    func startWatchdog() {
        serverWatchdog?.invalidate()
        serverWatchdog = Timer.scheduledTimer(withTimeInterval: 15, repeats: true) { [weak self] _ in
            guard let self = self else { return }
            // Check if server process is still alive
            if let proc = self.serverProc, proc.isRunning { return }
            // Process died — attempt restart
            self.attemptRestart()
        }
    }

    func attemptRestart() {
        guard restartCount < MAX_RESTART_ATTEMPTS else {
            NSLog("[叮咚鸡] Max restart attempts (\(MAX_RESTART_ATTEMPTS)) reached. Giving up.")
            DispatchQueue.main.async {
                self.label.stringValue = "服务器无法启动\nServer failed after \(self.restartCount) attempts\n\n请检查日志: /tmp/biomedbus_app.log"
                self.window.title = "叮咚鸡 (离线)"
            }
            serverWatchdog?.invalidate()
            return
        }
        restartCount += 1
        NSLog("[叮咚鸡] Server died — auto-restart attempt \(restartCount)/\(MAX_RESTART_ATTEMPTS)")
        DispatchQueue.main.async {
            self.label.stringValue = "服务器意外退出 · 自动重启中… (\(self.restartCount)/\(MAX_RESTART_ATTEMPTS))\n\nServer crashed — auto-restarting…"
        }
        // Delay slightly before restart
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in
            self?.startServer()
        }
    }

    // ── WKWebView Delegate ──────────────────────────────────────
    func webView(_ wv: WKWebView, didFinish nav: WKNavigation!) {
        NSAnimationContext.runAnimationGroup({ ctx in
            ctx.duration = 0.4
            self.overlay.animator().alphaValue = 0
        }, completionHandler: { self.overlay.removeFromSuperview() })
    }

    func webView(_ wv: WKWebView, didFail nav: WKNavigation!, withError e: Error) {
        NSLog("[叮咚鸡] WebView load failed: \(e.localizedDescription)")
        label.stringValue = "连接失败… \(e.localizedDescription)\n\n请确认服务器已启动:\nhttp://\(HOST):\(PORT)/"
        DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in
            self?.webView.load(URLRequest(url: URL(string: DASHBOARD_URL)!))
        }
    }

    // ── Open external links in system browser ──────────────────
    func webView(_ wv: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.cancel); return
        }
        let host = url.host ?? ""
        if host == HOST || host == "localhost" {
            decisionHandler(.allow)
            return
        }
        if navigationAction.navigationType == .linkActivated || url.scheme == "https" || url.scheme == "http" {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ wv: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction,
                 windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url, url.scheme == "https" || url.scheme == "http" {
            NSWorkspace.shared.open(url)
        }
        return nil
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func applicationWillTerminate(_ n: Notification) {
        serverWatchdog?.invalidate()
        timer?.invalidate()
        serverProc?.terminate()
    }
}

// ── Entry ───────────────────────────────────────────────────────
let app = NSApplication.shared
let del = AppDelegate()
app.delegate = del
app.setActivationPolicy(.regular)
app.activate(ignoringOtherApps: true)
app.run()
