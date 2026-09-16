import QRCode from 'qrcode'
import { env } from '../config/env'

export const generateQR = async (data: string): Promise<string> => {
  const base64 = await QRCode.toDataURL(data, {
    errorCorrectionLevel: 'M',
    width: 300,
    margin: 2,
  })
  return base64
}

export const generateJobCardQR = async (jcNo: string): Promise<string> => {
  const url = `${env.CORS_ORIGIN}/shopfloor/scan/${jcNo}`
  return generateQR(url)
}
