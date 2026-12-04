// Spider Process.app — a native macOS window around the Spider Process web app.
//
// Profiles: one per database (e.g. work and personal). Each profile runs its
// own server on its own port, so their maps never mix.
//
//   ค่าเริ่มต้น (.env)  port from Info.plist (4300). Uses the project's .env, and
//                      reuses the PM2 server when it is already up.
//   other profiles     ports 4130–4139. The app starts `node src/server.ts` with
//                      SPIDER_NO_ENV_FILE=1, the profile's DATABASE_URL (blank =
//                      JSON files) and its own data folder under
//                      ~/Library/Application Support/Spider Process/profiles/<id>/.
//
// Servers the app starts are stopped when it switches profile or quits.
// The project folder, node binary and default port are baked into Info.plist
// by macos/build-app.sh.

import Cocoa
import WebKit

let info = Bundle.main.infoDictionary ?? [:]
let projectDir = info["SpiderProjectDir"] as? String ?? ""
let nodeBin = info["SpiderNodeBin"] as? String ?? "/usr/bin/env"
let defaultPort = Int(info["SpiderPort"] as? String ?? "") ?? 4300
let profilePorts = 4130...4139

let supportDir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
  .appendingPathComponent("Spider Process")
let profilesFile = supportDir.appendingPathComponent("profiles.json")

struct Profile: Codable, Equatable {
  var id: String
  var name: String
  var databaseUrl: String
  var port: Int
  var isDefault: Bool { id == "default" }
  var dataDir: URL { supportDir.appendingPathComponent("profiles/\(id)/data") }
  var url: URL { URL(string: "http://127.0.0.1:\(port)/")! }
}

struct ProfileFile: Codable {
  var profiles: [Profile]
  var last: String?
}

final class ProfileStore {
  var profiles: [Profile] = []
  var last: String?

  init() {
    if let d = try? Data(contentsOf: profilesFile), let f = try? JSONDecoder().decode(ProfileFile.self, from: d) {
      profiles = f.profiles
      last = f.last
    }
    if !profiles.contains(where: { $0.isDefault }) {
      profiles.insert(Profile(id: "default", name: "ค่าเริ่มต้น (.env)", databaseUrl: "", port: defaultPort), at: 0)
    }
    // The default profile always follows the port the app was built with.
    if let i = profiles.firstIndex(where: { $0.isDefault }) { profiles[i].port = defaultPort }
  }

