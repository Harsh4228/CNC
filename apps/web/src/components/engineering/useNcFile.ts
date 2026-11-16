import { useQuery } from '@tanstack/react-query'
import { getFileUrl } from '@/lib/utils'

/**
 * The text of a version's NC file and the CAM placeholders still in it. Shared by the viewer and the version
 * page (simulation can only pass, and the version only be proven, once every placeholder is filled).
 */
export function useNcFile(versionId: string, filePath: string | null) {
  const fileUrl = getFileUrl(filePath)
  const query = useQuery({
    queryKey: ['gcode-file', versionId, filePath],
    queryFn: async () => {
      if (!fileUrl) return ''
      // The files cookie opens /uploads; sent also when the API is on another origin (development)
      const res = await fetch(fileUrl, { credentials: 'include' })
      if (!res.ok) throw new Error(`Failed to load file: ${res.statusText}`)
      return res.text()
    },
    enabled: !!fileUrl,
    staleTime: 60_000,
  })
  const openPlaceholders = [...(query.data ?? '').matchAll(/NEEDS_CAM_PLACEHOLDER id=(\S+)/g)].map(m => m[1])
  return { ...query, openPlaceholders }
}
