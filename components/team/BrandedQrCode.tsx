'use client'

import QRCode from 'qrcode'
import React, { useMemo } from 'react'

import { BrandMark } from '@/components/BrandLogo'
import { cn } from '@/lib/utils'

interface BrandedQrCodeProps {
  value: string
  size?: number
  className?: string
  showLogo?: boolean
}

function isInsideFinder(row: number, col: number, matrixSize: number): boolean {
  if (row < 7 && col < 7) return true
  if (row < 7 && col >= matrixSize - 7) return true
  if (row >= matrixSize - 7 && col < 7) return true
  return false
}

/**
 * Renders a crisp vector QR code styled with Yggit's unified theme accent finder eyes
 * and a centered BrandMark protected by Error Correction Level H (30%).
 */
export function BrandedQrCode({ value, size = 164, className, showLogo = true }: BrandedQrCodeProps) {
  const matrix = useMemo(() => {
    const qr = QRCode.create(value, { errorCorrectionLevel: 'H' })
    const count = qr.modules.size
    const data = qr.modules.data
    const halfCutout = showLogo ? Math.max(3, Math.floor(count * 0.115)) : -1
    const center = Math.floor(count / 2)

    const cells: Array<{ r: number; c: number }> = []
    for (let r = 0; r < count; r += 1) {
      for (let c = 0; c < count; c += 1) {
        if (!data[r * count + c]) continue
        if (isInsideFinder(r, c, count)) continue
        if (showLogo && Math.abs(r - center) <= halfCutout && Math.abs(c - center) <= halfCutout) continue
        cells.push({ r, c })
      }
    }

    return { count, cells }
  }, [value, showLogo])

  const finderCoords: Array<[number, number]> = [
    [0, 0],
    [0, matrix.count - 7],
    [matrix.count - 7, 0],
  ]

  const accentEyeColor = 'color-mix(in oklab, var(--accent) 88%, #064e3b)'
  const moduleColor = 'color-mix(in oklab, #0f172a 86%, var(--accent))'

  return (
    <div
      className={cn('relative inline-flex shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-white p-2.5 shadow-xs', className)}
      style={{ width: size, height: size }}
    >
      <svg viewBox={`0 0 ${matrix.count} ${matrix.count}`} width="100%" height="100%" shapeRendering="geometricPrecision" role="img" aria-label="Two-factor authentication QR code">
        <rect x={0} y={0} width={matrix.count} height={matrix.count} fill="#ffffff" />

        {/* Three theme-accent finder patterns with crisp rounded geometry */}
        {finderCoords.map(([topRow, leftCol]) => (
          <g key={`${topRow}-${leftCol}`}>
            <rect x={leftCol} y={topRow} width={7} height={7} rx={1.35} fill={accentEyeColor} />
            <rect x={leftCol + 1} y={topRow + 1} width={5} height={5} rx={0.85} fill="#ffffff" />
            <rect x={leftCol + 2} y={topRow + 2} width={3} height={3} rx={0.65} fill={accentEyeColor} />
          </g>
        ))}

        {/* Data modules with soft rounded corners */}
        {matrix.cells.map(({ r, c }) => (
          <rect key={`${r}-${c}`} x={c + 0.06} y={r + 0.06} width={0.88} height={0.88} rx={0.26} fill={moduleColor} />
        ))}
      </svg>

      {showLogo ? (
        <div
          className="pointer-events-none absolute flex items-center justify-center rounded-lg border border-accent/25 bg-white p-1 shadow-xs"
          style={{ width: '24%', height: '24%' }}
          aria-hidden="true"
        >
          <BrandMark className="h-full w-full rounded-sm object-contain" />
        </div>
      ) : null}
    </div>
  )
}
