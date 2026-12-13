// 3D view of what CAM read from the model: the profile turned round its axis, plus the holes. Shapes that are
// neither (slots, pockets) are not shown. Loaded only when opened (three.js is a separate download).
import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { CamHole, CamSetup } from '@/lib/api'

export default function PartView3d({ setupA, holes, length }: { setupA: CamSetup; holes: CamHole[]; length: number }) {
  const box = useRef<HTMLDivElement>(null)
  const [seeThrough, setSeeThrough] = useState(true)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const el = box.current
    if (!el) return
    let renderer: THREE.WebGLRenderer
    try { renderer = new THREE.WebGLRenderer({ antialias: true }) } catch { setFailed(true); return }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setClearColor(0xf4f6f9)
    el.appendChild(renderer.domElement)
    const scene = new THREE.Scene()
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a93a3, 1.6))
    const sun = new THREE.DirectionalLight(0xffffff, 1.6)
    scene.add(sun)
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100000)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true

    const part = new THREE.Group()
    const outline = setupA.model.map(([z, r]) => new THREE.Vector2(r, z))
    outline.push(outline[0])
    const metal = new THREE.MeshStandardMaterial({ color: 0x9aa7b8, metalness: 0.35, roughness: 0.45, side: THREE.DoubleSide, transparent: seeThrough, opacity: seeThrough ? 0.45 : 1, depthWrite: !seeThrough })
    part.add(new THREE.Mesh(new THREE.LatheGeometry(outline, 96), metal))
    const dark = new THREE.MeshStandardMaterial({ color: 0x1e293b })
    const red = new THREE.MeshStandardMaterial({ color: 0xdc2626 })
    for (const h of holes.filter(x => x.side !== 'R')) {
      // Heights in end A's coordinates: Z0 on the face of end A, the other face at -length
      const [from, to] = h.side === 'A' ? [h.top, h.bottom] : [-length - h.top, -length - h.bottom]
      const hole = new THREE.Mesh(new THREE.CylinderGeometry(h.dia / 2, h.dia / 2, Math.abs(from - to) + 0.4, 32), h.note ? red : dark)
      hole.position.set(h.x, (from + to) / 2, -(h.side === 'A' ? h.y : -h.y))
      part.add(hole)
    }
    part.position.y = length / 2
    scene.add(part)

    const radius = Math.max(setupA.stockR, length) * 1.2 || 10
    camera.position.set(radius * 1.6, radius * 1.4, radius * 1.8)
    camera.near = radius / 100
    camera.far = radius * 100

    const size = () => {
      renderer.setSize(el.clientWidth, el.clientHeight)
      camera.aspect = el.clientWidth / Math.max(el.clientHeight, 1)
      camera.updateProjectionMatrix()
    }
    size()
    const ro = new ResizeObserver(size)
    ro.observe(el)
    let frame = 0
    const loop = () => {
      frame = requestAnimationFrame(loop)
      controls.update()
      sun.position.copy(camera.position)
      renderer.render(scene, camera)
    }
    loop()

    return () => {
      cancelAnimationFrame(frame)
      ro.disconnect()
      controls.dispose()
      scene.traverse(o => { if (o instanceof THREE.Mesh) o.geometry.dispose() })
      metal.dispose()
      dark.dispose()
      red.dispose()
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [setupA, holes, length, seeThrough])

  if (failed) return <p className="py-10 text-center text-sm text-muted-foreground">This browser cannot show 3D.</p>
  return (
    <div>
      <div ref={box} className="h-[55vh] w-full overflow-hidden rounded-md border" />
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>What CAM read: profile and holes. Slots and pockets are not shown. Drag to turn, scroll to zoom.</span>
        <label className="flex items-center gap-2"><input type="checkbox" checked={seeThrough} onChange={e => setSeeThrough(e.target.checked)} /> See through</label>
      </div>
    </div>
  )
}
