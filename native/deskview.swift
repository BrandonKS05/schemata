// deskview: Schemata's camera helper.
//   deskview find                      JSON {running, windowId, width, height} of the Desk View app's window
//                                      (the old capture path: the app captures that window itself)
//   deskview list                      JSON list of the cameras AVFoundation offers
//   deskview capture [--device UID]    runs the camera (the Mac's Desk View camera unless told otherwise), finds the
//                                      page in every few frames with Vision, tracks its corners (smoothing, a dead
//                                      zone, holding them under a hand, ignoring sudden jumps), flattens it with
//                                      Core Image on the GPU (perspective correction, Lanczos resampling, a light
//                                      unsharp mask) and streams the result to stdout as framed messages: one byte
//                                      type ('J' a JPEG frame, 'S' a JSON status line), a big-endian UInt32 length,
//                                      then the payload. Commands arrive on stdin as JSON lines:
//                                      {"cmd":"set", <tunables>}, {"cmd":"reset"} (forget the page), {"cmd":"still"},
//                                      {"cmd":"corners","corners":[[x,y],…]} (the page's corners as the user dragged
//                                      them: top-left, top-right, bottom-right, bottom-left, 0–1, origin top-left),
//                                      {"cmd":"quit"}.
//   deskview dvprobe [--only zoom|mode|zoomab|kick] [--alone]
//                                      a measured test of the Desk View camera's own settings (see "the Desk View
//                                      camera's own controls" below): sets them in turn and prints, as numbers only,
//                                      how the frames changed. Needs the camera, so it runs inside the app
//                                      (SCHEMATA_SMOKE=dvprobe).
//   deskview warp IN.jpg OUT.jpg       runs the same page detection and flattening once on a picture file (a test
//                                      of the pipeline that needs no camera) and prints the status as JSON.
//   deskview selftest                  runs the corner tracking through made-up scenes and prints what it decided.
//   deskview stacktest IN.jpg OUT.jpg  stacks the picture with and without a dark blob over it and prints what the
//                                      moving-region mask and the restart rule did (writes the last still to OUT).
// Stacking: while the page is still, the flattened frames (all the lock's fixed size, so they line up) are averaged
// on the GPU; regions that differ from the average (a moving hand, a pen) are left out; a change that persists (new
// ink, the hand resting) restarts the average. A stacked still goes to the app after `stackMin` frames and again at
// `stackMax` (type 'K': a 2-byte header length, a JSON header, the JPEG), or whenever the app asks ({"cmd":"still"}).
// Desk View is started here: the Desk View camera has a set-up picture (everything it sees) and the desk picture, and
// which one comes out is a setting of the camera that Apple's Desk View app flips with its Start Desk View button.
// `capture` asks for the desk itself and again whenever a frame turns out to be the set-up picture (those frames are
// dropped, never shown or read), so nobody has to open Apple's app or press anything.
// Camera permission belongs to the app: the helper runs inside the app bundle, so macOS attributes its camera use to
// Schemata. Listing windows and cameras needs no permission. Build: npm run build:deskview.
import AppKit
import AVFoundation
import CoreImage
import CoreImage.CIFilterBuiltins
import Foundation
import IOKit.hid
import Metal
import Vision

// A window-server connection is needed before any CoreGraphics call from a plain process.
_ = NSApplication.shared
NSApplication.shared.setActivationPolicy(.prohibited)
signal(SIGPIPE, SIG_IGN)

// ---- output: framed messages on stdout, logs on stderr
let outLock = NSLock()
var plainStatus = false   // `warp` / `selftest`: print status as a JSON line instead of a framed message
func writeAll(_ data: Data) -> Bool {
  var ok = true
  data.withUnsafeBytes { (p: UnsafeRawBufferPointer) in
    var off = 0
    while off < p.count {
      let n = Darwin.write(1, p.baseAddress!.advanced(by: off), p.count - off)
      if n <= 0 { ok = false; break }
      off += n
    }
  }
  return ok
}
func send(_ type: UInt8, _ payload: Data) {
  var msg = Data(capacity: payload.count + 5)
  msg.append(type)
  var len = UInt32(payload.count).bigEndian
  withUnsafeBytes(of: &len) { msg.append(contentsOf: $0) }
  msg.append(payload)
  outLock.lock(); let ok = writeAll(msg); outLock.unlock()
  if !ok { exit(0) }   // the app went away
}
func printJSON(_ obj: Any) {
  FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: obj))
  FileHandle.standardOutput.write("\n".data(using: .utf8)!)
}
func status(_ obj: [String: Any]) {
  if plainStatus { printJSON(obj); return }
  if let d = try? JSONSerialization.data(withJSONObject: obj) { send(0x53, d) }
}
func log(_ s: String) { FileHandle.standardError.write((s + "\n").data(using: .utf8)!) }

// ---- the Desk View app's window (old path)
let DESK_VIEW_BUNDLE = "com.apple.DeskCam"
func findWindow() -> [String: Any] {
  var out: [String: Any] = ["running": false]
  guard let app = NSWorkspace.shared.runningApplications.first(where: { $0.bundleIdentifier == DESK_VIEW_BUNDLE }) else { return out }
  out["running"] = true
  let pid = app.processIdentifier
  if let list = CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID) as? [[String: Any]] {
    var best: (id: Int, w: Double, h: Double)? = nil
    for w in list {
      guard (w[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value == pid,
            (w[kCGWindowLayer as String] as? NSNumber)?.intValue == 0,
            let id = (w[kCGWindowNumber as String] as? NSNumber)?.intValue,
            let b = w[kCGWindowBounds as String] as? [String: Any],
            let bw = (b["Width"] as? NSNumber)?.doubleValue, let bh = (b["Height"] as? NSNumber)?.doubleValue,
            bw > 80, bh > 80 else { continue }
      if best == nil || bw * bh > best!.w * best!.h { best = (id, bw, bh) }
    }
    if let b = best { out["windowId"] = b.id; out["width"] = b.w; out["height"] = b.h }
  }
  return out
}

// ---- cameras
func cameras() -> [AVCaptureDevice] {
  AVCaptureDevice.DiscoverySession(deviceTypes: [.deskViewCamera, .builtInWideAngleCamera, .continuityCamera, .external], mediaType: .video, position: .unspecified).devices
}
func dims(_ f: AVCaptureDevice.Format) -> CMVideoDimensions { CMVideoFormatDescriptionGetDimensions(f.formatDescription) }
func bestFormat(_ d: AVCaptureDevice) -> AVCaptureDevice.Format? {
  d.formats.max { a, b in Int(dims(a).width) * Int(dims(a).height) < Int(dims(b).width) * Int(dims(b).height) }
}
func describe(_ d: AVCaptureDevice) -> [String: Any] {
  let f = bestFormat(d)
  return ["uid": d.uniqueID, "name": d.localizedName, "type": d.deviceType.rawValue, "deskView": d.deviceType == .deskViewCamera,
          "builtIn": d.manufacturer.hasPrefix("Apple"), "width": f.map { Int(dims($0).width) } ?? 0, "height": f.map { Int(dims($0).height) } ?? 0]
}
// The Mac's own Desk View camera first, then any Desk View camera (an iPhone's), then whatever there is.
func pickDevice(_ uid: String?) -> AVCaptureDevice? {
  let all = cameras()
  if let uid = uid, !uid.isEmpty, let d = all.first(where: { $0.uniqueID == uid }) { return d }
  let desk = all.filter { $0.deviceType == .deskViewCamera }
  return desk.first(where: { $0.manufacturer.hasPrefix("Apple") }) ?? desk.first ?? all.first
}

// ---- page corners
struct Quad {   // pixels, Core Image coordinates (origin bottom-left)
  var tl, tr, bl, br: CGPoint
  var points: [CGPoint] { [tl, tr, br, bl] }
  var area: CGFloat {
    let p = points
    var a: CGFloat = 0
    for i in 0..<4 { let j = (i + 1) % 4; a += p[i].x * p[j].y - p[j].x * p[i].y }
    return abs(a) / 2
  }
  // the page's own size: the mean of the top and bottom edges by the mean of the two sides
  var natural: CGSize {
    CGSize(width: (hypot(tr.x - tl.x, tr.y - tl.y) + hypot(br.x - bl.x, br.y - bl.y)) / 2,
           height: (hypot(bl.x - tl.x, bl.y - tl.y) + hypot(br.x - tr.x, br.y - tr.y)) / 2)
  }
  func shifts(_ o: Quad) -> [CGFloat] { zip(points, o.points).map { hypot($0.x - $1.x, $0.y - $1.y) } }
  func maxShift(_ o: Quad) -> CGFloat { shifts(o).max() ?? 0 }
  // how many corners sit within `tol` of the other quad's
  func agreeing(_ o: Quad, _ tol: CGFloat) -> Int { shifts(o).filter { $0 <= tol }.count }
  // the same sheet, perhaps moved: about the same size and shape
  func sameShape(_ o: Quad) -> Bool {
    let a = natural, b = o.natural
    guard a.width > 0, a.height > 0, b.width > 0, b.height > 0 else { return false }
    let area = (b.width * b.height) / (a.width * a.height), aspect = (b.width / b.height) / (a.width / a.height)
    return area > 0.8 && area < 1.25 && aspect > 0.88 && aspect < 1.14
  }
  func eased(toward t: Quad, by k: CGFloat) -> Quad {
    func e(_ a: CGPoint, _ b: CGPoint) -> CGPoint { CGPoint(x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k) }
    return Quad(tl: e(tl, t.tl), tr: e(tr, t.tr), bl: e(bl, t.bl), br: e(br, t.br))
  }
}

// Tracks the page's corners between detections. Decisions, in order, for each detection:
//   nothing found           hold the last corners; after `holdSeconds` without the page, let go of it
//   all corners agree       the page is still: keep the corners exactly (the dead zone kills jitter)
//   2–3 corners agree       a hand or something covers part of the page, which has not moved: keep the corners
//   same shape, elsewhere   the sheet may have slid: follow it once a second look agrees (a jittery read never
//                           does), easing the corners over a few frames
//   another shape           a different sheet, or a wrong read: follow it only once it persists `jumpConfirm` times
// Corners the user set by hand are kept as they are: a detection only says whether the sheet is still there, slid
// (then the set corners slide with it) or was replaced by another sheet.
// The output picture keeps one fixed size for the whole lock, so places on it stay comparable frame to frame.
final class Tracker {
  var deadZone = 20.0, smoothing = 0.6, holdSeconds = 4.0, jumpConfirm = 10, maxSide = 1920
  var target: Quad? = nil          // where the page is: the latest accepted detection
  var cur: Quad? = nil             // the corners in use, easing toward target
  var lockSize = CGSize.zero       // the fixed output size of this lock
  var conf = 0.0
  var seenAt = Date.distantPast    // the last time a detection agreed with the page (or was accepted)
  var candidate: Quad? = nil       // a page of another shape or place, waiting to be confirmed
  var candidateCount = 0
  var state = "none"               // none | locked | moving | covered | holding
  var lastDecision = ""
  var lockId = 0                   // counts locks, so the stacker starts over on a new one
  var manual = false               // the corners were set by hand
  var manualRef: Quad? = nil       // what the detector saw when they were set; a slide moves both

  func sized(_ q: Quad) -> CGSize {
    let n = q.natural
    let s = min(1.0, Double(maxSide) / Double(max(n.width, n.height)))
    return CGSize(width: max(16, (n.width * s / 2).rounded() * 2), height: max(16, (n.height * s / 2).rounded() * 2))
  }
  func lock(_ q: Quad, _ now: Date) {
    target = q; cur = q; lockSize = sized(q); seenAt = now; candidate = nil; candidateCount = 0; state = "locked"; lockId += 1
    manual = false; manualRef = nil
  }
  func setManual(_ q: Quad, _ now: Date) { lock(q, now); manual = true; manualRef = nil; lastDecision = "manual" }
  func unlock() { target = nil; cur = nil; lockSize = .zero; conf = 0; candidate = nil; candidateCount = 0; state = "none"; manual = false; manualRef = nil }
  func observe(_ found: Quad?, conf c: Double, now: Date) {
    guard let q = found else {
      lastDecision = "none"
      if target != nil { state = "holding"; if now.timeIntervalSince(seenAt) > holdSeconds { unlock(); lastDecision = "lost" } }
      return
    }
    conf = c
    guard let t = target else { lock(q, now); lastDecision = "lock"; return }
    if manual {
      guard let ref = manualRef else { manualRef = q; seenAt = now; state = "locked"; lastDecision = "ref"; return }
      let agree = ref.agreeing(q, CGFloat(deadZone))
      if agree >= 2 { seenAt = now; candidate = nil; candidateCount = 0; state = agree == 4 ? "locked" : "covered"; lastDecision = agree == 4 ? "still" : "covered"; return }
      if ref.sameShape(q) {   // the sheet slid: the set corners go along, once a second look agrees
        if let cnd = candidate, cnd.agreeing(q, CGFloat(deadZone)) >= 3 {
          let dx = zip(q.points, ref.points).map { $0.x - $1.x }.reduce(0, +) / 4, dy = zip(q.points, ref.points).map { $0.y - $1.y }.reduce(0, +) / 4
          func mv(_ p: CGPoint) -> CGPoint { CGPoint(x: p.x + dx, y: p.y + dy) }
          target = Quad(tl: mv(t.tl), tr: mv(t.tr), bl: mv(t.bl), br: mv(t.br)); manualRef = q
          seenAt = now; candidate = nil; candidateCount = 0; state = "moving"; lastDecision = "follow"
        } else { candidate = q; candidateCount = 1; lastDecision = "doubt" }
        return
      }
      if let cnd = candidate, cnd.agreeing(q, CGFloat(deadZone) * 2) >= 3 { candidateCount += 1 } else { candidate = q; candidateCount = 1 }
      if candidateCount >= jumpConfirm { lock(q, now); lastDecision = "switch"; return }   // another sheet: the set corners no longer apply
      lastDecision = "doubt"; return
    }
    let agree = t.agreeing(q, CGFloat(deadZone))
    if agree == 4 { seenAt = now; candidate = nil; candidateCount = 0; if state != "moving" { state = "locked" }; lastDecision = "still"; return }
    if agree >= 2 { seenAt = now; candidate = nil; candidateCount = 0; state = "covered"; lastDecision = "covered"; return }
    if t.sameShape(q) {   // the sheet may have slid: follow it once a second look lands in the same place
      if let cnd = candidate, cnd.agreeing(q, CGFloat(deadZone)) >= 3 {
        target = q; seenAt = now; candidate = nil; candidateCount = 0; state = "moving"; lastDecision = "follow"
        let n = sized(q)
        if abs(n.width - lockSize.width) > lockSize.width * 0.08 || abs(n.height - lockSize.height) > lockSize.height * 0.08 { lockSize = n }
      } else { candidate = q; candidateCount = 1; lastDecision = "doubt" }
      return
    }
    if let cnd = candidate, cnd.agreeing(q, CGFloat(deadZone) * 2) >= 3 { candidateCount += 1 } else { candidate = q; candidateCount = 1 }
    if candidateCount >= jumpConfirm { lock(q, now); lastDecision = "switch"; return }
    if now.timeIntervalSince(seenAt) > holdSeconds * 2 { lock(q, now); lastDecision = "switch"; return }   // the old page is long gone: take what is there
    if now.timeIntervalSince(seenAt) > holdSeconds { state = "holding" }
    lastDecision = "doubt"
  }
  // One step of the easing, once per rendered frame: the corners in use.
  func step() -> Quad? {
    guard let t = target else { return nil }
    guard var c = cur else { cur = t; return t }
    if c.maxShift(t) < 0.3 { c = t; if state == "moving" { state = "locked" } }
    else { c = c.eased(toward: t, by: CGFloat(1 - smoothing)) }
    cur = c
    return c
  }
  func status(_ W: CGFloat, _ H: CGFloat) -> [String: Any] {
    var o: [String: Any] = ["lock": state, "conf": (conf * 100).rounded() / 100, "page": target != nil, "cand": candidateCount, "decision": lastDecision, "manual": manual]
    if target != nil { o["held"] = (Date().timeIntervalSince(seenAt) * 10).rounded() / 10 }
    if let c = cur {   // normalised, origin top-left, in the order top-left, top-right, bottom-right, bottom-left
      o["corners"] = c.points.map { [(($0.x / W) * 1000).rounded() / 1000, ((1 - $0.y / H) * 1000).rounded() / 1000] }
    }
    return o
  }
}

// ---- the frame stack
// Averages aligned frames on the GPU: two RGBA16Float textures take turns holding the running mean. Each new frame
// is compared with the mean; pixels that differ by more than `threshold` (dilated a little) are moving and keep the
// old mean, the rest move toward the new frame by 1/(n+1) (a true mean up to `stackMax` frames, then a slow
// exponential one). A frame that differs almost everywhere, or a difference that persists for a dozen frames, starts
// the mean over from that frame, so a hand that comes to rest, a page that shifted or fresh ink is taken as it is
// rather than smeared in.
enum StackMode { case add, pause, reset }
final class Stacker {
  let ci: CIContext, dev: MTLDevice
  var stackMax = 24, stackMin = 8, threshold = 0.08
  var lastMask: CIImage? = nil   // after a frame was merged into the mean: where it was moving (white), for the live view
  var tex: [MTLTexture] = []
  var which = 0
  var size = CGSize.zero
  var n = 0                 // frames in the mean (0: nothing yet)
  var changed = 0           // consecutive frames with a difference somewhere
  var moving = 0.0          // the share of the last frame that was moving
  var stackId = 0           // counts restarts, so the app knows which still belongs to which mean
  var seq = 0               // stills sent
  var sentAt = 0            // n when the last still of this mean went out
  var restarts = 0
  var readback = [UInt8](repeating: 0, count: 4)
  init(ci: CIContext, dev: MTLDevice) { self.ci = ci; self.dev = dev }
  var cs: CGColorSpace { ci.workingColorSpace ?? CGColorSpace(name: CGColorSpace.sRGB)! }
  func reset() { n = 0; changed = 0; sentAt = 0; stackId += 1 }
  func make(_ s: CGSize) -> MTLTexture {
    let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba16Float, width: Int(s.width), height: Int(s.height), mipmapped: false)
    d.usage = [.shaderRead, .shaderWrite, .renderTarget]; d.storageMode = .private
    return dev.makeTexture(descriptor: d)!
  }
  func ensure(_ s: CGSize) { if s != size || tex.count < 2 { size = s; tex = [make(s), make(s)]; reset() } }
  var average: CIImage? {
    guard n > 0, tex.count == 2 else { return nil }
    return CIImage(mtlTexture: tex[which], options: [.colorSpace: cs])?.oriented(.downMirrored)
  }
  func store(_ img: CIImage, into slot: Int) {
    ci.render(img.oriented(.downMirrored), to: tex[slot], commandBuffer: nil, bounds: CGRect(origin: .zero, size: size), colorSpace: cs)
  }
  func start(_ cur: CIImage) { let o = 1 - which; store(cur, into: o); which = o; n = 1; changed = 0; sentAt = 0; stackId += 1 }
  // One frame in. Returns true when a still is due to go out.
  func push(_ cur: CIImage, _ mode: StackMode, lockId: Int) -> Bool {
    let ext = CGRect(origin: .zero, size: CGSize(width: cur.extent.width.rounded(), height: cur.extent.height.rounded()))
    if ext.size != size { ensure(ext.size) }
    lastMask = nil
    if lastLock != lockId { lastLock = lockId; reset() }
    switch mode {
    case .reset: if n > 0 { reset() }; return false
    case .pause: return false
    case .add: break
    }
    guard let avg = average else { start(cur); return false }
    // where the frame differs from the mean
    let diff = CIFilter.differenceBlendMode(); diff.inputImage = cur; diff.backgroundImage = avg
    let thr = CIFilter.colorThreshold(); thr.inputImage = diff.outputImage; thr.threshold = Float(threshold)
    let maxc = CIFilter.maximumComponent(); maxc.inputImage = thr.outputImage
    let dil = CIFilter.morphologyMaximum(); dil.inputImage = maxc.outputImage; dil.radius = 4
    guard let mask = dil.outputImage?.cropped(to: ext) else { return false }
    let area = CIFilter.areaAverage(); area.inputImage = mask; area.extent = ext
    if let a = area.outputImage {
      ci.render(a, toBitmap: &readback, rowBytes: 4, bounds: CGRect(x: 0, y: 0, width: 1, height: 1), format: .RGBA8, colorSpace: cs)
      moving = Double(readback[0]) / 255
    }
    if moving > 0.3 { restarts += 1; start(cur); return false }           // the whole view changed: start over
    changed = moving > 0.015 ? changed + 1 : 0
    if changed > 12 { restarts += 1; start(cur); return false }           // something new is staying: take it as it is
    let dis = CIFilter.dissolveTransition(); dis.inputImage = avg; dis.targetImage = cur; dis.time = Float(1.0 / Double(n + 1))
    let blend = CIFilter.blendWithMask(); blend.inputImage = avg; blend.backgroundImage = dis.outputImage; blend.maskImage = mask
    guard let out = blend.outputImage?.cropped(to: ext) else { return false }
    let o = 1 - which; store(out, into: o); which = o
    lastMask = mask
    n = min(n + 1, stackMax)
    let due = (n >= stackMin && sentAt < stackMin) || (n >= stackMax && sentAt < stackMax)
    return due
  }
  var lastLock = -1
  func status() -> [String: Any] { ["stack": n, "stackId": stackId, "moving": (moving * 1000).rounded() / 1000, "stills": seq, "restarts": restarts] }
}

