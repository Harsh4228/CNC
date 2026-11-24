import { useState, useEffect } from 'react'
import { UserAvatar } from '@/components/shared/UserAvatar'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { NumPad } from '@/components/auth/NumPad'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { BrandLogo } from '@/components/shared/BrandLogo'
import { authApi } from '@/lib/api'
import { startSession } from '@/lib/session'
import { cn } from '@/lib/utils'
import { CompanyGate } from '@/components/shared/CompanyGate'
import { LanguageSwitch } from '@/components/shopfloor/LanguageSwitch'
import { useT } from '@/lib/i18n'

type Machine = { id: string; code: string; name: string; machineType: string; currentStatus: string }
type Operator = { id: string; code: string; name: string; designation?: string; photoUrl?: string | null }

const STATUS_COLOR: Record<string, string> = {
  RUNNING: 'bg-emerald-500',
  IDLE: 'bg-slate-400',
  BREAKDOWN: 'bg-red-500',
  MAINTENANCE: 'bg-amber-500',
  OFFLINE: 'bg-slate-300',
}

export default function TabletLogin() {
  return (
    <CompanyGate subject="this tablet">
      {(company, change) => <TabletSignIn companyName={company.name} onChangeCompany={change} />}
    </CompanyGate>
  )
}

function TabletSignIn({ companyName, onChangeCompany }: { companyName: string; onChangeCompany: () => void }) {
  const navigate = useNavigate()
  const t = useT()
  const [step, setStep] = useState(1)
  const [machines, setMachines] = useState<Machine[]>([])
  const [operators, setOperators] = useState<Operator[]>([])
  const [machinesLoading, setMachinesLoading] = useState(true)
  const [operatorsLoading, setOperatorsLoading] = useState(false)
  const [selectedMachine, setSelectedMachine] = useState<Machine | null>(null)
  const [selectedOperator, setSelectedOperator] = useState<Operator | null>(null)
  const [machinePin, setMachinePin] = useState('')
  const [loading, setLoading] = useState(false)
  const [pinError, setPinError] = useState<string | null>(null)
  const [fetchError, setFetchError] = useState<string | null>(null)

  useEffect(() => {
    authApi.tabletMachines()
      .then(setMachines)
      .catch(() => setFetchError(t('login.machinesFailed')))
      .finally(() => setMachinesLoading(false))
    // Once when the screen opens; a language switch must not reload the list
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (step === 3) {
      setOperatorsLoading(true)
      setFetchError(null)
      authApi.tabletOperators()
        .then(setOperators)
        .catch(() => setFetchError(t('login.operatorsFailed')))
        .finally(() => setOperatorsLoading(false))
    }
    // t only changes the words of the message
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step])

  const pickMachine = (m: Machine) => {
    setSelectedMachine(m)
    setPinError(null)
    setStep(2)
  }

  const verifyMachinePin = async (pin: string) => {
    setMachinePin(pin)
    setStep(3)
  }

  const pickOperator = (op: Operator) => {
    setSelectedOperator(op)
    setPinError(null)
    setStep(4)
  }

  const verifyOperatorPin = async (pin: string) => {
    if (!selectedMachine || !selectedOperator) return
    setLoading(true)
    setPinError(null)
    try {
      const response = await authApi.tabletLogin(selectedMachine.id, machinePin, selectedOperator.id, pin)
      startSession(response)
      // Remember the machine so OperatorHome/OperatorLayout can display it
      if (selectedMachine) {
        try {
          sessionStorage.setItem('tablet-machine-id', selectedMachine.id)
          sessionStorage.setItem('tablet-machine-code', selectedMachine.code)
          sessionStorage.setItem('tablet-machine-name', selectedMachine.name)
        } catch { /* private mode: the machine just isn't shown */ }
      }
      navigate('/shopfloor')
    } catch (err: any) {
      setPinError(err?.response?.data?.message || t('login.invalidPin'))
      setLoading(false)
    }
  }

  const goBack = () => {
    setPinError(null)
    setStep(s => Math.max(1, s - 1))
  }

  return (
    <div lang={t.lang} className="tablet-login min-h-dvh min-w-0 bg-background text-foreground flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 border-b border-t-4 border-t-primary bg-card px-4 py-4 sm:px-6">
        {step > 1 ? (
          <Button variant="ghost" size="sm" onClick={goBack} className="gap-1">
            <ArrowLeft className="h-4 w-4" /> {t('common.back')}
          </Button>
        ) : (
          <Button variant="ghost" size="sm" onClick={onChangeCompany} className="text-xs text-muted-foreground" title={t('login.changeCompanyHint')}>
            {t('login.changeCompany')}
          </Button>
        )}
        <div className="flex min-w-0 flex-col items-center">
          <BrandLogo className="h-10 max-w-[160px]" />
          <span className="truncate text-xs text-muted-foreground">{companyName}</span>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1.5 sm:flex-row sm:items-center sm:gap-3">
          <div aria-live="polite" className="rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">{t('login.step', { step })}</div>
          <LanguageSwitch />
        </div>
      </div>

      {/* Body */}
      <div key={step} className={cn(
        'app-panel-enter flex-1 flex min-w-0 flex-col items-center px-4 py-8 mx-auto w-full sm:px-6',
        step === 1 || step === 3 ? 'max-w-5xl' : 'max-w-lg',
      )}>
        {/* Step 1: Pick Machine */}
        {step === 1 && (
          <>
            <h1 className="text-center text-2xl font-bold mb-1">{t('login.selectMachine')}</h1>
            <p className="text-muted-foreground text-sm mb-6">{t('login.selectMachineHint')}</p>
            {fetchError && <p className="text-destructive text-sm mb-4">{fetchError}</p>}
            {machinesLoading && !fetchError && (
              <MachineLoader label={t('login.loadingMachines')} size="sm" className="min-h-48" />
            )}
            {!machinesLoading && !fetchError && machines.length === 0 && (
              <p className="py-6 text-sm text-muted-foreground">{t('login.noMachines')}</p>
            )}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 w-full">
              {machines.map(m => (
                <button
                  key={m.id}
                  onClick={() => pickMachine(m)}
                  className="operator-choice min-h-28 min-w-0 rounded-xl border bg-card text-foreground shadow-sm flex flex-col items-center
                             justify-center gap-1 hover:border-primary hover:bg-primary/5 text-center p-4 relative"
                >
                  <div className={cn('absolute top-2.5 right-2.5 h-2.5 w-2.5 rounded-full', STATUS_COLOR[m.currentStatus] ?? 'bg-slate-400')} />
                  <span className="font-mono text-xs text-muted-foreground">{m.code}</span>
                  <span className="max-w-full break-words font-semibold text-base leading-tight">{m.name}</span>
                </button>
              ))}
            </div>
            <p className="mt-8 text-xs text-muted-foreground text-center">
              {t('login.officeStaff')}{' '}
              <a href="/login" className="rounded-sm font-semibold text-primary underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">{t('login.signInHere')}</a>
            </p>
          </>
        )}

        {/* Step 2: Machine PIN */}
        {step === 2 && selectedMachine && (
          <>
            <h1 className="text-2xl font-bold mb-1">{t('login.machinePin')}</h1>
            <p className="text-muted-foreground text-sm mb-8">
              <span className="font-mono font-semibold">{selectedMachine.code}</span>
              {' · '}{selectedMachine.name}
            </p>
            <NumPad onComplete={verifyMachinePin} loading={loading} error={pinError} label={t('login.machinePinLabel')} />
            <p className="mt-6 max-w-xs text-center text-sm text-muted-foreground">{t('login.forgotMachinePin')}</p>
          </>
        )}

        {/* Step 3: Pick Operator */}
        {step === 3 && (
          <>
            <h1 className="text-2xl font-bold mb-1">{t('login.whoAreYou')}</h1>
            <p className="text-muted-foreground text-sm mb-6">{t('login.whoAreYouHint')}</p>
            {fetchError && <p className="text-destructive text-sm mb-4">{fetchError}</p>}
            {operatorsLoading && !fetchError && (
              <MachineLoader label={t('login.loadingOperators')} size="sm" className="min-h-48" />
            )}
            {!operatorsLoading && !fetchError && operators.length === 0 && (
              <p className="py-6 text-sm text-muted-foreground">{t('login.noOperators')}</p>
            )}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 w-full">
              {operators.map(op => (
                <button
                  key={op.id}
                  onClick={() => pickOperator(op)}
                  className="operator-choice min-h-24 min-w-0 rounded-xl border bg-card text-foreground shadow-sm flex flex-col items-center
                             justify-center gap-1 hover:border-primary hover:bg-primary/5 text-center p-4"
                >
                  <UserAvatar name={op.name} photo={op.photoUrl} className="mb-1 h-12 w-12 text-sm" />
                  <span className="max-w-full break-words font-semibold text-base leading-tight">{op.name}</span>
                  {op.designation && (
                    <span className="text-xs text-muted-foreground">{op.designation}</span>
                  )}
                </button>
              ))}
            </div>
          </>
        )}

        {/* Step 4: Operator PIN */}
        {step === 4 && selectedOperator && (
          <>
            <h1 className="text-2xl font-bold mb-1">{t('login.yourPin')}</h1>
            <p className="text-muted-foreground text-sm mb-8 font-semibold">{selectedOperator.name}</p>
            {loading && (
              <div className="flex items-center gap-2 text-muted-foreground mb-4">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span className="text-sm">{t('login.signingIn')}</span>
              </div>
            )}
            <NumPad onComplete={verifyOperatorPin} loading={loading} error={pinError} label={t('login.yourPinLabel')} />
            <p className="mt-6 max-w-xs text-center text-sm text-muted-foreground">{t('login.forgotPin')}</p>
          </>
        )}
      </div>
    </div>
  )
}
