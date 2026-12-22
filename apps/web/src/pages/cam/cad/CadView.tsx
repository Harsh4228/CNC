// The modeller's 3D view: the mesh the kernel made, orbit / pan / zoom, standard views. Loaded only with the modeller.
import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { Button } from '@/components/ui/button'
import type { CadResult } from '@/lib/cad/useCadKernel'

const VIEWS: [string, [number, number, number]][] = [['3D', [1, -1, 0.8]], ['Front', [0, -1, 0]], ['Top', [0, -0.001, 1]], ['Side', [1, 0, 0]]]

export function CadView({ result }: { result: CadResult | null }) {
  const host = useRef<HTMLDivElement>(null)
  const scene = useRef<{ view: (d: [number, number, number]) => void; show: (r: CadResult | null) => void } | null>(null)

  useEffect(() => {
    const el = host.current
    if (!el) return
    const renderer = new THREE.WebGLRenderer({ antialias: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    el.appendChild(renderer.domElement)
    const sc = new THREE.Scene()
    sc.background = new THREE.Color('#f4f6f9')
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100000)
    camera.up.set(0, 0, 1)
    sc.add(new THREE.HemisphereLight('#ffffff', '#8a94a6', 1.1))
    const sun = new THREE.DirectionalLight('#ffffff', 1.4)
    sun.position.set(1, -2, 3)
    sc.add(sun)
    const grid = new THREE.GridHelper(200, 20, '#b8c0cc', '#dde2ea')
    grid.rotation.x = Math.PI / 2
    sc.add(grid)
    sc.add(new THREE.AxesHelper(30))
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    let group: THREE.Group | null = null
    let centre = new THREE.Vector3(), radius = 60

    const resize = () => {
      const w = el.clientWidth, h = Math.max(200, el.clientHeight)
      renderer.setSize(w, h)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
    }
    const ro = new ResizeObserver(resize)
    ro.observe(el)
    resize()

    const view = (d: [number, number, number]) => {
      const dir = new THREE.Vector3(...d).normalize()
      camera.position.copy(centre).addScaledVector(dir, radius * 2.6)
      controls.target.copy(centre)
      controls.update()
    }
    const show = (r: CadResult | null) => {
      if (group) {
        group.traverse(o => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose() } })
        sc.remove(group)
        group = null
      }
      if (!r?.mesh) return
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.BufferAttribute(r.mesh.vertices, 3))
      g.setAttribute('normal', new THREE.BufferAttribute(r.mesh.normals, 3))
      g.setIndex(new THREE.BufferAttribute(r.mesh.triangles, 1))
      group = new THREE.Group()
      group.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: '#9fb0c6', metalness: 0.2, roughness: 0.55, side: THREE.DoubleSide })))
      group.add(new THREE.LineSegments(new THREE.EdgesGeometry(g, 30), new THREE.LineBasicMaterial({ color: '#1f2937' })))
      sc.add(group)
      g.computeBoundingSphere()
      const s = g.boundingSphere!
      centre = s.center.clone()
      radius = Math.max(s.radius, 5)
      view(VIEWS[0][1])
    }
    scene.current = { view, show }

    let raf = 0
    const loop = () => { raf = requestAnimationFrame(loop); controls.update(); renderer.render(sc, camera) }
    loop()
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      controls.dispose()
      show(null)
      renderer.dispose()
      renderer.domElement.remove()
      scene.current = null
    }
  }, [])

  useEffect(() => { scene.current?.show(result) }, [result])

  return (
    <div className="relative h-full min-h-[320px] overflow-hidden rounded-md border">
      <div ref={host} className="absolute inset-0" />
      <div className="absolute left-2 top-2 flex gap-1">
        {VIEWS.map(([label, d]) => <Button key={label} size="sm" variant="secondary" onClick={() => scene.current?.view(d)}>{label}</Button>)}
      </div>
      {result && !result.mesh && <p className="absolute inset-0 grid place-items-center text-sm text-muted-foreground">No solid yet. Add a block, an extrude or a revolve.</p>}
    </div>
  )
}