// ---- the capture engine
final class Engine: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
  let ci: CIContext
  let queue = DispatchQueue(label: "schemata.capture", qos: .userInteractive)
  let session = AVCaptureSession()
  let track = Tracker()
  let stack: Stacker
  var frameW = 0, frameH = 0, outW = 0, outH = 0
  // tunables, changed live from the app's debug panel
  var sharpen = 0.45, sharpRadius = 1.6, quality = 0.86, minConf = 0.6, fps = 15.0
  // The stacked still has a fraction of a single frame's noise, so it takes a finer, stronger unsharp mask
  // without turning grain into speckle; it is the picture the model reads, so it is also encoded near-losslessly.
  var stillSharpen = 0.55, stillRadius = 1.2, stillQuality = 0.95
  // Live stacking: once `liveMin` frames of a still page are in the mean, the live view shows the mean (far less grain,
  // so it also takes the still's finer sharpening) with the live frame wherever something moves (a hand, a pen).
  var liveStack = true, liveMin = 3
  // Clean paper: divide out the paper's own brightness (shadows, a lamp to one side) so it goes evenly white, then
  // deepen the ink (`cleanInk`, a gamma). Off by default: it changes how colours look.
  var clean = false, cleanInk = 1.5
  var minArea = 8.0                    // a page covers at least this much of the view (percent); smaller things on the desk are not pages
  var detectEvery = 2
  var warp = true                      // off: the whole frame goes out as it is (still resampled and sharpened)
  // Flatten a quad of the frame to exactly `size` (Lanczos, so every frame lines up)
  func flatten(_ img: CIImage, _ q: Quad, _ size: CGSize) -> CIImage? {
    let f = CIFilter.perspectiveCorrection()
    f.inputImage = img; f.topLeft = q.tl; f.topRight = q.tr; f.bottomLeft = q.bl; f.bottomRight = q.br; f.crop = true
    guard let o = f.outputImage, o.extent.width > 16, o.extent.height > 16 else { return nil }
    let l = CIFilter.lanczosScaleTransform()
    let sy = size.height / o.extent.height, sx = size.width / o.extent.width
    l.inputImage = o.transformed(by: CGAffineTransform(translationX: -o.extent.origin.x, y: -o.extent.origin.y))
    l.scale = Float(sy); l.aspectRatio = Float(sx / sy)
    return l.outputImage?.cropped(to: CGRect(origin: .zero, size: size))
  }
  var sink: ((Data) -> Void)? = nil    // where finished JPEGs go when not to stdout (the `warp` test)
  // Desk View, started here (see "the Desk View camera's own controls")
  var device: AVCaptureDevice? = nil
  var deskCam = false                  // a Desk View camera: it has the set-up / desk setting
  var deskOut = 0                      // the picture the last frame was: 1 = set up, 2 = the desk, 0 = it did not say
  var deskValid = true                 // the camera can place the desk in its view
  var deskStarts = 0                   // how often the camera was found on its set-up picture and switched to the desk
  var deskAsked = Date.distantPast
  var setupView = false                // show the camera's set-up picture (the whole view, the desk outlined) instead of the desk
  var deskMatrix: [Double] = []        // TransformMatrix: 3×3, row-major; the desk picture's corners (0–1, origin top-left) → the set-up picture
  var viewAsked = Date.distantPast
  var lidAngle = -1                    // the screen's hinge angle in degrees, where the Mac has that sensor
  var lidAt = Date.distantPast
  // The start screen's live extras. The hinge, read 60 times a second and sent the moment it changes (its own small
  // "lid" message), so the 3D view follows the screen as it moves. And the person in front of the screen as a few
  // body points (Vision's body pose, run here on the Mac, about 20 times a second): a "person" message with numbers
  // only, for the figure in the 3D view. Neither runs outside the start screen.
  var lidTimer: DispatchSourceTimer? = nil
  let poseQueue = DispatchQueue(label: "schemata.pose", qos: .userInitiated)
  var poseBusy = false, poseAt = 0.0
  // state
  var frames = 0
  var lastFrameAt = Date.distantPast   // the Desk View camera ignores the frame-duration setting and sends 30 fps: thin it to `fps` here
  var lastStatus = Date.distantPast
  var tDetect = 0.0, tRender = 0.0, tStack = 0.0
  var fpsCount = 0, fpsNow = 0.0
  var fpsAt = Date()

  override init() {
    let dev = MTLCreateSystemDefaultDevice()!
    ci = CIContext(mtlDevice: dev, options: [.cacheIntermediates: false, .priorityRequestLow: false])
    stack = Stacker(ci: ci, dev: dev)
    super.init()
  }
  var params: [String: Any] {
    ["sharpen": sharpen, "radius": sharpRadius, "quality": quality, "maxSide": track.maxSide, "detectEvery": detectEvery, "minConf": minConf, "minArea": minArea,
     "deadZone": track.deadZone, "warp": warp, "smoothing": track.smoothing, "holdSeconds": track.holdSeconds, "jumpConfirm": track.jumpConfirm, "fps": fps,
     "stackMax": stack.stackMax, "stackMin": stack.stackMin, "motion": stack.threshold,
     "stillSharpen": stillSharpen, "stillRadius": stillRadius, "stillQuality": stillQuality, "liveStack": liveStack, "clean": clean, "cleanInk": cleanInk, "stackExtra": stackExtra]
  }

  func start(_ d: AVCaptureDevice) throws {
    session.beginConfiguration()
    let input = try AVCaptureDeviceInput(device: d)
    guard session.canAddInput(input) else { throw NSError(domain: "deskview", code: 1, userInfo: [NSLocalizedDescriptionKey: "The camera input could not be added."]) }
    session.addInput(input)
    if let f = bestFormat(d) {
      do {
        try d.lockForConfiguration()
        d.activeFormat = f
        let want = CMTime(value: 1, timescale: CMTimeScale(fps))
        let ranges = f.videoSupportedFrameRateRanges
        if ranges.contains(where: { $0.minFrameRate <= fps && fps <= $0.maxFrameRate }) {
          d.activeVideoMinFrameDuration = want
          d.activeVideoMaxFrameDuration = want
        }
        d.unlockForConfiguration()
      } catch { log("format not set: \(error.localizedDescription)") }
      frameW = Int(dims(f).width); frameH = Int(dims(f).height)
    }
    let out = AVCaptureVideoDataOutput()
    out.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
    out.alwaysDiscardsLateVideoFrames = true
    out.setSampleBufferDelegate(self, queue: queue)
    guard session.canAddOutput(out) else { throw NSError(domain: "deskview", code: 2, userInfo: [NSLocalizedDescriptionKey: "The video output could not be added."]) }
    session.addOutput(out)
    device = d
    deskCam = d.deviceType == .deskViewCamera
    if deskCam { DeskCam.wantFrameInfo(d) }   // every frame then says which picture it is
    session.commitConfiguration()
    session.startRunning()
    if deskCam { DeskCam.setMode(d, setupView ? 1 : 2) }   // Start Desk View, or its set-up picture for the start screen
    if deskCam && setupView { lidWatch(true) }
    status(["type": "ready", "device": d.localizedName, "uid": d.uniqueID, "w": frameW, "h": frameH, "fps": fps, "deskCam": deskCam, "params": params])
  }
  // Is this frame the desk? A set-up frame (the whole view: Apple's Desk View app is on its set-up screen, or was left
  // there) is not: the camera is asked for the desk, at most once a second, and the frame is dropped.
  // Answers 1 for a desk frame to work on, 2 for a set-up frame to show (the start screen), 0 for a frame to drop.
  func deskFrame(_ sb: CMSampleBuffer, _ now: Date) -> Int {
    let info = DeskCam.frameInfo(sb)
    if let v = info["TransformIsValid"] as? NSNumber { deskValid = v.boolValue }
    if let m = info["TransformMatrix"] as? [NSNumber], m.count == 9 { deskMatrix = m.map { $0.doubleValue } }
    guard let t = (info["OutputType"] as? NSNumber)?.intValue else { return setupView ? 0 : 1 }
    deskOut = t
    if setupView {
      if t == 1 { return 2 }
      if now.timeIntervalSince(viewAsked) >= 1.0, let d = device { viewAsked = now; DeskCam.setMode(d, 1) }
      return 0
    }
    if t != 1 { return 1 }
    if now.timeIntervalSince(deskAsked) >= 1.0, let d = device {
      deskAsked = now
      if DeskCam.setMode(d, 2) { deskStarts += 1; log("Desk View started: the camera was on its set-up picture") }
    }
    return 0
  }
  // The set-up picture as Apple's Desk View app shows it: everything the camera sees, turned left to right like a
  // mirror, with no page search and no stacking. The desk's outline in it goes out with the status.
  // The start screen shows the camera's set-up picture, which has the person at the desk in it. They are not shown:
  // Vision finds them (person segmentation), they are painted out with the room around them, and their pose (body
  // joints) goes to the app in the status, which draws them as a thin skeleton. Both run every other set-up frame.
  var hidePerson = false   // off: the set-up screen no longer shows the camera picture (it draws a figure from the "seen" pose instead)
  // balanced segmentation (about 20 ms at 1280 px; accurate took twice that and covered no more), its soft mask
  // scaled up 3 times so a pixel that is only probably the person (a pale sleeve) is painted out too
  var personQuality = 1, personBoost = 3.0   // quality: 0 fast, 1 balanced, 2 accurate
  var personMask: CIImage? = nil       // the last segmentation, in its own pixel size
  var poses: [[String: [Double]]] = []  // per person: joint name → [x, y] in the mirrored picture, 0–1 from top-left
  var setupCount = 0
  static let joints: [(VNHumanBodyPoseObservation.JointName, String)] = [
    (.nose, "nose"), (.neck, "neck"), (.leftEye, "leye"), (.rightEye, "reye"), (.leftEar, "lear"), (.rightEar, "rear"),
    (.leftShoulder, "lsho"), (.rightShoulder, "rsho"), (.leftElbow, "lelb"), (.rightElbow, "relb"),
    (.leftWrist, "lwri"), (.rightWrist, "rwri"), (.leftHip, "lhip"), (.rightHip, "rhip"), (.root, "root"),
    (.leftKnee, "lkne"), (.rightKnee, "rkne"), (.leftAnkle, "lank"), (.rightAnkle, "rank")]
  func findPerson(_ img: CIImage) {
    let handler = VNImageRequestHandler(ciImage: img, options: [:])
    let seg = VNGeneratePersonSegmentationRequest()
    seg.qualityLevel = personQuality == 2 ? .accurate : personQuality == 0 ? .fast : .balanced
    seg.outputPixelFormat = kCVPixelFormatType_OneComponent8
    let pose = VNDetectHumanBodyPoseRequest()
    guard (try? handler.perform([seg, pose])) != nil else { return }
    if let pb = seg.results?.first?.pixelBuffer { personMask = CIImage(cvPixelBuffer: pb) } else { personMask = nil }
    poses = (pose.results ?? []).prefix(3).compactMap { o -> [String: [Double]]? in
      guard let pts = try? o.recognizedPoints(.all) else { return nil }
      var out: [String: [Double]] = [:]
      for (j, name) in Engine.joints {
        guard let p = pts[j], p.confidence > 0.3 else { continue }
        // Vision: 0–1 from bottom-left of the unmirrored picture; the app gets the mirrored picture from top-left
        out[name] = [((1 - Double(p.location.x)) * 1000).rounded() / 1000, ((1 - Double(p.location.y)) * 1000).rounded() / 1000]
      }
      return out.count >= 3 ? out : nil
    }
  }
  // The person painted out: the mask grown a little and feathered so no outline of them is left, filled with the room.
  func personHidden(_ img: CIImage) -> CIImage {
    guard let m = personMask, m.extent.width > 0 else { return img }
    let ext = img.extent
    let fit = m.transformed(by: CGAffineTransform(scaleX: ext.width / m.extent.width, y: ext.height / m.extent.height)).transformed(by: CGAffineTransform(translationX: ext.minX, y: ext.minY))
    let k = CIFilter.colorMatrix(); k.inputImage = fit.clampedToExtent()
    let b0 = CGFloat(personBoost)
    k.rVector = CIVector(x: b0, y: 0, z: 0, w: 0); k.gVector = CIVector(x: b0, y: 0, z: 0, w: 0); k.bVector = CIVector(x: b0, y: 0, z: 0, w: 0)
    // grown and blurred a long way (at a quarter size: about 60 and 45 px), so what is left is a vague smudge, not
    // their outline
    let q4 = CGAffineTransform(scaleX: 0.25, y: 0.25)
    let grow = CIFilter.morphologyMaximum(); grow.inputImage = k.outputImage?.transformed(by: q4); grow.radius = 15
    let soft = CIFilter.gaussianBlur(); soft.inputImage = grow.outputImage; soft.radius = 11
    let one = CIFilter.colorClamp(); one.inputImage = soft.outputImage?.transformed(by: q4.inverted())   // boosted above 1 a blend would overshoot
    one.minComponents = CIVector(x: 0, y: 0, z: 0, w: 1); one.maxComponents = CIVector(x: 1, y: 1, z: 1, w: 1)
    guard let mask = one.outputImage?.cropped(to: ext) else { return img }
    // Filled with the room around them, not a silhouette: the picture without the person, blurred, divided by the
    // blurred share of it that is not the person (normalised convolution), at an eighth of the size.
    let inv = CIFilter.colorInvert(); inv.inputImage = mask
    guard let keep = inv.outputImage?.cropped(to: ext) else { return img }
    let only = CIFilter.multiplyCompositing(); only.inputImage = keep; only.backgroundImage = img
    guard let room = only.outputImage?.cropped(to: ext) else { return img }
    // Coarse to fine (push-pull): each scale fills what it can reach, the coarsest reaches across any person, the
    // finer ones keep the room's detail near their edge.
    func level(_ k: CGFloat) -> (CIImage, CIImage)? {
      let down = CGAffineTransform(scaleX: k, y: k), up = down.inverted()
      func spread(_ i: CIImage) -> CIImage? {
        let g = CIFilter.gaussianBlur(); g.inputImage = i.transformed(by: down).clampedToExtent(); g.radius = 12
        return g.outputImage
      }
      guard let roomB = spread(room), let keepB0 = spread(keep) else { return nil }
      let fl = CIFilter.colorClamp(); fl.inputImage = keepB0
      fl.minComponents = CIVector(x: 0.002, y: 0.002, z: 0.002, w: 1); fl.maxComponents = CIVector(x: 1, y: 1, z: 1, w: 1)
      guard let keepB = fl.outputImage else { return nil }
      let div = CIFilter.divideBlendMode(); div.inputImage = keepB; div.backgroundImage = roomB
      // how sure this scale is: enough of the room inside its reach (x4, so a quarter of it counts as all)
      let w = CIFilter.colorMatrix(); w.inputImage = keepB0
      w.rVector = CIVector(x: 4, y: 0, z: 0, w: 0); w.gVector = CIVector(x: 4, y: 0, z: 0, w: 0); w.bVector = CIVector(x: 4, y: 0, z: 0, w: 0)
      w.aVector = CIVector(x: 0, y: 0, z: 0, w: 0); w.biasVector = CIVector(x: 0, y: 0, z: 0, w: 1)
      let wc = CIFilter.colorClamp(); wc.inputImage = w.outputImage
      wc.minComponents = CIVector(x: 0, y: 0, z: 0, w: 1); wc.maxComponents = CIVector(x: 1, y: 1, z: 1, w: 1)
      guard let ratio = div.outputImage, let weight = wc.outputImage else { return nil }
      return (ratio.transformed(by: up).cropped(to: ext), weight.transformed(by: up).cropped(to: ext))
    }
    guard var fill = level(1.0 / 64)?.0 else { return img }
    for k in [1.0 / 24, 1.0 / 8] as [CGFloat] {
      guard let (r, w) = level(k) else { continue }
      let bl = CIFilter.blendWithMask(); bl.inputImage = r; bl.backgroundImage = fill; bl.maskImage = w
      if let o = bl.outputImage?.cropped(to: ext) { fill = o }
    }
    let pos = CIFilter.colorClamp(); pos.inputImage = fill
    pos.minComponents = CIVector(x: 0, y: 0, z: 0, w: 1); pos.maxComponents = CIVector(x: 1, y: 1, z: 1, w: 1)
    fill = pos.outputImage?.cropped(to: ext) ?? fill
    let b = CIFilter.blendWithMask(); b.inputImage = fill; b.backgroundImage = img; b.maskImage = mask
    return b.outputImage?.cropped(to: ext) ?? img
  }
  func renderSetup(_ pb: CVPixelBuffer) {
    let t0 = CFAbsoluteTimeGetCurrent()
    frameW = CVPixelBufferGetWidth(pb); frameH = CVPixelBufferGetHeight(pb)
    var img = CIImage(cvPixelBuffer: pb)
    let scale = min(1.0, 1280.0 / Double(max(img.extent.width, img.extent.height)))
    if scale < 0.999 {
      let l = CIFilter.lanczosScaleTransform()
      l.inputImage = img; l.scale = Float(scale); l.aspectRatio = 1
      if let o = l.outputImage { img = o }
    }
    if hidePerson {
      setupCount += 1
      if setupCount % 2 == 1 || personMask == nil { findPerson(img) }
      img = personHidden(img)
    } else { poses = [] }
    img = img.transformed(by: CGAffineTransform(scaleX: -1, y: 1))
    img = img.transformed(by: CGAffineTransform(translationX: -img.extent.origin.x, y: -img.extent.origin.y))
    guard let data = encode(img, 0.8) else { return }
    outW = Int(img.extent.width.rounded()); outH = Int(img.extent.height.rounded())
    tRender = (CFAbsoluteTimeGetCurrent() - t0) * 1000
    if let s = sink { s(data) } else { send(0x4A, data) }
    frames += 1; fpsCount += 1
    let now = Date(), dt = now.timeIntervalSince(fpsAt)
    if dt >= 1 { fpsNow = Double(fpsCount) / dt; fpsCount = 0; fpsAt = now }
    let t = CFAbsoluteTimeGetCurrent()
    if !poseBusy && t - poseAt >= 0.045 { poseBusy = true; poseAt = t; detectPose(pb, deskOutline) }
  }
  // The hinge, fast: see lidTimer.
  func lidWatch(_ on: Bool) {
    if !on { lidTimer?.cancel(); lidTimer = nil; return }
    if lidTimer != nil { return }
    let t = DispatchSource.makeTimerSource(queue: DispatchQueue(label: "schemata.lid", qos: .userInteractive))
    var last = -2
    t.schedule(deadline: .now(), repeating: .milliseconds(16), leeway: .milliseconds(2))
    t.setEventHandler { [weak self] in
      let a = Lid.shared.angle ?? -1
      if a == last { return }
      last = a
      self?.queue.async { self?.lidAngle = a; self?.lidAt = Date() }
      if a >= 0 { status(["type": "lid", "lid": a]) }
    }
    t.resume(); lidTimer = t
  }
  // The person in the set-up picture, as body points: 0-1 of the mirrored picture (as the start screen would show
  // it), origin top-left, only the ones Vision is fairly sure of. The nearest person (widest shoulders) when several.
  static let poseJoints: [(String, VNHumanBodyPoseObservation.JointName)] = [
    ("nose", .nose), ("leye", .leftEye), ("reye", .rightEye), ("lear", .leftEar), ("rear", .rightEar), ("neck", .neck),
    ("lsh", .leftShoulder), ("rsh", .rightShoulder), ("lel", .leftElbow), ("rel", .rightElbow), ("lwr", .leftWrist), ("rwr", .rightWrist)]
  // One look at the set-up picture, about 13 times a second: the person's body points, and a page on the desk.
  // The page is looked for only inside the part of the desk the camera's desk picture covers (`outline`, mirrored,
  // top-left), as a document Vision is fairly sure of; its corners go out in the same mirrored, top-left terms.
  func detectPose(_ pb: CVPixelBuffer, _ outline: [[Double]]?) {
    poseQueue.async {
      var msg: [String: Any] = ["type": "seen"]
      defer { status(msg); self.queue.async { self.poseBusy = false } }
      let req = VNDetectHumanBodyPoseRequest()
      var reqs: [VNRequest] = [req]
      let doc = VNDetectDocumentSegmentationRequest()
      var roi = CGRect(x: 0, y: 0, width: 1, height: 1)
      if let o = outline, o.count == 4 {   // its bounding box, a little larger, in Vision's terms (unmirrored, origin bottom-left)
        let xs = o.map { 1 - $0[0] }, ys = o.map { 1 - $0[1] }
        roi = CGRect(x: xs.min()!, y: ys.min()!, width: xs.max()! - xs.min()!, height: ys.max()! - ys.min()!)
          .insetBy(dx: -0.03, dy: -0.03).intersection(CGRect(x: 0, y: 0, width: 1, height: 1))
        if roi.width > 0.05 && roi.height > 0.05 { doc.regionOfInterest = roi; reqs.append(doc) }
      }
      let h = VNImageRequestHandler(cvPixelBuffer: pb, orientation: .up, options: [:])
      do { try h.perform(reqs) } catch { log("seen: \(error.localizedDescription)"); return }
      var best: [String: [Double]] = [:], bestW = -1.0
      for ob in req.results ?? [] {
        var pts: [String: [Double]] = [:]
        for (k, j) in Engine.poseJoints {
          guard let p = try? ob.recognizedPoint(j), p.confidence >= 0.3 else { continue }
          pts[k] = [((1 - Double(p.location.x)) * 1000).rounded() / 1000, ((1 - Double(p.location.y)) * 1000).rounded() / 1000]
        }
        guard let l = pts["lsh"], let r = pts["rsh"] else { continue }
        let w = hypot(l[0] - r[0], l[1] - r[1])
        if w > bestW { bestW = w; best = pts }
      }
      if bestW > 0 { msg["pts"] = best }
      if reqs.count > 1, let d = doc.results?.first, d.confidence >= 0.5 {
        func full(_ p: CGPoint) -> [Double] {   // the region's terms -> the whole mirrored picture, origin top-left
          let x = roi.minX + p.x * roi.width, y = roi.minY + p.y * roi.height
          return [((1 - Double(x)) * 1000).rounded() / 1000, ((1 - Double(y)) * 1000).rounded() / 1000]
        }
        msg["page"] = [d.topLeft, d.topRight, d.bottomRight, d.bottomLeft].map(full)
        msg["pageConf"] = (Double(d.confidence) * 100).rounded() / 100
      }
    }
  }

  // Where the desk picture's four corners fall in the mirrored set-up picture (0–1, origin top-left), in the order
  // near-left, near-right, far-right, far-left as seen on screen. This is the white outline in Apple's set-up screen.
  var deskOutline: [[Double]]? {
    let m = deskMatrix
    guard m.count == 9 else { return nil }
    var pts: [[Double]] = []
    for (u, v) in [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)] {
      let w = m[6] * u + m[7] * v + m[8]
      if abs(w) < 1e-6 { return nil }
      let x = 1 - (m[0] * u + m[1] * v + m[2]) / w, y = (m[3] * u + m[4] * v + m[5]) / w
      pts.append([(x * 10000).rounded() / 10000, (y * 10000).rounded() / 10000])
    }
    return pts
  }

  func captureOutput(_ output: AVCaptureOutput, didOutput sb: CMSampleBuffer, from connection: AVCaptureConnection) {
    guard let pb = CMSampleBufferGetImageBuffer(sb) else { return }
    let arrived = Date()
    // Frames beyond `fps` are not shown, but with live stacking they still go into the mean (flattened, no encode):
    // twice the frames a second, so the still page clears up in half the time.
    let show = arrived.timeIntervalSince(lastFrameAt) >= 0.9 / (setupView ? 30.0 : fps)   // the start screen is a live mirror: every frame the camera has (30 a second)
    if !show && !(liveStack && stackExtra && !setupView) { return }
    if show { lastFrameAt = arrived }
    if deskCam {
      let kind = deskFrame(sb, arrived)
      if kind != 1 {
        if kind == 2 && show { renderSetup(pb) }
        if arrived.timeIntervalSince(lastStatus) >= (kind == 2 && hidePerson ? 0.066 : 0.2) { lastStatus = arrived; sendStatus() }
        return
      }
    }
    if !show { stackOnly(pb); return }
    frames += 1
    let w = CVPixelBufferGetWidth(pb), h = CVPixelBufferGetHeight(pb)
    if frameW != w || frameH != h { frameW = w; frameH = h }
    if frames % max(1, detectEvery) == 0 { detect(pb) }
    render(pb)
    fpsCount += 1
    let now = Date()
    let dt = now.timeIntervalSince(fpsAt)
    if dt >= 1 { fpsNow = Double(fpsCount) / dt; fpsCount = 0; fpsAt = now }
    if now.timeIntervalSince(lastStatus) >= 0.2 { lastStatus = now; sendStatus() }
  }

  // The page's four corners: document segmentation first, a plain rectangle search as the fallback.
  func detect(_ pb: CVPixelBuffer) {
    let t0 = CFAbsoluteTimeGetCurrent()
    let handler = VNImageRequestHandler(cvPixelBuffer: pb, orientation: .up, options: [:])
    var found: VNRectangleObservation? = nil
    let doc = VNDetectDocumentSegmentationRequest()
    if (try? handler.perform([doc])) != nil, let o = doc.results?.first, Double(o.confidence) >= minConf { found = o }
    if found == nil {
      let rect = VNDetectRectanglesRequest()
      rect.maximumObservations = 1; rect.minimumConfidence = 0.6; rect.minimumSize = 0.15
      rect.minimumAspectRatio = 0.35; rect.maximumAspectRatio = 1.0; rect.quadratureTolerance = 25
      if (try? handler.perform([rect])) != nil, let o = rect.results?.first { found = o }
    }
    tDetect = (CFAbsoluteTimeGetCurrent() - t0) * 1000
    let W = CGFloat(frameW), H = CGFloat(frameH)
    var q: Quad? = nil
    if let o = found {
      let c = Quad(tl: CGPoint(x: o.topLeft.x * W, y: o.topLeft.y * H), tr: CGPoint(x: o.topRight.x * W, y: o.topRight.y * H),
                   bl: CGPoint(x: o.bottomLeft.x * W, y: o.bottomLeft.y * H), br: CGPoint(x: o.bottomRight.x * W, y: o.bottomRight.y * H))
      if c.area >= W * H * CGFloat(minArea / 100) { q = c }   // smaller is a sticky note or a phone, not the page
    }
    track.observe(q, conf: found.map { Double($0.confidence) } ?? 0, now: Date())
  }

  // Flatten the page to the lock's fixed size (or pass the whole frame when there is none), sharpen, encode, send.
  // the stack: only frames that line up (the page still, or covered in part, or no page and the fixed camera)
  var stackMode: StackMode { track.target == nil ? .add : (track.state == "locked" || track.state == "covered") ? .add : track.state == "holding" ? .pause : .reset }
  // The frame as it is shown and stacked: the page flattened to the lock's size (or the whole frame at most maxSide),
  // origin at zero, cleaned when Clean paper is on.
  func prepared(_ pb: CVPixelBuffer, _ q: Quad?) -> CIImage {
    var img = CIImage(cvPixelBuffer: pb)
    var ext = img.extent
    var done = false
    if warp, let q = q, track.lockSize.width > 0, let r = flatten(img, q, track.lockSize) { img = r; ext = img.extent; done = true }
    if !done {
      let scale = min(1.0, Double(track.maxSide) / Double(max(ext.width, ext.height)))
      if scale < 0.999 {
        let l = CIFilter.lanczosScaleTransform()
        l.inputImage = img; l.scale = Float(scale); l.aspectRatio = 1
        if let o = l.outputImage { img = o; ext = img.extent }
      }
    }
    img = img.transformed(by: CGAffineTransform(translationX: -ext.origin.x, y: -ext.origin.y))
    if clean { img = cleaned(img) }
    return img
  }
  func render(_ pb: CVPixelBuffer) {
    let t0 = CFAbsoluteTimeGetCurrent()
    let img = prepared(pb, track.step())   // a step every shown frame, flattened or not, so the outline on the setup page follows a sliding sheet
    let ext = img.extent
    let mode = stackMode
    let t1 = CFAbsoluteTimeGetCurrent()
    let due = stack.push(img, mode, lockId: track.lockId)
    tStack = (CFAbsoluteTimeGetCurrent() - t1) * 1000
    var shown = sharpened(img)
    liveStacked = 0
    if liveStack, stack.n >= liveMin, let mask = stack.lastMask, let avg = stack.average {
      let b = CIFilter.blendWithMask(); b.inputImage = img; b.backgroundImage = avg; b.maskImage = mask
      if let o = b.outputImage?.cropped(to: ext) { shown = sharpened(o, stillSharpen, stillRadius); liveStacked = stack.n }
    }
    guard let data = encode(shown, quality) else { return }
    outW = Int(ext.width.rounded()); outH = Int(ext.height.rounded())
    tRender = (CFAbsoluteTimeGetCurrent() - t0) * 1000
    if let s = sink { s(data) } else { send(0x4A, data) }
    if due { sendStill() }
  }
  var liveStacked = 0   // frames in the mean the last live frame showed (0: it showed the raw frame)
  var stackExtra = true, extraFrames = 0
  // A frame between shown ones: prepared with the corners as they are (no easing step, no page search) and put in
  // the mean while frames line up; nothing is encoded or sent unless a still falls due.
  func stackOnly(_ pb: CVPixelBuffer) {
    guard stackMode == .add, stack.n > 0 else { return }   // only into a mean the shown frames have started
    extraFrames += 1
    if stack.push(prepared(pb, track.cur), .add, lockId: track.lockId) { sendStill() }
  }
  // The paper's brightness is found at a quarter size: a maximum filter wipes out the ink (thinner than ~16 px), a blur
  // smooths what is left; the picture divided by it is white paper, and a gamma deepens what is not paper.
  func cleaned(_ img: CIImage) -> CIImage {
    let ext = img.extent, k: CGFloat = 0.25
    let small = img.transformed(by: CGAffineTransform(scaleX: k, y: k))
    let mx = CIFilter.morphologyMaximum(); mx.inputImage = small.clampedToExtent(); mx.radius = 4
    let bl = CIFilter.gaussianBlur(); bl.inputImage = mx.outputImage; bl.radius = 6
    guard let bgSmall = bl.outputImage else { return img }
    // where it is dark anyway (the desk past the page, a deep shadow) dividing by almost nothing would blow the noise up
    // into bright speckle: brighten at most 4 times
    let floor = CIFilter.colorClamp(); floor.inputImage = bgSmall
    floor.minComponents = CIVector(x: 0.25, y: 0.25, z: 0.25, w: 0); floor.maxComponents = CIVector(x: 1, y: 1, z: 1, w: 1)
    guard let bgFloor = floor.outputImage else { return img }
    let bg = bgFloor.transformed(by: CGAffineTransform(scaleX: 1 / k, y: 1 / k)).cropped(to: ext)
    let div = CIFilter.divideBlendMode(); div.inputImage = bg; div.backgroundImage = img
    guard let flat = div.outputImage?.cropped(to: ext) else { return img }
    let g = CIFilter.gammaAdjust(); g.inputImage = flat; g.power = Float(cleanInk)
    return g.outputImage?.cropped(to: ext) ?? flat
  }
  func sharpened(_ img: CIImage, _ amount: Double? = nil, _ radius: Double? = nil) -> CIImage {
    let amount = amount ?? sharpen, radius = radius ?? sharpRadius
    guard amount > 0.01 else { return img }
    let u = CIFilter.unsharpMask()
    u.inputImage = img; u.radius = Float(radius); u.intensity = Float(amount)
    return u.outputImage?.cropped(to: img.extent) ?? img
  }
  func encode(_ img: CIImage, _ q: Double) -> Data? {
    ci.jpegRepresentation(of: img, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!, options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: q])
  }
  // The stacked still: a 2-byte big-endian header length, a JSON header, then the JPEG.
  func sendStill() {
    guard let avg = stack.average, let jpeg = encode(sharpened(avg, stillSharpen, stillRadius), stillQuality) else { return }
    stack.seq += 1; stack.sentAt = stack.n
    let header: [String: Any] = ["type": "still", "n": stack.n, "seq": stack.seq, "stackId": stack.stackId, "w": Int(stack.size.width), "h": Int(stack.size.height), "lock": track.state]
    guard let hd = try? JSONSerialization.data(withJSONObject: header) else { return }
    var payload = Data(capacity: jpeg.count + hd.count + 2)
    var len = UInt16(hd.count).bigEndian
    withUnsafeBytes(of: &len) { payload.append(contentsOf: $0) }
    payload.append(hd); payload.append(jpeg)
    if let s = stillSink { s(payload) } else { send(0x4B, payload) }
  }
  var stillSink: ((Data) -> Void)? = nil

  func sendStatus() {
    var obj: [String: Any] = ["type": "status", "w": frameW, "h": frameH, "warp": warp, "fps": (fpsNow * 10).rounded() / 10,
                              "detectMs": (tDetect * 10).rounded() / 10, "renderMs": (tRender * 10).rounded() / 10, "stackMs": (tStack * 10).rounded() / 10, "out": [outW, outH], "frames": frames, "liveStacked": liveStacked, "extraFrames": extraFrames]
    for (k, v) in track.status(CGFloat(frameW), CGFloat(frameH)) { obj[k] = v }
    for (k, v) in stack.status() { obj[k] = v }
    if deskCam {
      obj["desk"] = ["out": deskOut, "valid": deskValid, "starts": deskStarts, "view": setupView ? "setup" : "desk"]
      if setupView, let o = deskOutline { obj["outline"] = o }
    }
    if setupView && hidePerson { obj["poses"] = poses }
    let now = Date()
    if lidTimer == nil, now.timeIntervalSince(lidAt) >= 0.5 { lidAt = now; lidAngle = Lid.shared.angle ?? -1 }   // else the timer keeps it
    if lidAngle >= 0 { obj["lid"] = lidAngle }
    status(obj)
  }

  func handle(_ line: String) {
    guard let d = line.data(using: .utf8), let o = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any], let cmd = o["cmd"] as? String else { return }
    queue.async {
      switch cmd {
      case "quit":
        if self.deskCam, self.setupView, let d = self.device { DeskCam.setMode(d, 2) }   // as Apple's app does: leave the camera on the desk
        self.session.stopRunning(); exit(0)
      case "view":   // "setup": the camera's set-up picture, for the start screen; "desk": Start Desk View
        let want = (o["v"] as? String) == "setup"
        if self.deskCam, want != self.setupView, let d = self.device {
          self.setupView = want; self.deskOut = 0
          self.track.unlock(); self.stack.reset()
          DeskCam.setMode(d, want ? 1 : 2)
          self.lidWatch(want)
          self.viewAsked = Date(); self.deskAsked = Date()
          if !want { self.deskStarts += 1; log("Desk View started: asked for from the start screen") }
        }
        self.sendStatus()
      case "reset": self.track.unlock(); self.stack.reset()
      case "corners":   // the page's corners as the user placed them: 0–1 of the frame, origin top-left; tl, tr, br, bl
        guard let c = o["corners"] as? [[Double]], c.count == 4, c.allSatisfy({ $0.count == 2 }), self.frameW > 0 else { break }
        let W = CGFloat(self.frameW), H = CGFloat(self.frameH)
        func pt(_ p: [Double]) -> CGPoint { CGPoint(x: CGFloat(max(0, min(1, p[0]))) * W, y: (1 - CGFloat(max(0, min(1, p[1])))) * H) }
        let q = Quad(tl: pt(c[0]), tr: pt(c[1]), bl: pt(c[3]), br: pt(c[2]))
        if q.area > W * H * 0.01 { self.track.setManual(q, Date()); self.stack.reset(); self.sendStatus() }
      case "still": if self.stack.n >= 2 { self.sendStill() }
      case "set":
        if let v = o["sharpen"] as? Double { self.sharpen = max(0, min(2, v)) }
        if let v = o["radius"] as? Double { self.sharpRadius = max(0.3, min(6, v)) }
        if let v = o["quality"] as? Double { self.quality = max(0.5, min(0.98, v)) }
        if let v = o["stillSharpen"] as? Double { self.stillSharpen = max(0, min(2, v)) }
        if let v = o["stillRadius"] as? Double { self.stillRadius = max(0.3, min(6, v)) }
        if let v = o["liveStack"] as? Bool { self.liveStack = v } else if let v = o["liveStack"] as? Double { self.liveStack = v != 0 }
        if let v = o["stackExtra"] as? Bool { self.stackExtra = v } else if let v = o["stackExtra"] as? Double { self.stackExtra = v != 0 }
        if let v = o["hidePerson"] as? Bool { self.hidePerson = v } else if let v = o["hidePerson"] as? Double { self.hidePerson = v != 0 }
        if let v = o["clean"] as? Bool { self.clean = v } else if let v = o["clean"] as? Double { self.clean = v != 0 }
        if let v = o["cleanInk"] as? Double { self.cleanInk = max(1, min(3, v)) }
        if let v = o["stillQuality"] as? Double { self.stillQuality = max(0.5, min(0.99, v)) }
        if let v = o["maxSide"] as? Double { self.track.maxSide = Int(max(640, min(2576, v))); if let t = self.track.target { self.track.lockSize = self.track.sized(t) } }
        if let v = o["detectEvery"] as? Double { self.detectEvery = Int(max(1, min(30, v))) }
        if let v = o["minConf"] as? Double { self.minConf = max(0, min(1, v)) }
        if let v = o["minArea"] as? Double { self.minArea = max(1, min(60, v)) }
        if let v = o["deadZone"] as? Double { self.track.deadZone = max(0, min(200, v)) }
        if let v = o["smoothing"] as? Double { self.track.smoothing = max(0, min(0.95, v)) }
        if let v = o["holdSeconds"] as? Double { self.track.holdSeconds = max(0, min(60, v)) }
        if let v = o["jumpConfirm"] as? Double { self.track.jumpConfirm = Int(max(1, min(60, v))) }
        if let v = o["fps"] as? Double { self.fps = max(2, min(30, v)) }
        if let v = o["stackMax"] as? Double { self.stack.stackMax = Int(max(1, min(60, v))) }
        if let v = o["stackMin"] as? Double { self.stack.stackMin = Int(max(2, min(30, v))) }
        if let v = o["motion"] as? Double { self.stack.threshold = max(0.02, min(0.3, v)) }
        if let v = o["warp"] as? Bool { self.warp = v } else if let v = o["warp"] as? Double { self.warp = v != 0 }
        self.sendStatus()
      default: break
      }
    }
  }
}

