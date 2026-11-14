// AI features (drawing reading, process planning, NC programs) cost money per call: only companies with the
// "ai" module may use them. Outside a company (scripts) the server's own configuration decides.
import { maybeTenant } from './context'

export const aiModuleOn = () => {
  const t = maybeTenant()
  return !t || t.modules.has('ai')
}
