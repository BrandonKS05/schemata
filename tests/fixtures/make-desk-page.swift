// Draws tests/fixtures/desk-page.jpg: a white sheet with a hand-drawn-looking circuit, a little turned, on a wooden
// desk, as the Desk View camera's set-up picture would show it (unmirrored, 1280x960). No people, nothing personal:
// it is drawn, not photographed. `npm test` runs `deskview seentest` on it.
//   swift tests/fixtures/make-desk-page.swift tests/fixtures/desk-page.jpg
import AppKit
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

let W = 1280, H = 960
let out = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "desk-page.jpg"
let cs = CGColorSpace(name: CGColorSpace.sRGB)!
guard let ctx = CGContext(data: nil, width: W, height: H, bitsPerComponent: 8, bytesPerRow: 0, space: cs,
                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { fatalError("no context") }

// the desk: warm wood, darker toward the top (farther from the lamp), with grain
var rng = SystemRandomNumberGenerator()
let wood = CGGradient(colorsSpace: cs, colors: [CGColor(red: 0.42, green: 0.29, blue: 0.18, alpha: 1),
                                                CGColor(red: 0.58, green: 0.41, blue: 0.26, alpha: 1)] as CFArray, locations: [0, 1])!
ctx.drawLinearGradient(wood, start: CGPoint(x: 0, y: CGFloat(H)), end: CGPoint(x: 0, y: 0), options: [])
for _ in 0..<140 {   // grain: long faint wavy lines
  let y = CGFloat.random(in: 0..<CGFloat(H), using: &rng)
  ctx.setStrokeColor(CGColor(red: 0.3, green: 0.2, blue: 0.12, alpha: CGFloat.random(in: 0.05...0.16, using: &rng)))
  ctx.setLineWidth(CGFloat.random(in: 1...3, using: &rng))
  ctx.move(to: CGPoint(x: 0, y: y))
  var x: CGFloat = 0
  while x < CGFloat(W) { x += 40; ctx.addLine(to: CGPoint(x: x, y: y + 6 * sin(x / 90 + y))) }
  ctx.strokePath()
}

// the sheet: US Letter in landscape, in the lower middle of the picture (where the desk picture is), turned 4°
ctx.saveGState()
ctx.translateBy(x: 640, y: 300)
ctx.rotate(by: 4 * .pi / 180)
let pw: CGFloat = 560, ph: CGFloat = 433
ctx.setShadow(offset: CGSize(width: 0, height: -6), blur: 14, color: CGColor(red: 0, green: 0, blue: 0, alpha: 0.45))
ctx.setFillColor(CGColor(red: 0.97, green: 0.96, blue: 0.93, alpha: 1))
ctx.fill(CGRect(x: -pw / 2, y: -ph / 2, width: pw, height: ph))
ctx.setShadow(offset: .zero, blur: 0, color: nil)

// the circuit, in pencil-dark ink: a battery, a resistor zigzag and an LED in a loop
ctx.setStrokeColor(CGColor(red: 0.12, green: 0.12, blue: 0.14, alpha: 1))
ctx.setLineWidth(3.2); ctx.setLineCap(.round); ctx.setLineJoin(.round)
let L: CGFloat = -190, R: CGFloat = 190, T: CGFloat = 120, B: CGFloat = -120
ctx.move(to: CGPoint(x: L, y: 10)); ctx.addLine(to: CGPoint(x: L, y: T)); ctx.addLine(to: CGPoint(x: -70, y: T))
var zx: CGFloat = -70   // the resistor
for i in 0..<6 { zx += 22; ctx.addLine(to: CGPoint(x: zx, y: T + (i % 2 == 0 ? 16 : -16))) }
ctx.addLine(to: CGPoint(x: zx + 12, y: T)); ctx.addLine(to: CGPoint(x: R, y: T)); ctx.addLine(to: CGPoint(x: R, y: 30))
ctx.strokePath()
ctx.move(to: CGPoint(x: R - 26, y: 30)); ctx.addLine(to: CGPoint(x: R + 26, y: 30)); ctx.addLine(to: CGPoint(x: R, y: -10)); ctx.closePath()   // the LED
ctx.strokePath()
ctx.move(to: CGPoint(x: R - 26, y: -10)); ctx.addLine(to: CGPoint(x: R + 26, y: -10))
ctx.move(to: CGPoint(x: R, y: -10)); ctx.addLine(to: CGPoint(x: R, y: B)); ctx.addLine(to: CGPoint(x: L, y: B)); ctx.addLine(to: CGPoint(x: L, y: -14))
ctx.strokePath()
ctx.move(to: CGPoint(x: L - 30, y: 10)); ctx.addLine(to: CGPoint(x: L + 30, y: 10))   // the battery: long and short plates
ctx.move(to: CGPoint(x: L - 16, y: -14)); ctx.addLine(to: CGPoint(x: L + 16, y: -14))
ctx.strokePath()
let label = NSAttributedString(string: "R1 68k", attributes: [.font: NSFont(name: "Noteworthy-Bold", size: 26) ?? NSFont.systemFont(ofSize: 26),
                                                               .foregroundColor: NSColor(calibratedWhite: 0.12, alpha: 1)])
let line = CTLineCreateWithAttributedString(label)
ctx.textPosition = CGPoint(x: -60, y: T + 30); CTLineDraw(line, ctx)
ctx.restoreGState()

guard let img = ctx.makeImage(), let dst = CGImageDestinationCreateWithURL(URL(fileURLWithPath: out) as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else { fatalError("no image") }
CGImageDestinationAddImage(dst, img, [kCGImageDestinationLossyCompressionQuality: 0.8] as CFDictionary)
guard CGImageDestinationFinalize(dst) else { fatalError("could not write \(out)") }
print("wrote \(out)")
