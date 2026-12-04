// Draws the app icon (a small flow: start → process → decision, branching out)
// as a 1024×1024 PNG. Usage: swift macos/make-icon.swift <out.png>

import Cocoa

let size: CGFloat = 1024
let out = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "icon.png"

let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size), pixelsHigh: Int(size),
                           bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                           colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)

// macOS icon grid: 824pt rounded square inset in the 1024 canvas.
let inset: CGFloat = 100
let tile = NSRect(x: inset, y: inset, width: size - inset * 2, height: size - inset * 2)
let bg = NSBezierPath(roundedRect: tile, xRadius: 185, yRadius: 185)
NSGradient(starting: NSColor(calibratedWhite: 0.16, alpha: 1),
           ending: NSColor(calibratedWhite: 0.06, alpha: 1))!.draw(in: bg, angle: -90)

let ink = NSColor(calibratedWhite: 0.95, alpha: 1)
let dim = NSColor(calibratedWhite: 0.62, alpha: 1)

// nodes
let a = NSPoint(x: 300, y: 512)            // start
let b = NSPoint(x: 512, y: 512)            // process
let c1 = NSPoint(x: 724, y: 690)           // branches
let c2 = NSPoint(x: 724, y: 512)
let c3 = NSPoint(x: 724, y: 334)

func line(_ p: NSPoint, _ q: NSPoint, _ color: NSColor) {
  let path = NSBezierPath()
  path.move(to: p)
  path.curve(to: q, controlPoint1: NSPoint(x: (p.x + q.x) / 2, y: p.y),
             controlPoint2: NSPoint(x: (p.x + q.x) / 2, y: q.y))
  path.lineWidth = 22
  path.lineCapStyle = .round
  color.setStroke()
  path.stroke()
}
line(a, b, ink)
line(b, c1, dim); line(b, c2, dim); line(b, c3, dim)

func dot(_ p: NSPoint, _ r: CGFloat, _ color: NSColor) {
  color.setFill()
  NSBezierPath(ovalIn: NSRect(x: p.x - r, y: p.y - r, width: r * 2, height: r * 2)).fill()
}
dot(a, 52, ink)
// process node: rounded box
ink.setFill()
NSBezierPath(roundedRect: NSRect(x: b.x - 70, y: b.y - 52, width: 140, height: 104), xRadius: 26, yRadius: 26).fill()
dot(c1, 40, dim); dot(c2, 40, dim); dot(c3, 40, dim)

NSGraphicsContext.restoreGraphicsState()
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
