// A 3D model (STL / OBJ) shown in the page: drag to turn, scroll to zoom, right-drag to move. Loaded only when a
// model is opened (three.js is a separate download), from a local file just chosen or the saved file's URL.
import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'

export default function ModelViewer({ url, name }: { url: string; name: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')

  useEffect(() => {
    const el = box.current
    if (!el) return
    let stopped = false
    const renderer = new THREE.WebGLRenderer({ antialias: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setClearColor(0xf4f6f9)
    el.appendChild(renderer.domElement)
    const scene = new THREE.Scene()
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a93a3, 1.6))
    const sun = new THREE.DirectionalLight(0xffffff, 1.8)
    scene.add(sun)
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100000)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true

    const size = () => {
      const w = el.clientWidth, h = el.clientHeight
      renderer.setSize(w, h)
      camera.aspect = w / Math.max(h, 1)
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

    const material = new THREE.MeshStandardMaterial({ color: 0x9aa7b8, metalness: 0.35, roughness: 0.45, side: THREE.DoubleSide })
    fetch(url, { credentials: 'include' })
      .then(r => { if (!r.ok) throw new Error(String(r.status)); return r.arrayBuffer() })
      .then(buf => {
        if (stopped) return
        const object: THREE.Object3D = /\.obj$/i.test(name)
          ? new OBJLoader().parse(new TextDecoder().decode(buf))
          : new THREE.Mesh(new STLLoader().parse(buf), material)
        object.traverse(o => { if (o instanceof THREE.Mesh) o.material = material })
        // Centre the part and put the camera at a distance that shows all of it
        const bounds = new THREE.Box3().setFromObject(object)
        const centre = bounds.getCenter(new THREE.Vector3())
        const radius = bounds.getSize(new THREE.Vector3()).length() / 2 || 1
        object.position.sub(centre)
        scene.add(object)
        camera.position.set(radius * 1.6, radius * 1.2, radius * 2)
        camera.near = radius / 100
        camera.far = radius * 100
        camera.updateProjectionMatrix()
        controls.target.set(0, 0, 0)
        setState('ready')
      })
      .catch(() => { if (!stopped) setState('error') })

    return () => {
      stopped = true
      cancelAnimationFrame(frame)
      ro.disconnect()
      controls.dispose()
      scene.traverse(o => { if (o instanceof THREE.Mesh) o.geometry.dispose() })
      material.dispose()
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [url, name])

  return (
    <div className="relative h-[60vh] min-h-[320px] w-full overflow-hidden rounded-md border">
      <div ref={box} className="absolute inset-0" />
      {state === 'loading' && <p className="absolute inset-0 grid place-items-center text-sm text-muted-foreground">Opening the 3D model…</p>}
      {state === 'error' && <p className="absolute inset-0 grid place-items-center bg-background text-sm text-muted-foreground">This 3D model could not be opened.</p>}
      {state === 'ready' && <p className="absolute bottom-2 left-2 rounded bg-background/80 px-2 py-0.5 text-xs text-muted-foreground">Drag to turn · scroll to zoom · right-drag to move</p>}
    </div>
  )
}
