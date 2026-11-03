import { useRef } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { motion, useInView } from 'framer-motion'
import {
  ArrowRight, CheckCircle2, Cpu, Activity, BarChart3,
  Layers, Gauge, ShieldCheck, Zap, Users,
} from 'lucide-react'
import { useAuth } from '@/hooks/useAuth'
import { homePathFor } from '@/hooks/usePermissions'

/* ── Animate on scroll helper ─────────────── */
function FadeUp({ children, delay = 0, className = '' }: { children: React.ReactNode; delay?: number; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const inView = useInView(ref, { once: true, margin: '-60px' })
  return (
    <motion.div
      ref={ref}
      initial={{ opacity: 0, y: 28 }}
      animate={inView ? { opacity: 1, y: 0 } : {}}
      transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1], delay }}
      className={className}
    >
      {children}
    </motion.div>
  )
}

/* ── Animated CNC Machine SVG ─────────────── */
function CNCMachine() {
  return (
    <svg viewBox="0 0 320 260" fill="none" xmlns="http://www.w3.org/2000/svg" className="w-full max-w-sm mx-auto">
      {/* Machine bed */}
      <rect x="20" y="180" width="280" height="40" rx="4" fill="#1a3d7a" opacity="0.15" />
      <rect x="30" y="175" width="260" height="10" rx="2" fill="#1a3d7a" opacity="0.25" />

      {/* Column */}
      <rect x="130" y="60" width="60" height="120" rx="4" fill="#1a3d7a" opacity="0.12" />
      <rect x="140" y="55" width="40" height="8" rx="2" fill="#1a3d7a" opacity="0.3" />

      {/* Spindle head */}
      <motion.g
        animate={{ y: [0, 20, 0] }}
        transition={{ duration: 3.5, repeat: Infinity, ease: 'easeInOut' }}
      >
        <rect x="148" y="90" width="24" height="60" rx="3" fill="#1a3d7a" opacity="0.4" />
        {/* Tool bit */}
        <polygon points="160,148 153,170 167,170" fill="#1a3d7a" opacity="0.6" />
        {/* Spindle ring */}
        <circle cx="160" cy="120" r="14" fill="none" stroke="#1a3d7a" strokeWidth="2" opacity="0.5" />

        {/* Rotating cross (spindle) */}
        <motion.g
          style={{ transformOrigin: '160px 120px' }}
          animate={{ rotate: 360 }}
          transition={{ duration: 1.2, repeat: Infinity, ease: 'linear' }}
        >
          <line x1="160" y1="108" x2="160" y2="132" stroke="#123F80" strokeWidth="2.5" strokeLinecap="round" />
          <line x1="148" y1="120" x2="172" y2="120" stroke="#123F80" strokeWidth="2.5" strokeLinecap="round" />
        </motion.g>
      </motion.g>

      {/* Workpiece on table */}
      <rect x="90" y="168" width="80" height="12" rx="2" fill="#26963B" opacity="0.4" />
      <rect x="100" y="162" width="60" height="8" rx="2" fill="#26963B" opacity="0.25" />

      {/* Cutting sparks */}
      {[0, 1, 2].map((i) => (
        <motion.circle
          key={i}
          cx={152 + i * 8}
          cy={170}
          r={1.5}
          fill="#f59e0b"
          animate={{
            cx: [152 + i * 8, 140 + i * 15, 155 + i * 5],
            cy: [170, 185, 195],
            opacity: [0, 1, 0],
            r: [1.5, 2.5, 0],
          }}
          transition={{ duration: 0.8, repeat: Infinity, delay: i * 0.25, ease: 'easeOut' }}
        />
      ))}

      {/* X-axis rail */}
      <rect x="60" y="178" width="200" height="4" rx="2" fill="#1a3d7a" opacity="0.2" />

      {/* Chip conveyor motion */}
      <motion.line
        x1="60" y1="193" x2="260" y2="193"
        stroke="#26963B" strokeWidth="1.5" strokeDasharray="6 4" opacity="0.4"
        animate={{ strokeDashoffset: [0, -20] }}
        transition={{ duration: 0.8, repeat: Infinity, ease: 'linear' }}
      />

      {/* Status lights */}
      <motion.circle cx="270" cy="80" r="5" fill="#26963B"
        animate={{ opacity: [1, 0.4, 1] }}
        transition={{ duration: 1.4, repeat: Infinity }}
      />
      <circle cx="258" cy="80" r="5" fill="#1a3d7a" opacity="0.25" />
      <circle cx="246" cy="80" r="5" fill="#f59e0b" opacity="0.3" />

      {/* Control panel */}
      <rect x="240" y="90" width="40" height="55" rx="3" fill="#1a3d7a" opacity="0.1" stroke="#1a3d7a" strokeWidth="1" strokeOpacity="0.2" />
      {[0,1,2,3].map(i => (
        <rect key={i} x="246" y={98 + i * 11} width="28" height="6" rx="1" fill="#1a3d7a" opacity="0.15" />
      ))}

      {/* Screen glow */}
      <motion.rect x="243" y="95" width="34" height="22" rx="2"
        fill="#123F80" opacity="0.08"
        animate={{ opacity: [0.08, 0.18, 0.08] }}
        transition={{ duration: 2, repeat: Infinity }}
      />
    </svg>
  )
}

