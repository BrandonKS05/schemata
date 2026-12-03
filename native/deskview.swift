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
//   deskview deskapp [--launch] [--start] [--zoom out] [--dump] [--prompt]
//                                      sets up Apple's Desk View app for the user through the Accessibility API:
//                                      opens it in the background (--launch), zooms its viewing area all the way out
//                                      (--zoom out) and presses Start Desk View (--start); prints one JSON line with
//                                      what it found and did (--dump adds the controls it saw). Exit 6: the app is
//                                      not allowed under Privacy & Security → Accessibility (--prompt asks macOS to
//                                      put the question up), 7: Desk View is not running, 8: not started.
//   deskview warp IN.jpg OUT.jpg       runs the same page detection and flattening once on a picture file (a test
//                                      of the pipeline that needs no camera) and prints the status as JSON.
//   deskview selftest                  runs the corner tracking through made-up scenes and prints what it decided.
//   deskview stacktest IN.jpg OUT.jpg  stacks the picture with and without a dark blob over it and prints what the
//                                      moving-region mask and the restart rule did (writes the last still to OUT).
// Stacking: while the page is still, the flattened frames (all the lock's fixed size, so they line up) are averaged
// on the GPU; regions that differ from the average (a moving hand, a pen) are left out; a change that persists (new
// ink, the hand resting) restarts the average. A stacked still goes to the app after `stackMin` frames and again at
// `stackMax` (type 'K': a 2-byte header length, a JSON header, the JPEG), or whenever the app asks ({"cmd":"still"}).
// Camera permission belongs to the app: the helper runs inside the app bundle, so macOS attributes its camera use to
// Schemata. Listing windows and cameras needs no permission. Build: npm run build:deskview.
import AppKit
import AVFoundation
import CoreImage
import CoreImage.CIFilterBuiltins
import Foundation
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
  var deadZone = 20.0, smoothing = 0.6, holdSeconds = 4.0, jumpConfirm = 10, maxSide = 1600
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
     "stackMax": stack.stackMax, "stackMin": stack.stackMin, "motion": stack.threshold]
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
    session.commitConfiguration()
    session.startRunning()
    status(["type": "ready", "device": d.localizedName, "uid": d.uniqueID, "w": frameW, "h": frameH, "fps": fps, "params": params])
  }

  func captureOutput(_ output: AVCaptureOutput, didOutput sb: CMSampleBuffer, from connection: AVCaptureConnection) {
    guard let pb = CMSampleBufferGetImageBuffer(sb) else { return }
    let arrived = Date()
    if arrived.timeIntervalSince(lastFrameAt) < 0.9 / fps { return }
    lastFrameAt = arrived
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
  func render(_ pb: CVPixelBuffer) {
    let t0 = CFAbsoluteTimeGetCurrent()
    var img = CIImage(cvPixelBuffer: pb)
    var ext = img.extent
    var done = false
    let q = track.step()   // every frame, flattened or not, so the outline on the setup page follows a sliding sheet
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
    ext = img.extent
    guard let data = encode(sharpened(img), quality) else { return }
    outW = Int(ext.width.rounded()); outH = Int(ext.height.rounded())
    tRender = (CFAbsoluteTimeGetCurrent() - t0) * 1000
    if let s = sink { s(data) } else { send(0x4A, data) }
    // the stack: only frames that line up (the page still, or covered in part, or no page and the fixed camera)
    let mode: StackMode = track.target == nil ? .add : (track.state == "locked" || track.state == "covered") ? .add : track.state == "holding" ? .pause : .reset
    let t1 = CFAbsoluteTimeGetCurrent()
    if stack.push(img, mode, lockId: track.lockId) { sendStill() }
    tStack = (CFAbsoluteTimeGetCurrent() - t1) * 1000
  }
  func sharpened(_ img: CIImage) -> CIImage {
    guard sharpen > 0.01 else { return img }
    let u = CIFilter.unsharpMask()
    u.inputImage = img; u.radius = Float(sharpRadius); u.intensity = Float(sharpen)
    return u.outputImage?.cropped(to: img.extent) ?? img
  }
  func encode(_ img: CIImage, _ q: Double) -> Data? {
    ci.jpegRepresentation(of: img, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!, options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: q])
  }
  // The stacked still: a 2-byte big-endian header length, a JSON header, then the JPEG.
  func sendStill() {
    guard let avg = stack.average, let jpeg = encode(sharpened(avg), 0.92) else { return }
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
                              "detectMs": (tDetect * 10).rounded() / 10, "renderMs": (tRender * 10).rounded() / 10, "stackMs": (tStack * 10).rounded() / 10, "out": [outW, outH], "frames": frames]
    for (k, v) in track.status(CGFloat(frameW), CGFloat(frameH)) { obj[k] = v }
    for (k, v) in stack.status() { obj[k] = v }
    status(obj)
  }

  func handle(_ line: String) {
    guard let d = line.data(using: .utf8), let o = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any], let cmd = o["cmd"] as? String else { return }
    queue.async {
      switch cmd {
      case "quit": self.session.stopRunning(); exit(0)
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
        if let v = o["maxSide"] as? Double { self.track.maxSide = Int(max(640, min(1920, v))); if let t = self.track.target { self.track.lockSize = self.track.sized(t) } }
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

// ---- Apple's Desk View app, set up for the user
// The Desk View app (the menu bar's camera menu → Desk View…) opens on a setup screen: a zoom control for the viewing
// area and a Start Desk View button. `deskapp` does those steps for the user through the Accessibility API: it opens
// the app in the background if it is not running, clicks through the first-run intro, zooms the viewing area all
// the way out and presses Start Desk View. Menu items are found by the identifiers Apple gave them (the same in
// every language), buttons by their titles, read in every language from the app's own string table. macOS allows
// this only to an app the user has switched on under Privacy & Security → Accessibility (the helper is covered by
// the app that runs it); without that nothing is touched and the answer says trusted: false.
let deskBundleID = "com.apple.DeskCam"
func deskRunning() -> NSRunningApplication? {
  NSRunningApplication.runningApplications(withBundleIdentifier: deskBundleID).first { !$0.isTerminated }
}
func deskOpen() {   // in the background: the user's own window stays in front
  let p = Process()
  p.executableURL = URL(fileURLWithPath: "/usr/bin/open")
  p.arguments = ["-g", "-b", deskBundleID]
  try? p.run(); p.waitUntilExit()
}
func axGet(_ e: AXUIElement, _ attr: String) -> CFTypeRef? {
  var v: CFTypeRef?
  return AXUIElementCopyAttributeValue(e, attr as CFString, &v) == .success ? v : nil
}
func axStr(_ e: AXUIElement, _ attr: String) -> String { (axGet(e, attr) as? String) ?? "" }
func axNum(_ e: AXUIElement, _ attr: String) -> Double? { (axGet(e, attr) as? NSNumber)?.doubleValue }
func axKids(_ e: AXUIElement) -> [AXUIElement] { (axGet(e, "AXChildren") as? [AXUIElement]) ?? [] }
func axPress(_ e: AXUIElement) -> Bool { AXUIElementPerformAction(e, "AXPress" as CFString) == .success }
struct AXNode { let el: AXUIElement; let role, title, desc, ident: String; let depth: Int }
func axWalk(_ root: AXUIElement, maxDepth: Int, limit: Int) -> [AXNode] {
  var out: [AXNode] = [], todo: [(AXUIElement, Int)] = [(root, 0)]
  while let top = todo.popLast(), out.count < limit {
    let (e, d) = top
    out.append(AXNode(el: e, role: axStr(e, "AXRole"), title: axStr(e, "AXTitle"), desc: axStr(e, "AXDescription"), ident: axStr(e, "AXIdentifier"), depth: d))
    if d < maxDepth { for k in axKids(e).reversed() { todo.append((k, d + 1)) } }
  }
  return out
}
// The titles of the buttons that matter, in every language the Desk View app ships.
struct DeskTitles {
  var start: Set<String> = ["Start Desk View", "Share Desk View"], back: Set<String> = ["Return to Setup"], cont: Set<String> = ["Continue"]
}
func deskTitles() -> DeskTitles {
  var t = DeskTitles()
  guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: deskBundleID)?.appendingPathComponent("Contents/Resources/DCAStrings.loctable"),
        let data = try? Data(contentsOf: url),
        let all = (try? PropertyListSerialization.propertyList(from: data, options: [], format: nil)) as? [String: Any] else { return t }
  for (_, v) in all {
    guard let lang = v as? [String: Any] else { continue }
    for k in ["SETUP_BUTTON", "SETUP_SHARE_BUTTON", "SETUP_MENU_BUTTON_DESK_VIEW"] { if let s = lang[k] as? String { t.start.insert(s) } }
    if let s = lang["SETUP_MENU_BUTTON_SETUP"] as? String { t.back.insert(s) }
    if let s = lang["INTRO_CONTINUE"] as? String { t.cont.insert(s) }
  }
  return t
}
struct DeskUI {
  var windows = 0, nodes = 0, contentButtons = 0
  var startButton: AXUIElement? = nil, continueButton: AXUIElement? = nil, slider: AXUIElement? = nil
  var menuStart: AXUIElement? = nil, zoomOut: AXUIElement? = nil, zoomIn: AXUIElement? = nil
  var menuStartTitle = ""
  var marks: [String: Bool] = [:]   // the app's own options, as ticked in its View menu
  var state = "unknown"             // intro | setup | started | unknown
  var dump: [String] = []
}
func readDeskUI(_ app: AXUIElement, _ t: DeskTitles, dump: Bool) -> DeskUI {
  var ui = DeskUI()
  func line(_ n: AXNode) -> String {
    String(repeating: " ", count: n.depth) + n.role + (n.title.isEmpty ? "" : " \"\(n.title)\"") + (n.desc.isEmpty ? "" : " (\(n.desc))") + (n.ident.isEmpty ? "" : " #\(n.ident)")
  }
  let wins = (axGet(app, "AXWindows") as? [AXUIElement]) ?? []
  ui.windows = wins.count
  for w in wins {
    for n in axWalk(w, maxDepth: 14, limit: 400) {
      ui.nodes += 1
      if dump && ui.dump.count < 260 { ui.dump.append(line(n)) }
      if n.role == "AXButton" {
        let sub = axStr(n.el, "AXSubrole")   // the window's own close, minimise and zoom buttons do not count
        if !["AXCloseButton", "AXMinimizeButton", "AXZoomButton", "AXFullScreenButton"].contains(sub) { ui.contentButtons += 1 }
        if ui.startButton == nil && (t.start.contains(n.title) || t.start.contains(n.desc)) { ui.startButton = n.el }
        if ui.continueButton == nil && (t.cont.contains(n.title) || t.cont.contains(n.desc)) { ui.continueButton = n.el }
      }
      if n.role == "AXSlider" && ui.slider == nil { ui.slider = n.el }
    }
  }
  if let bar = axGet(app, "AXMenuBar"), CFGetTypeID(bar) == AXUIElementGetTypeID() {
    for item in axKids(bar as! AXUIElement).dropFirst() {   // not the Apple menu
      for n in axWalk(item, maxDepth: 3, limit: 120) where n.role == "AXMenuItem" {
        ui.nodes += 1
        let mark = !axStr(n.el, "AXMenuItemMarkChar").isEmpty
        if dump && ui.dump.count < 260 && !n.title.isEmpty {
          ui.dump.append("menu: \"\(n.title)\"" + (n.ident.isEmpty ? "" : " #\(n.ident)") + (mark ? " ✓" : "") + (axNum(n.el, "AXEnabled") == 0 ? " (greyed out)" : ""))
        }
        switch n.ident {
        case "DCADeskViewSetupMenuItemIdentifier": ui.menuStart = n.el; ui.menuStartTitle = n.title
        case "DCAZoomOutMenuItemIdentifier": ui.zoomOut = n.el
        case "DCAZoomInMenuItemIdentifier": ui.zoomIn = n.el
        case "DCADeskViewAlwaysShowSetupMenuItemIdentifier": ui.marks["alwaysShowSetup"] = mark
        case "DCAAutoZoomItemIdentifier": ui.marks["autoZoom"] = mark
        case "DCAUseAutoZoomDuringSetupItemIdentifier": ui.marks["autoZoomDuringSetup"] = mark
        default:   // a build of the app without those identifiers: by title
          if ui.menuStart == nil && (t.start.contains(n.title) || t.back.contains(n.title)) { ui.menuStart = n.el; ui.menuStartTitle = n.title }
          else if ui.zoomOut == nil && n.title == "Zoom Out" { ui.zoomOut = n.el }
          else if ui.zoomIn == nil && n.title == "Zoom In" { ui.zoomIn = n.el }
        }
      }
    }
  }
  // The setup screen's own button is the proof of the setup; the menu item's title (Start Desk View / Return to Setup) is second.
  if ui.startButton != nil { ui.state = "setup" }
  else if ui.continueButton != nil { ui.state = "intro" }
  else if t.back.contains(ui.menuStartTitle) { ui.state = "started" }
  else if t.start.contains(ui.menuStartTitle) { ui.state = "setup" }
  return ui
}
// The widest viewing area: Zoom Out until it greys out; the slider is the fallback where the menu item is missing.
func deskZoomOut(_ ui: DeskUI) -> Int {
  var n = 0
  if let z = ui.zoomOut {
    for _ in 0..<40 {
      if axNum(z, "AXEnabled") == 0 { break }
      if !axPress(z) { break }
      n += 1; usleep(40_000)
    }
  } else if let s = ui.slider, let lo = axNum(s, "AXMinValue"), let v = axNum(s, "AXValue"), v > lo,
            AXUIElementSetAttributeValue(s, "AXValue" as CFString, NSNumber(value: lo)) == .success { n = 1 }
  return n
}
// deskview deskapp [--launch] [--start] [--zoom out] [--dump] [--prompt]: one JSON line with what was found and done.
func deskApp(_ args: [String]) -> Int32 {
  let wantStart = args.contains("--start"), wantLaunch = args.contains("--launch"), wantDump = args.contains("--dump")
  var zoom = "keep"
  if let i = args.firstIndex(of: "--zoom"), i + 1 < args.count { zoom = args[i + 1] }
  var out: [String: Any] = ["type": "deskapp"]
  let trusted = AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: args.contains("--prompt")] as CFDictionary)
  out["trusted"] = trusted
  out["running"] = deskRunning() != nil
  guard trusted else { printJSON(out); return 6 }   // not allowed: nothing is opened or pressed
  var launched = false
  if deskRunning() == nil {
    guard wantLaunch else { printJSON(out); return 7 }
    deskOpen(); launched = true
  }
  let titles = deskTitles()
  let deadline = Date().addingTimeInterval(launched ? 14 : 6)
  var ui = DeskUI(), pressed = false, zoomed = -1, reopened = launched
  while Date() < deadline {
    guard let app = deskRunning() else { usleep(300_000); continue }
    let ax = AXUIElementCreateApplication(app.processIdentifier)
    AXUIElementSetMessagingTimeout(ax, 1.5)
    ui = readDeskUI(ax, titles, dump: wantDump)
    if ui.windows == 0 {   // running with its window closed: opening it again brings the window back
      if !reopened && wantLaunch { reopened = true; deskOpen() }
      usleep(400_000); continue
    }
    if ui.state == "intro", let b = ui.continueButton { _ = axPress(b); usleep(700_000); continue }
    if ui.state == "setup" {
      if zoom == "out" && zoomed < 0 { zoomed = deskZoomOut(ui) }
      if wantStart && !pressed {   // one press only: the menu item toggles, so a second press would go back to the setup
        if let b = ui.startButton { pressed = axPress(b) }
        if !pressed, let m = ui.menuStart, ui.startButton != nil || ui.contentButtons == 0 { pressed = axPress(m) }
        if pressed { usleep(800_000); continue }   // look again: it should be past the setup now
      }
      break
    }
    if ui.state == "started" { if zoom == "out" && zoomed < 0 { zoomed = deskZoomOut(ui) }; break }
    usleep(400_000)   // nothing recognisable yet: the window may still be coming up
  }
  out["launched"] = launched; out["state"] = ui.state; out["pressed"] = pressed; out["zoomed"] = max(0, zoomed)
  out["windows"] = ui.windows; out["nodes"] = ui.nodes; out["menuTitle"] = ui.menuStartTitle
  out["found"] = ["startButton": ui.startButton != nil, "slider": ui.slider != nil, "menuStart": ui.menuStart != nil, "zoomOut": ui.zoomOut != nil, "zoomIn": ui.zoomIn != nil, "contentButtons": ui.contentButtons]
  if !ui.marks.isEmpty { out["marks"] = ui.marks }
  if let s = ui.slider { out["slider"] = ["min": axNum(s, "AXMinValue") ?? -1, "max": axNum(s, "AXMaxValue") ?? -1, "value": axNum(s, "AXValue") ?? -1] }
  if wantDump { out["dump"] = ui.dump }
  printJSON(out)
  return ui.state == "started" || (ui.state == "setup" && !wantStart) ? 0 : 8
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
  var lastStill: Data? = nil, stills = 0
  e.sink = { _ in }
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
  out["afterPlain"] = ["n": e.stack.n, "stills": stills, "mid": mean(e.stack.average!, mid), "restarts": e.stack.restarts, "size": [Int(S.width), Int(S.height)]]
  for _ in 0..<5 { e.render(pb2!) }
  out["blob5"] = ["n": e.stack.n, "moving": e.stack.moving, "mid": mean(e.stack.average!, mid), "restarts": e.stack.restarts, "changed": e.stack.changed]
  for _ in 0..<10 { e.render(pb2!) }
  out["blob15"] = ["n": e.stack.n, "moving": e.stack.moving, "mid": mean(e.stack.average!, mid), "restarts": e.stack.restarts]
  for _ in 0..<10 { e.render(buf) }
  out["plainAgain10"] = ["n": e.stack.n, "mid": mean(e.stack.average!, mid), "restarts": e.stack.restarts, "stills": stills]
  if let d = lastStill {
    let hl = Int(d[0]) << 8 | Int(d[1])
    out["stillHeader"] = String(data: d.subdata(in: 2..<(2 + hl)), encoding: .utf8) ?? ""
    try? d.subdata(in: (2 + hl)..<d.count).write(to: URL(fileURLWithPath: args[3]))
  }
  printJSON(out)
  exit(0)
case "deskapp":
  exit(deskApp(args))
case "capture":
  var uid: String? = nil
  if let i = args.firstIndex(of: "--device"), i + 1 < args.count { uid = args[i + 1] }
  guard let dev = pickDevice(uid) else { status(["type": "error", "code": "nodevice", "message": "No camera was found."]); exit(4) }
  engine = Engine()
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
