"use client";

import { Box3, Matrix4, type Mesh, type Object3D, Vector3 } from "three";

const center = new Vector3();
const size = new Vector3();
const localPosition = new Vector3();
const worldToLocal = new Matrix4();

export default function getRelativePosition(
  object: Object3D,
  anchor = [0, 0, 0],
): [number, number, number] {
  const bbox = getSelectiveBoundingBox(object, "DimensionAnnotation");
  bbox.getSize(size);
  bbox.getCenter(center);

  const worldPosition = new Vector3(
    center.x + (size.x * anchor[0]) / 2,
    center.y + (size.y * anchor[1]) / 2,
    center.z + (size.z * anchor[2]) / 2,
  );

  worldToLocal.copy(object.matrixWorld).invert();
  localPosition.copy(worldPosition).applyMatrix4(worldToLocal);

  return localPosition.toArray();
}

function getSelectiveBoundingBox(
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