  func save() {
    try? FileManager.default.createDirectory(at: supportDir, withIntermediateDirectories: true)
    let enc = JSONEncoder()
    enc.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
    guard let d = try? enc.encode(ProfileFile(profiles: profiles, last: last)) else { return }
    try? d.write(to: profilesFile, options: .atomic)
    // DATABASE_URLs carry passwords.
    try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: profilesFile.path)
  }

  func freePort() -> Int? {
    profilePorts.first { p in !profiles.contains { $0.port == p } }
  }

  var current: Profile { profiles.first { $0.id == last } ?? profiles[0] }
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKUIDelegate, WKNavigationDelegate, NSMenuDelegate {
  var window: NSWindow!
  var webView: WKWebView!
  var statusLabel: NSTextField!
  let store = ProfileStore()
  var active: Profile!
  var server: Process?
  var profileMenu: NSMenu!
  /// Bumped on every switch so a slow startup of the previous profile can't load late.
  var generation = 0

  func applicationDidFinishLaunching(_ note: Notification) {
    buildMenu()

    let config = WKWebViewConfiguration()
    config.websiteDataStore = .default() // localStorage (name, theme, last board) is kept per port = per profile
    webView = WKWebView(frame: .zero, configuration: config)
    webView.uiDelegate = self
    webView.navigationDelegate = self
    if #available(macOS 13.3, *) { webView.isInspectable = true }

    window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 1400, height: 900),
      styleMask: [.titled, .closable, .miniaturizable, .resizable],
      backing: .buffered, defer: false)
    window.minSize = NSSize(width: 800, height: 500)
    window.setFrameAutosaveName("SpiderProcessMain")
    if !window.setFrameUsingName("SpiderProcessMain") { window.center() }
    window.contentView = webView

    statusLabel = NSTextField(labelWithString: "")
    statusLabel.font = .systemFont(ofSize: 15)
    statusLabel.textColor = .secondaryLabelColor
    statusLabel.translatesAutoresizingMaskIntoConstraints = false
    webView.addSubview(statusLabel)
    NSLayoutConstraint.activate([
      statusLabel.centerXAnchor.constraint(equalTo: webView.centerXAnchor),
      statusLabel.centerYAnchor.constraint(equalTo: webView.centerYAnchor),
    ])

    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    open(store.current)
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { true }

  func applicationWillTerminate(_ note: Notification) { stopServer() }

  // MARK: profiles

  func open(_ p: Profile) {
    generation += 1
    let gen = generation
    stopServer()
    active = p
    store.last = p.id
    store.save()
    window.title = "Spider Process — \(p.name)"
    webView.loadHTMLString("", baseURL: nil)
    menuNeedsUpdate(profileMenu) // so ⌘1…⌘9 work before the menu is first opened
    showStatus("กำลังเปิดโปรไฟล์ \(p.name)…")

    health(p) { h in
      guard gen == self.generation else { return }
      if h != nil {
        // Already running: the PM2 server for the default profile, or one left over.
        self.loaded(p, gen)
      } else {
        self.startServer(p, gen)
      }
    }
  }

  func loaded(_ p: Profile, _ gen: Int) {
    webView.load(URLRequest(url: p.url))
    health(p) { h in
      guard gen == self.generation, let h else { return }
      if !p.isDefault, !p.databaseUrl.isEmpty, (h["storage"] as? String) == "files" {
        self.alert("ต่อฐานข้อมูลของโปรไฟล์ \(p.name) ไม่ได้",
                   "ตอนนี้ใช้ไฟล์ในเครื่องแทนไปก่อน ดูสาเหตุใน log:\n\(self.logURL(p).path)")
      }
    }
  }

  /// GET /api/health once the store is open (storage set); nil while not answering.
  func health(_ p: Profile, _ done: @escaping ([String: Any]?) -> Void) {
    var req = URLRequest(url: p.url.appendingPathComponent("api/health"))
    req.timeoutInterval = 2
    URLSession.shared.dataTask(with: req) { data, resp, _ in
      var out: [String: Any]?
      if (resp as? HTTPURLResponse)?.statusCode == 200, let data,
         let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
         j["app"] as? String == "spider-process", (j["storage"] as? String ?? "files") != "" {
        out = j
      }
      DispatchQueue.main.async { done(out) }
    }.resume()
  }

  func logURL(_ p: Profile) -> URL {
    p.isDefault ? URL(fileURLWithPath: projectDir).appendingPathComponent("logs/app.log")
                : supportDir.appendingPathComponent("profiles/\(p.id)/server.log")
  }

  func startServer(_ p: Profile, _ gen: Int) {
    showStatus("กำลังเริ่มเซิร์ฟเวอร์ของ \(p.name)…")
    let proc = Process()
    proc.executableURL = URL(fileURLWithPath: nodeBin)
    proc.arguments = ["src/server.ts"]
    proc.currentDirectoryURL = URL(fileURLWithPath: projectDir)

    // Apps opened from Finder get a bare PATH; the server shells out to `claude`.
    var env = ProcessInfo.processInfo.environment
    let extra = [(nodeBin as NSString).deletingLastPathComponent, "/opt/homebrew/bin", "/usr/local/bin",
                 NSHomeDirectory() + "/.local/bin"]
    env["PATH"] = (extra + [env["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin"]).joined(separator: ":")
    env["SPIDER_PORT"] = String(p.port)
    if !p.isDefault {
      env["SPIDER_NO_ENV_FILE"] = "1"
      env["SPIDER_HOST"] = "127.0.0.1"
      env["SPIDER_DATA_DIR"] = p.dataDir.path
      env["DATABASE_URL"] = p.databaseUrl
      try? FileManager.default.createDirectory(at: p.dataDir.appendingPathComponent("boards"),
                                               withIntermediateDirectories: true)
    }
    proc.environment = env

    let log = logURL(p)
    try? FileManager.default.createDirectory(at: log.deletingLastPathComponent(), withIntermediateDirectories: true)
    if !FileManager.default.fileExists(atPath: log.path) { FileManager.default.createFile(atPath: log.path, contents: nil) }
    if let h = try? FileHandle(forWritingTo: log) {
      h.seekToEndOfFile()
      proc.standardOutput = h
      proc.standardError = h
    }
    do { try proc.run() } catch {
      fail("เริ่มเซิร์ฟเวอร์ไม่ได้: \(error.localizedDescription)\n\nnode: \(nodeBin)\nโฟลเดอร์: \(projectDir)")
      return
    }
    server = proc
    waitForServer(p, gen, tries: 0)
  }

  func waitForServer(_ p: Profile, _ gen: Int, tries: Int) {
    health(p) { h in
      guard gen == self.generation else { return }
      if h != nil { self.loaded(p, gen); return }
      if let s = self.server, !s.isRunning {
        self.fail("เซิร์ฟเวอร์ของ \(p.name) หยุดทำงานทันที (port \(p.port) อาจถูกใช้อยู่)\nดู log ที่ \(self.logURL(p).path)")
        return
      }
      // A database that doesn't answer takes a while before the server gives up and uses files.
      if tries > 160 { self.fail("รอเซิร์ฟเวอร์นานเกินไป ดู log ที่ \(self.logURL(p).path)"); return }
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { self.waitForServer(p, gen, tries: tries + 1) }
    }
  }

  func stopServer() {
    guard let s = server else { return }
    server = nil
    if s.isRunning { s.terminate(); s.waitUntilExit() }
  }

  func showStatus(_ s: String) {
    statusLabel.stringValue = s
    statusLabel.isHidden = false
  }

  func fail(_ msg: String) {
    showStatus("เปิดไม่สำเร็จ — เลือกโปรไฟล์อื่นได้จากเมนู โปรไฟล์")
    alert("Spider Process", msg, style: .critical)
  }

  func alert(_ title: String, _ msg: String, style: NSAlert.Style = .warning) {
    let a = NSAlert()
    a.messageText = title
    a.informativeText = msg
    a.alertStyle = style
    a.beginSheetModal(for: window)
  }

  // MARK: profile menu actions

  @objc func pickProfile(_ sender: NSMenuItem) {
    guard let id = sender.representedObject as? String, let p = store.profiles.first(where: { $0.id == id }) else { return }
    if p.id != active.id { open(p) }
  }

  @objc func addProfile(_ sender: Any?) {
    guard let port = store.freePort() else {
      alert("เพิ่มโปรไฟล์ไม่ได้", "มีโปรไฟล์ครบ \(profilePorts.count) อันแล้ว (port \(profilePorts.lowerBound)–\(profilePorts.upperBound))")
      return
    }
    editProfileForm(title: "เพิ่มโปรไฟล์", name: "", url: "") { name, url in
      let id = "p" + String(UUID().uuidString.prefix(8)).lowercased()
      let p = Profile(id: id, name: name, databaseUrl: url, port: port)
      self.store.profiles.append(p)
      self.store.save()
      self.open(p)
    }
  }

  @objc func editProfile(_ sender: Any?) {
    let p = active!
    if p.isDefault {
      alert("โปรไฟล์ค่าเริ่มต้นแก้จากที่นี่ไม่ได้",
            "โปรไฟล์นี้อ่านค่าจากไฟล์ \(projectDir)/.env และใช้เซิร์ฟเวอร์ PM2 ถ้ารันอยู่")
      return
    }
    editProfileForm(title: "แก้ไขโปรไฟล์", name: p.name, url: p.databaseUrl) { name, url in
      guard let i = self.store.profiles.firstIndex(where: { $0.id == p.id }) else { return }
      self.store.profiles[i].name = name
      self.store.profiles[i].databaseUrl = url
      self.store.save()
      self.open(self.store.profiles[i]) // restart with the new settings
    }
  }

  @objc func deleteProfile(_ sender: Any?) {
    let p = active!
    if p.isDefault { alert("ลบโปรไฟล์ค่าเริ่มต้นไม่ได้", ""); return }
    let a = NSAlert()
    a.messageText = "ลบโปรไฟล์ \(p.name)?"
    a.informativeText = "ลบแค่การตั้งค่าในแอป ไม่แตะข้อมูลในฐานข้อมูล ส่วนไฟล์ในเครื่องยังอยู่ที่\n\(p.dataDir.deletingLastPathComponent().path)"
    a.addButton(withTitle: "ลบ")
    a.addButton(withTitle: "ยกเลิก")
    a.beginSheetModal(for: window) { r in
      guard r == .alertFirstButtonReturn else { return }
      self.store.profiles.removeAll { $0.id == p.id }
      self.store.save()
      self.open(self.store.profiles[0])
    }
  }

  @objc func revealProfiles(_ sender: Any?) {
    store.save()
    NSWorkspace.shared.activateFileViewerSelecting([profilesFile])
  }

  func editProfileForm(title: String, name: String, url: String, done: @escaping (String, String) -> Void) {
    let a = NSAlert()
    a.messageText = title
    a.informativeText = "DATABASE_URL เว้นว่าง = เก็บเป็นไฟล์ในเครื่อง (แยกโฟลเดอร์ต่อโปรไฟล์)\nฐานข้อมูลใหม่ที่ยังว่างจะเริ่มแบบว่างเปล่า ไม่ดึงผังจากโปรไฟล์อื่นมา"
    a.addButton(withTitle: "บันทึก")
    a.addButton(withTitle: "ยกเลิก")

    let nameField = NSTextField(frame: .zero)
    nameField.placeholderString = "ชื่อ เช่น ส่วนตัว / ที่ทำงาน"
    nameField.stringValue = name
    let urlField = NSTextField(frame: .zero)
    urlField.placeholderString = "postgres://user:pass@host:5432/db"
    urlField.stringValue = url
    let grid = NSGridView(views: [
      [NSTextField(labelWithString: "ชื่อ"), nameField],
      [NSTextField(labelWithString: "DATABASE_URL"), urlField],
    ])
    grid.column(at: 0).xPlacement = .trailing
    grid.rowSpacing = 8
    grid.frame = NSRect(x: 0, y: 0, width: 420, height: 56)
    nameField.widthAnchor.constraint(equalToConstant: 300).isActive = true
    urlField.widthAnchor.constraint(equalToConstant: 300).isActive = true
    a.accessoryView = grid
    a.window.initialFirstResponder = nameField

    a.beginSheetModal(for: window) { r in
      guard r == .alertFirstButtonReturn else { return }
      let n = nameField.stringValue.trimmingCharacters(in: .whitespaces)
      let u = urlField.stringValue.trimmingCharacters(in: .whitespaces)
      if n.isEmpty { self.alert("ต้องใส่ชื่อโปรไฟล์", ""); return }
      if !u.isEmpty, !(u.hasPrefix("postgres://") || u.hasPrefix("postgresql://")) {
        self.alert("DATABASE_URL ต้องขึ้นต้นด้วย postgres://", ""); return
      }
      done(n, u)
    }
  }

  func menuNeedsUpdate(_ menu: NSMenu) {
    guard menu === profileMenu else { return }
    menu.removeAllItems()
    for (i, p) in store.profiles.enumerated() {
      let item = NSMenuItem(title: p.name, action: #selector(pickProfile(_:)), keyEquivalent: i < 9 ? String(i + 1) : "")
      item.representedObject = p.id
      item.state = p.id == active?.id ? .on : .off
      item.toolTip = p.isDefault ? ".env · port \(p.port)"
        : (p.databaseUrl.isEmpty ? "ไฟล์ในเครื่อง" : p.databaseUrl.replacingOccurrences(
            of: "//[^@]*@", with: "//***@", options: .regularExpression)) + " · port \(p.port)"
      menu.addItem(item)
    }
    menu.addItem(.separator())
    menu.addItem(withTitle: "เพิ่มโปรไฟล์…", action: #selector(addProfile(_:)), keyEquivalent: "")
    let edit = menu.addItem(withTitle: "แก้ไขโปรไฟล์นี้…", action: #selector(editProfile(_:)), keyEquivalent: "")
    let del = menu.addItem(withTitle: "ลบโปรไฟล์นี้…", action: #selector(deleteProfile(_:)), keyEquivalent: "")
    edit.isEnabled = active?.isDefault == false
    del.isEnabled = active?.isDefault == false
    menu.addItem(.separator())
    menu.addItem(withTitle: "แสดงไฟล์โปรไฟล์ใน Finder", action: #selector(revealProfiles(_:)), keyEquivalent: "")
  }

  // MARK: WKNavigationDelegate

  func webView(_ wv: WKWebView, didFinish nav: WKNavigation!) {
    if wv.url?.scheme == "http" { statusLabel.isHidden = true }
  }

  // Links that leave the app open in the default browser.
  func webView(_ wv: WKWebView, decidePolicyFor action: WKNavigationAction,
               decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    if let url = action.request.url, url.scheme == "http" || url.scheme == "https",
       url.host != "127.0.0.1" || url.port != active?.port {
      NSWorkspace.shared.open(url)
      decisionHandler(.cancel)
      return
    }
    decisionHandler(.allow)
  }

  // MARK: WKUIDelegate — alert / confirm / prompt / window.open / file picker

  func webView(_ wv: WKWebView, createWebViewWith c: WKWebViewConfiguration,
               for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    if let url = action.request.url { NSWorkspace.shared.open(url) }
    return nil
  }

  func webView(_ wv: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
               initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
    let a = NSAlert(); a.messageText = message; a.addButton(withTitle: "ตกลง")
    a.beginSheetModal(for: window) { _ in completionHandler() }
  }

  func webView(_ wv: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
               initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
    let a = NSAlert(); a.messageText = message
    a.addButton(withTitle: "ตกลง"); a.addButton(withTitle: "ยกเลิก")
    a.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn) }
  }

  func webView(_ wv: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
               defaultText: String?, initiatedByFrame frame: WKFrameInfo,
               completionHandler: @escaping (String?) -> Void) {
    let a = NSAlert(); a.messageText = prompt
    a.addButton(withTitle: "ตกลง"); a.addButton(withTitle: "ยกเลิก")
    let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 260, height: 24))
    field.stringValue = defaultText ?? ""
    a.accessoryView = field
    a.window.initialFirstResponder = field
    a.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn ? field.stringValue : nil) }
  }

  func webView(_ wv: WKWebView, runOpenPanelWith params: WKOpenPanelParameters,
               initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = params.allowsMultipleSelection
    panel.canChooseDirectories = params.allowsDirectories
    panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
  }

  // MARK: menu

  @objc func reload(_ sender: Any?) { webView.reload() }
  @objc func openInBrowser(_ sender: Any?) { NSWorkspace.shared.open(webView.url ?? active.url) }

  func buildMenu() {
    let main = NSMenu()

    let appItem = NSMenuItem(); main.addItem(appItem)
    let appMenu = NSMenu()
    appMenu.addItem(withTitle: "About Spider Process",
                    action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
    appMenu.addItem(.separator())
    appMenu.addItem(withTitle: "Hide Spider Process", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
    appMenu.addItem(withTitle: "Quit Spider Process", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
    appItem.submenu = appMenu

    // Edit menu: without it ⌘C / ⌘V / ⌘Z don't reach the web view.
    let editItem = NSMenuItem(); main.addItem(editItem)
    let edit = NSMenu(title: "Edit")
    edit.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
    edit.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
    edit.addItem(.separator())
    edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
    edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
    edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
    editItem.submenu = edit

    let viewItem = NSMenuItem(); main.addItem(viewItem)
    let view = NSMenu(title: "View")
    view.addItem(withTitle: "Reload", action: #selector(reload(_:)), keyEquivalent: "r")
    view.addItem(withTitle: "Open in Browser", action: #selector(openInBrowser(_:)), keyEquivalent: "b")
    view.addItem(.separator())
    view.addItem(withTitle: "Enter Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
      .keyEquivalentModifierMask = [.command, .control]
    viewItem.submenu = view

    let profItem = NSMenuItem(); main.addItem(profItem)
    profileMenu = NSMenu(title: "โปรไฟล์")
    profileMenu.delegate = self
    profileMenu.autoenablesItems = false
    profItem.submenu = profileMenu

    let winItem = NSMenuItem(); main.addItem(winItem)
    let win = NSMenu(title: "Window")
    win.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
    win.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
    winItem.submenu = win
    NSApp.windowsMenu = win

    NSApp.mainMenu = main
  }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
