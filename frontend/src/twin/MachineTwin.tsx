import { ContactShadows, OrbitControls } from '@react-three/drei'
import { Canvas, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState, type ElementRef } from 'react'
import { Vector3 } from 'three'
import type { LiveMachine, MachineType } from '../../shared/types.ts'
import { ResetIcon } from '../components/Icons.tsx'
import { MachineModel } from './MachineModel.tsx'

const ZMIN = 0.4
const ZMAX = 2.5

type Vec = [number, number, number]

/** Camera + orbit controls whose distance is driven by the zoom slider (and reports wheel/pinch zoom back to it). */
function Rig({ home, target, zoom, onZoom, resetN }: { home: Vec; target: Vec; zoom: number; onZoom: (z: number) => void; resetN: number }) {
  const controls = useRef<ElementRef<typeof OrbitControls>>(null)
  const camera = useThree((s) => s.camera)
  const homeDist = useMemo(() => new Vector3(...home).distanceTo(new Vector3(...target)), [home, target])

  useEffect(() => {
    const c = controls.current
    if (!c) return
    const dir = camera.position.clone().sub(c.target)
    const want = homeDist / zoom
    if (Math.abs(dir.length() - want) / want > 0.01) {
      dir.setLength(want)
      camera.position.copy(c.target).add(dir)
      c.update()
    }
  }, [zoom, camera, homeDist])

  useEffect(() => {
    const c = controls.current
    if (!c || resetN === 0) return
    camera.position.set(...home)
    c.target.set(...target)
    c.update()
  }, [resetN, camera, home, target])

  return (
    <OrbitControls
      ref={controls} enableDamping target={target} minDistance={homeDist / ZMAX} maxDistance={homeDist / ZMIN} maxPolarAngle={Math.PI / 2.05}
      onChange={() => {
        const c = controls.current
        if (c) onZoom(homeDist / camera.position.distanceTo(c.target))
      }}
    />
  )
}

/** One detailed, orbitable machine with a zoom slider and reset button. `height` may be px or any CSS size. */
export function MachineTwin({ type, name, live, height = 460, onActivate, wide = false }: { type: MachineType; name: string; live?: LiveMachine; height?: number | string; onActivate?: () => void; wide?: boolean }) {
  const [zoom, setZoom] = useState(1)
  const [resetN, setResetN] = useState(0)
  const home = useMemo<Vec>(() => (type === 'SH' ? (wide ? [3.5, 2.3, 4.9] : [3.3, 2.2, 4.5]) : wide ? [4.6, 3.0, 5.6] : [3.9, 2.9, 5.0]), [wide, type])
  const target = useMemo<Vec>(() => (type === 'SH' ? [0, 0.78, 0] : [-0.1, 1.2, 0]), [type])
  const onZoom = (z: number) => setZoom((cur) => (Math.abs(cur - z) / cur > 0.01 ? Math.min(ZMAX, Math.max(ZMIN, z)) : cur))

  return (
    <div className="twin-wrap" style={{ height }}>
      <Canvas shadows="percentage" dpr={[1, 2]} camera={{ position: home, fov: 38 }} aria-label={`3D model of ${name}`}>
        <color attach="background" args={['#0e1512']} />
        <fog attach="fog" args={['#0e1512', 12, 26]} />
        <hemisphereLight args={['#dfeee4', '#18211c', 0.9]} />
        <directionalLight position={[4, 7, 5]} intensity={1.6} castShadow shadow-mapSize={[1024, 1024]} />
        <directionalLight position={[-5, 3, -4]} intensity={0.4} color="#9fd3b5" />
        <group position={[type === 'SH' ? -0.73 : 0, 0, 0]}>
          <MachineModel type={type} live={live} onActivate={onActivate} />
        </group>
        <ContactShadows position={[0, 0.001, 0]} opacity={0.55} scale={14} blur={2.6} far={4} />
        <gridHelper args={[24, 24, '#233229', '#1a251f']} />
        <Rig home={home} target={target} zoom={zoom} onZoom={onZoom} resetN={resetN} />
      </Canvas>
      <div className="zoombar" role="group" aria-label="Zoom">
        <span aria-hidden>−</span>
        <input type="range" min={ZMIN} max={ZMAX} step={0.05} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} aria-label="Zoom" />
        <span aria-hidden>+</span>
        <span className="zoom-val mono">{Math.round(zoom * 100)}%</span>
        <button onClick={() => { setZoom(1); setResetN((n) => n + 1) }} title="Reset view" aria-label="Reset view"><ResetIcon size={15} /> Reset</button>
      </div>
    </div>
  )
}