// ---- the Desk View camera's own controls
// "Start Desk View" in Apple's Desk View app is a setting of the camera itself, which AVFoundation has but does not
// list: deskViewCameraMode, 1 = set up (everything the camera sees, the person in front of it included), 2 = the
// desk, flattened. It belongs to the camera, not to an app: every app reading the Desk View camera gets the picture
// it selects (which is why Apple's app puts it back to 2 when it quits), and every frame says which picture it is.
// So this helper starts Desk View itself: no Desk View app, no clicking, no extra permission. The zoom in Apple's
// app is different: it magnifies the picture inside Apple's own window. The camera has a deskViewCameraZoomFactor
// too, but changing it leaves the frames exactly as they were (measured with `dvprobe --only zoomab`), so the frames
// here are always the whole desk area, the same as Apple's zoom all the way out. Everything is read and set by
// name, so a macOS without these reports them as missing instead of failing.
enum DeskCam {
  static func responds(_ d: AVCaptureDevice, _ s: String) -> Bool { d.responds(to: NSSelectorFromString(s)) }
  static func mode(_ d: AVCaptureDevice) -> Int? {
    responds(d, "deskViewCameraMode") ? (d.value(forKey: "deskViewCameraMode") as? NSNumber)?.intValue : nil
  }
  static func modeSupported(_ d: AVCaptureDevice, _ m: Int) -> Bool {
    let sel = NSSelectorFromString("isDeskViewCameraModeSupported:")
    guard d.responds(to: sel), responds(d, "setDeskViewCameraMode:"), let meth = class_getInstanceMethod(type(of: d), sel) else { return false }
    typealias Fn = @convention(c) (AnyObject, Selector, Int) -> Bool
    return unsafeBitCast(method_getImplementation(meth), to: Fn.self)(d, sel, m)
  }
  @discardableResult static func setMode(_ d: AVCaptureDevice, _ m: Int) -> Bool {
    guard modeSupported(d, m) else { return false }
    d.setValue(NSNumber(value: m), forKey: "deskViewCameraMode")
    return true
  }
  static func zoomSupported(_ d: AVCaptureDevice) -> Bool {
    responds(d, "isDeskViewCameraZoomFactorSupported") && responds(d, "setDeskViewCameraZoomFactor:") && responds(d, "deskViewCameraZoomFactor")
      && ((d.value(forKey: "isDeskViewCameraZoomFactorSupported") as? NSNumber)?.boolValue ?? false)
  }
  static func zoom(_ d: AVCaptureDevice) -> Double? {
    responds(d, "deskViewCameraZoomFactor") ? (d.value(forKey: "deskViewCameraZoomFactor") as? NSNumber)?.doubleValue : nil
  }
  @discardableResult static func setZoom(_ d: AVCaptureDevice, _ z: Double) -> Bool {
    guard zoomSupported(d) else { return false }
    do { try d.lockForConfiguration() } catch { return false }
    d.setValue(NSNumber(value: min(2.0, max(1.0, z))), forKey: "deskViewCameraZoomFactor")
    d.unlockForConfiguration()
    return true
  }
  // With this on, every frame carries what the camera knows about its own picture (see `frameInfo`).
  @discardableResult static func wantFrameInfo(_ d: AVCaptureDevice) -> Bool {
    guard responds(d, "setTransportLayerAttachmentsDeliveryEnabled:") else { return false }
    d.setValue(NSNumber(value: true), forKey: "transportLayerAttachmentsDeliveryEnabled")
    return true
  }
  // OutputType: which picture this frame is (1 = set up, 2 = the desk); TransformIsValid: the camera can place the
  // desk; AutoZoomValue: the zoom Apple's "Auto Zoom" would pick; TransformMatrix: where the desk is in the set-up picture.
  static func frameInfo(_ sb: CMSampleBuffer) -> [String: Any] {
    var m: [String: Any] = [:]
    for k in ["OutputType", "TransformIsValid", "IsFrontFacingCamera", "AutoZoomValue", "TransformMatrix"] {
      guard let v = CMGetAttachment(sb, key: k as CFString, attachmentModeOut: nil) else { continue }
      if let n = v as? NSNumber { m[k] = n } else if let a = v as? [NSNumber] { m[k] = a } else { m[k] = String(describing: v) }
    }
    return m
  }
}

