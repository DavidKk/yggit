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
// 8x supersampled white circular badge (35px / 17.5pt diameter) punched out directly by the authentic World Tree LOGO silhouette (.destinationOut).
let traySize = 44.0
let superScale = 8.0
let hiTraySize = traySize * superScale
guard let hiTrayCtx = CGContext(
  data: nil,
  width: Int(hiTraySize),
  height: Int(hiTraySize),
  bitsPerComponent: 8,
  bytesPerRow: Int(hiTraySize) * 4,
  space: colorSpace,
  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
) else {
  fputs("Failed to allocate supersampled tray CGContext\\n", stderr)
  exit(1)
}
hiTrayCtx.interpolationQuality = .high
hiTrayCtx.setAllowsAntialiasing(true)
hiTrayCtx.setShouldAntialias(true)

let hiTrayNsCtx = NSGraphicsContext(cgContext: hiTrayCtx, flipped: false)
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = hiTrayNsCtx

let discRadius = 17.5 * superScale
let discRect = NSRect(x: hiTraySize / 2.0 - discRadius, y: hiTraySize / 2.0 - discRadius, width: discRadius * 2.0, height: discRadius * 2.0)
let discPath = NSBezierPath(ovalIn: discRect)
NSColor.white.setFill()
discPath.fill()

// Carve the authentic World Tree LOGO alpha silhouette directly out of the white disc (3 passes to crisp fine branches & roots)
let knockoutSize = discRadius * 2.0 * 0.98
let knockoutRect = NSRect(x: (hiTraySize - knockoutSize) / 2.0, y: (hiTraySize - knockoutSize) / 2.0, width: knockoutSize, height: knockoutSize)
for _ in 0..<3 {
  srcImage.draw(
    in: knockoutRect,
    from: NSRect(origin: .zero, size: srcImage.size),
    operation: .destinationOut,
    fraction: 1.0
  )
}
NSGraphicsContext.restoreGraphicsState()

guard let hiTrayCg = hiTrayCtx.makeImage(),
      let trayCtx = CGContext(
        data: nil,
        width: Int(traySize),
        height: Int(traySize),
        bitsPerComponent: 8,
        bytesPerRow: Int(traySize) * 4,
        space: colorSpace,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
      ) else {
  fputs("Failed to downsample tray CGContext\\n", stderr)
  exit(1)
}
trayCtx.interpolationQuality = .high
trayCtx.draw(hiTrayCg, in: CGRect(x: 0, y: 0, width: traySize, height: traySize))

if let trayCg = trayCtx.makeImage() {
  let trayRep = NSBitmapImageRep(cgImage: trayCg)
  if let trayPng = trayRep.representation(using: .png, properties: [:]) {
    try trayPng.write(to: URL(fileURLWithPath: trayDstPath))
    print("[generate-app-icon] wrote 44x44 white circular LOGO-silhouette knockout tray icon -> \\(trayDstPath)")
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
