import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock three and GLTFExporter before importing the module
const mockParseAsync = vi.fn();

vi.mock("three/examples/jsm/exporters/GLTFExporter.js", () => ({
  GLTFExporter: class MockGLTFExporter {
    parseAsync = mockParseAsync;
  },
}));

// Mock DOM APIs
const mockClick = vi.fn();

import * as THREE from "three";
import {
  exportSceneToGLB,
  buildExportScene,
  isExportableNode,
} from "../lib/3d/gltf-exporter";

describe("isExportableNode", () => {
  it("should reject Camera instances", () => {
    const camera = new THREE.PerspectiveCamera();
    expect(isExportableNode(camera)).toBe(false);
  });

  it("should reject invisible objects", () => {
    const group = new THREE.Group();
    group.add(new THREE.Mesh(new THREE.BoxGeometry()));
    group.visible = false;
    expect(isExportableNode(group)).toBe(false);
  });

  it("should reject Helper-type objects", () => {
    const helper = new THREE.Object3D();
    Object.defineProperty(helper, "type", { value: "PointLightHelper" });
    expect(isExportableNode(helper)).toBe(false);
  });

  it("should reject objects named Grid or Environment", () => {
    const grid = new THREE.Group();
    grid.name = "Grid";
    grid.add(new THREE.Mesh(new THREE.BoxGeometry()));
    expect(isExportableNode(grid)).toBe(false);

    const env = new THREE.Group();
    env.name = "Environment";
    env.add(new THREE.Mesh(new THREE.BoxGeometry()));
    expect(isExportableNode(env)).toBe(false);
  });

  it("should reject groups with no Mesh or Light descendants", () => {
    const emptyGroup = new THREE.Group();
    expect(isExportableNode(emptyGroup)).toBe(false);
  });

  it("should accept groups with Mesh descendants", () => {
    const group = new THREE.Group();
    group.add(new THREE.Mesh(new THREE.BoxGeometry()));
    expect(isExportableNode(group)).toBe(true);
  });

  it("should accept Light objects", () => {
    const light = new THREE.PointLight();
    expect(isExportableNode(light)).toBe(true);
  });
});

describe("buildExportScene", () => {
  it("should strip Camera objects from export", () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    const group = new THREE.Group();
    group.add(new THREE.Mesh(new THREE.BoxGeometry()));
    scene.add(camera);
    scene.add(group);

    const exported = buildExportScene(scene);
    expect(exported.children).toHaveLength(1);
    expect(exported.children[0]).not.toBeInstanceOf(THREE.Camera);
  });

  it("should strip Helper objects from export", () => {
    const scene = new THREE.Scene();
    const helper = new THREE.Object3D();
    Object.defineProperty(helper, "type", { value: "GizmoHelper" });
    const group = new THREE.Group();
    group.add(new THREE.Mesh(new THREE.BoxGeometry()));
    scene.add(helper);
    scene.add(group);

    const exported = buildExportScene(scene);
    expect(exported.children).toHaveLength(1);
  });

  it("should reset rotation on groups with userData.exportRotation === 'identity'", () => {
    const scene = new THREE.Scene();
    const roomEnvelope = new THREE.Group();
    roomEnvelope.name = "RoomEnvelope";
    roomEnvelope.userData = { exportRotation: "identity" };
    roomEnvelope.rotation.set(0.5, 0.3, 0.2);
    roomEnvelope.add(new THREE.Mesh(new THREE.BoxGeometry()));
    scene.add(roomEnvelope);

    const exported = buildExportScene(scene);
    const exportedGroup = exported.children[0];
    expect(exportedGroup.rotation.x).toBeCloseTo(0);
    expect(exportedGroup.rotation.y).toBeCloseTo(0);
    expect(exportedGroup.rotation.z).toBeCloseTo(0);
  });

  it("should preserve rotation on groups WITHOUT userData.exportRotation flag", () => {
    const scene = new THREE.Scene();
    const cabinet = new THREE.Group();
    cabinet.rotation.set(0, Math.PI / 4, 0);
    cabinet.add(new THREE.Mesh(new THREE.BoxGeometry()));
    scene.add(cabinet);

    const exported = buildExportScene(scene);
    const exportedGroup = exported.children[0];
    expect(exportedGroup.rotation.y).toBeCloseTo(Math.PI / 4);
  });

  it("should preserve position on all exported nodes", () => {
    const scene = new THREE.Scene();
    const group = new THREE.Group();
    group.position.set(2, 0.5, -3);
    group.add(new THREE.Mesh(new THREE.BoxGeometry()));
    scene.add(group);

    const exported = buildExportScene(scene);
    const exportedGroup = exported.children[0];
    expect(exportedGroup.position.x).toBeCloseTo(2);
    expect(exportedGroup.position.y).toBeCloseTo(0.5);
    expect(exportedGroup.position.z).toBeCloseTo(-3);
  });

  it("should preserve position on identity-rotation groups", () => {
    const scene = new THREE.Scene();
    const group = new THREE.Group();
    group.position.set(1, 2, 3);
    group.rotation.set(0.5, 0.3, 0.2);
    group.userData = { exportRotation: "identity" };
    group.add(new THREE.Mesh(new THREE.BoxGeometry()));
    scene.add(group);

    const exported = buildExportScene(scene);
    const exportedGroup = exported.children[0];
    expect(exportedGroup.rotation.x).toBeCloseTo(0);
    expect(exportedGroup.position.x).toBeCloseTo(1);
    expect(exportedGroup.position.y).toBeCloseTo(2);
    expect(exportedGroup.position.z).toBeCloseTo(3);
  });

  it("should export lights", () => {
    const scene = new THREE.Scene();
    const light = new THREE.PointLight(0xffffff, 1);
    light.position.set(0, 5, 0);
    scene.add(light);

    const exported = buildExportScene(scene);
    expect(exported.children).toHaveLength(1);
    expect(exported.children[0]).toBeInstanceOf(THREE.PointLight);
  });

  // T-EXP (EBATT-310 Sprint 3): MeasureGroup nests RoomEnvelope below the scene
  // root — the EBATT-010 marker reset must recurse; unmarked siblings keep rotation.
  it("should reset rotation on NESTED identity-marked groups and preserve unmarked siblings", () => {
    const scene = new THREE.Scene();
    const wrapper = new THREE.Group();
    wrapper.name = "MeasureGroup"; // no exportRotation marker on the wrapper itself

    const roomEnvelope = new THREE.Group();
    roomEnvelope.name = "RoomEnvelope";
    roomEnvelope.userData = { exportRotation: "identity" };
    roomEnvelope.rotation.set(0.5, 0.3, 0.2);
    roomEnvelope.add(new THREE.Mesh(new THREE.BoxGeometry()));

    const cabinet = new THREE.Group();
    cabinet.name = "Cabinet";
    cabinet.rotation.set(0, Math.PI / 4, 0);
    cabinet.add(new THREE.Mesh(new THREE.BoxGeometry()));

    wrapper.add(roomEnvelope);
    wrapper.add(cabinet);
    scene.add(wrapper);

    const exported = buildExportScene(scene);
    const exportedEnvelope = exported.getObjectByName("RoomEnvelope");
    const exportedCabinet = exported.getObjectByName("Cabinet");
    expect(exportedEnvelope).toBeDefined();
    expect(exportedCabinet).toBeDefined();
    expect(exportedEnvelope!.rotation.x).toBeCloseTo(0);
    expect(exportedEnvelope!.rotation.y).toBeCloseTo(0);
    expect(exportedEnvelope!.rotation.z).toBeCloseTo(0);
    expect(exportedCabinet!.rotation.y).toBeCloseTo(Math.PI / 4);
  });
});

