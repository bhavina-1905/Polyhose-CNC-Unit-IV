import { useFrame } from '@react-three/fiber'
import { useRef } from 'react'
import type { Group } from 'three'
import type { LiveMachine, LiveState } from '../../shared/types.ts'
import { StackLight } from './StackLight.tsx'

// SH twin: Jobber Elite J 300 LM slant-bed turning centre, built from the brochure drawing.
// Real size (m): body 1.936 W x 1.640 D x 1.593 H; chip conveyor reaches 2.882 from the left edge; bin 3.397.
// Origin = centre of the machine body on the floor; +x right, +z towards the viewer.
const W = 1.936
const D = 1.64
const L = -W / 2 // left edge of the body
const R = W / 2 // right edge of the body
const CREAM = '#e8e5dc'
const CREAM_2 = '#dcd8cd'
const DARK = '#2a2d30'
const BLACK = '#15171a'
const STEEL = '#a7b0b7'
const FRONT = D / 2

function Box({ p, s, c, m = 0.55, metal = 0 }: { p: [number, number, number]; s: [number, number, number]; c: string; m?: number; metal?: number }) {
  return <mesh position={p} castShadow receiveShadow><boxGeometry args={s} /><meshStandardMaterial color={c} roughness={m} metalness={metal} /></mesh>
}

function VentCluster({ x }: { x: number }) {
  const slots: [number, number][] = []
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) slots.push([x + (c - 1) * 0.085, 0.66 - r * 0.15])
  return (
    <>
      {slots.map(([sx, sy], i) => (
        <group key={i} position={[sx, sy, FRONT + 0.004]}>
          {[-0.04, 0, 0.04].map((o) => <mesh key={o} position={[0, o, 0]}><boxGeometry args={[0.05, 0.022, 0.006]} /><meshStandardMaterial color={BLACK} roughness={0.9} /></mesh>)}
        </group>
      ))}
    </>
  )
}

