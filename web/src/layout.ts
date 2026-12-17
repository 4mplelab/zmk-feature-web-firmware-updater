/**
 * The keyboard's own layout for the halves' pictures: ZMK Studio's physical layout (keymap.getPhysicalLayouts, which
 * needs Studio unlocked). Keys are in hundredths of a key unit; a rotation is in hundredths of a degree around (rx, ry).
 */
import {
  call_rpc,
  type RpcConnection,
} from "@zmkfirmware/zmk-studio-ts-client";
import type { Side } from "./core/web-firmware-updater";

export interface LayoutKey {
  x: number;
  y: number;
  width: number;
  height: number;
  r: number;
  rx: number;
  ry: number;
}

/** The active physical layout's keys (null when the keyboard does not answer, e.g. Studio is locked). */
export async function readLayout(
  conn: RpcConnection
): Promise<LayoutKey[] | null> {
  const resp = await call_rpc(conn, { keymap: { getPhysicalLayouts: true } });
  const layouts = resp.keymap?.getPhysicalLayouts;
  const keys = layouts?.layouts[layouts.activeLayoutIndex]?.keys;
  return keys && keys.length ? keys : null;
}

const centerX = (k: LayoutKey) => k.x + k.width / 2;

/**
 * The keys of each half: split where the widest horizontal gap between keys is, when it is at least half a key
 * (a split keyboard's halves are drawn apart in its layout). No such gap: a unibody keyboard, every key.
 */
export function halvesOf(
  keys: LayoutKey[]
): Partial<Record<Side, LayoutKey[]>> {
  const edges = [...keys].sort((a, b) => a.x - b.x);
  let gapAt = -1,
    widest = 50;
  let reach = -Infinity;
  for (const k of edges) {
    if (reach > -Infinity && k.x - reach > widest) {
      widest = k.x - reach;
      gapAt = (reach + k.x) / 2;
    }
    reach = Math.max(reach, k.x + k.width);
  }
  if (gapAt < 0) return { unibody: keys };
  return {
    left: keys.filter((k) => centerX(k) < gapAt),
    right: keys.filter((k) => centerX(k) >= gapAt),
  };
}