// ---- the display's hinge angle (degrees; about 90 is upright), on Macs that have the sensor. No permission involved.
final class Lid {
  static let shared = Lid()
  private var mgr: IOHIDManager? = nil
  private var dev: IOHIDDevice? = nil
  init() {
    let m = IOHIDManagerCreate(kCFAllocatorDefault, IOOptionBits(kIOHIDOptionsTypeNone))
    IOHIDManagerSetDeviceMatching(m, ["VendorID": 0x05AC, "ProductID": 0x8104, "UsagePage": 0x0020, "Usage": 0x008A] as CFDictionary)
    IOHIDManagerOpen(m, IOOptionBits(kIOHIDOptionsTypeNone))
    mgr = m
    for d in (IOHIDManagerCopyDevices(m) as? Set<IOHIDDevice>) ?? [] {
      if IOHIDDeviceOpen(d, IOOptionBits(kIOHIDOptionsTypeNone)) == kIOReturnSuccess, Lid.read(d) != nil { dev = d; break }
      IOHIDDeviceClose(d, IOOptionBits(kIOHIDOptionsTypeNone))
    }
  }
  private static func read(_ d: IOHIDDevice) -> Int? {
    var report = [UInt8](repeating: 0, count: 8)
    var len = report.count
    guard IOHIDDeviceGetReport(d, kIOHIDReportTypeFeature, 1, &report, &len) == kIOReturnSuccess, len >= 3 else { return nil }
    let a = Int(report[2]) << 8 | Int(report[1])
    return a <= 360 ? a : nil
  }
  var angle: Int? { dev.flatMap { Lid.read($0) } }
}

