import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import { AdditiveBlending, CanvasTexture, SRGBColorSpace, type MeshStandardMaterial, type PointLight, type SpriteMaterial } from 'three'
import type { LiveState } from '../../shared/types.ts'

// Signal tower on a pole: red (top) / yellow / green (bottom). Only the active lamp is lit.
//   green = cycle start (running) · yellow = feed hold / idle / stopped · red = alarm · none = no data
type Lamp = 'green' | 'yellow' | 'red'
const LAMPS: { id: Lamp; color: string; y: number }[] = [
  { id: 'green', color: '#1fe06b', y: 0.54 },
  { id: 'yellow', color: '#ffc21a', y: 0.7 },
  { id: 'red', color: '#ff3b30', y: 0.86 },
]

export function activeLamp(state: LiveState): Lamp | null {
  return state === 'running' ? 'green' : state === 'hold' || state === 'stopped' ? 'yellow' : state === 'alarm' ? 'red' : null
}

function halo(color: string): CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const g = c.getContext('2d')!
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64)
  grd.addColorStop(0, `${color}ff`)
  grd.addColorStop(0.25, `${color}88`)
  grd.addColorStop(1, `${color}00`)
  g.fillStyle = grd
  g.fillRect(0, 0, 128, 128)
  const t = new CanvasTexture(c)
  t.colorSpace = SRGBColorSpace
  return t
}

function LampSegment({ lamp, on, state }: { lamp: (typeof LAMPS)[number]; on: boolean; state: LiveState }) {
  const mat = useRef<MeshStandardMaterial>(null)
  const light = useRef<PointLight>(null)
  const glow = useRef<SpriteMaterial>(null)
  const tex = useMemo(() => halo(lamp.color), [lamp.color])
  useFrame(({ clock }) => {
    const pulse = state === 'alarm' && on ? 0.5 + 0.5 * Math.abs(Math.sin(clock.elapsedTime * 4)) : 1
    if (mat.current) mat.current.emissiveIntensity = on ? 2.6 * pulse : 0.04
    if (light.current) light.current.intensity = on ? 3 * pulse : 0
    if (glow.current) glow.current.opacity = on ? 0.9 * pulse : 0
  })
  return (
    <group position={[0, lamp.y, 0]}>
      <mesh>
        <cylinderGeometry args={[0.085, 0.085, 0.145, 28]} />
        <meshStandardMaterial ref={mat} color={on ? lamp.color : '#3a2f2f'} emissive={lamp.color} emissiveIntensity={0.04} transparent opacity={on ? 1 : 0.55} roughness={0.25} />
      </mesh>
      {on && (
        <>
          <pointLight ref={light} color={lamp.color} distance={5} decay={2} />
          <sprite scale={[0.9, 0.9, 1]}>
            <spriteMaterial ref={glow} map={tex} blending={AdditiveBlending} depthWrite={false} transparent toneMapped={false} />
          </sprite>
        </>
      )}
    </group>
  )
}

export function StackLight({ state, position, scale = 1 }: { state: LiveState; position: [number, number, number]; scale?: number }) {
  const active = activeLamp(state)
  return (
    <group position={position} scale={scale}>
      <mesh position={[0, 0.02, 0]}><cylinderGeometry args={[0.1, 0.12, 0.04, 20]} /><meshStandardMaterial color="#1b221e" metalness={0.5} roughness={0.5} /></mesh>
      <mesh position={[0, 0.27, 0]}><cylinderGeometry args={[0.022, 0.022, 0.5, 12]} /><meshStandardMaterial color="#7c8780" metalness={0.8} roughness={0.35} /></mesh>
      {LAMPS.map((l) => <LampSegment key={l.id} lamp={l} on={active === l.id} state={state} />)}
      <mesh position={[0, 0.96, 0]}><cylinderGeometry args={[0.06, 0.09, 0.04, 24]} /><meshStandardMaterial color="#1b221e" roughness={0.5} /></mesh>
    </group>
  )
}
