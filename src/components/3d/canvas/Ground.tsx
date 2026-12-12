"use client";

import { Grid } from "@react-three/drei/core/Grid";

export default function Ground(): React.ReactElement {
  return (
    <Grid
      name="Ground"
      position={[0, -0.01, 0]}
      args={[10, 10]}
      cellSize={0.6}
      cellThickness={1}
      cellColor={"#afafaf"}
      sectionSize={10}
      sectionThickness={1.5}
      sectionColor={"#9f9f9f"}
      fadeDistance={50}
      fadeStrength={2}
      followCamera={true}
      infiniteGrid={true}
    />
  );
}
