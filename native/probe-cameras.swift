// probe-cameras: lists every camera AVFoundation offers and each of its formats, so we can pick the capture
// source for the page reader. Listing needs no camera permission. Build and run:
//   swiftc -O -o /tmp/probe-cameras native/probe-cameras.swift && /tmp/probe-cameras
import AppKit
import AVFoundation
import Foundation

_ = NSApplication.shared
NSApplication.shared.setActivationPolicy(.prohibited)

func fourcc(_ t: FourCharCode) -> String {
  let b = [UInt8((t >> 24) & 255), UInt8((t >> 16) & 255), UInt8((t >> 8) & 255), UInt8(t & 255)]
  return String(bytes: b, encoding: .ascii) ?? String(t)
}
func f2(_ v: Double) -> String { String(format: "%.1f", v) }

var types: [AVCaptureDevice.DeviceType] = [.builtInWideAngleCamera, .external, .continuityCamera]
if #available(macOS 13.0, *) { types.append(.deskViewCamera) }
let session = AVCaptureDevice.DiscoverySession(deviceTypes: types, mediaType: .video, position: .unspecified)
let auth = AVCaptureDevice.authorizationStatus(for: .video)
print("camera permission for this process: \(auth.rawValue) (0 undetermined, 1 restricted, 2 denied, 3 authorized)")
if let pref = AVCaptureDevice.systemPreferredCamera { print("system preferred camera: \(pref.localizedName)") }
print("center stage (class): enabled=\(AVCaptureDevice.isCenterStageEnabled) mode=\(AVCaptureDevice.centerStageControlMode.rawValue)")
print("")

for d in session.devices {
  print("== \(d.localizedName)")
  print("   type=\(d.deviceType.rawValue) model=\(d.modelID) maker=\(d.manufacturer) uid=\(d.uniqueID)")
  if #available(macOS 14.0, *) { print("   continuity=\(d.isContinuityCamera) suspended=\(d.isSuspended) connected=\(d.isConnected)") }
  print("   active format: \(fourcc(CMFormatDescriptionGetMediaSubType(d.activeFormat.formatDescription))) \(CMVideoFormatDescriptionGetDimensions(d.activeFormat.formatDescription).width)x\(CMVideoFormatDescriptionGetDimensions(d.activeFormat.formatDescription).height)")
  // one line per distinct resolution/pixel format, with its frame-rate ranges, the photo size it can deliver and Center Stage
  var seen = Set<String>()
  for f in d.formats {
    let dims = CMVideoFormatDescriptionGetDimensions(f.formatDescription)
    let sub = fourcc(CMFormatDescriptionGetMediaSubType(f.formatDescription))
    let fps = f.videoSupportedFrameRateRanges.map { "\(f2($0.minFrameRate))-\(f2($0.maxFrameRate))" }.joined(separator: ",")
    var photo = ""
    if #available(macOS 13.0, *) {
      let p = f.supportedMaxPhotoDimensions.map { "\($0.width)x\($0.height)" }.joined(separator: "/")
      if !p.isEmpty { photo = " photo=" + p }
    }
    var cs = ""
    if #available(macOS 12.3, *) { cs = f.isCenterStageSupported ? " centerstage" : "" }
    let line = "   \(dims.width)x\(dims.height) \(sub) fps=\(fps)\(photo)\(cs)"
    if seen.insert(line).inserted { print(line) }
  }
  print("")
}
if session.devices.isEmpty { print("no cameras found") }
