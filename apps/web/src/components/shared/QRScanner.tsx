import React, { useEffect, useRef, useState } from 'react'
// The scanner library (~1 MB of source) loads only when the camera is started, not with the operator's screen
import type { Html5Qrcode } from 'html5-qrcode'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Camera, CameraOff } from 'lucide-react'

interface QRScannerProps {
  onScan: (text: string) => void
  onError?: (error: string) => void
}

export function QRScanner({ onScan, onError }: QRScannerProps) {
  const [isScanning, setIsScanning] = useState(false)
  const [manualInput, setManualInput] = useState('')
  const [cameraError, setCameraError] = useState(false)
  const scannerRef = useRef<Html5Qrcode | null>(null)
  const containerId = 'qr-scanner-container'

  useEffect(() => {
    return () => {
      if (scannerRef.current && isScanning) {
        scannerRef.current.stop().catch(() => {})
      }
    }
  }, [isScanning])

  const startScanning = async () => {
    try {
      const { Html5Qrcode: Scanner } = await import('html5-qrcode')
      const scanner = new Scanner(containerId)
      scannerRef.current = scanner
      await scanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 250, height: 250 } },
        (decodedText) => {
          onScan(decodedText)
          stopScanning()
        },
        () => {}
      )
      setIsScanning(true)
      setCameraError(false)
    } catch {
      setCameraError(true)
      onError?.('Camera not available')
    }
  }

  const stopScanning = async () => {
    if (scannerRef.current) {
      try {
        await scannerRef.current.stop()
      } catch { /* already stopped */ }
    }
    setIsScanning(false)
  }

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (manualInput.trim()) {
      onScan(manualInput.trim())
      setManualInput('')
    }
  }

  return (
    <div className="space-y-4">
      <div id={containerId} className={isScanning ? 'w-full' : 'hidden'} />

      <div className="flex gap-2">
        {!isScanning ? (
          <Button onClick={startScanning} className="flex-1" disabled={cameraError}>
            <Camera className="mr-2 h-4 w-4" />
            Start QR Scanner
          </Button>
        ) : (
          <Button onClick={stopScanning} variant="outline" className="flex-1">
            <CameraOff className="mr-2 h-4 w-4" />
            Stop Scanner
          </Button>
        )}
      </div>

      {(cameraError || !isScanning) && (
        <form onSubmit={handleManualSubmit} className="flex gap-2">
          <Input
            placeholder="Or enter job card number manually..."
            value={manualInput}
            onChange={(e) => setManualInput(e.target.value)}
          />
          <Button type="submit" variant="outline">
            Go
          </Button>
        </form>
      )}

      {cameraError && (
        <p className="text-sm text-muted-foreground">
          Camera not available. Please enter the job card number manually.
        </p>
      )}
    </div>
  )
}
