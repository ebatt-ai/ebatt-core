import { Box3, type Mesh, type Object3D } from "three";

export default function getSelectiveBoundingBox(
  object: Object3D,
  excludePattern?: string,
): Box3 {
  const bbox = new Box3();

  function processMesh(mesh: Mesh): void {
    if (excludePattern && mesh.name.includes(excludePattern)) {
      return;
    }

    if (!mesh.geometry) return;

    if (!mesh.geometry.boundingBox) {
      mesh.geometry.computeBoundingBox();
    }

    const tempBox = mesh.geometry.boundingBox!.clone();
    tempBox.applyMatrix4(mesh.matrixWorld);

    bbox.union(tempBox);
  }

  object.traverse((child) => {
    if ("isMesh" in child) {
      processMesh(child as Mesh);
    }
  });

  return bbox;
}
