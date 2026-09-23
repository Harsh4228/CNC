import QRCode from 'qrcode'
import { env } from '../config/env'

export const generateQR = async (data: string): Promise<string> =>
  QRCode.toDataURL(data, {
    errorCorrectionLevel: 'M',
    width: 300,
    margin: 2,
  })

export const generateJobCardQR = async (jcNo: string): Promise<string> =>
  generateQR(`${env.CORS_ORIGIN}/shopfloor/scan/${jcNo}`)
