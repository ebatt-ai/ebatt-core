import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";

const NON_EXPORTABLE_TYPES = ["Helper", "CameraControls", "TransformControls"];

// Runtime-only scene objects that should never appear in exported GLB files.
// "Grid" catches any raw GridHelper; "Ground" catches the drei <Grid> wrapper
// (which does not set its own name to "Grid").
const NON_EXPORTABLE_NAMES = new Set(["Grid", "Ground", "Environment"]);

function hasMeshDescendant(obj: THREE.Object3D): boolean {
  if (obj instanceof THREE.Mesh) return true;
  if (obj instanceof THREE.Light) return true;
  for (const child of obj.children) {
    if (hasMeshDescendant(child)) return true;
  }
  return false;
}

export function isExportableNode(node: THREE.Object3D): boolean {
  if (node instanceof THREE.Camera) return false;
  if (!node.visible) return false;
  if (NON_EXPORTABLE_TYPES.some((t) => node.type.includes(t))) return false;
  if (NON_EXPORTABLE_NAMES.has(node.name)) return false;
  if (!hasMeshDescendant(node)) return false;
  return true;
}

export function buildExportScene(scene: THREE.Scene): THREE.Scene {
  const exportScene = new THREE.Scene();

  for (const child of scene.children) {
    if (!isExportableNode(child)) continue;

    const clone = child.clone(true);

    // EBATT-310: MeasureGroup nests marked groups (RoomEnvelope) below the
    // scene root — recurse so the EBATT-010 GLB-tilt fix (03a75b47) still
    // reaches them. traverse() visits `clone` first: top-level unchanged.
    clone.traverse((node) => {
      if (node.userData?.exportRotation === "identity") {
        node.rotation.set(0, 0, 0);
        node.quaternion.identity();
      }
    });

    exportScene.add(clone);
  }

  exportScene.updateMatrixWorld(true);
  return exportScene;
}

/**
 * Exports a Three.js scene to a binary GLB file and triggers a download.
 * Builds a clean export scene that strips runtime-only objects and
 * normalizes rotation on groups marked with userData.exportRotation === 'identity'.
 *
 * @param scene - The Three.js scene to export
 * @param filename - Optional custom filename (defaults to battery-room-{timestamp}.glb)
 * @returns Promise that resolves when export completes
 */
export async function exportSceneToGLB(
  scene: THREE.Scene,
  filename?: string,
): Promise<void> {
  const exportScene = buildExportScene(scene);
  const exporter = new GLTFExporter();

  const result = await exporter.parseAsync(exportScene, { binary: true });
  if (!(result instanceof ArrayBuffer)) {
    throw new Error("GLTFExporter did not produce binary output");
  }

  const blob = new Blob([result], { type: "model/gltf-binary" });
  const url = URL.createObjectURL(blob);

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const name = filename ?? `battery-room-${timestamp}.glb`;

  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();

  URL.revokeObjectURL(url);
}