export function JobberModel({ live, onActivate }: { live?: LiveMachine; onActivate?: () => void }) {
  const state: LiveState = live?.state ?? 'offline'
  const spin = useRef<Group>(null)
  useFrame((_, dt) => {
    if (spin.current) spin.current.rotation.x += dt * (state === 'running' ? Math.min(live?.spindleSpeed ?? 0, 3000) / 3000 * 14 : 0)
  })

  const doorZ = FRONT - 0.05
  return (
    <group
      onClick={(e) => { if (e.delta < 6) onActivate?.() }}
      onPointerOver={() => { if (onActivate) document.body.style.cursor = 'pointer' }}
      onPointerOut={() => { document.body.style.cursor = '' }}
    >
      {/* base frame + feet */}
      <Box p={[0, 0.07, 0]} s={[W * 0.94, 0.14, D * 0.9]} c={BLACK} m={0.7} />
      {[-0.8, 0.8].flatMap((x) => [-0.62, 0.62].map((z) => <Box key={`${x}${z}`} p={[x, 0.025, z]} s={[0.22, 0.05, 0.22]} c="#0c0d0f" />))}

      {/* lower front cabinet (cream) with two vent clusters */}
      <Box p={[-0.2, 0.47, 0]} s={[1.5, 0.66, D]} c={CREAM} />
      <VentCluster x={-0.64} />
      <VentCluster x={0.18} />
      <Box p={[-0.2, 0.805, 0]} s={[1.5, 0.012, D + 0.01]} c={CREAM_2} />

      {/* upper body behind the door, roof */}
      <Box p={[-0.2, 1.125, -0.06]} s={[1.5, 0.64, D - 0.12]} c={CREAM} />
      <Box p={[-0.2, 1.47, -0.03]} s={[1.5, 0.05, D - 0.06]} c={CREAM_2} />

      {/* dark right housing (electrical cabinet) with panel seams and handles */}
      <Box p={[R - 0.21, 0.795, 0]} s={[0.42, 1.31, D]} c={DARK} m={0.7} />
      <Box p={[R - 0.21, 0.92, FRONT + 0.003]} s={[0.012, 0.9, 0.004]} c="#3b3f43" />
      <Box p={[R - 0.31, 0.92, FRONT + 0.012]} s={[0.025, 0.14, 0.02]} c={BLACK} />
      <Box p={[R - 0.12, 0.58, FRONT + 0.012]} s={[0.025, 0.14, 0.02]} c={BLACK} />
      {/* dark left trim */}
      <Box p={[L + 0.02, 0.795, 0]} s={[0.04, 1.31, D + 0.005]} c={DARK} m={0.7} />

      {/* left panel: three pressure gauges and two knobs */}
      {[1.3, 1.18, 1.06].map((y) => (
        <group key={y} position={[-0.8, y, doorZ + 0.045]}>
          <mesh rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[0.05, 0.05, 0.03, 24]} /><meshStandardMaterial color="#b9c0c6" metalness={0.8} roughness={0.3} /></mesh>
          <mesh position={[0, 0, 0.017]} rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[0.04, 0.04, 0.004, 24]} /><meshStandardMaterial color="#f4f5f2" roughness={0.4} /></mesh>
        </group>
      ))}
      {[-0.84, -0.77].map((x) => <mesh key={x} position={[x, 1.42, doorZ + 0.05]} rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[0.018, 0.018, 0.04, 14]} /><meshStandardMaterial color={BLACK} /></mesh>)}

      {/* sliding door: two panels, black vertical handles, viewing window */}
      <Box p={[-0.32, 1.12, doorZ + 0.02]} s={[0.47, 0.62, 0.03]} c={CREAM} />
      <Box p={[0.14, 1.12, doorZ + 0.03]} s={[0.47, 0.62, 0.03]} c={CREAM} />
      <Box p={[-0.085, 1.12, doorZ + 0.07]} s={[0.022, 0.34, 0.03]} c={BLACK} />
      <Box p={[-0.05, 1.12, doorZ + 0.08]} s={[0.022, 0.34, 0.03]} c={BLACK} />
      <mesh position={[-0.43, 1.16, doorZ + 0.04]}><boxGeometry args={[0.27, 0.32, 0.012]} /><meshStandardMaterial color="#bfe0ff" transparent opacity={0.4} roughness={0.05} metalness={0.2} /></mesh>
      {/* inside the window: dark cavity, chuck and workpiece that spin with the spindle */}
      <Box p={[-0.43, 1.16, doorZ - 0.2]} s={[0.3, 0.34, 0.4]} c="#1b2227" m={0.9} />
      <group ref={spin} position={[-0.5, 1.16, doorZ - 0.12]}>
        <mesh rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[0.095, 0.095, 0.07, 28]} /><meshStandardMaterial color="#c9d0d6" metalness={0.85} roughness={0.28} /></mesh>
        {[0, 1, 2].map((i) => <mesh key={i} position={[0.05, Math.cos((i * 2 * Math.PI) / 3) * 0.075, Math.sin((i * 2 * Math.PI) / 3) * 0.075]}><boxGeometry args={[0.05, 0.035, 0.035]} /><meshStandardMaterial color="#6c757c" metalness={0.7} /></mesh>)}
        <mesh position={[0.17, 0, 0]} rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[0.032, 0.032, 0.25, 18]} /><meshStandardMaterial color={STEEL} metalness={0.9} roughness={0.22} /></mesh>
      </group>
      <Box p={[-0.3, 1.1, doorZ - 0.2]} s={[0.08, 0.1, 0.18]} c="#7d878e" metal={0.6} />

      {/* operator pendant: FANUC screen + keys, e-stop and dials, mounted top right of the door */}
      <group position={[0.46, 1.27, doorZ + 0.04]}>
        <Box p={[0, 0, 0]} s={[0.6, 0.66, 0.17]} c={CREAM} />
        <Box p={[0, 0.14, 0.088]} s={[0.56, 0.36, 0.006]} c="#1b1d20" />
        <mesh position={[-0.12, 0.16, 0.093]}><planeGeometry args={[0.24, 0.2]} /><meshStandardMaterial color="#10161c" emissive="#5aa9e6" emissiveIntensity={state === 'offline' ? 0.04 : 0.45} /></mesh>
        {Array.from({ length: 6 }).map((_, i) => <Box key={i} p={[-0.23 + i * 0.044, 0.04, 0.092]} s={[0.034, 0.022, 0.008]} c="#d6d8d4" />)}
        {Array.from({ length: 4 }).flatMap((_, r) => Array.from({ length: 5 }).map((__, c) => <Box key={`${r}${c}`} p={[0.06 + c * 0.04, 0.2 - r * 0.04, 0.092]} s={[0.03, 0.03, 0.008]} c={r === 0 ? '#2d3135' : '#d6d8d4'} />))}
        <Box p={[0, -0.12, 0.088]} s={[0.56, 0.3, 0.006]} c="#232629" />
        <mesh position={[-0.2, -0.1, 0.105]} rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[0.04, 0.04, 0.03, 20]} /><meshStandardMaterial color="#d3282a" roughness={0.4} /></mesh>
        {[-0.1, -0.03, 0.04].map((x) => <mesh key={x} position={[x, -0.08, 0.1]} rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[0.022, 0.022, 0.02, 16]} /><meshStandardMaterial color="#8d9399" metalness={0.5} /></mesh>)}
        {Array.from({ length: 4 }).flatMap((_, r) => Array.from({ length: 3 }).map((__, c) => <Box key={`b${r}${c}`} p={[0.15 + c * 0.05, -0.04 - r * 0.045, 0.094]} s={[0.034, 0.03, 0.01]} c={['#e8e5dc', '#2f7d4a', '#caa42a', '#b9372f'][(r + c) % 4]} />))}
      </group>

      {/* live status: signal tower on top of the pendant (real height 270 mm, drawn a little larger so it reads) */}
      <StackLight state={state} position={[0.5, 1.6, doorZ - 0.02]} scale={0.42} />

      {/* chip tray, front left */}
      <group position={[-0.62, 0.85, FRONT + 0.13]} rotation={[0.3, 0, 0]}>
        <Box p={[0, 0, 0]} s={[0.6, 0.025, 0.3]} c="#cfd3d6" metal={0.5} m={0.45} />
        <Box p={[-0.3, 0.04, 0]} s={[0.02, 0.08, 0.3]} c="#cfd3d6" metal={0.5} />
        <Box p={[0.3, 0.04, 0]} s={[0.02, 0.08, 0.3]} c="#cfd3d6" metal={0.5} />
      </group>

      {/* chip conveyor: inclined belt out of the right side, short horizontal discharge, then the chip bin */}
      <group position={[1.42, 0.65, 0]} rotation={[0, 0, 0.74]}>
        <Box p={[0, 0, 0]} s={[1.04, 0.1, 0.42]} c="#9aa3aa" metal={0.5} m={0.5} />
        <Box p={[0, 0.07, 0.2]} s={[1.04, 0.07, 0.02]} c="#6d767d" metal={0.5} />
        <Box p={[0, 0.07, -0.2]} s={[1.04, 0.07, 0.02]} c="#6d767d" metal={0.5} />
      </group>
      <Box p={[1.85, 1.0, 0]} s={[0.22, 0.1, 0.42]} c="#9aa3aa" metal={0.5} />
      {[[1.28, 0.3], [1.62, 0.5]].map(([x, h]) => <Box key={x} p={[x, h / 2, 0.17]} s={[0.04, h, 0.04]} c="#5b6369" metal={0.6} />)}
      {[[1.28, 0.3], [1.62, 0.5]].map(([x, h]) => <Box key={`b${x}`} p={[x, h / 2, -0.17]} s={[0.04, h, 0.04]} c="#5b6369" metal={0.6} />)}
      <group position={[2.12, 0, 0]}>
        <mesh position={[0, 0.62, 0]} castShadow><cylinderGeometry args={[0.3, 0.16, 0.56, 28]} /><meshStandardMaterial color="#b5bcc2" metalness={0.5} roughness={0.45} /></mesh>
        <mesh position={[0, 0.9, 0]} rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[0.3, 0.015, 8, 32]} /><meshStandardMaterial color="#7d868d" metalness={0.6} /></mesh>
        {[[-0.14, -0.14], [0.14, -0.14], [-0.14, 0.14], [0.14, 0.14]].map(([x, z]) => (
          <group key={`${x}${z}`}>
            <Box p={[x, 0.2, z]} s={[0.025, 0.24, 0.025]} c="#5b6369" metal={0.6} />
            <mesh position={[x, 0.045, z]} rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[0.04, 0.04, 0.03, 14]} /><meshStandardMaterial color={BLACK} /></mesh>
          </group>
        ))}
      </group>
    </group>
  )
}
