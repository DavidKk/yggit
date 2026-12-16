#!/usr/bin/env node
/**
 * Composite `public/icon.png` onto an Apple-HIG 1024x1024 white continuous-curvature squircle tile
 * (`src-tauri/icons/app-icon-source.png`) and regenerate all Tauri platform icons (`icon.icns`, `icon.ico`, PNGs).
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '../..')
const srcIcon = path.join(root, 'public', 'icon.png')
const outSource = path.join(root, 'src-tauri', 'icons', 'app-icon-source.png')
const outTrayIcon = path.join(root, 'src-tauri', 'icons', 'tray-icon.png')

const swiftScript = `
import AppKit
import CoreGraphics
import Foundation

let srcPath = CommandLine.arguments[1]
let dstPath = CommandLine.arguments[2]
let trayDstPath = CommandLine.arguments[3]

guard let srcImage = NSImage(contentsOfFile: srcPath) else {
  fputs("Failed to load source icon at \\(srcPath)\\n", stderr)
  exit(1)
}

let canvasSize = 1024.0
let tileSize = 824.0
let tileOrigin = (canvasSize - tileSize) / 2.0 // 100px Apple HIG outer margin
let cornerRadius = 185.4 // ~22.5% Apple macOS icon corner proportion

let colorSpace = CGColorSpace(name: CGColorSpace.sRGB)!
guard let ctx = CGContext(
  data: nil,
  width: Int(canvasSize),
  height: Int(canvasSize),
  bitsPerComponent: 8,
  bytesPerRow: 0,
  space: colorSpace,
  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
) else {
  fputs("Failed to allocate CGContext\\n", stderr)
  exit(1)
}

ctx.interpolationQuality = .high

// Build continuous-curvature rounded rect path via NSGraphicsContext
let nsCtx = NSGraphicsContext(cgContext: ctx, flipped: false)
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = nsCtx

let tileRect = NSRect(x: tileOrigin, y: tileOrigin, width: tileSize, height: tileSize)
let tilePath = NSBezierPath(roundedRect: tileRect, xRadius: cornerRadius, yRadius: cornerRadius)

// 1. Subtle macOS HIG ambient drop shadow + white tile fill
ctx.saveGState()
ctx.setShadow(
  offset: CGSize(width: 0, height: -10),
  blur: 24,
  color: NSColor(calibratedWhite: 0.0, alpha: 0.18).cgColor
)
NSColor.white.setFill()
tilePath.fill()
ctx.restoreGState()

// 2. Clip artwork to the white squircle and composite centered World Tree emblem
ctx.saveGState()
tilePath.addClip()
NSColor.white.setFill()
tilePath.fill()

let artSize = 716.0
let artOrigin = (canvasSize - artSize) / 2.0
let artRect = NSRect(x: artOrigin, y: artOrigin, width: artSize, height: artSize)
srcImage.draw(
  in: artRect,
  from: NSRect(origin: .zero, size: srcImage.size),
  operation: .sourceOver,
  fraction: 1.0
)
ctx.restoreGState()

// 3. Crisp hairline border so the white card stays defined against light wallpapers/Finder windows
NSColor(calibratedWhite: 0.0, alpha: 0.06).setStroke()
tilePath.lineWidth = 2.0
tilePath.stroke()

NSGraphicsContext.restoreGraphicsState()

guard let cgOut = ctx.makeImage() else {
  fputs("Failed to make output CGImage\\n", stderr)
  exit(1)
}
let rep = NSBitmapImageRep(cgImage: cgOut)
guard let pngData = rep.representation(using: .png, properties: [:]) else {
  fputs("Failed to encode PNG\\n", stderr)
  exit(1)
}
try pngData.write(to: URL(fileURLWithPath: dstPath))
print("[generate-app-icon] wrote 1024x1024 white squircle icon -> \\(dstPath)")

// Also generate a crisp 44x44 (22pt @2x) Apple-HIG template tray icon:
// White circular badge (33px / 16.5pt diameter) with bold negative-space World Tree & Git-branch knockout.
let traySize = 44.0
guard let trayCtx = CGContext(
  data: nil,
  width: Int(traySize),
  height: Int(traySize),
  bitsPerComponent: 8,
  bytesPerRow: 0,
  space: colorSpace,
  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
) else {
  fputs("Failed to allocate tray CGContext\\n", stderr)
  exit(1)
}
trayCtx.interpolationQuality = .high
trayCtx.setAllowsAntialiasing(true)
trayCtx.setShouldAntialias(true)

let trayNsCtx = NSGraphicsContext(cgContext: trayCtx, flipped: false)
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = trayNsCtx

// 1. Outer solid white disc (center: 22,22; radius: 16.5 -> 16.5pt @2x Apple HIG menu bar badge)
let cx = 22.0
let cy = 22.0
let discRadius = 16.5
let discRect = NSRect(x: cx - discRadius, y: cy - discRadius, width: discRadius * 2.0, height: discRadius * 2.0)
let discPath = NSBezierPath(ovalIn: discRect)
NSColor.white.setFill()
discPath.fill()

// 2. Carve out geometric World Tree + Git branch silhouette in transparent negative space (.clear)
trayCtx.setBlendMode(.clear)
NSColor.black.setStroke()
NSColor.black.setFill()

func strokeCurve(_ build: (NSBezierPath) -> Void, width: CGFloat) {
  let p = NSBezierPath()
  p.lineCapStyle = .round
  p.lineJoinStyle = .round
  p.lineWidth = width
  build(p)
  p.stroke()
}

// Canopy overarching crown arc (umbrella of Yggdrasil framing the Y-branches)
strokeCurve({ p in
  p.move(to: NSPoint(x: 11.8, y: 24.4))
  p.curve(
    to: NSPoint(x: 32.2, y: 24.4),
    controlPoint1: NSPoint(x: 14.0, y: 34.8),
    controlPoint2: NSPoint(x: 30.0, y: 34.8)
  )
}, width: 2.6)

// Central trunk rising from root base up into the crown apex
strokeCurve({ p in
  p.move(to: NSPoint(x: 22.0, y: 11.8))
  p.line(to: NSPoint(x: 22.0, y: 30.8))
}, width: 2.9)

// Bold Y-shaped Git-branch boughs spreading from trunk into left & right canopy
strokeCurve({ p in
  p.move(to: NSPoint(x: 22.0, y: 19.8))
  p.curve(
    to: NSPoint(x: 14.6, y: 26.8),
    controlPoint1: NSPoint(x: 19.6, y: 22.4),
    controlPoint2: NSPoint(x: 17.0, y: 24.8)
  )
  p.move(to: NSPoint(x: 22.0, y: 19.8))
  p.curve(
    to: NSPoint(x: 29.4, y: 26.8),
    controlPoint1: NSPoint(x: 24.4, y: 22.4),
    controlPoint2: NSPoint(x: 27.0, y: 24.8)
  )
}, width: 2.5)

// Grounded Yggdrasil root arcs flaring symmetrically at the base
strokeCurve({ p in
  p.move(to: NSPoint(x: 22.0, y: 14.8))
  p.curve(
    to: NSPoint(x: 14.8, y: 11.4),
    controlPoint1: NSPoint(x: 19.8, y: 12.8),
    controlPoint2: NSPoint(x: 17.2, y: 11.8)
  )
  p.move(to: NSPoint(x: 22.0, y: 14.8))
  p.curve(
    to: NSPoint(x: 29.2, y: 11.4),
    controlPoint1: NSPoint(x: 24.2, y: 12.8),
    controlPoint2: NSPoint(x: 26.8, y: 11.8)
  )
}, width: 2.4)

trayCtx.setBlendMode(.normal)
NSGraphicsContext.restoreGraphicsState()
if let trayCg = trayCtx.makeImage() {
  let trayRep = NSBitmapImageRep(cgImage: trayCg)
  if let trayPng = trayRep.representation(using: .png, properties: [:]) {
    try trayPng.write(to: URL(fileURLWithPath: trayDstPath))
    print("[generate-app-icon] wrote 44x44 white circular knockout tray icon -> \\(trayDstPath)")
  }
}
`

fs.mkdirSync(path.dirname(outSource), { recursive: true })
const tmpSwift = path.join(os.tmpdir(), `yggit-icon-${process.pid}.swift`)
try {
  fs.writeFileSync(tmpSwift, swiftScript, 'utf8')
  execFileSync('swift', [tmpSwift, srcIcon, outSource, outTrayIcon], { stdio: 'inherit' })
} finally {
  fs.rmSync(tmpSwift, { force: true })
}

execFileSync('pnpm', ['exec', 'tauri', 'icon', outSource], { cwd: root, stdio: 'inherit' })
fs.rmSync(outSource, { force: true })
console.log('[generate-app-icon] regenerated all src-tauri/icons/* with white background')
