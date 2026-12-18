/**
 * Setup step: what the programmer fixes before choosing operations. Stock and cutting values, the machine and its control,
 * where zero is and which work offset holds it, climb or conventional milling, and the lathe extras. Advanced groups are folded.
 */
import { FormField } from '@/components/shared/FormField'
import type { CamSettings } from '@/lib/camSettings'
import { CamSettingsPanel } from './CamSettingsPanel'
import { Fold, Panel, SELECT } from './CamUi'
import { LatheOptions, type LatheExtra } from './LatheOptions'
import { FixturesPanel, StockPanel } from './ModelEditor'
import type { ModelEdits, SetPlacer } from './useModelEdits'
import type { HandState } from './useHandState'
import { ZeroPanel } from './ZeroPanel'

export function SetupStep({ settings, turned, onChange, hand, extra, onExtra, edits, setPlacer }: {
  settings: CamSettings; turned: boolean; onChange: (s: CamSettings) => void; hand: HandState; extra: LatheExtra; onExtra: (e: LatheExtra) => void
  edits: ModelEdits; setPlacer: SetPlacer
}) {
  return (
    <div className="min-w-0 space-y-4">
      <Panel title="Where zero is (milling)" help="Zero is the point on the part that every position in the program is measured from. You touch it off on the machine.">
        <div className="space-y-3">
          <ZeroPanel zero={hand.zero} onChange={hand.changeZero} features={hand.features} block={!hand.shape?.frame.turned} picking={hand.zeroPick} onPick={hand.setZeroPick}
            point={hand.pickedPoint} onUsePoint={hand.usePoint} />
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Work offset" hint="Set the same offset on the machine to the zero above">
              <select id="work-offset" className={SELECT} value={hand.offset} onChange={e => hand.changeOffset(Number(e.target.value))}>
                {[54, 55, 56, 57, 58, 59].map(n => <option key={n} value={n}>G{n}</option>)}
              </select>
            </FormField>
            <label className="flex min-h-10 items-center gap-2 self-end text-sm">
              <input type="checkbox" checked={hand.conventional} onChange={e => hand.changeConventional(e.target.checked)} />
              Conventional milling of walls, steps and chamfers
            </label>
          </div>
          <p className="text-xs text-muted-foreground">Climb milling (the default) cuts counter clockwise round a pocket and leaves the better finish on a rigid machine.</p>
        </div>
      </Panel>
      <StockPanel edits={edits} />
      <Fold title="Fixtures" summary="vice, chuck, jaws, clamps: drawn on the model and checked"><FixturesPanel edits={edits} frame={hand.shape?.frame} setPlacer={setPlacer} /></Fold>
      <CamSettingsPanel settings={settings} turned={turned} onChange={onChange} />
      {turned && (
        <Fold title="Lathe extras" summary="part off, live tooling, centre drill, face grooves, zero per end">
          <LatheOptions extra={extra} onChange={onExtra} />
        </Fold>
      )}
    </div>
  )
}
