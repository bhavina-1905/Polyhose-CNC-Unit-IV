import { useFrame } from '@react-three/fiber'
import { useRef } from 'react'
import type { Group, Mesh } from 'three'
import type { LiveMachine, LiveState, MachineType } from '../../shared/types.ts'
import { JobberModel } from './JobberModel.tsx'
import { StackLight } from './StackLight.tsx'

interface Props {
  type: MachineType
  live?: LiveMachine
  onActivate?: () => void
}

const BODY = '#e6ebe7'
const DARK = '#27302b'
const STEEL = '#aeb8b2'
const BRAND = '#125629'

/**
 * Stylised models (not CAD): CT = CNC turning centre with turret and tailstock;
 * SH = Jobber Elite J 300 LM, drawn from the brochure (see JobberModel.tsx).
 * The signal tower on the roof shows live status.
 */
export function MachineModel({ type, live, onActivate }: Props) {
  const state: LiveState = live?.state ?? 'offline'
  const spin = useRef<Group>(null)
  const slide = useRef<Group>(null)
  const turret = useRef<Mesh>(null)

  useFrame((_, dt) => {
    const running = state === 'running'
    if (spin.current) spin.current.rotation.x += dt * (running ? Math.min(live?.spindleSpeed ?? 0, 3000) / 3000 * 14 : 0)
    if (slide.current) {
      const target = running && live?.posZ != null ? ((live.posZ % 400) / 400) * 0.7 - 0.2 : slide.current.position.x
      slide.current.position.x += (target - slide.current.position.x) * Math.min(1, dt * 3)
    }
    if (turret.current && running) turret.current.rotation.x += dt * 0.3
  })

  if (type === 'SH') return <JobberModel live={live} onActivate={onActivate} />

  return (
    <group onClick={(e) => { if (e.delta < 6) onActivate?.() }}
      onPointerOver={() => { if (onActivate) document.body.style.cursor = 'pointer' }}
      onPointerOut={() => { document.body.style.cursor = '' }}>
      {/* base + chip tray */}
      <mesh position={[0, 0.25, 0]} castShadow receiveShadow><boxGeometry args={[2.5, 0.5, 1.5]} /><meshStandardMaterial color={DARK} roughness={0.6} /></mesh>
      {/* enclosure */}
      <mesh position={[-0.15, 1.15, -0.66]} castShadow><boxGeometry args={[1.95, 1.3, 0.08]} /><meshStandardMaterial color={BODY} roughness={0.55} /></mesh>
      <mesh position={[-1.1, 1.15, 0]} castShadow><boxGeometry args={[0.08, 1.3, 1.4]} /><meshStandardMaterial color={BODY} roughness={0.55} /></mesh>
      <mesh position={[0.8, 1.15, 0]} castShadow><boxGeometry args={[0.08, 1.3, 1.4]} /><meshStandardMaterial color={BODY} roughness={0.55} /></mesh>
      <mesh position={[-0.15, 1.82, 0]} castShadow><boxGeometry args={[2.0, 0.08, 1.45]} /><meshStandardMaterial color={BODY} roughness={0.55} /></mesh>
      <mesh position={[-0.15, 0.68, 0.66]}><boxGeometry args={[1.95, 0.35, 0.08]} /><meshStandardMaterial color={BODY} roughness={0.55} /></mesh>
      <mesh position={[-0.15, 0.68, 0.71]}><boxGeometry args={[1.95, 0.05, 0.02]} /><meshStandardMaterial color={BRAND} /></mesh>
      {/* front window + handle */}
      <mesh position={[-0.15, 1.28, 0.68]}><boxGeometry args={[1.9, 0.92, 0.03]} /><meshStandardMaterial color="#9fd3b5" transparent opacity={0.22} roughness={0.05} metalness={0.2} /></mesh>
      <mesh position={[0.5, 1.28, 0.71]}><boxGeometry args={[0.05, 0.4, 0.05]} /><meshStandardMaterial color={DARK} /></mesh>

      {/* headstock + chuck + workpiece (rotates with the spindle) */}
      <mesh position={[-0.82, 1.05, -0.2]}><boxGeometry args={[0.5, 0.65, 0.6]} /><meshStandardMaterial color="#cdd5cf" roughness={0.4} metalness={0.3} /></mesh>
      <group ref={spin} position={[-0.52, 1.05, -0.2]}>
        <mesh rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[0.2, 0.2, 0.14, 24]} /><meshStandardMaterial color="#6b756f" metalness={0.7} roughness={0.35} /></mesh>
        {[0, 1, 2].map((i) => (
          <mesh key={i} position={[0.09, Math.cos((i * 2 * Math.PI) / 3) * 0.17, Math.sin((i * 2 * Math.PI) / 3) * 0.17]}><boxGeometry args={[0.1, 0.07, 0.07]} /><meshStandardMaterial color="#3d4641" metalness={0.6} /></mesh>
        ))}
        <mesh position={[0.4, 0, 0]} rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[0.07, 0.07, type === 'CT' ? 0.7 : 0.9, 20]} /><meshStandardMaterial color={STEEL} metalness={0.85} roughness={0.25} /></mesh>
      </group>

      {type === 'CT' ? (
        <>
          <mesh position={[0.1, 0.62, -0.2]}><boxGeometry args={[1.5, 0.1, 0.7]} /><meshStandardMaterial color="#5a655e" metalness={0.5} roughness={0.4} /></mesh>
          <group ref={slide} position={[0.2, 0.95, -0.2]}>
            <mesh position={[0, -0.15, 0]}><boxGeometry args={[0.55, 0.3, 0.5]} /><meshStandardMaterial color="#cdd5cf" roughness={0.4} metalness={0.3} /></mesh>
            <mesh ref={turret} position={[0, 0.1, 0.12]} rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[0.2, 0.2, 0.22, 12]} /><meshStandardMaterial color="#6b756f" metalness={0.7} roughness={0.35} /></mesh>
          </group>
          <mesh position={[0.58, 1.02, -0.2]}><boxGeometry args={[0.3, 0.4, 0.4]} /><meshStandardMaterial color="#cdd5cf" roughness={0.4} metalness={0.3} /></mesh>
        </>
      ) : (
        <>
          <mesh position={[-0.3, 1.05, -0.2]} rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[0.13, 0.13, 0.16, 20]} /><meshStandardMaterial color="#6b756f" metalness={0.7} /></mesh>
          <group ref={slide} position={[0.2, 1.0, -0.2]}>
            <mesh><boxGeometry args={[0.9, 0.55, 0.35]} /><meshStandardMaterial color="#cdd5cf" roughness={0.4} metalness={0.3} /></mesh>
          </group>
          {/* bar feeder out the left side */}
          <mesh position={[-1.95, 1.05, -0.2]} castShadow><boxGeometry args={[1.7, 0.3, 0.3]} /><meshStandardMaterial color={BRAND} roughness={0.5} /></mesh>
          <mesh position={[-1.55, 1.05, -0.2]} rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[0.05, 0.05, 1.5, 12]} /><meshStandardMaterial color={STEEL} metalness={0.85} roughness={0.25} /></mesh>
          <mesh position={[-1.95, 0.45, -0.2]}><boxGeometry args={[1.5, 0.9, 0.12]} /><meshStandardMaterial color={DARK} /></mesh>
          <mesh position={[-2.7, 0.2, -0.2]}><boxGeometry args={[0.2, 0.4, 0.5]} /><meshStandardMaterial color={DARK} /></mesh>
        </>
      )}

      {/* operator panel on an arm */}
      <mesh position={[1.1, 1.0, 0.55]}><boxGeometry args={[0.08, 1.0, 0.08]} /><meshStandardMaterial color={DARK} /></mesh>
      <group position={[1.1, 1.35, 0.7]} rotation={[0, -0.35, 0]}>
        <mesh castShadow><boxGeometry args={[0.55, 0.42, 0.08]} /><meshStandardMaterial color="#1a211d" /></mesh>
        <mesh position={[0, 0.04, 0.045]}><planeGeometry args={[0.44, 0.26]} /><meshStandardMaterial color="#0b110e" emissive="#9fd3b5" emissiveIntensity={state === 'offline' ? 0.02 : 0.25} /></mesh>
      </group>

      {/* live status: signal tower on the roof */}
      <StackLight state={state} position={[0.55, 1.86, -0.45]} />
    </group>
  )
}