/* ── Main ─────────────────────────────────── */
export default function Home() {
  const { isAuthenticated, user } = useAuth()

  // Authenticated users skip the homepage and go to their dashboard
  if (isAuthenticated && user && !user.mustChangePassword) {
    return <Navigate to={homePathFor(user)} replace />
  }

  const services = [
    { icon: Cpu, title: 'VMC Machining', desc: 'Vertical Machining Centre operations with real-time spindle monitoring, tool life tracking and OEE dashboards.' },
    { icon: Activity, title: 'CNC Turning', desc: 'Live job card tracking for turning centres — cycle time, first-off approval, and piece traceability built in.' },
    { icon: ShieldCheck, title: 'Quality Management', desc: 'In-process inspections, NCR, CAPA and piece-level traceability from raw material to finished dispatch.' },
  ]

  const features = [
    'Live machine status board with OEE — updated every 10 s',
    'Tablet PIN login built for gloved operators',
    'Full piece traceability — raw material to dispatch',
    'Integrated stores, toolroom, maintenance & HR',
    'Cutting insert inventory with reorder alerts',
    'Customer portal with quotation and delivery tracking',
  ]

  const stats = [
    { value: '20+', label: 'Modules covered' },
    { value: '100%', label: 'Traceability' },
    { value: 'Real-time', label: 'Machine status' },
  ]

  return (
    <div className="min-h-screen bg-white text-foreground overflow-x-hidden">

      {/* ── Nav bar ──────────────────────────────── */}
      <header className="fixed top-0 left-0 right-0 z-50 flex h-16 items-center justify-between px-6 bg-white/90 backdrop-blur border-b border-border">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-md bg-sidebar flex items-center justify-center text-white text-[10px] font-bold tracking-wider">
            CNC
          </div>
          <span className="font-semibold text-foreground" style={{ fontFamily: 'Poppins, sans-serif' }}>CNC MES</span>
        </div>
        <Link
          to="/login"
          className="inline-flex items-center gap-1.5 rounded-lg bg-sidebar px-4 py-2 text-sm font-medium text-white hover:opacity-90 transition-opacity"
        >
          Sign In <ArrowRight className="h-4 w-4" />
        </Link>
      </header>

      {/* ── Hero ─────────────────────────────────── */}
      <section className="min-h-screen flex items-center pt-16" style={{ background: 'linear-gradient(135deg, #0d2347 0%, #1a3d7a 50%, #1e4d8c 100%)' }}>
        <div className="max-w-6xl mx-auto px-6 grid md:grid-cols-2 gap-12 items-center py-20">
          <div>
            <motion.div
              initial={{ opacity: 0, x: -30 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
            >
              <span className="inline-block px-3 py-1 rounded-full bg-white/10 text-white/80 text-xs font-medium mb-5 tracking-widest uppercase">
                Manufacturing Execution System
              </span>
              <h1 className="text-4xl md:text-5xl font-bold text-white leading-tight mb-5" style={{ fontFamily: 'Poppins, sans-serif' }}>
                Precision Manufacturing,<br />
                <span className="text-amber-400">Fully Digitized</span>
              </h1>
              <p className="text-white/70 text-lg leading-relaxed mb-8">
                End-to-end MES built for VMC and CNC machine shops. Track every job, every piece, every machine — in real time.
              </p>
              <div className="flex flex-wrap gap-3">
                <Link
                  to="/login"
                  className="inline-flex items-center gap-2 rounded-lg bg-amber-400 px-6 py-3 text-sm font-semibold text-gray-900 hover:bg-amber-300 transition-colors"
                >
                  Get Started <ArrowRight className="h-4 w-4" />
                </Link>
                <a
                  href="#features"
                  className="inline-flex items-center gap-2 rounded-lg border border-white/25 px-6 py-3 text-sm font-medium text-white hover:bg-white/10 transition-colors"
                >
                  See Features
                </a>
              </div>
            </motion.div>
          </div>

          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.7, delay: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="hidden md:block"
          >
            <div className="relative bg-white/5 backdrop-blur rounded-2xl p-8 border border-white/10">
              <CNCMachine />
              {/* Live badge */}
              <div className="absolute top-4 right-4 flex items-center gap-1.5 bg-white/10 rounded-full px-3 py-1">
                <motion.div
                  className="h-2 w-2 rounded-full bg-emerald-400"
                  animate={{ scale: [1, 1.4, 1], opacity: [1, 0.6, 1] }}
                  transition={{ duration: 1.4, repeat: Infinity }}
                />
                <span className="text-xs text-white/80">Live</span>
              </div>
            </div>
          </motion.div>
        </div>
      </section>

      {/* ── Stats strip ──────────────────────────── */}
      <section className="bg-sidebar py-10">
        <div className="max-w-4xl mx-auto px-6 grid grid-cols-3 gap-6">
          {stats.map((s, i) => (
            <FadeUp key={s.label} delay={i * 0.1} className="text-center">
              <p className="text-3xl font-bold text-white mb-1" style={{ fontFamily: 'Poppins, sans-serif' }}>{s.value}</p>
              <p className="text-sm text-white/55">{s.label}</p>
            </FadeUp>
          ))}
        </div>
      </section>

      {/* ── Services ─────────────────────────────── */}
      <section className="py-20 bg-white">
        <div className="max-w-6xl mx-auto px-6">
          <FadeUp className="text-center mb-12">
            <h2 className="text-3xl font-bold text-foreground mb-3" style={{ fontFamily: 'Poppins, sans-serif' }}>
              Built for the Machine Shop Floor
            </h2>
            <p className="text-muted-foreground max-w-xl mx-auto">
              Every module purpose-built for VMC and CNC environments — not a generic ERP adapted to fit.
            </p>
          </FadeUp>

          <div className="grid md:grid-cols-3 gap-6">
            {services.map((s, i) => (
              <FadeUp key={s.title} delay={i * 0.12}>
                <div className="rounded-xl border border-border p-6 hover:border-primary/30 hover:shadow-md transition-all group">
                  <div className="h-11 w-11 rounded-lg bg-primary/8 flex items-center justify-center mb-4 group-hover:bg-primary/15 transition-colors">
                    <s.icon className="h-5 w-5 text-primary" />
                  </div>
                  <h3 className="font-semibold text-foreground mb-2" style={{ fontFamily: 'Poppins, sans-serif' }}>{s.title}</h3>
                  <p className="text-sm text-muted-foreground leading-relaxed">{s.desc}</p>
                </div>
              </FadeUp>
            ))}
          </div>
        </div>
      </section>

      {/* ── Features ─────────────────────────────── */}
      <section id="features" className="py-20 bg-muted/40">
        <div className="max-w-6xl mx-auto px-6 grid md:grid-cols-2 gap-12 items-center">
          <FadeUp>
            <h2 className="text-3xl font-bold text-foreground mb-4" style={{ fontFamily: 'Poppins, sans-serif' }}>
              Everything your shop needs, nothing it doesn't
            </h2>
            <p className="text-muted-foreground mb-8">
              Designed with precision manufacturers — operators wearing gloves, supervisors on the floor, owners watching OEE from their phone.
            </p>
            <ul className="space-y-3">
              {features.map((f, i) => (
                <motion.li
                  key={f}
                  initial={{ opacity: 0, x: -16 }}
                  whileInView={{ opacity: 1, x: 0 }}
                  viewport={{ once: true, margin: '-40px' }}
                  transition={{ duration: 0.4, delay: i * 0.07 }}
                  className="flex items-start gap-3 text-sm text-foreground"
                >
                  <CheckCircle2 className="h-4 w-4 text-brand-green mt-0.5 shrink-0" />
                  {f}
                </motion.li>
              ))}
            </ul>
          </FadeUp>

          <FadeUp delay={0.15}>
            <div className="grid grid-cols-2 gap-4">
              {[
                { icon: Gauge, label: 'OEE Dashboard', color: 'bg-blue-50 text-blue-600' },
                { icon: Layers, label: 'Job Traceability', color: 'bg-emerald-50 text-emerald-600' },
                { icon: BarChart3, label: 'Production Reports', color: 'bg-amber-50 text-amber-600' },
                { icon: Users, label: 'Operator Management', color: 'bg-violet-50 text-violet-600' },
                { icon: Zap, label: 'Live Alerts', color: 'bg-red-50 text-red-600' },
                { icon: ShieldCheck, label: 'Quality Control', color: 'bg-teal-50 text-teal-600' },
              ].map((item, i) => (
                <motion.div
                  key={item.label}
                  initial={{ opacity: 0, scale: 0.9 }}
                  whileInView={{ opacity: 1, scale: 1 }}
                  viewport={{ once: true }}
                  transition={{ duration: 0.35, delay: i * 0.07 }}
                  className="rounded-xl border border-border bg-white p-4 flex flex-col gap-2 hover:shadow-sm transition-shadow"
                >
                  <div className={`h-9 w-9 rounded-lg flex items-center justify-center ${item.color.split(' ')[0]}`}>
                    <item.icon className={`h-4.5 w-4.5 ${item.color.split(' ')[1]}`} />
                  </div>
                  <p className="text-xs font-medium text-foreground">{item.label}</p>
                </motion.div>
              ))}
            </div>
          </FadeUp>
        </div>
      </section>

      {/* ── CTA ──────────────────────────────────── */}
      <section className="py-16" style={{ background: 'linear-gradient(135deg, #0d2347 0%, #1a3d7a 100%)' }}>
        <div className="max-w-2xl mx-auto text-center px-6">
          <FadeUp>
            <h2 className="text-3xl font-bold text-white mb-4" style={{ fontFamily: 'Poppins, sans-serif' }}>
              Ready to digitize your shop floor?
            </h2>
            <p className="text-white/65 mb-8">
              Sign in and start tracking your machines, jobs, and quality in real time.
            </p>
            <Link
              to="/login"
              className="inline-flex items-center gap-2 rounded-lg bg-amber-400 px-8 py-3.5 text-sm font-semibold text-gray-900 hover:bg-amber-300 transition-colors"
            >
              Sign In to MES <ArrowRight className="h-4 w-4" />
            </Link>
          </FadeUp>
        </div>
      </section>

      {/* ── Footer ───────────────────────────────── */}
      <footer className="border-t border-border py-6 bg-white">
        <p className="text-center text-xs text-muted-foreground">
          © 2026 CNC MES · Manufacturing Execution System
        </p>
      </footer>
    </div>
  )
}
