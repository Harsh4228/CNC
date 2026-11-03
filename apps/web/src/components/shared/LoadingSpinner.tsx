import { MachineLoader } from './MachineLoader'

interface LoadingSpinnerProps {
  label?: string
  className?: string
  size?: 'sm' | 'md' | 'lg'
}

export function LoadingSpinner({ label, className, size = 'md' }: LoadingSpinnerProps) {
  return <MachineLoader label={label} className={className} size={size} />
}