describe("exportSceneToGLB", () => {
  let createdLink: { href: string; download: string; click: typeof mockClick };
  let createdBlob: { parts: unknown[]; options: { type: string } };

  beforeEach(() => {
    mockParseAsync.mockReset();
    mockClick.mockReset();

    createdLink = { href: "", download: "", click: mockClick };

    vi.stubGlobal("URL", {
      createObjectURL: vi.fn().mockReturnValue("blob:mock-url"),
      revokeObjectURL: vi.fn(),
    });
    vi.stubGlobal("document", {
      createElement: vi.fn().mockReturnValue(createdLink),
    });
    vi.stubGlobal("Blob", class MockBlob {
      parts: unknown[];
      options: { type: string };
      constructor(parts: unknown[], options: { type: string }) {
        this.parts = parts;
        this.options = options;
        createdBlob = this;
      }
    });
  });

  it("should export scene to GLB and trigger download", async () => {
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(new THREE.BoxGeometry()));
    const mockArrayBuffer = new ArrayBuffer(16);
    mockParseAsync.mockResolvedValueOnce(mockArrayBuffer);

    await exportSceneToGLB(scene);

    expect(mockParseAsync).toHaveBeenCalledWith(
      expect.any(THREE.Scene),
      { binary: true },
    );
    expect(URL.createObjectURL).toHaveBeenCalledOnce();
    expect(mockClick).toHaveBeenCalledOnce();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:mock-url");
  });

  it("should use custom filename when provided", async () => {
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(new THREE.BoxGeometry()));
    mockParseAsync.mockResolvedValueOnce(new ArrayBuffer(8));

    await exportSceneToGLB(scene, "my-export.glb");

    expect(createdLink.download).toBe("my-export.glb");
  });

  it("should generate timestamp-based filename by default", async () => {
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(new THREE.BoxGeometry()));
    mockParseAsync.mockResolvedValueOnce(new ArrayBuffer(8));

    await exportSceneToGLB(scene);

    expect(createdLink.download).toMatch(
      /^battery-room-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.glb$/,
    );
  });

  it("should throw if GLTFExporter returns non-ArrayBuffer", async () => {
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(new THREE.BoxGeometry()));
    mockParseAsync.mockResolvedValueOnce({ json: true });

    await expect(exportSceneToGLB(scene)).rejects.toThrow(
      "GLTFExporter did not produce binary output",
    );
  });

  it("should create blob with correct MIME type", async () => {
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(new THREE.BoxGeometry()));
    mockParseAsync.mockResolvedValueOnce(new ArrayBuffer(32));

    await exportSceneToGLB(scene);

    expect(createdBlob.options.type).toBe("model/gltf-binary");
  });

  it("should create download link element", async () => {
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(new THREE.BoxGeometry()));
    mockParseAsync.mockResolvedValueOnce(new ArrayBuffer(8));

    await exportSceneToGLB(scene);

    expect(document.createElement).toHaveBeenCalledWith("a");
    expect(createdLink.href).toBe("blob:mock-url");
  });
});