// `dvprobe`: a measured test of those controls. It runs the Desk View camera, sets the zoom and the mode in turn and
// reports, in numbers only (no picture leaves the process), how the frames changed: the mean difference from the
// first frame, and the magnification and anchor that best map the widest picture onto each other one. A second copy
// of the helper (`dvprobe --watch`) reads the same camera meanwhile and reports the same differences, which shows
// whether a setting made in one process changes the picture every other process gets.
final class ProbeSampler: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
  static let tw = 160, th = 120
  let session = AVCaptureSession()
  let queue = DispatchQueue(label: "schemata.probe")
  let lock = NSLock()
  var thumb: [Float] = []   // the latest frame as grey, tw × th, 0–255
  var count = 0, w = 0, h = 0
  var lastAt = 0.0
  func start(_ d: AVCaptureDevice) throws {
    session.beginConfiguration()
    let input = try AVCaptureDeviceInput(device: d)
    guard session.canAddInput(input) else { throw NSError(domain: "deskview", code: 1, userInfo: [NSLocalizedDescriptionKey: "The camera input could not be added."]) }
    session.addInput(input)
    let out = AVCaptureVideoDataOutput()
    out.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
    out.alwaysDiscardsLateVideoFrames = true
    out.setSampleBufferDelegate(self, queue: queue)
    guard session.canAddOutput(out) else { throw NSError(domain: "deskview", code: 2, userInfo: [NSLocalizedDescriptionKey: "The video output could not be added."]) }
    session.addOutput(out)
    if wantInfo { infoAsked = DeskCam.wantFrameInfo(d) }
    session.commitConfiguration()
    session.startRunning()
  }
  var wantInfo = true, infoAsked = false
  var info: [String: Any] = [:]
  func captureOutput(_ output: AVCaptureOutput, didOutput sb: CMSampleBuffer, from connection: AVCaptureConnection) {
    let now = Date().timeIntervalSince1970
    if now - lastAt < 0.12 { return }
    guard let pb = CMSampleBufferGetImageBuffer(sb) else { return }
    lastAt = now
    let fi = DeskCam.frameInfo(sb)
    lock.lock(); info = fi; lock.unlock()
    CVPixelBufferLockBaseAddress(pb, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(pb, .readOnly) }
    // whatever layout the camera hands over: BGRA, a luma plane (420v / 420f), or packed 4:2:2
    let fmt = CVPixelBufferGetPixelFormatType(pb), planar = CVPixelBufferIsPlanar(pb)
    guard let base = planar ? CVPixelBufferGetBaseAddressOfPlane(pb, 0) : CVPixelBufferGetBaseAddress(pb) else { return }
    let W = planar ? CVPixelBufferGetWidthOfPlane(pb, 0) : CVPixelBufferGetWidth(pb), H = planar ? CVPixelBufferGetHeightOfPlane(pb, 0) : CVPixelBufferGetHeight(pb)
    let bpr = planar ? CVPixelBufferGetBytesPerRowOfPlane(pb, 0) : CVPixelBufferGetBytesPerRow(pb)
    let kind = planar ? 1 : (fmt == kCVPixelFormatType_32BGRA || fmt == kCVPixelFormatType_32ARGB ? 0 : (fmt == kCVPixelFormatType_422YpCbCr8 ? 2 : (fmt == kCVPixelFormatType_422YpCbCr8_yuvs ? 3 : -1)))
    let p = base.assumingMemoryBound(to: UInt8.self)
    let tw = ProbeSampler.tw, th = ProbeSampler.th
    var t = [Float](repeating: 0, count: tw * th)
    if kind >= 0 && bpr > 0 {
      for ty in 0..<th {
        let y0 = ty * H / th, y1 = max(y0 + 1, (ty + 1) * H / th)
        for tx in 0..<tw {
          let x0 = tx * W / tw, x1 = max(x0 + 1, (tx + 1) * W / tw)
          var sum = 0, n = 0, y = y0
          while y < y1 {
            var x = x0
            while x < x1 {
              switch kind {
              case 0: let o = y * bpr + x * 4; sum += Int(p[o]) + 2 * Int(p[o + 1]) + Int(p[o + 2]); n += 4
              case 1: sum += Int(p[y * bpr + x]); n += 1
              case 2: sum += Int(p[y * bpr + x * 2 + 1]); n += 1
              default: sum += Int(p[y * bpr + x * 2]); n += 1
              }
              x += 3
            }
            y += 3
          }
          t[ty * tw + tx] = Float(sum) / Float(max(1, n))
        }
      }
    }
    lock.lock(); thumb = t; count += 1; w = W; h = H; format = fmt; rowBytes = bpr; layout = kind; lock.unlock()
  }
  var format: OSType = 0, rowBytes = 0, layout = -1
  func snap() -> (t: [Float], n: Int, w: Int, h: Int) { lock.lock(); defer { lock.unlock() }; return (thumb, count, w, h) }
  func lastInfo() -> [String: Any] { lock.lock(); defer { lock.unlock() }; return info }
  // the frame as a few numbers: the mean grey of each cell of an 8 × 6 grid (enough to tell black from dim from lit)
  static func grid(_ t: [Float]) -> [Int] {
    guard t.count == tw * th else { return [] }
    var g: [Int] = []
    for gy in 0..<6 { for gx in 0..<8 {
      var s: Float = 0
      for y in (gy * th / 6)..<((gy + 1) * th / 6) { for x in (gx * tw / 8)..<((gx + 1) * tw / 8) { s += t[y * tw + x] } }
      g.append(Int((s / Float((th / 6) * (tw / 8))).rounded()))
    } }
    return g
  }
  var fourcc: String {
    lock.lock(); defer { lock.unlock() }
    let f = format
    return String(bytes: [UInt8((f >> 24) & 255), UInt8((f >> 16) & 255), UInt8((f >> 8) & 255), UInt8(f & 255)], encoding: .ascii) ?? String(f)
  }
}
func probeMean(_ a: [Float]) -> Double { a.isEmpty ? 0 : Double(a.reduce(0, +)) / Double(a.count) }
func probeMAD(_ a: [Float], _ b: [Float]) -> Double {
  guard a.count == b.count, !a.isEmpty else { return -1 }
  var s: Float = 0
  for i in 0..<a.count { s += abs(a[i] - b[i]) }
  return Double(s) / Double(a.count)
}
func probeNCC(_ a: [Float], _ b: [Float]) -> Double {
  guard a.count == b.count, !a.isEmpty else { return 0 }
  let ma = Float(probeMean(a)), mb = Float(probeMean(b))
  var sab: Float = 0, saa: Float = 0, sbb: Float = 0
  for i in 0..<a.count { let x = a[i] - ma, y = b[i] - mb; sab += x * y; saa += x * x; sbb += y * y }
  let den = (saa * sbb).squareRoot()
  return den > 0 ? Double(sab / den) : 0
}
// The 1/s window of `a` anchored at (ax, ay) (0 = left / top edge shared, 1 = right / bottom edge shared), resampled to the full size.
func probeCrop(_ a: [Float], _ s: Double, _ ax: Double, _ ay: Double) -> [Float] {
  let tw = ProbeSampler.tw, th = ProbeSampler.th
  let w = Double(tw) / s, h = Double(th) / s, x0 = ax * (Double(tw) - w), y0 = ay * (Double(th) - h)
  var o = [Float](repeating: 0, count: tw * th)
  for y in 0..<th {
    let fy = min(Double(th - 1), max(0, y0 + (Double(y) + 0.5) * h / Double(th) - 0.5)), iy = Int(fy), ty = Float(fy - Double(iy)), iy1 = min(th - 1, iy + 1)
    for x in 0..<tw {
      let fx = min(Double(tw - 1), max(0, x0 + (Double(x) + 0.5) * w / Double(tw) - 0.5)), ix = Int(fx), tx = Float(fx - Double(ix)), ix1 = min(tw - 1, ix + 1)
      let top = a[iy * tw + ix] * (1 - tx) + a[iy * tw + ix1] * tx, bot = a[iy1 * tw + ix] * (1 - tx) + a[iy1 * tw + ix1] * tx
      o[y * tw + x] = top * (1 - ty) + bot * ty
    }
  }
  return o
}
// Which magnification and anchor turn the wide picture into the tight one (best correlation), and how well.
func probeFit(_ wide: [Float], _ tight: [Float]) -> [String: Any] {
  guard wide.count == tight.count, !wide.isEmpty else { return ["ok": false] }
  var best = (s: 1.0, ax: 0.5, ay: 0.5, c: -2.0)
  var s = 1.0
  while s <= 2.6001 {
    var ay = 0.0
    while ay <= 1.0001 {
      var ax = 0.0
      while ax <= 1.0001 {
        let c = probeNCC(probeCrop(wide, s, ax, ay), tight)
        if c > best.c { best = (s, ax, ay, c) }
        ax += 0.1
        if s == 1.0 { break }   // at 1× the anchor does not matter
      }
      ay += 0.1
      if s == 1.0 { break }
    }
    s += 0.05
  }
  let r = { (v: Double) in (v * 1000).rounded() / 1000 }
  return ["ok": true, "s": r(best.s), "ax": r(best.ax), "ay": r(best.ay), "ncc": r(best.c), "ncc1": r(probeNCC(wide, tight))]
}
func dvProbe(_ args: [String]) -> Int32 {
  plainStatus = true
  guard let dev = pickDevice(nil), dev.deviceType == .deskViewCamera else { printJSON(["type": "dvprobe", "error": "no Desk View camera"]); return 4 }
  guard AVCaptureDevice.authorizationStatus(for: .video) == .authorized else { printJSON(["type": "dvprobe", "error": "camera not allowed", "status": AVCaptureDevice.authorizationStatus(for: .video).rawValue]); return 3 }
  let sampler = ProbeSampler()
  sampler.wantInfo = !args.contains("--noinfo")
  let now = { Date().timeIntervalSince1970 }
  let r3 = { (v: Double) in (v * 1000).rounded() / 1000 }
  func vals() -> [String: Any] { ["mode": DeskCam.mode(dev) ?? -1, "zoom": DeskCam.zoom(dev) ?? -1] }
  // --watch SECONDS: read the camera, change nothing, one line per sample
  if let i = args.firstIndex(of: "--watch") {
    let secs = i + 1 < args.count ? (Double(args[i + 1]) ?? 30) : 30
    do { try sampler.start(dev) } catch { printJSON(["type": "watch", "error": error.localizedDescription]); return 5 }
    let end = now() + secs
    var first: [Float] = []
    var lastN = 0
    while now() < end {
      Thread.sleep(forTimeInterval: 0.2)
      let s = sampler.snap()
      if s.t.isEmpty || s.n == lastN { continue }
      lastN = s.n
      if first.isEmpty && s.n >= 8 { first = s.t }
      if first.isEmpty { continue }
      var o: [String: Any] = ["t": r3(now()), "d": r3(probeMAD(first, s.t)), "mean": r3(probeMean(s.t)), "out": sampler.lastInfo()["OutputType"] ?? -1]
      for (k, v) in vals() { o[k] = v }
      printJSON(o)
    }
    sampler.session.stopRunning()
    return 0
  }
  let startMode = DeskCam.mode(dev), startZoom = DeskCam.zoom(dev)
  var out: [String: Any] = ["type": "dvprobe", "device": dev.localizedName,
                            "start": ["mode": startMode ?? -1, "zoom": startZoom ?? -1, "zoomSupported": DeskCam.zoomSupported(dev),
                                      "mode1": DeskCam.modeSupported(dev, 1), "mode2": DeskCam.modeSupported(dev, 2), "mode0": DeskCam.modeSupported(dev, 0)]]
  // put things back however this ends (the app's timeout sends SIGTERM)
  let restore = {
    if let z = startZoom, DeskCam.zoomSupported(dev) { DeskCam.setZoom(dev, z) }
    if DeskCam.mode(dev) != 2 { DeskCam.setMode(dev, 2) }
  }
  signal(SIGTERM, SIG_IGN); signal(SIGINT, SIG_IGN)
  var sources: [DispatchSourceSignal] = []
  for sig in [SIGTERM, SIGINT] {
    let src = DispatchSource.makeSignalSource(signal: sig, queue: .global())
    src.setEventHandler { restore(); exit(9) }
    src.resume(); sources.append(src)
  }
  // the second reader
  let watcher = Process()
  let pipe = Pipe()
  var watchOK = false
  if !args.contains("--alone") {
    watcher.executableURL = URL(fileURLWithPath: CommandLine.arguments[0])
    watcher.arguments = ["dvprobe", "--watch", "40"]
    watcher.standardOutput = pipe
    watcher.standardError = FileHandle.nullDevice
    do { try watcher.run(); watchOK = true } catch { log("watcher not started: \(error.localizedDescription)") }
  }
  do { try sampler.start(dev) } catch { printJSON(["type": "dvprobe", "error": error.localizedDescription]); if watchOK { watcher.terminate() }; return 5 }
  let t0 = now()
  while sampler.snap().n < 12 && now() - t0 < 8 { Thread.sleep(forTimeInterval: 0.1) }
  guard sampler.snap().n >= 12 else { printJSON(["type": "dvprobe", "error": "no frames", "frames": sampler.snap().n]); if watchOK { watcher.terminate() }; return 5 }
  Thread.sleep(forTimeInterval: 1.5)   // exposure settles
  var phases: [[String: Any]] = []
  var pics: [String: [Float]] = [:]
  var windows: [(String, Double, Double)] = []
  var first: [Float] = []
  func phase(_ name: String, _ act: (() -> Bool)?) {
    let ok = act?() ?? true
    Thread.sleep(forTimeInterval: act == nil ? 0.6 : 1.8)
    let a = now()
    var prev: [Float] = [], noise = 0.0, k = 0
    var last: [Float] = []
    for _ in 0..<6 {
      Thread.sleep(forTimeInterval: 0.2)
      let s = sampler.snap()
      if !prev.isEmpty { noise += probeMAD(prev, s.t); k += 1 }
      prev = s.t; last = s.t
    }
    let b = now()
    if first.isEmpty { first = last }
    pics[name] = last
    windows.append((name, a, b))
    var p: [String: Any] = ["name": name, "ok": ok, "mean": r3(probeMean(last)), "noise": r3(k > 0 ? noise / Double(k) : 0), "d": r3(probeMAD(first, last)), "frames": sampler.snap().n,
                            "max": Int(last.max() ?? 0), "grid": ProbeSampler.grid(last), "info": sampler.lastInfo(), "lid": Lid.shared.angle ?? -1]
    for (key, v) in vals() { p[key] = v }
    phases.append(p)
    log("dvprobe \(name): \(p)")
  }
  let only = args.firstIndex(of: "--only").flatMap { $0 + 1 < args.count ? args[$0 + 1] : nil } ?? "all"
  if only == "homog" {
    // What is TransformMatrix? Tested as a 3×3 map between the desk picture and the set-up picture in every reading
    // (which way it maps, which picture counts rows upward, mirrored or not): the set-up thumbnail is resampled
    // through it and compared with the desk thumbnail. Needs a still desk with something on it, and no other reader.
    let TW = 160, TH = 120
    func waitFor(_ type: Int) -> Bool {
      let t = now()
      while now() - t < 4 { if (sampler.lastInfo()["OutputType"] as? NSNumber)?.intValue == type { return true }; Thread.sleep(forTimeInterval: 0.05) }
      return false
    }
    func matrix() -> [Double] { ((sampler.lastInfo()["TransformMatrix"] as? [Any]) ?? []).compactMap { ($0 as? NSNumber)?.doubleValue } }
    _ = DeskCam.setMode(dev, 2); let got2 = waitFor(2); Thread.sleep(forTimeInterval: 0.8)
    let desk = sampler.snap().t, m2 = matrix()
    _ = DeskCam.setMode(dev, 1); let got1 = waitFor(1); Thread.sleep(forTimeInterval: 0.8)
    let setup = sampler.snap().t, m1 = matrix()
    _ = DeskCam.setMode(dev, 2); _ = waitFor(2)
    sampler.session.stopRunning()
    if watchOK { watcher.terminate(); watcher.waitUntilExit() }
    func inv(_ m: [Double]) -> [Double]? {
      let a = m[0], b = m[1], c = m[2], d = m[3], e = m[4], f = m[5], g = m[6], h = m[7], i = m[8]
      let det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
      if abs(det) < 1e-9 { return nil }
      return [(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det, (f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det,
              (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det]
    }
    var rows: [[String: Any]] = []
    if m1.count == 9, desk.count == TW * TH, setup.count == TW * TH {
      for useInv in [false, true] {
        guard let M = useInv ? inv(m1) : m1 else { continue }
        for bits in 0..<16 {
          let mirDesk = bits & 1 != 0, upDesk = bits & 2 != 0, mirSet = bits & 4 != 0, upSet = bits & 8 != 0
          var sa = 0.0, sb = 0.0, saa = 0.0, sbb = 0.0, sab = 0.0, n = 0.0
          for j in 0..<TH { for i in 0..<TW {
            var u = (Double(i) + 0.5) / Double(TW), v = (Double(j) + 0.5) / Double(TH)
            if mirDesk { u = 1 - u }; if upDesk { v = 1 - v }
            let w = M[6] * u + M[7] * v + M[8]
            if abs(w) < 1e-9 { continue }
            var x = (M[0] * u + M[1] * v + M[2]) / w, y = (M[3] * u + M[4] * v + M[5]) / w
            if mirSet { x = 1 - x }; if upSet { y = 1 - y }
            if x < 0 || x >= 1 || y < 0 || y >= 1 { continue }
            let a = Double(desk[j * TW + i]), b = Double(setup[Int(y * Double(TH)) * TW + Int(x * Double(TW))])
            sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b; n += 1
          } }
          if n < Double(TW * TH) * 0.2 { continue }
          let va = saa / n - (sa / n) * (sa / n), vb = sbb / n - (sb / n) * (sb / n)
          let ncc = va > 1e-6 && vb > 1e-6 ? (sab / n - (sa / n) * (sb / n)) / (va * vb).squareRoot() : 0
          rows.append(["inv": useInv, "mirDesk": mirDesk, "upDesk": upDesk, "mirSet": mirSet, "upSet": upSet, "ncc": r3(ncc), "cover": r3(n / Double(TW * TH))])
        }
      }
    }
    rows.sort { ($0["ncc"] as? Double ?? 0) > ($1["ncc"] as? Double ?? 0) }
    out["homog"] = ["got1": got1, "got2": got2, "m1": m1.map { r3($0 * 10) / 10 }, "m2": m2.map { r3($0 * 10) / 10 }, "lid": Lid.shared.angle ?? -1,
                    "deskMean": r3(probeMean(desk)), "setupMean": r3(probeMean(setup)), "best": Array(rows.prefix(6)), "tried": rows.count]
    printJSON(out)
    return 0
  }
  if only == "kick" {
    // Puts the camera on its set-up picture, as Apple's Desk View app does when it opens, and watches what comes out.
    // With Schemata's capture running in another process, the desk should be back within about a second.
    var seen: [[String: Any]] = []
    let t1 = now()
    let ok = DeskCam.setMode(dev, 1)
    while now() - t1 < 4 {
      Thread.sleep(forTimeInterval: 0.25)
      seen.append(["t": r3(now() - t1), "out": sampler.lastInfo()["OutputType"] ?? -1])
    }
    let left = (sampler.lastInfo()["OutputType"] as? NSNumber)?.intValue ?? -1
    if left == 1 { DeskCam.setMode(dev, 2) }   // nobody brought the desk back: do not leave the camera like this
    sampler.session.stopRunning()
    if watchOK { watcher.terminate(); watcher.waitUntilExit() }
    out["kick"] = ["set": ok, "seen": seen, "leftOnSetup": left == 1]
    printJSON(out)
    return 0
  }
  if only == "zoomab" {
    // The zoom, measured so that a moving scene does not matter: frames a second apart, with and without a change.
    var rows: [[String: Any]] = []
    func pair(_ name: String, _ zoomIn: Bool, _ act: (() -> Bool)?) {
      let a = sampler.snap().t
      let ok = act?() ?? true
      Thread.sleep(forTimeInterval: 1.0)
      let b = sampler.snap().t
      var f = zoomIn ? probeFit(a, b) : probeFit(b, a)
      f["name"] = name; f["set"] = ok; f["mad"] = r3(probeMAD(a, b)); f["out"] = sampler.lastInfo()["OutputType"] ?? -1
      for (k, v) in vals() { f[k] = v }
      rows.append(f); log("dvprobe \(name): \(f)")
    }
    // A: in the desk picture, set and look again
    DeskCam.setMode(dev, 2); DeskCam.setZoom(dev, 1.0); Thread.sleep(forTimeInterval: 1.5)
    for i in 0..<3 {
      pair("A\(i) none", true, nil)
      pair("A\(i) 1to2", true, { DeskCam.setZoom(dev, 2.0) })
      pair("A\(i) none@2", true, nil)
      pair("A\(i) 2to1", false, { DeskCam.setZoom(dev, 1.0) })
    }
    // B: the way Apple's app gets there: the set-up picture, the zoom, then the desk
    var desk: [(Double, [Float])] = []
    for z in [1.0, 2.0, 1.0, 2.0, 1.0, 1.0] {
      DeskCam.setMode(dev, 1); Thread.sleep(forTimeInterval: 0.9)
      DeskCam.setZoom(dev, z); Thread.sleep(forTimeInterval: 0.6)
      DeskCam.setMode(dev, 2); Thread.sleep(forTimeInterval: 1.6)
      desk.append((z, sampler.snap().t))
      if desk.count > 1 {
        let p = desk[desk.count - 2], c = desk[desk.count - 1]
        var f = c.0 >= p.0 ? probeFit(p.1, c.1) : probeFit(c.1, p.1)
        f["name"] = "B \(p.0)to\(c.0)"; f["mad"] = r3(probeMAD(p.1, c.1)); f["out"] = sampler.lastInfo()["OutputType"] ?? -1
        rows.append(f); log("dvprobe B: \(f)")
      }
    }
    restore()
    sampler.session.stopRunning()
    if watchOK { watcher.terminate(); watcher.waitUntilExit() }
    out["pairs"] = rows; out["lid"] = Lid.shared.angle ?? -1
    printJSON(out)
    return 0
  }
  phase("start", nil)
  phase("again", nil)
  if only == "all" || only == "zoom" {
    phase("zoom2", { DeskCam.setZoom(dev, 2.0) })
    phase("zoom1", { DeskCam.setZoom(dev, 1.0) })
    phase("zoom1.5", { DeskCam.setZoom(dev, 1.5) })
    phase("zoomBack", { DeskCam.setZoom(dev, startZoom ?? 1.0) })
  }
  if only == "all" || only == "mode" {
    phase("mode1", { DeskCam.setMode(dev, 1) })
    phase("mode1zoom2", { DeskCam.setZoom(dev, 2.0) })
    phase("mode1zoom1", { DeskCam.setZoom(dev, 1.0) })
    phase("mode2", { DeskCam.setMode(dev, 2) })
  }
  restore()
  phase("end", nil)
  sampler.session.stopRunning()
  // what the second reader saw in the same stretches of time
  if watchOK {
    Thread.sleep(forTimeInterval: 0.3)
    watcher.terminate()
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    watcher.waitUntilExit()
    var rows: [[String: Any]] = []
    for line in String(decoding: data, as: UTF8.self).split(separator: "\n") {
      if let o = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any] { rows.append(o) }
    }
    out["watcher"] = ["samples": rows.count, "error": rows.first?["error"] ?? ""]
    for (i, w) in windows.enumerated() {
      let inside = rows.filter { ($0["t"] as? Double ?? 0) >= w.1 && ($0["t"] as? Double ?? 0) <= w.2 }
      let ds = inside.compactMap { $0["d"] as? Double }.sorted()
      phases[i]["watchD"] = ds.isEmpty ? -1 : ds[ds.count / 2]
      phases[i]["watchN"] = ds.count
      if let l = inside.last { phases[i]["watchMode"] = l["mode"] ?? -1; phases[i]["watchZoom"] = l["zoom"] ?? -1; phases[i]["watchOut"] = l["out"] ?? -1 }
    }
  }
  out["phases"] = phases
  var fits: [String: Any] = [:]
  if let wide = pics["zoom1"] {
    for k in ["zoom2", "zoom1.5", "start", "zoomBack", "end"] { if let p = pics[k] { fits[k + "_from_zoom1"] = probeFit(wide, p) } }
  }
  if let desk = pics["mode2"], let setup = pics["mode1"] { fits["mode2_from_mode1"] = probeFit(setup, desk); fits["mode1_vs_mode2_ncc"] = r3(probeNCC(setup, desk)) }
  if let a = pics["mode1zoom1"], let b = pics["mode1zoom2"] { fits["mode1zoom2_from_mode1zoom1"] = probeFit(a, b) }
  out["infoAsked"] = sampler.infoAsked
  out["fits"] = fits
  out["size"] = [sampler.snap().w, sampler.snap().h]
  out["format"] = ["fourcc": sampler.fourcc, "rowBytes": sampler.rowBytes, "layout": sampler.layout]
  printJSON(out)
  return 0
}

// ---- the tracking self-test: made-up detections through the same decisions the camera feed goes through
func selftest() -> Bool {
  func Q(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, skew: CGFloat = 0) -> Quad {
    Quad(tl: CGPoint(x: x + skew, y: y + h), tr: CGPoint(x: x + w + skew, y: y + h), bl: CGPoint(x: x, y: y), br: CGPoint(x: x + w, y: y))
  }
  var ok = true
  func check(_ name: String, _ got: String, _ want: String) { let pass = got == want; ok = ok && pass; printJSON(["test": name, "want": want, "got": got, "pass": pass]) }
  let t = Tracker()
  let t0 = Date(timeIntervalSince1970: 1_000_000)
  let page = Q(300, 250, 1300, 950, skew: 60)
  t.observe(page, conf: 0.95, now: t0); check("first page locks", t.lastDecision + " " + t.state, "lock locked")
  // jitter inside the dead zone: the corners do not move at all
  var jittered = page; jittered.tl.x += 7; jittered.br.y -= 9
  t.observe(jittered, conf: 0.95, now: t0.addingTimeInterval(0.2)); _ = t.step()
  check("jitter is ignored", t.lastDecision + " " + (t.cur!.maxShift(page) == 0 ? "same corners" : "moved"), "still same corners")
  // a hand over one corner: three corners agree, one is far off
  var hand = page; hand.bl = CGPoint(x: 520, y: 470)
  t.observe(hand, conf: 0.9, now: t0.addingTimeInterval(0.4)); _ = t.step()
  check("hand over a corner holds", t.lastDecision + " " + t.state + " " + (t.cur!.maxShift(page) == 0 ? "same corners" : "moved"), "covered covered same corners")
  // a forearm over the bottom edge: two corners agree
  var arm = page; arm.bl = CGPoint(x: 400, y: 600); arm.br = CGPoint(x: 1500, y: 620)
  t.observe(arm, conf: 0.9, now: t0.addingTimeInterval(0.6)); check("arm over an edge holds", t.lastDecision, "covered")
  // the sheet slides 120 px: same shape, all corners moved: followed, eased over frames at a fixed size
  var slid = page; slid.tl.x += 120; slid.tr.x += 120; slid.bl.x += 120; slid.br.x += 120
  let sizeBefore = t.lockSize
  t.observe(slid, conf: 0.95, now: t0.addingTimeInterval(0.8)); _ = t.step()
  check("one look at a slide is doubted", t.lastDecision + " " + (t.cur!.maxShift(page) == 0 ? "same corners" : "moved"), "doubt same corners")
  // a jittery read: a second look somewhere else again does not move the page
  var jitterB = page; jitterB.tl.x -= 90; jitterB.tr.x -= 95; jitterB.bl.x -= 88; jitterB.br.x -= 92
  t.observe(jitterB, conf: 0.9, now: t0.addingTimeInterval(0.85)); _ = t.step()
  check("a jittery read never follows", t.lastDecision + " " + (t.cur!.maxShift(page) == 0 ? "same corners" : "moved"), "doubt same corners")
  t.observe(slid, conf: 0.95, now: t0.addingTimeInterval(0.9))
  t.observe(slid, conf: 0.95, now: t0.addingTimeInterval(0.95))
  var steps = 0; while t.state == "moving" && steps < 100 { _ = t.step(); steps += 1 }
  check("slide is followed", t.lastDecision + " " + (t.cur!.maxShift(slid) < 0.5 ? "arrived" : "stuck") + " in " + (steps > 2 && steps < 40 ? "a few" : "\(steps)") + " steps" + (t.lockSize == sizeBefore ? " same size" : " size changed"), "follow arrived in a few steps same size")
  // another sheet (half the size) appears: ignored until it persists
  let small = Q(600, 500, 650, 475)
  for i in 0..<5 { t.observe(small, conf: 0.9, now: t0.addingTimeInterval(1.0 + Double(i) * 0.2)) }
  check("a different page is doubted first", t.lastDecision + " " + (t.target!.maxShift(slid) == 0 ? "old corners" : "switched"), "doubt old corners")
  for i in 5..<10 { t.observe(small, conf: 0.9, now: t0.addingTimeInterval(1.0 + Double(i) * 0.2)) }
  check("then accepted once it persists", t.lastDecision + " " + (t.target!.maxShift(small) == 0 ? "new corners" : "old corners") + " " + (t.lockSize == t.sized(small) ? "new size" : "old size"), "switch new corners new size")
  // nothing found: held for holdSeconds, then let go
  t.observe(nil, conf: 0, now: t0.addingTimeInterval(4.0)); check("missing page is held", t.state + " " + (t.cur == nil ? "no corners" : "corners kept"), "holding corners kept")
  t.observe(nil, conf: 0, now: t0.addingTimeInterval(3.0 + t.holdSeconds + 0.1)); check("then let go", t.lastDecision + " " + t.state, "lost none")
  // a new page right after: locked at once
  t.observe(page, conf: 0.95, now: t0.addingTimeInterval(9)); check("new page locks at once", t.lastDecision, "lock")
  // corners set by hand: a detection that keeps disagreeing does not replace them, a slide moves them along
  var byHand = page; byHand.tl.x += 40; byHand.tr.y -= 30
  t.setManual(byHand, t0.addingTimeInterval(10))
  for i in 0..<15 { t.observe(page, conf: 0.95, now: t0.addingTimeInterval(10.1 + Double(i) * 0.13)) }
  check("hand-set corners stay", t.lastDecision + " " + (t.target!.maxShift(byHand) == 0 ? "kept" : "replaced") + (t.manual ? " manual" : " auto"), "still kept manual")
  var slidPage = page; slidPage.tl.x += 150; slidPage.tr.x += 150; slidPage.bl.x += 150; slidPage.br.x += 150
  var slidHand = byHand; slidHand.tl.x += 150; slidHand.tr.x += 150; slidHand.bl.x += 150; slidHand.br.x += 150
  t.observe(slidPage, conf: 0.95, now: t0.addingTimeInterval(12.5)); t.observe(slidPage, conf: 0.95, now: t0.addingTimeInterval(12.6))
  check("a slide moves them along", t.lastDecision + " " + (t.target!.maxShift(slidHand) < 0.01 ? "moved with it" : "elsewhere") + (t.manual ? " manual" : " auto"), "follow moved with it manual")
  printJSON(["selftest": ok ? "pass" : "FAIL"])
  return ok
}

// ---- main
var engine: Engine? = nil   // global on purpose: AVCaptureVideoDataOutput holds its delegate weakly
let args = CommandLine.arguments
let cmd = args.count > 1 ? args[1] : "find"
switch cmd {
case "list":
  printJSON(cameras().map(describe))
  exit(0)
case "selftest":
  exit(selftest() ? 0 : 1)
case "warp":
  guard args.count > 3, let src = CIImage(contentsOf: URL(fileURLWithPath: args[2])) else { log("usage: deskview warp IN.jpg OUT.jpg"); exit(2) }
  plainStatus = true
  engine = Engine()
  let e = engine!
  let w = Int(src.extent.width), h = Int(src.extent.height)
  var pb: CVPixelBuffer? = nil
  CVPixelBufferCreate(nil, w, h, kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &pb)
  guard let buf = pb else { log("no pixel buffer"); exit(2) }
  e.ci.render(src, to: buf)
  e.frameW = w; e.frameH = h
  e.sink = { data in try? data.write(to: URL(fileURLWithPath: args[3])) }
  e.detect(buf)
  e.render(buf)
  e.sendStatus()
  exit(0)
case "stacktest":
  guard args.count > 3, let src = CIImage(contentsOf: URL(fileURLWithPath: args[2])) else { log("usage: deskview stacktest IN.jpg OUT.jpg"); exit(2) }
  plainStatus = true
  engine = Engine()
  let e = engine!
  let w = Int(src.extent.width), h = Int(src.extent.height)
  var pb: CVPixelBuffer? = nil
  CVPixelBufferCreate(nil, w, h, kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &pb)
  guard let buf = pb else { log("no pixel buffer"); exit(2) }
  e.ci.render(src, to: buf)
  e.frameW = w; e.frameH = h
  var lastStill: Data? = nil, stills = 0, lastShown: Data? = nil
  e.sink = { d in lastShown = d }
  e.stillSink = { d in lastStill = d; stills += 1 }
  // a dark blob (a hand) over the middle of the page, drawn into a second buffer
  var pb2: CVPixelBuffer? = nil
  CVPixelBufferCreate(nil, w, h, kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &pb2)
  let blobRect = CGRect(x: CGFloat(w) * 0.42, y: CGFloat(h) * 0.42, width: CGFloat(w) * 0.12, height: CGFloat(h) * 0.12)
  let blob = CIImage(color: CIColor(red: 0.35, green: 0.22, blue: 0.16)).cropped(to: blobRect).composited(over: src)
  e.ci.render(blob, to: pb2!)
  func mean(_ img: CIImage, _ r: CGRect) -> Double {   // brightness of a region of the mean, 0–1
    let a = CIFilter.areaAverage(); a.inputImage = img; a.extent = r
    var px = [UInt8](repeating: 0, count: 4)
    e.ci.render(a.outputImage!, toBitmap: &px, rowBytes: 4, bounds: CGRect(x: 0, y: 0, width: 1, height: 1), format: .RGBA8, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!)
    return Double(px[0]) / 255
  }
  var out: [String: Any] = [:]
  e.detect(buf)
  for _ in 0..<10 { e.render(buf) }
  // the blob region of the flattened page lies where the mean's size maps the frame: use the mean's own middle
  let S = e.stack.size, mid = CGRect(x: S.width * 0.45, y: S.height * 0.45, width: S.width * 0.06, height: S.height * 0.06)
  out["afterPlain"] = ["liveStacked": e.liveStacked, "n": e.stack.n, "stills": stills, "mid": mean(e.stack.average!, mid), "restarts": e.stack.restarts, "size": [Int(S.width), Int(S.height)]]
  // in-between frames (not shown) join the mean while the page is locked
  e.detect(buf); e.render(buf)
  let nBefore = e.stack.n
  for _ in 0..<4 { e.stackOnly(buf) }
  out["stackOnly"] = ["added": e.stack.n - nBefore, "extraFrames": e.extraFrames, "lock": e.track.state]
  let t2 = CFAbsoluteTimeGetCurrent()
  for _ in 0..<20 { e.stackOnly(buf) }
  out["msStackOnly"] = ((CFAbsoluteTimeGetCurrent() - t2) * 1000 / 20 * 10).rounded() / 10
  for _ in 0..<5 { e.render(pb2!) }
  // the live view: from the mean (liveStacked > 0), with the blob, which is moving, shown as it is (dark in the middle)
  let shownMid = lastShown.flatMap { CIImage(data: $0) }.map { mean($0, mid) } ?? -1
  out["blob5"] = ["n": e.stack.n, "moving": e.stack.moving, "mid": mean(e.stack.average!, mid), "restarts": e.stack.restarts, "changed": e.stack.changed,
                  "liveStacked": e.liveStacked, "shownMid": shownMid]
  for _ in 0..<10 { e.render(pb2!) }
  out["blob15"] = ["n": e.stack.n, "moving": e.stack.moving, "mid": mean(e.stack.average!, mid), "restarts": e.stack.restarts]
  for _ in 0..<10 { e.render(buf) }
  // timing: one frame through render (flatten, stack, live view, encode), averaged over 20, with and without Clean paper
  for c in [false, true] {
    e.clean = c
    let t = CFAbsoluteTimeGetCurrent()
    for _ in 0..<20 { e.render(buf) }
    out[c ? "msPerFrameClean" : "msPerFrame"] = ((CFAbsoluteTimeGetCurrent() - t) * 1000 / 20 * 10).rounded() / 10
    out[c ? "stackMsClean" : "stackMs"] = (e.tStack * 10).rounded() / 10
  }
  e.clean = false
  out["plainAgain10"] = ["n": e.stack.n, "mid": mean(e.stack.average!, mid), "restarts": e.stack.restarts, "stills": stills]
  if let d = lastStill {
    let hl = Int(d[0]) << 8 | Int(d[1])
    out["stillHeader"] = String(data: d.subdata(in: 2..<(2 + hl)), encoding: .utf8) ?? ""
    try? d.subdata(in: (2 + hl)..<d.count).write(to: URL(fileURLWithPath: args[3]))
  }
  printJSON(out)
  exit(0)
case "persontest":
  // deskview persontest IN.jpg OUT.jpg: the start screen's treatment of a picture with a person in it: painted out
  // (OUT, unmirrored) and their joints (printed, mirrored 0–1 from top-left, as the app gets them)
  guard args.count > 3, let src = CIImage(contentsOf: URL(fileURLWithPath: args[2])) else { log("usage: deskview persontest IN.jpg OUT.jpg"); exit(2) }
  plainStatus = true
  engine = Engine()
  let e = engine!
  let img = src.transformed(by: CGAffineTransform(translationX: -src.extent.minX, y: -src.extent.minY))
  let t0 = CFAbsoluteTimeGetCurrent()
  e.findPerson(img)
  let msFirst = (CFAbsoluteTimeGetCurrent() - t0) * 1000
  let t1 = CFAbsoluteTimeGetCurrent()
  e.findPerson(img)
  let ms = (CFAbsoluteTimeGetCurrent() - t1) * 1000
  log("first call \(Int(msFirst)) ms (models loading), then \(Int(ms)) ms")
  let out = e.personHidden(img)
  try? e.encode(out, 0.9)?.write(to: URL(fileURLWithPath: args[3]))
  printJSON(["people": e.poses.count, "joints": e.poses.map { $0.count }, "masked": e.personMask != nil, "ms": (ms * 10).rounded() / 10, "poses": e.poses])
  exit(0)
case "cleantest":
  // deskview cleantest IN.jpg OUT.jpg: shades the picture (dark at one side, as a lamp would) and cleans it; prints
  // the paper's brightness at the dark side, the middle and the bright side, before and after (0–1), and the darkest ink.
  guard args.count > 3, let src = CIImage(contentsOf: URL(fileURLWithPath: args[2])) else { log("usage: deskview cleantest IN.jpg OUT.jpg"); exit(2) }
  plainStatus = true
  engine = Engine()
  let e = engine!
  let ext = src.extent.offsetBy(dx: -src.extent.minX, dy: -src.extent.minY), page = src.transformed(by: CGAffineTransform(translationX: -src.extent.minX, y: -src.extent.minY))
  let ramp = CIFilter.linearGradient(); ramp.point0 = CGPoint(x: 0, y: 0); ramp.point1 = CGPoint(x: ext.width, y: 0)
  ramp.color0 = CIColor(red: 0.5, green: 0.5, blue: 0.5); ramp.color1 = CIColor(red: 1, green: 1, blue: 1)
  let mul = CIFilter.multiplyCompositing(); mul.inputImage = ramp.outputImage!.cropped(to: ext); mul.backgroundImage = page
  let shaded = mul.outputImage!.cropped(to: ext)
  func px(_ img: CIImage, _ r: CGRect, _ f: (CIImage) -> CIFilter & CIAreaReductionFilter) -> Double {
    let a = f(img); a.extent = r
    var b = [UInt8](repeating: 0, count: 4)
    e.ci.render(a.outputImage!, toBitmap: &b, rowBytes: 4, bounds: CGRect(x: 0, y: 0, width: 1, height: 1), format: .RGBA8, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!)
    return (Double(b[1]) / 255 * 1000).rounded() / 1000
  }
  func paper(_ img: CIImage, _ fx: CGFloat) -> Double {   // the brightest of a column strip: paper, not ink
    px(img, CGRect(x: ext.width * fx, y: ext.height * 0.1, width: ext.width * 0.04, height: ext.height * 0.8)) { i in let f = CIFilter.areaMaximum(); f.inputImage = i; return f }
  }
  func ink(_ img: CIImage) -> Double { px(img, ext.insetBy(dx: 8, dy: 8)) { i in let f = CIFilter.areaMinimum(); f.inputImage = i; return f } }
  let out = e.cleaned(shaded)
  printJSON(["shaded": ["paper": [paper(shaded, 0.05), paper(shaded, 0.48), paper(shaded, 0.9)], "ink": ink(shaded)],
             "cleaned": ["paper": [paper(out, 0.05), paper(out, 0.48), paper(out, 0.9)], "ink": ink(out)]])
  try? e.encode(out, 0.95)?.write(to: URL(fileURLWithPath: args[3]))
  exit(0)
case "dvprobe":
  exit(dvProbe(args))
case "capture":
  var uid: String? = nil
  if let i = args.firstIndex(of: "--device"), i + 1 < args.count { uid = args[i + 1] }
  guard let dev = pickDevice(uid) else { status(["type": "error", "code": "nodevice", "message": "No camera was found."]); exit(4) }
  engine = Engine()
  engine!.setupView = args.contains("--setup")   // open on the set-up picture (Schemata's start screen)
  func begin() {
    do { try engine!.start(dev) } catch {
      status(["type": "error", "code": "session", "message": error.localizedDescription]); exit(5)
    }
  }
  func refused() { status(["type": "error", "code": "permission", "message": "Schemata is not allowed to use the camera."]); exit(3) }
  switch AVCaptureDevice.authorizationStatus(for: .video) {
  case .authorized: begin()
  case .notDetermined: AVCaptureDevice.requestAccess(for: .video) { ok in if ok { begin() } else { refused() } }
  default: refused()
  }
  let reader = Thread { while let line = readLine() { engine?.handle(line) }; exit(0) }   // stdin closes when the app quits
  reader.start()
  dispatchMain()
default:
  printJSON(findWindow())
  exit(0)
}
